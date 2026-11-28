import { createHash } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

export const MAX_MAP_SOURCE_BYTES = 2 * 1024 * 1024;
export const MAX_CHECKPOINTS = 100;
export const RETAINED_OPERATION_BODIES = 2048;

const REQUIRED_TABLES = [
  "_sql_schema_migrations",
  "map_state",
  "operation_receipts",
  "operations",
  "checkpoints",
];

function sha256Text(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function getExistingTables(db) {
  const rows = db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'",
    )
    .all();
  return new Set(rows.map((row) => String(row.name)));
}

export function validateMapCellBundle(bundle, options = {}) {
  const { expectedMapId, validMapIds } = options;

  if (!bundle || typeof bundle !== "object") {
    throw new Error("MapCell bundle must be an object");
  }
  if (typeof bundle.mapId !== "string" || bundle.mapId.length === 0) {
    throw new Error("MapCell bundle is missing mapId");
  }
  if (!bundle.mapState || typeof bundle.mapState !== "object") {
    throw new Error("MapCell bundle is missing mapState");
  }

  const state = bundle.mapState;
  if (state.singleton !== 1) {
    throw new Error(
      `MapCell map_state.singleton must be 1, got ${String(state.singleton)}`,
    );
  }
  if (state.map_id !== bundle.mapId) {
    throw new Error(
      `MapCell identity mismatch: bundle mapId=${bundle.mapId}, state.map_id=${String(state.map_id)}`,
    );
  }
  if (expectedMapId && bundle.mapId !== expectedMapId) {
    throw new Error(
      `MapCell expectedMapId mismatch: expected ${expectedMapId}, got ${bundle.mapId}`,
    );
  }
  if (validMapIds && !validMapIds.has(bundle.mapId)) {
    throw new Error(
      `MapCell mapId '${bundle.mapId}' is not present in exported maps table`,
    );
  }
  if (!Number.isSafeInteger(state.map_version) || state.map_version < 0) {
    throw new Error(
      `Invalid map_state.map_version: ${String(state.map_version)}`,
    );
  }
  if (typeof state.source_text !== "string") {
    throw new Error("MapCell map_state.source_text must be a string");
  }

  const sourceBytes = Buffer.byteLength(state.source_text, "utf8");
  if (sourceBytes > MAX_MAP_SOURCE_BYTES) {
    throw new Error(
      `MapCell source_text exceeds 2 MiB limit (${sourceBytes} > ${MAX_MAP_SOURCE_BYTES})`,
    );
  }
  const actualSha256 = sha256Text(state.source_text);
  if (actualSha256 !== state.source_sha256) {
    throw new Error(
      `MapCell map_state source_sha256 mismatch: expected ${state.source_sha256}, got ${actualSha256}`,
    );
  }

  if (!Array.isArray(bundle.schemaMigrations)) {
    throw new Error("MapCell bundle schemaMigrations must be an array");
  }
  if (
    !bundle.schemaMigrations.some(
      (migration) => Number(migration.version) === 1,
    )
  ) {
    throw new Error("MapCell _sql_schema_migrations must contain version 1");
  }

  if (!Array.isArray(bundle.checkpoints)) {
    throw new Error("MapCell bundle checkpoints must be an array");
  }
  if (bundle.checkpoints.length > MAX_CHECKPOINTS) {
    throw new Error(
      `MapCell checkpoints exceed limit (${bundle.checkpoints.length} > ${MAX_CHECKPOINTS})`,
    );
  }
  for (const checkpoint of bundle.checkpoints) {
    if (typeof checkpoint.source_text !== "string") {
      throw new Error(
        `Checkpoint ${String(checkpoint.id)} is missing source_text`,
      );
    }
    const checkpointBytes = Buffer.byteLength(checkpoint.source_text, "utf8");
    if (checkpointBytes > MAX_MAP_SOURCE_BYTES) {
      throw new Error(
        `Checkpoint ${String(checkpoint.id)} source_text exceeds 2 MiB (${checkpointBytes})`,
      );
    }
    const checkpointHash = sha256Text(checkpoint.source_text);
    if (checkpointHash !== checkpoint.source_sha256) {
      throw new Error(
        `Checkpoint ${String(checkpoint.id)} source_sha256 mismatch: expected ${checkpoint.source_sha256}, got ${checkpointHash}`,
      );
    }
  }

  if (!Array.isArray(bundle.operations)) {
    throw new Error("MapCell bundle operations must be an array");
  }
  if (bundle.operations.length > RETAINED_OPERATION_BODIES) {
    throw new Error(
      `MapCell retained operations exceed limit (${bundle.operations.length} > ${RETAINED_OPERATION_BODIES})`,
    );
  }
  if (!Array.isArray(bundle.operationReceipts)) {
    throw new Error("MapCell bundle operationReceipts must be an array");
  }

  return {
    ok: true,
    mapId: bundle.mapId,
    mapVersion: state.map_version,
    sourceBytes,
    checkpointCount: bundle.checkpoints.length,
    operationCount: bundle.operations.length,
    receiptCount: bundle.operationReceipts.length,
  };
}

