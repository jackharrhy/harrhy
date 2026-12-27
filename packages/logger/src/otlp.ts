import type { LogSpan } from "./index.ts";
import { jsonSink, type LogOutcome } from "./sink.ts";

export type TelemetryGear = "sneeze" | "cruise" | "eco" | "shed";

export interface TelemetryPolicy {
  readonly version: number;
  readonly gear: TelemetryGear;
  readonly sampleAssetRate: number;
  readonly slowMs: number;
}

const DEFAULT_POLICY: TelemetryPolicy = {
  version: 0,
  gear: "sneeze",
  sampleAssetRate: 0.05,
  slowMs: 250,
};

const cachedPolicies = new Map<string, TelemetryPolicy>();

function policyCacheKey(url: string, service: string): string {
  return `${url.trim()}|${service.trim() || "default"}`;
}

export function getCachedTelemetryPolicy(
  url: string,
  service = "default",
): TelemetryPolicy {
  return cachedPolicies.get(policyCacheKey(url, service)) ?? DEFAULT_POLICY;
}

export function setCachedTelemetryPolicy(
  url: string,
  service: string,
  policy: TelemetryPolicy | null,
): void {
  const key = policyCacheKey(url, service);
  if (!policy) {
    cachedPolicies.delete(key);
    return;
  }
  cachedPolicies.set(key, policy);
}

function isStaticOrAssetRecord(
  record: Readonly<Record<string, unknown>>,
): boolean {
  const route =
    typeof record["http.route"] === "string"
      ? record["http.route"]
      : typeof record.route === "string"
        ? record.route
        : "";
  const op = typeof record.operation === "string" ? record.operation : "";
  return (
    route.startsWith("/asset/") ||
    route.startsWith("/assets/") ||
    route.startsWith("/_plugins/8mb/runtime/") ||
    op.startsWith("hub.asset") ||
    op === "hub.healthz"
  );
}

/**
 * Evaluates whether a wide event should be shipped under the active Gear Shift
 * policy while always preserving errors, slow outliers, and analytics pageviews.
 */
export function shouldShipUnderPolicy(
  record: Readonly<Record<string, unknown>>,
  outcome: LogOutcome,
  policy: TelemetryPolicy,
  randomFn: () => number = Math.random,
): boolean {
  if (policy.gear === "sneeze") return true;
  if (outcome === "error") return true;

  const duration =
    typeof record.duration_ms === "number" ? record.duration_ms : 0;
  const kind =
    typeof record["event.kind"] === "string"
      ? record["event.kind"]
      : typeof record.kind === "string"
        ? record.kind
        : "";
  const isAnalytics = kind === "pageview" || kind === "vitals";
  const isSlow = duration >= policy.slowMs;

  if (policy.gear === "cruise") {
    if (outcome === "degraded" || isSlow || isAnalytics) return true;
    if (isStaticOrAssetRecord(record)) {
      return randomFn() < policy.sampleAssetRate;
    }
    return true;
  }

  if (policy.gear === "eco") {
    if (outcome === "degraded" || isSlow || isAnalytics) return true;
    return false;
  }

  // "shed" — emergency brake: 100% errors, pageview/vitals analytics, 1% trace sample
  if (isAnalytics) return true;
  return randomFn() < 0.01;
}

const TRACE_ID_RE = /^[0-9a-f]{32}$/i;
const SPAN_ID_RE = /^[0-9a-f]{16}$/i;
const ALL_ZERO_TRACE = /^0{32}$/;
const ALL_ZERO_SPAN = /^0{16}$/;

export interface TraceContext {
  readonly traceId: string;
  readonly spanId: string;
  readonly parentSpanId?: string;
  readonly traceFlags: string;
}

export type OtlpAttributeValue =
  | { stringValue: string }
  | { intValue: string }
  | { doubleValue: number }
  | { boolValue: boolean };

export interface OtlpKeyValue {
  key: string;
  value: OtlpAttributeValue;
}

export interface OtlpLogRecord {
  timeUnixNano: string;
  observedTimeUnixNano: string;
  severityNumber: number;
  severityText: "INFO" | "WARN" | "ERROR";
  body: { stringValue: string };
  attributes: OtlpKeyValue[];
  traceId?: string;
  spanId?: string;
}

