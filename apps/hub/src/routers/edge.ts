import { createRouter } from "remix/router";
import { get, post, route } from "remix/routes";
import {
  handleManagedSpaceCheckAccess,
  handleSpaceConfirmRegistration,
  handleSpaceUpdateNotification,
  resolveExpectedCheckAccessIssuers,
  SITE_SPACE_TYPE,
  verifyAtprotoServiceAuthJwt,
} from "@harrhy/atproto";
import {
  createAuthStoreKv,
  isDevLocalPds,
  resolveHostTarget,
  type HubEnv,
} from "../env.ts";
import { warnCurrentLog } from "../logging.ts";
import { parseHubSiteId } from "../shared/sites.ts";
import {
  checkSiteManagedSpaceAccess,
  serveR2SiteAsset,
} from "../site-adapter.ts";
import { TELEMETRY_BEACON_JS } from "../telemetry-enrichment.ts";

export interface EdgeLogHandle {
  set(fields: Record<string, unknown>): void;
}

const edgeRoutes = route({
  healthz: get("/healthz"),
  telemetryBeacon: get("/_telemetry/beacon.js"),
  telemetryVitals: post("/_telemetry/vitals"),
  xrpcCheckAccess: "/xrpc/com.atproto.managedspace.checkAccess",
  xrpcConfirmRegistration: "/xrpc/com.atproto.space.confirmRegistration",
  xrpcNotifySpaceUpdate: "/xrpc/com.atproto.space.notifySpaceUpdate",
  eightMbRuntime: get("/_plugins/8mb/runtime/*path"),
  staticAssets: get("/assets/*path"),
  siteAsset: get("/asset/site/:siteId/*path"),
  jackAsset: get("/asset/*path"),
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
        const siteId =
          targetHost.app === "site"
            ? targetHost.siteId
            : targetHost.app === "garden"
              ? "jack"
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

      xrpcCheckAccess({ request }) {
        log?.set({
          "hub.app": "xrpc",
          operation: "xrpc.managedspace.checkAccess",
        });
        return handleManagedSpaceCheckAccess(request, {
          verifyServiceAuth: isDevLocalPds(env)
            ? undefined
            : async (authHeader, space) => {
                const managingAppDid = env.ATPROTO_MANAGING_APP_DID;
                if (!managingAppDid) {
                  warnCurrentLog("spaces.missing_managing_app_did");
                  return false;
                }
                const expectedIssuers = await resolveExpectedCheckAccessIssuers(
                  space.authority,
                  {
                    extraIssuers: [env.ATPROTO_SPACE_HOST_DID],
                  },
                );
                const ok = await verifyAtprotoServiceAuthJwt(authHeader, {
                  expectedIss: expectedIssuers,
                  expectedAud: managingAppDid,
                  expectedLxm: "com.atproto.managedspace.checkAccess",
                });
                if (!ok) {
                  warnCurrentLog("spaces.service_auth_rejected", undefined, {
                    "space.uri": space.uri,
                    "space.authority": space.authority,
                  });
                }
                return ok;
              },
          async checkAccess({ space, repo }) {
            if (space.spaceType !== SITE_SPACE_TYPE) {
              log?.set({
                "space.access": "denied_type",
                "space.type": space.spaceType,
              });
              return { read: false, write: false };
            }
            const siteId = parseHubSiteId(space.skey);
            if (!siteId) {
              log?.set({
                "space.access": "denied_site",
                "space.skey": space.skey,
              });
              return { read: false, write: false };
            }
            const decision = await checkSiteManagedSpaceAccess(
              env,
              siteId,
              repo,
            );
            log?.set({
              "site.id": siteId,
              "actor.did": repo,
              "space.read": decision.read,
              "space.write": decision.write,
            });
            return decision;
          },
        });
      },

      xrpcConfirmRegistration({ request }) {
        log?.set({
          "hub.app": "xrpc",
          operation: "xrpc.space.confirmRegistration",
        });
        const kv = createAuthStoreKv(env);
        return handleSpaceConfirmRegistration(request, (space) =>
          kv.get(`space-notify-token:${space.uri}`),
        );
      },

      xrpcNotifySpaceUpdate({ request }) {
        log?.set({
          "hub.app": "xrpc",
          operation: "xrpc.space.notifySpaceUpdate",
        });
        const kv = createAuthStoreKv(env);
        return handleSpaceUpdateNotification(request, {
          getExpectedToken: (space) =>
            kv.get(`space-notify-token:${space.uri}`),
          async onUpdate(event) {
            log?.set({
              "space.uri": event.space.uri,
              "space.repo": event.repo,
              "space.rev": event.rev,
            });
            await kv.put(
              `space-last-update:${event.space.uri}`,
              JSON.stringify({
                repo: event.repo ?? null,
                repoRev: event.repoRev ?? null,
                rev: event.rev ?? null,
                at: Date.now(),
              }),
            );
          },
        });
      },

      async eightMbRuntime({ params }) {
        log?.set({ "hub.app": "runtime_assets" });
        const rel = (params.path ?? "").replace(/^\/+/, "");
        if (
          !rel ||
          rel.includes("..") ||
          !(rel.startsWith("ffmpeg/") || rel.startsWith("ffmpeg-mt/"))
        ) {
          return new Response("Not found", { status: 404 });
        }
        const obj = await env.MEDIA_BUCKET.get(`_runtime/8mb/${rel}`);
        if (!obj) {
          return new Response("FFmpeg runtime not uploaded to R2", {
            status: 404,
          });
        }
        const contentType = rel.endsWith(".wasm")
          ? "application/wasm"
          : "application/javascript; charset=utf-8";
        return new Response(obj.body, {
          headers: {
            "Content-Type": contentType,
            "Cache-Control": "public, max-age=31536000, immutable",
            "Cross-Origin-Resource-Policy": "same-origin",
          },
        });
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

      async jackAsset({ request, params }) {
        log?.set({ "hub.app": "assets" });
        const staticRes = await env.ASSETS.fetch(request);
        if (staticRes.status !== 404) return staticRes;
        const name = (params.path ?? "")
          .split("/")
          .map(decodeURIComponent)
          .join("/");
        return serveR2SiteAsset(env, "jack", name);
      },
    },
  });

  return router;
}
