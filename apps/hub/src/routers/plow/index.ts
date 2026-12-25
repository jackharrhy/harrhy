import { readSessionFromRequest, type PdsSession } from "@harrhy/atproto";
import { withCors } from "@harrhy/orbit/http";
import { createRouter } from "remix/router";
import {
  buildSubdomainOrigin,
  getSessionSecret,
  type HubEnv,
} from "../../env.ts";
import { plowRoutes } from "../../plow/routes.ts";
import { createApiActions } from "./api.ts";
import {
  createDurablePlowClient,
  type PlowAuthDeps,
  type PlowClient,
} from "./client.ts";
import {
  isPublicApiPath,
  resolveCoverageWindow,
  type PlowSearchResult,
} from "./helpers.ts";
import { createManageActions, parseImportList } from "./manage.ts";
import { createPlowMcpHandler } from "./mcp.ts";
import { createPublicActions } from "./public.ts";

export {
  parseImportList,
  resolveCoverageWindow,
  type PlowAuthDeps,
  type PlowClient,
  type PlowSearchResult,
};

export function createPlowRouter(
  client: PlowClient,
  auth?: PlowAuthDeps,
  options: { now?: () => number; fetchFn?: typeof fetch } = {},
) {
  const now = options.now ?? Date.now;
  const fetchFn = options.fetchFn ?? ((input, init) => fetch(input, init));
  const mcpHandler = createPlowMcpHandler(client, now);
  const router = createRouter({
    middleware: [
      async ({ url }, next) => {
        const response = await next();
        return isPublicApiPath(url.pathname) ? withCors(response) : response;
      },
    ],
  });

  router.map(plowRoutes, {
    actions: {
      ...createManageActions(client, auth),
      ...createPublicActions(client, mcpHandler),
      ...createApiActions(client, { now, fetchFn }),
    },
  });

  return router;
}

export function handlePlowRequest(
  request: Request,
  env: HubEnv,
  getSession?: (req: Request) => Promise<PdsSession | null>,
): Promise<Response> {
  return createPlowRouter(createDurablePlowClient(env), {
    getSession:
      getSession ??
      ((req) => readSessionFromRequest(req, getSessionSecret(env))),
    getSessionSecret: () => getSessionSecret(env),
    getAuthOrigin: (url) => buildSubdomainOrigin(url, env, "auth"),
  }).fetch(request);
}
