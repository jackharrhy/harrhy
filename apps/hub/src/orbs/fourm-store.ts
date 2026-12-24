import { and, asc, desc, eq, gt, sql } from "drizzle-orm";
import { defineOrb, OrbRuntime, type OrbStorageInput } from "@harrhy/orbit";
import {
  fourmChatMessages,
  fourmForumPosts,
  fourmForumThreads,
  fourmGuestbookEntries,
  fourmInvites,
  fourmMedia,
  fourmPages,
  fourmPlaylistItems,
  fourmProfileCards,
  fourmSchema,
  fourmSiteSettings,
  fourmThreadWatchers,
  fourmUsers,
  fourmVisitorCounters,
} from "./fourm-schema.gen.ts";

export type FourmUserRow = typeof fourmUsers.$inferSelect;
export type FourmPageRow = typeof fourmPages.$inferSelect;
export type FourmMediaRow = typeof fourmMedia.$inferSelect;
export type FourmThreadRow = typeof fourmForumThreads.$inferSelect;
export type FourmPostRow = typeof fourmForumPosts.$inferSelect;
export type FourmChatRow = typeof fourmChatMessages.$inferSelect;
export type FourmGuestbookRow = typeof fourmGuestbookEntries.$inferSelect;
export type FourmInviteRow = typeof fourmInvites.$inferSelect;
export type FourmProfileCardRow = typeof fourmProfileCards.$inferSelect;
export type FourmPlaylistRow = typeof fourmPlaylistItems.$inferSelect;
export type FourmSiteBannerRow = typeof fourmSiteSettings.$inferSelect;

export class FourmError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const FourmOrb = defineOrb({
  id: "harrhy.fourm",
  schema: fourmSchema,
  views: {},
  methods: {},
});

const isoNow = () => new Date().toISOString().replace("T", " ").slice(0, 19);

function nextIntId(
  db: OrbRuntime<typeof fourmSchema>["db"],
  table:
    | typeof fourmUsers
    | typeof fourmPages
    | typeof fourmMedia
    | typeof fourmForumThreads
    | typeof fourmForumPosts
    | typeof fourmChatMessages
    | typeof fourmGuestbookEntries
    | typeof fourmInvites
    | typeof fourmPlaylistItems
    | typeof fourmThreadWatchers,
): number {
  const row = db
    .select({ maxId: sql<number | null>`max(${table.id})` })
    .from(table)
    .get();
  return (row?.maxId ?? 0) + 1;
}

export interface FourmImportSnapshot {
  site_settings?: (typeof fourmSiteSettings.$inferInsert)[];
  users?: (typeof fourmUsers.$inferInsert)[];
  invites?: (typeof fourmInvites.$inferInsert)[];
  media?: (typeof fourmMedia.$inferInsert)[];
  pages?: (typeof fourmPages.$inferInsert)[];
  profile_cards?: (typeof fourmProfileCards.$inferInsert)[];
  visitor_counters?: (typeof fourmVisitorCounters.$inferInsert)[];
  guestbook_entries?: (typeof fourmGuestbookEntries.$inferInsert)[];
  playlist_items?: (typeof fourmPlaylistItems.$inferInsert)[];
  forum_threads?: (typeof fourmForumThreads.$inferInsert)[];
  forum_posts?: (typeof fourmForumPosts.$inferInsert)[];
  thread_watchers?: (typeof fourmThreadWatchers.$inferInsert)[];
  chat_messages?: (typeof fourmChatMessages.$inferInsert)[];
}

