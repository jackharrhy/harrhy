import { timingSafeEqualString } from "./legacy-password.ts";
import { currentLog } from "@harrhy/logger";
import {
  createPublicSiteRouter,
  createTeaCmsRouter,
  type SiteId,
  type TeaCmsRouterDeps,
} from "@harrhy/teacms";
import {
  pageNeedsCrossOriginIsolation,
  type SitePluginDefinition,
} from "@harrhy/teacms/plugins";
import { createAuthRouter } from "./routers/auth.ts";
import { handleFourmRequest } from "./routers/fourm.tsx";
import { createEdgeRouter } from "./routers/edge.ts";
import { createGardenRouter } from "./routers/garden.ts";
import { handleHarbourRequest } from "./routers/harbour.ts";
import { handlePlowRequest } from "./routers/plow.ts";
import { handleUiShowcaseRequest } from "./routers/ui-showcase.ts";
import {
  renderClaimPage,
  renderCliAuthorizePage,
  renderLoginPage,
} from "./views/auth.tsx";
import { renderGardenNotFound, renderGardenPage } from "./views/garden.tsx";
import { renderHtml } from "./views/html.ts";
import { renderNowPlayingFragment } from "./views/now-playing.tsx";
import {
  renderSitePreviewHtml,
  renderStandaloneSitePage,
} from "./views/standalone-site.tsx";
import { renderTeaCmsAssets } from "./views/teacms-assets.tsx";
import type { TeaCmsPluginTabItem } from "./views/teacms-chrome.tsx";
import { renderTeaCmsEditor } from "./views/teacms-editor.tsx";
import { renderTeaCmsPluginPage } from "./views/teacms-plugins.tsx";
import {
  buildNoteIndex,
  canonicalRouteId,
  renderRssFeed,
} from "./shared/garden.ts";
import {
  computeDailyVisitorHash,
  fetchSiteAnalyticsFromTelemetry,
  injectTelemetryBeacon,
} from "./telemetry-enrichment.ts";
import {
  getSiteKit,
  KNOWN_SITE_IDS,
  parseHubSiteId,
  type HubSiteId,
  type SiteChrome,
} from "./shared/sites.ts";
import { AuthStoreOrbObject } from "./orbs/auth-store-orb.ts";
import { FourmOrbObject } from "./orbs/fourm-orb.ts";
import { HarbourOrbObject } from "./orbs/harbour-orb.ts";
import {
  PlowCameraOrbObject,
  PlowOrbObject,
  PlowSourceOrbObject,
} from "./orbs/plow-orb.ts";
import { PlowClosuresOrbObject } from "./orbs/plow-closures-orb.ts";
import { PlowPowerOrbObject } from "./orbs/plow-power-orb.ts";
import { PlowTransitOrbObject } from "./orbs/plow-transit-orb.ts";
import { PlowStreetsOrbObject } from "./orbs/plow-streets-orb.ts";
import { PlowWeatherOrbObject } from "./orbs/plow-weather-orb.ts";
import { PluginOrbObject } from "./orbs/plugin-orb.ts";
import { SiteOrbObject } from "./orbs/site-orb.ts";
import { type GuestbookEntryRow } from "./plugins/registry.tsx";
import { createHubContext, reveal, type HubContext } from "./context.ts";
import {
  plowLegacyRedirect,
  resolveHostTarget,
  resolvePublicRequestUrl,
  type HubEnv,
} from "./env.ts";
import { runHubRequestLog, warnCurrentLog } from "./logging.ts";
import {
  buildSiteAssetUrl,
  kindFromName,
  sanitizeAssetPath,
  sitePageRowToGardenNote,
} from "./site-adapter.ts";

export {
  AuthStoreOrbObject,
  FourmOrbObject,
  HarbourOrbObject,
  PlowCameraOrbObject,
  PlowOrbObject,
  PlowClosuresOrbObject,
  PlowPowerOrbObject,
  PlowSourceOrbObject,
  PlowStreetsOrbObject,
  PlowTransitOrbObject,
  PlowWeatherOrbObject,
  PluginOrbObject,
  SiteOrbObject,
};

