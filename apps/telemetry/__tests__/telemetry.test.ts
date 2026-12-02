import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { createLogger } from "@harrhy/logger";
import { createOtlpShipper, recordToOtlpExport } from "@harrhy/logger/otlp";
import { OrbRuntime } from "@harrhy/orbit";
import {
  buildTelemetryAuthCookie,
  deriveTelemetryCookieValue,
  verifyTelemetryRequest,
} from "../src/auth.ts";
import { createTelemetryStore, TelemetryOrb } from "../src/store.ts";
import { parseOtlpLogsPayload } from "../src/otlp.ts";

test("parseOtlpLogsPayload decodes @harrhy/logger OTLP ExportLogsServiceRequest payloads", () => {
  const payload = recordToOtlpExport(
    {
      kind: "request",
      service: "hub",
      environment: "production",
      operation: "hub.teacms.save",
      outcome: "ok",
      trace_id: "0123456789abcdef0123456789abcdef",
      span_id: "0123456789abcdef",
      parent_span_id: "fedcba9876543210",
      request_id: "req-1",
      duration_ms: 14.5,
      "site.id": "jack",
      "actor.did": "did:plc:jack",
      "http.method": "GET",
      "http.route": "/jack/edit/home",
      "http.status": 200,
    },
    "ok",
  );

  const rows = parseOtlpLogsPayload(payload);
  assert.equal(rows.length, 1);
  const row = rows[0]!;
  assert.equal(row.service, "hub");
  assert.equal(row.environment, "production");
  assert.equal(row.operation, "hub.teacms.save");
  assert.equal(row.outcome, "ok");
  assert.equal(row.trace_id, "0123456789abcdef0123456789abcdef");
  assert.equal(row.span_id, "0123456789abcdef");
  assert.equal(row.parent_span_id, "fedcba9876543210");
  assert.equal(row.duration_ms, 14.5);
  assert.equal(row.site_id, "jack");
  assert.equal(row.actor_did, "did:plc:jack");
  assert.equal(row.http_status, 200);
  assert.equal(row.severity, "INFO");
});

test("TelemetryOrb store ingests OTLP wide events, queries traces, and flushes NDJSON batches to R2", async () => {
  const runtime = new OrbRuntime(new DatabaseSync(":memory:"), TelemetryOrb, {
    pollIntervalMs: 0,
    authorize: () => true,
  });
  const storedObjects = new Map<string, string>();
  let scheduledAt: number | null = null;
  const store = createTelemetryStore(runtime, {
    bucket: {
      async put(key, value) {
        const text =
          typeof value === "string"
            ? value
            : new TextDecoder().decode(value as ArrayBufferView);
        storedObjects.set(key, text);
      },
    },
    scheduleAlarm: async (whenMs) => {
      scheduledAt = whenMs;
    },
  });

  const shipper = createOtlpShipper({
    url: "https://telemetry.harrhy.xyz/v1/logs",
    alsoWriteJson: false,
    fetchImpl: async (_url, init) => {
      const parsed = JSON.parse(String(init?.body ?? "{}")) as unknown;
      await store.ingestEvents(parseOtlpLogsPayload(parsed));
      return Response.json({ ok: true });
    },
  });

  const logger = createLogger({ service: "hub", sink: shipper.sink });
  const traceId = "abcdef0123456789abcdef0123456789";

  await logger
    .open("request", {
      trace_id: traceId,
      span_id: "1111111111111111",
      operation: "hub.cms.ws",
      "site.id": "andrew",
    })
    .run(async (reqLog) => {
      await reqLog
        .child("job", {
          trace_id: traceId,
          span_id: "2222222222222222",
          parent_span_id: "1111111111111111",
          operation: "orb.site.savePage",
          "site.id": "andrew",
        })
        .run(async (jobLog) => {
          jobLog.warn("atproto.sync_save_failed", {
            "error.message": "PDS offline",
          });
        });
    });

  await shipper.close();
  assert.ok(scheduledAt !== null);

  const statsBefore = await store.getStats();
  assert.equal(statsBefore.totalBuffered, 2);
  assert.equal(statsBefore.unarchivedCount, 2);
  assert.equal(statsBefore.degradedCount, 2);

  const traceSpans = await store.getTrace(traceId);
  assert.equal(traceSpans.length, 2);
  assert.ok(traceSpans.some((s) => s.operation === "orb.site.savePage"));

  const degraded = await store.queryEvents({
    outcome: "degraded",
    siteId: "andrew",
  });
  assert.equal(degraded.length, 2);
  assert.ok(degraded.some((d) => d.operation === "orb.site.savePage"));
  assert.ok(degraded.some((d) => d.operation === "hub.cms.ws"));

  const flushed = await store.flushToR2();
  assert.equal(flushed.flushed, 2);
  assert.ok(flushed.key?.startsWith("logs/"));
  assert.equal(flushed.remainingUnarchived, 0);

  const ndjson = storedObjects.get(flushed.key!);
  assert.ok(ndjson);
  const lines = ndjson.trim().split("\n");
  assert.equal(lines.length, 2);

  const statsAfter = await store.getStats();
  assert.equal(statsAfter.unarchivedCount, 0);
  assert.equal(statsAfter.archiveCount, 1);
  const archives = await store.listArchives();
  assert.equal(archives[0]?.event_count, 2);
});

test("verifyTelemetryRequest fails closed when TELEMETRY_TOKEN is missing unless dev override is enabled", async () => {
  const noConfig = await verifyTelemetryRequest(
    new Request("https://telemetry.harrhy.xyz/v1/logs", { method: "POST" }),
    {},
  );
  assert.equal(noConfig.ok, false);
  if (!noConfig.ok) assert.equal(noConfig.status, 503);

  const badBearer = await verifyTelemetryRequest(
    new Request("https://telemetry.harrhy.xyz/v1/logs", {
      method: "POST",
      headers: { Authorization: "Bearer wrong" },
    }),
    { TELEMETRY_TOKEN: "top-secret" },
  );
  assert.equal(badBearer.ok, false);
  if (!badBearer.ok) assert.equal(badBearer.status, 401);

  const goodBearer = await verifyTelemetryRequest(
    new Request("https://telemetry.harrhy.xyz/v1/logs", {
      method: "POST",
      headers: { Authorization: "Bearer top-secret" },
    }),
    { TELEMETRY_TOKEN: "top-secret" },
  );
  assert.deepEqual(goodBearer, { ok: true, mode: "bearer" });

  const cookieVal = await deriveTelemetryCookieValue("top-secret");
  const cookieHeader = buildTelemetryAuthCookie(
    cookieVal,
    "https://telemetry.harrhy.xyz",
  ).split(";")[0]!;
  const goodCookie = await verifyTelemetryRequest(
    new Request("https://telemetry.harrhy.xyz/", {
      headers: { Cookie: cookieHeader },
    }),
    { TELEMETRY_TOKEN: "top-secret" },
    { allowCookie: true },
  );
  assert.deepEqual(goodCookie, { ok: true, mode: "cookie" });
});
