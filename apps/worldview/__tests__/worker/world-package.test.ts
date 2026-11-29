import { env } from "cloudflare:test";
import { unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { R2BlobStore } from "../../server/blob-store.ts";
import { prepareGameTreeBuildResources } from "../../server/game-tree-build-resources.ts";
import { hostedBuildProfile } from "../../server/hosted-game-profiles.ts";
import {
  attachmentContentDisposition,
  safeDownloadMediaType,
} from "../../server/resource-input.ts";
import { prepareWadBuildResources } from "../../server/wad-build-resources.ts";
import {
  createWorldPackage,
  safePackageBspName,
} from "../../server/world-package.ts";

function makeMipTexture30(name: string): Uint8Array {
  const widths = [16, 8, 4, 2];
  const heights = [16, 8, 4, 2];
  const offsets: number[] = [];
  let length = 40;
  for (let i = 0; i < 4; i += 1) {
    offsets.push(length);
    length += widths[i]! * heights[i]!;
  }
  const result = new Uint8Array(length + 2 + 768);
  const view = new DataView(result.buffer);
  new TextEncoder().encodeInto(name.slice(0, 15), result.subarray(0, 16));
  view.setUint32(16, 16, true);
  view.setUint32(20, 16, true);
  offsets.forEach((offset, i) => view.setUint32(24 + i * 4, offset, true));
  view.setUint16(length, 256, true);
  return result;
}

function makeWad3(names: readonly string[]): Uint8Array {
  const entries = names.map((name) => ({
    name,
    bytes: makeMipTexture30(name),
  }));
  const dataSize = entries.reduce((sum, entry) => sum + entry.bytes.length, 0);
  const directoryOffset = 12 + dataSize;
  const out = new Uint8Array(directoryOffset + entries.length * 32);
  const view = new DataView(out.buffer);
  new TextEncoder().encodeInto("WAD3", out.subarray(0, 4));
  view.setUint32(4, entries.length, true);
  view.setUint32(8, directoryOffset, true);
  let offset = 12;
  for (const [index, entry] of entries.entries()) {
    out.set(entry.bytes, offset);
    const dir = directoryOffset + index * 32;
    view.setUint32(dir, offset, true);
    view.setUint32(dir + 4, entry.bytes.length, true);
    view.setUint32(dir + 8, entry.bytes.length, true);
    view.setUint8(dir + 12, 0x43);
    new TextEncoder().encodeInto(
      entry.name.slice(0, 15),
      out.subarray(dir + 16, dir + 32),
    );
    offset += entry.bytes.length;
  }
  return out;
}

describe("World package, download sanitization, and GoldSrc/Gower build resource prep", () => {
  it("sanitizes BSP filenames with spaces in createWorldPackage while rejecting empty and traversal names", () => {
    expect(safePackageBspName("My Arena.bsp")).toBe("My-Arena.bsp");
    expect(safePackageBspName("arena_1.bsp")).toBe("arena_1.bsp");

    const bsp = new Uint8Array([1, 2, 3, 4]);
    const png = new Uint8Array([137, 80, 78, 71]);
    const pkg = createWorldPackage("My Arena.bsp", bsp, [
      { name: "textures/stone.png", bytes: png },
    ]);
    const entries = unzipSync(pkg);
    expect(Object.keys(entries)).toEqual([
      "maps/My-Arena.bsp",
      "textures/stone.png",
    ]);
    expect(entries["maps/My-Arena.bsp"]).toEqual(bsp);
    expect(entries["textures/stone.png"]).toEqual(png);

    for (const bad of [
      "",
      ".bsp",
      "   .bsp",
      "???.bsp",
      "../evil.bsp",
      "sub/arena.bsp",
      "sub\\arena.bsp",
      "a..b.bsp",
      "arena.txt",
    ]) {
      expect(() => createWorldPackage(bad, bsp, [])).toThrow(
        "World package needs a safe BSP filename",
      );
    }
  });

  it("coerces active web MIME types to application/octet-stream and sanitizes Content-Disposition", () => {
    expect(safeDownloadMediaType("text/html")).toBe("application/octet-stream");
    expect(safeDownloadMediaType("text/html; charset=utf-8")).toBe(
      "application/octet-stream",
    );
    expect(safeDownloadMediaType("application/xhtml+xml")).toBe(
      "application/octet-stream",
    );
    expect(safeDownloadMediaType("image/svg+xml")).toBe(
      "application/octet-stream",
    );
    expect(safeDownloadMediaType("application/xml")).toBe(
      "application/octet-stream",
    );
    expect(safeDownloadMediaType("text/javascript")).toBe(
      "application/octet-stream",
    );
    expect(safeDownloadMediaType("application/javascript")).toBe(
      "application/octet-stream",
    );
    expect(safeDownloadMediaType(undefined)).toBe("application/octet-stream");
    expect(safeDownloadMediaType("image/png; foo=bar")).toBe("image/png");
    expect(safeDownloadMediaType("application/zip")).toBe("application/zip");

    expect(attachmentContentDisposition('textures/evil";name=.wad')).toBe(
      'attachment; filename="evil_name_.wad"',
    );
    expect(attachmentContentDisposition("...hidden")).toBe(
      'attachment; filename="hidden"',
    );
    expect(attachmentContentDisposition("///")).toBe(
      'attachment; filename="download"',
    );
  });

  it("subsets WAD3 textures for goldsrc builds and prepares game-tree assets for gower builds", async () => {
    const blobs = new R2BlobStore(env.BLOBS);

    // GoldSrc WAD3 subsetting
    const wad3Bytes = makeWad3(["gstex", "unused"]);
    const wad3Blob = await blobs.put(wad3Bytes);
    const goldsrcMap = [
      "// Game: Half-Life",
      "// Format: Valve",
      "{",
      '"classname" "worldspawn"',
      "{",
      "( 0 0 0 ) ( 0 64 0 ) ( 64 0 0 ) gstex [ 1 0 0 0 ] [ 0 -1 0 0 ] 0 1 1",
      "( 0 0 64 ) ( 64 0 64 ) ( 0 64 64 ) gstex [ 1 0 0 0 ] [ 0 -1 0 0 ] 0 1 1",
      "( 0 0 0 ) ( 64 0 0 ) ( 0 0 64 ) gstex [ 1 0 0 0 ] [ 0 -1 0 0 ] 0 1 1",
      "( 0 64 0 ) ( 0 64 64 ) ( 64 64 0 ) gstex [ 1 0 0 0 ] [ 0 -1 0 0 ] 0 1 1",
      "( 0 0 0 ) ( 0 0 64 ) ( 0 64 0 ) gstex [ 1 0 0 0 ] [ 0 -1 0 0 ] 0 1 1",
      "( 64 0 0 ) ( 64 64 0 ) ( 64 0 64 ) gstex [ 1 0 0 0 ] [ 0 -1 0 0 ] 0 1 1",
      "}",
      "}",
      "",
    ].join("\n");
    const goldsrcRes = await prepareWadBuildResources(
      goldsrcMap,
      "goldsrc",
      [
        {
          id: "mount-wad3",
          ordinal: 0,
          provider: "upload",
          providerAssetId: wad3Blob.sha256,
          expectedSha256: wad3Blob.sha256,
          kind: "wad",
          displayName: "textures/hl.wad",
          size: wad3Blob.size,
          createdAt: Date.now(),
        },
      ],
      blobs,
    );
    const projectWad = goldsrcRes.assets.find(
      (asset) => asset.name === "project_1.wad",
    );
    expect(projectWad).toBeDefined();
    const text = new TextDecoder("latin1").decode(projectWad!.bytes);
    expect(text).toContain("WAD3");
    expect(text).toContain("gstex");
    expect(text).not.toContain("unused");

    // Gower game-tree build resources
    const profile = hostedBuildProfile("gower");
    expect(profile.resourceLayout).toBe("game-tree");
    if (profile.resourceLayout !== "game-tree") {
      throw new Error("Expected game-tree profile for gower");
    }
    const pngBlob = await blobs.put(new Uint8Array([137, 80, 78, 71, 13, 10]));
    const walJsonBlob = await blobs.put(
      new TextEncoder().encode(JSON.stringify({ width: 64, height: 64 })),
    );
    const skyTgaBytes = new Uint8Array(18 + 4);
    const skyBlob = await blobs.put(skyTgaBytes);

    const gowerMounts = [
      {
        id: "m-png",
        ordinal: 0,
        provider: "upload" as const,
        providerAssetId: pngBlob.sha256,
        expectedSha256: pngBlob.sha256,
        kind: "png",
        displayName: "textures/stone.png",
        size: pngBlob.size,
        createdAt: Date.now(),
      },
      {
        id: "m-wal-json",
        ordinal: 1,
        provider: "upload" as const,
        providerAssetId: walJsonBlob.sha256,
        expectedSha256: walJsonBlob.sha256,
        kind: "wal_json",
        displayName: "textures/stone.wal_json",
        size: walJsonBlob.size,
        createdAt: Date.now(),
      },
      ...(["rt", "lf", "ft", "bk", "up", "dn"] as const).map((face, idx) => ({
        id: `m-sky-${face}`,
        ordinal: 2 + idx,
        provider: "upload" as const,
        providerAssetId: skyBlob.sha256,
        expectedSha256: skyBlob.sha256,
        kind: "tga",
        displayName: `env/bluesky${face}.tga`,
        size: skyBlob.size,
        createdAt: Date.now(),
      })),
    ];

    const gowerMap = [
      "// Game: Gower",
      "// Format: Valve",
      "{",
      '"classname" "worldspawn"',
      '"sky" "bluesky"',
      "{",
      "( 0 0 0 ) ( 0 64 0 ) ( 64 0 0 ) stone [ 1 0 0 0 ] [ 0 -1 0 0 ] 0 1 1",
      "( 0 0 64 ) ( 64 0 64 ) ( 0 64 64 ) stone [ 1 0 0 0 ] [ 0 -1 0 0 ] 0 1 1",
      "( 0 0 0 ) ( 64 0 0 ) ( 0 0 64 ) stone [ 1 0 0 0 ] [ 0 -1 0 0 ] 0 1 1",
      "( 0 64 0 ) ( 0 64 64 ) ( 64 64 0 ) stone [ 1 0 0 0 ] [ 0 -1 0 0 ] 0 1 1",
      "( 0 0 0 ) ( 0 0 64 ) ( 0 64 0 ) stone [ 1 0 0 0 ] [ 0 -1 0 0 ] 0 1 1",
      "( 64 0 0 ) ( 64 64 0 ) ( 64 0 64 ) stone [ 1 0 0 0 ] [ 0 -1 0 0 ] 0 1 1",
      "}",
      "}",
      "",
    ].join("\n");

    const gowerRes = await prepareGameTreeBuildResources(
      gowerMap,
      gowerMounts,
      blobs,
      profile,
    );
    expect(gowerRes.assets.map((a) => a.name).toSorted()).toEqual([
      "env/blueskybk.tga",
      "env/blueskydn.tga",
      "env/blueskyft.tga",
      "env/blueskylf.tga",
      "env/blueskyrt.tga",
      "env/blueskyup.tga",
      "textures/stone.png",
      "textures/stone.wal_json",
    ]);
  });
});
