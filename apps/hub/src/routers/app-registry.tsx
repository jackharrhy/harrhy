import { PlowMessagePage } from "../views/plow/shell.tsx";
import { HarbourErrorPage } from "../views/harbour/error.tsx";
import { createPublicSiteRouter, createTeaCmsRouter } from "@harrhy/teacms";
import { pageNeedsCrossOriginIsolation } from "@harrhy/teacms/plugins";
import { brandHref, siteBrand, type SiteBrandId } from "../brand.ts";
import { reveal, type HubContext } from "../context.ts";
import {
  getFourmOrbStub,
  getHarbourOrbStub,
  getListsOrbStub,
  getPlowOrbStub,
} from "../env.ts";
import {
  getAuthStoreStub,
  getSluggersDirectoryOrbStub,
  getSluggersOrbStub,
} from "../orb-bindings.gen.ts";
import type { HostTarget } from "../host-routing.ts";
import { buildNoteIndex, renderRssFeed } from "../shared/garden.ts";
import {
  KNOWN_SITE_IDS,
  parseHubSiteId,
  type HubSiteId,
} from "../shared/sites.ts";
import { sitePageRowToGardenNote } from "../site-adapter.ts";
import {
  AccountHomePage,
  AuthErrorPage,
  AuthManageAccountsPage,
  ClaimPage,
  CliAuthorizePage,
  LoginPage,
  OAuthAuthorizePage,
  ResetPasswordPage,
  type AuthServiceItem,
} from "../views/auth.tsx";
import { GardenNotFound, GardenPage } from "../views/garden.tsx";
import { renderHtml } from "../views/html.ts";
import { renderNowPlayingFragment } from "../views/now-playing.tsx";
import { handleComputerRequest } from "./computer.tsx";
import { createAuthRouter } from "./auth.ts";
import { handleApiRequest } from "./api.tsx";
import { handleArtbinRequest, renderArtbinErrorPage } from "./artbin/index.tsx";
import { handleFourmRequest, renderFourmErrorPage } from "./fourm/index.ts";
import { createGardenRouter } from "./garden.ts";
import { handleHarbourRequest } from "./harbour/index.ts";
import { handleListsRequest } from "./lists/index.ts";
import { handleMapRequest } from "./map.tsx";
import { handlePlowRequest } from "./plow/index.ts";
import { handleRefRequest } from "./ref.tsx";
import { createSluggersRouter } from "./sluggers.tsx";
import { buildTeaCmsDeps } from "./teacms.tsx";
import { handleUiShowcaseRequest } from "./ui-showcase.tsx";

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
  telemetry: false,
  renderError: (status) =>
    renderHtml(<AuthErrorPage status={status} />, status),
  handle({ request, hub }) {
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
      getOidcSigningJwk: () => hub.env.OIDC_SIGNING_JWK,
      getOperatorDid: () => hub.config.operatorDid,
      createOAuthClient: (origin) => hub.auth.createOAuthClient(origin),
      createDevSession: (handle, password) =>
        hub.auth.createDevSession(handle, password),
      renderLoginHtml: (p) => renderHtml(<LoginPage {...p} />),
      renderClaimHtml: (p) => renderHtml(<ClaimPage {...p} />),
      renderCliAuthorizeHtml: (p) => renderHtml(<CliAuthorizePage {...p} />),
      renderOAuthAuthorizeHtml: (p) =>
        renderHtml(<OAuthAuthorizePage {...p} />),
      renderManageAccountsHtml: (p) =>
        renderHtml(<AuthManageAccountsPage {...p} />),
      renderResetPasswordHtml: (p) => renderHtml(<ResetPasswordPage {...p} />),
      authAdminOrb: {
        listAccounts: () => getAuthStoreStub(hub.env).listAccounts(),
        provisionAccount: (input, createdByDid) =>
          getAuthStoreStub(hub.env).provisionAccount(input, createdByDid),
        createPasswordResetLink: (input, createdByDid) =>
          getAuthStoreStub(hub.env).createPasswordResetLink(
            input,
            createdByDid,
          ),
        lookupPasswordReset: (token) =>
          getAuthStoreStub(hub.env).lookupPasswordReset(token),
        completePasswordReset: (input) =>
          getAuthStoreStub(hub.env).completePasswordReset(input),
      },
      async renderAccountHomeHtml({ session, url }) {
        const isOperator = Boolean(
          hub.config.operatorDid && session.did === hub.config.operatorDid,
        );
        const services: AuthServiceItem[] = [];
        const addBrandedService = (
          brandId: SiteBrandId,
          badge: string,
          options?: { description?: string; manage?: boolean },
        ) => {
          const brand = siteBrand(brandId);
          services.push({
            name: brand.label,
            emoji: brand.emoji,
            color: brand.color,
            description: options?.description ?? brand.description ?? "",
            href: brandHref(brandId, url, { manage: options?.manage }),
            badge,
          });
        };

        const [siteChecks, harbourCaps, plowCaps, listsCaps, fourmMember] =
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
            !isOperator && hub.env.FOURM_ORBS
              ? getFourmOrbStub(hub.env)
                  .invoke("resolveMemberByDid", [session.did], session.did)
                  .then((res): { is_admin?: number } | null =>
                    res.ok && "value" in res
                      ? (res.value as { is_admin?: number } | null)
                      : null,
                  )
                  .catch(() => null)
              : Promise.resolve(null),
          ]);

        const accessibleSites = siteChecks
          .filter((s) => s.allowed)
          .map((s) => s.siteId);
        if (accessibleSites.length > 0) {
          addBrandedService("app:cms", isOperator ? "Operator" : "Editor", {
            description: `Manage sites: ${accessibleSites.join(", ")}`,
          });
        }
        if (accessibleSites.includes("jack")) {
          addBrandedService("hub:ref", isOperator ? "Operator" : "Editor");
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
          addBrandedService(
            "hub:siliconharbour",
            isOperator || harbourCaps?.isSuperadmin
              ? "Admin"
              : harbourCaps?.canManageJobs
                ? "Moderator"
                : "Portal",
            { manage: true },
          );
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
          addBrandedService("hub:plow", "Admin", { manage: true });
        }

        const hasListsAccess = isOperator || Boolean(listsCaps?.canManageAny);
        if (hasListsAccess) {
          addBrandedService(
            "hub:lists",
            isOperator || listsCaps?.isSuperadmin ? "Admin" : "Manager",
            { manage: true },
          );
        }

        const hasFourmAccess = isOperator || Boolean(fourmMember);
        if (hasFourmAccess) {
          addBrandedService(
            "hub:fourm",
            isOperator || fourmMember?.is_admin ? "Admin" : "Member",
          );
        }

        if (isOperator) {
          addBrandedService("hub:sluggers", "Operator");
          addBrandedService("hub:artbin", "Operator");
          addBrandedService("infra", "Operator");
        }

        return renderHtml(
          <AccountHomePage
            handle={session.handle}
            did={session.did}
            isOperator={isOperator}
            services={services}
            requestUrl={url.href}
          />,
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
  telemetry: false,
  async handle({ request, hub }) {
    const session = await hub.auth.readSession(request);
    const isOperator = Boolean(
      hub.config.operatorDid && session?.did === hub.config.operatorDid,
    );
    return handleUiShowcaseRequest(request, { isOperator });
  },
};

