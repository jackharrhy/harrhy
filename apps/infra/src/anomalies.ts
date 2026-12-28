import { sql } from "drizzle-orm";
import type { DrizzleSqliteDODatabase } from "drizzle-orm/durable-sqlite";
import { telemetryEvents, type telemetrySchema } from "./schema.gen.ts";

const ANOMALY_WINDOW_DAYS = 14;
const ANOMALY_MIN_HISTORY_DAYS = 3;

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

export type AnomalyMetric = "requests" | "p95_ms" | "error_rate_pct";
export type AnomalyDirection = "high" | "low";

export interface HourlyServiceBucket {
  service: string;
  /** UTC epoch ms floored to the start of the hour. */
  hourMs: number;
  requests: number;
  /** p95 duration_ms in that hour, or null if no duration samples. */
  p95Ms: number | null;
  /** Percentage [0..100] of events with outcome IN ('error', 'degraded'). */
  errorRatePct: number;
}

interface MetricBand {
  current: number;
  p10: number;
  p90: number;
  sampleDays: number;
}

interface FlaggedAnomaly {
  service: string;
  metric: AnomalyMetric;
  direction: AnomalyDirection;
  hourMs: number;
  utcHour: number;
  current: number;
  p10: number;
  p90: number;
  sampleDays: number;
}

interface ServiceAnomalySummary {
  service: string;
  targetHourMs: number;
  utcHour: number;
  sampleDays: number;
  requests: MetricBand | null;
  p95Ms: MetricBand | null;
  errorRatePct: MetricBand | null;
}

export interface AnomalyBandsSnapshot {
  computedAtMs: number;
  windowDays: number;
  minHistoryDays: number;
  monitoredServices: number;
  services: ServiceAnomalySummary[];
  flagged: FlaggedAnomaly[];
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function floorHourMs(ms: number): number {
  return Math.floor(ms / HOUR_MS) * HOUR_MS;
}

function quantile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return round1(sorted[0]!);
  const pos = (sorted.length - 1) * p;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  const weight = pos - lo;
  return round1(sorted[lo]! + (sorted[hi]! - sorted[lo]!) * weight);
}

function computeBand(
  current: number,
  historyValues: readonly number[],
): MetricBand | null {
  if (historyValues.length < ANOMALY_MIN_HISTORY_DAYS) return null;
  const sorted = [...historyValues].toSorted((a, b) => a - b);
  return {
    current: round1(current),
    p10: quantile(sorted, 0.1),
    p90: quantile(sorted, 0.9),
    sampleDays: sorted.length,
  };
}

function historicalSameUtcHour(
  byHour: Map<number, HourlyServiceBucket>,
  targetHourMs: number,
): HourlyServiceBucket[] {
  const targetUtcHour = new Date(targetHourMs).getUTCHours();
  const minMs = targetHourMs - ANOMALY_WINDOW_DAYS * DAY_MS;
  const out: HourlyServiceBucket[] = [];
  for (const [hourMs, bucket] of byHour) {
    if (hourMs >= targetHourMs || hourMs < minMs) continue;
    if (new Date(hourMs).getUTCHours() === targetUtcHour) {
      out.push(bucket);
    }
  }
  return out;
}

function isRequestsHigh(current: number, p90: number): boolean {
  return current > p90 && current > Math.max(p90 * 1.5, p90 + 20);
}

function isRequestsLow(current: number, p10: number): boolean {
  return p10 >= 10 && current < p10 * 0.4;
}

function isP95High(current: number, p90: number): boolean {
  return current > p90 && current > Math.max(p90 * 1.4, p90 + 100);
}

function isErrorRateHigh(current: number, p90: number): boolean {
  return current > p90 && current > Math.max(p90 + 5, 5);
}

const METRIC_ORDER: Record<AnomalyMetric, number> = {
  error_rate_pct: 0,
  p95_ms: 1,
  requests: 2,
};

/**
 * Compute rolling 14-day hour-of-day p10-p90 baseline bands per service and flag
 * meaningful deviations on the latest completed or current hour.
 */
