import { readSessionFromRequest, type PdsSession } from "@harrhy/atproto";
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
import { createClankRouter } from "./routers/clank.ts";
import { createGardenRouter } from "./routers/garden.ts";
import { renderHtml } from "./views/html.ts";
import { renderNowPlayingFragment } from "./views/now-playing.tsx";
import {
  fetchWorldFleetSnapshot,
  renderWorldFleetPage,
} from "./views/world-fleet.tsx";
import {
  renderClaimPage,
  renderClankHomePage,
  renderLoginPage,
  renderSpacePage,
} from "./views/clank-and-auth.tsx";
import {
  renderGardenNotFound,
  renderGardenPage,
  renderSitePreviewHtml,
  renderStandaloneSitePage,
  renderTeaCmsAssets,
  renderTeaCmsEditor,
  renderTeaCmsPluginPage,
  type TeaCmsPluginTabItem,
} from "./views.tsx";
import {
  buildNoteIndex,
  canonicalRouteId,
  renderRssFeed,
} from "./shared/garden.ts";
import {
  getSiteKit,
  getSitesForUser,
  type SiteChrome,
} from "./shared/sites.ts";
import { OrbitDirectoryCell } from "./cells/directory-cell.ts";
import { PluginSpaceCell } from "./cells/plugin-space-cell.ts";
import { SiteSpaceCell } from "./cells/site-space-cell.ts";
import { SpaceCell } from "./cells/space-cell.ts";
import {
  ALL_SITE_PLUGINS,
  createPluginSpaceClient,
  type GuestbookEntryRow,
} from "./plugins/registry.tsx";
import {
  buildSubdomainOrigin,
  getCookieDomain,
  getLocalDomain,
  getOperatorDid,
  getSessionSecret,
  isDevLocalPds,
  resolveHostTarget,
  type HubEnv,
} from "./env.ts";
import {
  buildSiteAssetUrl,
  callSiteSpaceRpc,
  canMemberAccessSite,
  connectSiteSpaceWs,
  getSiteChromeFromSpace,
  getSiteStorageStats,
  getSiteViews,
  kindFromName,
  sanitizeAssetPath,
  serveAssetRequest,
  sitePageRowToGardenNote,
} from "./site-adapter.ts";

