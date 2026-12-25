import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  getModelFormat,
  parseBspDependencyManifest,
  resolveBspManifestAssets,
  resolveBspViewerAssets,
  resolveModelViewerAssets,
  resolveSiblingPaletteFile,
  resolveSiblingWalColormapFile,
  type ArtbinAssetCandidate,
} from "../src/orbs/artbin/bsp.ts";
import {
  crc32,
  decodeGameTexturePng,
  encodeRgbaToPng,
  extractWadTexturePng,
  inspectWadBuffer,
  tryInspectWadBuffer,
} from "../src/orbs/artbin/wad.ts";

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

interface ParsedPngChunk {
  type: string;
  data: Uint8Array;
  crc: number;
  expectedCrc: number;
}

function parsePngChunks(png: Uint8Array): ParsedPngChunk[] {
  assert.deepEqual([...png.subarray(0, 8)], PNG_MAGIC, "PNG signature");
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const chunks: ParsedPngChunk[] = [];
  let offset = 8;
  while (offset < png.byteLength) {
    const length = view.getUint32(offset, false);
    const type = String.fromCharCode(
      png[offset + 4]!,
      png[offset + 5]!,
      png[offset + 6]!,
      png[offset + 7]!,
    );
    const data = png.subarray(offset + 8, offset + 8 + length);
    const crc = view.getUint32(offset + 8 + length, false);
    const expectedCrc = crc32(png.subarray(offset + 4, offset + 8 + length));
    chunks.push({ type, data, crc, expectedCrc });
    offset += 12 + length;
  }
  return chunks;
}

async function zlibInflate(input: Uint8Array): Promise<Uint8Array> {
  const stream = new DecompressionStream("deflate");
  const writer = stream.writable.getWriter();
  const writePromise = writer
    .write(
      input.buffer.slice(
        input.byteOffset,
        input.byteOffset + input.byteLength,
      ) as ArrayBuffer,
    )
    .then(() => writer.close());
  const chunks: Uint8Array[] = [];
  const reader = stream.readable.getReader();
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
  }
  await writePromise;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function buildUncompressedTga24(
  width: number,
  height: number,
  pixelsRgb: Uint8Array,
): Uint8Array {
  const out = new Uint8Array(18 + width * height * 3);
  const view = new DataView(out.buffer);
  out[2] = 2; // uncompressed true-color
  view.setUint16(12, width, true);
  view.setUint16(14, height, true);
  out[16] = 24;
  out[17] = 0x20; // top-left origin
  for (let i = 0; i < width * height; i += 1) {
    out[18 + i * 3] = pixelsRgb[i * 3 + 2]!; // B
    out[18 + i * 3 + 1] = pixelsRgb[i * 3 + 1]!; // G
    out[18 + i * 3 + 2] = pixelsRgb[i * 3]!; // R
  }
  return out;
}

function buildRleTga32(
  width: number,
  height: number,
  r: number,
  g: number,
  b: number,
  a: number,
): Uint8Array {
  // Single RLE packet repeating width * height pixels (works for <= 128 pixels)
  const count = width * height;
  const out = new Uint8Array(18 + 5);
  const view = new DataView(out.buffer);
  out[2] = 10; // RLE true-color
  view.setUint16(12, width, true);
  view.setUint16(14, height, true);
  out[16] = 32;
  out[17] = 0x08; // 8-bit alpha, bottom-left origin
  out[18] = 0x80 | (count - 1);
  out[19] = b;
  out[20] = g;
  out[21] = r;
  out[22] = a;
  return out;
}

