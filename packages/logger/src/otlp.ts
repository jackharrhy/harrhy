import { jsonSink, type LogOutcome } from "./index.ts";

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
]);

function encodeRecordEntry(
  record: Readonly<Record<string, unknown>>,
  outcome: LogOutcome,
): { resourceAttributes: OtlpKeyValue[]; logRecord: OtlpLogRecord } {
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

  const parsedMs =
    typeof record.timestamp === "string" ? Date.parse(record.timestamp) : NaN;
  const epochMs = Number.isFinite(parsedMs) ? parsedMs : Date.now();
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

  return {
    resourceAttributes,
    logRecord: {
      timeUnixNano,
      observedTimeUnixNano: timeUnixNano,
      severityNumber,
      severityText,
      body: { stringValue: bodyText },
      attributes,
      ...(traceId ? { traceId } : {}),
      ...(spanId ? { spanId } : {}),
    },
  };
}

export function recordToOtlpExport(
  record: Readonly<Record<string, unknown>>,
  outcome: LogOutcome,
): OtlpExportLogsRequest {
  const { resourceAttributes, logRecord } = encodeRecordEntry(record, outcome);
  return {
    resourceLogs: [
      {
        resource: { attributes: resourceAttributes },
        scopeLogs: [
          {
            scope: { name: "@harrhy/logger", version: "0.1.0" },
            logRecords: [logRecord],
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
      // Drain body cleanly in runtimes like workerd/undici so sockets don't leak.
      await res.body?.cancel?.();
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
        const { resourceAttributes, logRecord } = encodeRecordEntry(
          record,
          outcome,
        );
        if (maxBatchSize <= 1 && flushIntervalMs <= 0) {
          const tp =
            logRecord.traceId && logRecord.spanId
              ? formatTraceparent({
                  traceId: logRecord.traceId,
                  spanId: logRecord.spanId,
                })
              : undefined;
          const payload: OtlpExportLogsRequest = {
            resourceLogs: [
              {
                resource: { attributes: resourceAttributes },
                scopeLogs: [
                  {
                    scope: { name: "@harrhy/logger", version: "0.1.0" },
                    logRecords: [logRecord],
                  },
                ],
              },
            ],
          };
          trackPromise(sendPayload(payload, tp));
          return;
        }

        const resourceKey = JSON.stringify(resourceAttributes);
        queue.push({ resourceKey, resourceAttributes, logRecord });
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
