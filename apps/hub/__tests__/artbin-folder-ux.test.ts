import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import {
  createNodeSqlStorage,
  OrbAuthError,
  OrbValidationError,
} from "@harrhy/orbit";
import { createArtbinStore } from "../src/orbs/artbin/store.ts";
import {
  buildZipBytes,
  crc32,
  createStreamingZipResponse,
  createZipStream,
  type ZipEntry,
} from "../src/orbs/artbin/zip.ts";

const OPERATOR_DID = "did:plc:jackoperator";
const STRANGER_DID = "did:plc:strangeruser";

async function createTestStore() {
  let now = Date.UTC(2026, 11, 25, 22, 0, 0);
  return createArtbinStore(createNodeSqlStorage(new DatabaseSync(":memory:")), {
    operatorDid: OPERATOR_DID,
    now: () => {
      now += 1000;
      return now;
    },
  });
}

interface ParsedZipEntry {
  name: string;
  flags: number;
  method: number;
  crc: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
  payload: Uint8Array;
}

/** Minimal independent store-mode ZIP parser to verify binary structure. */
function parseZip(bytes: Uint8Array): {
  entries: ParsedZipEntry[];
  eocdEntryCount: number;
  centralDirOffset: number;
  centralDirSize: number;
} {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder();

  // Locate EOCD at the end (no archive comment => last 22 bytes)
  const eocdPos = bytes.byteLength - 22;
  assert.ok(eocdPos >= 0, "ZIP must be at least 22 bytes");
  assert.equal(view.getUint32(eocdPos, true), 0x06054b50, "EOCD signature");
  const diskEntries = view.getUint16(eocdPos + 8, true);
  const totalEntries = view.getUint16(eocdPos + 10, true);
  assert.equal(diskEntries, totalEntries);
  const centralDirSize = view.getUint32(eocdPos + 12, true);
  const centralDirOffset = view.getUint32(eocdPos + 16, true);
  assert.equal(centralDirOffset + centralDirSize, eocdPos);

  const entries: ParsedZipEntry[] = [];
  let cdPos = centralDirOffset;
  for (let i = 0; i < totalEntries; i++) {
    assert.equal(
      view.getUint32(cdPos, true),
      0x02014b50,
      `Central dir header ${i} signature`,
    );
    const cdFlags = view.getUint16(cdPos + 8, true);
    const cdMethod = view.getUint16(cdPos + 10, true);
    const cdCrc = view.getUint32(cdPos + 16, true);
    const cdCompSize = view.getUint32(cdPos + 20, true);
    const cdUncompSize = view.getUint32(cdPos + 24, true);
    const cdNameLen = view.getUint16(cdPos + 28, true);
    const cdExtraLen = view.getUint16(cdPos + 30, true);
    const cdCommentLen = view.getUint16(cdPos + 32, true);
    const localHeaderOffset = view.getUint32(cdPos + 42, true);
    const cdName = decoder.decode(
      bytes.subarray(cdPos + 46, cdPos + 46 + cdNameLen),
    );
    cdPos += 46 + cdNameLen + cdExtraLen + cdCommentLen;

    // Verify matching local file header
    assert.equal(
      view.getUint32(localHeaderOffset, true),
      0x04034b50,
      `Local file header ${i} signature`,
    );
    const lhFlags = view.getUint16(localHeaderOffset + 6, true);
    const lhMethod = view.getUint16(localHeaderOffset + 8, true);
    const lhCrc = view.getUint32(localHeaderOffset + 14, true);
    const lhCompSize = view.getUint32(localHeaderOffset + 18, true);
    const lhUncompSize = view.getUint32(localHeaderOffset + 22, true);
    const lhNameLen = view.getUint16(localHeaderOffset + 26, true);
    const lhExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const lhName = decoder.decode(
      bytes.subarray(
        localHeaderOffset + 30,
        localHeaderOffset + 30 + lhNameLen,
      ),
    );

    assert.equal(lhFlags, cdFlags);
    assert.equal(lhMethod, cdMethod);
    assert.equal(lhCrc, cdCrc);
    assert.equal(lhCompSize, cdCompSize);
    assert.equal(lhUncompSize, cdUncompSize);
    assert.equal(lhName, cdName);

    const dataStart = localHeaderOffset + 30 + lhNameLen + lhExtraLen;
    const payload = bytes.subarray(dataStart, dataStart + lhCompSize);

    entries.push({
      name: lhName,
      flags: lhFlags,
      method: lhMethod,
      crc: lhCrc,
      compressedSize: lhCompSize,
      uncompressedSize: lhUncompSize,
      localHeaderOffset,
      payload,
    });
  }

  assert.equal(cdPos, eocdPos, "Central directory ends right at EOCD");
  return {
    entries,
    eocdEntryCount: totalEntries,
    centralDirOffset,
    centralDirSize,
  };
}

