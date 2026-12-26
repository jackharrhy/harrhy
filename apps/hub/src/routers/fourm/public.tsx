import {
  buildClearSessionCookies,
  handleAuthBounceCallback,
  isSafeRelativeRedirectPath,
} from "@harrhy/atproto";
import { pagesFeed } from "../../fourm/feeds.ts";
import cliHTML from "../../fourm/help/cli.ts";
import designHTML from "../../fourm/help/design.ts";
import howToHTML from "../../fourm/help/how_to.ts";
import { wantsJSON } from "../../fourm/http.ts";
import { inviteTree } from "../../fourm/lineage.ts";
import {
  buildFourmUserOrigin,
  toFourmSubdomain,
} from "../../fourm/subdomain.ts";
import { homeJSON } from "../../fourm/view-json.ts";
import {
  Home,
  LineageTree,
  pageBody,
  profileBody,
  rawMemberPage,
} from "../../views/fourm.tsx";
import {
  htmlResponse,
  isActiveUploadType,
  type FourmActions,
  type FourmRouterContext,
} from "./helpers.tsx";

export async function serveFourmUpload(
  ctx: FourmRouterContext,
  key: string,
): Promise<Response> {
  const bucket = ctx.bucket;
  if (!bucket) return new Response("Media not configured", { status: 503 });
  if (
    !key ||
    key.includes("\0") ||
    key.split("/").some((seg) => seg === "" || seg === "." || seg === "..")
  ) {
    return new Response("Bad path", { status: 400 });
  }
  let obj = await bucket.get(key);
  let meta = null;
  if (!obj) {
    meta = await ctx.callOrb("getMediaByPath", [key]);
    if (meta && meta.storage_path !== key) {
      obj = await bucket.get(meta.storage_path);
    }
  }
  if (!obj) return new Response("Not found", { status: 404 });
  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  if (!headers.has("Content-Type")) {
    meta ??= await ctx.callOrb("getMediaByPath", [key]);
    headers.set("Content-Type", meta?.mime_type || "application/octet-stream");
  }
  headers.set("Cache-Control", "public, max-age=31536000, immutable");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Content-Security-Policy", "default-src 'none'; sandbox");
  if (
    isActiveUploadType(meta?.storage_path ?? key, headers.get("Content-Type"))
  ) {
    headers.set("Content-Disposition", "attachment");
  }
  return new Response(obj.body, { status: 200, headers });
}

