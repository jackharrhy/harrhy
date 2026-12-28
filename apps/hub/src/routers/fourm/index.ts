import {
  AtprotoPdsClient,
  readSessionFromRequest,
  type PdsSession,
} from "@harrhy/atproto";
import { createRouter } from "remix/router";
import {
  getFourmOrbStub,
  getLocalDomain,
  getSessionSecret,
  isDevLocalPds,
  type HubEnv,
} from "../../env.ts";
import { getAuthStoreStub } from "../../orb-bindings.gen.ts";
import { buildSubdomainOrigin, getCookieDomain } from "../../host-routing.ts";
import { wantsHtml } from "../../views/error-page.ts";
import { counterDocument, counterJSON } from "../../fourm/counter-widget.ts";
import { pagesFeed } from "../../fourm/feeds.ts";
import { wantsJSON } from "../../fourm/http.ts";
import { playerDocument, playerJSON } from "../../fourm/player-widget.ts";
import { statusDocument, statusJSON } from "../../fourm/status-widget.ts";
import {
  buildFourmMainOrigin,
  buildFourmUserOrigin,
  extractFourmUserSubdomain,
  toFourmSubdomain,
} from "../../fourm/subdomain.ts";
import { webringDocument, webringJSON } from "../../fourm/webring-widget.ts";
import { FourmError } from "../../orbs/fourm/store/index.ts";
import {
  pageBody,
  profileBody,
  rawMemberPage,
} from "../../views/fourm/index.ts";
import { createAdminActions } from "./admin.tsx";
import { createForumActions } from "./forum.tsx";
import {
  createFourmRouterContext,
  fourmRoutes,
  htmlResponse,
  renderFourmError,
  type FourmClient,
  type FourmRouterContext,
  type FourmRouterDeps,
} from "./helpers.tsx";
import { createPublicActions, serveFourmUpload } from "./public.tsx";
import { createSettingsActions } from "./settings.tsx";
import { createSocialActions } from "./social.tsx";

const MAIN_ORIGIN_REDIRECT_PREFIXES = [
  "/forum",
  "/lineage",
  "/settings",
  "/login",
  "/auth/start",
  "/register",
  "/how-to",
  "/cli",
  "/design",
  "/chat",
  "/guestbooks",
  "/guestbook-universe",
] as const;

function redirect302(location: string): Response {
  return new Response(null, { status: 302, headers: { Location: location } });
}

