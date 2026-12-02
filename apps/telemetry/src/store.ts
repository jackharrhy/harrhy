import * as s from "remix/data-schema";
import { column, table } from "remix/data-table";
import type { TelemetryGear, TelemetryPolicy } from "@harrhy/logger/otlp";
import { defineOrb, orbMethod, OrbRuntime } from "@harrhy/orbit";
import { resolveColoCoords } from "./colos.ts";
import type { TelemetryEventRow } from "./otlp.ts";

export interface TelemetryArchiveRow {
  key: string;
  event_count: number;
  byte_size: number;
  created_at: number;
}

export interface SourcePolicyRow {
  service: string;
  gear: TelemetryGear;
  sample_asset_rate: number;
  slow_ms: number;
  auto_brake: number;
  version: number;
  updated_at: number;
}

export interface TelemetryStatsSnapshot {
  totalBuffered: number;
  unarchivedCount: number;
  archiveCount: number;
  errorCount: number;
  degradedCount: number;
  services: string[];
  sites: string[];
}

export interface TelemetryQueryFilters {
  service?: string;
  outcome?: string;
  traceId?: string;
  siteId?: string;
  kind?: string;
  sinceMs?: number;
  untilMs?: number;
  q?: string;
  limit?: number;
}

export interface TelemetryFlushResult {
  flushed: number;
  key: string | null;
  byteSize: number;
  remainingUnarchived: number;
  compressed: boolean;
}

export interface TelemetryHistogramBucket {
  ts: number;
  endTs: number;
  ok: number;
  degraded: number;
  error: number;
}

export interface TelemetryBubbleUpDimension {
  field: string;
  label: string;
  items: Array<{
    value: string;
    outlierCount: number;
    outlierPct: number;
    baselinePct: number;
    lift: number;
  }>;
}

export interface TelemetryTraceDetail {
  traceId: string;
  spans: TelemetryEventRow[];
  rootStartMs: number;
  totalDurationMs: number;
  breakdown: Array<{
    target: string;
    count: number;
    totalMs: number;
    pct: number;
    errors: number;
  }>;
}

export interface TelemetryAnalyticsSnapshot {
  siteId: string;
  days: number;
  sites: string[];
  totals: {
    views: number;
    uniqueVisitors: number;
    errors: number;
    avgDurationMs: number | null;
    lcpAvgMs: number | null;
    inpAvgMs: number | null;
    clsAvg: number | null;
  };
  series: Array<{
    ts: number;
    label: string;
    views: number;
    uniqueVisitors: number;
    errors: number;
  }>;
  topPages: Array<{
    path: string;
    views: number;
    errors: number;
    avgMs: number;
  }>;
  topReferrers: Array<{ host: string; views: number }>;
  topCountries: Array<{ country: string; views: number }>;
  topBrowsers: Array<{ browser: string; views: number }>;
  topDevices: Array<{ device: string; views: number }>;
  topViewports: Array<{ bucket: string; views: number }>;
}

export interface TelemetryTopologyNode {
  id: string;
  label: string;
  tier: "edge" | "app" | "orb" | "storage" | "external";
  requests: number;
  errors: number;
  degraded: number;
  avgMs: number;
  p95Ms: number;
}

interface TelemetryTopologyEdge {
  from: string;
  to: string;
  requests: number;
  errors: number;
  avgMs: number;
  p95Ms: number;
}

export interface TelemetryTopologySnapshot {
  sinceMs: number;
  nodes: TelemetryTopologyNode[];
  edges: TelemetryTopologyEdge[];
}

export interface TelemetryGeoPulse {
  id: string;
  ts: number;
  service: string;
  siteId: string;
  path: string;
  operation: string;
  outcome: string;
  kind: string;
  city: string;
  country: string;
  colo: string;
  from: number[];
  to: number[];
  peerService: string;
  durationMs: number | null;
}

