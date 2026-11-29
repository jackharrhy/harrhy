import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  exportMapsServiceBundle,
  MAX_PROJECT_ASSET_BYTES,
  parseCliArgs,
  sortFoldersTopologically,
} from "../maps-export.mjs";

const CLI_PATH = fileURLToPath(new URL("../maps-export.mjs", import.meta.url));

function createMapsSchema(db) {
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE users (
      id TEXT PRIMARY KEY,
      auth_subject TEXT NOT NULL UNIQUE,
      username TEXT NOT NULL,
      display_name TEXT NOT NULL,
      is_admin INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE automation_grants (
      code_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE automation_sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE oauth_transactions (
      state_hash TEXT PRIMARY KEY,
      transaction_json TEXT NOT NULL,
      return_to TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    );
    CREATE TABLE projects (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      game TEXT NOT NULL CHECK(game IN ('quake','goldsrc','gower')),
      created_by TEXT NOT NULL REFERENCES users(id),
      archived_at INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE project_members (
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK(role IN ('owner','editor','viewer')),
      PRIMARY KEY(project_id, user_id)
    );
    CREATE TABLE folders (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      parent_id TEXT REFERENCES folders(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      UNIQUE(user_id, parent_id, name)
    );
    CREATE TABLE folder_projects (
      folder_id TEXT NOT NULL REFERENCES folders(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      PRIMARY KEY(folder_id, project_id)
    );
    CREATE TABLE maps (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      format TEXT NOT NULL CHECK(format IN ('valve-220','quake')),
      created_by TEXT NOT NULL REFERENCES users(id),
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      UNIQUE(project_id, name)
    );
    CREATE TABLE resource_mounts (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      ordinal INTEGER NOT NULL,
      provider TEXT NOT NULL,
      provider_asset_id TEXT NOT NULL,
      expected_sha256 TEXT NOT NULL,
      kind TEXT NOT NULL,
      display_name TEXT NOT NULL,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_by TEXT NOT NULL REFERENCES users(id),
      created_at INTEGER NOT NULL,
      UNIQUE(project_id, ordinal)
    );
    CREATE TABLE builds (
      id TEXT PRIMARY KEY,
      map_id TEXT NOT NULL REFERENCES maps(id) ON DELETE CASCADE,
      requested_by TEXT NOT NULL REFERENCES users(id),
      map_version INTEGER NOT NULL,
      profile_id TEXT NOT NULL,
      quality TEXT NOT NULL CHECK(quality IN ('preview','final')),
      status TEXT NOT NULL CHECK(status IN ('queued','running','succeeded','failed','cancelled')),
      source_sha256 TEXT,
      result_json TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);
}

async function writeFileBlob(blobsDir, content) {
  const bytes = Buffer.from(content);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const targetDir = join(blobsDir, sha256.slice(0, 2));
  await mkdir(targetDir, { recursive: true });
  await writeFile(join(targetDir, sha256.slice(2)), bytes);
  return { sha256, size: bytes.byteLength };
}

async function seedFixture(baseDir) {
  const dbPath = join(baseDir, "maps.db");
  const blobsDir = join(baseDir, "blobs");
  await mkdir(blobsDir, { recursive: true });

  const wadBlob = await writeFileBlob(blobsDir, "WAD2-fixture-content");
  const bspBlob = await writeFileBlob(blobsDir, "BSP-compiled-artifact");
  const orphanBlob = await writeFileBlob(blobsDir, "unreferenced-orphan-blob");

  const db = new DatabaseSync(dbPath);
  try {
    createMapsSchema(db);
    db.prepare("INSERT INTO users VALUES (?, ?, ?, ?, ?, ?, ?)").run(
      "00000000-0000-4000-8000-000000000001",
      "oidc|alice",
      "alice",
      "Alice",
      1,
      100,
      100,
    );
    db.prepare("INSERT INTO projects VALUES (?, ?, ?, ?, ?, ?, ?)").run(
      "01jabc234def",
      "Test Project",
      "quake",
      "00000000-0000-4000-8000-000000000001",
      null,
      200,
      200,
    );
    db.prepare("INSERT INTO project_members VALUES (?, ?, ?)").run(
      "01jabc234def",
      "00000000-0000-4000-8000-000000000001",
      "owner",
    );

    // Insert child folder referencing root folder (disable FK temporarily to test created_at/order edge)
    db.exec("PRAGMA foreign_keys = OFF;");
    db.prepare("INSERT INTO folders VALUES (?, ?, ?, ?, ?)").run(
      "folder-child",
      "00000000-0000-4000-8000-000000000001",
      "folder-root",
      "Child",
      10,
    );
    db.prepare("INSERT INTO folders VALUES (?, ?, ?, ?, ?)").run(
      "folder-root",
      "00000000-0000-4000-8000-000000000001",
      null,
      "Root",
      20,
    );
    db.exec("PRAGMA foreign_keys = ON;");

    db.prepare("INSERT INTO folder_projects VALUES (?, ?)").run(
      "folder-child",
      "01jabc234def",
    );
    db.prepare("INSERT INTO maps VALUES (?, ?, ?, ?, ?, ?, ?)").run(
      "01jmap567xyz",
      "01jabc234def",
      "e1m1",
      "valve-220",
      "00000000-0000-4000-8000-000000000001",
      300,
      300,
    );
    db.prepare(
      "INSERT INTO resource_mounts VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).run(
      "mount-1",
      "01jabc234def",
      0,
      "artbin",
      "asset-1",
      wadBlob.sha256,
      "wad",
      "base.wad",
      JSON.stringify({
        size: wadBlob.size,
        mimeType: "application/octet-stream",
      }),
      "00000000-0000-4000-8000-000000000001",
      400,
    );
    db.prepare(
      "INSERT INTO builds VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).run(
      "build-done",
      "01jmap567xyz",
      "00000000-0000-4000-8000-000000000001",
      2,
      "quake-default",
      "final",
      "succeeded",
      wadBlob.sha256,
      JSON.stringify({
        artifacts: [
          { name: "e1m1.bsp", sha256: bspBlob.sha256, size: bspBlob.size },
        ],
      }),
      500,
      510,
    );
    db.prepare(
      "INSERT INTO builds VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).run(
      "build-running",
      "01jmap567xyz",
      "00000000-0000-4000-8000-000000000001",
      3,
      "quake-default",
      "preview",
      "running",
      null,
      null,
      600,
      605,
    );

    // Ephemeral auth rows that must be dropped
    db.prepare("INSERT INTO sessions VALUES (?, ?, ?, ?)").run(
      "sess-hash",
      "00000000-0000-4000-8000-000000000001",
      9999999999999,
      100,
    );
    db.prepare("INSERT INTO oauth_transactions VALUES (?, ?, ?, ?)").run(
      "state-hash",
      "{}",
      "/",
      9999999999999,
    );
  } finally {
    db.close();
  }

  return { dbPath, blobsDir, wadBlob, bspBlob, orphanBlob };
}

test("exportMapsServiceBundle exports durable tables, sorts folders topologically, normalizes builds, and stages verified blobs", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "maps-export-happy-"));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const outDir = join(dir, "out");
  const { dbPath, blobsDir, wadBlob, bspBlob, orphanBlob } =
    await seedFixture(dir);

  const result = await exportMapsServiceBundle({
    dbPath,
    blobsDir,
    outDir,
    copyBlobs: true,
  });

  assert.equal(result.summary.users, 1);
  assert.equal(result.summary.projects, 1);
  assert.equal(result.summary.folders, 2);
  assert.equal(result.summary.maps, 1);
  assert.equal(result.summary.normalizedBuildsCount, 1);
  assert.equal(result.summary.verifiedBlobsCount, 2);
  assert.equal(result.summary.orphanBlobsCount, 1);
  assert.equal(result.summary.droppedEphemeralCounts.sessions, 1);
  assert.equal(result.summary.droppedEphemeralCounts.oauth_transactions, 1);

  // Root folder must precede child folder despite earlier child created_at
  assert.deepEqual(
    result.exportBundle.tables.folders.map((folder) => folder.id),
    ["folder-root", "folder-child"],
  );

  // Ephemeral tables omitted from export
  assert.equal("sessions" in result.exportBundle.tables, false);
  assert.equal("oauth_transactions" in result.exportBundle.tables, false);

  // Running build normalized to failed
  const normalized = result.exportBundle.tables.builds.find(
    (build) => build.id === "build-running",
  );
  assert.equal(normalized.status, "failed");
  assert.match(
    normalized.result_json,
    /Build interrupted by service migration/,
  );

  // Blobs mapped to blobs/<sha256> and copied when copyBlobs=true
  const keys = result.blobsPlan.objects.map((object) => object.targetKey);
  assert.deepEqual(
    keys,
    [`blobs/${bspBlob.sha256}`, `blobs/${wadBlob.sha256}`].toSorted(),
  );
  assert.deepEqual(
    result.blobsPlan.orphanBlobs.map((item) => item.sha256),
    [orphanBlob.sha256],
  );

  const stagedWad = await readFile(
    join(outDir, "blobs", wadBlob.sha256),
    "utf8",
  );
  assert.equal(stagedWad, "WAD2-fixture-content");

  const writtenExport = JSON.parse(
    await readFile(join(outDir, "maps-service-export.json"), "utf8"),
  );
  assert.equal(writtenExport.tables.maps[0].id, "01jmap567xyz");
});

test("exportMapsServiceBundle rejects folder cycles, missing blobs, hash mismatches, size mismatches, and FK violations", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "maps-export-fail-"));
  t.after(() => rm(dir, { recursive: true, force: true }));

  assert.throws(
    () =>
      sortFoldersTopologically([
        { id: "a", parent_id: "b", created_at: 1 },
        { id: "b", parent_id: "a", created_at: 2 },
      ]),
    /cycle/i,
  );

  // 1. Hash mismatch on disk
  const hashCaseDir = join(dir, "hash-mismatch");
  await mkdir(hashCaseDir, { recursive: true });
  const hashFixture = await seedFixture(hashCaseDir);
  await writeFile(
    join(
      hashFixture.blobsDir,
      hashFixture.wadBlob.sha256.slice(0, 2),
      hashFixture.wadBlob.sha256.slice(2),
    ),
    "TAMPERED-CONTENT-LEN",
  );
  await assert.rejects(
    exportMapsServiceBundle({
      dbPath: hashFixture.dbPath,
      blobsDir: hashFixture.blobsDir,
    }),
    /SHA-256 mismatch/,
  );

  // 2. Missing blob file
  const missingCaseDir = join(dir, "missing-blob");
  await mkdir(missingCaseDir, { recursive: true });
  const missingFixture = await seedFixture(missingCaseDir);
  await rm(
    join(
      missingFixture.blobsDir,
      missingFixture.bspBlob.sha256.slice(0, 2),
      missingFixture.bspBlob.sha256.slice(2),
    ),
  );
  await assert.rejects(
    exportMapsServiceBundle({
      dbPath: missingFixture.dbPath,
      blobsDir: missingFixture.blobsDir,
    }),
    /Missing referenced blob/,
  );

  // 3. Size mismatch against metadata_json.size
  const sizeCaseDir = join(dir, "size-mismatch");
  await mkdir(sizeCaseDir, { recursive: true });
  const sizeFixture = await seedFixture(sizeCaseDir);
  const dbSize = new DatabaseSync(sizeFixture.dbPath);
  dbSize
    .prepare(
      "UPDATE resource_mounts SET metadata_json = ? WHERE id = 'mount-1'",
    )
    .run(JSON.stringify({ size: 999999 }));
  dbSize.close();
  await assert.rejects(
    exportMapsServiceBundle({
      dbPath: sizeFixture.dbPath,
      blobsDir: sizeFixture.blobsDir,
    }),
    /size mismatch/i,
  );

  // 4. Foreign key violation
  const fkCaseDir = join(dir, "fk-violation");
  await mkdir(fkCaseDir, { recursive: true });
  const fkFixture = await seedFixture(fkCaseDir);
  const dbFk = new DatabaseSync(fkFixture.dbPath);
  dbFk.exec(
    "PRAGMA foreign_keys = OFF; DELETE FROM projects WHERE id = '01jabc234def';",
  );
  dbFk.close();
  await assert.rejects(
    exportMapsServiceBundle({
      dbPath: fkFixture.dbPath,
      blobsDir: fkFixture.blobsDir,
    }),
    /foreign_key_check/,
  );
});

