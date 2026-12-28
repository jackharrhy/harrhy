import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { OrbRuntime } from "@harrhy/orbit";
import {
  computeAnomalyBands,
  type HourlyServiceBucket,
} from "../src/anomalies.ts";
import { parseOtlpLogsPayload } from "../src/otlp.ts";
import { createTelemetryStore, TelemetryOrb } from "../src/store.ts";

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

// 2026-06-15T14:20:00.000Z
const NOW_MS = Date.UTC(2026, 5, 15, 14, 20, 0);
const CURRENT_HOUR_MS = Date.UTC(2026, 5, 15, 14, 0, 0);
const PREV_HOUR_MS = CURRENT_HOUR_MS - HOUR_MS;

function historyBuckets(
  service: string,
  targetHourMs: number,
  days: number,
  overrides: Partial<
    Pick<HourlyServiceBucket, "requests" | "p95Ms" | "errorRatePct">
  > = {},
): HourlyServiceBucket[] {
  const rows: HourlyServiceBucket[] = [];
  for (let d = 1; d <= days; d++) {
    rows.push({
      service,
      hourMs: targetHourMs - d * DAY_MS,
      requests: overrides.requests ?? 100 + (d % 3) * 5,
      p95Ms: overrides.p95Ms ?? 60 + (d % 3) * 5,
      errorRatePct: overrides.errorRatePct ?? 0.5,
    });
  }
  return rows;
}

test("normal in-band hour produces 0 anomalies", () => {
  const rows: HourlyServiceBucket[] = [
    ...historyBuckets("hub", CURRENT_HOUR_MS, 7),
    {
      service: "hub",
      hourMs: CURRENT_HOUR_MS,
      requests: 108,
      p95Ms: 68,
      errorRatePct: 0.8,
    },
  ];

  const snap = computeAnomalyBands(rows, NOW_MS);
  assert.equal(snap.monitoredServices, 1);
  assert.equal(snap.flagged.length, 0);
  assert.equal(snap.services[0]?.service, "hub");
  assert.equal(snap.services[0]?.sampleDays, 7);
});

test("latency spike (p95_ms well above p90) flags high anomaly", () => {
  const rows: HourlyServiceBucket[] = [
    ...historyBuckets("hub", CURRENT_HOUR_MS, 7, { p95Ms: 80 }),
    {
      service: "hub",
      hourMs: CURRENT_HOUR_MS,
      requests: 105,
      p95Ms: 420,
      errorRatePct: 0.5,
    },
  ];

  const snap = computeAnomalyBands(rows, NOW_MS);
  assert.equal(snap.flagged.length, 1);
  assert.equal(snap.flagged[0]?.service, "hub");
  assert.equal(snap.flagged[0]?.metric, "p95_ms");
  assert.equal(snap.flagged[0]?.direction, "high");
  assert.equal(snap.flagged[0]?.current, 420);
  assert.equal(snap.flagged[0]?.p90, 80);
});

test("silent traffic drop below p10 * 0.4 when p10 >= 10 flags low anomaly", () => {
  // Case 1: explicit low-count bucket in the latest completed hour
  const rowsDrop: HourlyServiceBucket[] = [
    ...historyBuckets("cron", PREV_HOUR_MS, 6, { requests: 100 }),
    {
      service: "cron",
      hourMs: PREV_HOUR_MS,
      requests: 12,
      p95Ms: 50,
      errorRatePct: 0,
    },
  ];
  const snapDrop = computeAnomalyBands(rowsDrop, NOW_MS);
  assert.equal(snapDrop.flagged.length, 1);
  assert.equal(snapDrop.flagged[0]?.service, "cron");
  assert.equal(snapDrop.flagged[0]?.metric, "requests");
  assert.equal(snapDrop.flagged[0]?.direction, "low");
  assert.equal(snapDrop.flagged[0]?.current, 12);
  assert.equal(snapDrop.flagged[0]?.p10, 100);

  // Case 2: completely dead worker (0 events in the latest completed hour)
  const rowsDead: HourlyServiceBucket[] = [
    ...historyBuckets("worker", PREV_HOUR_MS, 5, { requests: 50 }),
  ];
  const snapDead = computeAnomalyBands(rowsDead, NOW_MS);
  assert.equal(snapDead.flagged.length, 1);
  assert.equal(snapDead.flagged[0]?.service, "worker");
  assert.equal(snapDead.flagged[0]?.metric, "requests");
  assert.equal(snapDead.flagged[0]?.direction, "low");
  assert.equal(snapDead.flagged[0]?.current, 0);

  // Case 3: low baseline p10 < 10 does NOT fire noisy low alerts
  const rowsQuiet: HourlyServiceBucket[] = [
    ...historyBuckets("tiny", PREV_HOUR_MS, 5, { requests: 5 }),
    {
      service: "tiny",
      hourMs: PREV_HOUR_MS,
      requests: 1,
      p95Ms: 20,
      errorRatePct: 0,
    },
  ];
  const snapQuiet = computeAnomalyBands(rowsQuiet, NOW_MS);
  assert.equal(snapQuiet.flagged.length, 0);
});

