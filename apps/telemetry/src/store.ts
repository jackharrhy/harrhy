import { column, table } from "remix/data-table";
import { defineOrb, OrbRuntime } from "@harrhy/orbit";
import type { TelemetryEventRow } from "./otlp.ts";

export interface TelemetryArchiveRow {
  key: string;
  event_count: number;
  byte_size: number;
  created_at: number;
}

export interface TelemetryStatsSnapshot {
  totalBuffered: number;
  unarchivedCount: number;
  archiveCount: number;
  errorCount: number;
  degradedCount: number;
  services: string[];
}

export interface TelemetryQueryFilters {
  service?: string;
  outcome?: string;
  traceId?: string;
  siteId?: string;
  q?: string;
  limit?: number;
}

export interface TelemetryFlushResult {
  flushed: number;
  key: string | null;
  byteSize: number;
  remainingUnarchived: number;
}

const telemetryEvents = table({
  name: "telemetry_events",
  primaryKey: "id",
  columns: {
    id: column.text().primaryKey(),
    ts: column.integer(),
    received_at: column.integer(),
    severity: column.text(),
    service: column.text(),
    environment: column.text(),
    event_kind: column.text(),
    operation: column.text(),
    outcome: column.text(),
    trace_id: column.text(),
    span_id: column.text(),
    parent_span_id: column.text(),
    request_id: column.text(),
    duration_ms: column.integer(),
    site_id: column.text(),
    actor_did: column.text(),
    http_method: column.text(),
    http_route: column.text(),
    http_status: column.integer(),
    error_type: column.text(),
    error_message: column.text(),
    archived: column.integer(),
    raw_json: column.text(),
  },
});

const telemetryArchives = table({
  name: "telemetry_archives",
  primaryKey: "key",
  columns: {
    key: column.text().primaryKey(),
    event_count: column.integer(),
    byte_size: column.integer(),
    created_at: column.integer(),
  },
});

export const TelemetryOrb = defineOrb({
  id: "harrhy.telemetry",
  migrations: [
    {
      id: "0001",
      name: "create_telemetry_tables",
      up: `
        CREATE TABLE IF NOT EXISTS telemetry_events (
          id TEXT PRIMARY KEY,
          ts INTEGER NOT NULL,
          received_at INTEGER NOT NULL,
          severity TEXT NOT NULL,
          service TEXT NOT NULL DEFAULT '',
          environment TEXT NOT NULL DEFAULT '',
          event_kind TEXT NOT NULL DEFAULT 'event',
          operation TEXT NOT NULL DEFAULT '',
          outcome TEXT NOT NULL DEFAULT 'ok',
          trace_id TEXT NOT NULL DEFAULT '',
          span_id TEXT NOT NULL DEFAULT '',
          parent_span_id TEXT NOT NULL DEFAULT '',
          request_id TEXT NOT NULL DEFAULT '',
          duration_ms REAL,
          site_id TEXT NOT NULL DEFAULT '',
          actor_did TEXT NOT NULL DEFAULT '',
          http_method TEXT NOT NULL DEFAULT '',
          http_route TEXT NOT NULL DEFAULT '',
          http_status INTEGER,
          error_type TEXT NOT NULL DEFAULT '',
          error_message TEXT NOT NULL DEFAULT '',
          archived INTEGER NOT NULL DEFAULT 0,
          raw_json TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_telemetry_ts ON telemetry_events(ts DESC, received_at DESC);
        CREATE INDEX IF NOT EXISTS idx_telemetry_trace ON telemetry_events(trace_id, ts ASC);
        CREATE INDEX IF NOT EXISTS idx_telemetry_service_outcome ON telemetry_events(service, outcome, ts DESC);
        CREATE INDEX IF NOT EXISTS idx_telemetry_archived ON telemetry_events(archived, ts ASC);
        CREATE TABLE IF NOT EXISTS telemetry_archives (
          key TEXT PRIMARY KEY,
          event_count INTEGER NOT NULL,
          byte_size INTEGER NOT NULL,
          created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_telemetry_archives_created ON telemetry_archives(created_at DESC);
      `,
    },
  ],
  views: {
    recent: async (db): Promise<TelemetryEventRow[]> =>
      (await db.findMany(telemetryEvents, {
        orderBy: ["ts", "desc"],
        limit: 100,
      })) as unknown as TelemetryEventRow[],
    archives: async (db): Promise<TelemetryArchiveRow[]> =>
      (await db.findMany(telemetryArchives, {
        orderBy: ["created_at", "desc"],
        limit: 50,
      })) as unknown as TelemetryArchiveRow[],
  },
  methods: {},
});

const MAX_BUFFERED_ROWS = 4000;
const FLUSH_BATCH_SIZE = 2000;
const AUTO_FLUSH_DELAY_MS = 60_000;

export interface ArchiveBucketLike {
  put(
    key: string,
    value: string | ArrayBuffer | ArrayBufferView,
    options?: { httpMetadata?: { contentType?: string } },
  ): Promise<unknown>;
}

