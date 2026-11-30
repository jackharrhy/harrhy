import { readSessionFromRequest, type PdsSession } from "@harrhy/atproto";
import {
  createPublicSiteRouter,
  createTeaCmsRouter,
  type TeaCmsRouterDeps,
} from "@harrhy/teacms";
import { createAuthRouter } from "./routers/auth.ts";
import { createClankRouter } from "./routers/clank.ts";
import { createGardenRouter } from "./routers/garden.ts";
import { renderHtml } from "./views/html.ts";
import { renderNowPlayingFragment } from "./views/now-playing.tsx";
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
import { SiteSpaceCell } from "./cells/site-space-cell.ts";
import { SpaceCell } from "./cells/space-cell.ts";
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
  callSiteSpaceRpc,
  canMemberAccessSite,
  getSiteChromeFromSpace,
  getSiteStorageStats,
  getSiteViews,
  kindFromName,
  serveAssetRequest,
  sitePageRowToGardenNote,
} from "./site-adapter.ts";

export { OrbitDirectoryCell, SiteSpaceCell, SpaceCell };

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
    async uploadSiteAssetToR2(siteId, session, file) {
      const stats = await getSiteStorageStats(env, siteId, "http://localhost");
      if (stats.totalBytes + file.size > stats.quotaBytes) {
        return {
          ok: false,
          status: 413,
          error: `Upload (${Math.ceil(file.size / 1024)} KB) exceeds site storage limit (${Math.round(stats.quotaBytes / (1024 * 1024))} MB).`,
        };
      }
      const safeName = file.name
        .replace(/[^a-zA-Z0-9._ -]+/g, "-")
        .replace(/\s+/g, "_")
        .slice(0, 120);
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
      const url =
        siteId === "jack"
          ? `/asset/${encodeURIComponent(safeName)}`
          : `/asset/site/${encodeURIComponent(siteId)}/${encodeURIComponent(safeName)}`;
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
        }),
      );
    },
    async renderAssetsHtml(props) {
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
      return {
        status: 200,
        response: await renderHtml(
          renderStandaloneSitePage({
            site: getSiteKit(props.siteId),
            path: matched.path ?? props.routeId,
            title: matched.title,
            content: matched.content,
            allNotes: visibleNotes,
            chrome: props.chrome as SiteChrome | undefined,
            linkBase: "",
          }),
        ),
      };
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
    });
    return gardenRouter.fetch(request);
  },
} satisfies ExportedHandler<HubEnv>;