export { OrbitDirectoryCell, PluginSpaceCell, SiteSpaceCell, SpaceCell };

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
    const space = plugin.space
      ? createPluginSpaceClient(env, siteId, plugin.id)
      : undefined;
    for (const tab of plugin.cms?.tabs ?? []) {
      const badge = tab.badge ? await tab.badge({ siteId, space }) : null;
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

function buildTeaCmsDeps(env: HubEnv): TeaCmsRouterDeps {
  const operatorActor = {
    did: getOperatorDid(env),
    handle: `jack.${getLocalDomain(env)}`,
  };
  return {
    getSession: (req) => readSessionFromRequest(req, getSessionSecret(env)),
    getAuthOrigin: (url) => buildSubdomainOrigin(url, env, "auth"),
    getClankOrigin: (url) => buildSubdomainOrigin(url, env, "clank"),
    getSitePublicOrigin: (url, siteId) =>
      buildSubdomainOrigin(url, env, siteId),
    getLocalDomain: () => getLocalDomain(env),
    getSessionSecret: () => getSessionSecret(env),
    isDevLocalPds: () => isDevLocalPds(env),
    isOperator: (session) => session.did === getOperatorDid(env),
    canAccessSite: (session, siteId) =>
      canMemberAccessSite(env, session, siteId),
    getAccessibleSiteIds: (session) =>
      getSitesForUser(session.handle).map((s) => s.id),
    canonicalRouteId,
    listSitePages: async (siteId) => (await getSiteViews(env, siteId)).pages,
    getSiteChrome: (siteId) => getSiteChromeFromSpace(env, siteId),
    getSiteStats: (siteId, origin) => getSiteStorageStats(env, siteId, origin),
    callSiteRpc: (siteId, session, method, arg) =>
      callSiteSpaceRpc(
        env,
        siteId,
        { did: session.did, handle: session.handle },
        method,
        arg,
        session,
      ),
    connectSiteWs: (siteId, session, request) =>
      connectSiteSpaceWs(env, siteId, session, request),
    async uploadSiteAssetToR2(siteId, session, file, folder) {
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
      const r2Key = `${siteId}/${safeName}`;
      await env.MEDIA_BUCKET.put(r2Key, await file.arrayBuffer(), {
        httpMetadata: { contentType: file.type || "application/octet-stream" },
      });
      const uploadedAt = new Date().toISOString();
      const rpc = await callSiteSpaceRpc(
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
        session,
      );
      if (!rpc.ok) {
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
    async renameSiteAssetInR2(siteId, session, fromName, toName) {
      const cleanTo = sanitizeAssetPath(toName);
      if (!cleanTo) {
        return { ok: false, status: 400, error: "Invalid asset path" };
      }
      const oldUrl = buildSiteAssetUrl(siteId, fromName);
      const newUrl = buildSiteAssetUrl(siteId, cleanTo);
      const toR2Key = `${siteId}/${cleanTo}`;
      const rpc = await callSiteSpaceRpc(
        env,
        siteId,
        { did: session.did, handle: session.handle },
        "renameAsset",
        { fromName, toName: cleanTo, toR2Key, oldUrl, newUrl },
        session,
      );
      if (!rpc.ok) {
        return {
          ok: false,
          status: rpc.status,
          error: rpc.error ?? "Rename failed",
        };
      }
      const result = (rpc.result ?? {}) as {
        ok?: boolean;
        oldR2Key?: string | null;
        mimeType?: string;
        updatedPages?: number;
      };
      if (!result.ok || !result.oldR2Key) {
        return { ok: false, status: 404, error: "Asset not found" };
      }
      if (result.oldR2Key !== toR2Key) {
        const obj = await env.MEDIA_BUCKET.get(result.oldR2Key);
        if (obj) {
          await env.MEDIA_BUCKET.put(toR2Key, obj.body, {
            httpMetadata: {
              contentType:
                obj.httpMetadata?.contentType ??
                result.mimeType ??
                "application/octet-stream",
            },
          });
          await env.MEDIA_BUCKET.delete(result.oldR2Key);
        }
      }
      return {
        ok: true,
        name: cleanTo,
        url: newUrl,
        updatedPages: result.updatedPages ?? 0,
      };
    },
    async deleteSiteAssetFromR2(siteId, session, name) {
      const rpc = await callSiteSpaceRpc(
        env,
        siteId,
        { did: session.did, handle: session.handle },
        "deleteAsset",
        { name },
        session,
      );
      const r2Key = (rpc.result as { r2Key?: string | null } | undefined)
        ?.r2Key;
      if (r2Key) await env.MEDIA_BUCKET.delete(r2Key);
      return { ok: rpc.ok, status: rpc.status };
    },
    async devImportSite(siteId, body) {
      if (body.chrome) {
        await callSiteSpaceRpc(env, siteId, operatorActor, "setSetting", {
          key: "chrome_json",
          value: JSON.stringify(body.chrome),
        });
      }
      if (body.replaceAssets) {
        const cleared = await callSiteSpaceRpc(
          env,
          siteId,
          operatorActor,
          "clearAssets",
          {},
        );
        const oldKeys =
          (cleared.result as { r2Keys?: string[] } | undefined)?.r2Keys ?? [];
        for (const k of oldKeys) {
          await env.MEDIA_BUCKET.delete(k);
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
        const r2Key = `${siteId}/${safeName}`;
        await env.MEDIA_BUCKET.put(r2Key, bytes, {
          httpMetadata: { contentType },
        });
        await callSiteSpaceRpc(env, siteId, operatorActor, "registerAsset", {
          name: safeName,
          mimeType: contentType,
          sizeBytes: bytes.byteLength,
          r2Key,
          uploadedAt: new Date().toISOString(),
        });
      }
      if (body.replace) {
        await callSiteSpaceRpc(env, siteId, operatorActor, "clearPages", {});
      }
      let imported = 0;
      for (const entry of body.entries ?? []) {
        if (!entry.rkey || !entry.title) continue;
        await callSiteSpaceRpc(env, siteId, operatorActor, "savePage", {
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
          syncPds: false,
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
          clankOrigin: props.clankOrigin,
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
          localDomain: props.localDomain,
          site: getSiteKit(props.siteId),
          sites: props.siteIds.map(getSiteKit),
          allNotes: props.pages.map(sitePageRowToGardenNote),
          stats: props.stats,
          sitePublicOrigin: props.sitePublicOrigin,
          clankOrigin: props.clankOrigin,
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
        const gbViews = await createPluginSpaceClient(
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
      const space = plugin.space
        ? createPluginSpaceClient(env, props.siteId, plugin.id)
        : undefined;
      const ctx = {
        request: props.request,
        url: props.url,
        siteId: props.siteId,
        siteIds: props.siteIds,
        session: props.session,
        localDomain: props.localDomain,
        sitePublicOrigin: props.sitePublicOrigin,
        clankOrigin: props.clankOrigin,
        authOrigin: props.authOrigin,
        space,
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
          clankOrigin: props.clankOrigin,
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
      const space = plugin.space
        ? createPluginSpaceClient(env, props.siteId, plugin.id)
        : undefined;
      return plugin.public.handleRequest({
        request: props.request,
        url: props.url,
        siteId: props.siteId,
        subpath: props.subpath,
        space,
      });
    },
  };
}

export default {
  async fetch(request: Request, env: HubEnv): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/healthz") {
      return Response.json({
        ok: true,
        mode: isDevLocalPds(env) ? "dev-pds" : "pds",
      });
    }

    if (url.pathname.startsWith("/_plugins/8mb/runtime/")) {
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

    const assetResponse = await serveAssetRequest(env, request, url.pathname);
    if (assetResponse) return assetResponse;

    const target = resolveHostTarget(url);

    if (target.app === "auth") {
      const authRouter = createAuthRouter({
        getSession: (req) => readSessionFromRequest(req, getSessionSecret(env)),
        getLocalDomain: () => getLocalDomain(env),
        getSessionSecret: () => getSessionSecret(env),
        getCookieDomain: (u) => getCookieDomain(u, env),
        getDefaultAfterLoginUrl: (u) => buildSubdomainOrigin(u, env, "cms"),
        isDevLocalPds: () => isDevLocalPds(env),
        getPdsUrl: () => env.ORBIT_PDS_URL,
        async createDevSession(handle, password) {
          const dir = env.ORBIT_DIRECTORY.get(
            env.ORBIT_DIRECTORY.idFromName("default"),
          );
          const res = await dir.fetch("http://dir/dev-pds/session", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ handle, password }),
          });
          if (!res.ok) {
            const err = (await res.json().catch(() => ({}))) as {
              error?: string;
            };
            throw new Error(err.error ?? "Invalid credentials");
          }
          return (await res.json()) as PdsSession;
        },
        renderLoginHtml: (p) => renderHtml(renderLoginPage(p)),
        renderClaimHtml: (p) => renderHtml(renderClaimPage(p)),
      });
      return authRouter.fetch(request);
    }

    if (target.app === "cms") {
      return createTeaCmsRouter(buildTeaCmsDeps(env)).fetch(request);
    }

    if (target.app === "site") {
      return createPublicSiteRouter(target.siteId, buildTeaCmsDeps(env)).fetch(
        request,
      );
    }

    if (target.app === "clank") {
      const clankRouter = createClankRouter({
        getSession: (req) => readSessionFromRequest(req, getSessionSecret(env)),
        getAuthOrigin: (u) => buildSubdomainOrigin(u, env, "auth"),
        getCmsOrigin: (u) => buildSubdomainOrigin(u, env, "cms"),
        getLocalDomain: () => getLocalDomain(env),
        getSessionSecret: () => getSessionSecret(env),
        async listUserSpaces(did) {
          const dir = env.ORBIT_DIRECTORY.get(
            env.ORBIT_DIRECTORY.idFromName("default"),
          );
          const res = await dir.fetch(
            `http://dir/spaces/list?did=${encodeURIComponent(did)}`,
          );
          const { spaces } = (await res.json()) as {
            spaces: Array<{
              id: string;
              title: string;
              role: string;
              ownerHandle: string;
            }>;
          };
          return spaces;
        },
        async registerUserSpace(input) {
          const dir = env.ORBIT_DIRECTORY.get(
            env.ORBIT_DIRECTORY.idFromName("default"),
          );
          await dir.fetch("http://dir/spaces/register", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(input),
          });
        },
        async initSpace(input) {
          const cell = env.SPACE_CELLS.get(
            env.SPACE_CELLS.idFromName(input.id),
          );
          await cell.fetch("http://space/init", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(input),
          });
        },
        async getSpaceSnapshot(spaceId, did) {
          const cell = env.SPACE_CELLS.get(env.SPACE_CELLS.idFromName(spaceId));
          const res = await cell.fetch(
            `http://space/snapshot?did=${encodeURIComponent(did)}`,
          );
          if (!res.ok) return { ok: false, status: res.status };
          const data = (await res.json()) as {
            meta: any;
            members: any;
            role: string;
            views: any;
          };
          return { ok: true, ...data };
        },
        async createSpaceInvite(input) {
          const cell = env.SPACE_CELLS.get(
            env.SPACE_CELLS.idFromName(input.spaceId),
          );
          const res = await cell.fetch("http://space/invites", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              actorDid: input.actorDid,
              actorHandle: input.actorHandle,
              role: input.role,
            }),
          });
          if (!res.ok) {
            const err = (await res.json().catch(() => ({}))) as {
              error?: string;
            };
            return {
              ok: false,
              status: res.status,
              error: err.error ?? "Failed",
            };
          }
          const { invite } = (await res.json()) as { invite: { code: string } };
          return { ok: true, code: invite.code };
        },
        async claimSpaceInvite(input) {
          const cell = env.SPACE_CELLS.get(
            env.SPACE_CELLS.idFromName(input.spaceId),
          );
          const res = await cell.fetch("http://space/invites/claim", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              code: input.code,
              did: input.did,
              handle: input.handle,
            }),
          });
          if (!res.ok) return { ok: false };
          const data = (await res.json()) as { meta: any; member: any };
          return { ok: true, ...data };
        },
        async proxySpaceWs(spaceId, req, session) {
          const cell = env.SPACE_CELLS.get(env.SPACE_CELLS.idFromName(spaceId));
          const headers = new Headers(req.headers);
          headers.set("x-orbit-session", JSON.stringify(session));
          return cell.fetch(
            new Request("http://space/ws", { method: req.method, headers }),
          );
        },
        renderClankHomeHtml: (p) => renderHtml(renderClankHomePage(p)),
        renderSpacePageHtml: (p) => renderHtml(renderSpacePage(p)),
      });
      return clankRouter.fetch(request);
    }

    // Default host target: jackharrhy.com / jack.localhost -> Garden
    const gardenRouter = createGardenRouter({
      getSession: (req) => readSessionFromRequest(req, getSessionSecret(env)),
      getSessionSecret: () => getSessionSecret(env),
      getAuthOrigin: (u) => buildSubdomainOrigin(u, env, "auth"),
      getLastFmApiKey: () => env.JACKHARRHY_LASTFM_API_KEY,
      listGardenNotes: async () =>
        (await getSiteViews(env, "jack")).pages.map(sitePageRowToGardenNote),
      canViewPrivate: (session) => canMemberAccessSite(env, session, "jack"),
      renderGardenPageHtml: (p) => renderHtml(renderGardenPage(p)),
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
    return gardenRouter.fetch(request);
  },
} satisfies ExportedHandler<HubEnv>;
