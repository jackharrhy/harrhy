import { ORB_CATALOG, type OrbNodeId } from "@harrhy/spec/catalog";
import type { TopologyNodeId } from "./topology-ids.gen.ts";
import {
  createLogger,
  createOtlpSink,
  createTraceContext,
  currentLog,
  formatTraceparent,
  jsonSink,
  type Log,
  type LogFields,
  type Logger,
} from "@harrhy/logger";
import { isDevLocalPds, type HubEnv } from "./env.ts";
import { isActiveTripwirePath, recordNotFoundProbe } from "./fire/guard.ts";
import { clientAddress } from "./shared/request-ip.ts";
import {
  extractCampaignSource,
  extractGeoFields,
  extractRefererHost,
  extractRefererUrl,
  parseUserAgent,
} from "./telemetry-enrichment.ts";

const PRIVATE_KEYS = new Set([
  "token",
  "accesstoken",
  "accessjwt",
  "refreshtoken",
  "refreshjwt",
  "idtoken",
  "bearer",
  "authorization",
  "auth",
  "password",
  "passwd",
  "secret",
  "clientsecret",
  "apikey",
  "key",
  "cookie",
  "session",
  "sessionid",
  "sessionkey",
  "authcode",
  "code",
  "state",
  "nonce",
  "codeverifier",
  "verifier",
  "codechallenge",
  "signature",
  "sig",
  "credential",
  "credentials",
  "body",
  "payload",
  "content",
]);

function normalizeKey(key: string): string {
  return key.replace(/[-_.[\]]/g, "").toLowerCase();
}

function isPrivateParam(key: string): boolean {
  const norm = normalizeKey(key);
  return PRIVATE_KEYS.has(norm) || /^(?:xamz|xgoog)/.test(norm);
}

function safeQueryValue(value: string): string | undefined {
  try {
    const parsed = new URL(value);
    if (
      parsed.username ||
      parsed.password ||
      [...parsed.searchParams.keys()].some(isPrivateParam)
    ) {
      return undefined;
    }
  } catch {
    // Plain scalar query values are not URLs.
  }
  return value.slice(0, 512);
}

function privateRequestValues(request: Request): string[] {
  const url = new URL(request.url);
  const secrets = [...url.searchParams]
    .filter(([k, v]) => isPrivateParam(k) || safeQueryValue(v) === undefined)
    .map(([, v]) => v);
  const auth = request.headers.get("Authorization");
  if (auth) {
    secrets.push(auth, auth.replace(/^\S+\s+/, ""));
  }
  for (const cookie of (request.headers.get("Cookie") ?? "").split(";")) {
    const sep = cookie.indexOf("=");
    if (sep >= 0) {
      const val = cookie.slice(sep + 1).trim();
      if (val) secrets.push(val);
    }
  }
  return secrets.filter(Boolean);
}

function scrubErrorContext(
  error: unknown,
  privateValues: readonly string[] = [],
) {
  function scrub(value: string, limit: number): string {
    let text = value;
    for (const secret of privateValues) {
      if (secret) text = text.split(secret).join("[private]");
    }
    text = text.replace(/https?:\/\/[^\s<>"']+/g, (raw) => {
      try {
        const parsed = new URL(raw);
        parsed.username = "";
        parsed.password = "";
        for (const key of parsed.searchParams.keys()) {
          if (isPrivateParam(key)) parsed.searchParams.set(key, "[private]");
        }
        return parsed.toString();
      } catch {
        return "[private-url]";
      }
    });
    return text
      .replace(/\bBearer\s+[^\s,;]+/gi, "Bearer [private]")
      .replace(
        /\b((?:[\w.-]*(?:token|secret|password|cookie|session)[\w.-]*|authorization|code|state|nonce|verifier|code[_-]?verifier|code[_-]?challenge|signature|sig)["']?\s*[=:]\s*["']?)[^\s,;&"'}]+/gi,
        "$1[private]",
      )
      .slice(0, limit);
  }
  return {
    "error.message": scrub(
      error instanceof Error ? error.message : String(error ?? "Unknown error"),
      2048,
    ),
    "error.cause":
      error instanceof Error && error.cause instanceof Error
        ? scrub(error.cause.message, 1024)
        : undefined,
  };
}

function createHubLogger(
  env: Partial<HubEnv>,
  waitUntil?: (promise: Promise<unknown>) => void,
): Logger {
  const otlpUrl = env.TELEMETRY_OTLP_URL?.trim();
  const sink = otlpUrl
    ? createOtlpSink({
        url: otlpUrl,
        service: "hub",
        token: env.TELEMETRY_TOKEN,
        waitUntil,
        alsoWriteJson: true,
      })
    : jsonSink;
  return createLogger({
    service: "hub",
    environment: isDevLocalPds(env) ? "development" : "production",
    sink,
  });
}

const requestSecrets = new WeakMap<Log, readonly string[]>();
const requestTraceIds = new WeakMap<Log, string>();

function currentTraceId(): string | undefined {
  const log = currentLog();
  return log ? requestTraceIds.get(log) : undefined;
}

