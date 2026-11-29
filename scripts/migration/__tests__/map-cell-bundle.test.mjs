import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  exportMapCellSnapshot,
  MAX_CHECKPOINTS,
  MAX_MAP_SOURCE_BYTES,
  parseCliArgs,
  validateMapCellBundle,
} from "../map-cell-bundle.mjs";

const CLI_PATH = fileURLToPath(
  new URL("../map-cell-bundle.mjs", import.meta.url),
);

function sha256Text(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function createMapCellDb(dbPath, mapId, options = {}) {
  const {
    mapVersion = 5,
    sourceText = '// Game: Quake\n{\n"classname" "worldspawn"\n}\n',
    checkpointCount = 1,
    corruptCheckpointHash = false,
    corruptStateHash = false,
  } = options;

  const db = new DatabaseSync(dbPath);
  try {
    db.exec(`
      CREATE TABLE _sql_schema_migrations (
        version INTEGER PRIMARY KEY,
        applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE map_state (
        singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
        map_id TEXT NOT NULL,
        map_version INTEGER NOT NULL,
        document_json TEXT NOT NULL,
        source_text TEXT NOT NULL,
        source_sha256 TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE operation_receipts (
        operation_id TEXT PRIMARY KEY,
        map_version INTEGER NOT NULL,
        source_sha256 TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        accepted_at INTEGER NOT NULL
      );
      CREATE TABLE operations (
        map_version INTEGER PRIMARY KEY,
        operation_id TEXT NOT NULL UNIQUE,
        operation_json TEXT NOT NULL
      );
      CREATE TABLE checkpoints (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        map_version INTEGER NOT NULL,
        source_text TEXT NOT NULL,
        source_sha256 TEXT NOT NULL,
        created_by TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      INSERT INTO _sql_schema_migrations(version) VALUES (1);
    `);

    const stateHash = corruptStateHash
      ? "0".repeat(64)
      : sha256Text(sourceText);
    db.prepare("INSERT INTO map_state VALUES (1, ?, ?, ?, ?, ?, ?)").run(
      mapId,
      mapVersion,
      JSON.stringify({ entities: [] }),
      sourceText,
      stateHash,
      1000,
    );

    db.prepare("INSERT INTO operation_receipts VALUES (?, ?, ?, ?, ?)").run(
      "op-1",
      mapVersion,
      stateHash,
      "user-1",
      999,
    );

    db.prepare("INSERT INTO operations VALUES (?, ?, ?)").run(
      mapVersion,
      "op-1",
      JSON.stringify({ operationId: "op-1", actorId: "user-1" }),
    );

    const cpInsert = db.prepare(
      "INSERT INTO checkpoints VALUES (?, ?, ?, ?, ?, ?, ?)",
    );
    for (let index = 0; index < checkpointCount; index += 1) {
      const cpSource = `// checkpoint ${index}\n`;
      const cpHash =
        corruptCheckpointHash && index === 0
          ? "f".repeat(64)
          : sha256Text(cpSource);
      cpInsert.run(
        `cp-${index}`,
        `Checkpoint ${index}`,
        index + 1,
        cpSource,
        cpHash,
        "user-1",
        500 + index,
      );
    }
  } finally {
    db.close();
  }
}

test("exportMapCellSnapshot preserves versioned map_state, operations, receipts, and checkpoints", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "map-cell-happy-"));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const dbPath = join(dir, "mapcell.sqlite");
  const mapsExportPath = join(dir, "maps-service-export.json");
  const outPath = join(dir, "01jmap567xyz.json");

  createMapCellDb(dbPath, "01jmap567xyz", {
    mapVersion: 12,
    checkpointCount: 2,
  });
  await writeFile(
    mapsExportPath,
    JSON.stringify({ tables: { maps: [{ id: "01jmap567xyz" }] } }),
  );

  const result = await exportMapCellSnapshot({
    dbPath,
    mapId: "01jmap567xyz",
    mapsExportPath,
    outPath,
  });

  assert.equal(result.validation.ok, true);
  assert.equal(result.validation.mapVersion, 12);
  assert.equal(result.validation.checkpointCount, 2);
  assert.equal(result.validation.operationCount, 1);
  assert.equal(result.validation.receiptCount, 1);

  const written = JSON.parse(await readFile(outPath, "utf8"));
  assert.equal(written.mapState.map_version, 12);
  assert.equal(written.checkpoints.length, 2);
});