export interface TelemetryBudgetSnapshot {
  databaseSizeBytes: number;
  includedStorageBytes: number;
  maxStorageBytes: number;
  softCapStorageBytes: number;
  dailyWritesEst: number;
  dailyWritesBudget: number;
  monthlyWritesProjected: number;
  includedMonthlyWrites: number;
  hotRetentionDays: number;
  flushIntervalMinutes: number;
  totalBuffered: number;
  unarchivedCount: number;
  archiveCount: number;
  archiveTotalBytes: number;
  policies: SourcePolicyRow[];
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

const sourcePolicies = table({
  name: "source_policies",
  primaryKey: "service",
  columns: {
    service: column.text().primaryKey(),
    gear: column.text(),
    sample_asset_rate: column.integer(),
    slow_ms: column.integer(),
    auto_brake: column.integer(),
    version: column.integer(),
    updated_at: column.integer(),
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
    {
      id: "0002",
      name: "upgrade_telemetry_v2",
      up: `
        DROP INDEX IF EXISTS idx_telemetry_archived;
        ALTER TABLE telemetry_events ADD COLUMN start_ms INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE telemetry_events ADD COLUMN peer_service TEXT NOT NULL DEFAULT '';
        ALTER TABLE telemetry_events ADD COLUMN span_kind TEXT NOT NULL DEFAULT 'server';
        ALTER TABLE telemetry_events ADD COLUMN geo_country TEXT NOT NULL DEFAULT '';
        ALTER TABLE telemetry_events ADD COLUMN geo_city TEXT NOT NULL DEFAULT '';
        ALTER TABLE telemetry_events ADD COLUMN geo_colo TEXT NOT NULL DEFAULT '';
        ALTER TABLE telemetry_events ADD COLUMN geo_lat REAL;
        ALTER TABLE telemetry_events ADD COLUMN geo_lng REAL;
        ALTER TABLE telemetry_events ADD COLUMN referer_host TEXT NOT NULL DEFAULT '';
        ALTER TABLE telemetry_events ADD COLUMN ua_browser TEXT NOT NULL DEFAULT '';
        ALTER TABLE telemetry_events ADD COLUMN ua_os TEXT NOT NULL DEFAULT '';
        ALTER TABLE telemetry_events ADD COLUMN ua_device TEXT NOT NULL DEFAULT '';
        ALTER TABLE telemetry_events ADD COLUMN is_bot INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE telemetry_events ADD COLUMN visitor_hash TEXT NOT NULL DEFAULT '';
        ALTER TABLE telemetry_events ADD COLUMN viewport_bucket TEXT NOT NULL DEFAULT '';
        ALTER TABLE telemetry_events ADD COLUMN lcp_ms REAL;
        ALTER TABLE telemetry_events ADD COLUMN inp_ms REAL;
        ALTER TABLE telemetry_events ADD COLUMN cls REAL;

        CREATE TABLE IF NOT EXISTS telemetry_meta (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS source_policies (
          service TEXT PRIMARY KEY,
          gear TEXT NOT NULL DEFAULT 'sneeze',
          sample_asset_rate REAL NOT NULL DEFAULT 0.05,
          slow_ms INTEGER NOT NULL DEFAULT 250,
          auto_brake INTEGER NOT NULL DEFAULT 1,
          version INTEGER NOT NULL DEFAULT 1,
          updated_at INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS analytics_hourly (
          bucket_key TEXT PRIMARY KEY,
          hour_ts INTEGER NOT NULL,
          site_id TEXT NOT NULL,
          path TEXT NOT NULL,
          country TEXT NOT NULL DEFAULT '',
          referer_host TEXT NOT NULL DEFAULT '',
          browser TEXT NOT NULL DEFAULT '',
          os TEXT NOT NULL DEFAULT '',
          device TEXT NOT NULL DEFAULT '',
          viewport_bucket TEXT NOT NULL DEFAULT '',
          views INTEGER NOT NULL DEFAULT 0,
          errors INTEGER NOT NULL DEFAULT 0,
          duration_sum_ms REAL NOT NULL DEFAULT 0,
          lcp_sum_ms REAL NOT NULL DEFAULT 0,
          lcp_count INTEGER NOT NULL DEFAULT 0,
          inp_sum_ms REAL NOT NULL DEFAULT 0,
          inp_count INTEGER NOT NULL DEFAULT 0,
          cls_sum REAL NOT NULL DEFAULT 0,
          cls_count INTEGER NOT NULL DEFAULT 0
        );
        CREATE INDEX IF NOT EXISTS idx_analytics_hourly_site_hour
          ON analytics_hourly(site_id, hour_ts DESC);

        CREATE TABLE IF NOT EXISTS analytics_daily_visitors (
          day_utc TEXT NOT NULL,
          site_id TEXT NOT NULL,
          visitor_hash TEXT NOT NULL,
          PRIMARY KEY (day_utc, site_id, visitor_hash)
        );

        CREATE TABLE IF NOT EXISTS analytics_daily_totals (
          day_utc TEXT NOT NULL,
          site_id TEXT NOT NULL,
          views INTEGER NOT NULL DEFAULT 0,
          unique_visitors INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (day_utc, site_id)
        );
      `,
    },
  ],
  views: {
    recent: async (db): Promise<TelemetryEventRow[]> =>
      (await db.findMany(telemetryEvents, {
        orderBy: ["ts", "desc"],
        limit: 80,
      })) as unknown as TelemetryEventRow[],
    archives: async (db): Promise<TelemetryArchiveRow[]> =>
      (await db.findMany(telemetryArchives, {
        orderBy: ["created_at", "desc"],
        limit: 50,
      })) as unknown as TelemetryArchiveRow[],
    policies: async (db): Promise<SourcePolicyRow[]> =>
      (await db.findMany(sourcePolicies, {
        orderBy: ["service", "asc"],
      })) as unknown as SourcePolicyRow[],
  },
  methods: {
    setSourcePolicy: orbMethod(
      s.object({
        service: s.string(),
        gear: s.enum_(["sneeze", "cruise", "eco", "shed"]),
        sampleAssetRate: s.optional(s.number()),
        slowMs: s.optional(s.number()),
        autoBrake: s.optional(s.boolean()),
      }),
      async (ctx, input) => {
        const service = input.service.trim();
        if (!service) throw new Error("Service name is required");
        const existing = (await ctx.db.findOne(sourcePolicies, {
          where: { service },
        })) as unknown as SourcePolicyRow | undefined;
        const nextVersion = (existing?.version ?? 0) + 1;
        const sampleAssetRate = Math.max(
          0,
          Math.min(
            1,
            input.sampleAssetRate ?? existing?.sample_asset_rate ?? 0.05,
          ),
        );
        const slowMs = Math.max(
          10,
          Math.min(
            60_000,
            Math.trunc(input.slowMs ?? existing?.slow_ms ?? 250),
          ),
        );
        const autoBrake =
          input.autoBrake !== undefined
            ? input.autoBrake
              ? 1
              : 0
            : (existing?.auto_brake ?? 1);
        const updatedAt = Date.now();
        if (existing) {
          await ctx.db.update(sourcePolicies, service, {
            gear: input.gear,
            sample_asset_rate: sampleAssetRate,
            slow_ms: slowMs,
            auto_brake: autoBrake,
            version: nextVersion,
            updated_at: updatedAt,
          });
        } else {
          await ctx.db.create(sourcePolicies, {
            service,
            gear: input.gear,
            sample_asset_rate: sampleAssetRate,
            slow_ms: slowMs,
            auto_brake: autoBrake,
            version: nextVersion,
            updated_at: updatedAt,
          });
        }
        ctx.invalidate("policies");
        return {
          service,
          gear: input.gear,
          sample_asset_rate: sampleAssetRate,
          slow_ms: slowMs,
          auto_brake: autoBrake,
          version: nextVersion,
          updated_at: updatedAt,
        } satisfies SourcePolicyRow;
      },
    ),
  },
});

const HOT_RETENTION_DAYS = 14;
const HOT_RETENTION_MS = HOT_RETENTION_DAYS * 24 * 60 * 60 * 1000;
const VISITOR_SET_RETENTION_DAYS = 30;
const FLUSH_BATCH_SIZE = 5000;
const HOURLY_FLUSH_DELAY_MS = 60 * 60 * 1000;
const FAST_FLUSH_DELAY_MS = 5_000;
const PRUNE_INTERVAL_MS = 6 * 60 * 60 * 1000;
const INCLUDED_STORAGE_BYTES = 5 * 1024 * 1024 * 1024;
const MAX_STORAGE_BYTES = 10 * 1024 * 1024 * 1024;
const SOFT_CAP_STORAGE_BYTES = 2 * 1024 * 1024 * 1024;
const INCLUDED_MONTHLY_WRITES = 50_000_000;
const DAILY_WRITES_BUDGET = 1_600_000;
const EST_WRITES_PER_EVENT = 5;

export interface ArchiveBucketLike {
  put(
    key: string,
    value: string | ArrayBuffer | ArrayBufferView,
    options?: {
      httpMetadata?: { contentType?: string; contentEncoding?: string };
    },
  ): Promise<unknown>;
}

function buildArchiveObjectKey(timestampMs: number, gzipped: boolean): string {
  const iso = new Date(timestampMs).toISOString();
  const yyyy = iso.slice(0, 4);
  const mm = iso.slice(5, 7);
  const dd = iso.slice(8, 10);
  const hh = iso.slice(11, 13);
  const ext = gzipped ? "ndjson.gz" : "ndjson";
  return `logs/${yyyy}/${mm}/${dd}/${hh}/${timestampMs}-${crypto.randomUUID().slice(0, 8)}.${ext}`;
}

async function maybeGzip(text: string): Promise<{
  body: Uint8Array | string;
  byteSize: number;
  compressed: boolean;
}> {
  const rawBytes = new TextEncoder().encode(text);
  if (typeof CompressionStream === "undefined") {
    return { body: text, byteSize: rawBytes.byteLength, compressed: false };
  }
  try {
    const cs = new CompressionStream("gzip");
    const writer = cs.writable.getWriter();
    await writer.write(rawBytes);
    await writer.close();
    const buf = await new Response(cs.readable).arrayBuffer();
    const compressed = new Uint8Array(buf);
    return {
      body: compressed,
      byteSize: compressed.byteLength,
      compressed: true,
    };
  } catch {
    return { body: text, byteSize: rawBytes.byteLength, compressed: false };
  }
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

function utcDayString(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function floorHourMs(ms: number): number {
  return Math.floor(ms / 3_600_000) * 3_600_000;
}

function classifyNodeTier(nodeId: string): TelemetryTopologyNode["tier"] {
  if (nodeId === "edge" || nodeId === "visitors") return "edge";
  if (nodeId.startsWith("do:")) return "orb";
  if (nodeId.startsWith("r2:")) return "storage";
  if (nodeId.startsWith("atproto:") || nodeId.startsWith("ext:")) {
    return "external";
  }
  return "app";
}

function computePercentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil(sorted.length * p) - 1),
  );
  return Math.round(sorted[idx]! * 10) / 10;
}

