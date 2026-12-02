import assert from "node:assert/strict";
import { test } from "node:test";
import { createLogger } from "../src/index.ts";
import {
  createOtlpShipper,
  createOtlpSink,
  createTraceContext,
  formatTraceparent,
  parseTraceparent,
  recordToOtlpExport,
  type OtlpExportLogsRequest,
} from "../src/otlp.ts";

test("parseTraceparent and createTraceContext propagate traceparent headers", () => {
  const traceId = "4bf92f3577b34da6a3ce929d0e0e4736";
  const parentSpan = "00f067aa0ba902b7";
  const parsed = parseTraceparent(`00-${traceId}-${parentSpan}-01`);
  assert.deepEqual(parsed, {
    traceId,
    parentSpanId: parentSpan,
    traceFlags: "01",
  });

  assert.equal(
    parseTraceparent("00-00000000000000000000000000000000-00f067aa0ba902b7-01"),
    null,
  );
  assert.equal(
    parseTraceparent("ff-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01"),
    null,
  );

  const req = new Request("https://hub.harrhy.xyz/", {
    headers: { traceparent: `00-${traceId}-${parentSpan}-01` },
  });
  const ctx = createTraceContext(req);
  assert.equal(ctx.traceId, traceId);
  assert.equal(ctx.parentSpanId, parentSpan);
  assert.notEqual(ctx.spanId, parentSpan);
  assert.match(
    formatTraceparent(ctx),
    new RegExp(`^00-${traceId}-[0-9a-f]{16}-01$`),
  );
});

test("recordToOtlpExport produces valid OTLP HTTP/JSON ExportLogsServiceRequest", () => {
  const exported = recordToOtlpExport(
    {
      timestamp: "2026-12-02T00:00:00.000Z",
      service: "hub",
      environment: "production",
      version: "abc123",
      kind: "request",
      operation: "hub.teacms.save",
      outcome: "degraded",
      duration_ms: 42.5,
      trace_id: "4bf92f3577b34da6a3ce929d0e0e4736",
      span_id: "00f067aa0ba902b7",
      "site.id": "andrew",
      "http.status": 200,
      ok: true,
    },
    "degraded",
  );
  assert.equal(exported.resourceLogs.length, 1);
  const rl = exported.resourceLogs[0]!;
  assert.deepEqual(rl.resource.attributes, [
    { key: "service.name", value: { stringValue: "hub" } },
    { key: "deployment.environment", value: { stringValue: "production" } },
    { key: "service.version", value: { stringValue: "abc123" } },
  ]);
  const lr = rl.scopeLogs[0]!.logRecords[0]!;
  assert.equal(lr.severityNumber, 13);
  assert.equal(lr.severityText, "WARN");
  assert.equal(lr.traceId, "4bf92f3577b34da6a3ce929d0e0e4736");
  assert.equal(lr.spanId, "00f067aa0ba902b7");
  assert.equal(lr.body.stringValue, "hub.teacms.save (degraded)");
  assert.ok(
    lr.attributes.some(
      (a) =>
        a.key === "http.status" &&
        "intValue" in a.value &&
        a.value.intValue === "200",
    ),
  );
  assert.ok(
    lr.attributes.some(
      (a) =>
        a.key === "duration_ms" &&
        "doubleValue" in a.value &&
        a.value.doubleValue === 42.5,
    ),
  );
});

