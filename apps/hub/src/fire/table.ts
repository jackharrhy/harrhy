import type { DurableSqlStorage } from "@harrhy/orbit";
import { parseCidr, parseIp, type ParsedIp } from "./ip.ts";
import type { FireBanInput } from "./snapshot.ts";

/**
 * Sorted, non-overlapping ranges in typed arrays, searched by bisection. With
 * ~10k ranges a lookup is ~14 comparisons and allocates nothing for IPv4.
 */
export interface RangeTable {
  readonly v4Start: Uint32Array;
  readonly v4End: Uint32Array;
  readonly v4Rule: Uint16Array;
  readonly v6Start: BigUint64Array;
  readonly v6End: BigUint64Array;
  readonly v6Rule: Uint16Array;
}

export interface RuleEntry {
  readonly cidr: string;
  /** Index into the snapshot's rule names; earlier rules win overlaps. */
  readonly rule: number;
}

interface Span<T> {
  start: T;
  end: T;
  rule: number;
}

function merge<T extends number | bigint>(
  spans: Span<T>[],
  next: (x: T) => T,
): Span<T>[] {
  spans.sort((a, b) =>
    a.start < b.start ? -1 : a.start > b.start ? 1 : a.rule - b.rule,
  );
  const out: Span<T>[] = [];
  for (const s of spans) {
    const last = out[out.length - 1];
    if (!last || s.start > last.end) {
      out.push({ ...s });
    } else if (s.end > last.end) {
      // Overlap: the earlier span keeps its rule; any tail past it is its own span.
      if (s.rule === last.rule) last.end = s.end;
      else out.push({ start: next(last.end), end: s.end, rule: s.rule });
    }
  }
  return out;
}

/** Compiles CIDRs into a table; unparseable entries are skipped. */
export function compileTable(entries: readonly RuleEntry[]): RangeTable {
  const v4: Span<number>[] = [];
  const v6: Span<bigint>[] = [];
  for (const e of entries) {
    const r = parseCidr(e.cidr);
    if (!r) continue;
    if (r.v === 4) {
      v4.push({ start: r.start as number, end: r.end as number, rule: e.rule });
    } else {
      v6.push({ start: r.start as bigint, end: r.end as bigint, rule: e.rule });
    }
  }
  const m4 = merge(v4, (x) => x + 1);
  const m6 = merge(v6, (x) => x + 1n);
  return {
    v4Start: Uint32Array.from(m4, (s) => s.start),
    v4End: Uint32Array.from(m4, (s) => s.end),
    v4Rule: Uint16Array.from(m4, (s) => s.rule),
    v6Start: BigUint64Array.from(m6, (s) => s.start),
    v6End: BigUint64Array.from(m6, (s) => s.end),
    v6Rule: Uint16Array.from(m6, (s) => s.rule),
  };
}

/** Rule index covering `ip`, or -1. */
export function lookup(table: RangeTable, ip: ParsedIp): number {
  if (ip.v === 4) {
    const starts = table.v4Start;
    let lo = 0;
    let hi = starts.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      if (starts[mid]! <= ip.n) lo = mid + 1;
      else hi = mid - 1;
    }
    return hi >= 0 && ip.n <= table.v4End[hi]! ? table.v4Rule[hi]! : -1;
  }
  const starts = table.v6Start;
  let lo = 0;
  let hi = starts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (starts[mid]! <= ip.hi) lo = mid + 1;
    else hi = mid - 1;
  }
  return hi >= 0 && ip.hi <= table.v6End[hi]! ? table.v6Rule[hi]! : -1;
}

const TRIP_WINDOW_MS = 15 * 60_000;
const DEFAULT_ESCALATE_AFTER_TRIPS = 5;
const DEFAULT_BAN_DURATION_MS = 60 * 60_000;
const DEFAULT_STALE_BUCKET_MS = 60 * 60_000;
const DEFAULT_PRUNE_INTERVAL_MS = 10 * 60_000;

