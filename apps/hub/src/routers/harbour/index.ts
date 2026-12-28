import { wantsHtml } from "../../views/error-page.ts";
import { readSessionFromRequest, type PdsSession } from "@harrhy/atproto";
import {
  CORS_HEADERS,
  jsonResponse,
  resolvePublicRequestUrl,
  withCors,
} from "@harrhy/orbit/http";
import { createRouter } from "remix/router";
import {
  getHarbourOrbStub,
  getListsOrbStub,
  getOperatorDid,
  getSessionSecret,
  hubCrossOriginGuard,
  type HubEnv,
} from "../../env.ts";
import { buildSubdomainOrigin } from "../../host-routing.ts";
import { fetchSiteAnalyticsFromTelemetry } from "../../telemetry-enrichment.ts";
import { createApiActions } from "./api.ts";
import {
  createManageSessionTools,
  createR2HarbourMediaDeps,
  isCorsRoute,
} from "./helpers.ts";
import { createManageActions } from "./manage.tsx";
import { createMcpActions } from "./mcp.ts";
import { createPortalActions } from "./portal.tsx";
import { createPublicActions } from "./public.tsx";
import {
  harbourRoutes,
  type HarbourAuthDeps,
  type HarbourClient,
  type HarbourRouterOptions,
} from "./types.ts";

export { type HarbourAuthDeps, type HarbourClient, type HarbourRouterOptions };

export function createHarbourRouter(
  client: HarbourClient,
  auth?: HarbourAuthDeps,
  options?: HarbourRouterOptions,
) {
  const sessionTools = createManageSessionTools(auth);
  const router = createRouter({
    middleware: [
      async (ctx, next) => {
        if (ctx.request.method === "OPTIONS") {
          return new Response(null, { status: 204, headers: CORS_HEADERS });
        }
        const response = await next();
        return isCorsRoute(ctx.url.pathname) ? withCors(response) : response;
      },
      hubCrossOriginGuard.middleware,
    ],
    // Browsers get the site's 404 page (drawn by the hub); API clients get JSON.
    defaultHandler: ({ request }) =>
      wantsHtml(request)
        ? new Response("Not found", { status: 404 })
        : jsonResponse({ error: "Not found" }, 404),
  });

  router.map(harbourRoutes, {
    actions: {
      ...createManageActions(client, auth, sessionTools, options),
      ...createPortalActions(client, auth, sessionTools),
      ...createPublicActions(client, auth, options),
      ...createMcpActions(client, auth, options),
      ...createApiActions(client, options),
    },
  });

  return router;
}

export function handleHarbourRequest(
  request: Request,
  env: HubEnv,
  getSession?: (req: Request) => Promise<PdsSession | null>,
): Promise<Response> {
  const media = env.MEDIA_BUCKET
    ? createR2HarbourMediaDeps(env.MEDIA_BUCKET)
    : undefined;
  const publicUrl = resolvePublicRequestUrl(request);
  const routedRequest =
    publicUrl.href !== request.url &&
    request.headers.get("Upgrade")?.toLowerCase() !== "websocket"
      ? new Request(publicUrl.href, request)
      : request;

  return createHarbourRouter(
    getHarbourOrbStub(env),
    {
      getSession:
        getSession ??
        ((req) => readSessionFromRequest(req, getSessionSecret(env))),
      getSessionSecret: () => getSessionSecret(env),
      getAuthOrigin: (url) => buildSubdomainOrigin(url, env, "auth"),
    },
    {
      fetchAnalytics: (days = 14) =>
        fetchSiteAnalyticsFromTelemetry(env, "siliconharbour", days),
      media,
      fetchStaticAsset: env.ASSETS ? (req) => env.ASSETS.fetch(req) : undefined,
      lists: env.LISTS_ORBS ? getListsOrbStub(env) : undefined,
      listsOrigin: buildSubdomainOrigin(publicUrl, env, "lists"),
      operatorDid: getOperatorDid(env) ?? undefined,
    },
  ).fetch(routedRequest);
}
