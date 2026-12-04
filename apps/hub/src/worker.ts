import {
  handleManagedSpaceCheckAccess,
  handleSpaceConfirmRegistration,
  handleSpaceUpdateNotification,
  readSessionFromRequest,
  resolveExpectedCheckAccessIssuers,
  SITE_SPACE_TYPE,
  verifyAtprotoServiceAuthJwt,
  type PdsSession,
} from "@harrhy/atproto";
import { currentLog } from "@harrhy/logger";
import {
  createPublicSiteRouter,
  createTeaCmsRouter,
  type SiteId,
  type TeaCmsRouterDeps,
} from "@harrhy/teacms";
import {
  pageNeedsCrossOriginIsolation,
  resolveEnabledPlugins,
  type SitePluginDefinition,
} from "@harrhy/teacms/plugins";
import { createAuthRouter } from "./routers/auth.ts";
import { createGardenRouter } from "./routers/garden.ts";
import { handleHarbourRequest } from "./routers/harbour.ts";
import { renderClaimPage, renderLoginPage } from "./views/auth.tsx";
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
  fetchWorldFleetSnapshot,
  renderWorldFleetPage,
} from "./views/world-fleet.tsx";
import {
  buildNoteIndex,
  canonicalRouteId,
  renderRssFeed,
} from "./shared/garden.ts";
import {
  computeDailyVisitorHash,
  fetchSiteAnalyticsFromTelemetry,
  TELEMETRY_BEACON_JS,
} from "./telemetry-enrichment.ts";
import {
  getSiteKit,
  KNOWN_SITE_IDS,
  parseHubSiteId,
  type HubSiteId,
  type SiteChrome,
} from "./shared/sites.ts";
import { AuthStoreOrbObject } from "./orbs/auth-store-orb.ts";
import { HarbourOrbObject } from "./orbs/harbour-orb.ts";
import { PluginOrbObject } from "./orbs/plugin-orb.ts";
import { SiteOrbObject } from "./orbs/site-orb.ts";
import {
  ALL_SITE_PLUGINS,
  createPluginOrbClient,
  type GuestbookEntryRow,
} from "./plugins/registry.tsx";
import {
  buildSubdomainOrigin,
  createAuthStoreKv,
  createHubOAuthClient,
  getCookieDomain,
  getLocalDomain,
  getOperatorDid,
  getSessionSecret,
  getSiteMediaBucket,
  isAllowedBounceOrigin,
  isDevLocalPds,
  resolveHostTarget,
  resolvePublicRequestUrl,
  siteMediaKey,
  type HubEnv,
} from "./env.ts";
import { runHubRequestLog, warnCurrentLog } from "./logging.ts";
import {
  buildSiteAssetUrl,
  callSiteOrbRpc,
  canMemberAccessSite,
  checkSiteManagedSpaceAccess,
  connectSiteOrbWs,
  getSiteChromeFromOrb,
  getSiteStorageStats,
  getSiteViews,
  kindFromName,
  sanitizeAssetPath,
  serveAssetRequest,
  sitePageRowToGardenNote,
} from "./site-adapter.ts";

export { AuthStoreOrbObject, HarbourOrbObject, PluginOrbObject, SiteOrbObject };

async function getEnabledSitePlugins(
  env: HubEnv,
  siteId: SiteId,
): Promise<SitePluginDefinition[]> {
  const views = await getSiteViews(env, siteId);
  return resolveEnabledPlugins(ALL_SITE_PLUGINS, siteId, views.settings);
}

