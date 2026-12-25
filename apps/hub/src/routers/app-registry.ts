import { createPublicSiteRouter, createTeaCmsRouter } from "@harrhy/teacms";
import { pageNeedsCrossOriginIsolation } from "@harrhy/teacms/plugins";
import { reveal, type HubContext } from "../context.ts";
import type { HostTarget } from "../env.ts";
import { buildNoteIndex, renderRssFeed } from "../shared/garden.ts";
import { parseHubSiteId, type HubSiteId } from "../shared/sites.ts";
import { sitePageRowToGardenNote } from "../site-adapter.ts";
import {
  renderClaimPage,
  renderCliAuthorizePage,
  renderLoginPage,
} from "../views/auth.tsx";
import { renderGardenNotFound, renderGardenPage } from "../views/garden.tsx";
import { renderHtml } from "../views/html.ts";
import { renderNowPlayingFragment } from "../views/now-playing.tsx";
import { createAuthRouter } from "./auth.ts";
import { handleFourmRequest } from "./fourm/index.ts";
import { createGardenRouter } from "./garden.ts";
import { handleHarbourRequest } from "./harbour/index.ts";
import { handlePlowRequest } from "./plow/index.ts";
import { buildTeaCmsDeps } from "./teacms.ts";
import { handleUiShowcaseRequest } from "./ui-showcase.ts";

export type HostTargetApp = HostTarget["app"];

export interface HubAppContext {
  request: Request;
  url: URL;
  hub: HubContext;
  log: { set(fields: Record<string, string | number | boolean>): void };
  siteId?: HubSiteId; // populated when target.app === "site"
}

export interface HubAppModule {
  readonly id: HostTargetApp;
  /** Optional site.id for telemetry/logging; string or derived from ctx. */
  readonly siteId?: string | ((ctx: HubAppContext) => string);
  /** Map a GET pathname to a static asset pathname to serve from ASSETS, or null to pass through. */
  readonly resolveStaticAsset?: (pathname: string) => string | null;
  /** Whether this app wraps HTML responses with telemetry beacon + pageview logging. */
  readonly telemetry?: boolean;
  /** Opt specific paths out of telemetry beacon/pageview (e.g. /manage, /settings, /tools). */
  readonly telemetryOptOut?: (pathname: string) => boolean;
  handle(ctx: HubAppContext): Promise<Response>;
}

const authApp: HubAppModule = {
  id: "auth",
  telemetry: false,
  handle({ request, hub }) {
    return createAuthRouter({
      getSession: (req) => hub.auth.readSession(req),
      getLocalDomain: () => hub.config.localDomain,
      getSessionSecret: () => reveal(hub.secrets.sessionSecret),
      getCookieDomain: (u) => hub.auth.getCookieDomain(u),
      getDefaultAfterLoginUrl: (u) => hub.auth.buildSubdomainOrigin(u, "cms"),
      isAllowedBounceOrigin: (origin, u) =>
        hub.auth.isAllowedBounceOrigin(origin, u),
      isDevLocalPds: () => hub.config.isDevLocalPds,
      getPdsUrl: () => hub.config.pdsUrl,
      getPdsAdminPassword: () => hub.env.ORBIT_PDS_ADMIN_PASSWORD,
      getOperatorDid: () => hub.config.operatorDid,
      createOAuthClient: (origin) => hub.auth.createOAuthClient(origin),
      createDevSession: (handle, password) =>
        hub.auth.createDevSession(handle, password),
      renderLoginHtml: (p) => renderHtml(renderLoginPage(p)),
      renderClaimHtml: (p) => renderHtml(renderClaimPage(p)),
      renderCliAuthorizeHtml: (p) => renderHtml(renderCliAuthorizePage(p)),
      getAuthKv: () => hub.auth.getKv(),
      getManagingAppDid: () => hub.config.managingAppDid,
      getSpaceHostDid: () => hub.config.spaceHostDid,
      async checkManagedSpaceAccess(skey, repo) {
        const siteId = parseHubSiteId(skey);
        if (!siteId) return null;
        return hub.sites.checkManagedSpaceAccess(siteId, repo);
      },
    }).fetch(request);
  },
};

const cmsApp: HubAppModule = {
  id: "cms",
  telemetry: false,
  handle({ request, hub }) {
    return createTeaCmsRouter(buildTeaCmsDeps(hub)).fetch(request);
  },
};