export interface OtlpExportLogsRequest {
  resourceLogs: Array<{
    resource: { attributes: OtlpKeyValue[] };
    scopeLogs: Array<{
      scope: { name: string; version?: string };
      logRecords: OtlpLogRecord[];
    }>;
  }>;
}

export interface OtlpShipperOptions {
  url: string;
  token?: string;
  headers?: Record<string, string>;
  fetchImpl?: typeof fetch;
  waitUntil?: (promise: Promise<unknown>) => void;
  timeoutMs?: number;
  maxBatchSize?: number;
  flushIntervalMs?: number;
  alsoWriteJson?: boolean;
  service?: string;
  enablePolicySync?: boolean;
}

export interface OtlpShipper {
  sink(record: Readonly<Record<string, unknown>>, outcome: LogOutcome): void;
  flush(): Promise<void>;
  close(): Promise<void>;
}

function randomHex(byteLength: number): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  let out = "";
  for (const b of bytes) {
    out += b.toString(16).padStart(2, "0");
  }
  return out;
}

export function generateTraceId(): string {
  return randomHex(16);
}

export function generateSpanId(): string {
  return randomHex(8);
}

export function parseTraceparent(header: string | null | undefined): {
  traceId: string;
  parentSpanId: string;
  traceFlags: string;
} | null {
  if (!header) return null;
  const parts = header.trim().split("-");
  if (parts.length !== 4) return null;
  const [version, traceId, parentSpanId, traceFlags] = parts as [
    string,
    string,
    string,
    string,
  ];
  if (!/^[0-9a-f]{2}$/i.test(version) || version === "ff") return null;
  if (!TRACE_ID_RE.test(traceId) || ALL_ZERO_TRACE.test(traceId)) return null;
  if (!SPAN_ID_RE.test(parentSpanId) || ALL_ZERO_SPAN.test(parentSpanId)) {
    return null;
  }
  if (!/^[0-9a-f]{2}$/i.test(traceFlags)) return null;
  return {
    traceId: traceId.toLowerCase(),
    parentSpanId: parentSpanId.toLowerCase(),
    traceFlags: traceFlags.toLowerCase(),
  };
}

export function formatTraceparent(ctx: {
  traceId: string;
  spanId: string;
  traceFlags?: string;
}): string {
  const flags = ctx.traceFlags ?? "01";
  return `00-${ctx.traceId.toLowerCase()}-${ctx.spanId.toLowerCase()}-${flags}`;
}

export function createTraceContext(
  source?:
    | Request
    | Headers
    | { traceId?: string; spanId?: string; traceFlags?: string }
    | null,
): TraceContext {
  const spanId = generateSpanId();
  if (!source) {
    return { traceId: generateTraceId(), spanId, traceFlags: "01" };
  }
  if (typeof Request !== "undefined" && source instanceof Request) {
    const parsed = parseTraceparent(source.headers.get("traceparent"));
    return parsed
      ? {
          traceId: parsed.traceId,
          spanId,
          parentSpanId: parsed.parentSpanId,
          traceFlags: parsed.traceFlags,
        }
      : { traceId: generateTraceId(), spanId, traceFlags: "01" };
  }
  if (typeof Headers !== "undefined" && source instanceof Headers) {
    const parsed = parseTraceparent(source.get("traceparent"));
    return parsed
      ? {
          traceId: parsed.traceId,
          spanId,
          parentSpanId: parsed.parentSpanId,
          traceFlags: parsed.traceFlags,
        }
      : { traceId: generateTraceId(), spanId, traceFlags: "01" };
  }
  const parent = source as {
    traceId?: string;
    spanId?: string;
    traceFlags?: string;
  };
  const validTraceId =
    parent.traceId &&
    TRACE_ID_RE.test(parent.traceId) &&
    !ALL_ZERO_TRACE.test(parent.traceId)
      ? parent.traceId.toLowerCase()
      : generateTraceId();
  const validParentSpan =
    parent.spanId &&
    SPAN_ID_RE.test(parent.spanId) &&
    !ALL_ZERO_SPAN.test(parent.spanId)
      ? parent.spanId.toLowerCase()
      : undefined;
  return {
    traceId: validTraceId,
    spanId,
    parentSpanId: validParentSpan,
    traceFlags: parent.traceFlags ?? "01",
  };
}