function decodeSegment(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

function decodeSlugPath(raw: string): string | null {
  try {
    return raw
      .split("/")
      .map((s) => decodeURIComponent(s))
      .join("/");
  } catch {
    return null;
  }
}

function encodeSlugPath(slug: string): string {
  return slug
    .split("/")
    .map((s) => encodeURIComponent(s))
    .join("/");
}

function matchesMainRedirectPrefix(pathname: string): boolean {
  return MAIN_ORIGIN_REDIRECT_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

async function renderSubdomainProfile(
  ctx: FourmRouterContext,
  username: string,
  mainOrigin: string,
): Promise<Response> {
  const { profile, pages } = await ctx.callOrb("publicProfile", [username]);
  if (profile.layout === "raw") {
    return htmlResponse(
      rawMemberPage(profile, profile, {
        username: profile.username,
        display_name: profile.display_name,
        pages: pages.map((item) => ({
          slug: item.slug,
          title: item.title,
          url: `/page/${encodeSlugPath(item.slug)}`,
        })),
        lineage_url: `${mainOrigin}/lineage#user-${encodeURIComponent(profile.username)}`,
      }),
    );
  }
  return ctx.renderDoc(
    `${profile.display_name || profile.username} · 4orm`,
    null,
    undefined,
    await profileBody(profile, pages, { mainOrigin, onSubdomain: true }),
    null,
    { mainOrigin },
  );
}

async function renderSubdomainPage(
  ctx: FourmRouterContext,
  username: string,
  slug: string,
  mainOrigin: string,
): Promise<Response> {
  const { profile, page } = await ctx.callOrb("publicPage", [
    username,
    slug,
    null,
  ]);
  if (page.layout === "raw") {
    return htmlResponse(rawMemberPage(page, profile));
  }
  return ctx.renderDoc(
    `${page.title} · ${profile.display_name || profile.username} · 4orm`,
    null,
    undefined,
    await pageBody(page, profile, { mainOrigin, onSubdomain: true }),
    null,
    { mainOrigin },
  );
}

async function handleSubdomainRequest(
  ctx: FourmRouterContext,
  request: Request,
  url: URL,
  userSub: string,
): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method Not Allowed", {
      status: 405,
      headers: { Allow: "GET, HEAD" },
    });
  }

  const username = await ctx.callOrb("resolveUsernameBySubdomain", [userSub]);
  if (!username) {
    return new Response("Not found", { status: 404 });
  }

  const mainOrigin = buildFourmMainOrigin(url);
  const { pathname } = url;

  const dispatch = async (): Promise<Response> => {
    if (pathname === "/") {
      return renderSubdomainProfile(ctx, username, mainOrigin);
    }

    if (pathname === "/logout" || pathname === "/logout/") {
      return redirect302(`${mainOrigin}/`);
    }

    const shortOrFullPage = /^\/(?:page|p)\/(.+)$/.exec(pathname);
    if (shortOrFullPage) {
      const slug = decodeSlugPath(shortOrFullPage[1]!);
      if (!slug) return new Response("Bad path", { status: 400 });
      return renderSubdomainPage(ctx, username, slug, mainOrigin);
    }

    const userRoot = /^\/u\/([^/]+)\/?$/.exec(pathname);
    if (userRoot) {
      const target = decodeSegment(userRoot[1]!);
      if (!target) return new Response("Bad path", { status: 400 });
      const targetSub = toFourmSubdomain(target);
      if (!targetSub) {
        return redirect302(`${mainOrigin}/u/${encodeURIComponent(target)}`);
      }
      if (targetSub === userSub) {
        return redirect302(`${url.origin}/`);
      }
      return redirect302(`${buildFourmUserOrigin(url, target)}/`);
    }

    const userPage = /^\/u\/([^/]+)\/(?:page|p)\/(.+)$/.exec(pathname);
    if (userPage) {
      const target = decodeSegment(userPage[1]!);
      const slug = decodeSlugPath(userPage[2]!);
      if (!target || !slug) return new Response("Bad path", { status: 400 });
      const targetSub = toFourmSubdomain(target);
      if (!targetSub) {
        return redirect302(
          `${mainOrigin}/u/${encodeURIComponent(target)}/page/${encodeSlugPath(slug)}`,
        );
      }
      if (targetSub === userSub) {
        return renderSubdomainPage(ctx, username, slug, mainOrigin);
      }
      return redirect302(
        `${buildFourmUserOrigin(url, target)}/page/${encodeSlugPath(slug)}`,
      );
    }

    const userGuestbook = /^\/u\/([^/]+)\/guestbook\/?$/.exec(pathname);
    if (userGuestbook) {
      const target = decodeSegment(userGuestbook[1]!);
      if (!target) return new Response("Bad path", { status: 400 });
      return redirect302(
        `${mainOrigin}/u/${encodeURIComponent(target)}/guestbook${url.search}`,
      );
    }

    const userExport = /^\/u\/([^/]+)\/export\/?$/.exec(pathname);
    if (userExport) {
      const target = decodeSegment(userExport[1]!);
      if (!target) return new Response("Bad path", { status: 400 });
      return redirect302(
        `${mainOrigin}/u/${encodeURIComponent(target)}/export${url.search}`,
      );
    }

    const userWidget =
      /^\/u\/([^/]+)\/(counter|status|player|webring|webring\/random)$/.exec(
        pathname,
      );
    if (userWidget) {
      const target = decodeSegment(userWidget[1]!);
      if (!target) return new Response("Bad path", { status: 400 });
      const widget = userWidget[2]!;
      if (widget === "counter") {
        const data = await ctx.callOrb("counter", [target, true]);
        if (wantsJSON(request)) {
          return Response.json(counterJSON(data.owner, data.total_views));
        }
        return htmlResponse(counterDocument(data.owner, data.total_views));
      }
      if (widget === "status") {
        const owner = await ctx.callOrb("status", [target]);
        if (wantsJSON(request)) return Response.json(statusJSON(owner));
        return htmlResponse(statusDocument(owner));
      }
      if (widget === "player") {
        const [owner, tracks] = await Promise.all([
          ctx.callOrb("status", [target]),
          ctx.callOrb("playlist", [target]),
        ]);
        if (wantsJSON(request)) {
          return Response.json(playerJSON(target, tracks));
        }
        return htmlResponse(playerDocument(owner, tracks));
      }
      if (widget === "webring") {
        const ring = await ctx.callOrb("webring", [target]);
        if (wantsJSON(request)) {
          return Response.json(webringJSON(target, ring));
        }
        return htmlResponse(webringDocument(ring));
      }
      if (widget === "webring/random") {
        const ring = await ctx.callOrb("webring", [""]);
        if (!ring.members.length) {
          return redirect302(`${mainOrigin}/`);
        }
        const pick =
          ring.members[Math.floor(Math.random() * ring.members.length)]!;
        return redirect302(
          toFourmSubdomain(pick.username)
            ? `${buildFourmUserOrigin(url, pick.username)}/`
            : `${mainOrigin}/u/${encodeURIComponent(pick.username)}`,
        );
      }
    }

    if (pathname === "/webring/random") {
      const ring = await ctx.callOrb("webring", [""]);
      if (!ring.members.length) {
        return redirect302(`${mainOrigin}/`);
      }
      const pick =
        ring.members[Math.floor(Math.random() * ring.members.length)]!;
      return redirect302(
        toFourmSubdomain(pick.username)
          ? `${buildFourmUserOrigin(url, pick.username)}/`
          : `${mainOrigin}/u/${encodeURIComponent(pick.username)}`,
      );
    }

    const uploadsMatch = /^\/uploads\/(.+)$/.exec(pathname);
    if (uploadsMatch) {
      const decodedKey = decodeSlugPath(uploadsMatch[1]!);
      if (!decodedKey) return new Response("Bad path", { status: 400 });
      return serveFourmUpload(ctx, decodedKey);
    }

    if (pathname === "/feed.xml") {
      const [owner, rows] = await Promise.all([
        ctx.callOrb("status", [username]),
        ctx.callOrb("feed", [username]),
      ]);
      return new Response(pagesFeed(url.origin, rows, owner), {
        headers: { "Content-Type": "application/rss+xml; charset=utf-8" },
      });
    }

    const userFeedMatch = /^\/u\/([^/]+)\/feed\.xml$/.exec(pathname);
    if (userFeedMatch) {
      const target = decodeSegment(userFeedMatch[1]!);
      if (!target) return new Response("Bad path", { status: 400 });
      const [owner, rows] = await Promise.all([
        ctx.callOrb("status", [target]),
        ctx.callOrb("feed", [target]),
      ]);
      return new Response(pagesFeed(url.origin, rows, owner), {
        headers: { "Content-Type": "application/rss+xml; charset=utf-8" },
      });
    }

    if (matchesMainRedirectPrefix(pathname)) {
      return redirect302(`${mainOrigin}${url.pathname}${url.search}`);
    }

    return new Response("Not found", { status: 404 });
  };

  try {
    const res = await dispatch();
    if (request.method === "HEAD") {
      return new Response(null, { status: res.status, headers: res.headers });
    }
    return res;
  } catch (err) {
    if (err instanceof FourmError) {
      return new Response(err.message, { status: err.status });
    }
    throw err;
  }
}

