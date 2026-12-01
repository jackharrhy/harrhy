import { createRouter } from "remix/router";
import { get, post, route } from "remix/routes";
import {
  buildSessionCookie,
  sealSession,
  unsealAuthBounce,
  type PdsSession,
} from "@harrhy/atproto";
import type { SitePageRow } from "./site-space.ts";

export type SiteId = "jack" | "andrew" | "luke";

export interface TeaCmsRouterDeps {
  getSession(request: Request): Promise<PdsSession | null>;
  getAuthOrigin(url: URL): string;
  getClankOrigin(url: URL): string;
  getSitePublicOrigin(url: URL, siteId: SiteId): string;
  getLocalDomain(): string;
  getSessionSecret(): string;
  isDevLocalPds(): boolean;
  isOperator(session: PdsSession): boolean;
  canAccessSite(session: PdsSession, siteId: SiteId): Promise<boolean>;
  getAccessibleSiteIds(session: PdsSession): SiteId[];
  canonicalRouteId(raw: string): string;
  listSitePages(siteId: SiteId): Promise<SitePageRow[]>;
  getSiteChrome(siteId: SiteId): Promise<unknown>;
  getSiteStats(
    siteId: SiteId,
    origin: string,
  ): Promise<{
    assets: Array<{
      name: string;
      kind: "image" | "video" | "audio" | "file";
      size: number;
      url: string;
      source: "vault" | "uploaded";
      uploadedAt?: string;
    }>;
    assetBytes: number;
    pageBytes: number;
    totalBytes: number;
    quotaBytes: number;
    pageCount: number;
    assetCount: number;
  }>;
  callSiteRpc(
    siteId: SiteId,
    session: PdsSession,
    method: string,
    arg: Record<string, unknown>,
  ): Promise<{ ok: boolean; status: number; result?: unknown; error?: string }>;
  connectSiteWs?(
    siteId: SiteId,
    session: PdsSession,
    request: Request,
  ): Promise<Response>;
  uploadSiteAssetToR2(
    siteId: SiteId,
    session: PdsSession,
    file: File,
    folder?: string,
  ): Promise<
    { ok: true; asset: unknown } | { ok: false; status: number; error: string }
  >;
  deleteSiteAssetFromR2(
    siteId: SiteId,
    session: PdsSession,
    name: string,
  ): Promise<{ ok: boolean; status: number }>;
  renameSiteAssetInR2(
    siteId: SiteId,
    session: PdsSession,
    fromName: string,
    toName: string,
  ): Promise<
    | { ok: true; name: string; url: string; updatedPages: number }
    | { ok: false; status: number; error: string }
  >;
  devImportSite(
    siteId: SiteId,
    body: {
      replace?: boolean;
      replaceAssets?: boolean;
      chrome?: unknown;
      assets?: Array<{
        name: string;
        contentType?: string;
        base64: string;
      }>;
      entries?: Array<{
        rkey: string;
        path?: string;
        title: string;
        subtitle?: string;
        ogImage?: string;
        customLayout?: string;
        content: string;
        createdAt?: string;
      }>;
    },
  ): Promise<{ imported: number }>;
  renderEditorHtml(props: {
    user: { did: string; handle: string };
    localDomain: string;
    siteId: SiteId;
    siteIds: SiteId[];
    routeId: string;
    pages: SitePageRow[];
    stats: Awaited<ReturnType<TeaCmsRouterDeps["getSiteStats"]>>;
    chrome?: unknown;
    origin: string;
    sitePublicOrigin: string;
    clankOrigin: string;
    authOrigin: string;
  }): Promise<Response>;
  renderAssetsHtml(props: {
    user: { did: string; handle: string };
    localDomain: string;
    siteId: SiteId;
    siteIds: SiteId[];
    pages: SitePageRow[];
    stats: Awaited<ReturnType<TeaCmsRouterDeps["getSiteStats"]>>;
    sitePublicOrigin: string;
    clankOrigin: string;
    authOrigin: string;
  }): Promise<Response>;
  renderPreviewHtml(props: {
    siteId: SiteId;
    path: string;
    title: string;
    subtitle?: string;
    content: string;
    pages: SitePageRow[];
    chrome?: unknown;
    origin: string;
  }): Promise<string>;
  renderStandaloneSiteHtml(props: {
    siteId: "andrew" | "luke";
    routeId: string;
    url: URL;
    pages: SitePageRow[];
    chrome?: unknown;
    canViewPrivate: boolean;
  }): Promise<{ status: number; needsAuth?: boolean; response?: Response }>;
  handlePluginAdminTab?(props: {
    request: Request;
    url: URL;
    siteId: SiteId;
    siteIds: SiteId[];
    session: PdsSession;
    pluginId: string;
    tabId: string;
    localDomain: string;
    sitePublicOrigin: string;
    clankOrigin: string;
    authOrigin: string;
  }): Promise<Response>;
  handlePublicPluginRequest?(props: {
    request: Request;
    url: URL;
    siteId: SiteId;
    pluginId: string;
    subpath: string;
  }): Promise<Response>;
}