test("error-rate surge flags high anomaly", () => {
  const rows: HourlyServiceBucket[] = [
    ...historyBuckets("auth", CURRENT_HOUR_MS, 7, { errorRatePct: 1.0 }),
    {
      service: "auth",
      hourMs: CURRENT_HOUR_MS,
      requests: 100,
      p95Ms: 65,
      errorRatePct: 14.5,
    },
  ];

  const snap = computeAnomalyBands(rows, NOW_MS);
  assert.equal(snap.flagged.length, 1);
  assert.equal(snap.flagged[0]?.service, "auth");
  assert.equal(snap.flagged[0]?.metric, "error_rate_pct");
  assert.equal(snap.flagged[0]?.direction, "high");
  assert.equal(snap.flagged[0]?.current, 14.5);
  assert.equal(snap.flagged[0]?.p90, 1);
});

test("sparse history (< 3 days) produces 0 false positives", () => {
  const rows: HourlyServiceBucket[] = [
    ...historyBuckets("new-svc", CURRENT_HOUR_MS, 2, {
      requests: 100,
      p95Ms: 50,
      errorRatePct: 0,
    }),
    {
      service: "new-svc",
      hourMs: CURRENT_HOUR_MS,
      requests: 5000,
      p95Ms: 3000,
      errorRatePct: 80,
    },
  ];

  const snap = computeAnomalyBands(rows, NOW_MS);
  assert.equal(snap.monitoredServices, 0);
  assert.equal(snap.flagged.length, 0);
});

test("store.getAnomalyBands queries SQLite telemetry_events and detects SQL-aggregated spikes", async () => {
  const runtime = new OrbRuntime(new DatabaseSync(":memory:"), TelemetryOrb, {
    pollIntervalMs: 0,
    authorize: () => true,
  });
  const store = createTelemetryStore(runtime, { defaultGear: "cruise" });

  const events: Array<Record<string, unknown>> = [];
  // 4 historical days at 14:00Z with 10 fast ok events each (~40ms)
  for (let d = 1; d <= 4; d++) {
    const baseTs = CURRENT_HOUR_MS - d * DAY_MS + 60_000;
    for (let i = 0; i < 10; i++) {
      events.push({
        id: `hist-${d}-${i}`,
        ts: baseTs + i * 1_000,
        service: "hub",
        environment: "production",
        "event.kind": "request",
        operation: "hub.page",
        outcome: "ok",
        duration_ms: 35 + i,
      });
    }
  }

  // Current hour (14:00Z) has 10 slow + error events (~650ms, 50% error rate)
  for (let i = 0; i < 10; i++) {
    events.push({
      id: `curr-${i}`,
      ts: CURRENT_HOUR_MS + 60_000 + i * 1_000,
      service: "hub",
      environment: "production",
      "event.kind": "request",
      operation: "hub.page",
      outcome: i < 5 ? "error" : "ok",
      duration_ms: 600 + i * 10,
    });
  }

  await store.ingestEvents(parseOtlpLogsPayload(events));
  const snap = await store.getAnomalyBands(NOW_MS);

  assert.equal(snap.monitoredServices, 1);
  const metrics = snap.flagged.map((f) => `${f.metric}:${f.direction}`);
  assert.ok(
    metrics.includes("p95_ms:high"),
    `expected p95_ms:high in ${metrics.join(", ")}`,
  );
  assert.ok(
    metrics.includes("error_rate_pct:high"),
    `expected error_rate_pct:high in ${metrics.join(", ")}`,
  );
});
