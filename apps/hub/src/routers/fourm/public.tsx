import {
  buildClearSessionCookies,
  buildSessionCookie,
  handleAuthBounceCallback,
  isSafeRelativeRedirectPath,
  sealSession,
} from "@harrhy/atproto";
import { applySandboxedAssetHeaders } from "@harrhy/orbit/http";
import { pagesFeed } from "../../fourm/feeds.ts";
import cliHTML from "../../fourm/help/cli.ts";
import designHTML from "../../fourm/help/design.ts";
import howToHTML from "../../fourm/help/how_to.ts";
import { wantsJSON } from "../../fourm/http.ts";
import { inviteTree } from "../../fourm/lineage.ts";
import { checkRateLimit, clientRateLimitKey } from "../../shared/rate-limit.ts";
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
} from "../../views/fourm/index.ts";
import {
  htmlResponse,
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
  const contentType =
    headers.get("Content-Type") ||
    (meta ??= await ctx.callOrb("getMediaByPath", [key]))?.mime_type ||
    "application/octet-stream";
  applySandboxedAssetHeaders(headers, {
    filename: meta?.storage_path ?? key,
    contentType,
    cacheControl: { public: true, maxAge: 31536000, immutable: true },
  });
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
  | "registerSubmit"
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

  async function renderMemberPage(
    request: Request,
    url: URL,
    params: { username: string; slug: string },
  ): Promise<Response> {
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
    const res =
      page.layout === "raw"
        ? htmlResponse(rawMemberPage(page, profile))
        : await renderDoc(
            `${page.title} · ${profile.display_name || profile.username} · 4orm`,
            viewer,
            undefined,
            await pageBody(page, profile),
            null,
          );
    if (!page.is_public) {
      res.headers.set("Content-Security-Policy", "sandbox");
    }
    return res;
  }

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

    async register({ request, url }) {
      const [session, viewer] = await Promise.all([
        readSession(request),
        resolveViewer(request),
      ]);
      if (viewer) {
        return new Response(null, {
          status: 303,
          headers: { Location: `/u/${encodeURIComponent(viewer.username)}` },
        });
      }

      const code = (url.searchParams.get("code") ?? "").trim().toLowerCase();
      const preview = code ? await callOrb("previewInvite", [code]) : null;
      const suggestedUsername = (session?.handle?.split(".")[0] ?? "")
        .toLowerCase()
        .replace(/[^a-z0-9_-]/g, "")
        .slice(0, 24);
      const loginNext = code
        ? `/register?code=${encodeURIComponent(code)}`
        : "/register";

      return renderDoc(
        "join · 4orm",
        null,
        <section class="panel stack">
          <h1>join 4orm</h1>
          {preview ? (
            preview.valid ? (
              <p>
                invited by <strong>{preview.inviter_display_name}</strong> (
                <code>@{preview.inviter_username}</code>)
              </p>
            ) : (
              <p class="error">{preview.reason}</p>
            )
          ) : (
            <p class="muted">
              4orm is invite-only. enter your invite code below.
            </p>
          )}

          <form method="post" action="/register" class="stack">
            {session?.did ? (
              <p class="muted">
                signed in as <code>@{session.handle}</code>
              </p>
            ) : null}
            <label>
              invite code
              <input
                type="text"
                name="code"
                value={code}
                required
                autocomplete="off"
              />
            </label>
            <label>
              username (for your <code>/u/name</code> &amp;{" "}
              <code>name.4orm.harrhy.xyz</code>)
              <input
                type="text"
                name="username"
                value={suggestedUsername}
                required
                minLength={2}
                maxLength={24}
                autocomplete="username"
              />
            </label>
            <label>
              display name (optional)
              <input
                type="text"
                name="display_name"
                maxLength={60}
                placeholder={suggestedUsername || "your name"}
              />
            </label>
            {!session?.did ? (
              <>
                <label>
                  email
                  <input
                    type="email"
                    name="email"
                    required
                    autocomplete="email"
                  />
                </label>
                <label>
                  password
                  <input
                    type="password"
                    name="password"
                    required
                    minLength={8}
                    autocomplete="new-password"
                  />
                </label>
              </>
            ) : null}
            <button type="submit">
              {session?.did ? "join 4orm" : "create account & join 4orm"}
            </button>
          </form>

          {!session?.did ? (
            <p class="muted" style="font-size:0.82rem;margin-top:0.5rem">
              already have an account?{" "}
              <a href={`/login?next=${encodeURIComponent(loginNext)}`}>
                sign in instead
              </a>
            </p>
          ) : null}
        </section>,
      );
    },

    async registerSubmit({ request, url }) {
      const limit = checkRateLimit(
        clientRateLimitKey(request, "fourm-register"),
        10,
        5 * 60_000,
      );
      if (!limit.allowed) {
        return new Response(
          "Too many registration attempts. Try again later.",
          {
            status: 429,
          },
        );
      }
      const form = await request.formData();
      const code = String(form.get("code") ?? "")
        .trim()
        .toLowerCase();
      const username = String(form.get("username") ?? "").trim();
      const displayName = String(form.get("display_name") ?? "").trim();
      const email = String(form.get("email") ?? "").trim();
      const password = String(form.get("password") ?? "");

      const existingSession = await readSession(request);
      const loginNext = code
        ? `/register?code=${encodeURIComponent(code)}`
        : "/register";

      const renderError = async (message: string, status: number) => {
        const res = await renderDoc(
          "join · 4orm",
          null,
          <section class="panel stack">
            <h1>join 4orm</h1>
            <p class="error">{message}</p>
            <form method="post" action="/register" class="stack">
              {existingSession?.did ? (
                <p class="muted">
                  signed in as <code>@{existingSession.handle}</code>
                </p>
              ) : null}
              <label>
                invite code
                <input
                  type="text"
                  name="code"
                  value={code}
                  required
                  autocomplete="off"
                />
              </label>
              <label>
                username
                <input
                  type="text"
                  name="username"
                  value={username}
                  required
                  minLength={2}
                  maxLength={24}
                />
              </label>
              <label>
                display name (optional)
                <input
                  type="text"
                  name="display_name"
                  value={displayName}
                  maxLength={60}
                />
              </label>
              {!existingSession?.did ? (
                <>
                  <label>
                    email
                    <input
                      type="email"
                      name="email"
                      value={email}
                      required
                      autocomplete="email"
                    />
                  </label>
                  <label>
                    password
                    <input
                      type="password"
                      name="password"
                      required
                      minLength={8}
                      autocomplete="new-password"
                    />
                  </label>
                </>
              ) : null}
              <button type="submit">
                {existingSession?.did
                  ? "join 4orm"
                  : "create account & join 4orm"}
              </button>
            </form>
            {!existingSession?.did ? (
              <p class="muted" style="font-size:0.82rem;margin-top:0.5rem">
                already have an account?{" "}
                <a href={`/login?next=${encodeURIComponent(loginNext)}`}>
                  sign in instead
                </a>
              </p>
            ) : null}
          </section>,
        );
        return new Response(res.body, {
          status,
          headers: res.headers,
        });
      };

      try {
        let activeSession = existingSession;
        let sessionCookie: string | null = null;

        if (!activeSession?.did) {
          if (!email || !email.includes("@")) {
            return renderError("Enter a valid email address.", 400);
          }
          if (password.length < 8) {
            return renderError("Password must be at least 8 characters.", 400);
          }
          if (!ctx.createInvitedAccount) {
            return renderError(
              "Account creation is not configured on this server.",
              503,
            );
          }
          // Validate invite code and username availability BEFORE touching PDS.
          const checked = await callOrb("checkInviteForRedemption", [
            code,
            username,
          ]);
          activeSession = await ctx.createInvitedAccount({
            username: checked.username,
            email,
            password,
          });
          const secret = getSessionSecret();
          if (secret) {
            const sealed = await sealSession(
              { ...activeSession, accessJwt: "", refreshJwt: "" },
              secret,
            );
            sessionCookie = buildSessionCookie(sealed, url.origin, {
              domain: getCookieDomain(url),
            });
          }
        }

        const created = await callOrb(
          "redeemInvite",
          [
            activeSession.did,
            activeSession.handle,
            { code, username, displayName },
          ],
          activeSession.did,
        );
        const headers = new Headers({
          Location: `/u/${encodeURIComponent(created.username)}`,
        });
        if (sessionCookie) {
          headers.append("Set-Cookie", sessionCookie);
        }
        return new Response(null, { status: 303, headers });
      } catch (err) {
        const status =
          err && typeof err === "object" && "status" in err
            ? Number((err as { status?: unknown }).status) || 400
            : 400;
        const message =
          err instanceof Error ? err.message : "Could not redeem invite.";
        return renderError(message, status);
      }
    },

    async authCallback({ request, url }) {
      return handleAuthBounceCallback(request, getSessionSecret(), {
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
      const res =
        profile.layout === "raw"
          ? htmlResponse(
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
            )
          : await renderDoc(
              `${profile.display_name || profile.username} · 4orm`,
              viewer,
              undefined,
              await profileBody(profile, pages),
              null,
            );
      res.headers.set("Content-Security-Policy", "sandbox");
      return res;
    },

    async page({ request, url, params }) {
      return renderMemberPage(request, url, params);
    },

    async shortPage({ request, url, params }) {
      return renderMemberPage(request, url, params);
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