test("createOtlpSink ships events non-blockingly via waitUntil and never breaks app on failure", async () => {
  const deliveries: Array<{
    url: string;
    auth: string | null;
    body: OtlpExportLogsRequest;
  }> = [];
  const pending: Promise<unknown>[] = [];

  const sink = createOtlpSink({
    url: "https://telemetry.harrhy.xyz/v1/logs",
    token: "secret-ingest-tok",
    alsoWriteJson: false,
    waitUntil: (p) => pending.push(p),
    fetchImpl: async (input, init) => {
      const headers = new Headers(init?.headers);
      deliveries.push({
        url: String(input),
        auth: headers.get("Authorization"),
        body: JSON.parse(String(init?.body)) as OtlpExportLogsRequest,
      });
      return new Response(JSON.stringify({ partialSuccess: {} }), {
        status: 200,
      });
    },
  });

  const logger = createLogger({ service: "hub", sink });
  const res = await logger.request(
    new Request("https://hub.harrhy.xyz/"),
    (log) => {
      log.set({
        operation: "hub.healthz",
        trace_id: "4bf92f3577b34da6a3ce929d0e0e4736",
        span_id: "00f067aa0ba902b7",
      });
      return new Response("ok", { status: 200 });
    },
  );
  assert.equal(res.status, 200);
  await Promise.all(pending);
  assert.equal(deliveries.length, 1);
  assert.equal(deliveries[0]!.url, "https://telemetry.harrhy.xyz/v1/logs");
  assert.equal(deliveries[0]!.auth, "Bearer secret-ingest-tok");
  assert.equal(
    deliveries[0]!.body.resourceLogs[0]!.scopeLogs[0]!.logRecords[0]!.body
      .stringValue,
    "hub.healthz (ok)",
  );

  // Batching + failing fetch never affects application result
  const shipper = createOtlpShipper({
    url: "https://telemetry.harrhy.xyz/v1/logs",
    alsoWriteJson: false,
    maxBatchSize: 2,
    fetchImpl: async () => {
      throw new Error("collector offline");
    },
  });
  const failingLogger = createLogger({ service: "hub", sink: shipper.sink });
  const res2 = await failingLogger.request(
    new Request("https://hub.harrhy.xyz/"),
    () => new Response("ok"),
  );
  assert.equal(res2.status, 200);
  await shipper.close();
});

test("log.span emits nested child spans in the same OTLP batch and shipper applies Gear Shift policy feedback", async () => {
  const deliveries: OtlpExportLogsRequest[] = [];
  const pending: Promise<unknown>[] = [];
  const url = "https://telemetry.harrhy.xyz/v1/logs?test=gear-feedback";

  const sink = createOtlpSink({
    url,
    service: "hub",
    alsoWriteJson: false,
    waitUntil: (p) => pending.push(p),
    fetchImpl: async (_input, init) => {
      deliveries.push(JSON.parse(String(init?.body)) as OtlpExportLogsRequest);
      return new Response(
        JSON.stringify({
          ok: true,
          accepted: 1,
          policies: {
            hub: { version: 2, gear: "eco", sampleAssetRate: 0, slowMs: 250 },
          },
        }),
        { status: 200 },
      );
    },
  });

  const logger = createLogger({ service: "hub", sink });
  await logger.request(
    new Request("https://hub.harrhy.xyz/andrew"),
    async (log) => {
      log.set({
        operation: "hub.site.view",
        trace_id: "4bf92f3577b34da6a3ce929d0e0e4736",
        span_id: "00f067aa0ba902b7",
        "site.id": "andrew",
        "event.kind": "pageview",
      });
      await log.span(
        "do.site.getViews",
        { peer: { service: "do:SiteOrbObject" }, span: { kind: "client" } },
        async () => {
          await log.span(
            "r2.get",
            { peer: { service: "r2:harrhy-media-andrew" } },
            () => "blob",
          );
        },
      );
      return new Response("ok", { status: 200 });
    },
  );
  await Promise.all(pending);

  assert.equal(deliveries.length, 1);
  const recs = deliveries[0]!.resourceLogs[0]!.scopeLogs[0]!.logRecords;
  assert.equal(recs.length, 3); // root + do.site.getViews + nested r2.get
  assert.equal(recs[0]!.traceId, "4bf92f3577b34da6a3ce929d0e0e4736");
  assert.equal(recs[1]!.traceId, "4bf92f3577b34da6a3ce929d0e0e4736");
  assert.equal(recs[2]!.traceId, "4bf92f3577b34da6a3ce929d0e0e4736");
  const r2Parent = recs[1]!.attributes.find((a) => a.key === "parent_span_id");
  const doSpanId = recs[2]!.spanId;
  assert.ok(r2Parent && "stringValue" in r2Parent.value);
  assert.equal(r2Parent.value.stringValue, doSpanId);

  // Now that collector shifted hub to "eco", a routine 200 OK non-pageview is skipped,
  // while errors and pageviews still ship!
  pending.length = 0;
  await logger.request(new Request("https://hub.harrhy.xyz/healthz"), (log) => {
    log.set({ operation: "hub.healthz", "http.route": "/healthz" });
    return new Response("ok", { status: 200 });
  });
  await Promise.all(pending);
  assert.equal(deliveries.length, 1); // skipped under "eco"!

  await logger.request(new Request("https://hub.harrhy.xyz/boom"), (log) => {
    log.set({ operation: "hub.boom" });
    log.fail(new Error("boom"));
    return new Response("err", { status: 500 });
  });
  await Promise.all(pending);
  assert.equal(deliveries.length, 2); // errors ALWAYS ship!
});