export function createFourmRouter(client: FourmClient, deps?: FourmRouterDeps) {
  const ctx = createFourmRouterContext(client, deps);
  const router = createRouter({
    middleware: [
      async ({ request }, next) => {
        try {
          return await next();
        } catch (err) {
          if (err instanceof FourmError) {
            return err.status === 404 && wantsHtml(request)
              ? renderFourmError(ctx, request, 404)
              : new Response(err.message, { status: err.status });
          }
          throw err;
        }
      },
    ],
    defaultHandler: ({ request }) =>
      wantsHtml(request)
        ? renderFourmError(ctx, request, 404)
        : new Response("Not found", { status: 404 }),
  });

  router.map(fourmRoutes, {
    actions: {
      ...createPublicActions(ctx),
      ...createSocialActions(ctx),
      ...createForumActions(ctx),
      ...createSettingsActions(ctx),
      ...createAdminActions(ctx),
    },
  });

  return {
    async fetch(request: Request): Promise<Response> {
      const url = new URL(request.url);
      const userSub = extractFourmUserSubdomain(url.hostname);
      if (userSub) {
        return handleSubdomainRequest(ctx, request, url, userSub);
      }
      return router.fetch(request);
    },
  };
}

function fourmDeps(
  env: HubEnv,
  readSession?: (req: Request) => Promise<PdsSession | null>,
): FourmRouterDeps {
  return {
    readSession:
      readSession ??
      ((req) => readSessionFromRequest(req, getSessionSecret(env))),
    getSessionSecret: () => getSessionSecret(env),
    getCookieDomain: (url) => getCookieDomain(url, env),
    getAuthOrigin: (url) => buildSubdomainOrigin(url, env, "auth"),
    async createInvitedAccount({ username, email, password }) {
      const localDomain = getLocalDomain(env);
      const handle = `${username.toLowerCase()}.${localDomain}`;
      if (isDevLocalPds(env)) {
        const res = await getAuthStoreStub(env).devPdsSession(handle, password);
        if (!res.ok) throw new Error(res.error);
        return res.session;
      }
      const pdsUrl = env.ORBIT_PDS_URL?.trim();
      const adminPassword = env.ORBIT_PDS_ADMIN_PASSWORD?.trim();
      if (!pdsUrl || !adminPassword) {
        throw new Error("Account creation is not configured on this server.");
      }
      const pds = new AtprotoPdsClient({ pdsUrl });
      const pdsInviteCode = await pds.createInviteCode(adminPassword, 1);
      return pds.createAccount({
        handle,
        email,
        password,
        inviteCode: pdsInviteCode,
      });
    },
    bucket: env.FOURM_BUCKET,
  };
}

