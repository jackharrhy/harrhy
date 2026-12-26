import { installInspect } from "@harrhy/orbit/inspect";
import { handleOrbsApi, isOrbsApiPath } from "./routers/orbs-api.ts";
import { handleOrbsMcp } from "./routers/orbs-mcp.ts";
import { serveWellKnown } from "./routers/well-known.ts";
import { brandedErrorPage, isBareError, wantsHtml } from "./error-page.ts";
import { brandIdFor, serveBrandIcon } from "./brand.ts";
import { createHubContext, reveal, type HubContext } from "./context.ts";
import {
  plowLegacyRedirect,
  resolveHostTarget,
  resolveHubEnv,
  resolvePublicRequestUrl,
  type HubEnv,
} from "./env.ts";
import { fireCheck } from "./fire/guard.ts";
import { runHubRequestLog } from "./logging.ts";
import { HUB_APPS, type HubAppContext } from "./routers/app-registry.tsx";
import { createEdgeRouter } from "./routers/edge.ts";
import type { HubSiteId } from "./shared/sites.ts";
import {
  computeDailyVisitorHash,
  injectTelemetryBeacon,
} from "./telemetry-enrichment.ts";

import { AuthStoreOrbObject } from "./orbs/auth-store-orb.ts";
import { ArtbinOrbObject } from "./orbs/artbin/index.ts";
import { FourmOrbObject } from "./orbs/fourm/index.ts";
import { HarbourOrbObject } from "./orbs/harbour/index.ts";
import { ListsOrbObject } from "./orbs/lists/index.ts";
import { FireOrbObject } from "./orbs/fire/index.ts";
import { CameraOrbObject } from "./orbs/cameras/index.ts";
import { ClosuresOrbObject } from "./orbs/closures/index.ts";
import { PlowOrbObject, PlowSourceOrbObject } from "./orbs/plow/index.ts";
import { PowerOrbObject } from "./orbs/power/index.ts";
import { StreetsOrbObject } from "./orbs/streets/index.ts";
import { TransitOrbObject } from "./orbs/transit/index.ts";
import { WeatherOrbObject } from "./orbs/weather/index.ts";
import { PluginOrbObject } from "./orbs/plugin-orb.ts";
import { SiteOrbObject } from "./orbs/site-orb.ts";

export {
  AuthStoreOrbObject,
  ArtbinOrbObject,
  FourmOrbObject,
  HarbourOrbObject,
  ListsOrbObject,
  FireOrbObject,
  CameraOrbObject,
  ClosuresOrbObject,
  PlowOrbObject,
  PlowSourceOrbObject,
  PowerOrbObject,
  StreetsOrbObject,
  TransitOrbObject,
  WeatherOrbObject,
  PluginOrbObject,
  SiteOrbObject,
};

installInspect([
  AuthStoreOrbObject,
  ArtbinOrbObject,
  FourmOrbObject,
  HarbourOrbObject,
  ListsOrbObject,
  FireOrbObject,
  CameraOrbObject,
  ClosuresOrbObject,
  PlowOrbObject,
  PlowSourceOrbObject,
  PowerOrbObject,
  StreetsOrbObject,
  TransitOrbObject,
  WeatherOrbObject,
  PluginOrbObject,
  SiteOrbObject,
]);

export default {
  async fetch(
    request: Request,
    rawEnv: HubEnv,
    ctx: ExecutionContext,
  ): Promise<Response> {
    const env = resolveHubEnv(rawEnv, (p) => ctx.waitUntil(p));
    const fire = fireCheck(request, env, (p) => ctx.waitUntil(p));
    // Blocked requests skip routing and the telemetry event; the FireOrb counts them.
    if (fire?.action === "block") return new Response(null, { status: 403 });
    const publicUrl = resolvePublicRequestUrl(request);
    const hostTarget = resolveHostTarget(publicUrl);
    if (isOrbsApiPath(publicUrl.pathname) && hostTarget.app === "auth") {
      // Untraced on purpose: see routers/orbs-api.ts.
      return handleOrbsApi(request, publicUrl, createHubContext(env));
    }
    if (publicUrl.pathname === "/mcp" && hostTarget.app === "auth") {
      return handleOrbsMcp(request, createHubContext(env));
    }
    return runHubRequestLog(
      request,
      env,
      (p) => ctx.waitUntil(p),
      async (log) => {
        if (fire)
          log.set({ "fire.rule": fire.rule, "fire.action": fire.action });
        const hub = createHubContext(env);
        const url = resolvePublicRequestUrl(request);
        const routedRequest =
          url.href !== request.url &&
          request.headers.get("Upgrade")?.toLowerCase() !== "websocket"
            ? new Request(url.href, request)
            : request;
        return createEdgeRouter({
          env,
          log,
          onFallback: () => dispatchHostApp(routedRequest, url, hub, log),
        }).fetch(routedRequest);
      },
    );
  },
} satisfies ExportedHandler<HubEnv>;

