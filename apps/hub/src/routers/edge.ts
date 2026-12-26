import { createRouter } from "remix/router";
import { get, post, route } from "remix/routes";
import { isDevLocalPds, resolveHostTarget, type HubEnv } from "../env.ts";
import { parseHubSiteId } from "../shared/sites.ts";
import { serveR2SiteAsset } from "../site-adapter.ts";
import { TELEMETRY_BEACON_JS } from "../telemetry-enrichment.ts";
import { HUB_APPS } from "./app-registry.tsx";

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

      staticAssets({ request }) {
        log?.set({ "hub.app": "assets" });
        return env.ASSETS.fetch(request);
      },

      async siteAsset({ params }) {
        log?.set({ "hub.app": "assets" });
        const siteId = parseHubSiteId(decodeURIComponent(params.siteId ?? ""));
        if (!siteId) return new Response("Not found", { status: 404 });
        const name = (params.path ?? "")
          .split("/")
          .map(decodeURIComponent)
          .join("/");
        return serveR2SiteAsset(env, siteId, name);
      },
    },
  });

  return router;
}
