import { createRouter } from "remix/router";
import { get, post, route } from "remix/routes";
import {
  buildClearSessionCookies,
  handleAuthBounceCallback,
  type PdsSession,
} from "@harrhy/atproto";
import { redirectToAuthBounce } from "@harrhy/orbit/http";
import {
  canonicalRouteId,
  validateTeaCmsAssetUpload,
  type SitePageRow,
} from "./site-orb.ts";

export type SiteId = string;

export {
  BLOCKED_ASSET_EXTENSIONS,
  BLOCKED_ASSET_MIME_TYPES,
  canonicalRouteId,
  computeTeaCmsPageBytes,
  hasBlockedAssetExtension,
  MAX_TEACMS_PAGE_BYTES,
  sanitizeAssetPath,
  validateTeaCmsAssetUpload,
} from "./site-orb.ts";

export const MAX_TEACMS_ASSET_UPLOAD_BYTES = 100 * 1024 * 1024;

function safeDecodePath(raw: string | undefined): string | null {
  try {
    return (raw ?? "").split("/").map(decodeURIComponent).join("/");
  } catch {
    return null;
  }
}

export interface TeaCmsRouterDeps {
  knownSiteIds: readonly SiteId[];
  defaultSiteId?: SiteId;
  getSession(request: Request): Promise<PdsSession | null>;
  getAuthOrigin(url: URL): string;
  getSitePublicOrigin(url: URL, siteId: SiteId): string;
  getLocalDomain(): string;
  getSessionSecret(): string;
  isDevLocalPds(): boolean;
  verifyAdminImportBearer?(request: Request): boolean;
  isOperator(session: PdsSession): boolean;
  canAccessSite(session: PdsSession, siteId: SiteId): Promise<boolean>;
  getAccessibleSiteIds(session: PdsSession): Promise<SiteId[]> | SiteId[];
  canonicalRouteId?(raw: string): string;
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
      refBoards?: Array<{
        boardId?: string;
        title: string;
        canvas: unknown;
        linkPreviews?: Array<{
          url: string;
          title: string;
          description?: string;
          imageUrl?: string | null;
          videoUrl?: string | null;
          siteName?: string;
        }>;
        replace?: boolean;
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
    authOrigin: string;
  }): Promise<Response>;
  renderAssetsHtml(props: {
    user: { did: string; handle: string };
    isOperator: boolean;
    localDomain: string;
    siteId: SiteId;
    siteIds: SiteId[];
    pages: SitePageRow[];
    stats: Awaited<ReturnType<TeaCmsRouterDeps["getSiteStats"]>>;
    origin?: string;
    sitePublicOrigin: string;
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
    siteId: SiteId;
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
    authOrigin: string;
  }): Promise<Response>;
  handlePublicPluginRequest?(props: {
    request: Request;
    url: URL;
    siteId: SiteId;
    pluginId: string;
    subpath: string;
  }): Promise<Response>;
  serveDefaultSiteAsset?(request: Request, name: string): Promise<Response>;
  serveSiteAsset?(
    siteId: SiteId,
    request: Request,
    name: string,
  ): Promise<Response>;
}

function resolveKnownSiteId(
  raw: string | null | undefined,
  deps: Pick<TeaCmsRouterDeps, "knownSiteIds" | "defaultSiteId">,
  fallback?: SiteId,
): SiteId | null {
  const trimmed = raw?.trim();
  if (trimmed) {
    return deps.knownSiteIds.includes(trimmed) ? trimmed : null;
  }
  const resolvedFallback =
    fallback ?? deps.defaultSiteId ?? deps.knownSiteIds[0];
  return resolvedFallback && deps.knownSiteIds.includes(resolvedFallback)
    ? resolvedFallback
    : null;
}

export const cmsRoutes = route({
  authCallback: get("/_auth/callback"),
  logout: post("/logout"),
  pluginPublicGet: get("/_plugins/:pluginId/*subpath"),
  legacyAsset: get("/asset/*path"),
  root: get("/"),
  apiSiteWs: get("/api/site/ws"),
  apiAssetUpload: post("/api/site/assets/upload"),
  apiPreview: post("/api/site/preview"),
  apiDevImport: post("/api/dev/import"),
  apiDevImportSite: post("/api/dev/import-site"),
  apiAdminImportSite: post("/api/admin/import-site"),
  siteRoot: get("/:site"),
  siteAssets: get("/:site/assets"),
  sitePluginTabGet: get("/:site/plugins/:pluginId/:tabId"),
  sitePluginTabPost: post("/:site/plugins/:pluginId/:tabId"),
  siteEditQuery: get("/:site/edit"),
  siteEditPage: get("/:site/edit/*path"),
});