function toOtlpValue(value: unknown): OtlpAttributeValue | null {
  if (typeof value === "string") return { stringValue: value };
  if (typeof value === "boolean") return { boolValue: value };
  if (typeof value === "number" && Number.isFinite(value)) {
    return Number.isSafeInteger(value)
      ? { intValue: String(value) }
      : { doubleValue: value };
  }
  return null;
}

const RESOURCE_KEYS = new Set([
  "service",
  "environment",
  "version",
  "timestamp",
  "spans",
]);

function encodeRecordEntries(
  record: Readonly<Record<string, unknown>>,
  outcome: LogOutcome,
): { resourceAttributes: OtlpKeyValue[]; logRecords: OtlpLogRecord[] } {
  const resourceAttributes: OtlpKeyValue[] = [];
  if (typeof record.service === "string") {
    resourceAttributes.push({
      key: "service.name",
      value: { stringValue: record.service },
    });
  }
  if (typeof record.environment === "string") {
    resourceAttributes.push({
      key: "deployment.environment",
      value: { stringValue: record.environment },
    });
  }
  if (typeof record.version === "string") {
    resourceAttributes.push({
      key: "service.version",
      value: { stringValue: record.version },
    });
  }

  const attributes: OtlpKeyValue[] = [];
  for (const [key, raw] of Object.entries(record)) {
    if (RESOURCE_KEYS.has(key) || raw === undefined || raw === null) continue;
    if (key === "notes" && Array.isArray(raw)) {
      attributes.push({
        key: "notes",
        value: { stringValue: JSON.stringify(raw).slice(0, 8192) },
      });
      continue;
    }
    const encoded = toOtlpValue(raw);
    if (encoded) attributes.push({ key, value: encoded });
  }

  const startMsRaw =
    typeof record.start_ms === "number" && Number.isFinite(record.start_ms)
      ? record.start_ms
      : typeof record.timestamp === "string"
        ? Date.parse(record.timestamp)
        : NaN;
  const epochMs = Number.isFinite(startMsRaw) ? startMsRaw : Date.now();
  const timeUnixNano = `${Math.trunc(epochMs)}000000`;

  const rawTrace =
    typeof record.trace_id === "string"
      ? record.trace_id
      : typeof record.traceId === "string"
        ? record.traceId
        : undefined;
  const rawSpan =
    typeof record.span_id === "string"
      ? record.span_id
      : typeof record.spanId === "string"
        ? record.spanId
        : undefined;

  const traceId =
    rawTrace && TRACE_ID_RE.test(rawTrace) && !ALL_ZERO_TRACE.test(rawTrace)
      ? rawTrace.toLowerCase()
      : undefined;
  const spanId =
    rawSpan && SPAN_ID_RE.test(rawSpan) && !ALL_ZERO_SPAN.test(rawSpan)
      ? rawSpan.toLowerCase()
      : undefined;

  const severityNumber =
    outcome === "error" ? 17 : outcome === "degraded" ? 13 : 9;
  const severityText =
    outcome === "error" ? "ERROR" : outcome === "degraded" ? "WARN" : "INFO";

  const bodyText =
    typeof record.operation === "string"
      ? `${record.operation} (${outcome})`
      : `${String(record.kind ?? "event")} (${outcome})`;

  const rootLog: OtlpLogRecord = {
    timeUnixNano,
    observedTimeUnixNano: timeUnixNano,
    severityNumber,
    severityText,
    body: { stringValue: bodyText },
    attributes,
    ...(traceId ? { traceId } : {}),
    ...(spanId ? { spanId } : {}),
  };

  const logRecords: OtlpLogRecord[] = [rootLog];

  const rawSpans = Array.isArray(record.spans)
    ? (record.spans as LogSpan[])
    : [];
  const inheritedSiteId =
    typeof record["site.id"] === "string" ? record["site.id"] : undefined;
  const inheritedRequestId =
    typeof record.request_id === "string" ? record.request_id : undefined;

  for (const sp of rawSpans) {
    if (!sp || typeof sp.operation !== "string") continue;
    const spAttrs: OtlpKeyValue[] = [
      { key: "kind", value: { stringValue: "span" } },
      { key: "operation", value: { stringValue: sp.operation } },
      { key: "outcome", value: { stringValue: sp.outcome } },
      { key: "duration_ms", value: { doubleValue: sp.duration_ms } },
      { key: "start_ms", value: { intValue: String(Math.trunc(sp.start_ms)) } },
    ];
    if (sp.parent_span_id) {
      spAttrs.push({
        key: "parent_span_id",
        value: { stringValue: sp.parent_span_id },
      });
    } else if (spanId) {
      spAttrs.push({
        key: "parent_span_id",
        value: { stringValue: spanId },
      });
    }
    if (sp.peer_service) {
      spAttrs.push({
        key: "peer.service",
        value: { stringValue: sp.peer_service },
      });
    }
    if (sp.span_kind) {
      spAttrs.push({
        key: "span.kind",
        value: { stringValue: sp.span_kind },
      });
    }
    if (inheritedSiteId) {
      spAttrs.push({
        key: "site.id",
        value: { stringValue: inheritedSiteId },
      });
    }
    if (inheritedRequestId) {
      spAttrs.push({
        key: "request_id",
        value: { stringValue: inheritedRequestId },
      });
    }
    if (sp.fields) {
      for (const [k, v] of Object.entries(sp.fields)) {
        if (k === "peer.service" || k === "span.kind") continue;
        const enc = toOtlpValue(v);
        if (enc) spAttrs.push({ key: k, value: enc });
      }
    }
    const spNano = `${Math.trunc(sp.start_ms)}000000`;
    const spSeverityNum =
      sp.outcome === "error" ? 17 : sp.outcome === "degraded" ? 13 : 9;
    const spSeverityText =
      sp.outcome === "error"
        ? "ERROR"
        : sp.outcome === "degraded"
          ? "WARN"
          : "INFO";
    logRecords.push({
      timeUnixNano: spNano,
      observedTimeUnixNano: spNano,
      severityNumber: spSeverityNum,
      severityText: spSeverityText,
      body: { stringValue: `${sp.operation} (${sp.outcome})` },
      attributes: spAttrs,
      ...(traceId ? { traceId } : {}),
      ...(sp.span_id ? { spanId: sp.span_id.toLowerCase() } : {}),
    });
  }

  return { resourceAttributes, logRecords };
}

