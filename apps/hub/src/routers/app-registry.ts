import { renderPlowMessagePage } from "../views/plow/shell.tsx";
import { renderHarbourErrorPage } from "../views/harbour/error.tsx";
import { createPublicSiteRouter, createTeaCmsRouter } from "@harrhy/teacms";
import { pageNeedsCrossOriginIsolation } from "@harrhy/teacms/plugins";
import { reveal, type HubContext } from "../context.ts";
import {
  getHarbourOrbStub,
  getListsOrbStub,
  getPlowOrbStub,
  type HostTarget,
} from "../env.ts";
import { buildNoteIndex, renderRssFeed } from "../shared/garden.ts";
import {
  KNOWN_SITE_IDS,
  parseHubSiteId,
  type HubSiteId,
} from "../shared/sites.ts";
import { sitePageRowToGardenNote } from "../site-adapter.ts";
import {
  renderAccountHomePage,
  renderClaimPage,
  renderCliAuthorizePage,
  renderLoginPage,
  type AuthServiceItem,
  renderAuthErrorPage,
} from "../views/auth.tsx";
import { renderGardenNotFound, renderGardenPage } from "../views/garden.tsx";
import { renderHtml } from "../views/html.ts";
import { renderNowPlayingFragment } from "../views/now-playing.tsx";
import { createAuthRouter } from "./auth.ts";
import { handleFireApi } from "./fire.ts";
import { handleFourmRequest, renderFourmErrorPage } from "./fourm/index.ts";
import { createGardenRouter } from "./garden.ts";
import { handleHarbourRequest } from "./harbour/index.ts";
import { handleListsRequest } from "./lists/index.ts";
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
  /** Draw this app's own 404/500 page for browsers; default is the branded one. */
  readonly renderError?: (
    status: 404 | 500,
    ctx: HubAppContext,
  ) => Response | Promise<Response>;
}

