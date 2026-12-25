import { readSessionFromRequest, type PdsSession } from "@harrhy/atproto";
import { createRouter } from "remix/router";
import {
  buildSubdomainOrigin,
  getCookieDomain,
  getFourmOrbStub,
  getSessionSecret,
  type HubEnv,
} from "../../env.ts";
import { FourmError } from "../../orbs/fourm/store/index.ts";
import { createAdminActions } from "./admin.ts";
import { createForumActions } from "./forum.ts";
import {
  createFourmRouterContext,
  fourmRoutes,
  type FourmActions,
  type FourmClient,
  type FourmOrbInvoker,
  type FourmRouterContext,
  type FourmRouterDeps,
} from "./helpers.ts";
import { createPublicActions } from "./public.ts";
import { createSettingsActions } from "./settings.ts";
import { createSocialActions } from "./social.ts";

export {
  fourmRoutes,
  type FourmActions,
  type FourmClient,
  type FourmOrbInvoker,
  type FourmRouterContext,
  type FourmRouterDeps,
};

export function createFourmRouter(
  client: FourmClient,
  deps?: FourmRouterDeps,
) {
  const ctx = createFourmRouterContext(client, deps);
  const router = createRouter({
    middleware: [
      async (_ctx, next) => {
        try {
          return await next();
        } catch (err) {
          if (err instanceof FourmError) {
            return new Response(err.message, { status: err.status });
          }
          throw err;
        }
      },
    ],
  });

  router.map(fourmRoutes, {
    actions: {
      ...createPublicActions(ctx),
      ...createSocialActions(ctx),
      ...createForumActions(ctx),
      ...createSettingsActions(ctx),
      ...createAdminActions(ctx),
    },
  });

  return router;
}

export async function handleFourmRequest(
  request: Request,
  env: HubEnv,
  readSession?: (req: Request) => Promise<PdsSession | null>,
): Promise<Response> {
  return createFourmRouter(getFourmOrbStub(env), {
    readSession:
      readSession ??
      ((req) => readSessionFromRequest(req, getSessionSecret(env))),
    getSessionSecret: () => getSessionSecret(env),
    getCookieDomain: (url) => getCookieDomain(url, env),
    getAuthOrigin: (url) => buildSubdomainOrigin(url, env, "auth"),
    adminPassword: env.ORBIT_PDS_ADMIN_PASSWORD,
    bucket: env.FOURM_BUCKET,
  }).fetch(request);
}
