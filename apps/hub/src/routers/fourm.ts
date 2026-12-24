import { createRouter } from "remix/router";
import { get, post, put, route } from "remix/routes";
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
import { FourmError, type FourmImportSnapshot } from "../orbs/fourm-store.ts";
import { renderHtml } from "../views/html.ts";
import {
  renderFourmChat,
  renderFourmForumList,
  renderFourmHome,
  renderFourmMemberPage,
  renderFourmNewThread,
  renderFourmProfile,
  renderFourmSettings,
  renderFourmThread,
} from "../views/fourm.tsx";

const fourmRoutes = route({
  home: get("/"),
  login: get("/login"),
  authStart: get("/auth/start"),
  authCallback: get("/_auth/callback"),
  logout: post("/logout"),
  profile: get("/u/:username"),
  profileGuestbook: post("/u/:username/guestbook"),
  page: get("/u/:username/page/*slug"),
  shortPage: get("/u/:username/p/*slug"),
  forum: get("/forum"),
  newThread: get("/forum/new"),
  createThread: post("/forum/new"),
  thread: get("/forum/:id"),
  replyThread: post("/forum/:id/reply"),
  chat: get("/chat"),
  postChat: post("/chat"),
  chatMessages: get("/chat/messages"),
  settings: get("/settings"),
  saveSettings: post("/settings"),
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

export async function handleFourmRequest(
  request: Request,
  env: HubEnv,
  readSession: (req: Request) => Promise<PdsSession | null>,
): Promise<Response> {
  const orb = getFourmOrbStub(env);
  const router = createRouter();

  async function resolveViewer(req: Request) {
    const session = await readSession(req);
    if (!session?.did) return null;
    return orb.resolveMemberByDid(session.did);
  }

  function redirectToLogin(url: URL): Response {
    const authOrigin = buildSubdomainOrigin(url, env, "auth");
    return redirectToAuthBounce(authOrigin, url.toString());
  }

  router.map(fourmRoutes, {
    actions: {
      async home({ request }) {
        const [snapshot, viewer] = await Promise.all([
          orb.getHomeSnapshot(),
          resolveViewer(request),
        ]);
        return renderHtml(renderFourmHome({ snapshot, viewer }));
      },

      login({ url }) {
        const authOrigin = buildSubdomainOrigin(url, env, "auth");
        return redirectToAuthBounce(authOrigin, `${url.origin}/`);
      },

      authStart({ url }) {
        const authOrigin = buildSubdomainOrigin(url, env, "auth");
        return redirectToAuthBounce(authOrigin, `${url.origin}/`);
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
        const [data, viewer, banner] = await Promise.all([
          orb.getPublicProfile(params.username, true),
          resolveViewer(request),
          orb.getBanner(),
        ]);
        return renderHtml(
          renderFourmProfile({
            profile: data.profile,
            avatarPath: data.avatar?.storage_path ?? null,
            card: data.card,
            totalViews: data.totalViews,
            pages: data.pages,
            guestbook: data.guestbook,
            playlist: data.playlist,
            viewer,
            banner,
          }),
        );
      },

      async profileGuestbook({ request, url, params }) {
        const session = await readSession(request);
        if (!session?.did) return redirectToLogin(url);
        const form = await request.formData();
        const message = String(form.get("message") ?? "");
        await orb.postGuestbook(session.did, params.username, message);
        return Response.redirect(
          `${url.origin}/u/${encodeURIComponent(params.username)}`,
          303,
        );
      },

      async page({ request, params }) {
        const session = await readSession(request);
        const [data, viewer, banner] = await Promise.all([
          orb.getPublicPage(params.username, params.slug, session?.did ?? null),
          resolveViewer(request),
          orb.getBanner(),
        ]);
        return renderHtml(
          renderFourmMemberPage({
            profile: data.profile,
            page: data.page,
            pages: data.pages,
            viewer,
            banner,
          }),
        );
      },

      async shortPage({ request, params }) {
        const session = await readSession(request);
        const [data, viewer, banner] = await Promise.all([
          orb.getPublicPage(params.username, params.slug, session?.did ?? null),
          resolveViewer(request),
          orb.getBanner(),
        ]);
        return renderHtml(
          renderFourmMemberPage({
            profile: data.profile,
            page: data.page,
            pages: data.pages,
            viewer,
            banner,
          }),
        );
      },

      async forum({ request }) {
        const [threads, viewer, banner] = await Promise.all([
          orb.listForumThreads(),
          resolveViewer(request),
          orb.getBanner(),
        ]);
        return renderHtml(renderFourmForumList({ threads, viewer, banner }));
      },

      async newThread({ request, url }) {
        const viewer = await resolveViewer(request);
        if (!viewer) return redirectToLogin(url);
        const banner = await orb.getBanner();
        return renderHtml(renderFourmNewThread({ viewer, banner }));
      },

      async createThread({ request, url }) {
        const session = await readSession(request);
        if (!session?.did) return redirectToLogin(url);
        const form = await request.formData();
        const created = await orb.createForumThread(session.did, {
          title: String(form.get("title") ?? ""),
          content: String(form.get("content") ?? ""),
          content_format: String(form.get("content_format") ?? "bbcode"),
        });
        return Response.redirect(`${url.origin}/forum/${created.threadId}`, 303);
      },

      async thread({ request, params }) {
        const threadId = Number.parseInt(params.id, 10);
        if (!Number.isFinite(threadId)) {
          return new Response("Not found", { status: 404 });
        }
        const [data, viewer, banner] = await Promise.all([
          orb.getForumThread(threadId),
          resolveViewer(request),
          orb.getBanner(),
        ]);
        return renderHtml(
          renderFourmThread({
            thread: data.thread,
            posts: data.posts,
            viewer,
            banner,
          }),
        );
      },

      async replyThread({ request, url, params }) {
        const session = await readSession(request);
        if (!session?.did) return redirectToLogin(url);
        const threadId = Number.parseInt(params.id, 10);
        if (!Number.isFinite(threadId)) {
          return new Response("Not found", { status: 404 });
        }
        const form = await request.formData();
        await orb.replyForumThread(session.did, threadId, {
          content: String(form.get("content") ?? ""),
        });
        return Response.redirect(`${url.origin}/forum/${threadId}`, 303);
      },

      async chat({ request }) {
        const [messages, viewer, banner] = await Promise.all([
          orb.listChatMessages(0, 80),
          resolveViewer(request),
          orb.getBanner(),
        ]);
        return renderHtml(renderFourmChat({ messages, viewer, banner }));
      },

      async postChat({ request, url }) {
        const session = await readSession(request);
        if (!session?.did) return redirectToLogin(url);
        const form = await request.formData();
        await orb.postChatMessage(session.did, String(form.get("message") ?? ""));
        return Response.redirect(`${url.origin}/chat`, 303);
      },

      async chatMessages({ url }) {
        const after = Number.parseInt(url.searchParams.get("after") ?? "0", 10);
        const messages = await orb.listChatMessages(
          Number.isFinite(after) && after > 0 ? after : 0,
          80,
        );
        return Response.json({ messages });
      },

      async settings({ request, url }) {
        const session = await readSession(request);
        if (!session?.did) return redirectToLogin(url);
        const viewer = await orb.resolveMemberByDid(session.did);
        if (!viewer) {
          return new Response("Your account is not a 4orm member yet.", {
            status: 403,
          });
        }
        const [pages, media, banner] = await Promise.all([
          orb.listUserPages(session.did),
          orb.listUserMedia(session.did),
          orb.getBanner(),
        ]);
        return renderHtml(renderFourmSettings({ viewer, pages, media, banner }));
      },

      async saveSettings({ request, url }) {
        const session = await readSession(request);
        if (!session?.did) return redirectToLogin(url);
        const form = await request.formData();
        await orb.updateProfile(session.did, {
          display_name: String(form.get("display_name") ?? "").slice(0, 80),
          status_emoji: String(form.get("status_emoji") ?? "").slice(0, 10),
          status_text: String(form.get("status_text") ?? "").slice(0, 140),
          content: String(form.get("content") ?? ""),
          custom_css: String(form.get("custom_css") ?? ""),
          forum_signature: String(form.get("forum_signature") ?? ""),
        });
        return Response.redirect(`${url.origin}/settings`, 303);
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
          const meta = await orb.getMediaByPath(key);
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
        const result = await orb.importSnapshot(
          body.snapshot ?? {},
          Boolean(body.replace),
        );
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
