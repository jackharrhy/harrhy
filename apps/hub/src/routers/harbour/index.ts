import { readSessionFromRequest, type PdsSession } from "@harrhy/atproto";
import { CORS_HEADERS, jsonResponse, withCors } from "@harrhy/orbit/http";
import { createRouter } from "remix/router";
import {
  buildSubdomainOrigin,
  getHarbourOrbStub,
  getSessionSecret,
  type HubEnv,
} from "../../env.ts";
import { fetchSiteAnalyticsFromTelemetry } from "../../telemetry-enrichment.ts";
import { createApiActions } from "./api.ts";
import {
  createManageSessionTools,
  createR2HarbourMediaDeps,
  isCorsRoute,
} from "./helpers.ts";
import { createManageActions } from "./manage.ts";
import { createHarbourMcpHandler, createMcpActions } from "./mcp.ts";
import { createPortalActions } from "./portal.ts";
import { createPublicActions } from "./public.ts";
import {
  harbourRoutes,
  isManageClient,
  type HarbourActions,
  type HarbourAuthDeps,
  type HarbourClient,
  type HarbourManageClient,
  type HarbourMediaAsset,
  type HarbourMediaDeps,
  type HarbourReadClient,
  type HarbourRouterOptions,
} from "./types.ts";

export {
  createHarbourMcpHandler,
  harbourRoutes,
  isManageClient,
  type HarbourActions,
  type HarbourAuthDeps,
  type HarbourClient,
  type HarbourManageClient,
  type HarbourMediaAsset,
  type HarbourMediaDeps,
  type HarbourReadClient,
  type HarbourRouterOptions,
};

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
    ],
    defaultHandler: () => jsonResponse({ error: "Not found" }, 404),
  });

  router.map(harbourRoutes, {
    actions: {
      ...createManageActions(client, auth, sessionTools, options),
      ...createPortalActions(client, auth, sessionTools),
      ...createPublicActions(client, auth, options),
      ...createMcpActions(client, auth, options),
      ...createApiActions(client),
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
    },
  ).fetch(request);
}