export function formatUserErrorWithRef(
  message: string,
  traceId = currentTraceId(),
): string {
  return traceId ? `${message} (Ref: ${traceId})` : message;
}

export async function spanCurrentLog<T>(
  operation: string,
  fields: LogFields,
  fn: () => T | Promise<T>,
): Promise<T> {
  const log = currentLog();
  if (!log) return await fn();
  return log.span(operation, fields, fn);
}

export function warnCurrentLog(
  name: string,
  errorOrFields?: unknown,
  extra?: Record<string, string | number | boolean | null | undefined>,
): void {
  const log = currentLog();
  if (!log) return;
  if (errorOrFields instanceof Error) {
    const scrubbed = scrubErrorContext(
      errorOrFields,
      requestSecrets.get(log) ?? [],
    );
    log.warn(name, {
      "error.type": errorOrFields.name,
      "error.message": scrubbed["error.message"],
      ...extra,
    });
    return;
  }
  if (
    errorOrFields &&
    typeof errorOrFields === "object" &&
    !Array.isArray(errorOrFields)
  ) {
    log.warn(
      name,
      errorOrFields as Record<
        string,
        string | number | boolean | null | undefined
      >,
    );
    return;
  }
  if (errorOrFields !== undefined) {
    const scrubbed = scrubErrorContext(
      errorOrFields,
      requestSecrets.get(log) ?? [],
    );
    log.warn(name, {
      "error.message": scrubbed["error.message"],
      ...extra,
    });
    return;
  }
  log.warn(name, extra);
}

function classifyHubRoute(pathname: string): string {
  if (pathname === "/healthz") return "/healthz";
  if (pathname.startsWith("/xrpc/")) return pathname;
  if (pathname.startsWith("/_plugins/8mb/runtime/")) {
    return "/_plugins/8mb/runtime/*";
  }
  if (pathname.startsWith("/assets/")) return "/assets/*";
  if (pathname.startsWith("/asset/site/")) return "/asset/site/:siteId/*";
  if (pathname.startsWith("/asset/")) return "/asset/*";
  if (pathname.startsWith("/_plugins/")) return "/_plugins/:pluginId/*";
  if (pathname.startsWith("/api/site/")) return pathname;
  if (pathname.startsWith("/api/dev/")) return pathname;
  if (pathname === "/oauth/login" || pathname === "/oauth/callback") {
    return pathname;
  }
  if (pathname === "/.well-known/oauth-client-metadata.json") return pathname;
  if (pathname === "/_auth/callback") return "/_auth/callback";
  const segs = pathname.split("/").filter(Boolean);
  if (segs.length === 0) return "/";
  if (segs[1] === "edit") return "/:site/edit/*";
  if (segs[1] === "assets") return "/:site/assets";
  if (segs[1] === "plugins") return "/:site/plugins/:pluginId/:tabId";
  return `/${segs[0]}`;
}

export async function runHubRequestLog(
  request: Request,
  env: HubEnv,
  waitUntil: ((promise: Promise<unknown>) => void) | undefined,
  handle: (log: Log) => Promise<Response>,
): Promise<Response> {
  const logger = createHubLogger(env, waitUntil);
  const url = new URL(request.url);
  const trace = createTraceContext(request);
  const requestId = crypto.randomUUID();
  const secrets = privateRequestValues(request);
  const route = classifyHubRoute(url.pathname);
  const geo = extractGeoFields(request, isDevLocalPds(env));
  const parsedUa = parseUserAgent(request.headers.get("User-Agent"));
  const ua =
    !parsedUa.isBot && isActiveTripwirePath(url.pathname)
      ? {
          browser: "Scanner",
          browserVersion: "",
          os: "Probe",
          device: "bot" as const,
          isBot: true,
        }
      : parsedUa;
  const refererHost = extractRefererHost(request, url.hostname);
  const refererUrl = extractRefererUrl(request, url.hostname);
  const campaign = extractCampaignSource(url);
  const address = clientAddress(request);
  const userAgent = (request.headers.get("User-Agent") ?? "").slice(0, 512);

  const initialFields: LogFields = {
    schema_version: 1,
    request_id: requestId,
    trace_id: trace.traceId,
    span_id: trace.spanId,
    ...(trace.parentSpanId ? { parent_span_id: trace.parentSpanId } : {}),
    operation: `hub.${route === "/" ? "root" : route.replace(/[^a-z0-9]+/gi, ".").replace(/^\.|\.$/g, "")}`,
    "http.method": request.method,
    "http.host": url.hostname.toLowerCase(),
    "http.route": route,
    "http.completion": "response",
    ...(refererHost ? { "http.referer_host": refererHost } : {}),
    ...(refererUrl ? { "http.referer_url": refererUrl } : {}),
    ...(campaign ? { "http.campaign": campaign } : {}),
    ...(geo.country ? { "geo.country": geo.country } : {}),
    ...(geo.city ? { "geo.city": geo.city } : {}),
    ...(geo.colo ? { "geo.colo": geo.colo } : {}),
    ...(geo.lat !== null ? { "geo.lat": geo.lat } : {}),
    ...(geo.lng !== null ? { "geo.lng": geo.lng } : {}),
    "ua.browser": ua.browser,
    ...(ua.browserVersion ? { "ua.browser_version": ua.browserVersion } : {}),
    "ua.os": ua.os,
    "ua.device": ua.device,
    is_bot: ua.isBot,
    ...(address ? { "client.address": address } : {}),
    ...(userAgent ? { "user_agent.original": userAgent } : {}),
  };

  let queryCount = 0;
  for (const key of new Set(url.searchParams.keys())) {
    if (isPrivateParam(key)) continue;
    if (++queryCount > 16) {
      initialFields["http.query.truncated"] = 1;
      break;
    }
    const val = safeQueryValue(url.searchParams.get(key) ?? "");
    if (val !== undefined && !secrets.some((s) => s && val.includes(s))) {
      initialFields[`http.query.${key.slice(0, 64)}`] = val;
    }
  }

  return logger.open("request", initialFields).run(async (log) => {
    requestSecrets.set(log, secrets);
    requestTraceIds.set(log, trace.traceId);
    let response: Response;
    try {
      response = await handle(log);
    } catch (error) {
      log.fail(error, scrubErrorContext(error, secrets));
      response = new Response(
        formatUserErrorWithRef("Internal Server Error", trace.traceId),
        { status: 500 },
      );
    }

    log.set({
      "http.status": response.status,
      "http.completion": response.status === 101 ? "upgrade" : "response",
    });
    if (response.status >= 500 && log.outcome !== "error") {
      log.fail(new Error("HTTP server failure"), {
        "error.code": "HTTP_SERVER_ERROR",
      });
    } else if (response.status >= 400 && log.outcome === "ok") {
      log.warn("http.rejected");
    }
    if (response.status === 404) {
      recordNotFoundProbe(request, response.status, env, waitUntil);
    }

    const traceparent = formatTraceparent(trace);
    if (response.status === 101) {
      try {
        response.headers.set("X-Request-Id", requestId);
        response.headers.set("traceparent", traceparent);
      } catch {
        log.note("response.headers_immutable");
      }
      return response;
    }
    const headers = new Headers(response.headers);
    headers.set("X-Request-Id", requestId);
    headers.set("traceparent", traceparent);
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  });
}