test("zip: crc32 matches standard IEEE 802.3 test vectors", () => {
  assert.equal(crc32(new Uint8Array(0)), 0x00000000);
  assert.equal(crc32(new TextEncoder().encode("123456789")), 0xcbf43926);
});

test("zip: buildZipBytes and createZipStream produce valid store-mode ZIP with multiple files", async () => {
  const encoder = new TextEncoder();
  const payloadA = encoder.encode("hello quake world\n");
  const payloadB = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0x10]);
  const payloadEmpty = new Uint8Array(0);
  const modifiedAt = new Date(Date.UTC(2026, 5, 15, 14, 30, 12));

  async function* generateEntries(): AsyncGenerator<ZipEntry> {
    yield { name: "readme.txt", bytes: payloadA, modifiedAt };
    yield { name: "/textures/café-🧱.png", bytes: payloadB, modifiedAt };
    yield { name: "nested/empty.bin", bytes: payloadEmpty, modifiedAt };
  }

  const zipBytes = await buildZipBytes(generateEntries());

  // Starts with PK\x03\x04
  assert.equal(zipBytes[0], 0x50);
  assert.equal(zipBytes[1], 0x4b);
  assert.equal(zipBytes[2], 0x03);
  assert.equal(zipBytes[3], 0x04);

  const parsed = parseZip(zipBytes);
  assert.equal(parsed.eocdEntryCount, 3);
  assert.deepEqual(
    parsed.entries.map((e) => e.name),
    ["readme.txt", "textures/café-🧱.png", "nested/empty.bin"],
  );

  for (const entry of parsed.entries) {
    assert.equal(entry.flags & 0x0800, 0x0800, "UTF-8 flag must be set");
    assert.equal(entry.method, 0, "Store mode (method 0)");
    assert.equal(entry.crc, crc32(entry.payload));
  }

  assert.deepEqual(parsed.entries[0]!.payload, payloadA);
  assert.deepEqual(parsed.entries[1]!.payload, payloadB);
  assert.deepEqual(parsed.entries[2]!.payload, payloadEmpty);

  // Also verify createZipStream directly and createStreamingZipResponse
  const resp = createStreamingZipResponse(generateEntries(), "quake-pack");
  assert.equal(resp.headers.get("Content-Type"), "application/zip");
  assert.match(
    resp.headers.get("Content-Disposition") ?? "",
    /attachment; filename="?quake-pack\.zip"?/,
  );
  const streamedBytes = new Uint8Array(await resp.arrayBuffer());
  assert.deepEqual(streamedBytes, zipBytes);

  // Empty archive still produces a valid 22-byte EOCD
  const emptyStream = createZipStream([]);
  const emptyBytes = new Uint8Array(
    await new Response(emptyStream).arrayBuffer(),
  );
  assert.equal(emptyBytes.byteLength, 22);
  const parsedEmpty = parseZip(emptyBytes);
  assert.equal(parsedEmpty.eocdEntryCount, 0);
});

