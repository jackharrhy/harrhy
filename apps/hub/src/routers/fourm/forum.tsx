import { forumFeed } from "../../fourm/feeds.ts";
import { wantsJSON } from "../../fourm/http.ts";
import { postContent } from "../../fourm/rendering.ts";
import { forumJSON, threadJSON } from "../../fourm/view-json.ts";
import { FourmError } from "../../orbs/fourm/store/index.ts";
import {
  Forum,
  ForumEditor,
  renderThreadHtml,
  ThreadEditor,
} from "../../views/fourm.tsx";
import type { FourmActions, FourmRouterContext } from "./helpers.tsx";

export function createForumActions(
  ctx: FourmRouterContext,
): Pick<
  FourmActions,
  | "forumFeed"
  | "forum"
  | "newThread"
  | "createThread"
  | "previewPost"
  | "thread"
  | "editThread"
  | "editThreadSave"
  | "replyThread"
  | "watchThread"
  | "pinThread"
  | "lockThread"
  | "deleteThread"
  | "editPost"
  | "editPostSave"
  | "deletePost"
> {
  const { callOrb, readSession, resolveViewer, redirectToLogin, renderDoc } =
    ctx;

  return {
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
        callOrb(
          "thread",
          [id, pageNum, session?.did ?? null],
          session?.did ?? null,
        ),
        resolveViewer(request),
      ]);
      if (wantsJSON(request)) return Response.json(threadJSON(data));
      const media =
        session?.did && viewer
          ? (await callOrb("settingsSnapshot", [session.did], session.did))
              .media
          : [];
      const html = await renderThreadHtml({
        thread: data.thread,
        posts: data.posts,
        member: viewer,
        page: data.page,
        total_pages: data.total_pages,
        watching: data.watching,
        media,
      });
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

    async editThread({ request, url, params }) {
      const session = await readSession(request);
      if (!session?.did) return redirectToLogin(url);
      const id = Number.parseInt(params.id, 10);
      if (!Number.isFinite(id)) throw new FourmError(404, "Thread not found");
      const [viewer, thread] = await Promise.all([
        resolveViewer(request),
        callOrb("getThreadForEdit", [session.did, id], session.did),
      ]);
      if (!viewer) return redirectToLogin(url);
      return renderDoc(
        `edit thread · 4orm`,
        viewer,
        <ThreadEditor thread={thread} />,
      );
    },

    async editThreadSave({ request, url, params }) {
      const session = await readSession(request);
      if (!session?.did) return redirectToLogin(url);
      const id = Number.parseInt(params.id, 10);
      if (!Number.isFinite(id)) throw new FourmError(404, "Thread not found");
      const form = await request.formData();
      await callOrb(
        "editThread",
        [
          session.did,
          id,
          {
            title: String(form.get("title") ?? ""),
            custom_css: String(form.get("custom_css") ?? ""),
            custom_html: String(form.get("custom_html") ?? ""),
          },
        ],
        session.did,
      );
      return Response.redirect(`${url.origin}/forum/${id}`, 303);
    },

    async editPost({ request, url, params }) {
      const session = await readSession(request);
      if (!session?.did) return redirectToLogin(url);
      const id = Number.parseInt(params.id, 10);
      if (!Number.isFinite(id)) throw new FourmError(404, "Post not found");
      const [viewer, post, snap] = await Promise.all([
        resolveViewer(request),
        callOrb("getPostForEdit", [session.did, id], session.did),
        callOrb("settingsSnapshot", [session.did], session.did),
      ]);
      if (!viewer) return redirectToLogin(url);
      return renderDoc(
        "edit post · 4orm",
        viewer,
        <ForumEditor media={snap.media} post={post} />,
      );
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
  };
}
