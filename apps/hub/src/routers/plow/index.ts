import { readSessionFromRequest, type PdsSession } from "@harrhy/atproto";
import {
  CORS_HEADERS,
  resolvePublicRequestUrl,
  withCors,
} from "@harrhy/orbit/http";
import { newHttpBatchRpcResponse } from "@harrhy/orbit/rpc";
import { createRouter } from "remix/router";
import { brandOrigin } from "../../brand.ts";
import {
  checkCsrfOrigin,
  getListsOrbStub,
  getSessionSecret,
  type HubEnv,
} from "../../env.ts";
import { buildSubdomainOrigin } from "../../host-routing.ts";
import { plowRoutes } from "../../plow/routes.ts";
import { createPlowRpcTarget } from "../../plow/rpc.ts";
import { createApiActions } from "./api.tsx";
import {
  createDurablePlowClient,
  type PlowAuthDeps,
  type PlowClient,
  type PlowListsClient,
} from "./client.ts";
import { resolveCoverageWindow } from "../../plow/query.ts";
import { isPublicApiPath } from "./helpers.ts";
import { createManageActions } from "./manage.tsx";
import { createPlowMcpHandler } from "../../plow/mcp.ts";
import { createPublicActions } from "./public.tsx";

export {
  resolveCoverageWindow,
  type PlowAuthDeps,
  type PlowClient,
  type PlowListsClient,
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
  return brandOrigin("hub:lists", url);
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
      async ({ request, url }, next) => {
        if (request.method === "OPTIONS" && isPublicApiPath(url.pathname)) {
          return new Response(null, { status: 204, headers: CORS_HEADERS });
        }
        const csrfBlocked = checkCsrfOrigin(
          request,
          resolvePublicRequestUrl(request),
        );
        if (csrfBlocked) {
          return isPublicApiPath(url.pathname)
            ? withCors(csrfBlocked)
            : csrfBlocked;
        }
        const response = await next();
        return isPublicApiPath(url.pathname) ? withCors(response) : response;
      },
    ],
  });

  const apiActions = createApiActions(client, { now, fetchFn });

  router.map(plowRoutes, {
    actions: {
      ...createManageActions(client, auth, listsDeps),
      ...createPublicActions(client, mcpHandler, listsDeps, { now }),
      ...apiActions,
      async rpc({ request, url }) {
        const target = createPlowRpcTarget({
          async callJson(path) {
            const subUrl = new URL(path, url.origin);
            const subReq = new Request(subUrl, {
              method: "GET",
              headers: request.headers,
            });
            const res = await router.fetch(subReq);
            if (!res.ok) {
              throw new Error(`Plow RPC ${path} failed (${res.status})`);
            }
            return res.json();
          },
        });
        return newHttpBatchRpcResponse(request, target);
      },
    },
  });

  return router;
}

export function handlePlowRequest(
  request: Request,
  env: HubEnv,
  getSession?: (req: Request) => Promise<PdsSession | null>,
): Promise<Response> {
  const url = resolvePublicRequestUrl(request);
  const routedRequest =
    url.href !== request.url &&
    request.headers.get("Upgrade")?.toLowerCase() !== "websocket"
      ? new Request(url.href, request)
      : request;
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
  ).fetch(routedRequest);
}