test("previewFiles: populates up to 4 previewable files from folder and descendants", async () => {
  const store = await createTestStore();

  const root = store.createFolder({ name: "Quake" }, OPERATOR_DID);
  assert.deepEqual(root.previewFiles, []);

  const textures = store.createFolder(
    { name: "Textures", parentId: root.id },
    OPERATOR_DID,
  );
  const models = store.createFolder(
    { name: "Models", parentId: root.id },
    OPERATOR_DID,
  );
  const sounds = store.createFolder(
    { name: "Sounds", parentId: root.id },
    OPERATOR_DID,
  );

  // Non-previewable files should be ignored
  store.registerFile(
    {
      folderId: sounds.id,
      name: "jump.wav",
      path: "quake/sounds/jump.wav",
      size: 1024,
      kind: "audio",
      hasPreview: false,
    },
    OPERATOR_DID,
  );
  store.registerFile(
    {
      folderId: root.id,
      name: "autoexec.cfg",
      path: "quake/autoexec.cfg",
      size: 128,
      kind: "config",
      hasPreview: false,
    },
    OPERATOR_DID,
  );

  // Non-renderable texture without preview (.vtf / .pcx) should NOT pollute collage
  store.registerFile(
    {
      folderId: textures.id,
      name: "00_unrenderable.vtf",
      path: "quake/textures/00_unrenderable.vtf",
      size: 512,
      kind: "texture",
      hasPreview: false,
    },
    OPERATOR_DID,
  );

  // Model with hasPreview=true IS previewable
  const shambler = store.registerFile(
    {
      folderId: models.id,
      name: "shambler.mdl",
      path: "quake/models/shambler.mdl",
      size: 4096,
      kind: "model",
      hasPreview: true,
    },
    OPERATOR_DID,
  );

  // 5 textures in Textures folder (should cap at 4)
  const texFiles = [];
  for (let i = 1; i <= 5; i++) {
    texFiles.push(
      store.registerFile(
        {
          folderId: textures.id,
          name: `brick0${i}.png`,
          path: `quake/textures/brick0${i}.png`,
          size: 512,
          kind: "texture",
          hasPreview: false,
        },
        OPERATOR_DID,
      ),
    );
  }

  const rootFolders = store.listFolders();
  assert.equal(rootFolders.length, 1);
  const quake = rootFolders[0]!;
  // Root has no direct previewable files, so it pulls from children (Models then Textures alphabetically) up to 4
  assert.equal(quake.previewFiles.length, 4);
  assert.deepEqual(
    quake.previewFiles.map((f) => ({
      id: f.id,
      name: f.name,
      kind: f.kind,
      has_preview: f.has_preview,
    })),
    [
      { id: shambler.id, name: "shambler.mdl", kind: "model", has_preview: 1 },
      {
        id: texFiles[0]!.id,
        name: "brick01.png",
        kind: "texture",
        has_preview: 0,
      },
      {
        id: texFiles[1]!.id,
        name: "brick02.png",
        kind: "texture",
        has_preview: 0,
      },
      {
        id: texFiles[2]!.id,
        name: "brick03.png",
        kind: "texture",
        has_preview: 0,
      },
    ],
  );

  // Check getFolder and subfolders
  const detail = store.getFolder({ slug: "quake" });
  assert.ok(detail);
  assert.equal(detail.folder.previewFiles.length, 4);
  const subByName = new Map(detail.subfolders.map((s) => [s.name, s]));
  assert.equal(subByName.get("Sounds")!.previewFiles.length, 0);
  assert.equal(subByName.get("Models")!.previewFiles.length, 1);
  assert.equal(subByName.get("Textures")!.previewFiles.length, 4);
});