const harbourApp: HubAppModule = {
  id: "harbour",
  siteId: "siliconharbour",
  telemetry: true,
  telemetryOptOut: (p) => p === "/manage" || p.startsWith("/manage/"),
  renderError: (status) =>
    renderHtml(<HarbourErrorPage status={status} />, status),
  handle({ request, hub }) {
    return handleHarbourRequest(request, hub.env, (req) =>
      hub.auth.readSession(req),
    );
  },
};

const plowApp: HubAppModule = {
  id: "plow",
  siteId: "plow",
  telemetry: true,
  telemetryOptOut: (p) => p === "/manage" || p.startsWith("/manage/"),
  renderError: (status) =>
    renderHtml(
      status === 404 ? (
        <PlowMessagePage
          title="Page not found"
          body="There's nothing at this address. The map is the place to be."
        />
      ) : (
        <PlowMessagePage
          title="Something went wrong"
          body="The tracker hit an error loading this page. Try again in a moment."
        />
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
        const res = await renderHtml(<GardenPage {...p} />);
        const plugins = await hub.plugins.getEnabled("jack");
        if (pageNeedsCrossOriginIsolation(p.note.content, plugins)) {
          res.headers.set("Cross-Origin-Opener-Policy", "same-origin");
          res.headers.set("Cross-Origin-Embedder-Policy", "require-corp");
        }
        return res;
      },
      renderGardenNotFoundHtml: (p) =>
        renderHtml(<GardenNotFound {...p} />, 404),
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

const artbinApp: HubAppModule = {
  id: "artbin",
  siteId: "artbin",
  telemetry: true,
  renderError: (status, { request, hub }) =>
    renderArtbinErrorPage(request, hub, status),
  handle({ request, hub }) {
    return handleArtbinRequest(request, hub);
  },
};

const apiApp: HubAppModule = {
  id: "api",
  telemetry: true,
  handle({ request, hub }) {
    return handleApiRequest(request, hub.env);
  },
};

const mapApp: HubAppModule = {
  id: "map",
  telemetry: true,
  handle({ request, hub }) {
    return handleMapRequest(request, hub.env);
  },
};

const refApp: HubAppModule = {
  id: "ref",
  siteId: "ref",
  telemetry: false,
  handle({ request, url, hub }) {
    const teaCmsDeps = buildTeaCmsDeps(hub);
    return handleRefRequest(request, url, hub, async (file, folder) => {
      const session = await hub.auth.readSession(request);
      if (!session?.did) {
        return { ok: false, status: 401, error: "Authentication required." };
      }
      const out = await teaCmsDeps.uploadSiteAssetToR2(
        "jack",
        session,
        file,
        folder,
      );
      if (!out.ok) {
        return { ok: false, status: out.status, error: out.error };
      }
      const uploaded = out.asset as {
        name: string;
        url: string;
        size: number;
      };
      return {
        ok: true,
        status: 200,
        asset: {
          name: uploaded.name,
          url: uploaded.url,
          mimeType: file.type || "application/octet-stream",
          sizeBytes: uploaded.size,
        },
      };
    });
  },
};

const sluggersApp: HubAppModule = {
  id: "sluggers",
  siteId: "sluggers",
  telemetry: true,
  handle({ request, url, hub }) {
    const dir = getSluggersDirectoryOrbStub(hub.env);
    const router = createSluggersRouter({
      directory: {
        listPublicLeagues: () => dir.listPublicLeagues(),
        listAllLeagues: () => dir.listAllLeagues(),
        listLeaguesForDid: (did) => dir.listLeaguesForDid(did),
        getLeague: (slug) => dir.getLeague(slug),
        canViewLeague: (slug, did) => dir.canViewLeague(slug, did),
        getRole: (slug, did) => dir.getRole(slug, did),
        listLeagueMembers: (slug) => dir.listLeagueMembers(slug),
        listLeagueInvites: (slug) => dir.listLeagueInvites(slug),
        createLeague: (input, actorDid) => dir.createLeague(input, actorDid),
        updateLeagueSettings: (slug, input, actorDid) =>
          dir.updateLeagueSettings(slug, input, actorDid),
        createInvite: (input, actorDid) => dir.createInvite(input, actorDid),
        inspectInvite: (code) => dir.inspectInvite(code),
        claimInvite: (code, actorDid, actorHandle) =>
          dir.claimInvite(code, actorDid, actorHandle),
        isAppAdmin: (did) => dir.isAppAdmin(did),
        listSluggersAppAdmins: () => dir.listSluggersAppAdmins(),
        grantSluggersAppAdmin: (targetDid, actorDid) =>
          dir.grantSluggersAppAdmin(targetDid, actorDid),
        revokeSluggersAppAdmin: (targetDid, actorDid) =>
          dir.revokeSluggersAppAdmin(targetDid, actorDid),
        syncLeagueSeasonSummary: (slug, summary) =>
          dir.syncLeagueSeasonSummary(slug, summary),
      },
      getViewer: async (req) => {
        const session = await hub.auth.readSession(req);
        if (!session?.did) return null;
        return {
          did: session.did,
          handle: session.handle,
          isOperator: Boolean(
            hub.config.operatorDid && session.did === hub.config.operatorDid,
          ),
        };
      },
      buildLoginHref: (_req, nextPath) => {
        const returnTo = `${url.origin}${nextPath}`;
        return `${hub.auth.buildSubdomainOrigin(url, "auth")}/bounce?next=${encodeURIComponent(returnTo)}`;
      },
      getSessionSecret: () => reveal(hub.secrets.sessionSecret),
      readArchive: (slug) => getSluggersOrbStub(hub.env, slug).readArchive(),
      invokeLeagueOp: (slug, op, params, principal) =>
        getSluggersOrbStub(hub.env, slug).invokeOrb(op, params, principal),
      updateLeagueMeta: (slug, input) =>
        getSluggersOrbStub(hub.env, slug).updateLeagueMeta(input),
      readAsset: async (key) => {
        const obj = await hub.env.SLUGGERS_BUCKET?.get(key);
        if (!obj) return null;
        const ext = key.slice(key.lastIndexOf(".")).toLowerCase();
        const fallbackType =
          ext === ".otf"
            ? "font/otf"
            : ext === ".webp"
              ? "image/webp"
              : ext === ".jpg" || ext === ".jpeg"
                ? "image/jpeg"
                : ext === ".svg"
                  ? "image/svg+xml"
                  : "image/png";
        return {
          body: obj.body,
          contentType: obj.httpMetadata?.contentType ?? fallbackType,
        };
      },
    });
    return router.fetch(request);
  },
};

export const HUB_APPS: Record<HostTargetApp, HubAppModule> = {
  api: apiApp,
  artbin: artbinApp,
  auth: authApp,
  cms: cmsApp,
  computer: {
    id: "computer",
    handle: (ctx) => handleComputerRequest("computer", ctx),
  },
  world: { id: "world", handle: (ctx) => handleComputerRequest("world", ctx) },
  ui: uiApp,
  harbour: harbourApp,
  plow: plowApp,
  map: mapApp,
  ref: refApp,
  sluggers: sluggersApp,
  lists: listsApp,
  fourm: fourmApp,
  site: siteApp,
  garden: gardenApp,
};
