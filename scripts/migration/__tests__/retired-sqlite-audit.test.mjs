import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  auditRetiredSqlite,
  parseCliArgs,
  verifyConsolidatedWorldAssets,
} from "../retired-sqlite-audit.mjs";

const CLI_PATH = fileURLToPath(
  new URL("../retired-sqlite-audit.mjs", import.meta.url),
);

function seedGurgurDb(dbPath) {
  const db = new DatabaseSync(dbPath);
  try {
    db.exec(`
      CREATE TABLE world_snapshot (
        singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
        map_revision TEXT NOT NULL,
        world_epoch INTEGER NOT NULL,
        server_tick INTEGER NOT NULL,
        game_state TEXT NOT NULL CHECK (json_valid(game_state)),
        saved_at_ms INTEGER NOT NULL
      ) STRICT;
      CREATE TABLE body_state (
        authored_id TEXT PRIMARY KEY,
        px REAL NOT NULL, py REAL NOT NULL, pz REAL NOT NULL,
        qx REAL NOT NULL, qy REAL NOT NULL, qz REAL NOT NULL, qw REAL NOT NULL,
        vx REAL NOT NULL, vy REAL NOT NULL, vz REAL NOT NULL,
        wx REAL NOT NULL, wy REAL NOT NULL, wz REAL NOT NULL,
        awake INTEGER NOT NULL CHECK (awake IN (0, 1))
      ) STRICT;
      CREATE TABLE player_state (
        persistent_id TEXT PRIMARY KEY,
        px REAL NOT NULL, py REAL NOT NULL, pz REAL NOT NULL,
        yaw REAL NOT NULL,
        vertical_velocity REAL NOT NULL,
        grounded INTEGER NOT NULL CHECK (grounded IN (0, 1)),
        last_jump_counter INTEGER NOT NULL,
        step_cooldown INTEGER NOT NULL,
        crouched INTEGER NOT NULL CHECK (crouched IN (0, 1)),
        grabbed_authored_id TEXT,
        grab_distance REAL NOT NULL
      ) STRICT;
    `);
    db.prepare(
      "INSERT INTO world_snapshot VALUES (1, 'rev-1', 2, 120, '{\"doors\":[]}', 1000)",
    ).run();
    db.prepare(
      "INSERT INTO body_state VALUES ('crate-1', 1, 2, 3, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1)",
    ).run();
  } finally {
    db.close();
  }
}

