import { mkdir, readdir, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

const RETIRED_SCHEMAS = {
  gurgur: {
    requiredTables: ["world_snapshot", "body_state", "player_state"],
  },
  burger: {
    requiredTables: [
      "users",
      "sessions",
      "tile_catalog",
      "tiles",
      "tile_edits",
      "settings",
      "palettes",
      "zones",
      "zone_cells",
      "zone_members",
    ],
  },
  pool: {
    requiredTables: [
      "app_migrations",
      "matches",
      "recorded_games",
      "recorded_shots",
      "recorded_chunks",
      "recorded_diagnostics",
      "recorded_client_traces",
    ],
  },
};

const CONSOLIDATED_WORLD_ASSETS = [
  { kind: "file", path: "apps/world/content/systems-garden.map" },
  { kind: "file", path: "apps/world/content/systems-garden.bin" },
  { kind: "dir", path: "apps/world/public/textures/GURGUR" },
  { kind: "file", path: "apps/world/public/sprites/crystal.png" },
  { kind: "file", path: "apps/world/public/sprites/fern.png" },
  { kind: "file", path: "apps/world/public/sprites/lamp.png" },
  { kind: "file", path: "apps/world/public/sprites/sign.png" },
  { kind: "file", path: "apps/world/public/sprites/terminal.png" },
  { kind: "file", path: "apps/world/public/gurgur-audio/dylan.mp3" },
  { kind: "file", path: "apps/world/public/street/atlas.png" },
  { kind: "file", path: "apps/world/public/street/player.png" },
  { kind: "file", path: "apps/world/public/audio/SOURCES.txt" },
];

function getExistingTables(db) {
  const rows = db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'",
    )
    .all();
  return new Set(rows.map((row) => String(row.name)));
}

function assertIntegrity(db, label) {
  const integrity = db.prepare("PRAGMA integrity_check").all();
  if (integrity.length !== 1 || integrity[0].integrity_check !== "ok") {
    throw new Error(
      `${label} failed integrity_check: ${JSON.stringify(integrity)}`,
    );
  }
  const fkViolations = db.prepare("PRAGMA foreign_key_check").all();
  if (fkViolations.length > 0) {
    throw new Error(
      `${label} failed foreign_key_check: ${JSON.stringify(fkViolations[0])}`,
    );
  }
}

export async function verifyConsolidatedWorldAssets(repoRoot) {
  if (!repoRoot) throw new Error("repoRoot is required");
  const present = [];
  const missing = [];

  for (const asset of CONSOLIDATED_WORLD_ASSETS) {
    const fullPath = join(repoRoot, asset.path);
    const details = await stat(fullPath).catch(() => null);
    if (!details) {
      missing.push(asset.path);
      continue;
    }
    if (asset.kind === "file" && details.isFile()) {
      present.push(asset.path);
    } else if (asset.kind === "dir" && details.isDirectory()) {
      const entries = await readdir(fullPath);
      if (entries.length > 0) {
        present.push(asset.path);
      } else {
        missing.push(asset.path);
      }
    } else {
      missing.push(asset.path);
    }
  }

  return {
    ok: missing.length === 0,
    present,
    missing,
  };
}