test("listFolderTreeFiles: returns approved subtree files ordered by path and respects limit", async () => {
  const store = await createTestStore();

  const root = store.createFolder({ name: "Id1" }, OPERATOR_DID);
  const maps = store.createFolder(
    { name: "Maps", parentId: root.id },
    OPERATOR_DID,
  );
  const tex = store.createFolder(
    { name: "Textures", parentId: maps.id },
    OPERATOR_DID,
  );
  const other = store.createFolder({ name: "Other" }, OPERATOR_DID);

  store.registerFile(
    {
      folderId: tex.id,
      name: "wall.png",
      path: "id1/maps/textures/wall.png",
      size: 200,
    },
    OPERATOR_DID,
  );
  store.registerFile(
    {
      folderId: maps.id,
      name: "e1m1.bsp",
      path: "id1/maps/e1m1.bsp",
      size: 8192,
    },
    OPERATOR_DID,
  );
  store.registerFile(
    {
      folderId: root.id,
      name: "palette.lmp",
      path: "id1/palette.lmp",
      size: 768,
    },
    OPERATOR_DID,
  );
  store.registerFile(
    {
      folderId: other.id,
      name: "unrelated.png",
      path: "other/unrelated.png",
      size: 100,
    },
    OPERATOR_DID,
  );

  const treeFiles = store.listFolderTreeFiles({ folderId: root.id });
  assert.deepEqual(
    treeFiles.map((f) => f.path),
    ["id1/maps/e1m1.bsp", "id1/maps/textures/wall.png", "id1/palette.lmp"],
  );

  // Respects limit
  const limited = store.listFolderTreeFiles({ folderId: root.id, limit: 2 });
  assert.deepEqual(
    limited.map((f) => f.path),
    ["id1/maps/e1m1.bsp", "id1/maps/textures/wall.png"],
  );

  // Nonexistent folder returns empty array
  assert.deepEqual(store.listFolderTreeFiles({ folderId: "missing" }), []);

  // Public orb query via invoke() works anonymously
  const invoked = (await store.invoke(
    "listFolderTreeFiles",
    { folderId: maps.id },
    null,
  )) as Array<{ path: string }>;
  assert.deepEqual(
    invoked.map((f) => f.path),
    ["id1/maps/e1m1.bsp", "id1/maps/textures/wall.png"],
  );
});