function seedBurgerDb(dbPath) {
  const db = new DatabaseSync(dbPath);
  try {
    db.exec(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE users (
        id TEXT PRIMARY KEY,
        fourm_id TEXT UNIQUE,
        auth_subject TEXT UNIQUE,
        username TEXT NOT NULL,
        display_name TEXT,
        is_admin INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE sessions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id),
        expires_at INTEGER NOT NULL
      );
      CREATE TABLE tile_catalog (
        id INTEGER PRIMARY KEY,
        type TEXT NOT NULL,
        src_x INTEGER NOT NULL,
        src_y INTEGER NOT NULL,
        label TEXT NOT NULL
      );
      CREATE TABLE tiles (
        x INTEGER NOT NULL,
        y INTEGER NOT NULL,
        tile_id INTEGER NOT NULL REFERENCES tile_catalog(id),
        PRIMARY KEY (x, y)
      );
      CREATE TABLE tile_edits (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        x INTEGER NOT NULL,
        y INTEGER NOT NULL,
        old_tile_id INTEGER,
        new_tile_id INTEGER,
        user_id TEXT REFERENCES users(id),
        edited_at INTEGER NOT NULL
      );
      CREATE TABLE settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE palettes (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        tile_ids TEXT NOT NULL DEFAULT '[]',
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE zones (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE zone_cells (
        zone_id INTEGER NOT NULL REFERENCES zones(id) ON DELETE CASCADE,
        x INTEGER NOT NULL,
        y INTEGER NOT NULL,
        PRIMARY KEY (zone_id, x, y)
      );
      CREATE TABLE zone_members (
        zone_id INTEGER NOT NULL REFERENCES zones(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        added_at INTEGER NOT NULL,
        PRIMARY KEY (zone_id, user_id)
      );
    `);
    db.prepare("INSERT INTO users VALUES (?, ?, ?, ?, ?, ?, ?)").run(
      "u1",
      "f1",
      "sub1",
      "alice",
      "Alice",
      1,
      100,
    );
    db.prepare("INSERT INTO sessions VALUES (?, ?, ?)").run("s1", "u1", 99999);
    db.prepare("INSERT INTO tile_catalog VALUES (?, ?, ?, ?, ?)").run(
      1,
      "wall",
      0,
      0,
      "Wall",
    );
    db.prepare("INSERT INTO tiles VALUES (?, ?, ?)").run(4, 5, 1);
    db.prepare("INSERT INTO settings VALUES (?, ?)").run("motd", "open");
  } finally {
    db.close();
  }
}

function seedPoolDb(dbPath) {
  const db = new DatabaseSync(dbPath);
  try {
    db.exec(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE app_migrations (id INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL);
      CREATE TABLE matches (id INTEGER PRIMARY KEY, table_id TEXT, winner TEXT, players TEXT, finished_at INTEGER);
      CREATE TABLE recorded_games (id TEXT PRIMARY KEY, table_id TEXT NOT NULL, started_at INTEGER NOT NULL, finished_at INTEGER, outcome TEXT);
      CREATE TABLE recorded_shots (id TEXT PRIMARY KEY, game_id TEXT NOT NULL REFERENCES recorded_games(id) ON DELETE CASCADE, started_at INTEGER NOT NULL, finished_at INTEGER, flagged INTEGER NOT NULL DEFAULT 0, header TEXT NOT NULL);
      CREATE TABLE recorded_chunks (shot_id TEXT NOT NULL REFERENCES recorded_shots(id) ON DELETE CASCADE, seq INTEGER NOT NULL, frames INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY (shot_id, seq));
      CREATE TABLE recorded_diagnostics (id INTEGER PRIMARY KEY, received_at INTEGER NOT NULL, kind TEXT NOT NULL, game_id TEXT, shot_id TEXT, data TEXT NOT NULL);
      CREATE TABLE recorded_client_traces (id TEXT PRIMARY KEY, shot_id TEXT NOT NULL REFERENCES recorded_shots(id) ON DELETE CASCADE, reporter_id TEXT NOT NULL, reporter_seat INTEGER NOT NULL, received_at INTEGER NOT NULL, server_tick INTEGER NOT NULL, data BLOB NOT NULL);
    `);
    db.prepare(
      "INSERT INTO matches VALUES (1, 't1', 'alice', '[]', 200)",
    ).run();
    db.prepare(
      "INSERT INTO recorded_games VALUES ('g1', 't1', 100, 200, 'win')",
    ).run();
    db.prepare(
      "INSERT INTO recorded_shots VALUES ('sh1', 'g1', 110, 120, 0, ?)",
    ).run(JSON.stringify({ cueSpeed: 2.5 }));
    db.prepare("INSERT INTO recorded_chunks VALUES ('sh1', 0, 4, ?)").run(
      Buffer.from([1, 2, 3, 4]),
    );
  } finally {
    db.close();
  }
}

async function seedWorldAssetsDir(repoRoot) {
  const files = [
    "apps/world/content/systems-garden.map",
    "apps/world/content/systems-garden.bin",
    "apps/world/public/textures/GURGUR/DOOR.png",
    "apps/world/public/sprites/crystal.png",
    "apps/world/public/sprites/fern.png",
    "apps/world/public/sprites/lamp.png",
    "apps/world/public/sprites/sign.png",
    "apps/world/public/sprites/terminal.png",
    "apps/world/public/gurgur-audio/dylan.mp3",
    "apps/world/public/street/atlas.png",
    "apps/world/public/street/player.png",
    "apps/world/public/audio/SOURCES.txt",
  ];
  for (const relPath of files) {
    const full = join(repoRoot, relPath);
    await mkdir(join(full, ".."), { recursive: true });
    await writeFile(full, "fixture");
  }
}

test("auditRetiredSqlite verifies gurgur, burger (omitting sessions), pool summaries, and consolidated world assets", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "retired-audit-happy-"));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const repoRoot = join(dir, "repo");
  await seedWorldAssetsDir(repoRoot);
  const assetsCheck = await verifyConsolidatedWorldAssets(repoRoot);
  assert.equal(assetsCheck.ok, true);

  const gurgurDb = join(dir, "world.sqlite");
  seedGurgurDb(gurgurDb);
  const gurgurOut = join(dir, "out-gurgur");
  const gurgurRes = await auditRetiredSqlite({
    kind: "gurgur",
    dbPath: gurgurDb,
    outDir: gurgurOut,
    repoRoot,
    requireConsolidatedAssets: true,
  });
  assert.equal(gurgurRes.auditReport.rowCounts.body_state, 1);
  assert.equal(gurgurRes.auditReport.gurgurSummary.mapRevision, "rev-1");

  const burgerDb = join(dir, "burger.db");
  seedBurgerDb(burgerDb);
  const burgerOut = join(dir, "out-burger");
  const burgerRes = await auditRetiredSqlite({
    kind: "burger",
    dbPath: burgerDb,
    outDir: burgerOut,
  });
  assert.equal(burgerRes.auditReport.rowCounts.sessions, 1);
  const burgerArchive = JSON.parse(
    await readFile(join(burgerOut, "burger-archive.json"), "utf8"),
  );
  assert.equal(burgerArchive.droppedEphemeralCounts.sessions, 1);
  assert.equal("sessions" in burgerArchive.tables, false);
  assert.equal(burgerArchive.tables.tiles.length, 1);

  const poolDb = join(dir, "8ball.sqlite");
  seedPoolDb(poolDb);
  const poolOut = join(dir, "out-pool");
  const poolRes = await auditRetiredSqlite({
    kind: "pool",
    dbPath: poolDb,
    outDir: poolOut,
  });
  assert.equal(poolRes.poolSummary.recordedShots.length, 1);
  assert.equal(poolRes.poolSummary.blobSizes.recordedChunksBytes, 4);
});