export function computeAnomalyBands(
  hourlyRows: readonly HourlyServiceBucket[],
  nowMs: number = Date.now(),
): AnomalyBandsSnapshot {
  const currentHourMs = floorHourMs(nowMs);
  const prevCompletedHourMs = currentHourMs - HOUR_MS;
  // Allow 14 full days of history prior to prevCompletedHourMs as well
  const minWindowMs = prevCompletedHourMs - ANOMALY_WINDOW_DAYS * DAY_MS;

  const byService = new Map<string, Map<number, HourlyServiceBucket>>();
  for (const row of hourlyRows) {
    const service = row.service.trim();
    if (!service) continue;
    const hourMs = floorHourMs(row.hourMs);
    if (hourMs < minWindowMs || hourMs > currentHourMs) continue;

    let map = byService.get(service);
    if (!map) {
      map = new Map();
      byService.set(service, map);
    }
    map.set(hourMs, {
      service,
      hourMs,
      requests: row.requests,
      p95Ms: row.p95Ms,
      errorRatePct: row.errorRatePct,
    });
  }

  const services: ServiceAnomalySummary[] = [];
  const flagged: FlaggedAnomaly[] = [];

  for (const service of [...byService.keys()].toSorted()) {
    const byHour = byService.get(service)!;
    const currentBucket = byHour.get(currentHourMs);
    const prevBucket = byHour.get(prevCompletedHourMs);
    const currentHist = historicalSameUtcHour(byHour, currentHourMs);
    const prevHist = historicalSameUtcHour(byHour, prevCompletedHourMs);

    const canEvalCurrent =
      Boolean(currentBucket) && currentHist.length >= ANOMALY_MIN_HISTORY_DAYS;
    const canEvalPrev = prevHist.length >= ANOMALY_MIN_HISTORY_DAYS;

    if (!canEvalCurrent && !canEvalPrev) continue;

    // For spikes (high), prefer current hour when it has data + baseline; otherwise latest completed hour.
    const highHourMs = canEvalCurrent ? currentHourMs : prevCompletedHourMs;
    const highHist = canEvalCurrent ? currentHist : prevHist;
    const highBucket = canEvalCurrent ? currentBucket : prevBucket;

    const reqBand = highBucket
      ? computeBand(
          highBucket.requests,
          highHist.map((h) => h.requests),
        )
      : null;

    const p95HistValues = highHist
      .map((h) => h.p95Ms)
      .filter((v): v is number => v !== null && Number.isFinite(v));
    const p95Band =
      highBucket && highBucket.p95Ms !== null
        ? computeBand(highBucket.p95Ms, p95HistValues)
        : null;

    const errBand = highBucket
      ? computeBand(
          highBucket.errorRatePct,
          highHist.map((h) => h.errorRatePct),
        )
      : null;

    const highUtcHour = new Date(highHourMs).getUTCHours();

    let flaggedRequestsHigh = false;
    if (reqBand && isRequestsHigh(reqBand.current, reqBand.p90)) {
      flaggedRequestsHigh = true;
      flagged.push({
        service,
        metric: "requests",
        direction: "high",
        hourMs: highHourMs,
        utcHour: highUtcHour,
        current: reqBand.current,
        p10: reqBand.p10,
        p90: reqBand.p90,
        sampleDays: reqBand.sampleDays,
      });
    }

    if (p95Band && isP95High(p95Band.current, p95Band.p90)) {
      flagged.push({
        service,
        metric: "p95_ms",
        direction: "high",
        hourMs: highHourMs,
        utcHour: highUtcHour,
        current: p95Band.current,
        p10: p95Band.p10,
        p90: p95Band.p90,
        sampleDays: p95Band.sampleDays,
      });
    }

    if (errBand && isErrorRateHigh(errBand.current, errBand.p90)) {
      flagged.push({
        service,
        metric: "error_rate_pct",
        direction: "high",
        hourMs: highHourMs,
        utcHour: highUtcHour,
        current: errBand.current,
        p10: errBand.p10,
        p90: errBand.p90,
        sampleDays: errBand.sampleDays,
      });
    }

    // For silent drops (low requests), prefer the latest completed full hour to avoid
    // partial-hour false positives; fall back to current hour when only that hour has history.
    if (!flaggedRequestsHigh) {
      const lowHourMs = canEvalPrev ? prevCompletedHourMs : currentHourMs;
      const lowHist = canEvalPrev ? prevHist : currentHist;
      const lowRequests = canEvalPrev
        ? (prevBucket?.requests ?? 0)
        : (currentBucket?.requests ?? 0);
      const lowBand = computeBand(
        lowRequests,
        lowHist.map((h) => h.requests),
      );
      if (lowBand && isRequestsLow(lowBand.current, lowBand.p10)) {
        flagged.push({
          service,
          metric: "requests",
          direction: "low",
          hourMs: lowHourMs,
          utcHour: new Date(lowHourMs).getUTCHours(),
          current: lowBand.current,
          p10: lowBand.p10,
          p90: lowBand.p90,
          sampleDays: lowBand.sampleDays,
        });
      }
    }

    services.push({
      service,
      targetHourMs: highHourMs,
      utcHour: highUtcHour,
      sampleDays: highHist.length,
      requests: reqBand,
      p95Ms: p95Band,
      errorRatePct: errBand,
    });
  }

  flagged.sort((a, b) => {
    if (a.direction !== b.direction) return a.direction === "high" ? -1 : 1;
    if (METRIC_ORDER[a.metric] !== METRIC_ORDER[b.metric]) {
      return METRIC_ORDER[a.metric] - METRIC_ORDER[b.metric];
    }
    return a.service.localeCompare(b.service);
  });

  return {
    computedAtMs: nowMs,
    windowDays: ANOMALY_WINDOW_DAYS,
    minHistoryDays: ANOMALY_MIN_HISTORY_DAYS,
    monitoredServices: services.length,
    services,
    flagged,
  };
}

