import { and, asc, desc, eq } from "drizzle-orm";
import {
  fourmForumPosts,
  fourmForumThreads,
  fourmThreadWatchers,
  fourmUsers,
} from "../../fourm-schema.gen.ts";
import { isoNow, nextIntId, type FourmContext } from "./context.ts";
import { FourmError } from "./types.ts";

export function createForumMethods(ctx: FourmContext) {
  const { db, resolveMemberByDid, isAdminUser, requireActor, requireAdmin } =
    ctx;

  function forumIndex(page = 1) {
    const current = Math.max(1, page);
    const allThreads = db
      .select()
      .from(fourmForumThreads)
      .orderBy(
        desc(fourmForumThreads.is_pinned),
        desc(fourmForumThreads.last_reply_at),
        desc(fourmForumThreads.id),
      )
      .all();
    const total = allThreads.length;
    const slice = allThreads.slice((current - 1) * 25, current * 25);
    const users = new Map(
      db
        .select({
          id: fourmUsers.id,
          username: fourmUsers.username,
          display_name: fourmUsers.display_name,
        })
        .from(fourmUsers)
        .all()
        .map((u) => [u.id, u]),
    );
    return {
      threads: slice.map((t) => ({
        ...t,
        author_username: users.get(t.author_id)?.username ?? "member",
        author_display_name: users.get(t.author_id)?.display_name ?? "Member",
      })),
      total,
      page: current,
      total_pages: Math.max(1, Math.ceil(total / 25)),
    };
  }

  function thread(id: number, page = 1, viewerDid: string | null = null) {
    const t = db
      .select()
      .from(fourmForumThreads)
      .where(eq(fourmForumThreads.id, id))
      .get();
    if (!t) throw new FourmError(404, "Thread not found");
    const allPosts = db
      .select()
      .from(fourmForumPosts)
      .where(eq(fourmForumPosts.thread_id, id))
      .orderBy(asc(fourmForumPosts.created_at), asc(fourmForumPosts.id))
      .all();
    const current = Math.max(1, page);
    const slice = allPosts.slice((current - 1) * 50, current * 50);
    const users = new Map(
      db
        .select()
        .from(fourmUsers)
        .all()
        .map((u) => [u.id, u]),
    );
    const threadAuthor = users.get(t.author_id);
    const viewer = viewerDid ? resolveMemberByDid(viewerDid) : null;
    const watching =
      viewer !== null &&
      Boolean(
        db
          .select({ id: fourmThreadWatchers.id })
          .from(fourmThreadWatchers)
          .where(
            and(
              eq(fourmThreadWatchers.user_id, viewer.id),
              eq(fourmThreadWatchers.thread_id, id),
            ),
          )
          .get(),
      );
    return {
      thread: {
        ...t,
        username: threadAuthor?.username ?? "member",
        display_name: threadAuthor?.display_name ?? "Member",
        author_username: threadAuthor?.username ?? "member",
        author_display_name: threadAuthor?.display_name ?? "Member",
      },
      total_posts: allPosts.length,
      page: current,
      total_pages: Math.max(1, Math.ceil(allPosts.length / 50)),
      watching,
      posts: slice.map((p) => {
        const author = users.get(p.author_id);
        return {
          ...p,
          username: author?.username ?? "member",
          display_name: author?.display_name ?? "Member",
          forum_signature: author?.forum_signature ?? "",
          author_username: author?.username ?? "member",
          author_display_name: author?.display_name ?? "Member",
          author_signature: author?.forum_signature ?? "",
        };
      }),
    };
  }

  function createThread(
    actorDid: string,
    input: {
      title: string;
      content: string;
      content_format?: string;
      custom_css?: string;
      custom_html?: string;
    },
  ) {
    const actor = requireActor(actorDid);
    const title = input.title.trim().slice(0, 200);
    const content = input.content.trim();
    if (!title || !content)
      throw new FourmError(422, "Title and post are required");
    const now = isoNow();
    const threadId = nextIntId(db, fourmForumThreads);
    db.insert(fourmForumThreads)
      .values({
        id: threadId,
        author_id: actor.id,
        title,
        custom_css: input.custom_css ?? "",
        custom_html: input.custom_html ?? "",
        is_pinned: 0,
        is_locked: 0,
        reply_count: 0,
        last_reply_at: now,
        last_reply_by_id: actor.id,
        created_at: now,
      })
      .run();
    const postId = nextIntId(db, fourmForumPosts);
    db.insert(fourmForumPosts)
      .values({
        id: postId,
        thread_id: threadId,
        author_id: actor.id,
        content,
        content_format: input.content_format || "bbcode",
        quoted_post_id: null,
        quoted_content: null,
        quoted_content_format: null,
        quoted_author: null,
        is_edited: 0,
        created_at: now,
        updated_at: now,
      })
      .run();
    return { threadId, postId };
  }

  function reply(
    actorDid: string,
    threadId: number,
    input: {
      content: string;
      content_format?: string;
      quoted_post_id?: number | null;
    },
  ) {
    const actor = requireActor(actorDid);
    const t = db
      .select()
      .from(fourmForumThreads)
      .where(eq(fourmForumThreads.id, threadId))
      .get();
    if (!t) throw new FourmError(404, "Thread not found");
    if (t.is_locked && !isAdminUser(actor)) {
      throw new FourmError(403, "Thread is locked");
    }
    const content = input.content.trim();
    if (!content) throw new FourmError(422, "Reply cannot be empty");
    let quotedContent: string | null = null;
    let quotedFormat: string | null = null;
    let quotedAuthor: string | null = null;
    if (input.quoted_post_id) {
      const qp = db
        .select()
        .from(fourmForumPosts)
        .where(eq(fourmForumPosts.id, input.quoted_post_id))
        .get();
      if (qp && qp.thread_id === threadId) {
        quotedContent = qp.content;
        quotedFormat = qp.content_format;
        quotedAuthor =
          db
            .select({ username: fourmUsers.username })
            .from(fourmUsers)
            .where(eq(fourmUsers.id, qp.author_id))
            .get()?.username ?? "member";
      }
    }
    const now = isoNow();
    const postId = nextIntId(db, fourmForumPosts);
    db.insert(fourmForumPosts)
      .values({
        id: postId,
        thread_id: threadId,
        author_id: actor.id,
        content,
        content_format: input.content_format || "bbcode",
        quoted_post_id: input.quoted_post_id ?? null,
        quoted_content: quotedContent,
        quoted_content_format: quotedFormat,
        quoted_author: quotedAuthor,
        is_edited: 0,
        created_at: now,
        updated_at: now,
      })
      .run();
    db.update(fourmForumThreads)
      .set({
        reply_count: t.reply_count + 1,
        last_reply_at: now,
        last_reply_by_id: actor.id,
      })
      .where(eq(fourmForumThreads.id, threadId))
      .run();
    return { postId };
  }

  function getPostForEdit(actorDid: string, postId: number) {
    const actor = requireActor(actorDid);
    const post = db
      .select()
      .from(fourmForumPosts)
      .where(eq(fourmForumPosts.id, postId))
      .get();
    if (!post) throw new FourmError(404, "Post not found");
    if (post.author_id !== actor.id && !isAdminUser(actor)) {
      throw new FourmError(403, "Forbidden");
    }
    return post;
  }

  function getThreadForEdit(actorDid: string, threadId: number) {
    const actor = requireActor(actorDid);
    const t = db
      .select()
      .from(fourmForumThreads)
      .where(eq(fourmForumThreads.id, threadId))
      .get();
    if (!t) throw new FourmError(404, "Thread not found");
    if (t.author_id !== actor.id && !isAdminUser(actor)) {
      throw new FourmError(403, "Forbidden");
    }
    return t;
  }

  function editThread(
    actorDid: string,
    threadId: number,
    input: { title: string; custom_css?: string; custom_html?: string },
  ) {
    const actor = requireActor(actorDid);
    const t = db
      .select()
      .from(fourmForumThreads)
      .where(eq(fourmForumThreads.id, threadId))
      .get();
    if (!t) throw new FourmError(404, "Thread not found");
    if (t.author_id !== actor.id && !isAdminUser(actor)) {
      throw new FourmError(403, "Forbidden");
    }
    const title = input.title.trim().slice(0, 200);
    if (!title) throw new FourmError(422, "Title is required");
    db.update(fourmForumThreads)
      .set({
        title,
        custom_css: input.custom_css ?? t.custom_css,
        custom_html: input.custom_html ?? t.custom_html,
      })
      .where(eq(fourmForumThreads.id, threadId))
      .run();
    return { threadId };
  }

  function editPost(
    actorDid: string,
    postId: number,
    input: { content: string; content_format?: string },
  ) {
    const actor = requireActor(actorDid);
    const post = db
      .select()
      .from(fourmForumPosts)
      .where(eq(fourmForumPosts.id, postId))
      .get();
    if (!post) throw new FourmError(404, "Post not found");
    if (post.author_id !== actor.id && !isAdminUser(actor)) {
      throw new FourmError(403, "Forbidden");
    }
    const content = input.content.trim();
    if (!content) throw new FourmError(422, "Post cannot be empty");
    db.update(fourmForumPosts)
      .set({
        content,
        content_format: input.content_format || post.content_format,
        is_edited: 1,
        updated_at: isoNow(),
      })
      .where(eq(fourmForumPosts.id, postId))
      .run();
    return { threadId: post.thread_id, postId };
  }

  function deletePost(actorDid: string, postId: number) {
    const actor = requireActor(actorDid);
    const post = db
      .select()
      .from(fourmForumPosts)
      .where(eq(fourmForumPosts.id, postId))
      .get();
    if (!post) throw new FourmError(404, "Post not found");
    if (post.author_id !== actor.id && !isAdminUser(actor)) {
      throw new FourmError(403, "Forbidden");
    }
    db.delete(fourmForumPosts).where(eq(fourmForumPosts.id, postId)).run();
    const remaining = db
      .select({
        id: fourmForumPosts.id,
        author_id: fourmForumPosts.author_id,
        created_at: fourmForumPosts.created_at,
      })
      .from(fourmForumPosts)
      .where(eq(fourmForumPosts.thread_id, post.thread_id))
      .orderBy(asc(fourmForumPosts.created_at), asc(fourmForumPosts.id))
      .all();
    const latest = remaining.at(-1);
    db.update(fourmForumThreads)
      .set({
        reply_count: Math.max(0, remaining.length - 1),
        ...(latest
          ? {
              last_reply_at: latest.created_at,
              last_reply_by_id: latest.author_id,
            }
          : {}),
      })
      .where(eq(fourmForumThreads.id, post.thread_id))
      .run();
    return { threadId: post.thread_id };
  }

  function pinThread(actorDid: string, threadId: number) {
    requireAdmin(actorDid);
    const t = db
      .select()
      .from(fourmForumThreads)
      .where(eq(fourmForumThreads.id, threadId))
      .get();
    if (!t) throw new FourmError(404, "Thread not found");
    db.update(fourmForumThreads)
      .set({ is_pinned: t.is_pinned ? 0 : 1 })
      .where(eq(fourmForumThreads.id, threadId))
      .run();
    return { is_pinned: !t.is_pinned };
  }

  function lockThread(actorDid: string, threadId: number) {
    requireAdmin(actorDid);
    const t = db
      .select()
      .from(fourmForumThreads)
      .where(eq(fourmForumThreads.id, threadId))
      .get();
    if (!t) throw new FourmError(404, "Thread not found");
    db.update(fourmForumThreads)
      .set({ is_locked: t.is_locked ? 0 : 1 })
      .where(eq(fourmForumThreads.id, threadId))
      .run();
    return { is_locked: !t.is_locked };
  }

  function deleteThread(actorDid: string, threadId: number) {
    const actor = requireActor(actorDid);
    const t = db
      .select()
      .from(fourmForumThreads)
      .where(eq(fourmForumThreads.id, threadId))
      .get();
    if (!t) throw new FourmError(404, "Thread not found");
    if (t.author_id !== actor.id && !isAdminUser(actor)) {
      throw new FourmError(403, "Forbidden");
    }
    db.delete(fourmThreadWatchers)
      .where(eq(fourmThreadWatchers.thread_id, threadId))
      .run();
    db.delete(fourmForumPosts)
      .where(eq(fourmForumPosts.thread_id, threadId))
      .run();
    db.delete(fourmForumThreads)
      .where(eq(fourmForumThreads.id, threadId))
      .run();
    return { deleted: threadId };
  }

  function toggleThreadWatch(actorDid: string, threadId: number) {
    const actor = requireActor(actorDid);
    const t = db
      .select({ id: fourmForumThreads.id })
      .from(fourmForumThreads)
      .where(eq(fourmForumThreads.id, threadId))
      .get();
    if (!t) throw new FourmError(404, "Thread not found");
    const existing = db
      .select()
      .from(fourmThreadWatchers)
      .where(
        and(
          eq(fourmThreadWatchers.user_id, actor.id),
          eq(fourmThreadWatchers.thread_id, threadId),
        ),
      )
      .get();
    if (existing) {
      db.delete(fourmThreadWatchers)
        .where(eq(fourmThreadWatchers.id, existing.id))
        .run();
      return { watching: false };
    }
    db.insert(fourmThreadWatchers)
      .values({
        id: nextIntId(db, fourmThreadWatchers),
        user_id: actor.id,
        thread_id: threadId,
        created_at: isoNow(),
      })
      .run();
    return { watching: true };
  }

  function forumFeed() {
    const usersById = new Map(
      db
        .select({
          id: fourmUsers.id,
          username: fourmUsers.username,
          display_name: fourmUsers.display_name,
        })
        .from(fourmUsers)
        .all()
        .map((u) => [u.id, u]),
    );
    const threadsById = new Map(
      db
        .select({ id: fourmForumThreads.id, title: fourmForumThreads.title })
        .from(fourmForumThreads)
        .all()
        .map((t) => [t.id, t.title]),
    );
    return db
      .select()
      .from(fourmForumPosts)
      .orderBy(desc(fourmForumPosts.created_at), desc(fourmForumPosts.id))
      .limit(100)
      .all()
      .map((p) => {
        const u = usersById.get(p.author_id);
        return {
          ...p,
          thread_title: threadsById.get(p.thread_id) ?? "",
          username: u?.username ?? "member",
          display_name: u?.display_name ?? "Member",
          author_username: u?.username ?? "member",
          author_display_name: u?.display_name ?? u?.username ?? "Member",
        };
      });
  }

  return {
    forumIndex,
    thread,
    createThread,
    reply,
    getPostForEdit,
    getThreadForEdit,
    editThread,
    editPost,
    deletePost,
    pinThread,
    lockThread,
    deleteThread,
    toggleThreadWatch,
    forumFeed,
  };
}