export function recordToOtlpExport(
  record: Readonly<Record<string, unknown>>,
  outcome: LogOutcome,
): OtlpExportLogsRequest {
  const { resourceAttributes, logRecords } = encodeRecordEntries(
    record,
    outcome,
  );
  return {
    resourceLogs: [
      {
        resource: { attributes: resourceAttributes },
        scopeLogs: [
          {
            scope: { name: "@harrhy/logger", version: "0.1.0" },
            logRecords,
          },
        ],
      },
    ],
  };
}

export function createOtlpShipper(options: OtlpShipperOptions): OtlpShipper {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 3000;
  const maxBatchSize = Math.max(1, options.maxBatchSize ?? 1);
  const flushIntervalMs = Math.max(0, options.flushIntervalMs ?? 0);
  const alsoWriteJson = options.alsoWriteJson ?? true;
  const enablePolicySync = options.enablePolicySync ?? true;
  const defaultService = options.service ?? "default";

  let queue: Array<{
    resourceKey: string;
    resourceAttributes: OtlpKeyValue[];
    logRecord: OtlpLogRecord;
  }> = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const inFlight = new Set<Promise<void>>();

  function trackPromise(p: Promise<void>): void {
    inFlight.add(p);
    const done = p.finally(() => {
      inFlight.delete(p);
    });
    options.waitUntil?.(done);
  }

  async function sendPayload(
    payload: OtlpExportLogsRequest,
    traceparent?: string,
  ): Promise<void> {
    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        ...options.headers,
      };
      if (options.token) {
        headers.Authorization = `Bearer ${options.token}`;
      }
      if (traceparent) {
        headers.traceparent = traceparent;
      }
      const res = await fetchImpl(options.url, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (enablePolicySync && res.ok) {
        try {
          const text = await res.text();
          if (text) {
            const parsed = JSON.parse(text) as {
              policies?: Record<string, TelemetryPolicy>;
              policy?: TelemetryPolicy & { service?: string };
            };
            if (parsed.policies && typeof parsed.policies === "object") {
              for (const [svc, pol] of Object.entries(parsed.policies)) {
                if (pol && typeof pol.gear === "string") {
                  setCachedTelemetryPolicy(options.url, svc, pol);
                }
              }
            } else if (
              parsed.policy &&
              typeof parsed.policy.gear === "string"
            ) {
              setCachedTelemetryPolicy(
                options.url,
                parsed.policy.service ?? defaultService,
                parsed.policy,
              );
            }
          }
        } catch {
          // Non-JSON OTLP response; ignore cleanly
        }
      } else {
        // Drain body cleanly in runtimes like workerd/undici so sockets don't leak.
        await res.body?.cancel?.();
      }
    } catch {
      // Telemetry delivery failure must never affect the application.
    }
  }

  async function flush(): Promise<void> {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    if (queue.length === 0) {
      await Promise.allSettled(inFlight);
      return;
    }
    const batch = queue;
    queue = [];

    const byResource = new Map<
      string,
      { attributes: OtlpKeyValue[]; records: OtlpLogRecord[] }
    >();
    for (const item of batch) {
      let group = byResource.get(item.resourceKey);
      if (!group) {
        group = { attributes: item.resourceAttributes, records: [] };
        byResource.set(item.resourceKey, group);
      }
      group.records.push(item.logRecord);
    }

    const payload: OtlpExportLogsRequest = {
      resourceLogs: [...byResource.values()].map((g) => ({
        resource: { attributes: g.attributes },
        scopeLogs: [
          {
            scope: { name: "@harrhy/logger", version: "0.1.0" },
            logRecords: g.records,
          },
        ],
      })),
    };
    const first = batch[0]?.logRecord;
    const tp =
      first?.traceId && first?.spanId
        ? formatTraceparent({ traceId: first.traceId, spanId: first.spanId })
        : undefined;
    const p = sendPayload(payload, tp);
    trackPromise(p);
    await p;
  }

  function scheduleFlush(): void {
    if (flushIntervalMs <= 0 || timer !== undefined) return;
    timer = setTimeout(() => {
      timer = undefined;
      void flush();
    }, flushIntervalMs);
    if (typeof timer === "object" && "unref" in timer) {
      (timer as { unref(): void }).unref();
    }
  }

  return {
    sink(record, outcome) {
      if (alsoWriteJson) {
        try {
          jsonSink(record, outcome);
        } catch {
          // Never propagate logging errors.
        }
      }
      try {
        const svcName =
          typeof record.service === "string" ? record.service : defaultService;
        if (enablePolicySync) {
          const policy = getCachedTelemetryPolicy(options.url, svcName);
          if (!shouldShipUnderPolicy(record, outcome, policy)) {
            return;
          }
        }
        const { resourceAttributes, logRecords } = encodeRecordEntries(
          record,
          outcome,
        );
        if (maxBatchSize <= 1 && flushIntervalMs <= 0) {
          const first = logRecords[0];
          const tp =
            first?.traceId && first?.spanId
              ? formatTraceparent({
                  traceId: first.traceId,
                  spanId: first.spanId,
                })
              : undefined;
          const payload: OtlpExportLogsRequest = {
            resourceLogs: [
              {
                resource: { attributes: resourceAttributes },
                scopeLogs: [
                  {
                    scope: { name: "@harrhy/logger", version: "0.1.0" },
                    logRecords,
                  },
                ],
              },
            ],
          };
          trackPromise(sendPayload(payload, tp));
          return;
        }

        const resourceKey = JSON.stringify(resourceAttributes);
        for (const logRecord of logRecords) {
          queue.push({ resourceKey, resourceAttributes, logRecord });
        }
        if (queue.length >= maxBatchSize) {
          void flush();
        } else {
          scheduleFlush();
        }
      } catch {
        // Never propagate logging errors.
      }
    },
    flush,
    async close() {
      await flush();
      await Promise.allSettled(inFlight);
    },
  };
}

export function createOtlpSink(
  options: OtlpShipperOptions,
): (record: Readonly<Record<string, unknown>>, outcome: LogOutcome) => void {
  return createOtlpShipper(options).sink;
}