test("moveFolder: updates slugs, descendant paths, preview_path, and returns R2 renames", async () => {
  const store = await createTestStore();

  const games = store.createFolder({ name: "Games" }, OPERATOR_DID);
  const quake = store.createFolder({ name: "Quake" }, OPERATOR_DID);
  const textures = store.createFolder(
    { name: "Textures", parentId: quake.id },
    OPERATOR_DID,
  );
  const metal = store.createFolder(
    { name: "Metal", parentId: textures.id },
    OPERATOR_DID,
  );

  // Set custom _folder-preview.png on both quake and textures
  store.updateFolder(
    { id: quake.id, previewPath: "quake/_folder-preview.png" },
    OPERATOR_DID,
  );
  store.updateFolder(
    { id: textures.id, previewPath: "quake/textures/_folder-preview.png" },
    OPERATOR_DID,
  );

  // Register files across the moved subtree (one with .preview.png, one without)
  store.registerFile(
    {
      folderId: quake.id,
      name: "e1m1.bsp",
      path: "quake/e1m1.bsp",
      size: 5000,
      hasPreview: true,
    },
    OPERATOR_DID,
  );
  store.registerFile(
    {
      folderId: metal.id,
      name: "rust.png",
      path: "quake/textures/metal/rust.png",
      size: 600,
      hasPreview: false,
    },
    OPERATOR_DID,
  );

  // Move `quake` under `games`
  const moved = store.moveFolder(
    { id: quake.id, targetParentId: games.id },
    OPERATOR_DID,
  );

  assert.equal(moved.folder.id, quake.id);
  assert.equal(moved.folder.parent_id, games.id);
  assert.equal(moved.folder.slug, "games/quake");
  assert.equal(moved.folder.preview_path, "games/quake/_folder-preview.png");
  assert.equal(moved.folder.totalFileCount, 2);
  assert.equal(moved.folder.previewFiles.length, 2);

  // Verify descendant slugs & preview_path updated
  const texturesDetail = store.getFolder({ slug: "games/quake/textures" });
  assert.ok(texturesDetail);
  assert.equal(texturesDetail.folder.id, textures.id);
  assert.equal(
    texturesDetail.folder.preview_path,
    "games/quake/textures/_folder-preview.png",
  );

  const metalDetail = store.getFolder({ slug: "games/quake/textures/metal" });
  assert.ok(metalDetail);
  assert.equal(metalDetail.folder.id, metal.id);
  assert.equal(
    metalDetail.files[0]!.path,
    "games/quake/textures/metal/rust.png",
  );

  // Old slugs no longer resolve
  assert.equal(store.getFolder({ slug: "quake" }), null);
  assert.equal(store.getFolder({ slug: "quake/textures/metal" }), null);

  // Verify all R2 object renames (folder previews + files + .preview.png + BSP sidecars)
  assert.deepEqual(
    moved.renames.toSorted((a, b) => a.from.localeCompare(b.from)),
    [
      {
        from: "quake/_folder-preview.png",
        to: "games/quake/_folder-preview.png",
      },
      {
        from: "quake/e1m1.artbin-bsp.json",
        to: "games/quake/e1m1.artbin-bsp.json",
      },
      {
        from: "quake/e1m1.bsp",
        to: "games/quake/e1m1.bsp",
      },
      {
        from: "quake/e1m1.bsp.preview.png",
        to: "games/quake/e1m1.bsp.preview.png",
      },
      {
        from: "quake/e1m1.bsp.thumbnail.webp",
        to: "games/quake/e1m1.bsp.thumbnail.webp",
      },
      {
        from: "quake/e1m1.tea-maps-walkability.json",
        to: "games/quake/e1m1.tea-maps-walkability.json",
      },
      {
        from: "quake/textures/_folder-preview.png",
        to: "games/quake/textures/_folder-preview.png",
      },
      {
        from: "quake/textures/metal/rust.png",
        to: "games/quake/textures/metal/rust.png",
      },
    ],
  );

  // Moving `metal` all the way to root (targetParentId: null)
  const toRoot = store.moveFolder(
    { id: metal.id, targetParentId: null },
    OPERATOR_DID,
  );
  assert.equal(toRoot.folder.parent_id, null);
  assert.equal(toRoot.folder.slug, "metal");
  assert.deepEqual(toRoot.renames, [
    {
      from: "games/quake/textures/metal/rust.png",
      to: "metal/rust.png",
    },
  ]);

  // No-op move returns empty renames
  const noop = store.moveFolder(
    { id: metal.id, targetParentId: null },
    OPERATOR_DID,
  );
  assert.deepEqual(noop.renames, []);
});

test("moveFolder: rejects self-move, descendant cycles, missing targets, and unauthorized callers", async () => {
  const store = await createTestStore();

  const a = store.createFolder({ name: "A" }, OPERATOR_DID);
  const b = store.createFolder({ name: "B", parentId: a.id }, OPERATOR_DID);
  const c = store.createFolder({ name: "C", parentId: b.id }, OPERATOR_DID);

  // Self-move
  assert.throws(
    () => store.moveFolder({ id: a.id, targetParentId: a.id }, OPERATOR_DID),
    OrbValidationError,
  );

  // Direct child cycle
  assert.throws(
    () => store.moveFolder({ id: a.id, targetParentId: b.id }, OPERATOR_DID),
    OrbValidationError,
  );

  // Grandchild cycle
  assert.throws(
    () => store.moveFolder({ id: a.id, targetParentId: c.id }, OPERATOR_DID),
    OrbValidationError,
  );

  // Missing target parent
  assert.throws(
    () =>
      store.moveFolder(
        { id: a.id, targetParentId: "does-not-exist" },
        OPERATOR_DID,
      ),
    OrbValidationError,
  );

  // Missing source folder
  assert.throws(
    () =>
      store.moveFolder(
        { id: "does-not-exist", targetParentId: null },
        OPERATOR_DID,
      ),
    OrbValidationError,
  );

  // Operator auth enforcement (direct + orb invoke)
  assert.throws(
    () => store.moveFolder({ id: c.id, targetParentId: null }, STRANGER_DID),
    OrbAuthError,
  );
  await assert.rejects(
    () =>
      store.invoke(
        "moveFolder",
        { id: c.id, targetParentId: null },
        { did: STRANGER_DID, handle: "stranger.test" },
      ),
    OrbAuthError,
  );

  // Authorized orb invoke succeeds
  const result = (await store.invoke(
    "moveFolder",
    { id: c.id, targetParentId: null },
    { did: OPERATOR_DID, handle: "jack.test" },
  )) as { folder: { slug: string; parent_id: string | null } };
  assert.equal(result.folder.slug, "c");
  assert.equal(result.folder.parent_id, null);
});

