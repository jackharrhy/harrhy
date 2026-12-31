import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "node:test";
import { createNodeSqlStorage } from "@harrhy/orbit";
import { createArtbinStore } from "../src/orbs/artbin/store.ts";

const OP_DID = "did:plc:operator";

async function createSeededStore() {
  const storage = createNodeSqlStorage(new DatabaseSync(":memory:"));
  const store = await createArtbinStore(storage, { operatorDid: OP_DID });

  const quake = store.createFolder({ name: "Quake" }, OP_DID);
  const quakeMaps = store.createFolder(
    { name: "Maps", parentId: quake.id },
    OP_DID,
  );
  const quakeTex = store.createFolder(
    { name: "Textures", parentId: quake.id },
    OP_DID,
  );
  const skybox = store.createFolder({ name: "Skybox" }, OP_DID);

  const fMap1 = store.registerFile(
    {
      folderId: quakeMaps.id,
      name: "dm6.bsp",
      path: "quake/maps/dm6.bsp",
      size: 6_200_000,
      kind: "map",
      source: "id1",
      sourceArchive: "pak0.pak",
      sha256:
        "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      hasPreview: false,
    },
    OP_DID,
  );

  const fMap2 = store.registerFile(
    {
      folderId: quakeMaps.id,
      name: "e1m1.bsp",
      path: "quake/maps/e1m1.bsp",
      size: 1_500_000,
      kind: "map",
      source: "id1",
      sourceArchive: "pak0.pak",
      sha256:
        "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      hasPreview: true,
    },
    OP_DID,
  );

  const fTex1 = store.registerFile(
    {
      folderId: quakeTex.id,
      name: "brick_wall_01.tga",
      path: "quake/textures/brick_wall_01.tga",
      size: 65_536,
      kind: "texture",
      width: 128,
      height: 128,
      source: "texturetown",
      sourceArchive: "bricks-vol1.zip",
      sha256:
        "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
      hasPreview: true,
    },
    OP_DID,
  );

  const fTex2 = store.registerFile(
    {
      folderId: quakeTex.id,
      name: "metal_trim_q1.png",
      path: "quake/textures/metal_trim_q1.png",
      size: 131_072,
      kind: "texture",
      width: 64,
      height: 128,
      source: "texturetown",
      sourceArchive: "metal-vol2.zip",
      sha256:
        "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
      hasPreview: true,
    },
    OP_DID,
  );

  const fNonPot = store.registerFile(
    {
      folderId: quakeTex.id,
      name: "banner_ui.png",
      path: "quake/textures/banner_ui.png",
      size: 40_000,
      kind: "texture",
      width: 300,
      height: 100,
      source: "sadgrl",
      sha256:
        "dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
      hasPreview: true,
    },
    OP_DID,
  );

  const fRootSky = store.registerFile(
    {
      folderId: skybox.id,
      name: "day_up.tga",
      path: "skybox/day_up.tga",
      size: 262_144,
      kind: "texture",
      width: 256,
      height: 256,
      source: "katamari",
      sha256:
        "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee",
      hasPreview: true,
    },
    OP_DID,
  );

  const fNoExt = store.registerFile(
    {
      folderId: quake.id,
      name: "README",
      path: "quake/README",
      size: 512,
      kind: "other",
      hasPreview: false,
    },
    OP_DID,
  );

  store.tagFile({ fileId: fTex1.id, tagName: "brick" }, OP_DID);
  store.tagFile({ fileId: fTex1.id, tagName: "tileable" }, OP_DID);
  store.tagFile({ fileId: fTex2.id, tagName: "metal" }, OP_DID);
  store.tagFile({ fileId: fTex2.id, tagName: "tileable" }, OP_DID);
  store.tagFile({ fileId: fRootSky.id, tagName: "sky" }, OP_DID);

  return {
    storage,
    store,
    folders: { quake, quakeMaps, quakeTex, skybox },
    files: { fMap1, fMap2, fTex1, fTex2, fNonPot, fRootSky, fNoExt },
  };
}