function buildArchiveObjectKey(timestampMs: number): string {
  const iso = new Date(timestampMs).toISOString();
  const yyyy = iso.slice(0, 4);
  const mm = iso.slice(5, 7);
  const dd = iso.slice(8, 10);
  const hh = iso.slice(11, 13);
  return `logs/${yyyy}/${mm}/${dd}/${hh}/${timestampMs}-${crypto.randomUUID().slice(0, 8)}.ndjson`;
}

function parseRawJsonSafe(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Fall back to empty payload object
  }
  return {};
}

export function createTelemetryStore<TPrincipal = unknown>(
  runtime: OrbRuntime<
    typeof TelemetryOrb.views,
    typeof TelemetryOrb.methods,
    TPrincipal
  >,
  options?: {
    bucket?: ArchiveBucketLike;
    scheduleAlarm?: (whenMs: number) => Promise<void>;
  },
) {
  let inFlightFlush: Promise<TelemetryFlushResult> | null = null;

  function pruneOldArchived(): void {
    const countRow = runtime.client
      .prepare("SELECT COUNT(*) AS count FROM telemetry_events")
      .get() as { count?: number } | undefined;
    const total = countRow?.count ?? 0;
    if (total <= MAX_BUFFERED_ROWS) return;
    const overflow = total - MAX_BUFFERED_ROWS;
    runtime.client
      .prepare(
        `DELETE FROM telemetry_events WHERE id IN (
          SELECT id FROM telemetry_events
          WHERE archived = 1
          ORDER BY ts ASC, received_at ASC
          LIMIT ?
        )`,
      )
      .run(overflow);
  }

  async function ingestEvents(
    events: TelemetryEventRow[],
  ): Promise<{ accepted: number }> {
    if (events.length === 0) return { accepted: 0 };
    await runtime.ensureMigrated();
    const stmt = runtime.client.prepare(
      `INSERT OR IGNORE INTO telemetry_events (
        id, ts, received_at, severity, service, environment, event_kind,
        operation, outcome, trace_id, span_id, parent_span_id, request_id,
        duration_ms, site_id, actor_did, http_method, http_route, http_status,
        error_type, error_message, archived, raw_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
    );
    let accepted = 0;
    for (const ev of events) {
      const res = stmt.run(
        ev.id,
        ev.ts,
        ev.received_at,
        ev.severity,
        ev.service,
        ev.environment,
        ev.event_kind,
        ev.operation,
        ev.outcome,
        ev.trace_id,
        ev.span_id,
        ev.parent_span_id,
        ev.request_id,
        ev.duration_ms,
        ev.site_id,
        ev.actor_did,
        ev.http_method,
        ev.http_route,
        ev.http_status,
        ev.error_type,
        ev.error_message,
        ev.raw_json,
      );
      accepted += Number(res.changes ?? 0);
    }
    pruneOldArchived();
    runtime.invalidateViews("recent");
    if (options?.scheduleAlarm && accepted > 0) {
      await options.scheduleAlarm(Date.now() + AUTO_FLUSH_DELAY_MS);
    }
    return { accepted };
  }

  async function queryEvents(
    filters: TelemetryQueryFilters = {},
  ): Promise<TelemetryEventRow[]> {
    await runtime.ensureMigrated();
    const clauses: string[] = [];
    const params: unknown[] = [];

    if (filters.service?.trim()) {
      clauses.push("service = ?");
      params.push(filters.service.trim());
    }
    if (filters.outcome?.trim()) {
      clauses.push("outcome = ?");
      params.push(filters.outcome.trim());
    }
    if (filters.traceId?.trim()) {
      clauses.push("trace_id = ?");
      params.push(filters.traceId.trim().toLowerCase());
    }
    if (filters.siteId?.trim()) {
      clauses.push("site_id = ?");
      params.push(filters.siteId.trim());
    }
    if (filters.q?.trim()) {
      const pattern = `%${filters.q.trim()}%`;
      clauses.push(
        "(operation LIKE ? OR error_message LIKE ? OR http_route LIKE ? OR actor_did LIKE ? OR raw_json LIKE ?)",
      );
      params.push(pattern, pattern, pattern, pattern, pattern);
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const limit = Math.max(1, Math.min(500, Math.trunc(filters.limit ?? 100)));
    params.push(limit);

    return runtime.client
      .prepare(
        `SELECT * FROM telemetry_events ${where} ORDER BY ts DESC, received_at DESC LIMIT ?`,
      )
      .all(...params) as TelemetryEventRow[];
  }

  async function getTrace(traceId: string): Promise<TelemetryEventRow[]> {
    await runtime.ensureMigrated();
    const clean = traceId.trim().toLowerCase();
    if (!clean) return [];
    return runtime.client
      .prepare(
        `SELECT * FROM telemetry_events
         WHERE trace_id = ?
         ORDER BY ts ASC, received_at ASC`,
      )
      .all(clean) as TelemetryEventRow[];
  }

  async function getStats(): Promise<TelemetryStatsSnapshot> {
    await runtime.ensureMigrated();
    const counts = runtime.client
      .prepare(
        `SELECT
          COUNT(*) AS total,
          COALESCE(SUM(CASE WHEN archived = 0 THEN 1 ELSE 0 END), 0) AS unarchived,
          COALESCE(SUM(CASE WHEN outcome = 'error' THEN 1 ELSE 0 END), 0) AS errors,
          COALESCE(SUM(CASE WHEN outcome = 'degraded' THEN 1 ELSE 0 END), 0) AS degraded
         FROM telemetry_events`,
      )
      .get() as
      | {
          total?: number;
          unarchived?: number;
          errors?: number;
          degraded?: number;
        }
      | undefined;
    const archiveRow = runtime.client
      .prepare("SELECT COUNT(*) AS count FROM telemetry_archives")
      .get() as { count?: number } | undefined;
    const serviceRows = runtime.client
      .prepare(
        "SELECT DISTINCT service FROM telemetry_events WHERE service != '' ORDER BY service ASC",
      )
      .all() as Array<{ service: string }>;

    return {
      totalBuffered: counts?.total ?? 0,
      unarchivedCount: counts?.unarchived ?? 0,
      archiveCount: archiveRow?.count ?? 0,
      errorCount: counts?.errors ?? 0,
      degradedCount: counts?.degraded ?? 0,
      services: serviceRows.map((r) => r.service),
    };
  }

  async function listArchives(limit = 50): Promise<TelemetryArchiveRow[]> {
    await runtime.ensureMigrated();
    const clamped = Math.max(1, Math.min(200, Math.trunc(limit)));
    return runtime.client
      .prepare(
        "SELECT key, event_count, byte_size, created_at FROM telemetry_archives ORDER BY created_at DESC LIMIT ?",
      )
      .all(clamped) as TelemetryArchiveRow[];
  }

  async function runFlush(): Promise<TelemetryFlushResult> {
    await runtime.ensureMigrated();
    if (!options?.bucket) {
      throw new Error("TELEMETRY_BUCKET is not configured");
    }
    const rows = runtime.client
      .prepare(
        `SELECT * FROM telemetry_events
         WHERE archived = 0
         ORDER BY ts ASC, received_at ASC
         LIMIT ?`,
      )
      .all(FLUSH_BATCH_SIZE) as TelemetryEventRow[];

    if (rows.length === 0) {
      return { flushed: 0, key: null, byteSize: 0, remainingUnarchived: 0 };
    }

    const now = Date.now();
    const key = buildArchiveObjectKey(rows[0]!.ts || now);
    const lines = rows.map((row) =>
      JSON.stringify({
        id: row.id,
        ts: row.ts,
        received_at: row.received_at,
        severity: row.severity,
        service: row.service,
        environment: row.environment,
        kind: row.event_kind,
        operation: row.operation,
        outcome: row.outcome,
        trace_id: row.trace_id || undefined,
        span_id: row.span_id || undefined,
        parent_span_id: row.parent_span_id || undefined,
        request_id: row.request_id || undefined,
        duration_ms: row.duration_ms ?? undefined,
        site_id: row.site_id || undefined,
        actor_did: row.actor_did || undefined,
        http_method: row.http_method || undefined,
        http_route: row.http_route || undefined,
        http_status: row.http_status ?? undefined,
        error_type: row.error_type || undefined,
        error_message: row.error_message || undefined,
        attributes: parseRawJsonSafe(row.raw_json),
      }),
    );
    const body = `${lines.join("\n")}\n`;
    const byteSize = new TextEncoder().encode(body).byteLength;

    await options.bucket.put(key, body, {
      httpMetadata: { contentType: "application/x-ndjson; charset=utf-8" },
    });

    const markStmt = runtime.client.prepare(
      "UPDATE telemetry_events SET archived = 1 WHERE id = ?",
    );
    for (const row of rows) {
      markStmt.run(row.id);
    }

    runtime.client
      .prepare(
        "INSERT OR REPLACE INTO telemetry_archives (key, event_count, byte_size, created_at) VALUES (?, ?, ?, ?)",
      )
      .run(key, rows.length, byteSize, now);

    pruneOldArchived();
    const remRow = runtime.client
      .prepare(
        "SELECT COUNT(*) AS count FROM telemetry_events WHERE archived = 0",
      )
      .get() as { count?: number } | undefined;
    const remainingUnarchived = remRow?.count ?? 0;

    runtime.invalidateViews("recent", "archives");
    if (remainingUnarchived > 0 && options.scheduleAlarm) {
      await options.scheduleAlarm(Date.now() + 5_000);
    }

    return {
      flushed: rows.length,
      key,
      byteSize,
      remainingUnarchived,
    };
  }

  async function flushToR2(): Promise<TelemetryFlushResult> {
    if (inFlightFlush) return inFlightFlush;
    inFlightFlush = runFlush().finally(() => {
      inFlightFlush = null;
    });
    return inFlightFlush;
  }

  return {
    ingestEvents,
    queryEvents,
    getTrace,
    getStats,
    listArchives,
    flushToR2,
  };
}