test("exportMapCellSnapshot and validateMapCellBundle reject >2 MiB source, hash mismatches, mapId mismatches, and >100 checkpoints", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "map-cell-fail-"));
  t.after(() => rm(dir, { recursive: true, force: true }));

  // 1. Source > 2 MiB
  const largePath = join(dir, "large.sqlite");
  createMapCellDb(largePath, "01jmap567xyz", {
    sourceText: "a".repeat(MAX_MAP_SOURCE_BYTES + 1),
  });
  await assert.rejects(
    exportMapCellSnapshot({ dbPath: largePath }),
    /exceeds 2 MiB limit/,
  );

  // 2. map_state SHA-256 mismatch
  const badStatePath = join(dir, "bad-state.sqlite");
  createMapCellDb(badStatePath, "01jmap567xyz", { corruptStateHash: true });
  await assert.rejects(
    exportMapCellSnapshot({ dbPath: badStatePath }),
    /map_state source_sha256 mismatch/,
  );

  // 3. Checkpoint SHA-256 mismatch
  const badCpPath = join(dir, "bad-cp.sqlite");
  createMapCellDb(badCpPath, "01jmap567xyz", { corruptCheckpointHash: true });
  await assert.rejects(
    exportMapCellSnapshot({ dbPath: badCpPath }),
    /Checkpoint cp-0 source_sha256 mismatch/,
  );

  // 4. mapId mismatch
  const mismatchPath = join(dir, "mismatch.sqlite");
  createMapCellDb(mismatchPath, "01jmap567xyz");
  await assert.rejects(
    exportMapCellSnapshot({ dbPath: mismatchPath, mapId: "01jmap999aaa" }),
    /expectedMapId mismatch/,
  );

  // 5. Missing from maps-service-export.json
  const mapsExportPath = join(dir, "maps-export.json");
  await writeFile(
    mapsExportPath,
    JSON.stringify({ tables: { maps: [{ id: "01jmap000000" }] } }),
  );
  await assert.rejects(
    exportMapCellSnapshot({
      dbPath: mismatchPath,
      mapsExportPath,
    }),
    /not present in exported maps table/,
  );

  // 6. >100 checkpoints
  const validBundle = (await exportMapCellSnapshot({ dbPath: mismatchPath }))
    .bundle;
  const tooManyCheckpoints = Array.from(
    { length: MAX_CHECKPOINTS + 1 },
    () => validBundle.checkpoints[0],
  );
  assert.throws(
    () =>
      validateMapCellBundle({
        ...validBundle,
        checkpoints: tooManyCheckpoints,
      }),
    /checkpoints exceed limit/,
  );
});

test("map-cell-bundle CLI runs offline end-to-end", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "map-cell-cli-"));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const dbPath = join(dir, "mapcell.sqlite");
  const outPath = join(dir, "snapshot.json");
  createMapCellDb(dbPath, "01jmap567xyz", { mapVersion: 7 });

  const run = spawnSync(
    process.execPath,
    [CLI_PATH, "--db", dbPath, "--map-id", "01jmap567xyz", "--out", outPath],
    { encoding: "utf8" },
  );
  assert.equal(run.status, 0, run.stderr);
  const summary = JSON.parse(run.stdout);
  assert.equal(summary.mapVersion, 7);
});

test("map-cell-bundle parseCliArgs and CLI reject missing flag values", () => {
  assert.throws(
    () => parseCliArgs(["--db", "mapcell.sqlite", "--out"]),
    /Flag --out requires a value/,
  );
  assert.throws(
    () => parseCliArgs(["--db", "--map-id", "01jmap567xyz"]),
    /Flag --db requires a value/,
  );

  const run = spawnSync(
    process.execPath,
    [CLI_PATH, "--db", "mapcell.sqlite", "--out"],
    { encoding: "utf8" },
  );
  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /Flag --out requires a value/);
});