export async function exportMapCellSnapshot(options) {
  const { dbPath, mapId, mapsExportPath, outPath } = options;
  if (!dbPath) throw new Error("dbPath is required");

  const dbStat = await stat(dbPath).catch(() => null);
  if (!dbStat || !dbStat.isFile()) {
    throw new Error(`MapCell SQLite file does not exist: ${dbPath}`);
  }

  let validMapIds;
  if (mapsExportPath) {
    const rawExport = await readFile(mapsExportPath, "utf8");
    const parsedExport = JSON.parse(rawExport);
    const mapRows = parsedExport?.tables?.maps;
    if (!Array.isArray(mapRows)) {
      throw new Error(
        `Invalid maps-service-export.json at ${mapsExportPath}: missing tables.maps`,
      );
    }
    validMapIds = new Set(mapRows.map((row) => String(row.id)));
  }

  const db = new DatabaseSync(dbPath, { readOnly: true });
  let bundle;
  try {
    const integrity = db.prepare("PRAGMA integrity_check").all();
    if (integrity.length !== 1 || integrity[0].integrity_check !== "ok") {
      throw new Error(
        `MapCell SQLite failed integrity_check: ${JSON.stringify(integrity)}`,
      );
    }

    const existingTables = getExistingTables(db);
    for (const tableName of REQUIRED_TABLES) {
      if (!existingTables.has(tableName)) {
        throw new Error(`Missing required MapCell table: ${tableName}`);
      }
    }

    const schemaMigrations = db
      .prepare(
        "SELECT version, applied_at FROM _sql_schema_migrations ORDER BY version",
      )
      .all();
    const stateRows = db
      .prepare(
        "SELECT singleton, map_id, map_version, document_json, source_text, source_sha256, updated_at FROM map_state",
      )
      .all();
    if (stateRows.length !== 1) {
      throw new Error(
        `MapCell map_state must contain exactly 1 row, found ${stateRows.length}`,
      );
    }
    const mapState = stateRows[0];

    const operationReceipts = db
      .prepare(
        "SELECT operation_id, map_version, source_sha256, actor_id, accepted_at FROM operation_receipts ORDER BY map_version ASC, operation_id ASC",
      )
      .all();
    const operations = db
      .prepare(
        "SELECT map_version, operation_id, operation_json FROM operations ORDER BY map_version ASC",
      )
      .all();
    const checkpoints = db
      .prepare(
        "SELECT id, name, map_version, source_text, source_sha256, created_by, created_at FROM checkpoints ORDER BY created_at DESC, id ASC",
      )
      .all();

    bundle = {
      schemaVersion: 1,
      targetDo: {
        binding: "MAP_CELLS",
        className: "MapCell",
        name: String(mapState.map_id),
      },
      mapId: String(mapState.map_id),
      schemaMigrations,
      mapState,
      operationReceipts,
      operations,
      checkpoints,
    };
  } finally {
    db.close();
  }

  const validation = validateMapCellBundle(bundle, {
    expectedMapId: mapId,
    validMapIds,
  });

  if (outPath) {
    await mkdir(dirname(outPath), { recursive: true });
    await writeFile(outPath, `${JSON.stringify(bundle, null, 2)}\n`, "utf8");
  }

  return { bundle, validation };
}

function readFlagValue(argv, index, flag) {
  const value = argv[index + 1];
  if (value === undefined || value === "" || value.startsWith("--")) {
    throw new Error(`Flag ${flag} requires a value`);
  }
  return value;
}

export function parseCliArgs(argv) {
  const parsed = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--db") {
      parsed.dbPath = readFlagValue(argv, index, arg);
      index += 1;
    } else if (arg === "--map-id") {
      parsed.mapId = readFlagValue(argv, index, arg);
      index += 1;
    } else if (arg === "--maps-export") {
      parsed.mapsExportPath = readFlagValue(argv, index, arg);
      index += 1;
    } else if (arg === "--out") {
      parsed.outPath = readFlagValue(argv, index, arg);
      index += 1;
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
  if (!args.dbPath) {
    throw new Error(
      "Usage: node scripts/migration/map-cell-bundle.mjs --db <mapcell.sqlite> [--map-id <id>] [--maps-export <maps-service-export.json>] [--out <out.json>]",
    );
  }
  const result = await exportMapCellSnapshot(args);
  console.log(JSON.stringify(result.validation, null, 2));
}