const authApp: HubAppModule = {
  id: "auth",
  resolveStaticAsset: (p) => (p.startsWith("/assets/") ? p : null),
  telemetry: false,
  renderError: (status) => renderHtml(renderAuthErrorPage(status), status),
  handle({ request, url: requestUrl, hub }) {
    if (
      requestUrl.pathname === "/api/fire" ||
      requestUrl.pathname.startsWith("/api/fire/")
    ) {
      return handleFireApi(request, requestUrl, hub);
    }
    return createAuthRouter({
      getSession: (req) => hub.auth.readSession(req),
      getLocalDomain: () => hub.config.localDomain,
      getSessionSecret: () => reveal(hub.secrets.sessionSecret),
      getCookieDomain: (u) => hub.auth.getCookieDomain(u),
      getDefaultAfterLoginUrl: (u) => `${u.origin}/`,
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
      async renderAccountHomeHtml({ session, url }) {
        const isOperator = Boolean(
          hub.config.operatorDid && session.did === hub.config.operatorDid,
        );
        const isLocal = url.hostname.endsWith(".localhost");
        const services: AuthServiceItem[] = [];

        const [siteChecks, harbourCaps, plowCaps, listsCaps] =
          await Promise.all([
            Promise.all(
              KNOWN_SITE_IDS.map(async (siteId) => ({
                siteId,
                allowed:
                  isOperator || (await hub.sites.canAccess(session, siteId)),
              })),
            ),
            getHarbourOrbStub(hub.env)
              .getActorCapabilities(session.did)
              .catch(() => null),
            getPlowOrbStub(hub.env)
              .capabilities(session.did)
              .catch(() => null),
            hub.env.LISTS_ORBS
              ? getListsOrbStub(hub.env)
                  .capabilities(session.did)
                  .catch(() => null)
              : Promise.resolve(null),
          ]);

        const accessibleSites = siteChecks
          .filter((s) => s.allowed)
          .map((s) => s.siteId);
        if (accessibleSites.length > 0) {
          services.push({
            name: "TeaCMS",
            description: `Manage sites: ${accessibleSites.join(", ")}`,
            href: hub.auth.buildSubdomainOrigin(url, "teacms"),
            badge: isOperator ? "Operator" : "Editor",
          });
        }

        const hasHarbourAccess =
          isOperator ||
          Boolean(
            harbourCaps &&
            (harbourCaps.isSuperadmin ||
              harbourCaps.canManageJobs ||
              harbourCaps.canManageEntities ||
              harbourCaps.canManageEvents ||
              harbourCaps.canManageNews ||
              harbourCaps.managedEntityIds.length > 0),
          );
        if (hasHarbourAccess) {
          const harbourOrigin = isLocal
            ? `${url.protocol}//siliconharbour.localhost${url.port ? `:${url.port}` : ""}`
            : "https://siliconharbour.dev";
          services.push({
            name: "Silicon Harbour",
            description: "Directory, jobs, events, and moderation portal",
            href: `${harbourOrigin}/manage`,
            badge:
              isOperator || harbourCaps?.isSuperadmin
                ? "Admin"
                : harbourCaps?.canManageJobs
                  ? "Moderator"
                  : "Portal",
          });
        }

        const hasPlowAccess =
          isOperator ||
          Boolean(
            plowCaps &&
            (plowCaps.isSuperadmin ||
              plowCaps.manageSubscribers ||
              plowCaps.sendCampaigns),
          );
        if (hasPlowAccess) {
          services.push({
            name: "Where the Plow",
            description: "Feeds, campaigns, subscribers, and live operations",
            href: `${hub.auth.buildSubdomainOrigin(url, "plow")}/manage`,
            badge: "Admin",
          });
        }

        const hasListsAccess = isOperator || Boolean(listsCaps?.canManageAny);
        if (hasListsAccess) {
          services.push({
            name: "Lists",
            description: "Mailing lists, subscribers, and Nightmail campaigns",
            href: `${hub.auth.buildSubdomainOrigin(url, "lists")}/manage`,
            badge: isOperator || listsCaps?.isSuperadmin ? "Admin" : "Manager",
          });
        }

        services.push({
          name: "4orm",
          description: "Community forum, member pages, and chat",
          href: hub.auth.buildSubdomainOrigin(url, "4orm"),
          badge: isOperator ? "Admin" : "Member",
        });

        if (isOperator) {
          services.push({
            name: "Telemetry",
            description: "Traces, logs, and site analytics",
            href: hub.auth.buildSubdomainOrigin(url, "telemetry"),
            badge: "Operator",
          });
        }

        return renderHtml(
          renderAccountHomePage({
            handle: session.handle,
            did: session.did,
            isOperator,
            services,
          }),
        );
      },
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
  renderError: (status) => renderHtml(renderHarbourErrorPage(status), status),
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
  renderError: (status) =>
    renderHtml(
      renderPlowMessagePage(
        status === 404
          ? {
              title: "Page not found",
              body: "There's nothing at this address. The map is the place to be.",
            }
          : {
              title: "Something went wrong",
              body: "The tracker hit an error loading this page. Try again in a moment.",
            },
      ),
      status,
    ),
  handle({ request, hub }) {
    return handlePlowRequest(request, hub.env, (req) =>
      hub.auth.readSession(req),
    );
  },
};

const listsApp: HubAppModule = {
  id: "lists",
  siteId: "lists",
  resolveStaticAsset: (p) => (p.startsWith("/assets/") ? p : null),
  telemetry: true,
  telemetryOptOut: (p) => p === "/manage" || p.startsWith("/manage/"),
  handle({ request, hub }) {
    return handleListsRequest(request, hub.env, (req) =>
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
        : p.startsWith("/assets/")
          ? p
          : null,
  telemetry: true,
  telemetryOptOut: (p) => p.startsWith("/settings") || p.startsWith("/admin"),
  renderError: (status, { request, hub }) =>
    renderFourmErrorPage(request, hub.env, status),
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
          index.byRouteId.get(targetId) ??
          notes.find((n) => n.rkey === targetId)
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
  lists: listsApp,
  fourm: fourmApp,
  site: siteApp,
  garden: gardenApp,
};