/** Which Orb an operation belongs to, by its node in the Lean model. */
export interface OrbOperation {
  readonly orb: OrbNodeId;
  /** Logged as `orb.<telemetryId>.<op>`. */
  readonly op: string;
}

const TELEMETRY_ID = new Map<string, string>(
  ORB_CATALOG.map((o) => [o.nodeId, o.telemetryId]),
);

/** The hub plugin Orb node that owns a plugin's instances, if it has one. */
export function pluginOrbNode(pluginId: string): OrbNodeId | null {
  return (
    (ORB_CATALOG.find((o) => o.pluginId === pluginId)?.nodeId as
      | OrbNodeId
      | undefined) ?? null
  );
}

/** A `peer.service` value: only nodes the Lean model declares. */
export const peer = (id: TopologyNodeId) => ({ "peer.service": id });

function clientErrorStatus(err: unknown): number | null {
  if (!err || typeof err !== "object") return null;
  const status = (err as { status?: unknown }).status;
  if (typeof status === "number" && status >= 400 && status < 500) {
    return status;
  }
  const name = (err as { name?: unknown }).name;
  if (name === "OrbValidationError" || name === "OrbLockedColumnError") return 400;
  if (name === "OrbAuthError") return 403;
  if (name === "OrbUnknownOperationError") return 404;
  return null;
}

function recordOrbError(log: Log, err: unknown): void {
  const status = clientErrorStatus(err);
  if (status !== null) {
    log.set({
      outcome: "degraded",
      "http.status_code": status,
      "error.type": err instanceof Error ? err.name : "ClientError",
      "error.message": err instanceof Error ? err.message : String(err),
    });
    return;
  }
  log.fail(err, scrubErrorContext(err));
}

export async function runHubOrbOperationLog<T>(
  env: HubEnv,
  waitUntil: ((promise: Promise<unknown>) => void) | undefined,
  { orb, op, ...rest }: OrbOperation & LogFields,
  fn: (log: Log) => Promise<T>,
): Promise<T> {
  const telemetryId = TELEMETRY_ID.get(orb)!;
  const fields: LogFields = {
    ...rest,
    operation: `orb.${telemetryId}.${op}`,
    "orb.id": telemetryId,
    "orb.node": orb,
  };
  const parent = currentLog();
  if (parent) {
    return parent
      .child("job", { schema_version: 1, ...fields })
      .run(async (log) => {
        try {
          return await fn(log);
        } catch (err) {
          recordOrbError(log, err);
          throw err;
        }
      });
  }
  const trace = createTraceContext();
  const logger = createHubLogger(env, waitUntil);
  return logger
    .open("job", {
      schema_version: 1,
      job_id: crypto.randomUUID(),
      trace_id: trace.traceId,
      span_id: trace.spanId,
      ...fields,
    })
    .run(async (log) => {
      try {
        return await fn(log);
      } catch (err) {
        recordOrbError(log, err);
        throw err;
      }
    });
}