describe("ArtbinOrb expressive search & facets", () => {
  it("resolves folder slugs recursively, supports directOnly, pathPrefix, and normalized pathGlob", async () => {
    const { store } = await createSeededStore();

    const quakeMaps = store.listFiles({
      folder: "quake",
      ext: ".BSP",
      sort: "size_desc",
    });
    assert.deepEqual(
      quakeMaps.files.map((f) => f.name),
      ["dm6.bsp", "e1m1.bsp"],
    );

    const quakeDirect = store.listFiles({ folder: "quake", directOnly: true });
    assert.deepEqual(
      quakeDirect.files.map((f) => f.name),
      ["README"],
    );

    const byPrefix = store.listFiles({
      pathPrefix: "quake/maps/",
      sort: "name",
    });
    assert.deepEqual(
      byPrefix.files.map((f) => f.name),
      ["dm6.bsp", "e1m1.bsp"],
    );

    // Leading **/ must match root-level skybox/day_up.tga as well as nested paths
    const byGlob = store.listFiles({ pathGlob: "**/skybox/*.tga" });
    assert.deepEqual(
      byGlob.files.map((f) => f.path),
      ["skybox/day_up.tga"],
    );
  });

  it("supports FTS5 trigram search, BM25 relevance, short-term fallback, and special-char safety", async () => {
    const { store } = await createSeededStore();

    const fts = store.listFiles({ q: "brick", sort: "relevance" });
    assert.deepEqual(
      fts.files.map((f) => f.name),
      ["brick_wall_01.tga"],
    );

    // Short 2-char token falls back cleanly and matches name/path/source_archive
    const shortQ = store.listFiles({ q: "q1" });
    assert.deepEqual(
      shortQ.files.map((f) => f.name),
      ["metal_trim_q1.png"],
    );

    // FTS5 operator/punctuation characters must never throw syntax errors
    const weird = store.listFiles({ q: 'NOT "foo:bar" -baz OR NEAR/2' });
    assert.equal(weird.files.length, 0);
    assert.equal(weird.total, 0);
  });

  it("keeps ext and FTS5 synchronized via triggers on rename and delete", async () => {
    const { store, files } = await createSeededStore();

    store.updateFile(
      { id: files.fTex1.id, name: "cobblestone_floor.png" },
      OP_DID,
    );
    assert.equal(
      store.listFiles({ ext: "png", q: "cobblestone" }).files.length,
      1,
    );
    // path still contains brick_wall_01.tga until deleted, while old ext "tga" no longer matches fTex1
    assert.equal(
      store.listFiles({ ext: "tga", q: "cobblestone" }).files.length,
      0,
    );

    store.deleteFile({ id: files.fTex1.id }, OP_DID);
    assert.equal(store.listFiles({ q: "cobblestone" }).files.length, 0);
    assert.equal(store.listFiles({ q: "brick_wall" }).files.length, 0);
  });

  it("filters by dimensions, powerOfTwo, squareOnly, aspect, and sorts NULLS LAST on pixels_asc", async () => {
    const { store } = await createSeededStore();

    const pot = store.listFiles({ powerOfTwo: true, sort: "pixels_asc" });
    assert.deepEqual(
      pot.files.map((f) => `${f.name}:${f.width}x${f.height}`),
      [
        "metal_trim_q1.png:64x128",
        "brick_wall_01.tga:128x128",
        "day_up.tga:256x256",
      ],
    );

    const sq = store.listFiles({
      squareOnly: true,
      minWidth: 128,
      maxWidth: 256,
      sort: "width_desc",
    });
    assert.deepEqual(
      sq.files.map((f) => f.name),
      ["day_up.tga", "brick_wall_01.tga"],
    );

    const landscape = store.listFiles({ aspect: "landscape" });
    assert.deepEqual(
      landscape.files.map((f) => f.name),
      ["banner_ui.png"],
    );

    const portrait = store.listFiles({ aspect: "portrait" });
    assert.deepEqual(
      portrait.files.map((f) => f.name),
      ["metal_trim_q1.png"],
    );

    // pixels_asc must put NULL-dimension files (maps/README) AFTER textured files
    const allByPixels = store.listFiles({ sort: "pixels_asc" });
    assert.equal(allByPixels.files[0]?.name, "metal_trim_q1.png");
    assert.equal(allByPixels.files[allByPixels.files.length - 1]?.width, null);
  });

  it("supports multi-tag AND/OR/NOT, duplicatesOnly, size bounds, and includeTags/includeTotal=false", async () => {
    const { store } = await createSeededStore();

    const andTags = store.listFiles({ tags: ["tileable", "brick"] });
    assert.deepEqual(
      andTags.files.map((f) => f.name),
      ["brick_wall_01.tga"],
    );

    const orNot = store.listFiles({
      anyTags: ["tileable", "sky"],
      excludeTags: ["metal"],
      sort: "name",
    });
    assert.deepEqual(
      orNot.files.map((f) => f.name),
      ["brick_wall_01.tga", "day_up.tga"],
    );

    const dupes = store.listFiles({ duplicatesOnly: true });
    assert.deepEqual(
      dupes.files.map((f) => f.name),
      ["brick_wall_01.tga", "metal_trim_q1.png"],
    );

    const big = store.listFiles({
      minSize: 1_000_000,
      includeTags: false,
      includeTotal: false,
    });
    assert.equal(big.files.length, 2);
    assert.deepEqual(big.files[0]?.tags, []);
  });

  it("computes fileFacets across all 5 dimensions and passes Orb policy invoke", async () => {
    const { store } = await createSeededStore();

    const res = (await store.invoke(
      "fileFacets",
      {
        folder: "quake",
        groupBy: ["kind", "ext", "resolution", "source", "folder"],
      },
      null,
    )) as ReturnType<typeof store.fileFacets>;

    assert.equal(res.totalFiles, 6);
    assert.equal(res.facets.kind?.find((b) => b.value === "texture")?.count, 3);
    assert.equal(res.facets.ext?.find((b) => b.value === "bsp")?.count, 2);
    assert.equal(res.facets.ext?.find((b) => b.value === "(none)")?.count, 1);
    assert.equal(
      res.facets.resolution?.find((b) => b.value === "128x128")?.count,
      1,
    );
    assert.equal(
      res.facets.source?.find((b) => b.value === "texturetown")?.count,
      2,
    );
    assert.equal(
      res.facets.folder?.find((b) => b.value === "quake/textures")?.count,
      3,
    );
  });

  it("uses FTS5 and targeted indexes in EXPLAIN QUERY PLAN", async () => {
    const { storage } = await createSeededStore();
    storage.exec("ANALYZE");

    const ftsPlan = storage
      .exec(
        `EXPLAIN QUERY PLAN SELECT f.id FROM artbin_files f INNER JOIN artbin_files_fts ON f.rowid = artbin_files_fts.rowid WHERE artbin_files_fts MATCH '"brick"' AND f.status = 'approved'`,
      )
      .toArray()
      .map((r) => String(r.detail))
      .join(" | ");
    assert.match(ftsPlan, /artbin_files_fts/i);

    const extPlan = storage
      .exec(
        `EXPLAIN QUERY PLAN SELECT id FROM artbin_files WHERE status = 'approved' AND ext = 'bsp'`,
      )
      .toArray()
      .map((r) => String(r.detail))
      .join(" | ");
    assert.match(extPlan, /idx_artbin_files_status_ext_created/i);

    const dimsPlan = storage
      .exec(
        `EXPLAIN QUERY PLAN SELECT id FROM artbin_files WHERE status = 'approved' AND width = 128 AND height = 128`,
      )
      .toArray()
      .map((r) => String(r.detail))
      .join(" | ");
    assert.match(dimsPlan, /idx_artbin_files_status_dims_kind/i);

    const tagPlan = storage
      .exec(
        `EXPLAIN QUERY PLAN SELECT file_id FROM artbin_file_tags WHERE tag_id = 't1'`,
      )
      .toArray()
      .map((r) => String(r.detail))
      .join(" | ");
    assert.match(tagPlan, /idx_artbin_file_tags_tag_file/i);
  });
});