function buildMinimalWad3(textureName: string): Uint8Array {
  const width = 16;
  const height = 16;
  const mip0Size = width * height;
  const mip1Size = (width >> 1) * (height >> 1);
  const mip2Size = (width >> 2) * (height >> 2);
  const mip3Size = (width >> 3) * (height >> 3);
  const offset0 = 40;
  const offset1 = offset0 + mip0Size;
  const offset2 = offset1 + mip1Size;
  const offset3 = offset2 + mip2Size;
  const paletteOffset = offset3 + mip3Size;
  const miptexSize = paletteOffset + 2 + 256 * 3;

  const miptex = new Uint8Array(miptexSize);
  const mipView = new DataView(miptex.buffer);
  for (let i = 0; i < Math.min(15, textureName.length); i += 1) {
    miptex[i] = textureName.charCodeAt(i);
  }
  mipView.setUint32(16, width, true);
  mipView.setUint32(20, height, true);
  mipView.setUint32(24, offset0, true);
  mipView.setUint32(28, offset1, true);
  mipView.setUint32(32, offset2, true);
  mipView.setUint32(36, offset3, true);
  // Pixel 0 uses palette index 1, pixel 1 uses palette index 255 (transparent for '{' textures)
  miptex[offset0] = 1;
  miptex[offset0 + 1] = 255;
  // Embedded palette count = 256
  mipView.setUint16(paletteOffset, 256, true);
  // Palette index 1 = (10, 200, 30)
  miptex[paletteOffset + 2 + 3] = 10;
  miptex[paletteOffset + 2 + 4] = 200;
  miptex[paletteOffset + 2 + 5] = 30;

  const lumpOffset = 12;
  const dirOffset = lumpOffset + miptexSize;
  const wad = new Uint8Array(dirOffset + 32);
  const wadView = new DataView(wad.buffer);
  wad.set([0x57, 0x41, 0x44, 0x33], 0); // "WAD3"
  wadView.setUint32(4, 1, true); // lump count
  wadView.setUint32(8, dirOffset, true);
  wad.set(miptex, lumpOffset);

  // Directory entry (32 bytes)
  wadView.setUint32(dirOffset, lumpOffset, true);
  wadView.setUint32(dirOffset + 4, miptexSize, true);
  wadView.setUint32(dirOffset + 8, miptexSize, true);
  wad[dirOffset + 12] = 0x43; // WAD3_MIPTEX
  wad[dirOffset + 13] = 0; // uncompressed
  for (let i = 0; i < Math.min(15, textureName.length); i += 1) {
    wad[dirOffset + 16 + i] = textureName.charCodeAt(i);
  }
  return wad;
}

function buildMinimalWad2(textureNames: readonly string[]): Uint8Array {
  const width = 16;
  const height = 16;
  const mip0Size = width * height;
  const mip1Size = (width >> 1) * (height >> 1);
  const mip2Size = (width >> 2) * (height >> 2);
  const mip3Size = (width >> 3) * (height >> 3);
  const offset0 = 40;
  const offset1 = offset0 + mip0Size;
  const offset2 = offset1 + mip1Size;
  const offset3 = offset2 + mip2Size;
  const miptexSize = offset3 + mip3Size;

  const lumps: Uint8Array[] = textureNames.map((textureName, idx) => {
    const miptex = new Uint8Array(miptexSize);
    const mipView = new DataView(miptex.buffer);
    for (let i = 0; i < Math.min(15, textureName.length); i += 1) {
      miptex[i] = textureName.charCodeAt(i);
    }
    mipView.setUint32(16, width, true);
    mipView.setUint32(20, height, true);
    mipView.setUint32(24, offset0, true);
    mipView.setUint32(28, offset1, true);
    mipView.setUint32(32, offset2, true);
    mipView.setUint32(36, offset3, true);
    // Pixel 0 uses palette index (idx + 1)
    miptex[offset0] = idx + 1;
    return miptex;
  });

  const dirOffset = 12 + lumps.length * miptexSize;
  const wad = new Uint8Array(dirOffset + lumps.length * 32);
  const wadView = new DataView(wad.buffer);
  wad.set([0x57, 0x41, 0x44, 0x32], 0); // "WAD2"
  wadView.setUint32(4, lumps.length, true);
  wadView.setUint32(8, dirOffset, true);

  lumps.forEach((lump, idx) => {
    const lumpOffset = 12 + idx * miptexSize;
    wad.set(lump, lumpOffset);
    const entryOffset = dirOffset + idx * 32;
    wadView.setUint32(entryOffset, lumpOffset, true);
    wadView.setUint32(entryOffset + 4, miptexSize, true);
    wadView.setUint32(entryOffset + 8, miptexSize, true);
    wad[entryOffset + 12] = 0x44; // WAD2_MIPTEX
    wad[entryOffset + 13] = 0;
    const name = textureNames[idx]!;
    for (let i = 0; i < Math.min(15, name.length); i += 1) {
      wad[entryOffset + 16 + i] = name.charCodeAt(i);
    }
  });
  return wad;
}