function rowToPulse(row: TelemetryEventRow): TelemetryGeoPulse | null {
  if (row.geo_lat === null || row.geo_lng === null) return null;
  const coloCoords = resolveColoCoords(row.geo_colo);
  return {
    id: row.id,
    ts: row.ts,
    service: row.service,
    siteId: row.site_id,
    path: row.http_route || row.operation,
    operation: row.operation,
    outcome: row.outcome,
    kind: row.event_kind,
    city: row.geo_city,
    country: row.geo_country,
    colo: row.geo_colo || "YYZ",
    from: [row.geo_lat, row.geo_lng],
    to: [coloCoords[0], coloCoords[1]],
    peerService: row.peer_service,
    durationMs: row.duration_ms,
  };
}

function buildWhereClause(filters: TelemetryQueryFilters): {
  where: string;
  params: unknown[];
} {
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
  if (filters.kind?.trim()) {
    clauses.push("event_kind = ?");
    params.push(filters.kind.trim());
  }
  if (typeof filters.sinceMs === "number" && Number.isFinite(filters.sinceMs)) {
    clauses.push("ts >= ?");
    params.push(Math.trunc(filters.sinceMs));
  }
  if (typeof filters.untilMs === "number" && Number.isFinite(filters.untilMs)) {
    clauses.push("ts <= ?");
    params.push(Math.trunc(filters.untilMs));
  }
  if (filters.q?.trim()) {
    const pattern = `%${filters.q.trim()}%`;
    clauses.push(
      "(operation LIKE ? OR error_message LIKE ? OR http_route LIKE ? OR actor_did LIKE ? OR peer_service LIKE ? OR raw_json LIKE ?)",
    );
    params.push(pattern, pattern, pattern, pattern, pattern, pattern);
  }
  return {
    where: clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "",
    params,
  };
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
    getDatabaseSize?: () => number;
    defaultGear?: TelemetryGear;
    onPulses?: (pulses: TelemetryGeoPulse[]) => void;
  },
) {
  let inFlightFlush: Promise<TelemetryFlushResult> | null = null;
  const defaultGear: TelemetryGear = options?.defaultGear ?? "sneeze";

  function getMetaInt(key: string, fallback = 0): number {
    const row = runtime.client
      .prepare("SELECT value FROM telemetry_meta WHERE key = ?")
      .get(key) as { value?: string } | undefined;
    if (!row?.value) return fallback;
    const n = Number(row.value);
    return Number.isFinite(n) ? n : fallback;
  }

  function getMetaStr(key: string, fallback = ""): string {
    const row = runtime.client
      .prepare("SELECT value FROM telemetry_meta WHERE key = ?")
      .get(key) as { value?: string } | undefined;
    return row?.value ?? fallback;
  }

  function setMeta(key: string, value: string | number): void {
    runtime.client
      .prepare(
        `INSERT INTO telemetry_meta (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      )
      .run(key, String(value));
  }

  function getLastArchivedRowid(): number {
    return getMetaInt("last_archived_rowid", 0);
  }

  function estimateDatabaseSizeBytes(): number {
    if (options?.getDatabaseSize) {
      try {
        return options.getDatabaseSize();
      } catch {
        // Fallback below
      }
    }
    const row = runtime.client
      .prepare(
        "SELECT COALESCE(SUM(length(raw_json) + 256), 0) AS bytes FROM telemetry_events",
      )
      .get() as { bytes?: number } | undefined;
    return row?.bytes ?? 0;
  }

  function trackDailyWrites(rowsWritten: number, now: number): number {
    const today = utcDayString(now);
    const savedDay = getMetaStr("daily_writes_day", "");
    const prev = savedDay === today ? getMetaInt("daily_writes_est", 0) : 0;
    const next = prev + rowsWritten;
    setMeta("daily_writes_day", today);
    setMeta("daily_writes_est", next);
    return next;
  }

  function ensureSourcePolicy(service: string, now: number): void {
    if (!service || service === "unknown") return;
    runtime.client
      .prepare(
        `INSERT OR IGNORE INTO source_policies
         (service, gear, sample_asset_rate, slow_ms, auto_brake, version, updated_at)
         VALUES (?, ?, 0.05, 250, 1, 1, ?)`,
      )
      .run(service, defaultGear, now);
  }

  function applyAutoBrakeIfNeeded(dailyWrites: number, now: number): boolean {
    if (dailyWrites < DAILY_WRITES_BUDGET) return false;
    const res = runtime.client
      .prepare(
        `UPDATE source_policies
         SET gear = 'shed', version = version + 1, updated_at = ?
         WHERE auto_brake = 1 AND gear != 'shed'`,
      )
      .run(now);
    return Number(res.changes ?? 0) > 0;
  }

  function readPoliciesSync(): SourcePolicyRow[] {
    return runtime.client
      .prepare("SELECT * FROM source_policies ORDER BY service ASC")
      .all() as unknown as SourcePolicyRow[];
  }

  function buildPoliciesMapSync(): Record<string, TelemetryPolicy> {
    const out: Record<string, TelemetryPolicy> = {};
    for (const row of readPoliciesSync()) {
      out[row.service] = {
        version: row.version,
        gear: row.gear,
        sampleAssetRate: row.sample_asset_rate,
        slowMs: row.slow_ms,
      };
    }
    return out;
  }

  function rollupAnalyticsEvent(ev: TelemetryEventRow): void {
    if (ev.is_bot === 1) return;
    const isPageview = ev.event_kind === "pageview";
    const isVitals = ev.event_kind === "vitals";
    if (!isPageview && !isVitals) return;
    const siteId = ev.site_id || "unknown";
    const path = ev.http_route || "/";
    const hourTs = floorHourMs(ev.ts);
    const country = ev.geo_country || "";
    const refererHost = ev.referer_host || "";
    const browser = ev.ua_browser || "";
    const os = ev.ua_os || "";
    const device = ev.ua_device || "";
    const viewportBucket = ev.viewport_bucket || "";
    const bucketKey = [
      hourTs,
      siteId,
      path,
      country,
      refererHost,
      browser,
      os,
      device,
      viewportBucket,
    ].join("|");

    const viewsDelta = isPageview ? 1 : 0;
    const errorsDelta = isPageview && ev.outcome === "error" ? 1 : 0;
    const durationDelta =
      isPageview && ev.duration_ms !== null ? ev.duration_ms : 0;
    const lcpDelta = ev.lcp_ms !== null ? ev.lcp_ms : 0;
    const lcpCount = ev.lcp_ms !== null ? 1 : 0;
    const inpDelta = ev.inp_ms !== null ? ev.inp_ms : 0;
    const inpCount = ev.inp_ms !== null ? 1 : 0;
    const clsDelta = ev.cls !== null ? ev.cls : 0;
    const clsCount = ev.cls !== null ? 1 : 0;

    runtime.client
      .prepare(
        `INSERT INTO analytics_hourly (
          bucket_key, hour_ts, site_id, path, country, referer_host,
          browser, os, device, viewport_bucket,
          views, errors, duration_sum_ms,
          lcp_sum_ms, lcp_count, inp_sum_ms, inp_count, cls_sum, cls_count
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(bucket_key) DO UPDATE SET
          views = views + excluded.views,
          errors = errors + excluded.errors,
          duration_sum_ms = duration_sum_ms + excluded.duration_sum_ms,
          lcp_sum_ms = lcp_sum_ms + excluded.lcp_sum_ms,
          lcp_count = lcp_count + excluded.lcp_count,
          inp_sum_ms = inp_sum_ms + excluded.inp_sum_ms,
          inp_count = inp_count + excluded.inp_count,
          cls_sum = cls_sum + excluded.cls_sum,
          cls_count = cls_count + excluded.cls_count`,
      )
      .run(
        bucketKey,
        hourTs,
        siteId,
        path,
        country,
        refererHost,
        browser,
        os,
        device,
        viewportBucket,
        viewsDelta,
        errorsDelta,
        durationDelta,
        lcpDelta,
        lcpCount,
        inpDelta,
        inpCount,
        clsDelta,
        clsCount,
      );

    if (isPageview) {
      const dayUtc = utcDayString(ev.ts);
      let isNewUnique = 0;
      if (ev.visitor_hash) {
        const res = runtime.client
          .prepare(
            `INSERT OR IGNORE INTO analytics_daily_visitors (day_utc, site_id, visitor_hash)
             VALUES (?, ?, ?)`,
          )
          .run(dayUtc, siteId, ev.visitor_hash);
        isNewUnique = Number(res.changes ?? 0) > 0 ? 1 : 0;
      }
      runtime.client
        .prepare(
          `INSERT INTO analytics_daily_totals (day_utc, site_id, views, unique_visitors)
           VALUES (?, ?, 1, ?)
           ON CONFLICT(day_utc, site_id) DO UPDATE SET
             views = views + 1,
             unique_visitors = unique_visitors + excluded.unique_visitors`,
        )
        .run(dayUtc, siteId, isNewUnique);
    }
  }

  function pruneExpiredHotEvents(force = false): void {
    const now = Date.now();
    const lastPrune = getMetaInt("last_prune_at", 0);
    const dbBytes = estimateDatabaseSizeBytes();
    const overSoftCap = dbBytes > SOFT_CAP_STORAGE_BYTES;
    if (!force && !overSoftCap && now - lastPrune < PRUNE_INTERVAL_MS) {
      return;
    }

    const lastArchivedRowid = getLastArchivedRowid();
    const cutoffTs = now - HOT_RETENTION_MS;
    if (lastArchivedRowid > 0) {
      runtime.client
        .prepare(
          `DELETE FROM telemetry_events
           WHERE ts < ? AND rowid <= ?`,
        )
        .run(cutoffTs, lastArchivedRowid);

      if (overSoftCap) {
        runtime.client
          .prepare(
            `DELETE FROM telemetry_events WHERE rowid IN (
               SELECT rowid FROM telemetry_events
               WHERE rowid <= ?
               ORDER BY rowid ASC
               LIMIT 5000
             )`,
          )
          .run(lastArchivedRowid);
      }
    }

    // Prune raw visitor hashes older than 30 days (daily totals remain forever)
    const visitorCutoffDay = utcDayString(
      now - VISITOR_SET_RETENTION_DAYS * 24 * 60 * 60 * 1000,
    );
    runtime.client
      .prepare("DELETE FROM analytics_daily_visitors WHERE day_utc < ?")
      .run(visitorCutoffDay);

    setMeta("last_prune_at", now);
  }

  async function ingestEvents(events: TelemetryEventRow[]): Promise<{
    accepted: number;
    policies: Record<string, TelemetryPolicy>;
    pulses: TelemetryGeoPulse[];
  }> {
    await runtime.ensureMigrated();
    if (events.length === 0) {
      return {
        accepted: 0,
        policies: buildPoliciesMapSync(),
        pulses: [],
      };
    }

    const now = Date.now();
    const stmt = runtime.client.prepare(
      `INSERT OR IGNORE INTO telemetry_events (
        id, ts, start_ms, received_at, severity, service, environment,
        event_kind, operation, outcome, trace_id, span_id, parent_span_id,
        peer_service, span_kind, request_id, duration_ms, site_id, actor_did,
        http_method, http_route, http_status, error_type, error_message,
        geo_country, geo_city, geo_colo, geo_lat, geo_lng,
        referer_host, ua_browser, ua_os, ua_device, is_bot,
        visitor_hash, viewport_bucket, lcp_ms, inp_ms, cls,
        archived, raw_json
      ) VALUES (
        ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        0, ?
      )`,
    );

    let accepted = 0;
    const seenServices = new Set<string>();
    const pulses: TelemetryGeoPulse[] = [];

    for (const ev of events) {
      const res = stmt.run(
        ev.id,
        ev.ts,
        ev.start_ms ?? ev.ts,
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
        ev.peer_service ?? "",
        ev.span_kind ?? "server",
        ev.request_id,
        ev.duration_ms,
        ev.site_id,
        ev.actor_did,
        ev.http_method,
        ev.http_route,
        ev.http_status,
        ev.error_type,
        ev.error_message,
        ev.geo_country ?? "",
        ev.geo_city ?? "",
        ev.geo_colo ?? "",
        ev.geo_lat ?? null,
        ev.geo_lng ?? null,
        ev.referer_host ?? "",
        ev.ua_browser ?? "",
        ev.ua_os ?? "",
        ev.ua_device ?? "",
        ev.is_bot ?? 0,
        ev.visitor_hash ?? "",
        ev.viewport_bucket ?? "",
        ev.lcp_ms ?? null,
        ev.inp_ms ?? null,
        ev.cls ?? null,
        ev.raw_json,
      );
      const inserted = Number(res.changes ?? 0);
      if (inserted > 0) {
        accepted += inserted;
        if (ev.service) seenServices.add(ev.service);
        rollupAnalyticsEvent(ev);
        const pulse = rowToPulse(ev);
        if (pulse) pulses.push(pulse);
      }
    }

    for (const svc of seenServices) {
      ensureSourcePolicy(svc, now);
    }

    const dailyWrites = trackDailyWrites(accepted * EST_WRITES_PER_EVENT, now);
    const braked = applyAutoBrakeIfNeeded(dailyWrites, now);
    pruneExpiredHotEvents(false);

    if (accepted > 0) {
      runtime.invalidateViews("recent");
    }
    if (braked || seenServices.size > 0) {
      runtime.invalidateViews("policies");
    }

    if (pulses.length > 0 && options?.onPulses) {
      options.onPulses(pulses);
    }

    if (options?.scheduleAlarm && accepted > 0) {
      const lastArchived = getLastArchivedRowid();
      const unarchivedRow = runtime.client
        .prepare(
          "SELECT COUNT(*) AS count FROM telemetry_events WHERE rowid > ?",
        )
        .get(lastArchived) as { count?: number } | undefined;
      const unarchived = unarchivedRow?.count ?? 0;
      const delay =
        unarchived >= FLUSH_BATCH_SIZE
          ? FAST_FLUSH_DELAY_MS
          : HOURLY_FLUSH_DELAY_MS;
      await options.scheduleAlarm(now + delay);
    }

    return {
      accepted,
      policies: buildPoliciesMapSync(),
      pulses,
    };
  }

  async function queryEvents(
    filters: TelemetryQueryFilters = {},
  ): Promise<TelemetryEventRow[]> {
    await runtime.ensureMigrated();
    const lastArchived = getLastArchivedRowid();
    const { where, params } = buildWhereClause(filters);
    const limit = Math.max(1, Math.min(500, Math.trunc(filters.limit ?? 100)));
    params.push(limit);

    const rows = runtime.client
      .prepare(
        `SELECT rowid AS seq, * FROM telemetry_events ${where} ORDER BY ts DESC, rowid DESC LIMIT ?`,
      )
      .all(...params) as unknown as TelemetryEventRow[];

    return rows.map((r) => ({
      ...r,
      archived: (r.seq ?? 0) <= lastArchived ? 1 : 0,
    }));
  }

  async function getHistogram(
    filters: TelemetryQueryFilters = {},
    bucketCount = 36,
  ): Promise<TelemetryHistogramBucket[]> {
    await runtime.ensureMigrated();
    const now = Date.now();
    const untilMs = filters.untilMs ?? now;
    const sinceMs = filters.sinceMs ?? untilMs - 24 * 60 * 60 * 1000;
    const span = Math.max(60_000, untilMs - sinceMs);
    const count = Math.max(8, Math.min(72, bucketCount));
    const step = Math.ceil(span / count);

    const buckets: TelemetryHistogramBucket[] = [];
    for (let i = 0; i < count; i++) {
      const ts = sinceMs + i * step;
      buckets.push({ ts, endTs: ts + step, ok: 0, degraded: 0, error: 0 });
    }

    const { where, params } = buildWhereClause({
      ...filters,
      sinceMs,
      untilMs,
    });
    const rows = runtime.client
      .prepare(
        `SELECT
          CAST((ts - ?) / ? AS INTEGER) AS b,
          outcome,
          COUNT(*) AS c
         FROM telemetry_events
         ${where}
         GROUP BY b, outcome`,
      )
      .all(sinceMs, step, ...params) as Array<{
      b: number;
      outcome: string;
      c: number;
    }>;

    for (const r of rows) {
      const idx = Math.max(0, Math.min(count - 1, r.b));
      const bucket = buckets[idx]!;
      if (r.outcome === "error") bucket.error += r.c;
      else if (r.outcome === "degraded") bucket.degraded += r.c;
      else bucket.ok += r.c;
    }
    return buckets;
  }

  async function getBubbleUp(
    filters: TelemetryQueryFilters = {},
  ): Promise<TelemetryBubbleUpDimension[]> {
    await runtime.ensureMigrated();
    const { where, params } = buildWhereClause(filters);
    const dims: Array<{ col: string; label: string }> = [
      { col: "http_route", label: "Route" },
      { col: "site_id", label: "Site" },
      { col: "geo_colo", label: "Edge Colo" },
      { col: "error_type", label: "Error Type" },
      { col: "peer_service", label: "Dependency" },
      { col: "ua_browser", label: "Browser" },
    ];

    const totalsRow = runtime.client
      .prepare(
        `SELECT
          COUNT(*) AS total,
          COALESCE(SUM(CASE WHEN outcome != 'ok' OR duration_ms >= 250 THEN 1 ELSE 0 END), 0) AS outliers
         FROM telemetry_events ${where}`,
      )
      .get(...params) as { total?: number; outliers?: number } | undefined;

    const total = totalsRow?.total ?? 0;
    const totalOutliers = totalsRow?.outliers ?? 0;
    const totalBaseline = Math.max(1, total - totalOutliers);
    if (totalOutliers === 0) return [];

    const result: TelemetryBubbleUpDimension[] = [];
    for (const dim of dims) {
      const rows = runtime.client
        .prepare(
          `SELECT
            ${dim.col} AS val,
            COALESCE(SUM(CASE WHEN outcome != 'ok' OR duration_ms >= 250 THEN 1 ELSE 0 END), 0) AS outliers,
            COALESCE(SUM(CASE WHEN outcome = 'ok' AND (duration_ms IS NULL OR duration_ms < 250) THEN 1 ELSE 0 END), 0) AS baseline
           FROM telemetry_events ${where}
           GROUP BY ${dim.col}
           HAVING val != '' AND outliers > 0
           ORDER BY outliers DESC
           LIMIT 5`,
        )
        .all(...params) as Array<{
        val: string;
        outliers: number;
        baseline: number;
      }>;
      if (rows.length === 0) continue;
      const items = rows
        .map((r) => {
          const outlierPct = Math.round((r.outliers / totalOutliers) * 100);
          const baselinePct = Math.round((r.baseline / totalBaseline) * 100);
          const lift =
            baselinePct > 0
              ? Math.round((outlierPct / baselinePct) * 10) / 10
              : outlierPct > 0
                ? 9.9
                : 1;
          return {
            value: r.val,
            outlierCount: r.outliers,
            outlierPct,
            baselinePct,
            lift,
          };
        })
        .toSorted((a, b) => b.lift - a.lift || b.outlierCount - a.outlierCount);
      result.push({ field: dim.col, label: dim.label, items });
    }
    return result;
  }

  async function getTrace(traceId: string): Promise<TelemetryTraceDetail> {
    await runtime.ensureMigrated();
    const clean = traceId.trim().toLowerCase();
    if (!clean) {
      return {
        traceId: "",
        spans: [],
        rootStartMs: 0,
        totalDurationMs: 0,
        breakdown: [],
      };
    }
    const lastArchived = getLastArchivedRowid();
    const rawSpans = runtime.client
      .prepare(
        `SELECT rowid AS seq, * FROM telemetry_events
         WHERE trace_id = ?
         ORDER BY CASE WHEN start_ms > 0 THEN start_ms ELSE ts END ASC, rowid ASC`,
      )
      .all(clean) as unknown as TelemetryEventRow[];

    const spans = rawSpans.map((sp) => ({
      ...sp,
      start_ms: sp.start_ms > 0 ? sp.start_ms : sp.ts,
      archived: (sp.seq ?? 0) <= lastArchived ? 1 : 0,
    }));

    if (spans.length === 0) {
      return {
        traceId: clean,
        spans: [],
        rootStartMs: 0,
        totalDurationMs: 0,
        breakdown: [],
      };
    }

    let minStart = Infinity;
    let maxEnd = 0;
    for (const sp of spans) {
      const sMs = sp.start_ms;
      const eMs = sMs + Math.max(0.1, sp.duration_ms ?? 0);
      if (sMs < minStart) minStart = sMs;
      if (eMs > maxEnd) maxEnd = eMs;
    }
    const totalDurationMs = Math.max(
      0.1,
      Math.round((maxEnd - minStart) * 10) / 10,
    );

    const byTarget = new Map<
      string,
      { count: number; totalMs: number; errors: number }
    >();
    let sumMs = 0;
    for (const sp of spans) {
      const target = sp.peer_service || sp.service || "app";
      const dur = Math.max(0, sp.duration_ms ?? 0);
      sumMs += dur;
      const cur = byTarget.get(target) ?? { count: 0, totalMs: 0, errors: 0 };
      cur.count += 1;
      cur.totalMs += dur;
      if (sp.outcome === "error") cur.errors += 1;
      byTarget.set(target, cur);
    }

    const breakdown = [...byTarget.entries()]
      .map(([target, st]) => ({
        target,
        count: st.count,
        totalMs: Math.round(st.totalMs * 10) / 10,
        pct: sumMs > 0 ? Math.round((st.totalMs / sumMs) * 100) : 0,
        errors: st.errors,
      }))
      .toSorted((a, b) => b.totalMs - a.totalMs);

    return {
      traceId: clean,
      spans,
      rootStartMs: minStart,
      totalDurationMs,
      breakdown,
    };
  }

  async function getAnalytics(params?: {
    siteId?: string;
    days?: number;
  }): Promise<TelemetryAnalyticsSnapshot> {
    await runtime.ensureMigrated();
    const siteId = params?.siteId?.trim() || "all";
    const days = Math.max(1, Math.min(365, Math.trunc(params?.days ?? 14)));
    const now = Date.now();
    const sinceHour = floorHourMs(now - days * 24 * 60 * 60 * 1000);
    const sinceDay = utcDayString(now - days * 24 * 60 * 60 * 1000);

    const siteClause = siteId === "all" ? "" : "AND site_id = ?";
    const siteParams = siteId === "all" ? [] : [siteId];

    const siteRows = runtime.client
      .prepare(
        `SELECT DISTINCT site_id FROM analytics_hourly WHERE site_id != '' ORDER BY site_id ASC`,
      )
      .all() as Array<{ site_id: string }>;

    const totalsRow = runtime.client
      .prepare(
        `SELECT
          COALESCE(SUM(views), 0) AS views,
          COALESCE(SUM(errors), 0) AS errors,
          COALESCE(SUM(duration_sum_ms), 0) AS dur_sum,
          COALESCE(SUM(lcp_sum_ms), 0) AS lcp_sum,
          COALESCE(SUM(lcp_count), 0) AS lcp_count,
          COALESCE(SUM(inp_sum_ms), 0) AS inp_sum,
          COALESCE(SUM(inp_count), 0) AS inp_count,
          COALESCE(SUM(cls_sum), 0) AS cls_sum,
          COALESCE(SUM(cls_count), 0) AS cls_count
         FROM analytics_hourly
         WHERE hour_ts >= ? ${siteClause}`,
      )
      .get(sinceHour, ...siteParams) as {
      views: number;
      errors: number;
      dur_sum: number;
      lcp_sum: number;
      lcp_count: number;
      inp_sum: number;
      inp_count: number;
      cls_sum: number;
      cls_count: number;
    };

    const uniqueRow = runtime.client
      .prepare(
        `SELECT COALESCE(SUM(unique_visitors), 0) AS uniques
         FROM analytics_daily_totals
         WHERE day_utc >= ? ${siteClause}`,
      )
      .get(sinceDay, ...siteParams) as { uniques: number };

    // Time series: hourly for 1 day, daily for >1 day
    let series: TelemetryAnalyticsSnapshot["series"];
    if (days <= 1) {
      const hourRows = runtime.client
        .prepare(
          `SELECT hour_ts, SUM(views) AS views, SUM(errors) AS errors
           FROM analytics_hourly
           WHERE hour_ts >= ? ${siteClause}
           GROUP BY hour_ts
           ORDER BY hour_ts ASC`,
        )
        .all(sinceHour, ...siteParams) as Array<{
        hour_ts: number;
        views: number;
        errors: number;
      }>;
      const byHour = new Map(hourRows.map((r) => [r.hour_ts, r]));
      series = [];
      for (let i = 23; i >= 0; i--) {
        const h = floorHourMs(now - i * 3_600_000);
        const found = byHour.get(h);
        series.push({
          ts: h,
          label: new Date(h).toISOString().slice(11, 16),
          views: found?.views ?? 0,
          uniqueVisitors: found?.views ?? 0,
          errors: found?.errors ?? 0,
        });
      }
    } else {
      const dailyRows = runtime.client
        .prepare(
          `SELECT day_utc, SUM(views) AS views, SUM(unique_visitors) AS uniques
           FROM analytics_daily_totals
           WHERE day_utc >= ? ${siteClause}
           GROUP BY day_utc
           ORDER BY day_utc ASC`,
        )
        .all(sinceDay, ...siteParams) as Array<{
        day_utc: string;
        views: number;
        uniques: number;
      }>;
      const byDay = new Map(dailyRows.map((r) => [r.day_utc, r]));
      const spanDays = Math.min(days, 90);
      series = [];
      for (let i = spanDays - 1; i >= 0; i--) {
        const ts = now - i * 86_400_000;
        const d = utcDayString(ts);
        const found = byDay.get(d);
        series.push({
          ts,
          label: d.slice(5),
          views: found?.views ?? 0,
          uniqueVisitors: found?.uniques ?? 0,
          errors: 0,
        });
      }
    }

    const topPages = (
      runtime.client
        .prepare(
          `SELECT path, SUM(views) AS views, SUM(errors) AS errors,
            CASE WHEN SUM(views) > 0 THEN SUM(duration_sum_ms) / SUM(views) ELSE 0 END AS avg_ms
           FROM analytics_hourly
           WHERE hour_ts >= ? ${siteClause} AND views > 0
           GROUP BY path
           ORDER BY views DESC
           LIMIT 15`,
        )
        .all(sinceHour, ...siteParams) as Array<{
        path: string;
        views: number;
        errors: number;
        avg_ms: number;
      }>
    ).map((r) => ({
      path: r.path,
      views: r.views,
      errors: r.errors,
      avgMs: Math.round(r.avg_ms * 10) / 10,
    }));

    const topReferrers = runtime.client
      .prepare(
        `SELECT referer_host AS host, SUM(views) AS views
         FROM analytics_hourly
         WHERE hour_ts >= ? ${siteClause} AND referer_host != '' AND views > 0
         GROUP BY referer_host
         ORDER BY views DESC
         LIMIT 12`,
      )
      .all(sinceHour, ...siteParams) as Array<{ host: string; views: number }>;

    const topCountries = runtime.client
      .prepare(
        `SELECT country, SUM(views) AS views
         FROM analytics_hourly
         WHERE hour_ts >= ? ${siteClause} AND country != '' AND views > 0
         GROUP BY country
         ORDER BY views DESC
         LIMIT 12`,
      )
      .all(sinceHour, ...siteParams) as Array<{
      country: string;
      views: number;
    }>;

    const topBrowsers = runtime.client
      .prepare(
        `SELECT browser, SUM(views) AS views
         FROM analytics_hourly
         WHERE hour_ts >= ? ${siteClause} AND browser != '' AND views > 0
         GROUP BY browser
         ORDER BY views DESC
         LIMIT 10`,
      )
      .all(sinceHour, ...siteParams) as Array<{
      browser: string;
      views: number;
    }>;

    const topDevices = runtime.client
      .prepare(
        `SELECT device, SUM(views) AS views
         FROM analytics_hourly
         WHERE hour_ts >= ? ${siteClause} AND device != '' AND views > 0
         GROUP BY device
         ORDER BY views DESC
         LIMIT 6`,
      )
      .all(sinceHour, ...siteParams) as Array<{
      device: string;
      views: number;
    }>;

    const topViewports = runtime.client
      .prepare(
        `SELECT viewport_bucket AS bucket, SUM(views + lcp_count + inp_count) AS views
         FROM analytics_hourly
         WHERE hour_ts >= ? ${siteClause} AND viewport_bucket != ''
         GROUP BY viewport_bucket
         ORDER BY views DESC
         LIMIT 6`,
      )
      .all(sinceHour, ...siteParams) as Array<{
      bucket: string;
      views: number;
    }>;

    return {
      siteId,
      days,
      sites: siteRows.map((r) => r.site_id),
      totals: {
        views: totalsRow.views,
        uniqueVisitors: uniqueRow.uniques,
        errors: totalsRow.errors,
        avgDurationMs:
          totalsRow.views > 0
            ? Math.round((totalsRow.dur_sum / totalsRow.views) * 10) / 10
            : null,
        lcpAvgMs:
          totalsRow.lcp_count > 0
            ? Math.round(totalsRow.lcp_sum / totalsRow.lcp_count)
            : null,
        inpAvgMs:
          totalsRow.inp_count > 0
            ? Math.round(totalsRow.inp_sum / totalsRow.inp_count)
            : null,
        clsAvg:
          totalsRow.cls_count > 0
            ? Math.round((totalsRow.cls_sum / totalsRow.cls_count) * 1000) /
              1000
            : null,
      },
      series,
      topPages,
      topReferrers,
      topCountries,
      topBrowsers,
      topDevices,
      topViewports,
    };
  }

  async function getTopology(params?: {
    sinceMs?: number;
  }): Promise<TelemetryTopologySnapshot> {
    await runtime.ensureMigrated();
    const sinceMs = params?.sinceMs ?? Date.now() - 24 * 60 * 60 * 1000;
    const rows = runtime.client
      .prepare(
        `SELECT service, peer_service, site_id, outcome, duration_ms, event_kind
         FROM telemetry_events
         WHERE ts >= ?
         ORDER BY ts DESC
         LIMIT 5000`,
      )
      .all(sinceMs) as Array<{
      service: string;
      peer_service: string;
      site_id: string;
      outcome: string;
      duration_ms: number | null;
      event_kind: string;
    }>;

    const nodeMap = new Map<
      string,
      {
        requests: number;
        errors: number;
        degraded: number;
        durations: number[];
      }
    >();
    const edgeMap = new Map<
      string,
      {
        from: string;
        to: string;
        requests: number;
        errors: number;
        durations: number[];
      }
    >();

    function touchNode(id: string, outcome: string, dur: number | null) {
      const cur = nodeMap.get(id) ?? {
        requests: 0,
        errors: 0,
        degraded: 0,
        durations: [],
      };
      cur.requests += 1;
      if (outcome === "error") cur.errors += 1;
      else if (outcome === "degraded") cur.degraded += 1;
      if (dur !== null && Number.isFinite(dur)) cur.durations.push(dur);
      nodeMap.set(id, cur);
    }

    function touchEdge(
      from: string,
      to: string,
      outcome: string,
      dur: number | null,
    ) {
      const key = `${from}=>${to}`;
      const cur = edgeMap.get(key) ?? {
        from,
        to,
        requests: 0,
        errors: 0,
        durations: [],
      };
      cur.requests += 1;
      if (outcome === "error") cur.errors += 1;
      if (dur !== null && Number.isFinite(dur)) cur.durations.push(dur);
      edgeMap.set(key, cur);
    }

    for (const r of rows) {
      const src = r.service || "hub";
      const appNode = r.site_id ? `${src}:${r.site_id}` : src;
      if (r.peer_service) {
        touchNode(appNode, "ok", null);
        touchNode(r.peer_service, r.outcome, r.duration_ms);
        touchEdge(appNode, r.peer_service, r.outcome, r.duration_ms);
      } else {
        const edgeSource = "edge";
        touchNode(edgeSource, "ok", null);
        touchNode(appNode, r.outcome, r.duration_ms);
        touchEdge(edgeSource, appNode, r.outcome, r.duration_ms);
      }
    }

    const nodes: TelemetryTopologyNode[] = [...nodeMap.entries()].map(
      ([id, st]) => {
        const sorted = st.durations.toSorted((a, b) => a - b);
        const avg =
          sorted.length > 0
            ? Math.round(
                (sorted.reduce((a, b) => a + b, 0) / sorted.length) * 10,
              ) / 10
            : 0;
        return {
          id,
          label: id === "edge" ? "Cloudflare Edge" : id,
          tier: classifyNodeTier(id),
          requests: st.requests,
          errors: st.errors,
          degraded: st.degraded,
          avgMs: avg,
          p95Ms: computePercentile(sorted, 0.95),
        };
      },
    );

    const edges: TelemetryTopologyEdge[] = [...edgeMap.values()].map((e) => {
      const sorted = e.durations.toSorted((a, b) => a - b);
      const avg =
        sorted.length > 0
          ? Math.round(
              (sorted.reduce((a, b) => a + b, 0) / sorted.length) * 10,
            ) / 10
          : 0;
      return {
        from: e.from,
        to: e.to,
        requests: e.requests,
        errors: e.errors,
        avgMs: avg,
        p95Ms: computePercentile(sorted, 0.95),
      };
    });

    return { sinceMs, nodes, edges };
  }

  async function getRecentGeoPulses(limit = 60): Promise<TelemetryGeoPulse[]> {
    await runtime.ensureMigrated();
    const clamped = Math.max(1, Math.min(200, Math.trunc(limit)));
    const rows = runtime.client
      .prepare(
        `SELECT rowid AS seq, * FROM telemetry_events
         WHERE geo_lat IS NOT NULL AND geo_lng IS NOT NULL
         ORDER BY ts DESC, rowid DESC
         LIMIT ?`,
      )
      .all(clamped) as unknown as TelemetryEventRow[];
    const out: TelemetryGeoPulse[] = [];
    for (const r of rows) {
      const pulse = rowToPulse(r);
      if (pulse) out.push(pulse);
    }
    return out;
  }

  async function getStats(): Promise<TelemetryStatsSnapshot> {
    await runtime.ensureMigrated();
    const lastArchived = getLastArchivedRowid();
    const counts = runtime.client
      .prepare(
        `SELECT
          COUNT(*) AS total,
          COALESCE(SUM(CASE WHEN rowid > ? THEN 1 ELSE 0 END), 0) AS unarchived,
          COALESCE(SUM(CASE WHEN outcome = 'error' THEN 1 ELSE 0 END), 0) AS errors,
          COALESCE(SUM(CASE WHEN outcome = 'degraded' THEN 1 ELSE 0 END), 0) AS degraded
         FROM telemetry_events`,
      )
      .get(lastArchived) as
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
    const siteRows = runtime.client
      .prepare(
        "SELECT DISTINCT site_id FROM telemetry_events WHERE site_id != '' ORDER BY site_id ASC",
      )
      .all() as Array<{ site_id: string }>;

    return {
      totalBuffered: counts?.total ?? 0,
      unarchivedCount: counts?.unarchived ?? 0,
      archiveCount: archiveRow?.count ?? 0,
      errorCount: counts?.errors ?? 0,
      degradedCount: counts?.degraded ?? 0,
      services: serviceRows.map((r) => r.service),
      sites: siteRows.map((r) => r.site_id),
    };
  }

  async function getBudget(): Promise<TelemetryBudgetSnapshot> {
    await runtime.ensureMigrated();
    const stats = await getStats();
    const archiveBytesRow = runtime.client
      .prepare(
        "SELECT COALESCE(SUM(byte_size), 0) AS bytes FROM telemetry_archives",
      )
      .get() as { bytes?: number } | undefined;
    const today = utcDayString(Date.now());
    const savedDay = getMetaStr("daily_writes_day", "");
    const dailyWritesEst =
      savedDay === today ? getMetaInt("daily_writes_est", 0) : 0;

    return {
      databaseSizeBytes: estimateDatabaseSizeBytes(),
      includedStorageBytes: INCLUDED_STORAGE_BYTES,
      maxStorageBytes: MAX_STORAGE_BYTES,
      softCapStorageBytes: SOFT_CAP_STORAGE_BYTES,
      dailyWritesEst,
      dailyWritesBudget: DAILY_WRITES_BUDGET,
      monthlyWritesProjected: dailyWritesEst * 30,
      includedMonthlyWrites: INCLUDED_MONTHLY_WRITES,
      hotRetentionDays: HOT_RETENTION_DAYS,
      flushIntervalMinutes: Math.round(HOURLY_FLUSH_DELAY_MS / 60_000),
      totalBuffered: stats.totalBuffered,
      unarchivedCount: stats.unarchivedCount,
      archiveCount: stats.archiveCount,
      archiveTotalBytes: archiveBytesRow?.bytes ?? 0,
      policies: readPoliciesSync(),
    };
  }

  async function listPolicies(): Promise<SourcePolicyRow[]> {
    await runtime.ensureMigrated();
    return readPoliciesSync();
  }

  async function getPoliciesMap(): Promise<Record<string, TelemetryPolicy>> {
    await runtime.ensureMigrated();
    return buildPoliciesMapSync();
  }

  async function setSourcePolicy(input: {
    service: string;
    gear: TelemetryGear;
    sampleAssetRate?: number;
    slowMs?: number;
    autoBrake?: boolean;
  }): Promise<SourcePolicyRow> {
    return (await runtime.callMethod(
      { role: "owner" } as TPrincipal,
      "setSourcePolicy",
      input,
    )) as SourcePolicyRow;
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
    const lastArchived = getLastArchivedRowid();
    const rows = runtime.client
      .prepare(
        `SELECT rowid AS seq, * FROM telemetry_events
         WHERE rowid > ?
         ORDER BY rowid ASC
         LIMIT ?`,
      )
      .all(lastArchived, FLUSH_BATCH_SIZE) as unknown as TelemetryEventRow[];

    if (rows.length === 0) {
      return {
        flushed: 0,
        key: null,
        byteSize: 0,
        remainingUnarchived: 0,
        compressed: false,
      };
    }

    const now = Date.now();
    const lines = rows.map((row) =>
      JSON.stringify({
        seq: row.seq,
        id: row.id,
        ts: row.ts,
        start_ms: row.start_ms || row.ts,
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
        peer_service: row.peer_service || undefined,
        span_kind: row.span_kind || undefined,
        request_id: row.request_id || undefined,
        duration_ms: row.duration_ms ?? undefined,
        site_id: row.site_id || undefined,
        actor_did: row.actor_did || undefined,
        http_method: row.http_method || undefined,
        http_route: row.http_route || undefined,
        http_status: row.http_status ?? undefined,
        error_type: row.error_type || undefined,
        error_message: row.error_message || undefined,
        geo_country: row.geo_country || undefined,
        geo_city: row.geo_city || undefined,
        geo_colo: row.geo_colo || undefined,
        attributes: parseRawJsonSafe(row.raw_json),
      }),
    );
    const rawNdjson = `${lines.join("\n")}\n`;
    const { body, byteSize, compressed } = await maybeGzip(rawNdjson);
    const key = buildArchiveObjectKey(rows[0]!.ts || now, compressed);

    await options.bucket.put(key, body, {
      httpMetadata: {
        contentType: "application/x-ndjson; charset=utf-8",
        ...(compressed ? { contentEncoding: "gzip" } : {}),
      },
    });

    const maxRowid = rows[rows.length - 1]!.seq ?? lastArchived;
    setMeta("last_archived_rowid", maxRowid);

    runtime.client
      .prepare(
        "INSERT OR REPLACE INTO telemetry_archives (key, event_count, byte_size, created_at) VALUES (?, ?, ?, ?)",
      )
      .run(key, rows.length, byteSize, now);

    pruneExpiredHotEvents(true);
    const remRow = runtime.client
      .prepare("SELECT COUNT(*) AS count FROM telemetry_events WHERE rowid > ?")
      .get(maxRowid) as { count?: number } | undefined;
    const remainingUnarchived = remRow?.count ?? 0;

    runtime.invalidateViews("recent", "archives");
    if (remainingUnarchived > 0 && options.scheduleAlarm) {
      await options.scheduleAlarm(Date.now() + FAST_FLUSH_DELAY_MS);
    }

    return {
      flushed: rows.length,
      key,
      byteSize,
      remainingUnarchived,
      compressed,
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
    getHistogram,
    getBubbleUp,
    getTrace,
    getAnalytics,
    getTopology,
    getRecentGeoPulses,
    getStats,
    getBudget,
    listPolicies,
    getPoliciesMap,
    setSourcePolicy,
    listArchives,
    flushToR2,
  };
}
