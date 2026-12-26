import type {
  OtlpAttributeValue,
  OtlpExportLogsRequest,
  OtlpKeyValue,
} from "@harrhy/logger/otlp";

export interface TelemetryEventRow {
  seq?: number;
  id: string;
  ts: number;
  start_ms: number;
  received_at: number;
  severity: "INFO" | "WARN" | "ERROR";
  service: string;
  environment: string;
  event_kind: string;
  operation: string;
  outcome: string;
  trace_id: string;
  span_id: string;
  parent_span_id: string;
  peer_service: string;
  span_kind: string;
  request_id: string;
  duration_ms: number | null;
  site_id: string;
  actor_did: string;
  http_method: string;
  http_route: string;
  http_status: number | null;
  error_type: string;
  error_message: string;
  geo_country: string;
  geo_city: string;
  geo_colo: string;
  geo_lat: number | null;
  geo_lng: number | null;
  referer_host: string;
  ua_browser: string;
  ua_os: string;
  ua_device: string;
  is_bot: number;
  visitor_hash: string;
  viewport_bucket: string;
  lcp_ms: number | null;
  inp_ms: number | null;
  cls: number | null;
  archived: number;
  raw_json: string;
}

function decodeOtlpValue(
  value: OtlpAttributeValue | Record<string, unknown>,
): unknown {
  if ("stringValue" in value && typeof value.stringValue === "string") {
    return value.stringValue;
  }
  if ("boolValue" in value && typeof value.boolValue === "boolean") {
    return value.boolValue;
  }
  if ("doubleValue" in value && typeof value.doubleValue === "number") {
    return value.doubleValue;
  }
  if ("intValue" in value) {
    const n = Number(value.intValue);
    return Number.isSafeInteger(n) ? n : String(value.intValue);
  }
  return value;
}

function attributesToRecord(
  attrs: readonly OtlpKeyValue[] | undefined,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const entry of attrs ?? []) {
    if (!entry || typeof entry.key !== "string" || !entry.value) continue;
    out[entry.key] = decodeOtlpValue(entry.value);
  }
  return out;
}

function nanoToMs(nano: string | undefined): number {
  if (!nano) return Date.now();
  try {
    const ms = Number(BigInt(nano) / 1_000_000n);
    if (Number.isFinite(ms) && ms > 0) return ms;
  } catch {
    const parsed = Date.parse(nano);
    if (Number.isFinite(parsed)) return parsed;
  }
  return Date.now();
}

function normalizeSeverity(
  raw: string | undefined,
  outcome: string,
): "INFO" | "WARN" | "ERROR" {
  const upper = raw?.toUpperCase();
  if (upper === "ERROR" || upper === "FATAL" || outcome === "error") {
    return "ERROR";
  }
  if (upper === "WARN" || upper === "WARNING" || outcome === "degraded") {
    return "WARN";
  }
  return "INFO";
}

function strField(rec: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const v = rec[key];
    if (typeof v === "string" && v.length > 0) return v;
  }
  return "";
}

function numField(
  rec: Record<string, unknown>,
  ...keys: string[]
): number | null {
  for (const key of keys) {
    const v = rec[key];
    if (typeof v === "number" && Number.isFinite(v)) return v;
    if (typeof v === "string" && v.trim()) {
      const n = Number(v);
      if (Number.isFinite(n)) return n;
    }
  }
  return null;
}

function boolField(rec: Record<string, unknown>, ...keys: string[]): number {
  for (const key of keys) {
    const v = rec[key];
    if (v === true || v === 1 || v === "true" || v === "1") return 1;
  }
  return 0;
}