export interface ConsumeRateLimitOptions {
  /** Number of 429 trips within 15 minutes before auto-banning the IP. Set to 0 to disable. Default: 5. */
  readonly escalateAfterTrips?: number;
  /** Duration of the auto-ban in milliseconds. Default: 1 hour (3_600_000). */
  readonly banDurationMs?: number;
  /** Override current timestamp (ms) for deterministic tests. */
  readonly now?: number;
}

interface ConsumeRateLimitCallOptions extends ConsumeRateLimitOptions {
  readonly onEscalateBan?: (input: FireBanInput) => void;
}

export interface DurableRateLimitResult {
  readonly allowed: boolean;
  readonly remaining: number;
  readonly resetAt: number;
  readonly limit: number;
  readonly escalated: boolean;
}

export interface FireRateLimitStoreOptions {
  readonly now?: () => number;
  readonly onEscalateBan?: (input: FireBanInput) => void;
  readonly pruneIntervalMs?: number;
  readonly staleBucketMs?: number;
}

export interface FireRateLimitStore {
  consume(
    key: string,
    ip: string,
    limit: number,
    windowMs: number,
    options?: ConsumeRateLimitCallOptions,
  ): DurableRateLimitResult;
  prune(now?: number): number;
  bucketCount(): number;
}

/** True when `ipText` parses as a valid, non-loopback IPv4/IPv6 address. */
export function isBannableRateLimitIp(ipText: string): boolean {
  const trimmed = ipText.trim();
  const parsed = parseIp(trimmed);
  if (!parsed) return false;
  if (parsed.v === 4) {
    return parsed.n >>> 24 !== 127;
  }
  // IPv6 ::1 and :: share the 0::/64 prefix (bans operate at /64).
  return parsed.hi !== 0n;
}

/**
 * SQLite-backed token-bucket rate limiter living inside FireOrb's DO SQLite.
 * Refills tokens continuously at `limit / windowMs` and auto-escalates repeated
 * 429 trips into temporary FireOrb IP bans.
 */