const uiApp: HubAppModule = {
  id: "ui",
  resolveStaticAsset: (p) => (p.startsWith("/assets/") ? p : null),
  telemetry: false,
  handle({ request }) {
    return handleUiShowcaseRequest(request);
  },
};

const harbourApp: HubAppModule = {
  id: "harbour",
  siteId: "siliconharbour",
  resolveStaticAsset: (p) =>
    p === "/siliconharbour.svg" || p.startsWith("/assets/") ? p : null,
  telemetry: true,
  telemetryOptOut: (p) => p === "/manage" || p.startsWith("/manage/"),
  handle({ request, hub }) {
    return handleHarbourRequest(request, hub.env, (req) =>
      hub.auth.readSession(req),
    );
  },
};

const plowApp: HubAppModule = {
  id: "plow",
  siteId: "plow",
  resolveStaticAsset: (p) => (p.startsWith("/assets/") ? p : null),
  telemetry: true,
  telemetryOptOut: (p) => p === "/manage" || p.startsWith("/manage/"),
  handle({ request, hub }) {
    return handlePlowRequest(request, hub.env, (req) =>
      hub.auth.readSession(req),
    );
  },
};

const fourmApp: HubAppModule = {
  id: "fourm",
  siteId: "fourm",
  resolveStaticAsset: (p) =>
    p === "/sw.js"
      ? "/fourm/static/sw.js"
      : p.startsWith("/static/")
        ? "/fourm" + p
        : null,
  telemetry: true,
  telemetryOptOut: (p) => p.startsWith("/settings") || p.startsWith("/admin"),
  handle({ request, hub }) {
    return handleFourmRequest(request, hub.env, (req) =>
      hub.auth.readSession(req),
    );
  },
};

const siteApp: HubAppModule = {
  id: "site",
  siteId: (ctx) => ctx.siteId!,
  telemetry: true,
  handle(ctx) {
    return createPublicSiteRouter(ctx.siteId!, buildTeaCmsDeps(ctx.hub)).fetch(
      ctx.request,
    );
  },
};

const gardenApp: HubAppModule = {
  id: "garden",
  siteId: "jack",
  telemetry: true,
  telemetryOptOut: (p) => p.startsWith("/tools/"),
  handle({ request, hub }) {
    return createGardenRouter({
      getSession: (req) => hub.auth.readSession(req),
      getSessionSecret: () => reveal(hub.secrets.sessionSecret),
      getAuthOrigin: (u) => hub.auth.buildSubdomainOrigin(u, "auth"),
      getLastFmApiKey: () =>
        hub.secrets.lastFmApiKey ? reveal(hub.secrets.lastFmApiKey) : undefined,
      listGardenNotes: async () =>
        (await hub.sites.getViews("jack")).pages.map(sitePageRowToGardenNote),
      canViewPrivate: (session) => hub.sites.canAccess(session, "jack"),
      renderGardenPageHtml: async (p) => {
        const res = await renderHtml(renderGardenPage(p));
        const plugins = await hub.plugins.getEnabled("jack");
        if (pageNeedsCrossOriginIsolation(p.note.content, plugins)) {
          res.headers.set("Cross-Origin-Opener-Policy", "same-origin");
          res.headers.set("Cross-Origin-Embedder-Policy", "require-corp");
        }
        return res;
      },
      renderGardenNotFoundHtml: (p) => renderHtml(renderGardenNotFound(p), 404),
      renderRssXml: (notes, source, origin) =>
        renderRssFeed(notes, source, origin),
      renderNowPlayingFragment,
      resolveNote: (notes, targetId) => {
        const index = buildNoteIndex(notes);
        return (
          index.byRouteId.get(targetId) ?? notes.find((n) => n.rkey === targetId)
        );
      },
      async serveGardenAsset(req, name) {
        const staticRes = await hub.media.fetchStaticAsset(req);
        if (staticRes.status !== 404) return staticRes;
        return hub.media.serveR2Asset("jack", name);
      },
      handlePublicPluginRequest: (p) =>
        buildTeaCmsDeps(hub).handlePublicPluginRequest!({
          ...p,
          siteId: "jack",
        }),
    }).fetch(request);
  },
};

export const HUB_APPS: Record<HostTargetApp, HubAppModule> = {
  auth: authApp,
  cms: cmsApp,
  ui: uiApp,
  harbour: harbourApp,
  plow: plowApp,
  fourm: fourmApp,
  site: siteApp,
  garden: gardenApp,
};
