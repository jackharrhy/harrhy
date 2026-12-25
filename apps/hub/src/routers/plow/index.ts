import { readSessionFromRequest, type PdsSession } from "@harrhy/atproto";
import { withCors } from "@harrhy/orbit/http";
import { createRouter } from "remix/router";
import {
  buildSubdomainOrigin,
  getListsOrbStub,
  getSessionSecret,
  type HubEnv,
} from "../../env.ts";
import { plowRoutes } from "../../plow/routes.ts";
import { createApiActions } from "./api.ts";
import {
  createDurablePlowClient,
  type PlowAuthDeps,
  type PlowClient,
  type PlowListsClient,
} from "./client.ts";
import {
  isPublicApiPath,
  resolveCoverageWindow,
  type PlowSearchResult,
} from "./helpers.ts";
import { createManageActions } from "./manage.ts";
import { createPlowMcpHandler } from "./mcp.ts";
import { createPublicActions } from "./public.ts";

export {
  resolveCoverageWindow,
  type PlowAuthDeps,
  type PlowClient,
  type PlowListsClient,
  type PlowSearchResult,
};

export interface PlowRouterOptions {
  readonly now?: () => number;
  readonly fetchFn?: typeof fetch;
  readonly lists?: PlowListsClient;
  readonly listsOrigin?: string | ((url: URL) => string);
}

function resolveListsOrigin(
  listsOrigin: string | ((url: URL) => string) | undefined,
  url: URL,
): string {
  if (typeof listsOrigin === "function") {
    return listsOrigin(url).replace(/\/+$/, "");
  }
  if (typeof listsOrigin === "string" && listsOrigin.trim()) {
    return listsOrigin.trim().replace(/\/+$/, "");
  }
  return "https://lists.harrhy.xyz";
}

export function createPlowRouter(
  client: PlowClient,
  auth?: PlowAuthDeps,
  options: PlowRouterOptions = {},
) {
  const now = options.now ?? Date.now;
  const fetchFn = options.fetchFn ?? ((input, init) => fetch(input, init));
  const mcpHandler = createPlowMcpHandler(client, now);
  const listsDeps = {
    lists: options.lists,
    resolveListsOrigin: (url: URL) =>
      resolveListsOrigin(options.listsOrigin, url),
  };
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
      ...createManageActions(client, auth, listsDeps),
      ...createPublicActions(client, mcpHandler, listsDeps),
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
  const url = new URL(request.url);
  return createPlowRouter(
    createDurablePlowClient(env),
    {
      getSession:
        getSession ??
        ((req) => readSessionFromRequest(req, getSessionSecret(env))),
      getSessionSecret: () => getSessionSecret(env),
      getAuthOrigin: (u) => buildSubdomainOrigin(u, env, "auth"),
    },
    {
      lists: env.LISTS_ORBS ? getListsOrbStub(env) : undefined,
      listsOrigin: buildSubdomainOrigin(url, env, "lists"),
    },
  ).fetch(request);
}
