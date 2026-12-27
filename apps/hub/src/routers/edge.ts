import { createRouter } from "remix/router";
import { get, post, route } from "remix/routes";
import { isDevLocalPds, resolveHostTarget, type HubEnv } from "../env.ts";
import { parseHubSiteId } from "../shared/sites.ts";
import { serveR2SiteAsset } from "../site-adapter.ts";
import { clientAddress, TELEMETRY_BEACON_JS } from "../telemetry-enrichment.ts";
import { HUB_APPS } from "./app-registry.tsx";

const VITALS_RATE_LIMIT_MAX = 120;
const VITALS_RATE_LIMIT_WINDOW_MS = 60_000;
const vitalsRateLimits = new Map<string, { count: number; resetAt: number }>();

function checkVitalsRateLimit(ip: string, now = Date.now()): boolean {
  if (vitalsRateLimits.size > 1000) {
    for (const [k, v] of vitalsRateLimits) {
      if (v.resetAt <= now) vitalsRateLimits.delete(k);
    }
  }
  const existing = vitalsRateLimits.get(ip);
  if (!existing || existing.resetAt <= now) {
    vitalsRateLimits.set(ip, {
      count: 1,
      resetAt: now + VITALS_RATE_LIMIT_WINDOW_MS,
    });
    return true;
  }
  if (existing.count >= VITALS_RATE_LIMIT_MAX) {
    return false;
  }
  existing.count += 1;
  return true;
}

export interface EdgeLogHandle {
  set(fields: Record<string, unknown>): void;
  warn?(name: string): void;
  fail?(error: unknown, fields?: Record<string, unknown>): void;
}

const VALID_PERF_ENGINES = new Set([
  "webgl",
  "webgpu",
  "maplibre",
  "mediabunny",
  "canvas",
]);

function stripUrlQueryAndHash(value: string): string {
  const q = value.indexOf("?");
  const withoutQuery = q >= 0 ? value.slice(0, q) : value;
  const h = withoutQuery.indexOf("#");
  return h >= 0 ? withoutQuery.slice(0, h) : withoutQuery;
}

function stripControlChars(value: string, preserveNewlines = false): string {
  let out = "";
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code >= 0x20 && code !== 0x7f) {
      out += value[i];
    } else if (preserveNewlines && (code === 0x09 || code === 0x0a)) {
      out += value[i];
    } else if (
      !preserveNewlines &&
      (code === 0x09 || code === 0x0a || code === 0x0d)
    ) {
      out += " ";
    }
  }
  return out;
}

function sanitizeTelemetryPath(raw: unknown): string {
  if (typeof raw !== "string" || !raw.startsWith("/") || raw.startsWith("//")) {
    return "/";
  }
  const stripped = stripControlChars(stripUrlQueryAndHash(raw)).trim();
  return (stripped.startsWith("/") ? stripped.slice(0, 200) : "/") || "/";
}

function sanitizeTelemetrySource(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  let cleaned = stripUrlQueryAndHash(trimmed);
  try {
    const parsed = new URL(cleaned);
    if (parsed.username || parsed.password) {
      parsed.username = "";
      parsed.password = "";
      cleaned = stripUrlQueryAndHash(parsed.toString());
    }
  } catch {
    // Relative path or non-standard scheme; query and hash are already stripped.
  }
  cleaned = stripControlChars(cleaned).trim().slice(0, 300);
  return cleaned || undefined;
}

function sanitizeSingleLineString(
  raw: unknown,
  maxLen: number,
): string | undefined {
  if (typeof raw !== "string") return undefined;
  const cleaned = stripControlChars(raw).trim().slice(0, maxLen);
  return cleaned || undefined;
}

function sanitizeMultilineString(
  raw: unknown,
  maxLen: number,
): string | undefined {
  if (typeof raw !== "string") return undefined;
  const cleaned = stripControlChars(raw, true).trim().slice(0, maxLen);
  return cleaned || undefined;
}