function resolveFourmPublicAssetPath(pathname: string): string | null {
  if (pathname === "/sw.js") return "/fourm/static/sw.js";
  if (!pathname.startsWith("/static/")) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (
    decoded.includes("\0") ||
    decoded.includes("\\") ||
    decoded.split("/").some((seg) => seg === "..")
  ) {
    return null;
  }
  return `/fourm${decoded}`;
}

export async function handleFourmRequest(
  request: Request,
  env: HubEnv,
  readSession?: (req: Request) => Promise<PdsSession | null>,
): Promise<Response> {
  if (request.method === "GET" || request.method === "HEAD") {
    const url = new URL(request.url);
    const assetPath = resolveFourmPublicAssetPath(url.pathname);
    if (assetPath && env.ASSETS) {
      const assetUrl = new URL(url.toString());
      assetUrl.pathname = assetPath;
      const getReq =
        request.method === "HEAD"
          ? new Request(assetUrl, { method: "GET", headers: request.headers })
          : new Request(assetUrl, request);
      const res = await env.ASSETS.fetch(getReq);
      if (request.method === "HEAD") {
        return new Response(null, { status: res.status, headers: res.headers });
      }
      return res;
    }
  }
  return createFourmRouter(
    getFourmOrbStub(env),
    fourmDeps(env, readSession),
  ).fetch(request);
}

/** For the hub's error hook: a 4orm-styled 500 (or 404) page. */
export function renderFourmErrorPage(
  request: Request,
  env: HubEnv,
  status: 404 | 500,
): Promise<Response> {
  const url = new URL(request.url);
  if (extractFourmUserSubdomain(url.hostname)) {
    return Promise.resolve(
      new Response(status === 404 ? "Not found" : "Internal Server Error", {
        status,
      }),
    );
  }
  const ctx = createFourmRouterContext(getFourmOrbStub(env), fourmDeps(env));
  return renderFourmError(ctx, request, status);
}
