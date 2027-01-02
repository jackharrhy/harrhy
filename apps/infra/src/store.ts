import type { BucketLike } from "@harrhy/orbit/buckets";
import { openInfraTelemetryLogsScope } from "./storage/contract.ts";
import { buildSystemSnapshot, type SystemSnapshot } from "./system.ts";
import type { HostSample, HostSnapshot } from "./host.ts";
import { EDGE_HOST, HOSTS } from "@harrhy/host";
import {
  and,
  asc,
  desc,
  eq,
  getTableColumns,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  like,
  lt,
  lte,
  ne,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import type { TelemetryGear, TelemetryPolicy } from "@harrhy/logger/otlp";
import { defineOrb, orbMethod, OrbRuntime, z } from "@harrhy/orbit";
import {
  CANONICAL_TOPOLOGY_EDGES,
  CANONICAL_TOPOLOGY_NODES,
  type CanonicalTopologyEdge,
  type CanonicalTopologyNode,
} from "./topology-spec.gen.ts";
import {
  TELEMETRYGEAR_INITIAL_STATE,
  transitionTelemetryGear,
} from "./gear.machine.gen.ts";
import {
  candidateMonths,
  downloadAsnDb,
  downloadGeoDb,
  openAsnDb,
  openGeoDb,
  toPlace,
  type Place,
} from "./geo.ts";
import type { Mmdb } from "./mmdb.ts";
import { createErrorIssuesStore } from "./issues.ts";
import { queryAnomalyBands, type AnomalyBandsSnapshot } from "./anomalies.ts";
import type { TelemetryEventRow } from "./otlp.ts";
import {
  analyticsDailyTotals,
  analyticsDailyVisitors,
  analyticsHourly,
  hostSamples,
  ipGeo,
  sourcePolicies,
  telemetryArchives,
  telemetryEvents,
  telemetryMeta,
  telemetrySchema,
} from "./schema.gen.ts";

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
  minDurationMs?: number;
  sort?: "recent" | "slow";
  q?: string;
  /** Events belonging to one Orb: its jobs' operations, or calls to it. */
  orb?: { operationPrefix: string | null; peerService: string };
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

function tallyVisitorPaths(
  m: Map<string, string>,
): Array<{ path: string; views: number }> {
  const counts = new Map<string, number>();
  for (const p of m.values()) {
    counts.set(p, (counts.get(p) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .map(([path, views]) => ({ path, views }))
    .toSorted((a, b) => b.views - a.views)
    .slice(0, 10);
}

export interface TelemetryAnalyticsSnapshot {
  siteId: string;
  days: number;
  sites: string[];
  totals: {
    views: number;
    uniqueVisitors: number;
    activeVisitors: number;
    botRequests: number;
    human404s: number;
    bot404s: number;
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
    sparkline: number[];
  }>;
  topReferrers: Array<{ host: string; views: number }>;
  topReferrerUrls: Array<{ url: string; host: string; views: number }>;
  topCampaigns: Array<{ campaign: string; views: number }>;
  topEntryPages: Array<{ path: string; views: number }>;
  topExitPages: Array<{ path: string; views: number }>;
  topBots: Array<{ name: string; category: string; requests: number }>;
  top404s: Array<{ path: string; human: number; bot: number }>;
  topCountries: Array<{ country: string; views: number }>;
  topCities: Array<{ city: string; country: string; views: number }>;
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
  canonicalNodes?: readonly CanonicalTopologyNode[];
  canonicalEdges?: readonly CanonicalTopologyEdge[];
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

interface ClientErrorGroup {
  host: string;
  siteId: string;
  errorType: string;
  errorMessage: string;
  httpRoute: string;
  component: string;
  count: number;
  firstSeenMs: number;
  lastSeenMs: number;
  browsers: string[];
  devices: string[];
  sampleStack: string | null;
  sampleSource: string | null;
  latestTraceId: string | null;
}

interface ClientPerfBreakdownItem {
  gpu: string;
  browser: string;
  device: string;
  samples: number;
  avgFps: number;
  p95FrameMs: number;
  slowSessions: number;
}

export interface ClientPerfGroup {
  component: string;
  engine: string;
  host: string;
  siteId: string;
  samples: number;
  avgFps: number;
  p95FrameMs: number;
  avgJankPct: number;
  avgInitMs: number | null;
  totalSampleS: number;
  slowSessions: number;
  lastSeenMs: number;
  latestTraceId: string | null;
  topGpus: Array<{ gpu: string; samples: number; avgFps: number }>;
  topBrowsers: Array<{ browser: string; samples: number; avgFps: number }>;
  breakdown: ClientPerfBreakdownItem[];
  slowestProfile: {
    label: string;
    avgFps: number;
    p95FrameMs: number;
    samples: number;
  } | null;
}

export interface TelemetryClientHealthSummary {
  sinceMs: number;
  siteId: string;
  sites: string[];
  totals: {
    totalErrors: number;
    uniqueErrorGroups: number;
    perfSamples: number;
    slowSessions: number;
  };
  errors: ClientErrorGroup[];
  perf: ClientPerfGroup[];
}

export interface TelemetryBudgetSnapshot {
  databaseSizeBytes: number;
  softCapStorageBytes: number;
  /** The edge host's root disk, from its latest stats sample. */
  disk: { totalB: number; usedB: number; at: number } | null;
  /** Gears brake once the disk is this full. */
  brakeDiskPct: number;
  hotRetentionDays: number;
  flushIntervalMinutes: number;
  totalBuffered: number;
  unarchivedCount: number;
  archiveCount: number;
  archiveTotalBytes: number;
  policies: SourcePolicyRow[];
}

const rowidCol = sql<number>`rowid`;

export const TelemetryOrb = defineOrb({
  id: "harrhy.telemetry",
  schema: telemetrySchema,
  views: {
    recent: async (db): Promise<TelemetryEventRow[]> =>
      db
        .select()
        .from(telemetryEvents)
        .orderBy(desc(telemetryEvents.ts))
        .limit(80)
        .all() as TelemetryEventRow[],
    archives: async (db): Promise<TelemetryArchiveRow[]> =>
      db
        .select()
        .from(telemetryArchives)
        .orderBy(desc(telemetryArchives.created_at))
        .limit(50)
        .all(),
    policies: async (db): Promise<SourcePolicyRow[]> =>
      db
        .select()
        .from(sourcePolicies)
        .orderBy(asc(sourcePolicies.service))
        .all() as SourcePolicyRow[],
  },
  methods: {
    setSourcePolicy: orbMethod(
      z.object({
        service: z.string(),
        gear: z.enum(["sneeze", "cruise", "eco", "shed"]),
        sampleAssetRate: z.number().optional(),
        slowMs: z.number().optional(),
        autoBrake: z.boolean().optional(),
      }),
      async (ctx, input) => {
        const service = input.service.trim();
        if (!service) throw new Error("Service name is required");
        const existing = ctx.db
          .select()
          .from(sourcePolicies)
          .where(eq(sourcePolicies.service, service))
          .get() as SourcePolicyRow | undefined;
        const currentGear = existing?.gear ?? TELEMETRYGEAR_INITIAL_STATE;
        const nextGear = transitionTelemetryGear(
          currentGear,
          `set_${input.gear}`,
        );
        if (!nextGear) {
          throw new Error(
            `Invalid TelemetryGear transition: ${currentGear} --(set_${input.gear})--> forbidden`,
          );
        }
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
        ctx.db
          .insert(sourcePolicies)
          .values({
            service,
            gear: nextGear,
            sample_asset_rate: sampleAssetRate,
            slow_ms: slowMs,
            auto_brake: autoBrake,
            version: nextVersion,
            updated_at: updatedAt,
          })
          .onConflictDoUpdate({
            target: sourcePolicies.service,
            set: {
              gear: nextGear,
              sample_asset_rate: sampleAssetRate,
              slow_ms: slowMs,
              auto_brake: autoBrake,
              version: nextVersion,
              updated_at: updatedAt,
            },
          })
          .run();
        ctx.invalidate("policies");
        return {
          service,
          gear: nextGear,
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
const SOFT_CAP_STORAGE_BYTES = 2 * 1024 * 1024 * 1024;
const BRAKE_DISK_PCT = 90;
const HOST_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const HOST_SERIES_POINTS = 240;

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

async function maybeGzip(input: string): Promise<{
  body: Uint8Array | string;
  byteSize: number;
  compressed: boolean;
}> {
  const rawBytes = new TextEncoder().encode(input);
  if (typeof CompressionStream === "undefined") {
    return { body: input, byteSize: rawBytes.byteLength, compressed: false };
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
    return { body: input, byteSize: rawBytes.byteLength, compressed: false };
  }
}

/**
 * Attributes that identify a caller (IP address, full user-agent). They are
 * kept in the hot store for its 14 days, so a misbehaving client can be traced,
 * and never written to the R2 archive.
 */
const IDENTIFYING_ATTRIBUTES = ["client.address", "user_agent.original"];

function archiveAttributes(raw: string): Record<string, unknown> {
  const attributes = parseRawJsonSafe(raw);
  for (const key of IDENTIFYING_ATTRIBUTES) delete attributes[key];
  return attributes;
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

function attrStr(attrs: Record<string, unknown>, ...keys: string[]): string {
  for (const k of keys) {
    const v = attrs[k];
    if (typeof v === "string" && v.trim().length > 0) return v.trim();
    if (typeof v === "number" && Number.isFinite(v)) return String(v);
  }
  return "";
}

function attrNum(
  attrs: Record<string, unknown>,
  ...keys: string[]
): number | null {
  for (const k of keys) {
    const v = attrs[k];
    if (typeof v === "number" && Number.isFinite(v)) return v;
    if (typeof v === "string" && v.trim().length > 0) {
      const n = Number(v);
      if (Number.isFinite(n)) return n;
    }
  }
  return null;
}

function formatBrowserVersion(
  uaBrowser: string,
  browserVersion: string,
): string {
  const b = uaBrowser.trim();
  const v = browserVersion.trim();
  if (b && v) return `${b} ${v}`;
  return b || v;
}

function formatOsDevice(uaOs: string, uaDevice: string): string {
  const os = uaOs.trim();
  const dev = uaDevice.trim();
  if (os && dev) return `${os} / ${dev}`;
  return os || dev;
}

function formatClientSource(attrs: Record<string, unknown>): string | null {
  const src = attrStr(attrs, "client.source");
  if (!src) return null;
  const line = attrNum(attrs, "client.line");
  const col = attrNum(attrs, "client.col");
  if (line !== null && col !== null) {
    return `${src}:${Math.trunc(line)}:${Math.trunc(col)}`;
  }
  if (line !== null) {
    return `${src}:${Math.trunc(line)}`;
  }
  return src;
}

function roundOneDecimal(value: number): number {
  return Math.round(value * 10) / 10;
}

function meanRounded(values: readonly number[]): number {
  if (values.length === 0) return 0;
  let sum = 0;
  for (const v of values) sum += v;
  return roundOneDecimal(sum / values.length);
}

function sortCountMapKeys(counts: Map<string, number>): string[] {
  return [...counts.entries()]
    .toSorted((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([k]) => k);
}

function utcDayString(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function floorHourMs(ms: number): number {
  return Math.floor(ms / 3_600_000) * 3_600_000;
}

const CANONICAL_NODE_BY_ID = new Map(
  CANONICAL_TOPOLOGY_NODES.map((n) => [n.id, n]),
);

function classifyNodeTier(nodeId: string): TelemetryTopologyNode["tier"] {
  const canonical = CANONICAL_NODE_BY_ID.get(nodeId);
  if (canonical) return canonical.tier;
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

const EDGE_COORDS = HOSTS.find((h) => h.name === EDGE_HOST)?.coords ?? [0, 0];

/** The visitor IP the hub logged on a request's root event, if any. */
function clientAddress(raw: string): string | null {
  const ip = parseRawJsonSafe(raw)["client.address"];
  return typeof ip === "string" && ip ? ip : null;
}

const CLIENT_ADDRESS_SQL = sql`json_extract(${telemetryEvents.raw_json}, '$."client.address"')`;

export interface VisitorPlace {
  city: string;
  country: string;
  lat: number;
  lng: number;
  requests: number;
  visitors: number;
  bots: number;
  lastTs: number;
}

function withPlace(ev: TelemetryEventRow, place: Place | null | undefined) {
  if (!place || ev.geo_lat !== null) return ev;
  return {
    ...ev,
    geo_country: ev.geo_country || place.country,
    geo_city: ev.geo_city || place.city,
    geo_colo: ev.geo_colo || EDGE_HOST,
    geo_lat: place.lat,
    geo_lng: place.lng,
  };
}

function rowToPulse(row: TelemetryEventRow): TelemetryGeoPulse | null {
  if (row.geo_lat === null || row.geo_lng === null) return null;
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
    colo: row.geo_colo || EDGE_HOST,
    from: [row.geo_lat, row.geo_lng],
    to: [EDGE_COORDS[0], EDGE_COORDS[1]],
    peerService: row.peer_service,
    durationMs: row.duration_ms,
  };
}

function buildEventWhere(filters: TelemetryQueryFilters): SQL | undefined {
  const clauses: SQL[] = [];

  if (filters.service?.trim()) {
    clauses.push(eq(telemetryEvents.service, filters.service.trim()));
  }
  if (filters.outcome?.trim()) {
    clauses.push(eq(telemetryEvents.outcome, filters.outcome.trim()));
  }
  if (filters.traceId?.trim()) {
    clauses.push(
      eq(telemetryEvents.trace_id, filters.traceId.trim().toLowerCase()),
    );
  }
  if (filters.siteId?.trim()) {
    clauses.push(eq(telemetryEvents.site_id, filters.siteId.trim()));
  }
  if (filters.kind?.trim()) {
    clauses.push(eq(telemetryEvents.event_kind, filters.kind.trim()));
  }
  if (typeof filters.sinceMs === "number" && Number.isFinite(filters.sinceMs)) {
    clauses.push(gte(telemetryEvents.ts, Math.trunc(filters.sinceMs)));
  }
  if (typeof filters.untilMs === "number" && Number.isFinite(filters.untilMs)) {
    clauses.push(lte(telemetryEvents.ts, Math.trunc(filters.untilMs)));
  }
  if (
    typeof filters.minDurationMs === "number" &&
    Number.isFinite(filters.minDurationMs) &&
    filters.minDurationMs > 0
  ) {
    clauses.push(gte(telemetryEvents.duration_ms, filters.minDurationMs));
  }
  if (filters.orb) {
    const { operationPrefix, peerService } = filters.orb;
    const escapedPrefix = operationPrefix
      ? `${operationPrefix.replace(/[\\%_]/g, "\\$&")}%`
      : null;
    const orbCond = escapedPrefix
      ? or(
          sql`${telemetryEvents.operation} LIKE ${escapedPrefix} ESCAPE '\\'`,
          eq(telemetryEvents.peer_service, peerService),
        )
      : eq(telemetryEvents.peer_service, peerService);
    if (orbCond) clauses.push(orbCond);
  }
  const trimmedQ = filters.q?.trim().slice(0, 120);
  if (trimmedQ) {
    const escapedQ = trimmedQ.replace(/[\\%_]/g, "\\$&");
    const pattern = `%${escapedQ}%`;
    const searchCond = or(
      sql`${telemetryEvents.operation} LIKE ${pattern} ESCAPE '\\'`,
      sql`${telemetryEvents.error_message} LIKE ${pattern} ESCAPE '\\'`,
      sql`${telemetryEvents.http_route} LIKE ${pattern} ESCAPE '\\'`,
      sql`${telemetryEvents.actor_did} LIKE ${pattern} ESCAPE '\\'`,
      sql`${telemetryEvents.peer_service} LIKE ${pattern} ESCAPE '\\'`,
      sql`${telemetryEvents.raw_json} LIKE ${pattern} ESCAPE '\\'`,
    );
    if (searchCond) clauses.push(searchCond);
  }
  return clauses.length > 0 ? and(...clauses) : undefined;
}

export function createTelemetryStore<TPrincipal = unknown>(
  runtime: OrbRuntime<
    typeof TelemetryOrb.schema,
    typeof TelemetryOrb.views,
    typeof TelemetryOrb.methods,
    TPrincipal
  >,
  options?: {
    bucket?: ArchiveBucketLike;
    /** Holds the IP geolocation database (see geo.ts). */
    geoBucket?: R2Bucket;
    scheduleAlarm?: (whenMs: number) => Promise<void>;
    getDatabaseSize?: () => number;
    defaultGear?: TelemetryGear;
    onPulses?: (pulses: TelemetryGeoPulse[]) => void;
  },
) {
  const db = runtime.db;
  const issuesStore = createErrorIssuesStore(
    db,
    () => runtime.ensureMigrated(),
    getLastArchivedRowid,
  );
  let inFlightFlush: Promise<TelemetryFlushResult> | null = null;
  const defaultGear: TelemetryGear =
    options?.defaultGear ?? TELEMETRYGEAR_INITIAL_STATE;

  function getMetaInt(key: string, fallback = 0): number {
    const row = db
      .select({ value: telemetryMeta.value })
      .from(telemetryMeta)
      .where(eq(telemetryMeta.key, key))
      .get();
    if (!row?.value) return fallback;
    const n = Number(row.value);
    return Number.isFinite(n) ? n : fallback;
  }

  function getMetaStr(key: string, fallback = ""): string {
    const row = db
      .select({ value: telemetryMeta.value })
      .from(telemetryMeta)
      .where(eq(telemetryMeta.key, key))
      .get();
    return row?.value ?? fallback;
  }

  function setMeta(key: string, value: string | number): void {
    const str = String(value);
    db.insert(telemetryMeta)
      .values({ key, value: str })
      .onConflictDoUpdate({
        target: telemetryMeta.key,
        set: { value: str },
      })
      .run();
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
    const row = db
      .select({
        bytes: sql<number>`COALESCE(SUM(length(${telemetryEvents.raw_json}) + 256), 0)`,
      })
      .from(telemetryEvents)
      .get();
    return row?.bytes ?? 0;
  }

  function ensureSourcePolicy(service: string, now: number): void {
    if (!service || service === "unknown") return;
    db.insert(sourcePolicies)
      .values({
        service,
        gear: defaultGear,
        sample_asset_rate: 0.05,
        slow_ms: 250,
        auto_brake: 1,
        version: 1,
        updated_at: now,
      })
      .onConflictDoNothing()
      .run();
  }

  function latestHostSample(host: string): HostSample | null {
    const row = db
      .select({ json: hostSamples.sample_json })
      .from(hostSamples)
      .where(eq(hostSamples.host, host))
      .orderBy(desc(hostSamples.ts))
      .limit(1)
      .get();
    return row ? (JSON.parse(row.json) as HostSample) : null;
  }

  function edgeDisk(): TelemetryBudgetSnapshot["disk"] {
    const sample = latestHostSample(EDGE_HOST);
    if (!sample) return null;
    if (sample.disk) return { ...sample.disk, at: sample.ts };
    const fallback =
      sample.disks?.find((d) => d.mount === "/") ?? sample.disks?.[0];
    return fallback
      ? { totalB: fallback.totalB, usedB: fallback.usedB, at: sample.ts }
      : null;
  }

  /** Shift gears down when the edge host's disk is nearly full. */
  function applyAutoBrakeIfNeeded(now: number): boolean {
    const disk = edgeDisk();
    if (
      !disk ||
      disk.totalB <= 0 ||
      (disk.usedB / disk.totalB) * 100 < BRAKE_DISK_PCT
    ) {
      return false;
    }
    const rows = db
      .select()
      .from(sourcePolicies)
      .where(eq(sourcePolicies.auto_brake, 1))
      .all() as SourcePolicyRow[];
    let changed = false;
    for (const row of rows) {
      const brakeGear = transitionTelemetryGear(row.gear, "auto_brake");
      if (!brakeGear || brakeGear === row.gear) continue;
      db.update(sourcePolicies)
        .set({
          gear: brakeGear,
          version: row.version + 1,
          updated_at: now,
        })
        .where(eq(sourcePolicies.service, row.service))
        .run();
      changed = true;
    }
    return changed;
  }

  function readPoliciesSync(): SourcePolicyRow[] {
    return db
      .select()
      .from(sourcePolicies)
      .orderBy(asc(sourcePolicies.service))
      .all() as SourcePolicyRow[];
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

    db.insert(analyticsHourly)
      .values({
        bucket_key: bucketKey,
        hour_ts: hourTs,
        site_id: siteId,
        path,
        country,
        referer_host: refererHost,
        browser,
        os,
        device,
        viewport_bucket: viewportBucket,
        views: viewsDelta,
        errors: errorsDelta,
        duration_sum_ms: durationDelta,
        lcp_sum_ms: lcpDelta,
        lcp_count: lcpCount,
        inp_sum_ms: inpDelta,
        inp_count: inpCount,
        cls_sum: clsDelta,
        cls_count: clsCount,
      })
      .onConflictDoUpdate({
        target: analyticsHourly.bucket_key,
        set: {
          views: sql`${analyticsHourly.views} + ${viewsDelta}`,
          errors: sql`${analyticsHourly.errors} + ${errorsDelta}`,
          duration_sum_ms: sql`${analyticsHourly.duration_sum_ms} + ${durationDelta}`,
          lcp_sum_ms: sql`${analyticsHourly.lcp_sum_ms} + ${lcpDelta}`,
          lcp_count: sql`${analyticsHourly.lcp_count} + ${lcpCount}`,
          inp_sum_ms: sql`${analyticsHourly.inp_sum_ms} + ${inpDelta}`,
          inp_count: sql`${analyticsHourly.inp_count} + ${inpCount}`,
          cls_sum: sql`${analyticsHourly.cls_sum} + ${clsDelta}`,
          cls_count: sql`${analyticsHourly.cls_count} + ${clsCount}`,
        },
      })
      .run();

    if (isPageview) {
      const dayUtc = utcDayString(ev.ts);
      let isNewUnique = 0;
      if (ev.visitor_hash) {
        const inserted = db
          .insert(analyticsDailyVisitors)
          .values({
            day_utc: dayUtc,
            site_id: siteId,
            visitor_hash: ev.visitor_hash,
          })
          .onConflictDoNothing()
          .returning({ visitor_hash: analyticsDailyVisitors.visitor_hash })
          .all();
        isNewUnique = inserted.length > 0 ? 1 : 0;
      }
      db.insert(analyticsDailyTotals)
        .values({
          day_utc: dayUtc,
          site_id: siteId,
          views: 1,
          unique_visitors: isNewUnique,
        })
        .onConflictDoUpdate({
          target: [analyticsDailyTotals.day_utc, analyticsDailyTotals.site_id],
          set: {
            views: sql`${analyticsDailyTotals.views} + 1`,
            unique_visitors: sql`${analyticsDailyTotals.unique_visitors} + ${isNewUnique}`,
          },
        })
        .run();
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
      db.delete(telemetryEvents)
        .where(
          and(
            lt(telemetryEvents.ts, cutoffTs),
            lte(rowidCol, lastArchivedRowid),
          ),
        )
        .run();

      if (overSoftCap) {
        const oldest = db
          .select({ seq: rowidCol })
          .from(telemetryEvents)
          .where(lte(rowidCol, lastArchivedRowid))
          .orderBy(asc(rowidCol))
          .limit(5000)
          .all();
        if (oldest.length > 0) {
          const maxSeq = oldest[oldest.length - 1]!.seq;
          db.delete(telemetryEvents).where(lte(rowidCol, maxSeq)).run();
        }
      }
    }

    // An IP identifies a caller, so its lookup goes when its events do.
    db.delete(ipGeo).where(lt(ipGeo.looked_up_at, cutoffTs)).run();

    // Prune raw visitor hashes older than 30 days (daily totals remain forever)
    const visitorCutoffDay = utcDayString(
      now - VISITOR_SET_RETENTION_DAYS * 24 * 60 * 60 * 1000,
    );
    db.delete(analyticsDailyVisitors)
      .where(lt(analyticsDailyVisitors.day_utc, visitorCutoffDay))
      .run();

    setMeta("last_prune_at", now);
  }

  let geoDb: { db: Mmdb | null; openedAt: number } | null = null;

  /** The local IP database, reopened at most every 10 minutes while missing. */
  async function geoDatabase(): Promise<Mmdb | null> {
    const now = Date.now();
    if (geoDb && (geoDb.db || now - geoDb.openedAt < 10 * 60_000)) {
      return geoDb.db;
    }
    const opened = options?.geoBucket
      ? await openGeoDb(options.geoBucket).catch(() => null)
      : null;
    geoDb = { db: opened, openedAt: now };
    return opened;
  }

  /**
   * Places for IPs: cached lookups first, then the database. Misses are cached
   * too; nothing is cached while the database hasn't been downloaded yet.
   */
  async function placesFor(ips: string[]): Promise<Map<string, Place | null>> {
    const out = new Map<string, Place | null>();
    if (ips.length === 0) return out;
    // Durable Object SQLite allows 100 bound variables per statement.
    const cached = [];
    for (let i = 0; i < ips.length; i += 90) {
      cached.push(
        ...db
          .select()
          .from(ipGeo)
          .where(inArray(ipGeo.ip, ips.slice(i, i + 90)))
          .all(),
      );
    }
    for (const row of cached) {
      out.set(
        row.ip,
        row.lat === null || row.lng === null
          ? null
          : {
              country: row.country,
              city: row.city,
              lat: row.lat,
              lng: row.lng,
            },
      );
    }
    const missing = ips.filter((ip) => !out.has(ip));
    const mmdb = missing.length > 0 ? await geoDatabase() : null;
    if (!mmdb) return out;
    const now = Date.now();
    for (const ip of missing) {
      const place = toPlace(await mmdb.lookup(ip).catch(() => null));
      out.set(ip, place);
      db.insert(ipGeo)
        .values({
          ip,
          country: place?.country ?? "",
          city: place?.city ?? "",
          lat: place?.lat ?? null,
          lng: place?.lng ?? null,
          looked_up_at: now,
        })
        .onConflictDoNothing()
        .run();
    }
    return out;
  }

  const geoDbDue = (now: number) =>
    !candidateMonths(now).includes(getMetaStr("geo_db_month")) &&
    now - getMetaInt("geo_db_attempt_at", 0) > 6 * 60 * 60_000;

  /**
   * Hourly upkeep: fetch this month's IP database when it's due, then place
   * events that came in without one (e.g. before the database existed).
   */
  async function maintainGeo(): Promise<{ month: string; placed: number }> {
    await runtime.ensureMigrated();
    const now = Date.now();
    // Flush alarms can come seconds apart while a backlog drains; the
    // backfill scans events, so it runs at most every 10 minutes.
    if (!geoDbDue(now) && now - getMetaInt("geo_upkeep_at", 0) < 10 * 60_000) {
      return { month: getMetaStr("geo_db_month"), placed: 0 };
    }
    setMeta("geo_upkeep_at", now);
    if (options?.geoBucket && geoDbDue(now)) {
      setMeta("geo_db_attempt_at", now);
      const month = await downloadGeoDb(options.geoBucket, now);
      await downloadAsnDb(options.geoBucket, now).catch(() => null);
      if (month) {
        setMeta("geo_db_month", month);
        db.delete(ipGeo).run();
        geoDb = null;
      }
    } else if (
      options?.geoBucket &&
      now - getMetaInt("asn_db_attempt_at", 0) > 6 * 60 * 60_000
    ) {
      const existingAsn = await openAsnDb(options.geoBucket).catch(() => null);
      if (!existingAsn) {
        setMeta("asn_db_attempt_at", now);
        await downloadAsnDb(options.geoBucket, now).catch(() => null);
      }
    }
    const ips = db
      .selectDistinct({ ip: sql<string>`${CLIENT_ADDRESS_SQL}` })
      .from(telemetryEvents)
      .where(
        and(
          isNull(telemetryEvents.geo_lat),
          sql`${CLIENT_ADDRESS_SQL} IS NOT NULL`,
          sql`${CLIENT_ADDRESS_SQL} NOT IN (SELECT ${ipGeo.ip} FROM ${ipGeo})`,
        ),
      )
      .limit(2000)
      .all()
      .map((r) => r.ip);
    await placesFor(ips);
    const unplaced = () =>
      db
        .select({ n: sql<number>`COUNT(*)` })
        .from(telemetryEvents)
        .where(
          and(
            isNull(telemetryEvents.geo_lat),
            sql`${CLIENT_ADDRESS_SQL} IS NOT NULL`,
          ),
        )
        .get()?.n ?? 0;
    const before = unplaced();
    db.run(sql`
      UPDATE ${telemetryEvents} SET
        geo_country = CASE WHEN geo_country = '' THEN g.country ELSE geo_country END,
        geo_city = CASE WHEN geo_city = '' THEN g.city ELSE geo_city END,
        geo_colo = CASE WHEN geo_colo = '' THEN ${EDGE_HOST} ELSE geo_colo END,
        geo_lat = g.lat,
        geo_lng = g.lng
      FROM ${ipGeo} AS g
      WHERE ${telemetryEvents.geo_lat} IS NULL AND g.lat IS NOT NULL
        AND g.ip = ${CLIENT_ADDRESS_SQL}
    `);
    const placed = before - unplaced();
    if (placed > 0) runtime.invalidateViews("recent");
    return { month: getMetaStr("geo_db_month"), placed };
  }

  /** Visitor places over a window, busiest first, for the globe. */
  async function getVisitorPlaces(sinceMs: number): Promise<VisitorPlace[]> {
    await runtime.ensureMigrated();
    const lat = sql<number>`ROUND(${telemetryEvents.geo_lat}, 1)`;
    const lng = sql<number>`ROUND(${telemetryEvents.geo_lng}, 1)`;
    return db
      .select({
        city: sql<string>`MAX(${telemetryEvents.geo_city})`,
        country: sql<string>`MAX(${telemetryEvents.geo_country})`,
        lat,
        lng,
        requests: sql<number>`COUNT(*)`,
        visitors: sql<number>`COUNT(DISTINCT ${CLIENT_ADDRESS_SQL})`,
        bots: sql<number>`SUM(${telemetryEvents.is_bot})`,
        lastTs: sql<number>`MAX(${telemetryEvents.ts})`,
      })
      .from(telemetryEvents)
      .where(
        and(
          gte(telemetryEvents.ts, sinceMs),
          isNotNull(telemetryEvents.geo_lat),
          sql`${CLIENT_ADDRESS_SQL} IS NOT NULL`,
        ),
      )
      .groupBy(lat, lng)
      .orderBy(desc(sql`COUNT(*)`))
      .limit(400)
      .all();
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
    let accepted = 0;
    const seenServices = new Set<string>();
    const pulses: TelemetryGeoPulse[] = [];

    const ips = new Map(
      events.map((ev) => [
        ev.id,
        ev.geo_lat === null ? clientAddress(ev.raw_json) : null,
      ]),
    );
    const places = await placesFor([
      ...new Set([...ips.values()].filter((ip): ip is string => ip !== null)),
    ]);
    if (options?.geoBucket && options.scheduleAlarm && geoDbDue(now)) {
      await options.scheduleAlarm(now + 5_000);
    }

    for (const raw of events) {
      const ip = ips.get(raw.id);
      const ev = ip ? withPlace(raw, places.get(ip)) : raw;
      const inserted = db
        .insert(telemetryEvents)
        .values({
          id: ev.id,
          ts: ev.ts,
          start_ms: ev.start_ms ?? ev.ts,
          received_at: ev.received_at,
          severity: ev.severity,
          service: ev.service,
          environment: ev.environment,
          event_kind: ev.event_kind,
          operation: ev.operation,
          outcome: ev.outcome,
          trace_id: ev.trace_id,
          span_id: ev.span_id,
          parent_span_id: ev.parent_span_id,
          peer_service: ev.peer_service ?? "",
          span_kind: ev.span_kind ?? "server",
          request_id: ev.request_id,
          duration_ms: ev.duration_ms,
          site_id: ev.site_id,
          actor_did: ev.actor_did,
          http_method: ev.http_method,
          http_route: ev.http_route,
          http_status: ev.http_status,
          error_type: ev.error_type,
          error_message: ev.error_message,
          geo_country: ev.geo_country ?? "",
          geo_city: ev.geo_city ?? "",
          geo_colo: ev.geo_colo ?? "",
          geo_lat: ev.geo_lat ?? null,
          geo_lng: ev.geo_lng ?? null,
          referer_host: ev.referer_host ?? "",
          ua_browser: ev.ua_browser ?? "",
          ua_os: ev.ua_os ?? "",
          ua_device: ev.ua_device ?? "",
          is_bot: ev.is_bot ?? 0,
          visitor_hash: ev.visitor_hash ?? "",
          viewport_bucket: ev.viewport_bucket ?? "",
          lcp_ms: ev.lcp_ms ?? null,
          inp_ms: ev.inp_ms ?? null,
          cls: ev.cls ?? null,
          archived: 0,
          raw_json: ev.raw_json,
        })
        .onConflictDoNothing()
        .returning({ id: telemetryEvents.id })
        .all();

      if (inserted.length > 0) {
        accepted += inserted.length;
        if (ev.service) seenServices.add(ev.service);
        rollupAnalyticsEvent(ev);
        if (ev.outcome === "error" || ev.outcome === "degraded") {
          issuesStore.recordErrorEvent(ev, now);
        }
        const pulse = rowToPulse(ev);
        if (pulse) pulses.push(pulse);
      }
    }

    for (const svc of seenServices) {
      ensureSourcePolicy(svc, now);
    }

    const braked = applyAutoBrakeIfNeeded(now);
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
      const unarchivedRow = db
        .select({ count: sql<number>`COUNT(*)` })
        .from(telemetryEvents)
        .where(gt(rowidCol, lastArchived))
        .get();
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
    const whereCond = buildEventWhere(filters);
    const limit = Math.max(1, Math.min(500, Math.trunc(filters.limit ?? 100)));

    const rows = db
      .select({ seq: rowidCol, ...getTableColumns(telemetryEvents) })
      .from(telemetryEvents)
      .where(whereCond)
      .orderBy(
        ...(filters.sort === "slow"
          ? [desc(telemetryEvents.duration_ms), desc(telemetryEvents.ts)]
          : [desc(telemetryEvents.ts), desc(rowidCol)]),
      )
      .limit(limit)
      .all() as TelemetryEventRow[];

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

    const whereCond = buildEventWhere({
      ...filters,
      sinceMs,
      untilMs,
    });
    const bucketExpr = sql<number>`CAST((${telemetryEvents.ts} - ${sinceMs}) / ${step} AS INTEGER)`;
    const rows = db
      .select({
        b: bucketExpr,
        outcome: telemetryEvents.outcome,
        c: sql<number>`COUNT(*)`,
      })
      .from(telemetryEvents)
      .where(whereCond)
      .groupBy(bucketExpr, telemetryEvents.outcome)
      .all();

    for (const r of rows) {
      const idx = Math.max(0, Math.min(count - 1, r.b));
      const bucket = buckets[idx]!;
      const c = r.c;
      if (r.outcome === "error") bucket.error += c;
      else if (r.outcome === "degraded") bucket.degraded += c;
      else bucket.ok += c;
    }
    return buckets;
  }

  async function getBubbleUp(
    filters: TelemetryQueryFilters = {},
  ): Promise<TelemetryBubbleUpDimension[]> {
    await runtime.ensureMigrated();
    const whereCond = buildEventWhere(filters);
    const dims = [
      { field: "http_route", col: telemetryEvents.http_route, label: "Route" },
      { field: "site_id", col: telemetryEvents.site_id, label: "Site" },
      { field: "geo_colo", col: telemetryEvents.geo_colo, label: "Edge" },
      {
        field: "error_type",
        col: telemetryEvents.error_type,
        label: "Error Type",
      },
      {
        field: "peer_service",
        col: telemetryEvents.peer_service,
        label: "Dependency",
      },
      {
        field: "ua_browser",
        col: telemetryEvents.ua_browser,
        label: "Browser",
      },
    ] as const;

    const outliersExpr = sql<number>`COALESCE(SUM(CASE WHEN ${telemetryEvents.outcome} != 'ok' OR ${telemetryEvents.duration_ms} >= 250 THEN 1 ELSE 0 END), 0)`;
    const baselineExpr = sql<number>`COALESCE(SUM(CASE WHEN ${telemetryEvents.outcome} = 'ok' AND (${telemetryEvents.duration_ms} IS NULL OR ${telemetryEvents.duration_ms} < 250) THEN 1 ELSE 0 END), 0)`;

    const totalsRow = db
      .select({
        total: sql<number>`COUNT(*)`,
        outliers: outliersExpr,
      })
      .from(telemetryEvents)
      .where(whereCond)
      .get();

    const total = totalsRow?.total ?? 0;
    const totalOutliers = totalsRow?.outliers ?? 0;
    const totalBaseline = Math.max(1, total - totalOutliers);
    if (totalOutliers === 0) return [];

    const result: TelemetryBubbleUpDimension[] = [];
    for (const dim of dims) {
      const dimWhere = whereCond
        ? and(whereCond, ne(dim.col, ""))
        : ne(dim.col, "");
      const rows = db
        .select({
          val: dim.col,
          outliers: outliersExpr,
          baseline: baselineExpr,
        })
        .from(telemetryEvents)
        .where(dimWhere)
        .groupBy(dim.col)
        .having(sql`${outliersExpr} > 0`)
        .orderBy(desc(outliersExpr))
        .limit(5)
        .all();
      if (rows.length === 0) continue;
      const items = rows
        .map((r) => {
          const outliers = r.outliers;
          const baseline = r.baseline;
          const outlierPct = Math.round((outliers / totalOutliers) * 100);
          const baselinePct = Math.round((baseline / totalBaseline) * 100);
          const lift =
            baselinePct > 0
              ? Math.round((outlierPct / baselinePct) * 10) / 10
              : outlierPct > 0
                ? 9.9
                : 1;
          return {
            value: r.val,
            outlierCount: outliers,
            outlierPct,
            baselinePct,
            lift,
          };
        })
        .toSorted((a, b) => b.lift - a.lift || b.outlierCount - a.outlierCount);
      result.push({ field: dim.field, label: dim.label, items });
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
    let resolvedTraceId = clean;
    let rawSpans = db
      .select({ seq: rowidCol, ...getTableColumns(telemetryEvents) })
      .from(telemetryEvents)
      .where(eq(telemetryEvents.trace_id, resolvedTraceId))
      .orderBy(
        asc(
          sql`CASE WHEN ${telemetryEvents.start_ms} > 0 THEN ${telemetryEvents.start_ms} ELSE ${telemetryEvents.ts} END`,
        ),
        asc(rowidCol),
      )
      .all() as TelemetryEventRow[];

    if (rawSpans.length === 0 && /^[0-9a-f]{8,31}$/.test(clean)) {
      const prefixHit = db
        .select({ traceId: telemetryEvents.trace_id })
        .from(telemetryEvents)
        .where(like(telemetryEvents.trace_id, `${clean}%`))
        .orderBy(desc(telemetryEvents.ts), desc(rowidCol))
        .limit(1)
        .get();
      if (prefixHit?.traceId) {
        resolvedTraceId = prefixHit.traceId;
        rawSpans = db
          .select({ seq: rowidCol, ...getTableColumns(telemetryEvents) })
          .from(telemetryEvents)
          .where(eq(telemetryEvents.trace_id, resolvedTraceId))
          .orderBy(
            asc(
              sql`CASE WHEN ${telemetryEvents.start_ms} > 0 THEN ${telemetryEvents.start_ms} ELSE ${telemetryEvents.ts} END`,
            ),
            asc(rowidCol),
          )
          .all() as TelemetryEventRow[];
      }
    }

    const spans = rawSpans.map((sp) => ({
      ...sp,
      start_ms: sp.start_ms > 0 ? sp.start_ms : sp.ts,
      archived: (sp.seq ?? 0) <= lastArchived ? 1 : 0,
    }));

    if (spans.length === 0) {
      return {
        traceId: resolvedTraceId,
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
      traceId: resolvedTraceId,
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

    const hourlyWhere =
      siteId === "all"
        ? gte(analyticsHourly.hour_ts, sinceHour)
        : and(
            gte(analyticsHourly.hour_ts, sinceHour),
            eq(analyticsHourly.site_id, siteId),
          );
    const dailyWhere =
      siteId === "all"
        ? gte(analyticsDailyTotals.day_utc, sinceDay)
        : and(
            gte(analyticsDailyTotals.day_utc, sinceDay),
            eq(analyticsDailyTotals.site_id, siteId),
          );

    const siteRows = db
      .selectDistinct({ site_id: analyticsHourly.site_id })
      .from(analyticsHourly)
      .where(ne(analyticsHourly.site_id, ""))
      .orderBy(asc(analyticsHourly.site_id))
      .all();

    const totalsRow = db
      .select({
        views: sql<number>`COALESCE(SUM(${analyticsHourly.views}), 0)`,
        errors: sql<number>`COALESCE(SUM(${analyticsHourly.errors}), 0)`,
        dur_sum: sql<number>`COALESCE(SUM(${analyticsHourly.duration_sum_ms}), 0)`,
        lcp_sum: sql<number>`COALESCE(SUM(${analyticsHourly.lcp_sum_ms}), 0)`,
        lcp_count: sql<number>`COALESCE(SUM(${analyticsHourly.lcp_count}), 0)`,
        inp_sum: sql<number>`COALESCE(SUM(${analyticsHourly.inp_sum_ms}), 0)`,
        inp_count: sql<number>`COALESCE(SUM(${analyticsHourly.inp_count}), 0)`,
        cls_sum: sql<number>`COALESCE(SUM(${analyticsHourly.cls_sum}), 0)`,
        cls_count: sql<number>`COALESCE(SUM(${analyticsHourly.cls_count}), 0)`,
      })
      .from(analyticsHourly)
      .where(hourlyWhere)
      .get() ?? {
      views: 0,
      errors: 0,
      dur_sum: 0,
      lcp_sum: 0,
      lcp_count: 0,
      inp_sum: 0,
      inp_count: 0,
      cls_sum: 0,
      cls_count: 0,
    };

    const uniqueRow = db
      .select({
        uniques: sql<number>`COALESCE(SUM(${analyticsDailyTotals.unique_visitors}), 0)`,
      })
      .from(analyticsDailyTotals)
      .where(dailyWhere)
      .get() ?? { uniques: 0 };

    const viewsSumExpr = sql<number>`SUM(${analyticsHourly.views})`;
    const errorsSumExpr = sql<number>`SUM(${analyticsHourly.errors})`;

    // Time series: hourly for 1 day, daily for >1 day
    let series: TelemetryAnalyticsSnapshot["series"];
    if (days <= 1) {
      const hourRows = db
        .select({
          hour_ts: analyticsHourly.hour_ts,
          views: viewsSumExpr,
          errors: errorsSumExpr,
        })
        .from(analyticsHourly)
        .where(hourlyWhere)
        .groupBy(analyticsHourly.hour_ts)
        .orderBy(asc(analyticsHourly.hour_ts))
        .all();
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
      const dailyRows = db
        .select({
          day_utc: analyticsDailyTotals.day_utc,
          views: sql<number>`SUM(${analyticsDailyTotals.views})`,
          uniques: sql<number>`SUM(${analyticsDailyTotals.unique_visitors})`,
        })
        .from(analyticsDailyTotals)
        .where(dailyWhere)
        .groupBy(analyticsDailyTotals.day_utc)
        .orderBy(asc(analyticsDailyTotals.day_utc))
        .all();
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

    const topPagesRaw = db
      .select({
        path: analyticsHourly.path,
        views: viewsSumExpr,
        errors: errorsSumExpr,
        avg_ms: sql<number>`CASE WHEN SUM(${analyticsHourly.views}) > 0 THEN SUM(${analyticsHourly.duration_sum_ms}) / SUM(${analyticsHourly.views}) ELSE 0 END`,
      })
      .from(analyticsHourly)
      .where(and(hourlyWhere, gt(analyticsHourly.views, 0)))
      .groupBy(analyticsHourly.path)
      .orderBy(desc(viewsSumExpr))
      .limit(15)
      .all();

    // Per-page GoatCounter-style sparklines aligned to `series` buckets
    const sparklineByPath = new Map<string, number[]>();
    if (topPagesRaw.length > 0 && series.length > 0) {
      const topPaths = topPagesRaw.map((p) => p.path);
      const bucketIndexByKey = new Map<string, number>();
      if (days <= 1) {
        for (let i = 0; i < series.length; i++) {
          bucketIndexByKey.set(String(series[i]!.ts), i);
        }
      } else {
        for (let i = 0; i < series.length; i++) {
          bucketIndexByKey.set(utcDayString(series[i]!.ts), i);
        }
      }
      for (const path of topPaths) {
        sparklineByPath.set(
          path,
          Array.from({ length: series.length }, () => 0),
        );
      }
      const pageHourRows = db
        .select({
          path: analyticsHourly.path,
          hour_ts: analyticsHourly.hour_ts,
          views: viewsSumExpr,
        })
        .from(analyticsHourly)
        .where(
          and(
            hourlyWhere,
            inArray(analyticsHourly.path, topPaths),
            gt(analyticsHourly.views, 0),
          ),
        )
        .groupBy(analyticsHourly.path, analyticsHourly.hour_ts)
        .all();
      for (const row of pageHourRows) {
        const arr = sparklineByPath.get(row.path);
        if (!arr) continue;
        const key = days <= 1 ? String(row.hour_ts) : utcDayString(row.hour_ts);
        const idx = bucketIndexByKey.get(key);
        if (idx !== undefined) {
          arr[idx] = (arr[idx] ?? 0) + row.views;
        }
      }
    }

    const topPages = topPagesRaw.map((r) => ({
      path: r.path,
      views: r.views,
      errors: r.errors,
      avgMs: Math.round(r.avg_ms * 10) / 10,
      sparkline: sparklineByPath.get(r.path) ?? [],
    }));

    const topReferrers = db
      .select({
        host: analyticsHourly.referer_host,
        views: viewsSumExpr,
      })
      .from(analyticsHourly)
      .where(
        and(
          hourlyWhere,
          ne(analyticsHourly.referer_host, ""),
          gt(analyticsHourly.views, 0),
        ),
      )
      .groupBy(analyticsHourly.referer_host)
      .orderBy(desc(viewsSumExpr))
      .limit(12)
      .all();

    const topCountries = db
      .select({
        country: analyticsHourly.country,
        views: viewsSumExpr,
      })
      .from(analyticsHourly)
      .where(
        and(
          hourlyWhere,
          ne(analyticsHourly.country, ""),
          gt(analyticsHourly.views, 0),
        ),
      )
      .groupBy(analyticsHourly.country)
      .orderBy(desc(viewsSumExpr))
      .limit(12)
      .all();

    const topBrowsers = db
      .select({
        browser: analyticsHourly.browser,
        views: viewsSumExpr,
      })
      .from(analyticsHourly)
      .where(
        and(
          hourlyWhere,
          ne(analyticsHourly.browser, ""),
          gt(analyticsHourly.views, 0),
        ),
      )
      .groupBy(analyticsHourly.browser)
      .orderBy(desc(viewsSumExpr))
      .limit(10)
      .all();

    const topDevices = db
      .select({
        device: analyticsHourly.device,
        views: viewsSumExpr,
      })
      .from(analyticsHourly)
      .where(
        and(
          hourlyWhere,
          ne(analyticsHourly.device, ""),
          gt(analyticsHourly.views, 0),
        ),
      )
      .groupBy(analyticsHourly.device)
      .orderBy(desc(viewsSumExpr))
      .limit(6)
      .all();

    const viewportViewsExpr = sql<number>`SUM(${analyticsHourly.views} + ${analyticsHourly.lcp_count} + ${analyticsHourly.inp_count})`;
    const topViewports = db
      .select({
        bucket: analyticsHourly.viewport_bucket,
        views: viewportViewsExpr,
      })
      .from(analyticsHourly)
      .where(and(hourlyWhere, ne(analyticsHourly.viewport_bucket, "")))
      .groupBy(analyticsHourly.viewport_bucket)
      .orderBy(desc(viewportViewsExpr))
      .limit(6)
      .all();

    // Event-level enrichments: active visitors (5m), bot breakdown, 404s, full referrers, campaigns, entry/exit pages
    const eventsWindowWhere =
      siteId === "all"
        ? gte(telemetryEvents.ts, sinceHour)
        : and(
            gte(telemetryEvents.ts, sinceHour),
            eq(telemetryEvents.site_id, siteId),
          );

    const activeRow = db
      .select({
        active: sql<number>`COUNT(DISTINCT ${telemetryEvents.visitor_hash})`,
      })
      .from(telemetryEvents)
      .where(
        and(
          siteId === "all"
            ? gte(telemetryEvents.ts, now - 5 * 60 * 1000)
            : and(
                gte(telemetryEvents.ts, now - 5 * 60 * 1000),
                eq(telemetryEvents.site_id, siteId),
              ),
          eq(telemetryEvents.is_bot, 0),
          eq(telemetryEvents.event_kind, "pageview"),
          ne(telemetryEvents.visitor_hash, ""),
        ),
      )
      .get() ?? { active: 0 };

    const botCountExpr = sql<number>`COUNT(*)`;
    const topBots = db
      .select({
        name: telemetryEvents.ua_browser,
        category: telemetryEvents.ua_os,
        requests: botCountExpr,
      })
      .from(telemetryEvents)
      .where(and(eventsWindowWhere, eq(telemetryEvents.is_bot, 1)))
      .groupBy(telemetryEvents.ua_browser, telemetryEvents.ua_os)
      .orderBy(desc(botCountExpr))
      .limit(12)
      .all()
      .map((r) => ({
        name: r.name || "Bot",
        category: r.category || "Bot",
        requests: r.requests,
      }));

    const botTotalRow = db
      .select({ cnt: botCountExpr })
      .from(telemetryEvents)
      .where(and(eventsWindowWhere, eq(telemetryEvents.is_bot, 1)))
      .get() ?? { cnt: 0 };

    const human404Expr = sql<number>`SUM(CASE WHEN ${telemetryEvents.is_bot} = 0 THEN 1 ELSE 0 END)`;
    const bot404Expr = sql<number>`SUM(CASE WHEN ${telemetryEvents.is_bot} = 1 THEN 1 ELSE 0 END)`;
    const top404s = db
      .select({
        path: telemetryEvents.http_route,
        human: human404Expr,
        bot: bot404Expr,
      })
      .from(telemetryEvents)
      .where(and(eventsWindowWhere, eq(telemetryEvents.http_status, 404)))
      .groupBy(telemetryEvents.http_route)
      .orderBy(desc(botCountExpr))
      .limit(12)
      .all()
      .map((r) => ({
        path: r.path || "/",
        human: r.human ?? 0,
        bot: r.bot ?? 0,
      }));

    const totals404Row = db
      .select({
        human: sql<number>`COALESCE(SUM(CASE WHEN ${telemetryEvents.is_bot} = 0 THEN 1 ELSE 0 END), 0)`,
        bot: sql<number>`COALESCE(SUM(CASE WHEN ${telemetryEvents.is_bot} = 1 THEN 1 ELSE 0 END), 0)`,
      })
      .from(telemetryEvents)
      .where(and(eventsWindowWhere, eq(telemetryEvents.http_status, 404)))
      .get() ?? { human: 0, bot: 0 };

    const refUrlExpr = sql<string>`json_extract(${telemetryEvents.raw_json}, '$."http.referer_url"')`;
    const topReferrerUrls = db
      .select({
        url: refUrlExpr,
        host: telemetryEvents.referer_host,
        views: botCountExpr,
      })
      .from(telemetryEvents)
      .where(
        and(
          eventsWindowWhere,
          eq(telemetryEvents.is_bot, 0),
          eq(telemetryEvents.event_kind, "pageview"),
          sql`${refUrlExpr} IS NOT NULL AND ${refUrlExpr} != ''`,
        ),
      )
      .groupBy(refUrlExpr, telemetryEvents.referer_host)
      .orderBy(desc(botCountExpr))
      .limit(12)
      .all()
      .map((r) => ({
        url: r.url,
        host: r.host || "",
        views: r.views,
      }));

    const campaignExpr = sql<string>`json_extract(${telemetryEvents.raw_json}, '$."http.campaign"')`;
    const topCampaigns = db
      .select({
        campaign: campaignExpr,
        views: botCountExpr,
      })
      .from(telemetryEvents)
      .where(
        and(
          eventsWindowWhere,
          eq(telemetryEvents.is_bot, 0),
          eq(telemetryEvents.event_kind, "pageview"),
          sql`${campaignExpr} IS NOT NULL AND ${campaignExpr} != ''`,
        ),
      )
      .groupBy(campaignExpr)
      .orderBy(desc(botCountExpr))
      .limit(10)
      .all()
      .map((r) => ({
        campaign: r.campaign,
        views: r.views,
      }));

    // Entry & exit pages per daily visitor_hash (cookie-free)
    const visitorJourneys = db
      .select({
        visitor: telemetryEvents.visitor_hash,
        path: telemetryEvents.http_route,
      })
      .from(telemetryEvents)
      .where(
        and(
          eventsWindowWhere,
          eq(telemetryEvents.is_bot, 0),
          eq(telemetryEvents.event_kind, "pageview"),
          ne(telemetryEvents.visitor_hash, ""),
        ),
      )
      .orderBy(asc(telemetryEvents.ts))
      .limit(10_000)
      .all();

    const firstByVisitor = new Map<string, string>();
    const lastByVisitor = new Map<string, string>();
    for (const row of visitorJourneys) {
      const p = row.path || "/";
      if (!firstByVisitor.has(row.visitor)) {
        firstByVisitor.set(row.visitor, p);
      }
      lastByVisitor.set(row.visitor, p);
    }
    const topEntryPages = tallyVisitorPaths(firstByVisitor);
    const topExitPages = tallyVisitorPaths(lastByVisitor);

    const topCities = db
      .select({
        city: telemetryEvents.geo_city,
        country: telemetryEvents.geo_country,
        views: botCountExpr,
      })
      .from(telemetryEvents)
      .where(
        and(
          eventsWindowWhere,
          eq(telemetryEvents.is_bot, 0),
          eq(telemetryEvents.event_kind, "pageview"),
          ne(telemetryEvents.geo_city, ""),
        ),
      )
      .groupBy(telemetryEvents.geo_city, telemetryEvents.geo_country)
      .orderBy(desc(botCountExpr))
      .limit(12)
      .all()
      .map((r) => ({
        city: r.city,
        country: r.country,
        views: r.views,
      }));

    return {
      siteId,
      days,
      sites: siteRows.map((r) => r.site_id),
      totals: {
        views: totalsRow.views,
        uniqueVisitors: uniqueRow.uniques,
        activeVisitors: activeRow.active,
        botRequests: botTotalRow.cnt,
        human404s: totals404Row.human,
        bot404s: totals404Row.bot,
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
      topReferrerUrls,
      topCampaigns,
      topEntryPages,
      topExitPages,
      topBots,
      top404s,
      topCountries,
      topCities,
      topBrowsers,
      topDevices,
      topViewports,
    };
  }

  async function getClientHealthSummary(
    sinceMs = Date.now() - 14 * 24 * 60 * 60 * 1000,
    siteId = "all",
  ): Promise<TelemetryClientHealthSummary> {
    await runtime.ensureMigrated();
    const normalizedSince = Number.isFinite(sinceMs)
      ? Math.trunc(sinceMs)
      : Date.now() - 14 * 24 * 60 * 60 * 1000;
    const normalizedSite = siteId.trim() || "all";

    const windowWhere = and(
      gte(telemetryEvents.ts, normalizedSince),
      inArray(telemetryEvents.event_kind, ["client_error", "client_perf"]),
    );
    const filteredWhere =
      normalizedSite === "all"
        ? windowWhere
        : and(windowWhere, eq(telemetryEvents.site_id, normalizedSite));

    const siteRows = db
      .selectDistinct({ site_id: telemetryEvents.site_id })
      .from(telemetryEvents)
      .where(and(windowWhere, ne(telemetryEvents.site_id, "")))
      .orderBy(asc(telemetryEvents.site_id))
      .all();

    const rows = db
      .select({
        ts: telemetryEvents.ts,
        event_kind: telemetryEvents.event_kind,
        trace_id: telemetryEvents.trace_id,
        http_route: telemetryEvents.http_route,
        site_id: telemetryEvents.site_id,
        error_type: telemetryEvents.error_type,
        error_message: telemetryEvents.error_message,
        ua_browser: telemetryEvents.ua_browser,
        ua_os: telemetryEvents.ua_os,
        ua_device: telemetryEvents.ua_device,
        raw_json: telemetryEvents.raw_json,
      })
      .from(telemetryEvents)
      .where(filteredWhere)
      .orderBy(desc(telemetryEvents.ts), desc(rowidCol))
      .limit(10_000)
      .all();

    interface ErrorAcc {
      host: string;
      siteId: string;
      errorType: string;
      errorMessage: string;
      httpRoute: string;
      component: string;
      count: number;
      firstSeenMs: number;
      lastSeenMs: number;
      browserCounts: Map<string, number>;
      deviceCounts: Map<string, number>;
      sampleStack: string | null;
      sampleSource: string | null;
      latestTraceId: string | null;
    }

    interface PerfBreakdownAcc {
      gpu: string;
      browser: string;
      device: string;
      samples: number;
      fpsValues: number[];
      frameP95Values: number[];
      slowSessions: number;
    }

    interface PerfAcc {
      component: string;
      engine: string;
      host: string;
      siteId: string;
      samples: number;
      fpsValues: number[];
      frameP95Values: number[];
      jankValues: number[];
      initValues: number[];
      totalSampleS: number;
      slowSessions: number;
      lastSeenMs: number;
      latestTraceId: string | null;
      gpuMap: Map<string, { samples: number; fpsValues: number[] }>;
      browserMap: Map<string, { samples: number; fpsValues: number[] }>;
      breakdownMap: Map<string, PerfBreakdownAcc>;
    }

    const errorMap = new Map<string, ErrorAcc>();
    const perfMap = new Map<string, PerfAcc>();
    let totalErrors = 0;
    let perfSamples = 0;
    let totalSlowSessions = 0;

    for (const row of rows) {
      const attrs = parseRawJsonSafe(row.raw_json);
      const host = attrStr(attrs, "http.host") || row.site_id || "";
      const browserLabel = formatBrowserVersion(
        row.ua_browser,
        attrStr(attrs, "ua.browser_version"),
      );
      const deviceLabel = formatOsDevice(row.ua_os, row.ua_device);

      if (row.event_kind === "client_error") {
        totalErrors += 1;
        const errorType =
          row.error_type || attrStr(attrs, "error.type") || "Error";
        const errorMessage =
          row.error_message ||
          (typeof attrs["error.message"] === "string"
            ? attrs["error.message"]
            : "") ||
          "(no message)";
        const httpRoute = row.http_route || "/";
        const component = attrStr(attrs, "client.component");
        const key = JSON.stringify([
          host,
          errorType,
          errorMessage,
          httpRoute,
          component,
        ]);

        let acc = errorMap.get(key);
        if (!acc) {
          acc = {
            host,
            siteId: row.site_id,
            errorType,
            errorMessage,
            httpRoute,
            component,
            count: 0,
            firstSeenMs: row.ts,
            lastSeenMs: row.ts,
            browserCounts: new Map(),
            deviceCounts: new Map(),
            sampleStack: null,
            sampleSource: null,
            latestTraceId: null,
          };
          errorMap.set(key, acc);
        }

        acc.count += 1;
        if (row.ts < acc.firstSeenMs) acc.firstSeenMs = row.ts;
        if (row.ts > acc.lastSeenMs) acc.lastSeenMs = row.ts;
        if (!acc.siteId && row.site_id) acc.siteId = row.site_id;
        if (browserLabel) {
          acc.browserCounts.set(
            browserLabel,
            (acc.browserCounts.get(browserLabel) ?? 0) + 1,
          );
        }
        if (deviceLabel) {
          acc.deviceCounts.set(
            deviceLabel,
            (acc.deviceCounts.get(deviceLabel) ?? 0) + 1,
          );
        }
        if (acc.latestTraceId === null && row.trace_id) {
          acc.latestTraceId = row.trace_id;
        }
        if (acc.sampleStack === null) {
          const stack = attrStr(attrs, "client.stack");
          if (stack) acc.sampleStack = stack;
        }
        if (acc.sampleSource === null) {
          const src = formatClientSource(attrs);
          if (src) acc.sampleSource = src;
        }
        continue;
      }

      if (row.event_kind === "client_perf") {
        perfSamples += 1;
        const component =
          attrStr(attrs, "perf.component", "client.component") || "unknown";
        const engine = attrStr(attrs, "perf.engine") || "unknown";
        const fpsAvg = attrNum(attrs, "perf.fps_avg");
        const frameP95Ms = attrNum(attrs, "perf.frame_p95_ms");
        const jankPct = attrNum(attrs, "perf.jank_pct");
        const initMs = attrNum(attrs, "perf.init_ms");
        const sampleS = attrNum(attrs, "perf.sample_s");
        const gpu = attrStr(attrs, "perf.gpu");

        const isSlow =
          (fpsAvg !== null && fpsAvg < 30) ||
          (frameP95Ms !== null && frameP95Ms > 50);
        if (isSlow) totalSlowSessions += 1;

        const key = JSON.stringify([component, engine, host]);
        let acc = perfMap.get(key);
        if (!acc) {
          acc = {
            component,
            engine,
            host,
            siteId: row.site_id,
            samples: 0,
            fpsValues: [],
            frameP95Values: [],
            jankValues: [],
            initValues: [],
            totalSampleS: 0,
            slowSessions: 0,
            lastSeenMs: row.ts,
            latestTraceId: null,
            gpuMap: new Map(),
            browserMap: new Map(),
            breakdownMap: new Map(),
          };
          perfMap.set(key, acc);
        }

        acc.samples += 1;
        if (row.ts > acc.lastSeenMs) acc.lastSeenMs = row.ts;
        if (!acc.siteId && row.site_id) acc.siteId = row.site_id;
        if (acc.latestTraceId === null && row.trace_id) {
          acc.latestTraceId = row.trace_id;
        }
        if (fpsAvg !== null) acc.fpsValues.push(fpsAvg);
        if (frameP95Ms !== null) acc.frameP95Values.push(frameP95Ms);
        if (jankPct !== null) acc.jankValues.push(jankPct);
        if (initMs !== null) acc.initValues.push(initMs);
        if (sampleS !== null && sampleS > 0) acc.totalSampleS += sampleS;
        if (isSlow) acc.slowSessions += 1;

        if (gpu) {
          const gEntry = acc.gpuMap.get(gpu) ?? { samples: 0, fpsValues: [] };
          gEntry.samples += 1;
          if (fpsAvg !== null) gEntry.fpsValues.push(fpsAvg);
          acc.gpuMap.set(gpu, gEntry);
        }
        if (browserLabel) {
          const bEntry = acc.browserMap.get(browserLabel) ?? {
            samples: 0,
            fpsValues: [],
          };
          bEntry.samples += 1;
          if (fpsAvg !== null) bEntry.fpsValues.push(fpsAvg);
          acc.browserMap.set(browserLabel, bEntry);
        }

        const bGpu = gpu || "Unknown GPU";
        const bBrowser = browserLabel || "Unknown Browser";
        const bDevice = deviceLabel || "Unknown OS";
        const bKey = JSON.stringify([bGpu, bBrowser, bDevice]);
        let bAcc = acc.breakdownMap.get(bKey);
        if (!bAcc) {
          bAcc = {
            gpu: bGpu,
            browser: bBrowser,
            device: bDevice,
            samples: 0,
            fpsValues: [],
            frameP95Values: [],
            slowSessions: 0,
          };
          acc.breakdownMap.set(bKey, bAcc);
        }
        bAcc.samples += 1;
        if (fpsAvg !== null) bAcc.fpsValues.push(fpsAvg);
        if (frameP95Ms !== null) bAcc.frameP95Values.push(frameP95Ms);
        if (isSlow) bAcc.slowSessions += 1;
      }
    }

    const errors: ClientErrorGroup[] = [...errorMap.values()]
      .map((acc) => ({
        host: acc.host,
        siteId: acc.siteId,
        errorType: acc.errorType,
        errorMessage: acc.errorMessage,
        httpRoute: acc.httpRoute,
        component: acc.component,
        count: acc.count,
        firstSeenMs: acc.firstSeenMs,
        lastSeenMs: acc.lastSeenMs,
        browsers: sortCountMapKeys(acc.browserCounts),
        devices: sortCountMapKeys(acc.deviceCounts),
        sampleStack: acc.sampleStack,
        sampleSource: acc.sampleSource,
        latestTraceId: acc.latestTraceId,
      }))
      .toSorted((a, b) => b.count - a.count || b.lastSeenMs - a.lastSeenMs);

    const perf: ClientPerfGroup[] = [...perfMap.values()]
      .map((acc) => {
        const sortedP95 = acc.frameP95Values.toSorted((a, b) => a - b);
        const topGpus = [...acc.gpuMap.entries()]
          .map(([gpu, g]) => ({
            gpu,
            samples: g.samples,
            avgFps: meanRounded(g.fpsValues),
          }))
          .toSorted((a, b) => b.samples - a.samples || a.avgFps - b.avgFps)
          .slice(0, 6);

        const topBrowsers = [...acc.browserMap.entries()]
          .map(([browser, b]) => ({
            browser,
            samples: b.samples,
            avgFps: meanRounded(b.fpsValues),
          }))
          .toSorted((a, b) => b.samples - a.samples || a.avgFps - b.avgFps)
          .slice(0, 6);

        const breakdown: ClientPerfBreakdownItem[] = [
          ...acc.breakdownMap.values(),
        ]
          .map((b) => ({
            gpu: b.gpu,
            browser: b.browser,
            device: b.device,
            samples: b.samples,
            avgFps: meanRounded(b.fpsValues),
            p95FrameMs: computePercentile(
              b.frameP95Values.toSorted((x, y) => x - y),
              0.95,
            ),
            slowSessions: b.slowSessions,
          }))
          .toSorted(
            (a, b) =>
              b.slowSessions - a.slowSessions ||
              a.avgFps - b.avgFps ||
              b.samples - a.samples,
          );

        const measuredBreakdowns = [...acc.breakdownMap.values()].filter(
          (b) => b.fpsValues.length > 0 || b.frameP95Values.length > 0,
        );
        let slowestProfile: ClientPerfGroup["slowestProfile"] = null;
        if (measuredBreakdowns.length > 0) {
          const candidates = measuredBreakdowns
            .map((b) => ({
              gpu: b.gpu,
              browser: b.browser,
              device: b.device,
              samples: b.samples,
              hasFps: b.fpsValues.length > 0,
              avgFps: meanRounded(b.fpsValues),
              p95FrameMs: computePercentile(
                b.frameP95Values.toSorted((x, y) => x - y),
                0.95,
              ),
            }))
            .toSorted((a, b) => {
              if (a.hasFps && b.hasFps && a.avgFps !== b.avgFps) {
                return a.avgFps - b.avgFps;
              }
              return b.p95FrameMs - a.p95FrameMs;
            });
          const worst = candidates[0]!;
          const label =
            [
              worst.gpu !== "Unknown GPU" ? worst.gpu : "",
              worst.browser !== "Unknown Browser" ? worst.browser : "",
              worst.device !== "Unknown OS" ? worst.device : "",
            ]
              .filter(Boolean)
              .join(", ") || "Unknown";
          slowestProfile = {
            label,
            avgFps: worst.avgFps,
            p95FrameMs: worst.p95FrameMs,
            samples: worst.samples,
          };
        }

        return {
          component: acc.component,
          engine: acc.engine,
          host: acc.host,
          siteId: acc.siteId,
          samples: acc.samples,
          avgFps: meanRounded(acc.fpsValues),
          p95FrameMs: computePercentile(sortedP95, 0.95),
          avgJankPct: meanRounded(acc.jankValues),
          avgInitMs:
            acc.initValues.length > 0 ? meanRounded(acc.initValues) : null,
          totalSampleS: roundOneDecimal(acc.totalSampleS),
          slowSessions: acc.slowSessions,
          lastSeenMs: acc.lastSeenMs,
          latestTraceId: acc.latestTraceId,
          topGpus,
          topBrowsers,
          breakdown,
          slowestProfile,
        };
      })
      .toSorted(
        (a, b) =>
          b.slowSessions - a.slowSessions ||
          b.samples - a.samples ||
          a.avgFps - b.avgFps,
      );

    return {
      sinceMs: normalizedSince,
      siteId: normalizedSite,
      sites: siteRows.map((r) => r.site_id),
      totals: {
        totalErrors,
        uniqueErrorGroups: errors.length,
        perfSamples,
        slowSessions: totalSlowSessions,
      },
      errors,
      perf,
    };
  }

  async function getTopology(params?: {
    sinceMs?: number;
  }): Promise<TelemetryTopologySnapshot> {
    await runtime.ensureMigrated();
    const sinceMs = params?.sinceMs ?? Date.now() - 24 * 60 * 60 * 1000;
    const rows = db
      .select({
        service: telemetryEvents.service,
        peer_service: telemetryEvents.peer_service,
        site_id: telemetryEvents.site_id,
        outcome: telemetryEvents.outcome,
        duration_ms: telemetryEvents.duration_ms,
        event_kind: telemetryEvents.event_kind,
      })
      .from(telemetryEvents)
      .where(gte(telemetryEvents.ts, sinceMs))
      .orderBy(desc(telemetryEvents.ts))
      .limit(5000)
      .all();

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
          label: CANONICAL_TOPOLOGY_NODES.find((n) => n.id === id)?.label ?? id,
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

    return {
      sinceMs,
      nodes,
      edges,
      canonicalNodes: CANONICAL_TOPOLOGY_NODES,
      canonicalEdges: CANONICAL_TOPOLOGY_EDGES,
    };
  }

  async function ingestHostSample(sample: HostSample): Promise<void> {
    await runtime.ensureMigrated();
    db.insert(hostSamples)
      .values({
        host: sample.host,
        ts: sample.ts,
        sample_json: JSON.stringify(sample),
      })
      .onConflictDoNothing()
      .run();
    db.delete(hostSamples)
      .where(lt(hostSamples.ts, Date.now() - HOST_RETENTION_MS))
      .run();
  }

  function hostSamplesSince(
    host: string | null,
    sinceMs: number,
  ): HostSample[] {
    return db
      .select({ json: hostSamples.sample_json })
      .from(hostSamples)
      .where(
        host
          ? and(eq(hostSamples.host, host), gte(hostSamples.ts, sinceMs))
          : gte(hostSamples.ts, sinceMs),
      )
      .orderBy(asc(hostSamples.ts))
      .all()
      .map((r) => JSON.parse(r.json) as HostSample);
  }

  async function getHost(host: string, sinceMs: number): Promise<HostSnapshot> {
    await runtime.ensureMigrated();
    const all = hostSamplesSince(host, sinceMs);
    const step = Math.max(1, Math.ceil(all.length / HOST_SERIES_POINTS));
    return {
      latest: latestHostSample(host),
      series: all.filter((_, i) => i % step === 0 || i === all.length - 1),
    };
  }

  async function getSystem(params?: {
    sinceMs?: number;
  }): Promise<SystemSnapshot> {
    await runtime.ensureMigrated();
    const sinceMs = params?.sinceMs ?? Date.now() - 60 * 60 * 1000;
    const rows = db
      .select({
        service: telemetryEvents.service,
        peer_service: telemetryEvents.peer_service,
        operation: telemetryEvents.operation,
        outcome: telemetryEvents.outcome,
        duration_ms: telemetryEvents.duration_ms,
        ts: telemetryEvents.ts,
      })
      .from(telemetryEvents)
      .where(gte(telemetryEvents.ts, sinceMs))
      .orderBy(desc(telemetryEvents.ts))
      .limit(20000)
      .all();
    return buildSystemSnapshot(rows, sinceMs, hostSamplesSince(null, sinceMs));
  }

  async function getRecentGeoPulses(limit = 60): Promise<TelemetryGeoPulse[]> {
    await runtime.ensureMigrated();
    const clamped = Math.max(1, Math.min(200, Math.trunc(limit)));
    const rows = db
      .select({ seq: rowidCol, ...getTableColumns(telemetryEvents) })
      .from(telemetryEvents)
      .where(
        and(
          isNotNull(telemetryEvents.geo_lat),
          isNotNull(telemetryEvents.geo_lng),
        ),
      )
      .orderBy(desc(telemetryEvents.ts), desc(rowidCol))
      .limit(clamped)
      .all() as TelemetryEventRow[];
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
    const counts = db
      .select({
        total: sql<number>`COUNT(*)`,
        unarchived: sql<number>`COALESCE(SUM(CASE WHEN ${rowidCol} > ${lastArchived} THEN 1 ELSE 0 END), 0)`,
        errors: sql<number>`COALESCE(SUM(CASE WHEN ${telemetryEvents.outcome} = 'error' THEN 1 ELSE 0 END), 0)`,
        degraded: sql<number>`COALESCE(SUM(CASE WHEN ${telemetryEvents.outcome} = 'degraded' THEN 1 ELSE 0 END), 0)`,
      })
      .from(telemetryEvents)
      .get();
    const archiveRow = db
      .select({ count: sql<number>`COUNT(*)` })
      .from(telemetryArchives)
      .get();
    const serviceRows = db
      .selectDistinct({ service: telemetryEvents.service })
      .from(telemetryEvents)
      .where(ne(telemetryEvents.service, ""))
      .orderBy(asc(telemetryEvents.service))
      .all();
    const siteRows = db
      .selectDistinct({ site_id: telemetryEvents.site_id })
      .from(telemetryEvents)
      .where(ne(telemetryEvents.site_id, ""))
      .orderBy(asc(telemetryEvents.site_id))
      .all();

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
    const archiveBytesRow = db
      .select({
        bytes: sql<number>`COALESCE(SUM(${telemetryArchives.byte_size}), 0)`,
      })
      .from(telemetryArchives)
      .get();
    return {
      databaseSizeBytes: estimateDatabaseSizeBytes(),
      softCapStorageBytes: SOFT_CAP_STORAGE_BYTES,
      disk: edgeDisk(),
      brakeDiskPct: BRAKE_DISK_PCT,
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
    return db
      .select({
        key: telemetryArchives.key,
        event_count: telemetryArchives.event_count,
        byte_size: telemetryArchives.byte_size,
        created_at: telemetryArchives.created_at,
      })
      .from(telemetryArchives)
      .orderBy(desc(telemetryArchives.created_at))
      .limit(clamped)
      .all();
  }

  async function runFlush(): Promise<TelemetryFlushResult> {
    await runtime.ensureMigrated();
    if (!options?.bucket) {
      throw new Error("TELEMETRY_BUCKET is not configured");
    }
    const lastArchived = getLastArchivedRowid();
    const rows = db
      .select({ seq: rowidCol, ...getTableColumns(telemetryEvents) })
      .from(telemetryEvents)
      .where(gt(rowidCol, lastArchived))
      .orderBy(asc(rowidCol))
      .limit(FLUSH_BATCH_SIZE)
      .all() as TelemetryEventRow[];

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
        attributes: archiveAttributes(row.raw_json),
      }),
    );
    const rawNdjson = `${lines.join("\n")}\n`;
    const { body, byteSize, compressed } = await maybeGzip(rawNdjson);
    const key = buildArchiveObjectKey(rows[0]!.ts || now, compressed);

    const receipt = await openInfraTelemetryLogsScope(
      options.bucket as unknown as BucketLike,
    ).putExistingKey(key, body, {
      httpMetadata: {
        contentType: "application/x-ndjson; charset=utf-8",
        ...(compressed ? { contentEncoding: "gzip" } : {}),
      },
    });

    const maxRowid = rows[rows.length - 1]!.seq ?? lastArchived;
    setMeta("last_archived_rowid", maxRowid);

    db.insert(telemetryArchives)
      .values({
        key: receipt.dbValue,
        event_count: rows.length,
        byte_size: byteSize,
        created_at: now,
      })
      .onConflictDoUpdate({
        target: telemetryArchives.key,
        set: {
          event_count: rows.length,
          byte_size: byteSize,
          created_at: now,
        },
      })
      .run();

    pruneExpiredHotEvents(true);
    const remRow = db
      .select({ count: sql<number>`COUNT(*)` })
      .from(telemetryEvents)
      .where(gt(rowidCol, maxRowid))
      .get();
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

  async function getAnomalyBands(
    nowMs?: number,
  ): Promise<AnomalyBandsSnapshot> {
    await runtime.ensureMigrated();
    return queryAnomalyBands(db, nowMs);
  }

  return {
    ingestEvents,
    queryEvents,
    getHistogram,
    getBubbleUp,
    getTrace,
    getAnalytics,
    getClientHealthSummary,
    getTopology,
    getSystem,
    getHost,
    ingestHostSample,
    getRecentGeoPulses,
    getVisitorPlaces,
    maintainGeo,
    getStats,
    getBudget,
    listPolicies,
    getPoliciesMap,
    setSourcePolicy,
    listArchives,
    flushToR2,
    listIssues: issuesStore.listIssues,
    getIssue: issuesStore.getIssue,
    triageIssue: issuesStore.triageIssue,
    bulkTriageIssues: issuesStore.bulkTriageIssues,
    addIssueNote: issuesStore.addIssueNote,
    backfillIssues: issuesStore.backfillIssues,
    getAnomalyBands,
  };
}