function parseViewportBucket(
  raw: unknown,
): "mobile" | "tablet" | "desktop" | "wide" | undefined {
  return raw === "mobile" ||
    raw === "tablet" ||
    raw === "desktop" ||
    raw === "wide"
    ? raw
    : undefined;
}

function parseBoundedInt(
  raw: unknown,
  min: number,
  max: number,
): number | undefined {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return undefined;
  const n = Math.floor(raw);
  return n >= min && n <= max ? n : undefined;
}

function parseBoundedNumber(
  raw: unknown,
  min: number,
  max: number,
  precision = 10,
): number | undefined {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return undefined;
  if (raw < min || raw > max) return undefined;
  return Math.round(raw * precision) / precision;
}

function resolveTelemetrySiteId(url: URL): string {
  const targetHost = resolveHostTarget(url);
  const app = HUB_APPS[targetHost.app];
  return targetHost.app === "site"
    ? targetHost.siteId
    : typeof app.siteId === "string"
      ? app.siteId
      : "";
}

function rateLimitExceededResponse(): Response {
  return new Response("Too Many Requests", {
    status: 429,
    headers: { "Retry-After": "60" },
  });
}

const edgeRoutes = route({
  healthz: get("/healthz"),
  telemetryBeacon: get("/_telemetry/beacon.js"),
  telemetryVitals: post("/_telemetry/vitals"),
  telemetryError: post("/_telemetry/error"),
  telemetryPerf: post("/_telemetry/perf"),
  staticAssets: get("/assets/*path"),
  siteAsset: get("/asset/site/:siteId/*path"),
});

