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
}

const edgeRoutes = route({
  healthz: get("/healthz"),
  telemetryBeacon: get("/_telemetry/beacon.js"),
  telemetryVitals: post("/_telemetry/vitals"),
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
          return new Response("Too Many Requests", {
            status: 429,
            headers: { "Retry-After": "60" },
          });
        }
        const targetHost = resolveHostTarget(url);
        const app = HUB_APPS[targetHost.app];
        const siteId =
          targetHost.app === "site"
            ? targetHost.siteId
            : typeof app.siteId === "string"
              ? app.siteId
              : "";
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
          const cleanPath =
            typeof body.path === "string" && body.path.startsWith("/")
              ? body.path.slice(0, 200)
              : "/";
          const vp =
            body.viewport === "mobile" ||
            body.viewport === "tablet" ||
            body.viewport === "desktop" ||
            body.viewport === "wide"
              ? body.viewport
              : undefined;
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
        if (
          targetHost.app === "auth" ||
          hostname === "auth" ||
          hostname.startsWith("auth.") ||
          hostname === "infra" ||
          hostname.startsWith("infra.")
        ) {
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
        return serveR2SiteAsset(env, siteId, name);
      },
    },
  });

  return router;
}