export async function exportBurgerSnapshot(options) {
  const { dbPath, outPath } = options;
  if (!dbPath) throw new Error("dbPath is required");

  const dbStat = await stat(dbPath).catch(() => null);
  if (!dbStat || !dbStat.isFile()) {
    throw new Error(`burger.db file does not exist: ${dbPath}`);
  }

  const db = new DatabaseSync(dbPath, { readOnly: true });
  let snapshot;
  try {
    assertIntegrity(db, "burger.db");
    const existingTables = getExistingTables(db);
    for (const table of RETIRED_SCHEMAS.burger.requiredTables) {
      if (!existingTables.has(table)) {
        throw new Error(`burger.db is missing required table '${table}'`);
      }
    }

    const droppedSessionsRow = db
      .prepare("SELECT COUNT(*) AS count FROM sessions")
      .get();

    snapshot = {
      schemaVersion: 1,
      app: "burger",
      droppedEphemeralCounts: {
        sessions: Number(droppedSessionsRow.count),
      },
      tables: {
        users: db
          .prepare(
            "SELECT id, fourm_id, auth_subject, username, display_name, is_admin, created_at FROM users ORDER BY created_at, id",
          )
          .all(),
        tile_catalog: db
          .prepare(
            "SELECT id, type, src_x, src_y, label FROM tile_catalog ORDER BY id",
          )
          .all(),
        tiles: db
          .prepare("SELECT x, y, tile_id FROM tiles ORDER BY x, y")
          .all(),
        tile_edits: db
          .prepare(
            "SELECT id, x, y, old_tile_id, new_tile_id, user_id, edited_at FROM tile_edits ORDER BY id",
          )
          .all(),
        settings: db
          .prepare("SELECT key, value FROM settings ORDER BY key")
          .all(),
        palettes: db
          .prepare(
            "SELECT user_id, tile_ids, updated_at FROM palettes ORDER BY user_id",
          )
          .all(),
        zones: db
          .prepare("SELECT id, name, created_at FROM zones ORDER BY id")
          .all(),
        zone_cells: db
          .prepare(
            "SELECT zone_id, x, y FROM zone_cells ORDER BY zone_id, x, y",
          )
          .all(),
        zone_members: db
          .prepare(
            "SELECT zone_id, user_id, added_at FROM zone_members ORDER BY zone_id, user_id",
          )
          .all(),
      },
    };
  } finally {
    db.close();
  }

  if (outPath) {
    await mkdir(dirname(outPath), { recursive: true });
    await writeFile(outPath, `${JSON.stringify(snapshot, null, 2)}\n`, "utf8");
  }

  return snapshot;
}