async function loadPluginTabItems(
  hub: HubContext,
  siteId: SiteId,
  plugins: readonly SitePluginDefinition[],
): Promise<TeaCmsPluginTabItem[]> {
  const items: TeaCmsPluginTabItem[] = [];
  for (const plugin of plugins) {
    const orb = plugin.orb
      ? hub.plugins.getClient(siteId, plugin.id)
      : undefined;
    for (const tab of plugin.cms?.tabs ?? []) {
      const badge = tab.badge ? await tab.badge({ siteId, orb }) : null;
      items.push({
        pluginId: plugin.id,
        tabId: tab.id,
        label: tab.label,
        badge,
      });
    }
  }
  return items;
}

function buildTeaCmsDeps(hub: HubContext): TeaCmsRouterDeps {
  const deps: TeaCmsRouterDeps = {
    knownSiteIds: KNOWN_SITE_IDS,
    defaultSiteId: "jack",
    getSession: (req) => hub.auth.readSession(req),
    getAuthOrigin: (url) => hub.auth.buildSubdomainOrigin(url, "auth"),
    getSitePublicOrigin: (url, siteId) =>
      hub.auth.buildSubdomainOrigin(url, siteId),
    getLocalDomain: () => hub.config.localDomain,
    getSessionSecret: () => reveal(hub.secrets.sessionSecret),
    isDevLocalPds: () => hub.config.isDevLocalPds,
    verifyAdminImportBearer(request) {
      const expected = hub.env.ORBIT_PDS_ADMIN_PASSWORD?.trim();
      if (!expected) return false;
      const auth = request.headers.get("Authorization") ?? "";
      const provided = auth.startsWith("Bearer ")
        ? auth.slice("Bearer ".length).trim()
        : "";
      return Boolean(provided && timingSafeEqualString(provided, expected));
    },
    isOperator: (session) =>
      Boolean(hub.config.operatorDid && session.did === hub.config.operatorDid),
    canAccessSite: (session, siteId) => {
      currentLog()?.set({ "site.id": siteId });
      return hub.sites.canAccess(session, siteId);
    },
    async getAccessibleSiteIds(session) {
      if (hub.config.operatorDid && session.did === hub.config.operatorDid) {
        return [...KNOWN_SITE_IDS];
      }
      const checks = await Promise.all(
        KNOWN_SITE_IDS.map(async (id) =>
          (await hub.sites.canAccess(session, id)) ? id : null,
        ),
      );
      return checks.filter((id): id is HubSiteId => id !== null);
    },
    canonicalRouteId,
    listSitePages: async (siteId) => (await hub.sites.getViews(siteId)).pages,
    getSiteChrome: (siteId) => hub.sites.getChrome(siteId),
    getSiteStats: (siteId, origin) => hub.sites.getStorageStats(siteId, origin),
    connectSiteWs: (siteId, session, request) =>
      hub.sites.connectWs(siteId, session, request),
    async uploadSiteAssetToR2(siteId, session, file, folder) {
      currentLog()?.set({ "site.id": siteId });
      const stats = await hub.sites.getStorageStats(siteId, "http://localhost");
      if (stats.totalBytes + file.size > stats.quotaBytes) {
        return {
          ok: false,
          status: 413,
          error: `Upload (${Math.ceil(file.size / 1024)} KB) exceeds site storage limit (${Math.round(stats.quotaBytes / (1024 * 1024))} MB).`,
        };
      }
      const rawPath = folder ? `${folder}/${file.name}` : file.name;
      const safeName = sanitizeAssetPath(rawPath) || "asset";
      const r2Key = hub.media.mediaKey(siteId, safeName);
      const bucket = hub.media.getBucket(siteId);
      await bucket.put(r2Key, await file.arrayBuffer(), {
        httpMetadata: { contentType: file.type || "application/octet-stream" },
      });
      const uploadedAt = new Date().toISOString();
      const rpc = await hub.sites.callRpc(
        siteId,
        { did: session.did, handle: session.handle },
        "registerAsset",
        {
          name: safeName,
          mimeType: file.type || "application/octet-stream",
          sizeBytes: file.size,
          r2Key,
          uploadedAt,
        },
      );
      if (!rpc.ok) {
        await bucket.delete(r2Key).catch((err) => {
          warnCurrentLog("asset.rollback_delete_failed", err, {
            "site.id": siteId,
            "r2.key": r2Key,
          });
        });
        return {
          ok: false,
          status: rpc.status,
          error: rpc.error ?? "Upload failed",
        };
      }
      const url = buildSiteAssetUrl(siteId, safeName);
      return {
        ok: true,
        asset: {
          name: safeName,
          size: file.size,
          kind: kindFromName(safeName),
          url,
          source: "uploaded",
        },
      };
    },
    async devImportSite(siteId, body) {
      currentLog()?.set({ "site.id": siteId });
      if (!hub.config.operatorDid) {
        throw new Error("Operator DID not configured");
      }
      const operatorActor = {
        did: hub.config.operatorDid,
        handle: `jack.${hub.config.localDomain}`,
      };
      const bucket = hub.media.getBucket(siteId);
      if (body.chrome) {
        await hub.sites.callRpc(siteId, operatorActor, "setSetting", {
          key: "chrome_json",
          value: JSON.stringify(body.chrome),
        });
      }
      if (body.replaceAssets) {
        const cleared = await hub.sites.callRpc(
          siteId,
          operatorActor,
          "clearAssets",
          {},
        );
        const oldKeys =
          (cleared.result as { r2Keys?: string[] } | undefined)?.r2Keys ?? [];
        for (const k of oldKeys) {
          await bucket.delete(k);
        }
      }
      for (const asset of body.assets ?? []) {
        if (!asset.name || !asset.base64) continue;
        const safeName = sanitizeAssetPath(asset.name);
        if (!safeName) continue;
        const binary = atob(asset.base64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) {
          bytes[i] = binary.charCodeAt(i);
        }
        const contentType = asset.contentType || "application/octet-stream";
        const r2Key = hub.media.mediaKey(siteId, safeName);
        await bucket.put(r2Key, bytes, {
          httpMetadata: { contentType },
        });
        await hub.sites.callRpc(siteId, operatorActor, "registerAsset", {
          name: safeName,
          mimeType: contentType,
          sizeBytes: bytes.byteLength,
          r2Key,
          uploadedAt: new Date().toISOString(),
        });
      }
      if (body.replace) {
        await hub.sites.callRpc(siteId, operatorActor, "clearPages", {});
      }
      let imported = 0;
      for (const entry of body.entries ?? []) {
        if (!entry.rkey || !entry.title) continue;
        await hub.sites.callRpc(siteId, operatorActor, "savePage", {
          rkey: entry.rkey,
          path: entry.path ?? entry.rkey,
          title: entry.title,
          subtitle: entry.subtitle ?? "",
          ogImage: entry.ogImage ?? "",
          customLayout: entry.customLayout ?? "",
          content: entry.content ?? "",
          visibility: "public",
          theme: siteId,
          createdAt: entry.createdAt ?? new Date().toISOString(),
          publishedUri: "",
        });
        imported += 1;
      }
      const operatorSession = {
        ...operatorActor,
        accessJwt: "",
        refreshJwt: "",
        pdsUrl: "",
        isLocal: false,
      };
      for (const board of body.refBoards ?? []) {
        if (!board.title || !board.canvas) continue;
        const rpc = await hub.plugins
          .getClient(siteId, "ref")
          .callRpc(operatorSession, "importCanvas", {
            boardId: board.boardId,
            title: board.title,
            canvas: board.canvas,
            linkPreviews: board.linkPreviews,
            replace: board.replace ?? true,
          });
        if (!rpc.ok) {
          throw new Error(
            `Ref importCanvas failed for ${board.title}: ${rpc.error ?? rpc.status}`,
          );
        }
        imported += 1;
      }
      return { imported };
    },
    async renderEditorHtml(props) {
      const allNotes = props.pages.map(sitePageRowToGardenNote);
      const index = buildNoteIndex(allNotes);
      const note = index.byRouteId.get(props.routeId);
      const [plugins, themeTokens] = await Promise.all([
        hub.plugins.getEnabled(props.siteId),
        hub.sites.getThemeTokens(props.siteId),
      ]);
      const pluginTabs = await loadPluginTabItems(hub, props.siteId, plugins);
      const pluginComponents = plugins.flatMap((p) => p.components ?? []);
      const pageInspectors = plugins
        .filter((p) => p.cms?.pageInspector)
        .map((p) => ({
          id: p.cms!.pageInspector!.id,
          label: p.cms!.pageInspector!.label,
          text: p.cms!.pageInspector!.render({
            siteId: props.siteId,
            routeId: props.routeId,
          }),
        }));
      return renderHtml(
        renderTeaCmsEditor({
          user: props.user,
          localDomain: props.localDomain,
          site: getSiteKit(props.siteId),
          sites: props.siteIds.map(getSiteKit),
          routeId: props.routeId,
          note,
          allNotes,
          stats: props.stats,
          chrome: props.chrome as SiteChrome | undefined,
          themeTokens,
          origin: props.origin,
          sitePublicOrigin: props.sitePublicOrigin,
          authOrigin: props.authOrigin,
          pluginTabs,
          pluginComponents,
          pageInspectors,
        }),
      );
    },
    async renderAssetsHtml(props) {
      const plugins = await hub.plugins.getEnabled(props.siteId);
      const pluginTabs = await loadPluginTabItems(hub, props.siteId, plugins);
      return renderHtml(
        renderTeaCmsAssets({
          user: props.user,
          isOperator: props.isOperator,
          localDomain: props.localDomain,
          site: getSiteKit(props.siteId),
          sites: props.siteIds.map(getSiteKit),
          allNotes: props.pages.map(sitePageRowToGardenNote),
          stats: props.stats,
          sitePublicOrigin: props.sitePublicOrigin,
          authOrigin: props.authOrigin,
          pluginTabs,
        }),
      );
    },
    async renderPreviewHtml(props) {
      return renderSitePreviewHtml({
        site: getSiteKit(props.siteId),
        path: props.path,
        title: props.title,
        subtitle: props.subtitle,
        content: props.content,
        allNotes: props.pages.map(sitePageRowToGardenNote),
        chrome: props.chrome as SiteChrome | undefined,
        origin: props.origin,
      });
    },
    async renderStandaloneSiteHtml(props) {
      const allNotes = props.pages.map(sitePageRowToGardenNote);
      const index = buildNoteIndex(allNotes);
      const matched =
        index.byRouteId.get(props.routeId) ??
        (props.routeId === "home"
          ? (index.byRouteId.get("about") ?? allNotes[0])
          : undefined);
      if (!matched) return { status: 404 };
      if (matched.visibility === "private" && !props.canViewPrivate) {
        return { status: 403, needsAuth: true };
      }
      const visibleNotes = props.canViewPrivate
        ? allNotes
        : allNotes.filter((n) => n.visibility !== "private");
      const [plugins, themeTokens] = await Promise.all([
        hub.plugins.getEnabled(props.siteId),
        hub.sites.getThemeTokens(props.siteId),
      ]);
      let guestbookEntries: GuestbookEntryRow[] | undefined;
      if (plugins.some((p) => p.id === "guestbook")) {
        const gbViews = await hub.plugins
          .getClient(props.siteId, "guestbook")
          .readViews();
        guestbookEntries = (gbViews.entries as GuestbookEntryRow[]) ?? [];
      }
      const res = await renderHtml(
        renderStandaloneSitePage({
          site: getSiteKit(props.siteId),
          path: matched.path ?? props.routeId,
          title: matched.title,
          content: matched.content,
          allNotes: visibleNotes,
          chrome: props.chrome as SiteChrome | undefined,
          themeTokens,
          linkBase: "",
          searchParams: props.url.searchParams,
          guestbookEntries,
        }),
      );
      if (pageNeedsCrossOriginIsolation(matched.content, plugins)) {
        res.headers.set("Cross-Origin-Opener-Policy", "same-origin");
        res.headers.set("Cross-Origin-Embedder-Policy", "require-corp");
      }
      return { status: 200, response: res };
    },
    async handlePluginAdminTab(props) {
      const plugins = await hub.plugins.getEnabled(props.siteId);
      const plugin = plugins.find((p) => p.id === props.pluginId);
      const tab = plugin?.cms?.tabs?.find((t) => t.id === props.tabId);
      if (!plugin || !tab) {
        return new Response("Plugin tab not found", { status: 404 });
      }
      const orb = plugin.orb
        ? hub.plugins.getClient(props.siteId, plugin.id)
        : undefined;
      const ctx = {
        request: props.request,
        url: props.url,
        siteId: props.siteId,
        siteIds: props.siteIds,
        session: props.session,
        localDomain: props.localDomain,
        sitePublicOrigin: props.sitePublicOrigin,
        authOrigin: props.authOrigin,
        orb,
        fetchSiteAnalytics: (days?: number) =>
          fetchSiteAnalyticsFromTelemetry(hub.env, props.siteId, days),
        uploadSiteAsset: async (file: File, folder?: string) => {
          const out = await deps.uploadSiteAssetToR2(
            props.siteId,
            props.session,
            file,
            folder,
          );
          if (!out.ok) {
            return {
              ok: false,
              status: out.status,
              error: out.error,
            };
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
        },
      };
      if (props.request.method === "POST") {
        if (!tab.handleAction) {
          return new Response("Method not allowed", { status: 405 });
        }
        return tab.handleAction(ctx);
      }
      const fragmentRes = await tab.render(ctx);
      const isFrameReq =
        props.url.searchParams.get("frame") === "1" ||
        props.request.headers.get("X-Remix-Frame") === "cms-main";
      const contentType = fragmentRes.headers.get("Content-Type") ?? "";
      const isHtml = contentType.includes("text/html");
      if (isFrameReq || !fragmentRes.ok || !isHtml) {
        return fragmentRes;
      }
      const fragmentHtml = await fragmentRes.text();
      const [siteViews, stats, pluginTabs] = await Promise.all([
        hub.sites.getViews(props.siteId),
        hub.sites.getStorageStats(props.siteId, props.url.origin),
        loadPluginTabItems(hub, props.siteId, plugins),
      ]);
      const allNotes = siteViews.pages.map(sitePageRowToGardenNote);
      const res = await renderHtml(
        renderTeaCmsPluginPage({
          user: { did: props.session.did, handle: props.session.handle },
          localDomain: props.localDomain,
          site: getSiteKit(props.siteId),
          sites: props.siteIds.map(getSiteKit),
          allNotes,
          stats,
          sitePublicOrigin: props.sitePublicOrigin,
          authOrigin: props.authOrigin,
          pluginTabs,
          pluginKey: `${plugin.id}:${tab.id}`,
          pluginLabel: tab.label,
          slot: tab.slot ?? "main",
          fragmentHtml,
        }),
      );
      if (plugin.components?.some((c) => c.isolated)) {
        res.headers.set("Cross-Origin-Opener-Policy", "same-origin");
        res.headers.set("Cross-Origin-Embedder-Policy", "require-corp");
      }
      return res;
    },
    async handlePublicPluginRequest(props) {
      const plugins = await hub.plugins.getEnabled(props.siteId);
      const plugin = plugins.find((p) => p.id === props.pluginId);
      if (!plugin?.public) {
        return new Response("Plugin not enabled for this site", {
          status: 404,
        });
      }
      const orb = plugin.orb
        ? hub.plugins.getClient(props.siteId, plugin.id)
        : undefined;
      return plugin.public.handleRequest({
        request: props.request,
        url: props.url,
        siteId: props.siteId,
        subpath: props.subpath,
        orb,
        async getRuntimeAsset(key) {
          const obj = await hub.media.getBucket("jack").get(`_runtime/${key}`);
          if (!obj) return null;
          return {
            body: obj.body,
            contentType: obj.httpMetadata?.contentType,
          };
        },
      });
    },
    async serveDefaultSiteAsset(request, name) {
      const staticRes = await hub.media.fetchStaticAsset(request);
      if (staticRes.status !== 404) return staticRes;
      return hub.media.serveR2Asset("jack", name);
    },
  };
  return deps;
}

export default {
  async fetch(
    request: Request,
    env: HubEnv,
    ctx: ExecutionContext,
  ): Promise<Response> {
    return runHubRequestLog(
      request,
      env,
      (p) => ctx.waitUntil(p),
      async (log) => {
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
  request: Request,
  url: URL,
  response: Response,
  siteId: string,
  hub: HubContext,
  log: { set(fields: Record<string, string | number | boolean>): void },
  options?: { optOut?: boolean },
): Promise<Response> {
  const optOut = options?.optOut === true;
  if (
    !optOut &&
    request.method === "GET" &&
    response.status === 200 &&
    (response.headers.get("Content-Type") ?? "").includes("text/html")
  ) {
    const visitorHash = await computeDailyVisitorHash(
      request,
      siteId,
      reveal(hub.secrets.sessionSecret),
    );
    log.set({
      "event.kind": "pageview",
      "site.id": siteId,
      "http.route": url.pathname || "/",
      "visitor.hash": visitorHash,
    });
  }
  return injectTelemetryBeacon(response, { optOut });
}

async function dispatchHostApp(
  routedRequest: Request,
  url: URL,
  hub: HubContext,
  log: { set(fields: Record<string, string | number | boolean>): void },
): Promise<Response> {
  const legacy = plowLegacyRedirect(url);
  if (legacy) return legacy;
  const target = resolveHostTarget(url);
  log.set({
    "hub.app": target.app,
    ...(target.app === "site" ? { "site.id": target.siteId } : {}),
  });

  if (target.app === "auth") {
    const authRouter = createAuthRouter({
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
    });
    return authRouter.fetch(routedRequest);
  }

  const teaCmsDeps = buildTeaCmsDeps(hub);

  if (target.app === "cms") {
    return createTeaCmsRouter(teaCmsDeps).fetch(routedRequest);
  }

  if (target.app === "ui") {
    if (routedRequest.method === "GET" && url.pathname.startsWith("/assets/")) {
      return hub.media.fetchStaticAsset(routedRequest);
    }
    return handleUiShowcaseRequest(routedRequest);
  }

  if (target.app === "harbour") {
    log.set({ "site.id": "siliconharbour" });
    if (
      routedRequest.method === "GET" &&
      (url.pathname === "/siliconharbour.svg" ||
        url.pathname.startsWith("/assets/"))
    ) {
      return hub.media.fetchStaticAsset(routedRequest);
    }
    const harbourRes = await handleHarbourRequest(
      routedRequest,
      hub.env,
      (req) => hub.auth.readSession(req),
    );
    const optOut =
      url.pathname === "/manage" || url.pathname.startsWith("/manage/");
    return finalizePublicHtmlResponse(
      routedRequest,
      url,
      harbourRes,
      "siliconharbour",
      hub,
      log,
      { optOut },
    );
  }

  if (target.app === "plow") {
    log.set({ "site.id": "plow" });
    if (routedRequest.method === "GET" && url.pathname.startsWith("/assets/")) {
      return hub.media.fetchStaticAsset(routedRequest);
    }
    const plowRes = await handlePlowRequest(routedRequest, hub.env, (req) =>
      hub.auth.readSession(req),
    );
    if (plowRes.status === 101) return plowRes;
    return finalizePublicHtmlResponse(
      routedRequest,
      url,
      plowRes,
      "plow",
      hub,
      log,
      {
        optOut:
          url.pathname === "/manage" || url.pathname.startsWith("/manage/"),
      },
    );
  }

  if (target.app === "fourm") {
    log.set({ "site.id": "fourm" });
    if (
      routedRequest.method === "GET" &&
      (url.pathname.startsWith("/static/") || url.pathname === "/sw.js")
    ) {
      const assetUrl = new URL(url.toString());
      assetUrl.pathname =
        url.pathname === "/sw.js"
          ? "/fourm/static/sw.js"
          : `/fourm${url.pathname}`;
      return hub.media.fetchStaticAsset(new Request(assetUrl, routedRequest));
    }
    const fourmRes = await handleFourmRequest(routedRequest, hub.env, (req) =>
      hub.auth.readSession(req),
    );
    return finalizePublicHtmlResponse(
      routedRequest,
      url,
      fourmRes,
      "fourm",
      hub,
      log,
      { optOut: url.pathname.startsWith("/settings") || url.pathname.startsWith("/admin") },
    );
  }

  if (target.app === "site") {
    const res = await createPublicSiteRouter(target.siteId, teaCmsDeps).fetch(
      routedRequest,
    );
    return finalizePublicHtmlResponse(
      routedRequest,
      url,
      res,
      target.siteId,
      hub,
      log,
    );
  }

  // Default host target: jackharrhy.com / jack.localhost -> Garden
  log.set({ "site.id": "jack" });
  const gardenRouter = createGardenRouter({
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
    async serveGardenAsset(request, name) {
      const staticRes = await hub.media.fetchStaticAsset(request);
      if (staticRes.status !== 404) return staticRes;
      return hub.media.serveR2Asset("jack", name);
    },
    handlePublicPluginRequest: (p) =>
      teaCmsDeps.handlePublicPluginRequest!({
        ...p,
        siteId: "jack",
      }),
  });
  const gardenRes = await gardenRouter.fetch(routedRequest);
  return finalizePublicHtmlResponse(
    routedRequest,
    url,
    gardenRes,
    "jack",
    hub,
    log,
    { optOut: url.pathname.startsWith("/tools/") },
  );
}