export function createTeaCmsRouter(deps: TeaCmsRouterDeps) {
  const router = createRouter();
  const normalizeRoute = deps.canonicalRouteId ?? canonicalRouteId;

  function redirectToLogin(url: URL): Response {
    return redirectToAuthBounce(deps.getAuthOrigin(url), url.toString());
  }

  router.map(cmsRoutes, {
    actions: {
      async authCallback({ request }) {
        return handleAuthBounceCallback(request, deps.getSessionSecret());
      },

      logout({ url }) {
        const headers = new Headers({
          Location: `${deps.getAuthOrigin(url)}/`,
        });
        for (const cookie of buildClearSessionCookies(url.origin)) {
          headers.append("Set-Cookie", cookie);
        }
        return new Response(null, { status: 303, headers });
      },

      async pluginPublicGet({ request, url, params }) {
        if (!deps.handlePublicPluginRequest) {
          return new Response("Not found", { status: 404 });
        }
        return deps.handlePublicPluginRequest({
          request,
          url,
          siteId: deps.defaultSiteId ?? deps.knownSiteIds[0] ?? "jack",
          pluginId: params.pluginId ?? "",
          subpath: params.subpath ?? "",
        });
      },

      async legacyAsset({ request, params }) {
        if (!deps.serveDefaultSiteAsset && !deps.serveSiteAsset) {
          return new Response("Not found", { status: 404 });
        }
        const name = safeDecodePath(params.path);
        if (name === null) return new Response("Bad path", { status: 400 });
        if (deps.serveDefaultSiteAsset) {
          return deps.serveDefaultSiteAsset(request, name);
        }
        const fallbackSite =
          deps.defaultSiteId ?? deps.knownSiteIds[0] ?? "jack";
        return deps.serveSiteAsset!(fallbackSite, request, name);
      },

      async root({ request, url }) {
        const session = await deps.getSession(request);
        if (!session) return redirectToLogin(url);
        const accessible = await deps.getAccessibleSiteIds(session);
        const firstSite = accessible[0];
        if (!firstSite) {
          return new Response("No accessible sites", { status: 403 });
        }
        return Response.redirect(`${url.origin}/${firstSite}`, 303);
      },

      async siteRoot({ request, url, params }) {
        const session = await deps.getSession(request);
        if (!session) return redirectToLogin(url);
        const siteId = params.site
          ? resolveKnownSiteId(params.site, deps)
          : null;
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
        const siteId = params.site
          ? resolveKnownSiteId(params.site, deps)
          : null;
        if (!siteId) return new Response("Unknown site", { status: 404 });
        if (!(await deps.canAccessSite(session, siteId))) {
          return new Response("Forbidden", { status: 403 });
        }
        const [pages, stats, siteIds] = await Promise.all([
          deps.listSitePages(siteId),
          deps.getSiteStats(siteId, url.origin),
          deps.getAccessibleSiteIds(session),
        ]);
        return deps.renderAssetsHtml({
          user: { did: session.did, handle: session.handle },
          isOperator: deps.isOperator(session),
          localDomain: deps.getLocalDomain(),
          siteId,
          siteIds,
          pages,
          stats,
          origin: url.origin,
          sitePublicOrigin: deps.getSitePublicOrigin(url, siteId),
          authOrigin: deps.getAuthOrigin(url),
        });
      },

      async sitePluginTabGet({ request, url, params }) {
        const session = await deps.getSession(request);
        if (!session) return redirectToLogin(url);
        const siteId = params.site
          ? resolveKnownSiteId(params.site, deps)
          : null;
        if (!siteId) return new Response("Unknown site", { status: 404 });
        if (!(await deps.canAccessSite(session, siteId))) {
          return new Response("Forbidden", { status: 403 });
        }
        if (!deps.handlePluginAdminTab) {
          return new Response("Plugins not configured", { status: 404 });
        }
        const siteIds = await deps.getAccessibleSiteIds(session);
        return deps.handlePluginAdminTab({
          request,
          url,
          siteId,
          siteIds,
          session,
          pluginId: params.pluginId ?? "",
          tabId: params.tabId ?? "",
          localDomain: deps.getLocalDomain(),
          sitePublicOrigin: deps.getSitePublicOrigin(url, siteId),
          authOrigin: deps.getAuthOrigin(url),
        });
      },

      async sitePluginTabPost({ request, url, params }) {
        const session = await deps.getSession(request);
        if (!session) return new Response("Unauthorized", { status: 401 });
        const siteId = params.site
          ? resolveKnownSiteId(params.site, deps)
          : null;
        if (!siteId) return new Response("Unknown site", { status: 404 });
        if (!(await deps.canAccessSite(session, siteId))) {
          return new Response("Forbidden", { status: 403 });
        }
        if (!deps.handlePluginAdminTab) {
          return new Response("Plugins not configured", { status: 404 });
        }
        const siteIds = await deps.getAccessibleSiteIds(session);
        return deps.handlePluginAdminTab({
          request,
          url,
          siteId,
          siteIds,
          session,
          pluginId: params.pluginId ?? "",
          tabId: params.tabId ?? "",
          localDomain: deps.getLocalDomain(),
          sitePublicOrigin: deps.getSitePublicOrigin(url, siteId),
          authOrigin: deps.getAuthOrigin(url),
        });
      },

      async siteEditQuery({ request, url, params }) {
        const session = await deps.getSession(request);
        if (!session) return redirectToLogin(url);
        const siteId = params.site
          ? resolveKnownSiteId(params.site, deps)
          : null;
        if (!siteId) return new Response("Unknown site", { status: 404 });
        if (!(await deps.canAccessSite(session, siteId))) {
          return new Response("Forbidden", { status: 403 });
        }
        const routeId =
          normalizeRoute(url.searchParams.get("path") ?? "home") || "home";
        return Response.redirect(
          `${url.origin}/${siteId}/edit/${routeId}`,
          303,
        );
      },

      async siteEditPage({ request, url, params }) {
        const session = await deps.getSession(request);
        if (!session) return redirectToLogin(url);
        const siteId = params.site
          ? resolveKnownSiteId(params.site, deps)
          : null;
        if (!siteId) return new Response("Unknown site", { status: 404 });
        if (!(await deps.canAccessSite(session, siteId))) {
          return new Response("Forbidden", { status: 403 });
        }
        const decodedPath = safeDecodePath(params.path ?? "home");
        if (decodedPath === null) {
          return new Response("Bad path", { status: 400 });
        }
        const routeId = normalizeRoute(decodedPath) || "home";
        const [pages, stats, chrome, siteIds] = await Promise.all([
          deps.listSitePages(siteId),
          deps.getSiteStats(siteId, url.origin),
          deps.getSiteChrome(siteId),
          deps.getAccessibleSiteIds(session),
        ]);
        return deps.renderEditorHtml({
          user: { did: session.did, handle: session.handle },
          localDomain: deps.getLocalDomain(),
          siteId,
          siteIds,
          routeId,
          pages,
          stats,
          chrome,
          origin: url.origin,
          sitePublicOrigin: deps.getSitePublicOrigin(url, siteId),
          authOrigin: deps.getAuthOrigin(url),
        });
      },

      async apiSiteWs({ request, url }) {
        const session = await deps.getSession(request);
        if (!session) return new Response("Unauthorized", { status: 401 });
        const siteId = resolveKnownSiteId(url.searchParams.get("site"), deps);
        if (!siteId) return new Response("Unknown site", { status: 404 });
        if (!(await deps.canAccessSite(session, siteId))) {
          return new Response("Forbidden", { status: 403 });
        }
        if (!deps.connectSiteWs) {
          return new Response("WebSocket not configured", { status: 501 });
        }
        return deps.connectSiteWs(siteId, session, request);
      },

      async apiAssetUpload({ request, url }) {
        const session = await deps.getSession(request);
        if (!session) return new Response("Unauthorized", { status: 401 });
        const siteId = resolveKnownSiteId(url.searchParams.get("site"), deps);
        if (!siteId) return new Response("Unknown site", { status: 404 });
        if (!(await deps.canAccessSite(session, siteId))) {
          return new Response("Forbidden", { status: 403 });
        }
        const rawContentLength = request.headers.get("Content-Length");
        if (rawContentLength !== null) {
          const contentLength = Number(rawContentLength);
          if (!Number.isFinite(contentLength) || contentLength < 0) {
            return Response.json(
              { error: "Invalid Content-Length header" },
              { status: 400 },
            );
          }
          if (contentLength > MAX_TEACMS_ASSET_UPLOAD_BYTES + 64 * 1024) {
            return Response.json(
              { error: "Upload exceeds maximum single-file size (100 MB)." },
              { status: 413 },
            );
          }
          const stats = await deps.getSiteStats(siteId, url.origin);
          const maxExistingUploadedBytes = stats.assets.reduce(
            (max, a) =>
              a.source === "uploaded" && a.size > max ? a.size : max,
            0,
          );
          const overhead = Math.min(
            16 * 1024,
            Math.floor(stats.quotaBytes * 0.25),
          );
          if (
            stats.totalBytes - maxExistingUploadedBytes + contentLength >
            stats.quotaBytes + overhead
          ) {
            return Response.json(
              {
                error: `Upload exceeds site storage limit (${Math.round(stats.quotaBytes / (1024 * 1024))} MB).`,
              },
              { status: 413 },
            );
          }
        }
        const form = await request.formData();
        const file = form.get("file");
        const folder = String(form.get("folder") ?? "").trim();
        if (!(file instanceof File)) {
          return new Response("Missing file", { status: 400 });
        }
        if (file.size > MAX_TEACMS_ASSET_UPLOAD_BYTES) {
          return Response.json(
            { error: "Upload exceeds maximum single-file size (100 MB)." },
            { status: 413 },
          );
        }
        const uploadCheck = validateTeaCmsAssetUpload(file.name, file.type);
        if (!uploadCheck.ok) {
          return Response.json(
            { error: uploadCheck.error },
            { status: uploadCheck.status },
          );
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
        const siteId = resolveKnownSiteId(body.site, deps);
        if (!siteId) return new Response("Unknown site", { status: 404 });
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

      async apiDevImport({ request }) {
        if (!deps.isDevLocalPds()) {
          return new Response("Not available outside local dev mode", {
            status: 404,
          });
        }
        const siteId = resolveKnownSiteId(undefined, deps);
        if (!siteId) return new Response("Unknown site", { status: 404 });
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
        const { imported } = await deps.devImportSite(siteId, body);
        return Response.json({ ok: true, site: siteId, imported });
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
        const siteId = resolveKnownSiteId(
          body.site,
          deps,
          deps.knownSiteIds[1] ?? deps.knownSiteIds[0],
        );
        if (!siteId) return new Response("Unknown site", { status: 404 });
        const { imported } = await deps.devImportSite(siteId, body);
        return Response.json({ ok: true, site: siteId, imported });
      },

      async apiAdminImportSite({ request }) {
        if (!deps.verifyAdminImportBearer?.(request)) {
          return new Response("Unauthorized", { status: 401 });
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
            ogImage?: string;
            customLayout?: string;
            content: string;
            createdAt?: string;
          }>;
        };
        const siteId = resolveKnownSiteId(body.site, deps);
        if (!siteId) return new Response("Unknown site", { status: 404 });
        const { imported } = await deps.devImportSite(siteId, body);
        return Response.json({ ok: true, site: siteId, imported });
      },
    },
  });

  return router;
}

export const publicSiteRoutes = route({
  authCallback: get("/_auth/callback"),
  pluginPublicGet: get("/_plugins/:pluginId/*subpath"),
  pluginPublicPost: post("/_plugins/:pluginId/*subpath"),
  asset: get("/asset/*path"),
  home: get("/"),
  page: get("/*path"),
});

export function createPublicSiteRouter(siteId: SiteId, deps: TeaCmsRouterDeps) {
  const router = createRouter();
  const normalizeRoute = deps.canonicalRouteId ?? canonicalRouteId;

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
      async authCallback({ request }) {
        return handleAuthBounceCallback(request, deps.getSessionSecret());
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

      async asset({ request, params }) {
        const name = safeDecodePath(params.path);
        if (name === null) return new Response("Bad path", { status: 400 });
        if (deps.serveSiteAsset) {
          return deps.serveSiteAsset(siteId, request, name);
        }
        if (deps.serveDefaultSiteAsset) {
          return deps.serveDefaultSiteAsset(request, name);
        }
        return new Response("Not found", { status: 404 });
      },

      async home({ request, url }) {
        return serve(request, url, "home");
      },

      async page({ request, url, params }) {
        const decodedPath = safeDecodePath(params.path ?? "home");
        if (decodedPath === null) {
          return new Response("Bad path", { status: 400 });
        }
        const routeId = normalizeRoute(decodedPath) || "home";
        return serve(request, url, routeId);
      },
    },
  });

  return router;
}