describe("artbin wad & pure-TS PNG encoder", () => {
  it("encodes valid PNG with verified IHDR/IDAT/IEND chunks and CRCs", async () => {
    const rgba = new Uint8Array([
      255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 128, 255, 255, 255, 0,
    ]);
    const png = await encodeRgbaToPng(rgba, 2, 2);
    const chunks = parsePngChunks(png);

    assert.deepEqual(
      chunks.map((c) => c.type),
      ["IHDR", "IDAT", "IEND"],
    );
    for (const chunk of chunks) {
      assert.equal(
        chunk.crc,
        chunk.expectedCrc,
        `CRC mismatch on ${chunk.type}`,
      );
    }

    const ihdrView = new DataView(
      chunks[0]!.data.buffer,
      chunks[0]!.data.byteOffset,
      chunks[0]!.data.byteLength,
    );
    assert.equal(ihdrView.getUint32(0, false), 2);
    assert.equal(ihdrView.getUint32(4, false), 2);
    assert.equal(chunks[0]!.data[8], 8); // 8-bit depth
    assert.equal(chunks[0]!.data[9], 6); // RGBA

    const inflated = await zlibInflate(chunks[1]!.data);
    assert.equal(inflated.byteLength, 2 * (1 + 2 * 4));
    assert.equal(inflated[0], 0); // row 0 filter
    assert.deepEqual([...inflated.subarray(1, 9)], [...rgba.subarray(0, 8)]);
    assert.equal(inflated[9], 0); // row 1 filter
    assert.deepEqual([...inflated.subarray(10, 18)], [...rgba.subarray(8, 16)]);
  });

  it("decodes uncompressed 24-bit and RLE 32-bit TGA textures to PNG", async () => {
    const tga24 = buildUncompressedTga24(
      2,
      1,
      new Uint8Array([12, 34, 56, 200, 150, 100]),
    );
    const decoded24 = await decodeGameTexturePng(tga24, "sky/wall.tga");
    assert.ok(decoded24);
    assert.equal(decoded24.name, "wall");
    assert.equal(decoded24.width, 2);
    assert.equal(decoded24.height, 1);
    const chunks24 = parsePngChunks(decoded24.png);
    const scanlines24 = await zlibInflate(chunks24[1]!.data);
    assert.deepEqual(
      [...scanlines24],
      [0, 12, 34, 56, 255, 200, 150, 100, 255],
    );

    const tga32 = buildRleTga32(2, 2, 10, 20, 30, 128);
    const decoded32 = await decodeGameTexturePng(tga32, "decal.TGA");
    assert.ok(decoded32);
    assert.equal(decoded32.width, 2);
    assert.equal(decoded32.height, 2);
    const chunks32 = parsePngChunks(decoded32.png);
    const scanlines32 = await zlibInflate(chunks32[1]!.data);
    assert.deepEqual([...scanlines32.subarray(1, 5)], [10, 20, 30, 128]);

    const unsupported = await decodeGameTexturePng(new Uint8Array(4), "a.png");
    assert.equal(unsupported, null);
  });

  it("inspects WAD3 buffers and extracts textures as PNG with transparency", async () => {
    const wad = buildMinimalWad3("{grate");
    const info = inspectWadBuffer(wad);
    assert.equal(info.version, "WAD3");
    assert.equal(info.lumpCount, 1);
    assert.equal(info.textures.length, 1);
    assert.equal(info.textures[0]!.name, "{grate");
    assert.equal(info.textures[0]!.width, 16);
    assert.equal(info.textures[0]!.height, 16);
    assert.equal(info.textures[0]!.isTransparent, true);

    const extracted = await extractWadTexturePng(wad, "{GRATE");
    assert.ok(extracted);
    assert.equal(extracted.width, 16);
    assert.equal(extracted.height, 16);
    const chunks = parsePngChunks(extracted.png);
    for (const chunk of chunks) {
      assert.equal(chunk.crc, chunk.expectedCrc);
    }
    const scanlines = await zlibInflate(chunks[1]!.data);
    // Pixel 0 -> palette index 1 = (10, 200, 30, 255)
    assert.deepEqual([...scanlines.subarray(1, 5)], [10, 200, 30, 255]);
    // Pixel 1 -> palette index 255 on '{' texture -> alpha 0
    assert.equal(scanlines[8], 0);
  });

  it("decodes WAD2 textures with custom palette.lmp, disambiguates duplicate names, and rejects non-WAD2/3 buffers safely", async () => {
    const wad2 = buildMinimalWad2(["brick", "brick"]);
    const customPalette = new Uint8Array(768);
    // Index 1 = (250, 12, 180), Index 2 = (14, 222, 99)
    customPalette.set([250, 12, 180], 3);
    customPalette.set([14, 222, 99], 6);

    const first = await extractWadTexturePng(wad2, "brick~0", customPalette);
    const second = await extractWadTexturePng(wad2, "brick~1", customPalette);
    assert.ok(first);
    assert.ok(second);

    const scan1 = await zlibInflate(parsePngChunks(first.png)[1]!.data);
    const scan2 = await zlibInflate(parsePngChunks(second.png)[1]!.data);
    assert.deepEqual([...scan1.subarray(1, 5)], [250, 12, 180, 255]);
    assert.deepEqual([...scan2.subarray(1, 5)], [14, 222, 99, 255]);

    // Doom IWAD header ("IWAD") returns null rather than throwing
    const doomIwad = new TextEncoder().encode(
      "IWAD\x00\x00\x00\x00\x0c\x00\x00\x00",
    );
    assert.equal(tryInspectWadBuffer(doomIwad), null);
    assert.equal(await extractWadTexturePng(doomIwad, "PLAYPAL"), null);
  });
});

