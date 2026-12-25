import {
  createQuakePalette,
  decodeMipTexture,
  decodeTga,
  decodeWalTexture,
  identifyWad,
  parseWad,
  readPcxPalette,
  type WadWarning,
} from "@harrhy/worldview-renderer/core";

interface WadTextureInfo {
  readonly index: number;
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly isTransparent: boolean;
}

export interface WadInspection {
  readonly version: "WAD2" | "WAD3";
  readonly lumpCount: number;
  readonly textures: WadTextureInfo[];
  readonly warnings: readonly WadWarning[];
}

export interface EncodedPngTexture {
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly png: Uint8Array;
}

const PNG_SIGNATURE = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    c = CRC32_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.length, false);
  chunk[4] = type.charCodeAt(0);
  chunk[5] = type.charCodeAt(1);
  chunk[6] = type.charCodeAt(2);
  chunk[7] = type.charCodeAt(3);
  chunk.set(data, 8);
  const crc = crc32(chunk.subarray(4, 8 + data.length));
  view.setUint32(8 + data.length, crc, false);
  return chunk;
}

async function zlibDeflate(input: Uint8Array): Promise<Uint8Array> {
  const stream = new CompressionStream("deflate");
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
  const output = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return output;
}

/**
 * Pure-TS workerd-compatible RGBA -> PNG encoder using Web `CompressionStream("deflate")`.
 */
export async function encodeRgbaToPng(
  rgba: Uint8Array,
  width: number,
  height: number,
): Promise<Uint8Array> {
  if (
    !Number.isInteger(width) ||
    width <= 0 ||
    !Number.isInteger(height) ||
    height <= 0
  ) {
    throw new RangeError(`Invalid PNG dimensions: ${width}x${height}`);
  }
  const rowBytes = width * 4;
  if (rgba.byteLength < rowBytes * height) {
    throw new RangeError(
      `RGBA buffer too small: expected at least ${rowBytes * height} bytes, got ${rgba.byteLength}`,
    );
  }

  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; // deflate compression
  ihdr[11] = 0; // adaptive filter
  ihdr[12] = 0; // no interlace

  const rawScanlines = new Uint8Array((rowBytes + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const dst = y * (rowBytes + 1);
    rawScanlines[dst] = 0; // filter type: None
    rawScanlines.set(rgba.subarray(y * rowBytes, (y + 1) * rowBytes), dst + 1);
  }

  const compressed = await zlibDeflate(rawScanlines);
  const ihdrChunk = makePngChunk("IHDR", ihdr);
  const idatChunk = makePngChunk("IDAT", compressed);
  const iendChunk = makePngChunk("IEND", new Uint8Array(0));

  const png = new Uint8Array(
    PNG_SIGNATURE.length +
      ihdrChunk.length +
      idatChunk.length +
      iendChunk.length,
  );
  let offset = 0;
  png.set(PNG_SIGNATURE, offset);
  offset += PNG_SIGNATURE.length;
  png.set(ihdrChunk, offset);
  offset += ihdrChunk.length;
  png.set(idatChunk, offset);
  offset += idatChunk.length;
  png.set(iendChunk, offset);
  return png;
}

function resolvePalette(palette?: Uint8Array): Uint8Array {
  if (!palette) return createQuakePalette();
  if (palette.byteLength === 768) return palette;
  // Support passing a raw Quake II `colormap.pcx` buffer directly.
  if (palette.byteLength > 768 && palette[0] === 0x0a) {
    return readPcxPalette(palette);
  }
  if (palette.byteLength > 768) {
    return palette.subarray(0, 768);
  }
  return createQuakePalette();
}

export function inspectWadBuffer(data: Uint8Array): WadInspection {
  const wad = parseWad(data);
  return {
    version: wad.version === 2 ? "WAD2" : "WAD3",
    lumpCount: wad.lumps.length,
    textures: wad.lumps.flatMap((lump) =>
      lump.mipTexture
        ? [
            {
              index: lump.sourceIndex,
              name: lump.mipTexture.name,
              width: lump.mipTexture.width,
              height: lump.mipTexture.height,
              isTransparent: lump.mipTexture.name.startsWith("{"),
            },
          ]
        : [],
    ),
    warnings: wad.warnings,
  };
}

export function tryInspectWadBuffer(data: Uint8Array): WadInspection | null {
  if (!identifyWad(data)) return null;
  try {
    return inspectWadBuffer(data);
  } catch {
    return null;
  }
}

export async function extractWadTexturePng(
  data: Uint8Array,
  textureName: string,
  palette?: Uint8Array,
): Promise<EncodedPngTexture | null> {
  if (!identifyWad(data)) return null;
  const wad = parseWad(data);
  const normalized = textureName
    .trim()
    .replace(/\.png$/i, "")
    .toLowerCase();
  if (!normalized) return null;

  let lump = wad.lumps.find(
    (candidate) =>
      candidate.mipTexture &&
      (candidate.mipTexture.name.toLowerCase() === normalized ||
        candidate.name.toLowerCase() === normalized),
  );
  if (!lump) {
    const disambiguated = /^(.*)~(\d+)$/.exec(normalized);
    if (disambiguated) {
      const targetName = disambiguated[1]!;
      const targetIndex = Number.parseInt(disambiguated[2]!, 10);
      lump = wad.lumps.find(
        (candidate) =>
          candidate.mipTexture &&
          candidate.sourceIndex === targetIndex &&
          (candidate.mipTexture.name.toLowerCase() === targetName ||
            candidate.name.toLowerCase() === targetName),
      );
    }
  }
  if (!lump && /^\d+$/.test(normalized)) {
    const index = Number.parseInt(normalized, 10);
    lump = wad.lumps.find(
      (candidate) => candidate.mipTexture && candidate.sourceIndex === index,
    );
  }
  if (!lump?.mipTexture) return null;

  const decoded = decodeMipTexture(
    lump.mipTexture.data,
    wad.version === 2 ? resolvePalette(palette) : undefined,
  );
  const mip0 = decoded.levels[0];
  if (!mip0) return null;
  const png = await encodeRgbaToPng(mip0.rgba, decoded.width, decoded.height);
  return {
    name: decoded.name,
    width: decoded.width,
    height: decoded.height,
    png,
  };
}

export async function decodeGameTexturePng(
  data: Uint8Array,
  filename: string,
  palette?: Uint8Array,
): Promise<EncodedPngTexture | null> {
  const base = filename.split(/[/\\]/).pop() ?? filename;
  const dot = base.lastIndexOf(".");
  const ext = dot > 0 ? base.slice(dot + 1).toLowerCase() : "";
  const stem = dot > 0 ? base.slice(0, dot) : base;

  if (ext === "wal") {
    const decoded = decodeWalTexture(data, resolvePalette(palette));
    const mip0 = decoded.levels[0];
    if (!mip0) return null;
    const png = await encodeRgbaToPng(mip0.rgba, decoded.width, decoded.height);
    return {
      name: decoded.name || stem,
      width: decoded.width,
      height: decoded.height,
      png,
    };
  }

  if (ext === "tga") {
    const decoded = decodeTga(data);
    const png = await encodeRgbaToPng(
      decoded.rgba,
      decoded.width,
      decoded.height,
    );
    return {
      name: stem,
      width: decoded.width,
      height: decoded.height,
      png,
    };
  }

  return null;
}