async function loadPluginTabItems(
  env: HubEnv,
  siteId: SiteId,
  plugins: readonly SitePluginDefinition[],
): Promise<TeaCmsPluginTabItem[]> {
  const items: TeaCmsPluginTabItem[] = [];
  for (const plugin of plugins) {
    const orb = plugin.orb
      ? createPluginOrbClient(env, siteId, plugin.id)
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

async function readAnnotatedSession(
  env: HubEnv,
  request: Request,
): Promise<PdsSession | null> {
  const session = await readSessionFromRequest(request, getSessionSecret(env));
  if (session) {
    currentLog()?.set({
      "actor.did": session.did,
      "auth.mode": session.authMode ?? "password",
    });
  }
  return session;
}

function buildTeaCmsDeps(env: HubEnv): TeaCmsRouterDeps {
  return {
    knownSiteIds: KNOWN_SITE_IDS,
    defaultSiteId: "jack",
    getSession: (req) => readAnnotatedSession(env, req),
    getAuthOrigin: (url) => buildSubdomainOrigin(url, env, "auth"),
    getSitePublicOrigin: (url, siteId) =>
      buildSubdomainOrigin(url, env, siteId),
    getLocalDomain: () => getLocalDomain(env),
    getSessionSecret: () => getSessionSecret(env),
    isDevLocalPds: () => isDevLocalPds(env),
    isOperator: (session) => {
      const operatorDid = getOperatorDid(env);
      return Boolean(operatorDid && session.did === operatorDid);
    },
    canAccessSite: (session, siteId) => {
      currentLog()?.set({ "site.id": siteId });
      return canMemberAccessSite(env, session, siteId);
    },
    async getAccessibleSiteIds(session) {
      const operatorDid = getOperatorDid(env);
      if (operatorDid && session.did === operatorDid) {
        return [...KNOWN_SITE_IDS];
      }
      const checks = await Promise.all(
        KNOWN_SITE_IDS.map(async (id) =>
          (await canMemberAccessSite(env, session, id)) ? id : null,
        ),
      );
      return checks.filter((id): id is HubSiteId => id !== null);
    },
    canonicalRouteId,
    listSitePages: async (siteId) => (await getSiteViews(env, siteId)).pages,
    getSiteChrome: (siteId) => getSiteChromeFromOrb(env, siteId),
    getSiteStats: (siteId, origin) => getSiteStorageStats(env, siteId, origin),
    connectSiteWs: (siteId, session, request) =>
      connectSiteOrbWs(env, siteId, session, request),
    async uploadSiteAssetToR2(siteId, session, file, folder) {
      currentLog()?.set({ "site.id": siteId });
      const stats = await getSiteStorageStats(env, siteId, "http://localhost");
      if (stats.totalBytes + file.size > stats.quotaBytes) {
        return {
          ok: false,
          status: 413,
          error: `Upload (${Math.ceil(file.size / 1024)} KB) exceeds site storage limit (${Math.round(stats.quotaBytes / (1024 * 1024))} MB).`,
        };
      }
      const rawPath = folder ? `${folder}/${file.name}` : file.name;
      const safeName = sanitizeAssetPath(rawPath) || "asset";
      const r2Key = siteMediaKey(siteId, safeName);
      const bucket = getSiteMediaBucket(env, siteId);
      await bucket.put(r2Key, await file.arrayBuffer(), {
        httpMetadata: { contentType: file.type || "application/octet-stream" },
      });
      const uploadedAt = new Date().toISOString();
      const rpc = await callSiteOrbRpc(
        env,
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
      const operatorDid = getOperatorDid(env);
      if (!operatorDid) {
        throw new Error("Operator DID not configured");
      }
      const operatorActor = {
        did: operatorDid,
        handle: `jack.${getLocalDomain(env)}`,
      };
      const bucket = getSiteMediaBucket(env, siteId);
      if (body.chrome) {
        await callSiteOrbRpc(env, siteId, operatorActor, "setSetting", {
          key: "chrome_json",
          value: JSON.stringify(body.chrome),
        });
      }
      if (body.replaceAssets) {
        const cleared = await callSiteOrbRpc(
          env,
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
        const r2Key = siteMediaKey(siteId, safeName);
        await bucket.put(r2Key, bytes, {
          httpMetadata: { contentType },
        });
        await callSiteOrbRpc(env, siteId, operatorActor, "registerAsset", {
          name: safeName,
          mimeType: contentType,
          sizeBytes: bytes.byteLength,
          r2Key,
          uploadedAt: new Date().toISOString(),
        });
      }
      if (body.replace) {
        await callSiteOrbRpc(env, siteId, operatorActor, "clearPages", {});
      }
      let imported = 0;
      for (const entry of body.entries ?? []) {
        if (!entry.rkey || !entry.title) continue;
        await callSiteOrbRpc(env, siteId, operatorActor, "savePage", {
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
      return { imported };
    },
    async renderEditorHtml(props) {
      const allNotes = props.pages.map(sitePageRowToGardenNote);
      const index = buildNoteIndex(allNotes);
      const note = index.byRouteId.get(props.routeId);
      const plugins = await getEnabledSitePlugins(env, props.siteId);
      const pluginTabs = await loadPluginTabItems(env, props.siteId, plugins);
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
      const plugins = await getEnabledSitePlugins(env, props.siteId);
      const pluginTabs = await loadPluginTabItems(env, props.siteId, plugins);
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
      const plugins = await getEnabledSitePlugins(env, props.siteId);
      let guestbookEntries: GuestbookEntryRow[] | undefined;
      if (plugins.some((p) => p.id === "guestbook")) {
        const gbViews = await createPluginOrbClient(
          env,
          props.siteId,
          "guestbook",
        ).readViews();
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
      const plugins = await getEnabledSitePlugins(env, props.siteId);
      const plugin = plugins.find((p) => p.id === props.pluginId);
      const tab = plugin?.cms?.tabs?.find((t) => t.id === props.tabId);
      if (!plugin || !tab) {
        return new Response("Plugin tab not found", { status: 404 });
      }
      const orb = plugin.orb
        ? createPluginOrbClient(env, props.siteId, plugin.id)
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
          fetchSiteAnalyticsFromTelemetry(env, props.siteId, days),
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
      if (isFrameReq || !fragmentRes.ok) {
        return fragmentRes;
      }
      const fragmentHtml = await fragmentRes.text();
      const [siteViews, stats, pluginTabs] = await Promise.all([
        getSiteViews(env, props.siteId),
        getSiteStorageStats(env, props.siteId, props.url.origin),
        loadPluginTabItems(env, props.siteId, plugins),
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
      const plugins = await getEnabledSitePlugins(env, props.siteId);
      const plugin = plugins.find((p) => p.id === props.pluginId);
      if (!plugin?.public) {
        return new Response("Plugin not enabled for this site", {
          status: 404,
        });
      }
      const orb = plugin.orb
        ? createPluginOrbClient(env, props.siteId, plugin.id)
        : undefined;
      return plugin.public.handleRequest({
        request: props.request,
        url: props.url,
        siteId: props.siteId,
        subpath: props.subpath,
        orb,
      });
    },
  };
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
        const url = resolvePublicRequestUrl(request);
        const routedRequest =
          url.href !== request.url &&
          request.headers.get("Upgrade")?.toLowerCase() !== "websocket"
            ? new Request(url.href, request)
            : request;
        if (url.pathname === "/healthz") {
          log.set({ "hub.app": "healthz" });
          return Response.json({
            ok: true,
            mode: isDevLocalPds(env) ? "dev-pds" : "pds",
          });
        }

        if (
          url.pathname === "/_telemetry/beacon.js" &&
          request.method === "GET"
        ) {
          log.set({ "hub.app": "assets", operation: "hub.telemetry.beacon" });
          return new Response(TELEMETRY_BEACON_JS, {
            status: 200,
            headers: {
              "Content-Type": "application/javascript; charset=utf-8",
              "Cache-Control": "public, max-age=86400",
            },
          });
        }

        if (
          url.pathname === "/_telemetry/vitals" &&
          request.method === "POST"
        ) {
          const targetHost = resolveHostTarget(url);
          const siteId =
            targetHost.app === "site"
              ? targetHost.siteId
              : targetHost.app === "garden"
                ? "jack"
                : "";
          log.set({
            "hub.app": "vitals",
            "event.kind": "vitals",
            operation: "web.vitals",
            ...(siteId ? { "site.id": siteId } : {}),
          });
          try {
            const body = (await request.json()) as {
              path?: unknown;
              viewport?: unknown;
              lcp?: unknown;
              inp?: unknown;
              cls?: unknown;
            };
            const cleanPath =
              typeof body.path === "string" && body.path.startsWith("/")
                ? body.path.slice(0, 200)
                : "/";
            const vp =
              body.viewport === "mobile" ||
              body.viewport === "tablet" ||
              body.viewport === "desktop" ||
              body.viewport === "wide"
                ? body.viewport
                : undefined;
            const lcp =
              typeof body.lcp === "number" &&
              Number.isFinite(body.lcp) &&
              body.lcp >= 0 &&
              body.lcp < 60_000
                ? body.lcp
                : undefined;
            const inp =
              typeof body.inp === "number" &&
              Number.isFinite(body.inp) &&
              body.inp >= 0 &&
              body.inp < 60_000
                ? body.inp
                : undefined;
            const cls =
              typeof body.cls === "number" &&
              Number.isFinite(body.cls) &&
              body.cls >= 0 &&
              body.cls < 10
                ? body.cls
                : undefined;
            log.set({
              "http.route": cleanPath,
              ...(vp ? { "viewport.bucket": vp } : {}),
              ...(lcp !== undefined ? { "vitals.lcp_ms": lcp } : {}),
              ...(inp !== undefined ? { "vitals.inp_ms": inp } : {}),
              ...(cls !== undefined ? { "vitals.cls": cls } : {}),
            });
          } catch {
            // Malformed beacon payload — accept quietly
          }
          return new Response(null, { status: 204 });
        }

        // ATProto Spaces managing-app & notification XRPC endpoints
        if (url.pathname === "/xrpc/com.atproto.managedspace.checkAccess") {
          log.set({
            "hub.app": "xrpc",
            operation: "xrpc.managedspace.checkAccess",
          });
          return handleManagedSpaceCheckAccess(request, {
            verifyServiceAuth: isDevLocalPds(env)
              ? undefined
              : async (authHeader, space) => {
                  const managingAppDid = env.ATPROTO_MANAGING_APP_DID;
                  if (!managingAppDid) {
                    warnCurrentLog("spaces.missing_managing_app_did");
                    return false;
                  }
                  const expectedIssuers =
                    await resolveExpectedCheckAccessIssuers(space.authority, {
                      extraIssuers: [env.ATPROTO_SPACE_HOST_DID],
                    });
                  const ok = await verifyAtprotoServiceAuthJwt(authHeader, {
                    expectedIss: expectedIssuers,
                    expectedAud: managingAppDid,
                    expectedLxm: "com.atproto.managedspace.checkAccess",
                  });
                  if (!ok) {
                    warnCurrentLog("spaces.service_auth_rejected", undefined, {
                      "space.uri": space.uri,
                      "space.authority": space.authority,
                    });
                  }
                  return ok;
                },
            async checkAccess({ space, repo }) {
              if (space.spaceType !== SITE_SPACE_TYPE) {
                log.set({
                  "space.access": "denied_type",
                  "space.type": space.spaceType,
                });
                return { read: false, write: false };
              }
              const siteId = parseHubSiteId(space.skey);
              if (!siteId) {
                log.set({
                  "space.access": "denied_site",
                  "space.skey": space.skey,
                });
                return { read: false, write: false };
              }
              const decision = await checkSiteManagedSpaceAccess(
                env,
                siteId,
                repo,
              );
              log.set({
                "site.id": siteId,
                "actor.did": repo,
                "space.read": decision.read,
                "space.write": decision.write,
              });
              return decision;
            },
          });
        }

        if (url.pathname === "/xrpc/com.atproto.space.confirmRegistration") {
          log.set({
            "hub.app": "xrpc",
            operation: "xrpc.space.confirmRegistration",
          });
          const kv = createAuthStoreKv(env);
          return handleSpaceConfirmRegistration(request, (space) =>
            kv.get(`space-notify-token:${space.uri}`),
          );
        }

        if (url.pathname === "/xrpc/com.atproto.space.notifySpaceUpdate") {
          log.set({
            "hub.app": "xrpc",
            operation: "xrpc.space.notifySpaceUpdate",
          });
          const kv = createAuthStoreKv(env);
          return handleSpaceUpdateNotification(request, {
            getExpectedToken: (space) =>
              kv.get(`space-notify-token:${space.uri}`),
            async onUpdate(event) {
              log.set({
                "space.uri": event.space.uri,
                "space.repo": event.repo,
                "space.rev": event.rev,
              });
              await kv.put(
                `space-last-update:${event.space.uri}`,
                JSON.stringify({
                  repo: event.repo ?? null,
                  repoRev: event.repoRev ?? null,
                  rev: event.rev ?? null,
                  at: Date.now(),
                }),
              );
            },
          });
        }

        if (url.pathname.startsWith("/_plugins/8mb/runtime/")) {
          log.set({ "hub.app": "runtime_assets" });
          const rel = url.pathname
            .slice("/_plugins/8mb/runtime/".length)
            .replace(/^\/+/, "");
          if (
            !rel ||
            rel.includes("..") ||
            !(rel.startsWith("ffmpeg/") || rel.startsWith("ffmpeg-mt/"))
          ) {
            return new Response("Not found", { status: 404 });
          }
          const obj = await env.MEDIA_BUCKET.get(`_runtime/8mb/${rel}`);
          if (!obj) {
            return new Response("FFmpeg runtime not uploaded to R2", {
              status: 404,
            });
          }
          const contentType = rel.endsWith(".wasm")
            ? "application/wasm"
            : "application/javascript; charset=utf-8";
          return new Response(obj.body, {
            headers: {
              "Content-Type": contentType,
              "Cache-Control": "public, max-age=31536000, immutable",
              "Cross-Origin-Resource-Policy": "same-origin",
            },
          });
        }

        const assetResponse = await serveAssetRequest(
          env,
          request,
          url.pathname,
        );
        if (assetResponse) {
          log.set({ "hub.app": "assets" });
          return assetResponse;
        }

        const target = resolveHostTarget(url);
        log.set({
          "hub.app": target.app,
          ...(target.app === "site" ? { "site.id": target.siteId } : {}),
        });

        if (target.app === "auth") {
          const authRouter = createAuthRouter({
            getSession: (req) => readAnnotatedSession(env, req),
            getLocalDomain: () => getLocalDomain(env),
            getSessionSecret: () => getSessionSecret(env),
            getCookieDomain: (u) => getCookieDomain(u, env),
            getDefaultAfterLoginUrl: (u) => buildSubdomainOrigin(u, env, "cms"),
            isAllowedBounceOrigin: (origin, u) =>
              isAllowedBounceOrigin(env, origin, u),
            isDevLocalPds: () => isDevLocalPds(env),
            getPdsUrl: () => env.ORBIT_PDS_URL,
            createOAuthClient: (origin) => createHubOAuthClient(env, origin),
            async createDevSession(handle, password) {
              const store = env.AUTH_STORE.get(
                env.AUTH_STORE.idFromName("default"),
              );
              const res = await store.devPdsSession(handle, password);
              if (!res.ok) {
                throw new Error(res.error);
              }
              return res.session;
            },
            renderLoginHtml: (p) => renderHtml(renderLoginPage(p)),
            renderClaimHtml: (p) => renderHtml(renderClaimPage(p)),
          });
          return authRouter.fetch(routedRequest);
        }

        if (target.app === "cms") {
          return createTeaCmsRouter(buildTeaCmsDeps(env)).fetch(routedRequest);
        }

        if (target.app === "harbour") {
          return handleHarbourRequest(routedRequest, env);
        }

        if (target.app === "site") {
          const res = await createPublicSiteRouter(
            target.siteId,
            buildTeaCmsDeps(env),
          ).fetch(routedRequest);
          if (
            request.method === "GET" &&
            res.status === 200 &&
            (res.headers.get("Content-Type") ?? "").includes("text/html")
          ) {
            const visitorHash = await computeDailyVisitorHash(
              request,
              target.siteId,
              getSessionSecret(env),
            );
            log.set({
              "event.kind": "pageview",
              "site.id": target.siteId,
              "http.route": url.pathname || "/",
              "visitor.hash": visitorHash,
            });
          }
          return res;
        }

        // Default host target: jackharrhy.com / jack.localhost -> Garden
        log.set({ "site.id": "jack" });
        const gardenRouter = createGardenRouter({
          getSession: (req) => readAnnotatedSession(env, req),
          getSessionSecret: () => getSessionSecret(env),
          getAuthOrigin: (u) => buildSubdomainOrigin(u, env, "auth"),
          getLastFmApiKey: () => env.JACKHARRHY_LASTFM_API_KEY,
          listGardenNotes: async () =>
            (await getSiteViews(env, "jack")).pages.map(
              sitePageRowToGardenNote,
            ),
          canViewPrivate: (session) =>
            canMemberAccessSite(env, session, "jack"),
          renderGardenPageHtml: (p) => renderHtml(renderGardenPage(p)),
          renderGardenNotFoundHtml: (p) =>
            renderHtml(renderGardenNotFound(p), 404),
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
          fetchWorldFleet: () => fetchWorldFleetSnapshot(env.WORLD_SERVER_URL),
          renderWorldFleetHtml: ({ origin, snapshot }) =>
            renderHtml(
              renderWorldFleetPage({
                origin,
                snapshot,
                worldClientUrl: env.WORLD_CLIENT_URL ?? "http://127.0.0.1:3190",
              }),
            ),
        });
        const gardenRes = await gardenRouter.fetch(routedRequest);
        if (
          request.method === "GET" &&
          gardenRes.status === 200 &&
          (gardenRes.headers.get("Content-Type") ?? "").includes("text/html") &&
          !url.pathname.startsWith("/tools/")
        ) {
          const visitorHash = await computeDailyVisitorHash(
            request,
            "jack",
            getSessionSecret(env),
          );
          log.set({
            "event.kind": "pageview",
            "site.id": "jack",
            "http.route": url.pathname || "/",
            "visitor.hash": visitorHash,
          });
        }
        return gardenRes;
      },
    );
  },
} satisfies ExportedHandler<HubEnv>;