describe("artbin bsp & model asset helpers", () => {
  it("detects supported 3D model formats via getModelFormat", () => {
    assert.equal(getModelFormat("models/crate.obj"), "obj");
    assert.equal(getModelFormat("HERO.GLB"), "glb");
    assert.equal(getModelFormat("scene.gltf"), "gltf");
    assert.equal(getModelFormat("tris.md2"), "md2");
    assert.equal(getModelFormat("barrel.ase"), "ase");
    assert.equal(getModelFormat("imp.md5mesh"), "md5mesh");
    assert.equal(getModelFormat("diffuse.png"), null);
    assert.equal(getModelFormat("README"), null);
  });

  it("resolves sibling MTL, textures, and MD5 animations via resolveModelViewerAssets", () => {
    const objFile: ArtbinAssetCandidate = {
      id: "m1",
      name: "crate.obj",
      path: "props/crate.obj",
    };
    const folderFiles: ArtbinAssetCandidate[] = [
      objFile,
      { id: "m2", name: "crate.mtl", path: "props/crate.mtl" },
      { id: "t1", name: "wood.png", path: "props/wood.png" },
      { id: "t2", name: "crate.png", path: "props/crate.png" },
      { id: "t3", name: "notes.txt", path: "props/notes.txt" },
    ];

    const resolvedObj = resolveModelViewerAssets(objFile, folderFiles);
    assert.equal(resolvedObj.format, "obj");
    assert.equal(resolvedObj.mtlUrl, "/media/m2/crate.mtl");
    assert.equal(resolvedObj.textureUrl, "/media/t2/crate.png");
    assert.deepEqual(
      resolvedObj.availableTextures.map((t) => t.name),
      ["crate.png", "wood.png"],
    );
    assert.equal(resolvedObj.resourceMap["crate.png"], "/media/t2/crate.png");
    assert.equal(resolvedObj.resourceMap["wood.png"], "/media/t1/wood.png");

    // Doom 3 MD5 mesh with .tga normal map (_local.tga) vs diffuse (_d.tga)
    const d3Md5: ArtbinAssetCandidate = {
      id: "d3-1",
      name: "hellknight.md5mesh",
      path: "doom3/models/hellknight.md5mesh",
    };
    const resolvedD3 = resolveModelViewerAssets(d3Md5, [
      d3Md5,
      {
        id: "d3-nrm",
        name: "hellknight_local.tga",
        path: "doom3/models/hellknight_local.tga",
        has_preview: 0,
      },
      {
        id: "d3-dif",
        name: "hellknight_d.tga",
        path: "doom3/models/hellknight_d.tga",
        has_preview: 0,
      },
    ]);
    assert.equal(
      resolvedD3.textureUrl,
      "/media/d3-dif/hellknight_d.tga?decode=1",
    );
    assert.equal(
      resolvedD3.resourceMap["hellknight_d.tga"],
      "/media/d3-dif/hellknight_d.tga?decode=1",
    );

    const md5File: ArtbinAssetCandidate = {
      id: "md5-1",
      name: "imp.md5mesh",
      path: "monsters/imp.md5mesh",
    };
    const resolvedMd5 = resolveModelViewerAssets(md5File, [
      md5File,
      { id: "a2", name: "walk.md5anim", path: "monsters/walk.md5anim" },
      { id: "a1", name: "idle.md5anim", path: "monsters/idle.md5anim" },
      { id: "t4", name: "imp skin.png", path: "monsters/imp skin.png" },
    ]);
    assert.equal(resolvedMd5.format, "md5mesh");
    assert.equal(resolvedMd5.textureUrl, "/media/t4/imp%20skin.png");
    assert.deepEqual(resolvedMd5.animUrls, [
      "/media/a1/idle.md5anim",
      "/media/a2/walk.md5anim",
    ]);

    const glbFile: ArtbinAssetCandidate = {
      id: "g1",
      name: "ship.glb",
      path: "ships/ship.glb",
    };
    const resolvedGlb = resolveModelViewerAssets(glbFile, [
      glbFile,
      { id: "t5", name: "ship.png", path: "ships/ship.png" },
    ]);
    assert.equal(resolvedGlb.format, "glb");
    assert.equal(resolvedGlb.textureUrl, undefined);
  });

  it("identifies BSP formats and resolves sibling WADs and palettes", () => {
    const goldsrcHeader = new Uint8Array(8);
    new DataView(goldsrcHeader.buffer).setUint32(0, 30, true);

    const bspFile: ArtbinAssetCandidate = {
      id: "bsp-1",
      name: "de_dust.bsp",
      path: "cstrike/maps/de_dust.bsp",
    };
    const allFiles: ArtbinAssetCandidate[] = [
      bspFile,
      { id: "wad-near", name: "de_dust.wad", path: "cstrike/de_dust.wad" },
      {
        id: "wad-provided",
        name: "halflife.wad",
        path: "_provided/cstrike/halflife.wad",
      },
      {
        id: "wad-other",
        name: "unrelated.wad",
        path: "othergame/unrelated.wad",
      },
      {
        id: "pal-q1",
        name: "palette.lmp",
        path: "_provided/quake/gfx/palette.lmp",
      },
    ];

    const goldsrcResolved = resolveBspViewerAssets(
      bspFile,
      allFiles,
      goldsrcHeader,
    );
    assert.equal(goldsrcResolved.format, "goldsrc-bsp30");
    assert.deepEqual(goldsrcResolved.wadUrls, [
      "/media/wad-near/de_dust.wad",
      "/media/wad-provided/halflife.wad",
    ]);
    assert.equal(goldsrcResolved.paletteUrl, undefined);

    // Quake 1 BSP29 picks palette.lmp
    const q1Header = new Uint8Array(8);
    new DataView(q1Header.buffer).setUint32(0, 29, true);
    const q1Bsp: ArtbinAssetCandidate = {
      id: "bsp-q1",
      name: "e1m1.bsp",
      path: "id1/maps/e1m1.bsp",
    };
    const q1Resolved = resolveBspViewerAssets(q1Bsp, allFiles, q1Header);
    assert.equal(q1Resolved.format, "quake-bsp29");
    assert.equal(q1Resolved.paletteUrl, "/media/pal-q1/palette.lmp");

    // Quake 2 BSP38 picks pics/colormap.pcx
    const q2Header = new Uint8Array(8);
    q2Header.set([0x49, 0x42, 0x53, 0x50], 0); // "IBSP"
    new DataView(q2Header.buffer).setUint32(4, 38, true);
    const q2Bsp: ArtbinAssetCandidate = {
      id: "bsp-q2",
      name: "q2dm1.bsp",
      path: "baseq2/maps/q2dm1.bsp",
    };
    const q2Resolved = resolveBspViewerAssets(
      q2Bsp,
      [
        q2Bsp,
        {
          id: "cm-1",
          name: "colormap.pcx",
          path: "baseq2/pics/colormap.pcx",
        },
      ],
      q2Header,
    );
    assert.equal(q2Resolved.format, "quake2-bsp38");
    assert.equal(q2Resolved.paletteUrl, "/media/cm-1/colormap.pcx");
    assert.equal(
      q2Resolved.gameAssetUrls["pics/colormap.pcx"],
      "/media/cm-1/colormap.pcx",
    );

    // Precomputed .artbin-bsp.json manifest resolves WADs, skybox, and _provided fallbacks
    const manifestJson = JSON.stringify({
      format: "goldsrc-bsp30",
      version: 30,
      warnings: [],
      assets: {
        palette: null,
        wads: [
          {
            kind: "wad",
            reference: {
              declaredPath: "halflife.wad",
              basename: "halflife.wad",
            },
            candidates: ["halflife.wad"],
          },
          {
            kind: "wad",
            reference: { declaredPath: "de_dust.wad", basename: "de_dust.wad" },
            candidates: ["de_dust.wad"],
          },
        ],
        textures: [],
        skybox: null,
        sprites: [],
        sounds: [],
      },
    });
    const parsedManifest = parseBspDependencyManifest(manifestJson);
    assert.ok(parsedManifest);
    const manifestResolved = resolveBspManifestAssets(
      bspFile,
      parsedManifest,
      allFiles,
    );
    assert.equal(manifestResolved.format, "goldsrc-bsp30");
    assert.deepEqual(manifestResolved.wadUrls, [
      "/media/wad-provided/halflife.wad",
      "/media/wad-near/de_dust.wad",
    ]);

    assert.equal(
      resolveSiblingPaletteFile("id1/textures/quake.wad", allFiles)?.id,
      "pal-q1",
    );
    assert.equal(
      resolveSiblingWalColormapFile("baseq2/textures/e1u1/wall.wal", [
        { id: "cm-1", name: "colormap.pcx", path: "baseq2/pics/colormap.pcx" },
      ])?.id,
      "cm-1",
    );
  });
});
