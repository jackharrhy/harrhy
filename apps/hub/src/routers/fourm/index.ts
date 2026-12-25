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
  type FourmClient,
  type FourmRouterDeps,
} from "./helpers.ts";
import { createPublicActions } from "./public.ts";
import { createSettingsActions } from "./settings.ts";
import { createSocialActions } from "./social.ts";
import { wantsHtml } from "../../error-page.ts";
import { renderFourmErrorBody } from "../../views/fourm/views.tsx";

/** 4orm's own 404/500 page, in the 4orm shell with the viewer's nav. */
async function renderFourmError(
  ctx: ReturnType<typeof createFourmRouterContext>,
  request: Request,
  status: 404 | 500,
): Promise<Response> {
  const viewer =
    status === 404 ? await ctx.resolveViewer(request).catch(() => null) : null;
  const page = await ctx.renderDoc(
    status === 404 ? "not found - 4orm" : "error - 4orm",
    viewer,
    renderFourmErrorBody(status),
    undefined,
    status === 404 ? undefined : null,
  );
  return new Response(page.body, { status, headers: page.headers });
}

function createFourmRouter(client: FourmClient, deps?: FourmRouterDeps) {
  const ctx = createFourmRouterContext(client, deps);
  const router = createRouter({
    middleware: [
      async ({ request }, next) => {
        try {
          return await next();
        } catch (err) {
          if (err instanceof FourmError) {
            return err.status === 404 && wantsHtml(request)
              ? renderFourmError(ctx, request, 404)
              : new Response(err.message, { status: err.status });
          }
          throw err;
        }
      },
    ],
    defaultHandler: ({ request }) =>
      wantsHtml(request)
        ? renderFourmError(ctx, request, 404)
        : new Response("Not found", { status: 404 }),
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

function fourmDeps(
  env: HubEnv,
  readSession?: (req: Request) => Promise<PdsSession | null>,
): FourmRouterDeps {
  return {
    readSession:
      readSession ??
      ((req) => readSessionFromRequest(req, getSessionSecret(env))),
    getSessionSecret: () => getSessionSecret(env),
    getCookieDomain: (url) => getCookieDomain(url, env),
    getAuthOrigin: (url) => buildSubdomainOrigin(url, env, "auth"),
    adminPassword: env.ORBIT_PDS_ADMIN_PASSWORD,
    bucket: env.FOURM_BUCKET,
  };
}

export async function handleFourmRequest(
  request: Request,
  env: HubEnv,
  readSession?: (req: Request) => Promise<PdsSession | null>,
): Promise<Response> {
  return createFourmRouter(
    getFourmOrbStub(env),
    fourmDeps(env, readSession),
  ).fetch(request);
}

/** For the hub's error hook: a 4orm-styled 500 (or 404) page. */
export function renderFourmErrorPage(
  request: Request,
  env: HubEnv,
  status: 404 | 500,
): Promise<Response> {
  const ctx = createFourmRouterContext(getFourmOrbStub(env), fourmDeps(env));
  return renderFourmError(ctx, request, status);
}