export function createFireRateLimitStore(
  sql: DurableSqlStorage,
  storeOptions: FireRateLimitStoreOptions = {},
): FireRateLimitStore {
  const clock = storeOptions.now ?? Date.now;
  const pruneIntervalMs =
    storeOptions.pruneIntervalMs ?? DEFAULT_PRUNE_INTERVAL_MS;
  const staleBucketMs = storeOptions.staleBucketMs ?? DEFAULT_STALE_BUCKET_MS;
  let initialized = false;
  let lastPruneAt = 0;

  function ensureTable(): void {
    if (initialized) return;
    sql.exec(
      `CREATE TABLE IF NOT EXISTS fire_rate_buckets (
        bucket_key TEXT PRIMARY KEY,
        tokens REAL NOT NULL,
        updated_at INTEGER NOT NULL,
        trips INTEGER NOT NULL DEFAULT 0,
        last_trip_at INTEGER NOT NULL DEFAULT 0
      )`,
    );
    sql.exec(
      `CREATE INDEX IF NOT EXISTS idx_fire_rate_buckets_updated_at
        ON fire_rate_buckets (updated_at)`,
    );
    initialized = true;
  }

  function prune(now = clock()): number {
    ensureTable();
    const cutoff = now - staleBucketMs;
    const cursor = sql.exec(
      "DELETE FROM fire_rate_buckets WHERE updated_at < ?",
      cutoff,
    );
    return cursor.rowsWritten;
  }

  function bucketCount(): number {
    ensureTable();
    const row = sql
      .exec("SELECT COUNT(*) AS n FROM fire_rate_buckets")
      .toArray()[0];
    return Number(row?.n ?? 0);
  }

  function consume(
    key: string,
    ip: string,
    limit: number,
    windowMs: number,
    options?: ConsumeRateLimitCallOptions,
  ): DurableRateLimitResult {
    ensureTable();
    const now = options?.now ?? clock();

    if (lastPruneAt === 0) {
      lastPruneAt = now;
    } else if (now - lastPruneAt >= pruneIntervalMs) {
      prune(now);
      lastPruneAt = now;
    }

    if (
      !Number.isFinite(limit) ||
      limit <= 0 ||
      !Number.isFinite(windowMs) ||
      windowMs <= 0
    ) {
      const safeWindow =
        Number.isFinite(windowMs) && windowMs > 0 ? windowMs : 60_000;
      return {
        allowed: false,
        remaining: 0,
        resetAt: now + Math.max(1000, Math.ceil(safeWindow)),
        limit: Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 0,
        escalated: false,
      };
    }

    const refillPerMs = limit / windowMs;
    const rows = sql
      .exec(
        "SELECT tokens, updated_at, trips, last_trip_at FROM fire_rate_buckets WHERE bucket_key = ?",
        key,
      )
      .toArray();
    const existing = rows[0];

    let tokens = limit;
    let trips = 0;
    let lastTripAt = 0;
    if (existing) {
      const elapsed = Math.max(0, now - Number(existing.updated_at));
      tokens = Math.min(limit, Number(existing.tokens) + elapsed * refillPerMs);
      trips = Number(existing.trips);
      lastTripAt = Number(existing.last_trip_at);
    }

    if (tokens >= 1) {
      const nextTokens = tokens - 1;
      sql.exec(
        `INSERT INTO fire_rate_buckets (bucket_key, tokens, updated_at, trips, last_trip_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(bucket_key) DO UPDATE SET
           tokens = excluded.tokens,
           updated_at = excluded.updated_at,
           trips = excluded.trips,
           last_trip_at = excluded.last_trip_at`,
        key,
        nextTokens,
        now,
        trips,
        lastTripAt,
      );
      const msToFull = Math.ceil((limit - nextTokens) / refillPerMs);
      return {
        allowed: true,
        remaining: Math.floor(nextTokens),
        resetAt: now + Math.max(1, msToFull),
        limit,
        escalated: false,
      };
    }

    const nextTrips =
      lastTripAt > 0 && now - lastTripAt > TRIP_WINDOW_MS ? 1 : trips + 1;
    const nextLastTripAt = now;
    sql.exec(
      `INSERT INTO fire_rate_buckets (bucket_key, tokens, updated_at, trips, last_trip_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(bucket_key) DO UPDATE SET
         tokens = excluded.tokens,
         updated_at = excluded.updated_at,
         trips = excluded.trips,
         last_trip_at = excluded.last_trip_at`,
      key,
      tokens,
      now,
      nextTrips,
      nextLastTripAt,
    );

    const threshold =
      options?.escalateAfterTrips ?? DEFAULT_ESCALATE_AFTER_TRIPS;
    const banDurationMs = options?.banDurationMs ?? DEFAULT_BAN_DURATION_MS;
    const escalateBan = options?.onEscalateBan ?? storeOptions.onEscalateBan;
    let escalated = false;
    if (
      threshold > 0 &&
      nextTrips >= threshold &&
      isBannableRateLimitIp(ip) &&
      escalateBan
    ) {
      const colon = key.indexOf(":");
      const bucketLabel = colon > 0 ? key.slice(0, colon) : key;
      escalateBan({
        ip: ip.trim(),
        reason: `Auto-ban: repeated 429 rate-limit trips on ${bucketLabel}`,
        ttlMs: banDurationMs,
      });
      escalated = true;
    }

    const msUntilNextToken = Math.ceil((1 - tokens) / refillPerMs);
    return {
      allowed: false,
      remaining: 0,
      resetAt: now + Math.max(1, msUntilNextToken),
      limit,
      escalated,
    };
  }

  return { consume, prune, bucketCount };
}
