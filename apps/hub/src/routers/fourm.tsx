import { createRouter } from "remix/router";
import { get, post, put, route } from "remix/routes";
import { renderToString } from "remix/component/server";
import type { RemixNode } from "remix/component";
import {
  buildClearSessionCookie,
  handleAuthBounceCallback,
  type PdsSession,
} from "@harrhy/atproto";
import { redirectToAuthBounce } from "@harrhy/orbit/http";
import {
  buildSubdomainOrigin,
  getCookieDomain,
  getFourmOrbStub,
  getSessionSecret,
  type HubEnv,
} from "../env.ts";
import {
  FourmError,
  type FourmImportSnapshot,
  type FourmStore,
  type FourmUserRow,
} from "../orbs/fourm-store.ts";
import { Document, Forum, ThreadHeader, Thread, Chat } from "../fourm/views.tsx";
import { Home } from "../fourm/home.tsx";
import { profileBody, pageBody, rawMemberPage } from "../fourm/member-pages.tsx";
import { ForumEditor } from "../fourm/forum-editor.tsx";
import { postContent } from "../fourm/rendering.ts";
import { wantsJSON } from "../fourm/http.ts";
import {
  homeJSON,
  forumJSON,
  threadJSON,
  guestbookJSON,
  settingsJSON,
} from "../fourm/view-json.ts";
import { guestbookDocument, GuestbookEntries } from "../fourm/widgets.tsx";
import { counterDocument, counterJSON } from "../fourm/counter-widget.ts";
import { statusDocument, statusJSON } from "../fourm/status-widget.ts";
import { playerDocument, playerJSON } from "../fourm/player-widget.ts";
import { webringDocument, webringJSON } from "../fourm/webring-widget.ts";
import { inviteTree } from "../fourm/lineage.ts";
import { LineageTree } from "../fourm/lineage-view.tsx";
import { pagesFeed, forumFeed } from "../fourm/feeds.ts";
import { Settings } from "../fourm/settings-view.tsx";
import { AdminBanner } from "../fourm/admin-banner.tsx";
import { AdminUsers } from "../fourm/admin-users.tsx";
import howToHTML from "../fourm/help/how_to.ts";
import cliHTML from "../fourm/help/cli.ts";
import designHTML from "../fourm/help/design.ts";
import type { Row } from "../fourm/types.ts";

const fourmRoutes = route({
  home: get("/"),
  howTo: get("/how-to"),
  cli: get("/cli"),
  design: get("/design"),
  login: get("/login"),
  authStart: get("/auth/start"),
  authCallback: get("/_auth/callback"),
  register: get("/register"),
  logout: post("/logout"),
  profile: get("/u/:username"),
  page: get("/u/:username/page/*slug"),
  shortPage: get("/u/:username/p/*slug"),
  guestbook: get("/u/:username/guestbook"),
  signGuestbook: post("/u/:username/guestbook"),
  deleteGuestbook: post("/u/:username/guestbook/:id/delete"),
  universe: get("/guestbook-universe"),
  counter: get("/u/:username/counter"),
  status: get("/u/:username/status"),
  player: get("/u/:username/player"),
  webring: get("/u/:username/webring"),
  webringRandom: get("/webring/random"),
  lineage: get("/lineage"),
  feed: get("/feed.xml"),
  userFeed: get("/u/:username/feed.xml"),
  forumFeed: get("/forum/feed.xml"),
  forum: get("/forum"),
  newThread: get("/forum/new"),
  createThread: post("/forum/new"),
  previewPost: post("/forum/preview"),
  thread: get("/forum/:id"),
  replyThread: post("/forum/:id/reply"),
  watchThread: post("/forum/:id/watch"),
  pinThread: post("/forum/:id/pin"),
  lockThread: post("/forum/:id/lock"),
  deleteThread: post("/forum/:id/delete"),
  editPostSave: post("/forum/posts/:id/edit"),
  deletePost: post("/forum/posts/:id/delete"),
  chat: get("/chat"),
  postChat: post("/chat"),
  chatMessages: get("/chat/messages"),
  settings: get("/settings"),
  saveSettings: post("/settings"),
  saveCard: post("/settings/card"),
  saveStatus: post("/settings/status"),
  saveWebring: post("/settings/webring"),
  createPage: post("/settings/pages/new"),
  deletePage: post("/settings/pages/*slug/delete"),
  admin: get("/admin"),
  adminBanner: post("/admin/banner"),
  uploads: get("/uploads/*path"),
  adminImport: post("/api/admin/import"),
  adminMedia: put("/api/admin/media/*path"),
});