test("maps-export CLI runs offline end-to-end", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "maps-export-cli-"));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const { dbPath, blobsDir } = await seedFixture(dir);
  const outDir = join(dir, "cli-out");

  const run = spawnSync(
    process.execPath,
    [CLI_PATH, "--db", dbPath, "--blobs", blobsDir, "--out", outDir],
    { encoding: "utf8" },
  );
  assert.equal(run.status, 0, run.stderr);
  const summary = JSON.parse(run.stdout);
  assert.equal(summary.verifiedBlobsCount, 2);
});

test("exportMapsServiceBundle deduplicates shared expected_sha256 per project and enforces MAX_PROJECT_ASSET_BYTES even when metadata_json omits size", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "maps-export-quota-"));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const userId = "00000000-0000-4000-8000-000000000001";
  const projectId = "01jabc234def";

  function createQuotaDb(dbPath, mounts) {
    const db = new DatabaseSync(dbPath);
    try {
      createMapsSchema(db);
      db.prepare("INSERT INTO users VALUES (?, ?, ?, ?, ?, ?, ?)").run(
        userId,
        "oidc|alice",
        "alice",
        "Alice",
        1,
        100,
        100,
      );
      db.prepare("INSERT INTO projects VALUES (?, ?, ?, ?, ?, ?, ?)").run(
        projectId,
        "Quota Project",
        "quake",
        userId,
        null,
        200,
        200,
      );
      const insertMount = db.prepare(
        "INSERT INTO resource_mounts VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      );
      for (const mount of mounts) {
        insertMount.run(
          mount.id,
          projectId,
          mount.ordinal,
          "upload",
          `asset-${mount.ordinal}`,
          mount.sha256,
          "wad",
          `asset-${mount.ordinal}.wad`,
          mount.metadataJson,
          userId,
          400 + mount.ordinal,
        );
      }
    } finally {
      db.close();
    }
  }

  // (a) 3 mounts in the same project sharing one 400 MiB expected_sha256 succeed (400 MiB unique <= 1 GiB)
  const sharedDir = join(dir, "shared-400mib");
  const sharedBlobsDir = join(sharedDir, "blobs");
  await mkdir(sharedBlobsDir, { recursive: true });
  const fourHundredMiB = 400 * 1024 * 1024;
  const sharedBlob = await writeFileBlob(
    sharedBlobsDir,
    Buffer.alloc(fourHundredMiB, 7),
  );
  const sharedDbPath = join(sharedDir, "maps.db");
  createQuotaDb(sharedDbPath, [
    {
      id: "mount-0",
      ordinal: 0,
      sha256: sharedBlob.sha256,
      metadataJson: JSON.stringify({ size: fourHundredMiB }),
    },
    {
      id: "mount-1",
      ordinal: 1,
      sha256: sharedBlob.sha256,
      metadataJson: JSON.stringify({ size: fourHundredMiB }),
    },
    {
      id: "mount-2",
      ordinal: 2,
      sha256: sharedBlob.sha256,
      metadataJson: "{}",
    },
  ]);

  const sharedResult = await exportMapsServiceBundle({
    dbPath: sharedDbPath,
    blobsDir: sharedBlobsDir,
  });
  assert.equal(sharedResult.summary.resourceMounts, 3);
  assert.equal(sharedResult.summary.verifiedBlobsCount, 1);
  assert.equal(sharedResult.blobsPlan.objects[0].references.length, 3);

  // Clean up large shared blob early to keep disk usage small
  await rm(sharedDir, { recursive: true, force: true });

  // (b1) 3 distinct expected_sha256 blobs totaling > 1 GiB via declared metadata_json.size reject
  const distinctDeclaredDir = join(dir, "distinct-declared");
  const distinctDeclaredBlobsDir = join(distinctDeclaredDir, "blobs");
  await mkdir(distinctDeclaredBlobsDir, { recursive: true });
  const distinctDeclaredDbPath = join(distinctDeclaredDir, "maps.db");
  createQuotaDb(distinctDeclaredDbPath, [
    {
      id: "mount-a",
      ordinal: 0,
      sha256: "a".repeat(64),
      metadataJson: JSON.stringify({ size: fourHundredMiB }),
    },
    {
      id: "mount-b",
      ordinal: 1,
      sha256: "b".repeat(64),
      metadataJson: JSON.stringify({ size: fourHundredMiB }),
    },
    {
      id: "mount-c",
      ordinal: 2,
      sha256: "c".repeat(64),
      metadataJson: JSON.stringify({ size: fourHundredMiB }),
    },
  ]);
  await assert.rejects(
    exportMapsServiceBundle({
      dbPath: distinctDeclaredDbPath,
      blobsDir: distinctDeclaredBlobsDir,
    }),
    new RegExp(
      `exceeds MAX_PROJECT_ASSET_BYTES \\(${MAX_PROJECT_ASSET_BYTES}\\)`,
    ),
  );

  // (b2) 3 distinct expected_sha256 blobs totaling > 1 GiB when metadata_json omits size reject after disk verification
  const distinctOmittedDir = join(dir, "distinct-omitted");
  const distinctOmittedBlobsDir = join(distinctOmittedDir, "blobs");
  await mkdir(distinctOmittedBlobsDir, { recursive: true });
  const chunkBuf = Buffer.alloc(360 * 1024 * 1024);
  const omittedMounts = [];
  for (let index = 0; index < 3; index += 1) {
    chunkBuf[0] = index + 1;
    const blob = await writeFileBlob(distinctOmittedBlobsDir, chunkBuf);
    omittedMounts.push({
      id: `omitted-${index}`,
      ordinal: index,
      sha256: blob.sha256,
      metadataJson: "{}",
    });
  }
  const distinctOmittedDbPath = join(distinctOmittedDir, "maps.db");
  createQuotaDb(distinctOmittedDbPath, omittedMounts);
  await assert.rejects(
    exportMapsServiceBundle({
      dbPath: distinctOmittedDbPath,
      blobsDir: distinctOmittedBlobsDir,
    }),
    /exceeds MAX_PROJECT_ASSET_BYTES/,
  );

  // (c) Conflicting declared sizes for the same expected_sha256 reject
  const conflictDir = join(dir, "conflict-size");
  const conflictBlobsDir = join(conflictDir, "blobs");
  await mkdir(conflictBlobsDir, { recursive: true });
  const conflictDbPath = join(conflictDir, "maps.db");
  createQuotaDb(conflictDbPath, [
    {
      id: "c-0",
      ordinal: 0,
      sha256: "d".repeat(64),
      metadataJson: JSON.stringify({ size: 100 }),
    },
    {
      id: "c-1",
      ordinal: 1,
      sha256: "d".repeat(64),
      metadataJson: JSON.stringify({ size: 200 }),
    },
  ]);
  await assert.rejects(
    exportMapsServiceBundle({
      dbPath: conflictDbPath,
      blobsDir: conflictBlobsDir,
    }),
    /Conflicting declared sizes/,
  );
});

test("maps-export parseCliArgs and CLI reject missing flag values", () => {
  assert.throws(
    () => parseCliArgs(["--db", "maps.db", "--blobs", "blobs", "--out"]),
    /Flag --out requires a value/,
  );
  assert.throws(
    () => parseCliArgs(["--db", "--blobs", "blobs"]),
    /Flag --db requires a value/,
  );

  const run = spawnSync(
    process.execPath,
    [CLI_PATH, "--db", "maps.db", "--blobs", "blobs", "--out"],
    { encoding: "utf8" },
  );
  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /Flag --out requires a value/);
});