function buildRow(
  merged: Record<string, unknown>,
  options: {
    ts: number;
    receivedAt: number;
    severityText?: string;
    traceId?: string;
    spanId?: string;
    body?: string;
  },
): TelemetryEventRow {
  const outcome = strField(merged, "outcome") || "ok";
  const severity = normalizeSeverity(options.severityText, outcome);
  const service = strField(merged, "service.name", "service") || "unknown";
  const environment =
    strField(merged, "deployment.environment", "environment") || "unknown";
  const eventKind = strField(merged, "event.kind", "kind") || "event";
  const operation =
    strField(merged, "operation") || options.body || eventKind || "event";
  const traceId = options.traceId || strField(merged, "trace_id", "traceId");
  const spanId = options.spanId || strField(merged, "span_id", "spanId");
  const parentSpanId = strField(merged, "parent_span_id", "parentSpanId");
  const peerService = strField(merged, "peer.service", "peer_service");
  const spanKind =
    strField(merged, "span.kind", "span_kind") ||
    (peerService ? "client" : "server");
  const requestId = strField(merged, "request_id", "job_id", "requestId");
  const durationMs = numField(merged, "duration_ms", "durationMs");
  const startMs = numField(merged, "start_ms", "startMs") ?? options.ts;
  const siteId = strField(merged, "site.id", "siteId");
  const actorDid = strField(merged, "actor.did", "actorDid");
  const httpMethod = strField(merged, "http.method", "method");
  const httpRoute = strField(merged, "http.route", "route", "path");
  const httpStatus = numField(merged, "http.status", "status");
  const errorType = strField(merged, "error.type");
  const errorMessage = strField(merged, "error.message");
  const geoCountry = strField(merged, "geo.country", "country");
  const geoCity = strField(merged, "geo.city", "city");
  const geoColo = strField(merged, "geo.colo", "colo");
  const geoLat = numField(merged, "geo.lat", "lat");
  const geoLng = numField(merged, "geo.lng", "lng");
  const refererHost = strField(merged, "http.referer_host", "referer_host");
  const uaBrowser = strField(merged, "ua.browser", "browser");
  const uaOs = strField(merged, "ua.os", "os");
  const uaDevice = strField(merged, "ua.device", "device");
  const isBot = boolField(merged, "is_bot", "ua.is_bot");
  const visitorHash = strField(merged, "visitor.hash", "visitor_hash");
  const viewportBucket = strField(merged, "viewport.bucket", "viewport_bucket");
  const lcpMs = numField(merged, "vitals.lcp_ms", "lcp_ms");
  const inpMs = numField(merged, "vitals.inp_ms", "inp_ms");
  const cls = numField(merged, "vitals.cls", "cls");

  return {
    id: `${options.receivedAt.toString(36)}-${crypto.randomUUID().slice(0, 12)}`,
    ts: Math.trunc(options.ts),
    start_ms: Math.trunc(startMs),
    received_at: options.receivedAt,
    severity,
    service,
    environment,
    event_kind: eventKind,
    operation,
    outcome,
    trace_id: traceId.toLowerCase(),
    span_id: spanId.toLowerCase(),
    parent_span_id: parentSpanId.toLowerCase(),
    peer_service: peerService,
    span_kind: spanKind,
    request_id: requestId,
    duration_ms: durationMs,
    site_id: siteId,
    actor_did: actorDid,
    http_method: httpMethod,
    http_route: httpRoute,
    http_status: httpStatus !== null ? Math.trunc(httpStatus) : null,
    error_type: errorType,
    error_message: errorMessage,
    geo_country: geoCountry,
    geo_city: geoCity,
    geo_colo: geoColo,
    geo_lat: geoLat,
    geo_lng: geoLng,
    referer_host: refererHost,
    ua_browser: uaBrowser,
    ua_os: uaOs,
    ua_device: uaDevice,
    is_bot: isBot,
    visitor_hash: visitorHash,
    viewport_bucket: viewportBucket,
    lcp_ms: lcpMs,
    inp_ms: inpMs,
    cls,
    archived: 0,
    raw_json: JSON.stringify(merged),
  };
}

export function parseOtlpLogsPayload(body: unknown): TelemetryEventRow[] {
  const receivedAt = Date.now();
  const rows: TelemetryEventRow[] = [];

  if (
    body &&
    typeof body === "object" &&
    "resourceLogs" in body &&
    Array.isArray((body as OtlpExportLogsRequest).resourceLogs)
  ) {
    const req = body as OtlpExportLogsRequest;
    for (const rl of req.resourceLogs) {
      const resourceAttrs = attributesToRecord(rl?.resource?.attributes);
      for (const sl of rl?.scopeLogs ?? []) {
        const scopeName = sl?.scope?.name;
        for (const lr of sl?.logRecords ?? []) {
          const recAttrs = attributesToRecord(lr?.attributes);
          const merged: Record<string, unknown> = {
            ...resourceAttrs,
            ...(scopeName ? { "scope.name": scopeName } : {}),
            ...recAttrs,
            ...(lr?.body?.stringValue
              ? { "log.body": lr.body.stringValue }
              : {}),
            ...(lr?.traceId ? { trace_id: lr.traceId } : {}),
            ...(lr?.spanId ? { span_id: lr.spanId } : {}),
            ...(lr?.severityText ? { severity: lr.severityText } : {}),
          };
          const attrTs = numField(recAttrs, "ts");
          rows.push(
            buildRow(merged, {
              ts:
                attrTs !== null && attrTs > 0
                  ? attrTs
                  : nanoToMs(lr?.timeUnixNano ?? lr?.observedTimeUnixNano),
              receivedAt,
              severityText: lr?.severityText,
              traceId: lr?.traceId,
              spanId: lr?.spanId,
              body: lr?.body?.stringValue,
            }),
          );
        }
      }
    }
    return rows;
  }

  const rawList = Array.isArray(body)
    ? body
    : body && typeof body === "object"
      ? [body]
      : [];
  for (const item of rawList) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const parsedTs =
      typeof rec.timestamp === "string"
        ? Date.parse(rec.timestamp)
        : typeof rec.ts === "number"
          ? rec.ts
          : NaN;
    rows.push(
      buildRow(rec, {
        ts: Number.isFinite(parsedTs) ? parsedTs : receivedAt,
        receivedAt,
        severityText:
          typeof rec.severity === "string" ? rec.severity : undefined,
      }),
    );
  }
  return rows;
}