export async function createFourmStore(
  storage: OrbStorageInput,
  options: { operatorDid?: string | null } = {},
) {
  const runtime = new OrbRuntime(storage, FourmOrb, { pollIntervalMs: 0 });
  await runtime.ensureMigrated();
  const db = runtime.db;

  function ensureUserById(id: number): FourmUserRow {
    const u = db.select().from(fourmUsers).where(eq(fourmUsers.id, id)).get();
    if (!u || u.is_disabled) throw new FourmError(404, "Member not found");
    return u;
  }

  function resolveMemberByDid(did: string): FourmUserRow | null {
    const clean = did.trim();
    if (!clean) return null;
    const found = db
      .select()
      .from(fourmUsers)
      .where(eq(fourmUsers.did, clean))
      .get();
    if (found && !found.is_disabled) return found;
    return null;
  }

  function isAdminUser(user: FourmUserRow): boolean {
    return Boolean(
      user.is_admin ||
        (options.operatorDid && user.did === options.operatorDid),
    );
  }

  function requireActor(actorDid: string): FourmUserRow {
    const actor = resolveMemberByDid(actorDid);
    if (!actor) throw new FourmError(401, "Sign in to continue");
    return actor;
  }

  function requireAdmin(actorDid: string): FourmUserRow {
    const actor = requireActor(actorDid);
    if (!isAdminUser(actor)) throw new FourmError(403, "Admin required");
    return actor;
  }

  function getBanner(): FourmSiteBannerRow | null {
    return (
      db
        .select()
        .from(fourmSiteSettings)
        .where(eq(fourmSiteSettings.id, 1))
        .get() ?? null
    );
  }

  function saveBanner(
    actorDid: string,
    input: { banner_enabled: number; banner_html: string; banner_css: string },
  ) {
    requireAdmin(actorDid);
    const row = { id: 1, ...input };
    db.insert(fourmSiteSettings)
      .values(row)
      .onConflictDoUpdate({ target: fourmSiteSettings.id, set: input })
      .run();
    return row;
  }

  function profileByUsername(username: string): FourmUserRow {
    const profile = db
      .select()
      .from(fourmUsers)
      .where(eq(fourmUsers.username, username))
      .get();
    if (!profile || profile.is_disabled) {
      throw new FourmError(404, "Member not found");
    }
    return profile;
  }

  function home() {
    const users = db
      .select()
      .from(fourmUsers)
      .where(eq(fourmUsers.is_disabled, 0))
      .all();
    const usersById = new Map(users.map((u) => [u.id, u]));
    const latestPageByUser = new Map<number, string>();
    for (const p of db
      .select({ user_id: fourmPages.user_id, updated_at: fourmPages.updated_at })
      .from(fourmPages)
      .all()) {
      const prev = latestPageByUser.get(p.user_id);
      if (!prev || p.updated_at > prev) latestPageByUser.set(p.user_id, p.updated_at);
    }

    const cards = db
      .select()
      .from(fourmProfileCards)
      .all()
      .map((c) => {
        const u = usersById.get(c.user_id);
        if (!u) return null;
        const sortKey = [
          u.updated_at,
          c.updated_at,
          latestPageByUser.get(u.id) ?? u.created_at,
        ]
          .sort()
          .at(-1)!;
        return {
          username: u.username,
          headline: c.headline,
          content: c.content,
          content_format: c.content_format,
          accent_color: c.accent_color,
          border_style: c.border_style,
          card_css: c.card_css,
          _sort: sortKey,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => (a._sort < b._sort ? 1 : a._sort > b._sort ? -1 : 0))
      .map(({ _sort: _, ...rest }) => rest);

    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000)
      .toISOString()
      .replace("T", " ")
      .slice(0, 19);
    const threadsById = new Map(
      db
        .select({ id: fourmForumThreads.id, title: fourmForumThreads.title })
        .from(fourmForumThreads)
        .all()
        .map((t) => [t.id, t.title]),
    );
    const recent = db
      .select()
      .from(fourmForumPosts)
      .where(gt(fourmForumPosts.created_at, twoHoursAgo))
      .orderBy(desc(fourmForumPosts.created_at))
      .limit(5)
      .all()
      .map((p) => {
        const author = usersById.get(p.author_id);
        return {
          ...p,
          thread_title: threadsById.get(p.thread_id) ?? "",
          author_username: author?.username ?? "member",
          author_display_name: author?.display_name ?? "Member",
        };
      });

    return { cards, recent };
  }

  function publicProfile(username: string) {
    const profile = profileByUsername(username);
    const pages = db
      .select({ slug: fourmPages.slug, title: fourmPages.title })
      .from(fourmPages)
      .where(and(eq(fourmPages.user_id, profile.id), eq(fourmPages.is_public, 1)))
      .orderBy(desc(fourmPages.updated_at))
      .all();
    return { profile, pages };
  }

  function publicPage(username: string, slug: string, viewerDid: string | null) {
    const profile = profileByUsername(username);
    const page = db
      .select()
      .from(fourmPages)
      .where(and(eq(fourmPages.user_id, profile.id), eq(fourmPages.slug, slug)))
      .get();
    if (!page) throw new FourmError(404, "Page not found");
    const viewer = viewerDid ? resolveMemberByDid(viewerDid) : null;
    if (
      !page.is_public &&
      (!viewer || (viewer.id !== profile.id && !isAdminUser(viewer)))
    ) {
      throw new FourmError(404, "Page not found");
    }
    return { profile, page };
  }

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
      db.select().from(fourmUsers).all().map((u) => [u.id, u]),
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
    if (!title || !content) throw new FourmError(422, "Title and post are required");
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
        quotedAuthor = ensureUserById(qp.author_id).username;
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
    db.delete(fourmForumPosts).where(eq(fourmForumPosts.thread_id, threadId)).run();
    db.delete(fourmForumThreads).where(eq(fourmForumThreads.id, threadId)).run();
    return { deleted: threadId };
  }

  function toggleThreadWatch(actorDid: string, threadId: number) {
    const actor = requireActor(actorDid);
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

  function listChatMessages(afterId = 0, limit = 80) {
    const rows =
      afterId > 0
        ? db
            .select()
            .from(fourmChatMessages)
            .where(gt(fourmChatMessages.id, afterId))
            .orderBy(asc(fourmChatMessages.id))
            .limit(limit)
            .all()
        : db
            .select()
            .from(fourmChatMessages)
            .orderBy(desc(fourmChatMessages.id))
            .limit(limit)
            .all()
            .reverse();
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
    return rows.map((m) => ({
      ...m,
      username: users.get(m.author_id)?.username ?? "member",
      display_name: users.get(m.author_id)?.display_name ?? "Member",
      author_username: users.get(m.author_id)?.username ?? "member",
      author_display_name: users.get(m.author_id)?.display_name ?? "Member",
    }));
  }

  function postChatMessage(actorDid: string, message: string) {
    const actor = requireActor(actorDid);
    const clean = message.trim().slice(0, 1000);
    if (!clean) throw new FourmError(422, "Message cannot be empty");
    const now = isoNow();
    const id = nextIntId(db, fourmChatMessages);
    db.insert(fourmChatMessages)
      .values({ id, author_id: actor.id, message: clean, created_at: now })
      .run();
    return {
      id,
      author_id: actor.id,
      username: actor.username,
      display_name: actor.display_name,
      author_username: actor.username,
      author_display_name: actor.display_name,
      message: clean,
      created_at: now,
    };
  }

  function guestbook(username: string) {
    const owner = profileByUsername(username);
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
    const entries = db
      .select()
      .from(fourmGuestbookEntries)
      .where(eq(fourmGuestbookEntries.user_id, owner.id))
      .orderBy(desc(fourmGuestbookEntries.created_at), desc(fourmGuestbookEntries.id))
      .all()
      .map((g) => ({
        ...g,
        username: users.get(g.author_id)?.username ?? "member",
        display_name: users.get(g.author_id)?.display_name ?? "Member",
      }));
    return { owner, entries };
  }

  function signGuestbook(actorDid: string, username: string, message: string) {
    const actor = requireActor(actorDid);
    const owner = profileByUsername(username);
    const clean = Array.from(message.trim()).slice(0, 500).join("");
    if (!clean) throw new FourmError(422, "Write a message");
    const id = nextIntId(db, fourmGuestbookEntries);
    db.insert(fourmGuestbookEntries)
      .values({
        id,
        user_id: owner.id,
        author_id: actor.id,
        message: clean,
        created_at: isoNow(),
      })
      .run();
    return { id };
  }

  function deleteGuestbook(actorDid: string, username: string, entryId: number) {
    const actor = requireActor(actorDid);
    const owner = profileByUsername(username);
    if (owner.id !== actor.id && !isAdminUser(actor)) {
      throw new FourmError(403, "Only the guestbook owner can remove entries");
    }
    db.delete(fourmGuestbookEntries)
      .where(
        and(
          eq(fourmGuestbookEntries.user_id, owner.id),
          eq(fourmGuestbookEntries.id, entryId),
        ),
      )
      .run();
    return { deleted: entryId };
  }

  function counter(username: string, increment = true) {
    const owner = profileByUsername(username);
    let row = db
      .select()
      .from(fourmVisitorCounters)
      .where(eq(fourmVisitorCounters.user_id, owner.id))
      .get();
    if (increment) {
      const nextViews = (row?.total_views ?? 0) + 1;
      const now = isoNow();
      db.insert(fourmVisitorCounters)
        .values({ user_id: owner.id, total_views: nextViews, updated_at: now })
        .onConflictDoUpdate({
          target: fourmVisitorCounters.user_id,
          set: { total_views: nextViews, updated_at: now },
        })
        .run();
      row = { user_id: owner.id, total_views: nextViews, updated_at: now };
    }
    return { owner, total_views: row?.total_views ?? 0 };
  }

  function status(username: string) {
    return profileByUsername(username);
  }

  function playlist(username: string) {
    const owner = profileByUsername(username);
    const items = db
      .select()
      .from(fourmPlaylistItems)
      .where(eq(fourmPlaylistItems.user_id, owner.id))
      .orderBy(asc(fourmPlaylistItems.position), asc(fourmPlaylistItems.id))
      .all();
    const mediaById = new Map(
      db
        .select()
        .from(fourmMedia)
        .where(eq(fourmMedia.user_id, owner.id))
        .all()
        .map((m) => [m.id, m]),
    );
    return items
      .map((item) => {
        const m = mediaById.get(item.media_id);
        if (!m) return null;
        return {
          ...item,
          storage_path: m.storage_path,
          mime_type: m.mime_type,
          filename: m.storage_path.split("/").pop() ?? m.storage_path,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
  }

  function webring(username: string) {
    const members = db
      .select({
        username: fourmUsers.username,
        display_name: fourmUsers.display_name,
      })
      .from(fourmUsers)
      .where(and(eq(fourmUsers.in_webring, 1), eq(fourmUsers.is_disabled, 0)))
      .orderBy(asc(fourmUsers.created_at), asc(fourmUsers.id))
      .all();
    const idx = members.findIndex((m) => m.username === username);
    return {
      members,
      previous:
        idx < 0 ? null : members[(idx - 1 + members.length) % members.length]!,
      next: idx < 0 ? null : members[(idx + 1) % members.length]!,
    };
  }

  function lineage() {
    return db
      .select({
        id: fourmUsers.id,
        username: fourmUsers.username,
        display_name: fourmUsers.display_name,
        invited_by_user_id: fourmUsers.invited_by_user_id,
        created_at: fourmUsers.created_at,
      })
      .from(fourmUsers)
      .where(eq(fourmUsers.is_disabled, 0))
      .orderBy(asc(fourmUsers.created_at), asc(fourmUsers.id))
      .all();
  }

  function feed(username: string | null) {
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
    const filterUser = username ? profileByUsername(username) : null;
    const rows = filterUser
      ? db
          .select()
          .from(fourmPages)
          .where(
            and(
              eq(fourmPages.user_id, filterUser.id),
              eq(fourmPages.is_public, 1),
            ),
          )
          .orderBy(desc(fourmPages.updated_at))
          .limit(30)
          .all()
      : db
          .select()
          .from(fourmPages)
          .where(eq(fourmPages.is_public, 1))
          .orderBy(desc(fourmPages.updated_at))
          .limit(30)
          .all();
    return rows.map((p) => ({
      ...p,
      username: usersById.get(p.user_id)?.username ?? "member",
      display_name: usersById.get(p.user_id)?.display_name ?? "Member",
    }));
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

  function members() {
    return db
      .select({
        id: fourmUsers.id,
        username: fourmUsers.username,
        display_name: fourmUsers.display_name,
        status_text: fourmUsers.status_text,
        status_emoji: fourmUsers.status_emoji,
      })
      .from(fourmUsers)
      .where(eq(fourmUsers.is_disabled, 0))
      .orderBy(asc(fourmUsers.username))
      .all();
  }

  function settingsSnapshot(actorDid: string) {
    const user = requireActor(actorDid);
    const pages = db
      .select({
        slug: fourmPages.slug,
        title: fourmPages.title,
        is_public: fourmPages.is_public,
        updated_at: fourmPages.updated_at,
      })
      .from(fourmPages)
      .where(eq(fourmPages.user_id, user.id))
      .orderBy(desc(fourmPages.updated_at))
      .all();
    const card = db
      .select()
      .from(fourmProfileCards)
      .where(eq(fourmProfileCards.user_id, user.id))
      .get() ?? {
      user_id: user.id,
      headline: user.display_name || user.username,
      content: "",
      content_format: "html",
      accent_color: "#00ffff",
      border_style: "outset",
      card_css: "",
      updated_at: user.updated_at,
    };
    const media = db
      .select()
      .from(fourmMedia)
      .where(eq(fourmMedia.user_id, user.id))
      .orderBy(desc(fourmMedia.id))
      .all();
    const invites = db
      .select()
      .from(fourmInvites)
      .where(eq(fourmInvites.created_by_user_id, user.id))
      .orderBy(desc(fourmInvites.id))
      .all()
      .map((inv) => ({ ...inv, redeemed_by: [] as Array<{ username: string; display_name: string }> }));
    return {
      profile: user,
      pages,
      card,
      media,
      tracks: playlist(user.username),
      invites,
    };
  }

  function updateProfile(
    actorDid: string,
    patch: Partial<{
      display_name: string;
      content: string;
      content_format: string;
      custom_css: string;
      custom_html: string;
      layout: string;
      guestbook_css: string;
      guestbook_html: string;
      counter_css: string;
      counter_html: string;
      status_emoji: string;
      status_text: string;
      status_css: string;
      status_html: string;
      player_css: string;
      player_html: string;
      forum_signature: string;
      in_webring: number;
    }>,
  ) {
    const actor = requireActor(actorDid);
    const now = isoNow();
    db.update(fourmUsers)
      .set({
        ...patch,
        ...(patch.status_text !== undefined || patch.status_emoji !== undefined
          ? { status_updated_at: now }
          : {}),
        updated_at: now,
      })
      .where(eq(fourmUsers.id, actor.id))
      .run();
    return ensureUserById(actor.id);
  }

  function saveCard(
    actorDid: string,
    input: {
      headline: string;
      content: string;
      content_format?: string;
      accent_color?: string;
      border_style?: string;
      card_css?: string;
    },
  ) {
    const actor = requireActor(actorDid);
    const now = isoNow();
    const row = {
      user_id: actor.id,
      headline: input.headline.trim().slice(0, 120) || actor.username,
      content: input.content,
      content_format: input.content_format || "html",
      accent_color: input.accent_color || "#00ffff",
      border_style: input.border_style || "outset",
      card_css: input.card_css ?? "",
      updated_at: now,
    };
    db.insert(fourmProfileCards)
      .values(row)
      .onConflictDoUpdate({ target: fourmProfileCards.user_id, set: row })
      .run();
    return row;
  }

  function savePage(
    actorDid: string,
    input: {
      slug: string;
      title: string;
      content: string;
      content_format?: string;
      layout?: string;
      is_public?: number;
    },
  ) {
    const actor = requireActor(actorDid);
    const slug = input.slug
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9/_-]+/g, "-")
      .replace(/^\/+|\/+$/g, "")
      .slice(0, 80);
    if (!slug) throw new FourmError(422, "Invalid slug");
    const now = isoNow();
    const existing = db
      .select()
      .from(fourmPages)
      .where(and(eq(fourmPages.user_id, actor.id), eq(fourmPages.slug, slug)))
      .get();
    if (existing) {
      db.update(fourmPages)
        .set({
          title: input.title.trim().slice(0, 140) || slug,
          content: input.content,
          content_format: input.content_format || existing.content_format,
          layout: input.layout || existing.layout,
          is_public: input.is_public ?? existing.is_public,
          updated_at: now,
        })
        .where(eq(fourmPages.id, existing.id))
        .run();
      return { id: existing.id, slug };
    }
    const id = nextIntId(db, fourmPages);
    db.insert(fourmPages)
      .values({
        id,
        user_id: actor.id,
        slug,
        title: input.title.trim().slice(0, 140) || slug,
        content: input.content,
        content_format: input.content_format || "html",
        layout: input.layout || "default",
        is_public: input.is_public ?? 1,
        created_at: now,
        updated_at: now,
      })
      .run();
    return { id, slug };
  }

  function deletePage(actorDid: string, slug: string) {
    const actor = requireActor(actorDid);
    db.delete(fourmPages)
      .where(and(eq(fourmPages.user_id, actor.id), eq(fourmPages.slug, slug)))
      .run();
    return { deleted: slug };
  }

  function registerMedia(
    actorDid: string,
    input: {
      storage_path: string;
      mime_type: string;
      size_bytes: number;
      alt_text?: string;
    },
  ) {
    const actor = requireActor(actorDid);
    const id = nextIntId(db, fourmMedia);
    db.insert(fourmMedia)
      .values({
        id,
        user_id: actor.id,
        storage_path: input.storage_path,
        mime_type: input.mime_type,
        width: null,
        height: null,
        size_bytes: input.size_bytes,
        alt_text: (input.alt_text ?? "").slice(0, 255),
        created_at: isoNow(),
      })
      .run();
    return { id, storage_path: input.storage_path };
  }

  function getMediaByPath(storagePath: string): FourmMediaRow | null {
    return (
      db
        .select()
        .from(fourmMedia)
        .where(eq(fourmMedia.storage_path, storagePath))
        .get() ?? null
    );
  }

  function adminUsers(actorDid: string) {
    requireAdmin(actorDid);
    return db.select().from(fourmUsers).orderBy(asc(fourmUsers.id)).all();
  }

  function importSnapshot(snapshot: FourmImportSnapshot, replace = false) {
    if (replace) {
      db.delete(fourmThreadWatchers).run();
      db.delete(fourmForumPosts).run();
      db.delete(fourmForumThreads).run();
      db.delete(fourmChatMessages).run();
      db.delete(fourmGuestbookEntries).run();
      db.delete(fourmPlaylistItems).run();
      db.delete(fourmVisitorCounters).run();
      db.delete(fourmProfileCards).run();
      db.delete(fourmPages).run();
      db.delete(fourmMedia).run();
      db.delete(fourmInvites).run();
      db.delete(fourmUsers).run();
      db.delete(fourmSiteSettings).run();
    }
    const counts: Record<string, number> = {};
    const upsertRows = <T extends Record<string, unknown>>(
      name: string,
      table: any,
      pkCol: any,
      rows?: T[],
    ) => {
      if (!rows?.length) return;
      for (const r of rows) {
        db.insert(table)
          .values(r)
          .onConflictDoUpdate({ target: pkCol, set: r })
          .run();
      }
      counts[name] = rows.length;
    };
    upsertRows("site_settings", fourmSiteSettings, fourmSiteSettings.id, snapshot.site_settings);
    upsertRows("users", fourmUsers, fourmUsers.id, snapshot.users);
    upsertRows("invites", fourmInvites, fourmInvites.id, snapshot.invites);
    upsertRows("media", fourmMedia, fourmMedia.id, snapshot.media);
    upsertRows("pages", fourmPages, fourmPages.id, snapshot.pages);
    upsertRows("profile_cards", fourmProfileCards, fourmProfileCards.user_id, snapshot.profile_cards);
    upsertRows("visitor_counters", fourmVisitorCounters, fourmVisitorCounters.user_id, snapshot.visitor_counters);
    upsertRows("guestbook_entries", fourmGuestbookEntries, fourmGuestbookEntries.id, snapshot.guestbook_entries);
    upsertRows("playlist_items", fourmPlaylistItems, fourmPlaylistItems.id, snapshot.playlist_items);
    upsertRows("forum_threads", fourmForumThreads, fourmForumThreads.id, snapshot.forum_threads);
    upsertRows("forum_posts", fourmForumPosts, fourmForumPosts.id, snapshot.forum_posts);
    upsertRows("thread_watchers", fourmThreadWatchers, fourmThreadWatchers.id, snapshot.thread_watchers);
    upsertRows("chat_messages", fourmChatMessages, fourmChatMessages.id, snapshot.chat_messages);
    return { ok: true, counts };
  }

  return {
    resolveMemberByDid,
    isAdminUser,
    getBanner,
    saveBanner,
    home,
    publicProfile,
    publicPage,
    forumIndex,
    thread,
    createThread,
    reply,
    editPost,
    deletePost,
    pinThread,
    lockThread,
    deleteThread,
    toggleThreadWatch,
    listChatMessages,
    postChatMessage,
    guestbook,
    signGuestbook,
    deleteGuestbook,
    counter,
    status,
    playlist,
    webring,
    lineage,
    feed,
    forumFeed,
    members,
    settingsSnapshot,
    updateProfile,
    saveCard,
    savePage,
    deletePage,
    registerMedia,
    getMediaByPath,
    adminUsers,
    importSnapshot,
  };
}

export type FourmStore = Awaited<ReturnType<typeof createFourmStore>>;