export async function auditRetiredSqlite(options) {
  const {
    kind,
    dbPath,
    outDir,
    repoRoot,
    requireConsolidatedAssets = false,
  } = options;

  if (!kind || !(kind in RETIRED_SCHEMAS)) {
    throw new Error(
      `Invalid retired app kind '${String(kind)}'; expected one of: gurgur, burger, pool`,
    );
  }
  if (!dbPath) throw new Error("dbPath is required");

  const dbStat = await stat(dbPath).catch(() => null);
  if (!dbStat || !dbStat.isFile()) {
    throw new Error(`${kind} SQLite file does not exist: ${dbPath}`);
  }

  const schemaSpec = RETIRED_SCHEMAS[kind];
  const db = new DatabaseSync(dbPath, { readOnly: true });

  const rowCounts = {};
  let poolSummary = null;
  let gurgurSummary = null;

  try {
    assertIntegrity(db, `${kind}.sqlite`);
    const existingTables = getExistingTables(db);
    for (const table of schemaSpec.requiredTables) {
      if (!existingTables.has(table)) {
        throw new Error(`${kind} SQLite is missing required table '${table}'`);
      }
      const row = db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get();
      rowCounts[table] = Number(row.count);
    }

    if (kind === "gurgur") {
      const snapshots = db
        .prepare(
          "SELECT singleton, map_revision, world_epoch, server_tick, game_state, saved_at_ms FROM world_snapshot",
        )
        .all();
      if (snapshots.length > 1) {
        throw new Error(
          `gurgur world_snapshot expected <= 1 row, found ${snapshots.length}`,
        );
      }
      if (snapshots.length === 1) {
        JSON.parse(snapshots[0].game_state);
        gurgurSummary = {
          mapRevision: snapshots[0].map_revision,
          worldEpoch: snapshots[0].world_epoch,
          serverTick: snapshots[0].server_tick,
          savedAtMs: snapshots[0].saved_at_ms,
        };
      }
    }

    if (kind === "pool") {
      const chunkStats = db
        .prepare(
          "SELECT COALESCE(SUM(LENGTH(data)), 0) AS bytes FROM recorded_chunks",
        )
        .get();
      const traceStats = db
        .prepare(
          "SELECT COALESCE(SUM(LENGTH(data)), 0) AS bytes FROM recorded_client_traces",
        )
        .get();
      poolSummary = {
        schemaVersion: 1,
        app: "pool",
        matches: db
          .prepare(
            "SELECT id, table_id, winner, players, finished_at FROM matches ORDER BY id",
          )
          .all(),
        recordedGames: db
          .prepare(
            "SELECT id, table_id, started_at, finished_at, outcome FROM recorded_games ORDER BY started_at, id",
          )
          .all(),
        recordedShots: db
          .prepare(
            "SELECT id, game_id, started_at, finished_at, flagged, header FROM recorded_shots ORDER BY started_at, id",
          )
          .all()
          .map((shot) => ({
            ...shot,
            header: JSON.parse(shot.header),
          })),
        blobSizes: {
          recordedChunksBytes: Number(chunkStats.bytes),
          recordedClientTracesBytes: Number(traceStats.bytes),
        },
      };
    }
  } finally {
    db.close();
  }

  let worldAssets = null;
  if (repoRoot) {
    worldAssets = await verifyConsolidatedWorldAssets(repoRoot);
    if (requireConsolidatedAssets && !worldAssets.ok) {
      throw new Error(
        `Consolidated world assets missing under ${repoRoot}: ${worldAssets.missing.join(", ")}`,
      );
    }
  }

  const auditReport = {
    schemaVersion: 1,
    kind,
    dbPath,
    fileBytes: dbStat.size,
    disposition: "archive-and-drop",
    integrityCheck: "ok",
    foreignKeyCheck: "ok",
    rowCounts,
    gurgurSummary,
    worldAssets,
  };

  if (outDir) {
    await mkdir(outDir, { recursive: true });
    await writeFile(
      join(outDir, `${kind}-audit.json`),
      `${JSON.stringify(auditReport, null, 2)}\n`,
      "utf8",
    );
    if (kind === "burger") {
      await exportBurgerSnapshot({
        dbPath,
        outPath: join(outDir, "burger-archive.json"),
      });
    }
    if (kind === "pool" && poolSummary) {
      await writeFile(
        join(outDir, "pool-recordings-summary.json"),
        `${JSON.stringify(poolSummary, null, 2)}\n`,
        "utf8",
      );
    }
  }

  return {
    auditReport,
    poolSummary,
  };
}

function readFlagValue(argv, index, flag) {
  const value = argv[index + 1];
  if (value === undefined || value === "" || value.startsWith("--")) {
    throw new Error(`Flag ${flag} requires a value`);
  }
  return value;
}

export function parseCliArgs(argv) {
  const parsed = { requireConsolidatedAssets: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--kind") {
      parsed.kind = readFlagValue(argv, index, arg);
      index += 1;
    } else if (arg === "--db") {
      parsed.dbPath = readFlagValue(argv, index, arg);
      index += 1;
    } else if (arg === "--out") {
      parsed.outDir = readFlagValue(argv, index, arg);
      index += 1;
    } else if (arg === "--repo-root") {
      parsed.repoRoot = readFlagValue(argv, index, arg);
      index += 1;
    } else if (arg === "--require-consolidated-assets") {
      parsed.requireConsolidatedAssets = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return parsed;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const args = parseCliArgs(process.argv.slice(2));
  if (!args.kind || !args.dbPath) {
    throw new Error(
      "Usage: node scripts/migration/retired-sqlite-audit.mjs --kind <gurgur|burger|pool> --db <sqlite-file> [--out <out-dir>] [--repo-root <path>] [--require-consolidated-assets]",
    );
  }
  const result = await auditRetiredSqlite(args);
  console.log(JSON.stringify(result.auditReport, null, 2));
}