function encodeSlugPath(slug: string): string {
  return slug
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

export function createPublicActions(
  ctx: FourmRouterContext,
): Pick<
  FourmActions,
  | "home"
  | "howTo"
  | "cli"
  | "design"
  | "login"
  | "authStart"
  | "register"
  | "authCallback"
  | "logout"
  | "profile"
  | "page"
  | "shortPage"
  | "lineage"
  | "feed"
  | "userFeed"
  | "uploads"
> {
  const {
    callOrb,
    readSession,
    resolveViewer,
    redirectToLogin,
    renderDoc,
    getSessionSecret,
    getCookieDomain,
  } = ctx;

  return {
    async home({ request }) {
      const [data, viewer, banner] = await Promise.all([
        callOrb("home", []),
        resolveViewer(request),
        callOrb("getBanner", []),
      ]);
      if (wantsJSON(request)) return Response.json(homeJSON(data));
      return renderDoc(
        "4orm · home",
        viewer,
        <Home cards={data.cards} recent={data.recent} />,
        undefined,
        banner,
      );
    },

    async howTo({ request }) {
      const viewer = await resolveViewer(request);
      return renderDoc("how-to · 4orm", viewer, undefined, howToHTML);
    },

    async cli({ request }) {
      const viewer = await resolveViewer(request);
      return renderDoc("cli · 4orm", viewer, undefined, cliHTML);
    },

    async design({ request }) {
      const viewer = await resolveViewer(request);
      return renderDoc("design · 4orm", viewer, undefined, designHTML);
    },

    login({ request, url }) {
      const rawNext = url.searchParams.get("next");
      const next =
        rawNext && isSafeRelativeRedirectPath(rawNext)
          ? `${url.origin}${rawNext}`
          : `${url.origin}/`;
      return redirectToLogin(url, next, request);
    },

    authStart({ request, url }) {
      const rawNext = url.searchParams.get("next");
      const next =
        rawNext && isSafeRelativeRedirectPath(rawNext)
          ? `${url.origin}${rawNext}`
          : `${url.origin}/`;
      return redirectToLogin(url, next, request);
    },

    register({ request, url }) {
      const rawNext = url.searchParams.get("next");
      const next =
        rawNext && isSafeRelativeRedirectPath(rawNext)
          ? `${url.origin}${rawNext}`
          : `${url.origin}/`;
      return redirectToLogin(url, next, request);
    },

    async authCallback({ url }) {
      return handleAuthBounceCallback(url, getSessionSecret(), {
        domain: getCookieDomain(url),
      });
    },

    logout({ url }) {
      const headers = new Headers({ Location: "/" });
      for (const cookie of buildClearSessionCookies(
        url.origin,
        getCookieDomain(url),
      )) {
        headers.append("Set-Cookie", cookie);
      }
      return new Response(null, { status: 303, headers });
    },

    async profile({ request, url, params }) {
      if (!wantsJSON(request) && toFourmSubdomain(params.username)) {
        return new Response(null, {
          status: 302,
          headers: {
            Location: `${buildFourmUserOrigin(url, params.username)}/`,
          },
        });
      }
      const [{ profile, pages }, viewer] = await Promise.all([
        callOrb("publicProfile", [params.username]),
        resolveViewer(request),
      ]);
      if (profile.layout === "raw") {
        return htmlResponse(
          rawMemberPage(profile, profile, {
            username: profile.username,
            display_name: profile.display_name,
            pages: pages.map((item) => ({
              slug: item.slug,
              title: item.title,
              url: `/u/${encodeURIComponent(profile.username)}/page/${encodeSlugPath(item.slug)}`,
            })),
            lineage_url: `/lineage#user-${encodeURIComponent(profile.username)}`,
          }),
        );
      }
      return renderDoc(
        `${profile.display_name || profile.username} · 4orm`,
        viewer,
        undefined,
        await profileBody(profile, pages),
        null,
      );
    },

    async page({ request, url, params }) {
      const session = await readSession(request);
      const { profile, page } = await callOrb(
        "publicPage",
        [params.username, params.slug, session?.did ?? null],
        session?.did ?? null,
      );
      if (
        page.is_public &&
        !wantsJSON(request) &&
        toFourmSubdomain(profile.username)
      ) {
        return new Response(null, {
          status: 302,
          headers: {
            Location: `${buildFourmUserOrigin(url, profile.username)}/page/${encodeSlugPath(params.slug)}`,
          },
        });
      }
      const viewer = await resolveViewer(request);
      if (page.layout === "raw") {
        return htmlResponse(rawMemberPage(page, profile));
      }
      return renderDoc(
        `${page.title} · ${profile.display_name || profile.username} · 4orm`,
        viewer,
        undefined,
        await pageBody(page, profile),
        null,
      );
    },

    async shortPage({ request, url, params }) {
      const session = await readSession(request);
      const { profile, page } = await callOrb(
        "publicPage",
        [params.username, params.slug, session?.did ?? null],
        session?.did ?? null,
      );
      if (
        page.is_public &&
        !wantsJSON(request) &&
        toFourmSubdomain(profile.username)
      ) {
        return new Response(null, {
          status: 302,
          headers: {
            Location: `${buildFourmUserOrigin(url, profile.username)}/page/${encodeSlugPath(params.slug)}`,
          },
        });
      }
      const viewer = await resolveViewer(request);
      if (page.layout === "raw") {
        return htmlResponse(rawMemberPage(page, profile));
      }
      return renderDoc(
        `${page.title} · ${profile.display_name || profile.username} · 4orm`,
        viewer,
        undefined,
        await pageBody(page, profile),
        null,
      );
    },

    async lineage({ request }) {
      const [rows, viewer] = await Promise.all([
        callOrb("lineage", []),
        resolveViewer(request),
      ]);
      return renderDoc(
        "lineage · 4orm",
        viewer,
        <LineageTree nodes={inviteTree(rows)} />,
      );
    },

    async feed({ url }) {
      const rows = await callOrb("feed", [null]);
      return new Response(pagesFeed(url.origin, rows), {
        headers: { "Content-Type": "application/rss+xml; charset=utf-8" },
      });
    },

    async userFeed({ url, params }) {
      const [owner, rows] = await Promise.all([
        callOrb("status", [params.username]),
        callOrb("feed", [params.username]),
      ]);
      return new Response(pagesFeed(url.origin, rows, owner), {
        headers: { "Content-Type": "application/rss+xml; charset=utf-8" },
      });
    },

    async uploads({ params }) {
      return serveFourmUpload(ctx, params.path);
    },
  };
}