test("large folder pagination, directOnly alphabetical listFiles, and prev/next file siblings", async () => {
  const store = await createTestStore();
  const pack = store.createFolder(
    { name: "Marlin Seamless Textures" },
    OPERATOR_DID,
  );
  const sub = store.createFolder(
    { name: "Bonus", parentId: pack.id },
    OPERATOR_DID,
  );

  // Register 135 direct files (exceeding SQLite 80-item batch threshold) + 1 subfolder file
  for (let i = 1; i <= 135; i += 1) {
    const num = String(i).padStart(3, "0");
    const file = store.registerFile(
      {
        folderId: pack.id,
        name: `tex_${num}.png`,
        path: `marlin-seamless-textures/tex_${num}.png`,
        size: 100 + i,
      },
      OPERATOR_DID,
    );
    if (i % 45 === 0) {
      store.tagFile({ fileId: file.id, tagName: "seamless" }, OPERATOR_DID);
    }
  }
  store.registerFile(
    {
      folderId: sub.id,
      name: "tex_000_sub.png",
      path: "marlin-seamless-textures/bonus/tex_000_sub.png",
      size: 250,
    },
    OPERATOR_DID,
  );

  // Page 1 via getFolder (limit 60, offset 0)
  const page1 = store.getFolder({
    slug: "marlin-seamless-textures",
    limit: 60,
    offset: 0,
  })!;
  assert.equal(page1.totalDirectFiles, 135);
  assert.equal(page1.folder.totalFileCount, 136);
  assert.equal(page1.files.length, 60);
  assert.equal(page1.hasMoreFiles, true);
  assert.equal(page1.files[0]!.name, "tex_001.png");
  assert.equal(page1.files[59]!.name, "tex_060.png");

  // Page 2 & 3 via listFiles({ folderId, directOnly: true, sort: "name" }) match getFolder order 100%
  const page2 = store.listFiles({
    folderId: pack.id,
    directOnly: true,
    sort: "name",
    limit: 60,
    offset: 60,
  });
  assert.equal(page2.total, 135);
  assert.equal(page2.files.length, 60);
  assert.equal(page2.hasMore, true);
  assert.equal(page2.files[0]!.name, "tex_061.png");
  assert.equal(page2.files[59]!.name, "tex_120.png");

  const page3 = store.listFiles({
    folderId: pack.id,
    directOnly: true,
    sort: "name",
    limit: 60,
    offset: 120,
  });
  assert.equal(page3.files.length, 15);
  assert.equal(page3.hasMore, false);
  assert.equal(page3.files[0]!.name, "tex_121.png");
  assert.equal(page3.files[14]!.name, "tex_135.png");
  assert.equal(page3.files[14]!.tags[0]?.slug, "seamless");

  // Prev / next sibling navigation on getFile
  const firstDetail = store.getFile({
    path: "marlin-seamless-textures/tex_001.png",
  })!;
  assert.equal(firstDetail.prevFile, null);
  assert.equal(firstDetail.nextFile?.name, "tex_002.png");

  const midDetail = store.getFile({
    path: "marlin-seamless-textures/tex_060.png",
  })!;
  assert.equal(midDetail.prevFile?.name, "tex_059.png");
  assert.equal(midDetail.nextFile?.name, "tex_061.png");

  const lastDetail = store.getFile({
    path: "marlin-seamless-textures/tex_135.png",
  })!;
  assert.equal(lastDetail.prevFile?.name, "tex_134.png");
  assert.equal(lastDetail.nextFile, null);
});