interface RawHourlyRow {
  service: string;
  hour_ms: number;
  requests: number;
  bad_count: number;
  p95_ms: number | null;
}

/**
 * Single lightweight SQL aggregation over the last 14 days of telemetry_events,
 * grouped by (service, hour_bucket), feeding `computeAnomalyBands`.
 */
export function queryAnomalyBands(
  db: DrizzleSqliteDODatabase<typeof telemetrySchema>,
  nowMs: number = Date.now(),
): AnomalyBandsSnapshot {
  const currentHourMs = floorHourMs(nowMs);
  const sinceMs = currentHourMs - (ANOMALY_WINDOW_DAYS + 1) * DAY_MS;
  const untilMs = currentHourMs + HOUR_MS;

  const rows = db.all<RawHourlyRow>(sql`
    WITH base AS (
      SELECT
        ${telemetryEvents.service} AS service,
        CAST(${telemetryEvents.ts} / ${HOUR_MS} AS INTEGER) * ${HOUR_MS} AS hour_ms,
        ${telemetryEvents.outcome} AS outcome,
        ${telemetryEvents.duration_ms} AS duration_ms
      FROM ${telemetryEvents}
      WHERE ${telemetryEvents.ts} >= ${sinceMs}
        AND ${telemetryEvents.ts} < ${untilMs}
        AND ${telemetryEvents.service} != ''
    ),
    agg AS (
      SELECT
        service,
        hour_ms,
        COUNT(*) AS requests,
        SUM(CASE WHEN outcome IN ('error', 'degraded') THEN 1 ELSE 0 END) AS bad_count
      FROM base
      GROUP BY service, hour_ms
    ),
    ranked_dur AS (
      SELECT
        service,
        hour_ms,
        duration_ms,
        ROW_NUMBER() OVER (PARTITION BY service, hour_ms ORDER BY duration_ms) AS rn,
        COUNT(*) OVER (PARTITION BY service, hour_ms) AS cnt
      FROM base
      WHERE duration_ms IS NOT NULL AND duration_ms >= 0
    ),
    p95 AS (
      SELECT
        service,
        hour_ms,
        duration_ms AS p95_ms
      FROM ranked_dur
      WHERE rn = CAST((cnt * 95 + 99) / 100 AS INTEGER)
    )
    SELECT
      agg.service AS service,
      agg.hour_ms AS hour_ms,
      agg.requests AS requests,
      agg.bad_count AS bad_count,
      p95.p95_ms AS p95_ms
    FROM agg
    LEFT JOIN p95 ON p95.service = agg.service AND p95.hour_ms = agg.hour_ms
    ORDER BY agg.service ASC, agg.hour_ms ASC
  `);

  const hourlyBuckets: HourlyServiceBucket[] = rows.map((r) => ({
    service: r.service,
    hourMs: r.hour_ms,
    requests: r.requests,
    p95Ms: r.p95_ms === null || r.p95_ms === undefined ? null : r.p95_ms,
    errorRatePct: r.requests > 0 ? round1((r.bad_count / r.requests) * 100) : 0,
  }));

  return computeAnomalyBands(hourlyBuckets, nowMs);
}