function timingSafeEqualString(a: string, b: string): boolean {
  let diff = a.length ^ b.length;
  const max = Math.max(a.length, b.length);
  for (let i = 0; i < max; i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}

function verifyAdminBearer(request: Request, env: HubEnv): boolean {
  const expected = env.ORBIT_PDS_ADMIN_PASSWORD?.trim();
  if (!expected) return false;
  const auth = request.headers.get("Authorization") ?? "";
  const provided = auth.startsWith("Bearer ")
    ? auth.slice("Bearer ".length).trim()
    : "";
  return Boolean(provided && timingSafeEqualString(provided, expected));
}

function htmlResponse(body: string, status = 200): Response {
  const content = body.trimStart().toLowerCase().startsWith("<!doctype")
    ? body
    : `<!doctype html>\n${body}`;
  return new Response(content, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}

export async function handleFourmRequest(
  request: Request,
  env: HubEnv,
  readSession: (req: Request) => Promise<PdsSession | null>,
): Promise<Response> {
  const orb = getFourmOrbStub(env);
  const router = createRouter();

  async function callOrb<K extends keyof FourmStore>(
    method: K,
    args: Parameters<FourmStore[K]>,
    actorDid: string | null = null,
  ): Promise<Awaited<ReturnType<FourmStore[K]>>> {
    const res = await orb.invoke(method, args, actorDid);
    if (!res.ok) {
      throw new FourmError(res.status, res.error);
    }
    return res.value as Awaited<ReturnType<FourmStore[K]>>;
  }

  async function resolveViewer(req: Request): Promise<FourmUserRow | null> {
    const session = await readSession(req);
    if (!session?.did) return null;
    return callOrb("resolveMemberByDid", [session.did], session.did);
  }

  function redirectToLogin(url: URL, next?: string): Response {
    const authOrigin = buildSubdomainOrigin(url, env, "auth");
    return redirectToAuthBounce(authOrigin, next ?? url.toString());
  }

  async function renderDoc(
    title: string,
    viewer: FourmUserRow | null,
    body?: RemixNode,
    rawHtml?: string,
    banner?: Row | null,
  ): Promise<Response> {
    const resolvedBanner =
      banner !== undefined ? banner : await callOrb("getBanner", []);
    const rendered = await renderToString(
      <Document
        title={title}
        member={viewer}
        banner={resolvedBanner}
        html={rawHtml}
      >
        {body}
      </Document>,
    );
    return htmlResponse(rendered);
  }

  router.map(fourmRoutes, {
    actions: {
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

      login({ url }) {
        return redirectToLogin(url, `${url.origin}/`);
      },

      authStart({ url }) {
        return redirectToLogin(url, `${url.origin}/`);
      },

      register({ url }) {
        return redirectToLogin(url, `${url.origin}/`);
      },

      async authCallback({ url }) {
        return handleAuthBounceCallback(url, getSessionSecret(env), {
          domain: getCookieDomain(url, env),
        });
      },

      logout({ url }) {
        return new Response(null, {
          status: 303,
          headers: {
            Location: "/",
            "Set-Cookie": buildClearSessionCookie(
              url.origin,
              getCookieDomain(url, env),
            ),
          },
        });
      },

      async profile({ request, params }) {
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
                url: `/u/${profile.username}/page/${item.slug}`,
              })),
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

      async page({ request, params }) {
        const session = await readSession(request);
        const [{ profile, page }, viewer] = await Promise.all([
          callOrb(
            "publicPage",
            [params.username, params.slug, session?.did ?? null],
            session?.did ?? null,
          ),
          resolveViewer(request),
        ]);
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

      async shortPage({ request, params }) {
        const session = await readSession(request);
        const [{ profile, page }, viewer] = await Promise.all([
          callOrb(
            "publicPage",
            [params.username, params.slug, session?.did ?? null],
            session?.did ?? null,
          ),
          resolveViewer(request),
        ]);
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

      async guestbook({ request, params }) {
        const [data, viewer] = await Promise.all([
          callOrb("guestbook", [params.username]),
          resolveViewer(request),
        ]);
        if (wantsJSON(request)) return Response.json(guestbookJSON(data, Boolean(viewer)));
        return htmlResponse(
          await guestbookDocument({
            owner: data.owner,
            entries: data.entries,
            member: viewer,
          }),
        );
      },

      async signGuestbook({ request, url, params }) {
        const session = await readSession(request);
        if (!session?.did) return redirectToLogin(url);
        const form = await request.formData();
        await callOrb(
          "signGuestbook",
          [session.did, params.username, String(form.get("message") ?? "")],
          session.did,
        );
        if (request.headers.get("HX-Request") === "true") {
          const [data, viewer] = await Promise.all([
            callOrb("guestbook", [params.username]),
            resolveViewer(request),
          ]);
          return htmlResponse(
            await renderToString(
              <GuestbookEntries
                owner={data.owner}
                entries={data.entries}
                member={viewer}
              />,
            ),
          );
        }
        return Response.redirect(
          `${url.origin}/u/${encodeURIComponent(params.username)}/guestbook`,
          303,
        );
      },

      async deleteGuestbook({ request, url, params }) {
        const session = await readSession(request);
        if (!session?.did) return redirectToLogin(url);
        await callOrb(
          "deleteGuestbook",
          [session.did, params.username, Number(params.id)],
          session.did,
        );
        return Response.redirect(
          `${url.origin}/u/${encodeURIComponent(params.username)}/guestbook`,
          303,
        );
      },

      async universe({ request }) {
        const [members, viewer] = await Promise.all([
          callOrb("members", []),
          resolveViewer(request),
        ]);
        return renderDoc(
          "Guestbooks",
          viewer,
          <>
            <h1>Guestbooks</h1>
            <ul>
              {members.map((m) => (
                <li>
                  <a href={`/u/${m.username}/guestbook`}>
                    {m.display_name || m.username}'s guestbook
                  </a>
                </li>
              ))}
            </ul>
          </>,
        );
      },

      async counter({ request, params }) {
        const data = await callOrb("counter", [params.username, true]);
        if (wantsJSON(request)) return Response.json(counterJSON(data.owner, data.total_views));
        return htmlResponse(counterDocument(data.owner, data.total_views));
      },

      async status({ request, params }) {
        const owner = await callOrb("status", [params.username]);
        if (wantsJSON(request)) return Response.json(statusJSON(owner));
        return htmlResponse(statusDocument(owner));
      },

      async player({ request, params }) {
        const [owner, tracks] = await Promise.all([
          callOrb("status", [params.username]),
          callOrb("playlist", [params.username]),
        ]);
        if (wantsJSON(request)) return Response.json(playerJSON(params.username, tracks));
        return htmlResponse(playerDocument(owner, tracks));
      },

      async webring({ request, params }) {
        const ring = await callOrb("webring", [params.username]);
        if (wantsJSON(request)) return Response.json(webringJSON(params.username, ring));
        return htmlResponse(webringDocument(ring));
      },

      async webringRandom({ url }) {
        const ring = await callOrb("webring", [""]);
        if (!ring.members.length) {
          return Response.redirect(`${url.origin}/`, 303);
        }
        const pick =
          ring.members[Math.floor(Math.random() * ring.members.length)]!;
        return Response.redirect(
          `${url.origin}/u/${encodeURIComponent(pick.username)}`,
          303,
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

      async forumFeed({ url }) {
        const rows = await callOrb("forumFeed", []);
        return new Response(forumFeed(url.origin, rows), {
          headers: { "Content-Type": "application/rss+xml; charset=utf-8" },
        });
      },

      async forum({ request, url }) {
        const pageNum = Math.max(
          1,
          Number.parseInt(url.searchParams.get("page") ?? "1", 10) || 1,
        );
        const [data, viewer] = await Promise.all([
          callOrb("forumIndex", [pageNum]),
          resolveViewer(request),
        ]);
        if (wantsJSON(request)) return Response.json(forumJSON(data));
        return renderDoc(
          "forum · 4orm",
          viewer,
          <Forum
            threads={data.threads}
            member={viewer}
            page={data.page}
            total_pages={data.total_pages}
          />,
        );
      },

      async newThread({ request, url }) {
        const session = await readSession(request);
        if (!session?.did) return redirectToLogin(url);
        const [viewer, snap] = await Promise.all([
          resolveViewer(request),
          callOrb("settingsSnapshot", [session.did], session.did),
        ]);
        if (!viewer) return redirectToLogin(url);
        return renderDoc(
          "new thread · 4orm",
          viewer,
          <ForumEditor media={snap.media} />,
        );
      },

      async createThread({ request, url }) {
        const session = await readSession(request);
        if (!session?.did) return redirectToLogin(url);
        const form = await request.formData();
        const created = await callOrb(
          "createThread",
          [
            session.did,
            {
              title: String(form.get("title") ?? ""),
              content: String(form.get("content") ?? ""),
              content_format: String(form.get("content_format") ?? "bbcode"),
              custom_css: String(form.get("custom_css") ?? ""),
              custom_html: String(form.get("custom_html") ?? ""),
            },
          ],
          session.did,
        );
        return Response.redirect(`${url.origin}/forum/${created.threadId}`, 303);
      },

      async previewPost({ request }) {
        const form = await request.formData();
        const html = postContent(
          String(form.get("content") ?? ""),
          String(form.get("content_format") ?? "bbcode"),
        );
        return new Response(html, {
          headers: { "Content-Type": "text/html; charset=utf-8" },
        });
      },

      async thread({ request, url, params }) {
        const id = Number.parseInt(params.id, 10);
        if (!Number.isFinite(id)) throw new FourmError(404, "Thread not found");
        const pageNum = Math.max(
          1,
          Number.parseInt(url.searchParams.get("page") ?? "1", 10) || 1,
        );
        const session = await readSession(request);
        const [data, viewer] = await Promise.all([
          callOrb("thread", [id, pageNum, session?.did ?? null], session?.did ?? null),
          resolveViewer(request),
        ]);
        if (wantsJSON(request)) return Response.json(threadJSON(data));
        const media =
          session?.did && viewer
            ? (await callOrb("settingsSnapshot", [session.did], session.did)).media
            : [];
        const threadProps = {
          thread: data.thread,
          posts: data.posts,
          member: viewer,
          page: data.page,
          total_pages: data.total_pages,
          watching: data.watching,
          media,
        };
        const html =
          (await renderToString(<ThreadHeader {...threadProps} />)) +
          String(data.thread.custom_html ?? "") +
          (await renderToString(<Thread {...threadProps} />));
        return renderDoc(`${data.thread.title} · 4orm`, viewer, undefined, html);
      },

      async replyThread({ request, url, params }) {
        const session = await readSession(request);
        if (!session?.did) return redirectToLogin(url);
        const id = Number.parseInt(params.id, 10);
        const form = await request.formData();
        const rawQuote = String(form.get("quoted_post_id") ?? "").trim();
        await callOrb(
          "reply",
          [
            session.did,
            id,
            {
              content: String(form.get("content") ?? ""),
              content_format: String(form.get("content_format") ?? "bbcode"),
              quoted_post_id: rawQuote ? Number.parseInt(rawQuote, 10) : null,
            },
          ],
          session.did,
        );
        return Response.redirect(`${url.origin}/forum/${id}`, 303);
      },

      async watchThread({ request, url, params }) {
        const session = await readSession(request);
        if (!session?.did) return redirectToLogin(url);
        const id = Number.parseInt(params.id, 10);
        await callOrb("toggleThreadWatch", [session.did, id], session.did);
        return Response.redirect(`${url.origin}/forum/${id}`, 303);
      },

      async pinThread({ request, url, params }) {
        const session = await readSession(request);
        if (!session?.did) return redirectToLogin(url);
        const id = Number.parseInt(params.id, 10);
        await callOrb("pinThread", [session.did, id], session.did);
        return Response.redirect(`${url.origin}/forum/${id}`, 303);
      },

      async lockThread({ request, url, params }) {
        const session = await readSession(request);
        if (!session?.did) return redirectToLogin(url);
        const id = Number.parseInt(params.id, 10);
        await callOrb("lockThread", [session.did, id], session.did);
        return Response.redirect(`${url.origin}/forum/${id}`, 303);
      },

      async deleteThread({ request, url, params }) {
        const session = await readSession(request);
        if (!session?.did) return redirectToLogin(url);
        const id = Number.parseInt(params.id, 10);
        await callOrb("deleteThread", [session.did, id], session.did);
        return Response.redirect(`${url.origin}/forum`, 303);
      },

      async editPostSave({ request, url, params }) {
        const session = await readSession(request);
        if (!session?.did) return redirectToLogin(url);
        const form = await request.formData();
        const res = await callOrb(
          "editPost",
          [
            session.did,
            Number(params.id),
            {
              content: String(form.get("content") ?? ""),
              content_format: String(form.get("content_format") ?? "bbcode"),
            },
          ],
          session.did,
        );
        return Response.redirect(`${url.origin}/forum/${res.threadId}`, 303);
      },

      async deletePost({ request, url, params }) {
        const session = await readSession(request);
        if (!session?.did) return redirectToLogin(url);
        const res = await callOrb(
          "deletePost",
          [session.did, Number(params.id)],
          session.did,
        );
        return Response.redirect(`${url.origin}/forum/${res.threadId}`, 303);
      },

      async chat({ request }) {
        const [messages, viewer] = await Promise.all([
          callOrb("listChatMessages", [0, 80]),
          resolveViewer(request),
        ]);
        return renderDoc(
          "chat · 4orm",
          viewer,
          <Chat messages={messages} member={viewer} />,
        );
      },

      async postChat({ request, url }) {
        const session = await readSession(request);
        if (!session?.did) return redirectToLogin(url);
        const form = await request.formData();
        await callOrb(
          "postChatMessage",
          [session.did, String(form.get("message") ?? "")],
          session.did,
        );
        return Response.redirect(`${url.origin}/chat`, 303);
      },

      async chatMessages({ url }) {
        const after = Number.parseInt(url.searchParams.get("after") ?? "0", 10);
        const messages = await callOrb("listChatMessages", [
          Number.isFinite(after) && after > 0 ? after : 0,
          80,
        ]);
        return Response.json({ messages });
      },

      async settings({ request, url }) {
        const session = await readSession(request);
        if (!session?.did) return redirectToLogin(url);
        const [viewer, snap] = await Promise.all([
          resolveViewer(request),
          callOrb("settingsSnapshot", [session.did], session.did),
        ]);
        if (!viewer) {
          return new Response("Your account is not a 4orm member yet.", {
            status: 403,
          });
        }
        if (wantsJSON(request)) {
          return Response.json(settingsJSON(snap));
        }
        return renderDoc(
          "settings · 4orm",
          viewer,
          <Settings
            profile={snap.profile}
            pages={snap.pages}
            card={snap.card}
            media={snap.media}
            tracks={snap.tracks}
            invites={snap.invites}
          />,
        );
      },

      async saveSettings({ request, url }) {
        const session = await readSession(request);
        if (!session?.did) return redirectToLogin(url);
        const form = await request.formData();
        await callOrb(
          "updateProfile",
          [
            session.did,
            {
              display_name: String(form.get("display_name") ?? "").slice(0, 80),
              content: String(form.get("content") ?? ""),
              content_format: String(form.get("content_format") ?? "html"),
              custom_css: String(form.get("custom_css") ?? ""),
              custom_html: String(form.get("custom_html") ?? ""),
              layout: String(form.get("layout") ?? "default"),
              forum_signature: String(form.get("forum_signature") ?? ""),
            },
          ],
          session.did,
        );
        return Response.redirect(`${url.origin}/settings`, 303);
      },

      async saveCard({ request, url }) {
        const session = await readSession(request);
        if (!session?.did) return redirectToLogin(url);
        const form = await request.formData();
        await callOrb(
          "saveCard",
          [
            session.did,
            {
              headline: String(form.get("headline") ?? ""),
              content: String(form.get("content") ?? ""),
              content_format: String(form.get("content_format") ?? "html"),
              accent_color: String(form.get("accent_color") ?? "#00ffff"),
              border_style: String(form.get("border_style") ?? "outset"),
              card_css: String(form.get("card_css") ?? ""),
            },
          ],
          session.did,
        );
        return Response.redirect(`${url.origin}/settings`, 303);
      },

      async saveStatus({ request, url }) {
        const session = await readSession(request);
        if (!session?.did) return redirectToLogin(url);
        const form = await request.formData();
        await callOrb(
          "updateProfile",
          [
            session.did,
            {
              status_emoji: String(form.get("status_emoji") ?? "").slice(0, 10),
              status_text: String(form.get("status_text") ?? "").slice(0, 140),
              status_css: String(form.get("status_css") ?? ""),
              status_html: String(form.get("status_html") ?? ""),
            },
          ],
          session.did,
        );
        return Response.redirect(`${url.origin}/settings`, 303);
      },

      async saveWebring({ request, url }) {
        const session = await readSession(request);
        if (!session?.did) return redirectToLogin(url);
        const form = await request.formData();
        await callOrb(
          "updateProfile",
          [session.did, { in_webring: form.get("in_webring") === "on" ? 1 : 0 }],
          session.did,
        );
        return Response.redirect(`${url.origin}/settings`, 303);
      },

      async createPage({ request, url }) {
        const session = await readSession(request);
        if (!session?.did) return redirectToLogin(url);
        const form = await request.formData();
        await callOrb(
          "savePage",
          [
            session.did,
            {
              slug: String(form.get("slug") ?? ""),
              title: String(form.get("title") ?? ""),
              content: String(form.get("content") ?? ""),
              content_format: String(form.get("content_format") ?? "html"),
              layout: String(form.get("layout") ?? "default"),
              is_public: form.get("is_public") === "0" ? 0 : 1,
            },
          ],
          session.did,
        );
        return Response.redirect(`${url.origin}/settings`, 303);
      },

      async deletePage({ request, url, params }) {
        const session = await readSession(request);
        if (!session?.did) return redirectToLogin(url);
        await callOrb("deletePage", [session.did, params.slug], session.did);
        return Response.redirect(`${url.origin}/settings`, 303);
      },

      async admin({ request, url }) {
        const session = await readSession(request);
        if (!session?.did) return redirectToLogin(url);
        const [viewer, users, banner] = await Promise.all([
          resolveViewer(request),
          callOrb("adminUsers", [session.did], session.did),
          callOrb("getBanner", []),
        ]);
        if (!viewer) return redirectToLogin(url);
        return renderDoc(
          "admin · 4orm",
          viewer,
          <>
            <AdminBanner banner={banner ?? {}} />
            <AdminUsers users={users} storage={[]} />
          </>,
          undefined,
          banner,
        );
      },

      async adminBanner({ request, url }) {
        const session = await readSession(request);
        if (!session?.did) return redirectToLogin(url);
        const form = await request.formData();
        await callOrb(
          "saveBanner",
          [
            session.did,
            {
              banner_enabled: form.get("banner_enabled") === "on" ? 1 : 0,
              banner_html: String(form.get("banner_html") ?? ""),
              banner_css: String(form.get("banner_css") ?? ""),
            },
          ],
          session.did,
        );
        return Response.redirect(`${url.origin}/admin`, 303);
      },

      async uploads({ params }) {
        const bucket = env.FOURM_BUCKET;
        if (!bucket) return new Response("Media not configured", { status: 503 });
        const key = params.path
          .split("/")
          .map((s) => decodeURIComponent(s))
          .join("/");
        if (key.includes("..")) return new Response("Bad path", { status: 400 });
        const obj = await bucket.get(key);
        if (!obj) return new Response("Not found", { status: 404 });
        const headers = new Headers();
        obj.writeHttpMetadata(headers);
        if (!headers.has("Content-Type")) {
          const meta = await callOrb("getMediaByPath", [key]);
          headers.set("Content-Type", meta?.mime_type || "application/octet-stream");
        }
        headers.set("Cache-Control", "public, max-age=31536000, immutable");
        return new Response(obj.body, { status: 200, headers });
      },

      async adminImport({ request }) {
        if (!verifyAdminBearer(request, env)) {
          return new Response("Unauthorized", { status: 401 });
        }
        const body = (await request.json()) as {
          replace?: boolean;
          snapshot: FourmImportSnapshot;
        };
        const result = await callOrb("importSnapshot", [
          body.snapshot ?? {},
          Boolean(body.replace),
        ]);
        return Response.json(result);
      },

      async adminMedia({ request, params }) {
        if (!verifyAdminBearer(request, env)) {
          return new Response("Unauthorized", { status: 401 });
        }
        const bucket = env.FOURM_BUCKET;
        if (!bucket) return new Response("Media not configured", { status: 503 });
        const key = params.path
          .split("/")
          .map((s) => decodeURIComponent(s))
          .join("/");
        if (!key || key.includes("..")) {
          return new Response("Bad path", { status: 400 });
        }
        const contentType =
          request.headers.get("Content-Type") || "application/octet-stream";
        const bytes = await request.arrayBuffer();
        await bucket.put(key, bytes, { httpMetadata: { contentType } });
        return Response.json({ ok: true, key, bytes: bytes.byteLength });
      },
    },
  });

  try {
    return await router.fetch(request);
  } catch (err) {
    if (err instanceof FourmError) {
      return new Response(err.message, { status: err.status });
    }
    throw err;
  }
}