function parseSiteId(raw: string | undefined): SiteId | null {
  if (raw === "jack" || raw === "andrew" || raw === "luke") return raw;
  return null;
}

const cmsRoutes = route({
  authCallback: get("/_auth/callback"),
  root: get("/"),
  apiSiteWs: get("/api/site/ws"),
  apiAssets: get("/api/site/assets"),
  apiAssetUpload: post("/api/site/assets/upload"),
  apiAssetRename: post("/api/site/assets/rename"),
  apiAssetDelete: post("/api/site/assets/delete"),
  apiQuota: post("/api/site/quota"),
  apiPreview: post("/api/site/preview"),
  apiSave: post("/api/site/save"),
  apiMove: post("/api/site/move"),
  apiDelete: post("/api/site/delete"),
  apiDevImport: post("/api/dev/import"),
  apiDevImportSite: post("/api/dev/import-site"),
  siteRoot: get("/:site"),
  siteAssets: get("/:site/assets"),
  sitePluginTabGet: get("/:site/plugins/:pluginId/:tabId"),
  sitePluginTabPost: post("/:site/plugins/:pluginId/:tabId"),
  siteEditQuery: get("/:site/edit"),
  siteEditPage: get("/:site/edit/*path"),
});

export function createTeaCmsRouter(deps: TeaCmsRouterDeps) {
  const router = createRouter();

  function redirectToLogin(url: URL): Response {
    const bounce = new URL("/bounce", deps.getAuthOrigin(url));
    bounce.searchParams.set("next", url.toString());
    return Response.redirect(bounce.toString(), 303);
  }

  router.map(cmsRoutes, {
    actions: {
      async authCallback({ url }) {
        const token = url.searchParams.get("token") ?? "";
        const next = url.searchParams.get("next") ?? "/";
        const safeNext = next.startsWith("/") ? next : "/";
        const session = await unsealAuthBounce(
          token,
          url.origin,
          deps.getSessionSecret(),
        );
        if (!session) {
          return new Response("Invalid or expired auth token", { status: 401 });
        }
        const sealed = await sealSession(session, deps.getSessionSecret());
        return new Response(null, {
          status: 303,
          headers: {
            Location: safeNext,
            "Set-Cookie": buildSessionCookie(sealed, url.origin),
          },
        });
      },

      async root({ request, url }) {
        const session = await deps.getSession(request);
        if (!session) return redirectToLogin(url);
        const firstSite = deps.getAccessibleSiteIds(session)[0] ?? "jack";
        return Response.redirect(`${url.origin}/${firstSite}`, 303);
      },

      async siteRoot({ request, url, params }) {
        const session = await deps.getSession(request);
        if (!session) return redirectToLogin(url);
        const siteId = parseSiteId(params.site);
        if (!siteId) return new Response("Unknown site", { status: 404 });
        if (!(await deps.canAccessSite(session, siteId))) {
          return new Response("Forbidden", { status: 403 });
        }
        const pages = await deps.listSitePages(siteId);
        const paths = new Set(pages.map((p) => p.path));
        const first = paths.has("home")
          ? "home"
          : paths.has("about")
            ? "about"
            : (pages[0]?.path ?? "home");
        return Response.redirect(`${url.origin}/${siteId}/edit/${first}`, 303);
      },

      async siteAssets({ request, url, params }) {
        const session = await deps.getSession(request);
        if (!session) return redirectToLogin(url);
        const siteId = parseSiteId(params.site);
        if (!siteId) return new Response("Unknown site", { status: 404 });
        if (!(await deps.canAccessSite(session, siteId))) {
          return new Response("Forbidden", { status: 403 });
        }
        const [pages, stats] = await Promise.all([
          deps.listSitePages(siteId),
          deps.getSiteStats(siteId, url.origin),
        ]);
        return deps.renderAssetsHtml({
          user: { did: session.did, handle: session.handle },
          localDomain: deps.getLocalDomain(),
          siteId,
          siteIds: deps.getAccessibleSiteIds(session),
          pages,
          stats,
          sitePublicOrigin: deps.getSitePublicOrigin(url, siteId),
          clankOrigin: deps.getClankOrigin(url),
          authOrigin: deps.getAuthOrigin(url),
        });
      },

      async sitePluginTabGet({ request, url, params }) {
        const session = await deps.getSession(request);
        if (!session) return redirectToLogin(url);
        const siteId = parseSiteId(params.site);
        if (!siteId) return new Response("Unknown site", { status: 404 });
        if (!(await deps.canAccessSite(session, siteId))) {
          return new Response("Forbidden", { status: 403 });
        }
        if (!deps.handlePluginAdminTab) {
          return new Response("Plugins not configured", { status: 404 });
        }
        return deps.handlePluginAdminTab({
          request,
          url,
          siteId,
          siteIds: deps.getAccessibleSiteIds(session),
          session,
          pluginId: params.pluginId ?? "",
          tabId: params.tabId ?? "",
          localDomain: deps.getLocalDomain(),
          sitePublicOrigin: deps.getSitePublicOrigin(url, siteId),
          clankOrigin: deps.getClankOrigin(url),
          authOrigin: deps.getAuthOrigin(url),
        });
      },

      async sitePluginTabPost({ request, url, params }) {
        const session = await deps.getSession(request);
        if (!session) return new Response("Unauthorized", { status: 401 });
        const siteId = parseSiteId(params.site);
        if (!siteId) return new Response("Unknown site", { status: 404 });
        if (!(await deps.canAccessSite(session, siteId))) {
          return new Response("Forbidden", { status: 403 });
        }
        if (!deps.handlePluginAdminTab) {
          return new Response("Plugins not configured", { status: 404 });
        }
        return deps.handlePluginAdminTab({
          request,
          url,
          siteId,
          siteIds: deps.getAccessibleSiteIds(session),
          session,
          pluginId: params.pluginId ?? "",
          tabId: params.tabId ?? "",
          localDomain: deps.getLocalDomain(),
          sitePublicOrigin: deps.getSitePublicOrigin(url, siteId),
          clankOrigin: deps.getClankOrigin(url),
          authOrigin: deps.getAuthOrigin(url),
        });
      },

      async siteEditQuery({ request, url, params }) {
        const session = await deps.getSession(request);
        if (!session) return redirectToLogin(url);
        const siteId = parseSiteId(params.site);
        if (!siteId) return new Response("Unknown site", { status: 404 });
        if (!(await deps.canAccessSite(session, siteId))) {
          return new Response("Forbidden", { status: 403 });
        }
        const routeId =
          deps.canonicalRouteId(url.searchParams.get("path") ?? "home") ||
          "home";
        return Response.redirect(
          `${url.origin}/${siteId}/edit/${routeId}`,
          303,
        );
      },

      async siteEditPage({ request, url, params }) {
        const session = await deps.getSession(request);
        if (!session) return redirectToLogin(url);
        const siteId = parseSiteId(params.site);
        if (!siteId) return new Response("Unknown site", { status: 404 });
        if (!(await deps.canAccessSite(session, siteId))) {
          return new Response("Forbidden", { status: 403 });
        }
        const routeId =
          deps.canonicalRouteId(decodeURIComponent(params.path ?? "home")) ||
          "home";
        const [pages, stats, chrome] = await Promise.all([
          deps.listSitePages(siteId),
          deps.getSiteStats(siteId, url.origin),
          deps.getSiteChrome(siteId),
        ]);
        return deps.renderEditorHtml({
          user: { did: session.did, handle: session.handle },
          localDomain: deps.getLocalDomain(),
          siteId,
          siteIds: deps.getAccessibleSiteIds(session),
          routeId,
          pages,
          stats,
          chrome,
          origin: url.origin,
          sitePublicOrigin: deps.getSitePublicOrigin(url, siteId),
          clankOrigin: deps.getClankOrigin(url),
          authOrigin: deps.getAuthOrigin(url),
        });
      },

      async apiSiteWs({ request, url }) {
        const session = await deps.getSession(request);
        if (!session) return new Response("Unauthorized", { status: 401 });
        const siteId =
          parseSiteId(url.searchParams.get("site") ?? "jack") ?? "jack";
        if (!(await deps.canAccessSite(session, siteId))) {
          return new Response("Forbidden", { status: 403 });
        }
        if (!deps.connectSiteWs) {
          return new Response("WebSocket not configured", { status: 501 });
        }
        return deps.connectSiteWs(siteId, session, request);
      },

      async apiAssets({ request, url }) {
        const session = await deps.getSession(request);
        if (!session) return new Response("Unauthorized", { status: 401 });
        const siteId =
          parseSiteId(url.searchParams.get("site") ?? "jack") ?? "jack";
        if (!(await deps.canAccessSite(session, siteId))) {
          return new Response("Forbidden", { status: 403 });
        }
        return Response.json(await deps.getSiteStats(siteId, url.origin));
      },

      async apiAssetUpload({ request, url }) {
        const session = await deps.getSession(request);
        if (!session) return new Response("Unauthorized", { status: 401 });
        const siteId =
          parseSiteId(url.searchParams.get("site") ?? "jack") ?? "jack";
        if (!(await deps.canAccessSite(session, siteId))) {
          return new Response("Forbidden", { status: 403 });
        }
        const form = await request.formData();
        const file = form.get("file");
        const folder = String(form.get("folder") ?? "").trim();
        if (!(file instanceof File)) {
          return new Response("Missing file", { status: 400 });
        }
        const res = await deps.uploadSiteAssetToR2(
          siteId,
          session,
          file,
          folder || undefined,
        );
        if (!res.ok) {
          return Response.json({ error: res.error }, { status: res.status });
        }
        return Response.json({ ok: true, asset: res.asset });
      },

      async apiAssetRename({ request }) {
        const session = await deps.getSession(request);
        if (!session) return new Response("Unauthorized", { status: 401 });
        const body = (await request.json()) as {
          site?: string;
          fromName?: string;
          toName?: string;
        };
        const siteId = parseSiteId(body.site) ?? "jack";
        if (!(await deps.canAccessSite(session, siteId))) {
          return new Response("Forbidden", { status: 403 });
        }
        if (!body.fromName || !body.toName) {
          return Response.json(
            { error: "Missing fromName or toName" },
            { status: 400 },
          );
        }
        const res = await deps.renameSiteAssetInR2(
          siteId,
          session,
          body.fromName,
          body.toName,
        );
        if (!res.ok) {
          return Response.json({ error: res.error }, { status: res.status });
        }
        return Response.json(res);
      },

      async apiAssetDelete({ request }) {
        const session = await deps.getSession(request);
        if (!session) return new Response("Unauthorized", { status: 401 });
        const body = (await request.json()) as { site?: string; name?: string };
        const siteId = parseSiteId(body.site) ?? "jack";
        if (!(await deps.canAccessSite(session, siteId))) {
          return new Response("Forbidden", { status: 403 });
        }
        if (!body.name) return new Response("Missing name", { status: 400 });
        const res = await deps.deleteSiteAssetFromR2(
          siteId,
          session,
          body.name,
        );
        return Response.json({ ok: res.ok }, { status: res.status });
      },

      async apiQuota({ request }) {
        const session = await deps.getSession(request);
        if (!session) return new Response("Unauthorized", { status: 401 });
        if (!deps.isOperator(session)) {
          return new Response("Only operator can adjust site quotas", {
            status: 403,
          });
        }
        const body = (await request.json()) as {
          site?: string;
          quotaMb?: number;
        };
        const siteId = parseSiteId(body.site) ?? "jack";
        const mb = Number(body.quotaMb);
        if (!Number.isFinite(mb) || mb < 1 || mb > 10240) {
          return new Response("Quota must be between 1 and 10240 MB", {
            status: 400,
          });
        }
        const quotaBytes = Math.round(mb * 1024 * 1024);
        const rpc = await deps.callSiteRpc(siteId, session, "setSetting", {
          key: "quota_bytes",
          value: String(quotaBytes),
        });
        if (!rpc.ok)
          return new Response(rpc.error ?? "Failed", { status: rpc.status });
        return Response.json({ ok: true, quotaBytes });
      },

      async apiPreview({ request, url }) {
        const session = await deps.getSession(request);
        if (!session) return new Response("Unauthorized", { status: 401 });
        const body = (await request.json()) as {
          site?: string;
          path?: string;
          title?: string;
          subtitle?: string;
          content?: string;
        };
        const siteId = parseSiteId(body.site) ?? "jack";
        if (!(await deps.canAccessSite(session, siteId))) {
          return new Response("Forbidden", { status: 403 });
        }
        const [pages, chrome] = await Promise.all([
          deps.listSitePages(siteId),
          deps.getSiteChrome(siteId),
        ]);
        const html = await deps.renderPreviewHtml({
          siteId,
          path: body.path ?? "home",
          title: body.title ?? "",
          subtitle: body.subtitle || undefined,
          content: body.content ?? "",
          pages,
          chrome,
          origin: url.origin,
        });
        return new Response(html, {
          status: 200,
          headers: { "Content-Type": "text/html; charset=utf-8" },
        });
      },

      async apiSave({ request, url }) {
        const session = await deps.getSession(request);
        if (!session) return new Response("Unauthorized", { status: 401 });
        const body = (await request.json()) as {
          site?: string;
          rkey?: string;
          path?: string;
          title?: string;
          subtitle?: string;
          content?: string;
          visibility?: "public" | "private";
        };
        const siteId = parseSiteId(body.site) ?? "jack";
        if (!(await deps.canAccessSite(session, siteId))) {
          return new Response("Forbidden", { status: 403 });
        }
        const routeId = deps.canonicalRouteId(body.path ?? "home") || "home";
        const rkey = (body.rkey?.trim() || routeId.replace(/\//g, "-")).slice(
          0,
          64,
        );
        const visibility = body.visibility === "private" ? "private" : "public";
        const rpc = await deps.callSiteRpc(siteId, session, "savePage", {
          rkey,
          path: routeId,
          title: (body.title ?? "").trim() || routeId,
          subtitle: body.subtitle?.trim() ?? "",
          content: body.content ?? "",
          visibility,
          theme: siteId,
          syncPds: visibility === "public",
        });
        if (!rpc.ok)
          return new Response(rpc.error ?? "Save failed", {
            status: rpc.status,
          });
        const publicOrigin = deps.getSitePublicOrigin(url, siteId);
        return Response.json({
          ok: true,
          site: siteId,
          rkey,
          path: routeId,
          url:
            routeId === "home"
              ? `${publicOrigin}/`
              : `${publicOrigin}/${routeId}`,
        });
      },

      async apiMove({ request }) {
        const session = await deps.getSession(request);
        if (!session) return new Response("Unauthorized", { status: 401 });
        const body = (await request.json()) as {
          site?: string;
          fromRkey?: string;
          toPath?: string;
        };
        const siteId = parseSiteId(body.site) ?? "jack";
        if (!(await deps.canAccessSite(session, siteId))) {
          return new Response("Forbidden", { status: 403 });
        }
        const fromRkey = body.fromRkey?.trim();
        const nextRouteId = deps.canonicalRouteId(body.toPath ?? "");
        if (!fromRkey || !nextRouteId) {
          return new Response("Missing fromRkey or toPath", { status: 400 });
        }
        const toRkey = nextRouteId.replace(/\//g, "-").slice(0, 64);
        const rpc = await deps.callSiteRpc(siteId, session, "movePage", {
          fromRkey,
          toRkey,
          toPath: nextRouteId,
        });
        if (!rpc.ok)
          return new Response(rpc.error ?? "Move failed", {
            status: rpc.status,
          });
        return Response.json({
          ok: true,
          site: siteId,
          path: nextRouteId,
          rkey: toRkey,
          url: `/${siteId}/edit/${nextRouteId}`,
        });
      },

      async apiDelete({ request }) {
        const session = await deps.getSession(request);
        if (!session) return new Response("Unauthorized", { status: 401 });
        const body = (await request.json()) as { site?: string; rkey?: string };
        const siteId = parseSiteId(body.site) ?? "jack";
        if (!(await deps.canAccessSite(session, siteId))) {
          return new Response("Forbidden", { status: 403 });
        }
        if (!body.rkey?.trim())
          return new Response("Missing rkey", { status: 400 });
        const rpc = await deps.callSiteRpc(siteId, session, "deletePage", {
          rkey: body.rkey.trim(),
        });
        if (!rpc.ok)
          return new Response(rpc.error ?? "Delete failed", {
            status: rpc.status,
          });
        return Response.json({ ok: true });
      },

      async apiDevImport({ request }) {
        if (!deps.isDevLocalPds()) {
          return new Response("Not available outside local dev mode", {
            status: 404,
          });
        }
        const body = (await request.json()) as {
          replace?: boolean;
          entries?: Array<{
            rkey: string;
            path?: string;
            title: string;
            subtitle?: string;
            ogImage?: string;
            customLayout?: string;
            content: string;
            createdAt?: string;
          }>;
        };
        const { imported } = await deps.devImportSite("jack", body);
        return Response.json({ ok: true, site: "jack", imported });
      },

      async apiDevImportSite({ request }) {
        if (!deps.isDevLocalPds()) {
          return new Response("Not available outside local dev mode", {
            status: 404,
          });
        }
        const body = (await request.json()) as {
          site?: string;
          replace?: boolean;
          replaceAssets?: boolean;
          chrome?: unknown;
          assets?: Array<{
            name: string;
            contentType?: string;
            base64: string;
          }>;
          entries?: Array<{
            rkey: string;
            path?: string;
            title: string;
            subtitle?: string;
            content: string;
            createdAt?: string;
          }>;
        };
        const siteId = parseSiteId(body.site) ?? "andrew";
        const { imported } = await deps.devImportSite(siteId, body);
        return Response.json({ ok: true, site: siteId, imported });
      },
    },
  });

  return router;
}

const publicSiteRoutes = route({
  authCallback: get("/_auth/callback"),
  pluginPublicGet: get("/_plugins/:pluginId/*subpath"),
  pluginPublicPost: post("/_plugins/:pluginId/*subpath"),
  home: get("/"),
  page: get("/*path"),
});

export function createPublicSiteRouter(
  siteId: "andrew" | "luke",
  deps: TeaCmsRouterDeps,
) {
  const router = createRouter();

  async function serve(request: Request, url: URL, routeId: string) {
    const [session, pages, chrome] = await Promise.all([
      deps.getSession(request),
      deps.listSitePages(siteId),
      deps.getSiteChrome(siteId),
    ]);
    const canViewPrivate = session
      ? await deps.canAccessSite(session, siteId)
      : false;
    const out = await deps.renderStandaloneSiteHtml({
      siteId,
      routeId,
      url,
      pages,
      chrome,
      canViewPrivate,
    });
    if (out.needsAuth) {
      if (!session) {
        const bounce = new URL("/bounce", deps.getAuthOrigin(url));
        bounce.searchParams.set("next", url.toString());
        return Response.redirect(bounce.toString(), 303);
      }
      return new Response("Private page", { status: 403 });
    }
    return out.response ?? new Response("Not found", { status: out.status });
  }

  router.map(publicSiteRoutes, {
    actions: {
      async authCallback({ url }) {
        const token = url.searchParams.get("token") ?? "";
        const next = url.searchParams.get("next") ?? "/";
        const safeNext = next.startsWith("/") ? next : "/";
        const session = await unsealAuthBounce(
          token,
          url.origin,
          deps.getSessionSecret(),
        );
        if (!session) {
          return new Response("Invalid or expired auth token", { status: 401 });
        }
        const sealed = await sealSession(session, deps.getSessionSecret());
        return new Response(null, {
          status: 303,
          headers: {
            Location: safeNext,
            "Set-Cookie": buildSessionCookie(sealed, url.origin),
          },
        });
      },

      async pluginPublicGet({ request, url, params }) {
        if (!deps.handlePublicPluginRequest) {
          return new Response("Not found", { status: 404 });
        }
        return deps.handlePublicPluginRequest({
          request,
          url,
          siteId,
          pluginId: params.pluginId ?? "",
          subpath: params.subpath ?? "",
        });
      },

      async pluginPublicPost({ request, url, params }) {
        if (!deps.handlePublicPluginRequest) {
          return new Response("Not found", { status: 404 });
        }
        return deps.handlePublicPluginRequest({
          request,
          url,
          siteId,
          pluginId: params.pluginId ?? "",
          subpath: params.subpath ?? "",
        });
      },

      async home({ request, url }) {
        return serve(request, url, "home");
      },

      async page({ request, url, params }) {
        const routeId =
          deps.canonicalRouteId(decodeURIComponent(params.path ?? "home")) ||
          "home";
        return serve(request, url, routeId);
      },
    },
  });

  return router;
}