async function finalizePublicHtmlResponse(
  ctx: HubAppContext,
  response: Response,
  siteId: string,
  options: { optOut: boolean },
): Promise<Response> {
  if (
    !options.optOut &&
    ctx.request.method === "GET" &&
    response.status === 200 &&
    (response.headers.get("Content-Type") ?? "").includes("text/html")
  ) {
    const visitorHash = await computeDailyVisitorHash(
      ctx.request,
      siteId,
      reveal(ctx.hub.secrets.sessionSecret),
    );
    ctx.log.set({
      "event.kind": "pageview",
      "site.id": siteId,
      "http.route": ctx.url.pathname || "/",
      "visitor.hash": visitorHash,
    });
  }
  return injectTelemetryBeacon(response, options);
}

async function dispatchHostApp(
  routedRequest: Request,
  url: URL,
  hub: HubContext,
  log: {
    set(fields: Record<string, string | number | boolean>): void;
    fail(error: unknown): void;
  },
): Promise<Response> {
  const legacy = plowLegacyRedirect(url);
  if (legacy) return legacy;

  const target = resolveHostTarget(url);
  const app = HUB_APPS[target.app];
  const ctx: HubAppContext = {
    request: routedRequest,
    url,
    hub,
    log,
    ...(target.app === "site" ? { siteId: target.siteId as HubSiteId } : {}),
  };

  const siteId =
    typeof app.siteId === "function" ? app.siteId(ctx) : app.siteId;
  log.set({
    "hub.app": app.id,
    ...(siteId ? { "site.id": siteId } : {}),
  });

  const isGetOrHead =
    routedRequest.method === "GET" || routedRequest.method === "HEAD";
  const stripHeadBody = (response: Response) =>
    routedRequest.method === "HEAD"
      ? new Response(null, {
          status: response.status,
          statusText: response.statusText,
          headers: response.headers,
        })
      : response;

  if (isGetOrHead) {
    const getReq =
      routedRequest.method === "HEAD"
        ? new Request(routedRequest.url, {
            method: "GET",
            headers: routedRequest.headers,
          })
        : routedRequest;
    const icon = await serveBrandIcon(
      url.pathname,
      brandIdFor(app.id, siteId),
      (path) => {
        const assetUrl = new URL(url.toString());
        assetUrl.pathname = path;
        return hub.media.fetchStaticAsset(new Request(assetUrl, getReq));
      },
    );
    if (icon) return stripHeadBody(icon);

    const wellKnown = await serveWellKnown({
      url,
      appId: app.id,
      siteId,
      hub,
      request: getReq,
    });
    if (wellKnown) return stripHeadBody(wellKnown);

    const assetPath = app.resolveStaticAsset?.(url.pathname);
    if (assetPath) {
      if (assetPath === url.pathname) {
        return stripHeadBody(await hub.media.fetchStaticAsset(getReq));
      }
      const assetUrl = new URL(url.toString());
      assetUrl.pathname = assetPath;
      return stripHeadBody(
        await hub.media.fetchStaticAsset(new Request(assetUrl, getReq)),
      );
    }
  }

  let res: Response;
  try {
    res = await app.handle(ctx);
    // Remix GET routes return 405 on HEAD by default; re-dispatch as GET and
    // strip the body so uptime monitors and link unfurlers get 200 + headers.
    if (res.status === 405 && routedRequest.method === "HEAD") {
      const getRes = await app.handle({
        ...ctx,
        request: new Request(routedRequest.url, {
          method: "GET",
          headers: routedRequest.headers,
        }),
      });
      res = new Response(null, {
        status: getRes.status,
        statusText: getRes.statusText,
        headers: getRes.headers,
      });
    }
  } catch (error) {
    // Logged as the request's error; the visitor gets a page, not a dropped connection.
    log.fail(error);
    res = new Response("Internal error", { status: 500 });
  }
  if (wantsHtml(routedRequest) && isBareError(res)) {
    const status = res.status === 404 ? 404 : 500;
    res =
      (await app.renderError?.(status, ctx)) ??
      brandedErrorPage(status, brandIdFor(app.id, siteId));
  }
  if (app.telemetry && res.status !== 101) {
    return finalizePublicHtmlResponse(ctx, res, siteId ?? app.id, {
      optOut: app.telemetryOptOut?.(url.pathname) === true,
    });
  }
  return res;
}