export function createEdgeRouter(deps: {
  env: HubEnv;
  log?: EdgeLogHandle;
  onFallback?: () => Promise<Response> | Response;
}) {
  const { env, log } = deps;
  const router = createRouter({
    defaultHandler: () =>
      deps.onFallback
        ? deps.onFallback()
        : new Response("Not found", { status: 404 }),
  });

  router.map(edgeRoutes, {
    actions: {
      healthz() {
        log?.set({ "hub.app": "healthz" });
        return Response.json({
          ok: true,
          mode: isDevLocalPds(env) ? "dev-pds" : "pds",
        });
      },

      telemetryBeacon() {
        log?.set({ "hub.app": "assets", operation: "hub.telemetry.beacon" });
        return new Response(TELEMETRY_BEACON_JS, {
          status: 200,
          headers: {
            "Content-Type": "application/javascript; charset=utf-8",
            "Cache-Control": "public, max-age=86400",
          },
        });
      },

      async telemetryVitals({ request, url }) {
        const ip = clientAddress(request);
        if (!checkVitalsRateLimit(ip)) {
          return rateLimitExceededResponse();
        }
        const siteId = resolveTelemetrySiteId(url);
        log?.set({
          "hub.app": "vitals",
          "event.kind": "vitals",
          operation: "web.vitals",
          ...(siteId ? { "site.id": siteId } : {}),
        });
        try {
          const body = (await request.json()) as {
            path?: unknown;
            viewport?: unknown;
            lcp?: unknown;
            inp?: unknown;
            cls?: unknown;
          };
          const cleanPath = sanitizeTelemetryPath(body.path);
          const vp = parseViewportBucket(body.viewport);
          const lcp =
            typeof body.lcp === "number" &&
            Number.isFinite(body.lcp) &&
            body.lcp >= 0 &&
            body.lcp < 60_000
              ? body.lcp
              : undefined;
          const inp =
            typeof body.inp === "number" &&
            Number.isFinite(body.inp) &&
            body.inp >= 0 &&
            body.inp < 60_000
              ? body.inp
              : undefined;
          const cls =
            typeof body.cls === "number" &&
            Number.isFinite(body.cls) &&
            body.cls >= 0 &&
            body.cls < 10
              ? body.cls
              : undefined;
          log?.set({
            "http.route": cleanPath,
            ...(vp ? { "viewport.bucket": vp } : {}),
            ...(lcp !== undefined ? { "vitals.lcp_ms": lcp } : {}),
            ...(inp !== undefined ? { "vitals.inp_ms": inp } : {}),
            ...(cls !== undefined ? { "vitals.cls": cls } : {}),
          });
        } catch {
          // Malformed beacon payload — accept quietly
        }
        return new Response(null, { status: 204 });
      },

      async telemetryError({ request, url }) {
        const ip = clientAddress(request);
        if (!checkVitalsRateLimit(ip)) {
          return rateLimitExceededResponse();
        }
        const siteId = resolveTelemetrySiteId(url);
        log?.fail?.(new Error("ClientError"));
        log?.set({
          "hub.app": "client_error",
          "event.kind": "client_error",
          operation: "client.error",
          outcome: "error",
          "error.type": "ClientError",
          ...(siteId ? { "site.id": siteId } : {}),
        });
        try {
          const body = (await request.json()) as {
            path?: unknown;
            viewport?: unknown;
            type?: unknown;
            message?: unknown;
            source?: unknown;
            line?: unknown;
            col?: unknown;
            stack?: unknown;
            component?: unknown;
          };
          const cleanPath = sanitizeTelemetryPath(body.path);
          const vp = parseViewportBucket(body.viewport);
          const errorType = sanitizeSingleLineString(body.type, 80) ?? "Error";
          const errorMessage = sanitizeSingleLineString(body.message, 300);
          const source = sanitizeTelemetrySource(body.source);
          const line = parseBoundedInt(body.line, 0, 1_000_000);
          const col = parseBoundedInt(body.col, 0, 1_000_000);
          const stack = sanitizeMultilineString(body.stack, 1500);
          const component = sanitizeSingleLineString(body.component, 64);
          log?.set({
            "http.route": cleanPath,
            ...(vp ? { "viewport.bucket": vp } : {}),
            "error.type": errorType,
            ...(errorMessage !== undefined
              ? { "error.message": errorMessage }
              : {}),
            ...(source !== undefined ? { "client.source": source } : {}),
            ...(line !== undefined ? { "client.line": line } : {}),
            ...(col !== undefined ? { "client.col": col } : {}),
            ...(stack !== undefined ? { "client.stack": stack } : {}),
            ...(component !== undefined
              ? { "client.component": component }
              : {}),
          });
        } catch {
          // Malformed beacon payload — accept quietly
        }
        return new Response(null, { status: 204 });
      },

      async telemetryPerf({ request, url }) {
        const ip = clientAddress(request);
        if (!checkVitalsRateLimit(ip)) {
          return rateLimitExceededResponse();
        }
        const siteId = resolveTelemetrySiteId(url);
        log?.set({
          "hub.app": "client_perf",
          "event.kind": "client_perf",
          operation: "client.perf",
          outcome: "ok",
          ...(siteId ? { "site.id": siteId } : {}),
        });
        try {
          const body = (await request.json()) as Record<string, unknown>;
          const cleanPath = sanitizeTelemetryPath(body.path);
          const vp = parseViewportBucket(body.viewport);
          const engine =
            typeof body.engine === "string" &&
            VALID_PERF_ENGINES.has(body.engine)
              ? body.engine
              : undefined;
          const component = sanitizeSingleLineString(body.component, 64);
          const fpsAvg = parseBoundedNumber(
            body.fpsAvg ?? body.fps_avg,
            0,
            1000,
            10,
          );
          const frameP95Ms = parseBoundedNumber(
            body.frameP95Ms ?? body.frame_p95_ms,
            0,
            60_000,
            10,
          );
          const jankPct = parseBoundedNumber(
            body.jankPct ?? body.jank_pct,
            0,
            100,
            10,
          );
          const initMs = parseBoundedNumber(
            body.initMs ?? body.init_ms,
            0,
            300_000,
            10,
          );
          const sampleS = parseBoundedNumber(
            body.sampleS ?? body.sample_s,
            0,
            3_600,
            100,
          );
          const gpu = sanitizeSingleLineString(body.gpu, 120);
          const isDegraded =
            (fpsAvg !== undefined && fpsAvg < 24) ||
            (frameP95Ms !== undefined && frameP95Ms > 50);
          const outcome = isDegraded ? "degraded" : "ok";
          if (isDegraded) {
            log?.warn?.("client.perf.degraded");
          }
          log?.set({
            "http.route": cleanPath,
            outcome,
            ...(vp ? { "viewport.bucket": vp } : {}),
            ...(engine !== undefined ? { "perf.engine": engine } : {}),
            ...(component !== undefined ? { "perf.component": component } : {}),
            ...(fpsAvg !== undefined ? { "perf.fps_avg": fpsAvg } : {}),
            ...(frameP95Ms !== undefined
              ? { "perf.frame_p95_ms": frameP95Ms }
              : {}),
            ...(jankPct !== undefined ? { "perf.jank_pct": jankPct } : {}),
            ...(initMs !== undefined ? { "perf.init_ms": initMs } : {}),
            ...(sampleS !== undefined ? { "perf.sample_s": sampleS } : {}),
            ...(gpu !== undefined ? { "perf.gpu": gpu } : {}),
          });
        } catch {
          // Malformed beacon payload — accept quietly
        }
        return new Response(null, { status: 204 });
      },

      async staticAssets({ request, url }) {
        log?.set({ "hub.app": "assets" });
        const upstream = await env.ASSETS.fetch(request);
        if (!upstream.ok) return upstream;
        const headers = new Headers(upstream.headers);
        if (!headers.has("Cross-Origin-Resource-Policy")) {
          headers.set("Cross-Origin-Resource-Policy", "same-origin");
        }
        const fetchDest = request.headers.get("Sec-Fetch-Dest")?.toLowerCase();
        const isWorkerScript =
          fetchDest === "worker" ||
          fetchDest === "sharedworker" ||
          /(?:^|\/)(?:media\.)?worker-[^/]+\.js$/.test(url.pathname);
        if (isWorkerScript && !headers.has("Cross-Origin-Embedder-Policy")) {
          headers.set("Cross-Origin-Embedder-Policy", "require-corp");
          headers.append("Vary", "Sec-Fetch-Dest");
        }
        return new Response(upstream.body, {
          status: upstream.status,
          statusText: upstream.statusText,
          headers,
        });
      },

      async siteAsset({ url, params }) {
        log?.set({ "hub.app": "assets" });
        const targetHost = resolveHostTarget(url);
        const hostname = url.hostname.toLowerCase();
        if (hostname === "infra" || hostname.startsWith("infra.")) {
          return new Response("Not found", { status: 404 });
        }
        let decodedSiteId: string;
        let name: string;
        try {
          decodedSiteId = decodeURIComponent(params.siteId ?? "");
          name = (params.path ?? "")
            .split("/")
            .map(decodeURIComponent)
            .join("/");
        } catch {
          return new Response("Bad path", { status: 400 });
        }
        const siteId = parseHubSiteId(decodedSiteId);
        if (!siteId) return new Response("Not found", { status: 404 });

        // Strict host isolation:
        // - TeaCMS Studio (`cms`) can serve any site's assets for editing/preview.
        // - Public TeaCMS sites (`garden` = jack, `site` = targetHost.siteId) may ONLY serve their own site's assets.
        // - Non-site app hosts (`auth`, `infra`, `plow`, `fourm`, `lists`, `artbin`, `harbour`, `ui`) never serve TeaCMS site assets.
        const allowed =
          targetHost.app === "cms" ||
          (targetHost.app === "garden" && siteId === "jack") ||
          (targetHost.app === "site" && targetHost.siteId === siteId);
        if (!allowed) {
          return new Response("Not found", { status: 404 });
        }
        return serveR2SiteAsset(env, siteId, name);
      },
    },
  });

  return router;
}