test("auditRetiredSqlite rejects missing required tables, corrupt files, and missing required assets", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "retired-audit-fail-"));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const emptyDbPath = join(dir, "empty.sqlite");
  const emptyDb = new DatabaseSync(emptyDbPath);
  emptyDb.exec("CREATE TABLE unrelated (id INTEGER PRIMARY KEY);");
  emptyDb.close();

  await assert.rejects(
    auditRetiredSqlite({ kind: "gurgur", dbPath: emptyDbPath }),
    /missing required table 'world_snapshot'/,
  );

  const corruptPath = join(dir, "corrupt.sqlite");
  await writeFile(corruptPath, "not a sqlite file");
  await assert.rejects(
    auditRetiredSqlite({ kind: "pool", dbPath: corruptPath }),
  );

  const gurgurDb = join(dir, "world.sqlite");
  seedGurgurDb(gurgurDb);
  await assert.rejects(
    auditRetiredSqlite({
      kind: "gurgur",
      dbPath: gurgurDb,
      repoRoot: join(dir, "missing-repo"),
      requireConsolidatedAssets: true,
    }),
    /Consolidated world assets missing/,
  );
});

test("retired-sqlite-audit CLI runs offline end-to-end", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "retired-audit-cli-"));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const burgerDb = join(dir, "burger.db");
  seedBurgerDb(burgerDb);
  const outDir = join(dir, "cli-out");

  const run = spawnSync(
    process.execPath,
    [CLI_PATH, "--kind", "burger", "--db", burgerDb, "--out", outDir],
    { encoding: "utf8" },
  );
  assert.equal(run.status, 0, run.stderr);
  const report = JSON.parse(run.stdout);
  assert.equal(report.integrityCheck, "ok");
  assert.equal(report.rowCounts.tiles, 1);
});

test("retired-sqlite-audit parseCliArgs and CLI reject missing flag values", () => {
  assert.throws(
    () => parseCliArgs(["--kind", "burger", "--db", "burger.db", "--out"]),
    /Flag --out requires a value/,
  );
  assert.throws(
    () => parseCliArgs(["--kind", "--db", "burger.db"]),
    /Flag --kind requires a value/,
  );

  const run = spawnSync(
    process.execPath,
    [CLI_PATH, "--kind", "burger", "--db", "burger.db", "--out"],
    { encoding: "utf8" },
  );
  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /Flag --out requires a value/);
});
