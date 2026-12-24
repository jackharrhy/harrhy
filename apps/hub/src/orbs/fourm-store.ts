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

export interface FourmHomeSnapshot {
  banner: FourmSiteBannerRow | null;
  members: Array<{
    id: number;
    username: string;
    display_name: string;
    status_emoji: string;
    status_text: string;
    in_webring: number;
    is_admin: number;
    avatar_path: string | null;
    card: FourmProfileCardRow | null;
    total_views: number;
  }>;
  recentThreads: Array<FourmThreadRow & { author_username: string; author_display_name: string }>;
  counts: {
    members: number;
    threads: number;
    posts: number;
    pages: number;
    media: number;
  };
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
    if (!u) throw new FourmError(404, "Member not found");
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

  function getBanner(): FourmSiteBannerRow | null {
    return db
      .select()
      .from(fourmSiteSettings)
      .where(eq(fourmSiteSettings.id, 1))
      .get() ?? null;
  }

  function saveBanner(
    actorDid: string,
    input: { banner_enabled: number; banner_html: string; banner_css: string },
  ) {
    const actor = resolveMemberByDid(actorDid);
    if (!actor || !isAdminUser(actor)) throw new FourmError(403, "Admin required");
    const row = { id: 1, ...input };
    db.insert(fourmSiteSettings)
      .values(row)
      .onConflictDoUpdate({ target: fourmSiteSettings.id, set: input })
      .run();
    return row;
  }

  function getHomeSnapshot(): FourmHomeSnapshot {
    const users = db
      .select()
      .from(fourmUsers)
      .where(eq(fourmUsers.is_disabled, 0))
      .orderBy(asc(fourmUsers.id))
      .all();
    const mediaRows = db.select().from(fourmMedia).all();
    const mediaById = new Map(mediaRows.map((m) => [m.id, m.storage_path]));
    const cards = new Map(
      db.select().from(fourmProfileCards).all().map((c) => [c.user_id, c]),
    );
    const counters = new Map(
      db
        .select()
        .from(fourmVisitorCounters)
        .all()
        .map((c) => [c.user_id, c.total_views]),
    );
    const usersById = new Map(users.map((u) => [u.id, u]));
    const threads = db
      .select()
      .from(fourmForumThreads)
      .orderBy(desc(fourmForumThreads.is_pinned), desc(fourmForumThreads.last_reply_at), desc(fourmForumThreads.id))
      .limit(12)
      .all();

    const threadCount = db
      .select({ c: sql<number>`count(*)` })
      .from(fourmForumThreads)
      .get()?.c ?? 0;
    const postCount = db
      .select({ c: sql<number>`count(*)` })
      .from(fourmForumPosts)
      .get()?.c ?? 0;
    const pageCount = db
      .select({ c: sql<number>`count(*)` })
      .from(fourmPages)
      .get()?.c ?? 0;

    return {
      banner: getBanner(),
      members: users.map((u) => ({
        id: u.id,
        username: u.username,
        display_name: u.display_name,
        status_emoji: u.status_emoji,
        status_text: u.status_text,
        in_webring: u.in_webring,
        is_admin: u.is_admin,
        avatar_path: u.avatar_media_id ? (mediaById.get(u.avatar_media_id) ?? null) : null,
        card: cards.get(u.id) ?? null,
        total_views: counters.get(u.id) ?? 0,
      })),
      recentThreads: threads.map((t) => {
        const author = usersById.get(t.author_id);
        return {
          ...t,
          author_username: author?.username ?? "member",
          author_display_name: author?.display_name ?? "Member",
        };
      }),
      counts: {
        members: users.length,
        threads: threadCount,
        posts: postCount,
        pages: pageCount,
        media: mediaRows.length,
      },
    };
  }

  function getPublicProfile(username: string, incrementView = false) {
    const profile = db
      .select()
      .from(fourmUsers)
      .where(eq(fourmUsers.username, username))
      .get();
    if (!profile || profile.is_disabled) {
      throw new FourmError(404, "Member not found");
    }
    const pages = db
      .select()
      .from(fourmPages)
      .where(and(eq(fourmPages.user_id, profile.id), eq(fourmPages.is_public, 1)))
      .orderBy(asc(fourmPages.slug))
      .all();
    const avatar = profile.avatar_media_id
      ? db.select().from(fourmMedia).where(eq(fourmMedia.id, profile.avatar_media_id)).get() ?? null
      : null;
    const card = db
      .select()
      .from(fourmProfileCards)
      .where(eq(fourmProfileCards.user_id, profile.id))
      .get() ?? null;
    let counter = db
      .select()
      .from(fourmVisitorCounters)
      .where(eq(fourmVisitorCounters.user_id, profile.id))
      .get();
    if (incrementView) {
      const nextViews = (counter?.total_views ?? 0) + 1;
      const now = isoNow();
      db.insert(fourmVisitorCounters)
        .values({ user_id: profile.id, total_views: nextViews, updated_at: now })
        .onConflictDoUpdate({
          target: fourmVisitorCounters.user_id,
          set: { total_views: nextViews, updated_at: now },
        })
        .run();
      counter = { user_id: profile.id, total_views: nextViews, updated_at: now };
    }
    const gbRows = db
      .select()
      .from(fourmGuestbookEntries)
      .where(eq(fourmGuestbookEntries.user_id, profile.id))
      .orderBy(desc(fourmGuestbookEntries.id))
      .limit(50)
      .all();
    const allUsers = new Map(
      db.select({ id: fourmUsers.id, username: fourmUsers.username, display_name: fourmUsers.display_name })
        .from(fourmUsers)
        .all()
        .map((u) => [u.id, u]),
    );
    const playlist = db
      .select()
      .from(fourmPlaylistItems)
      .where(eq(fourmPlaylistItems.user_id, profile.id))
      .orderBy(asc(fourmPlaylistItems.position), asc(fourmPlaylistItems.id))
      .all();
    const userMedia = new Map(
      db.select().from(fourmMedia).where(eq(fourmMedia.user_id, profile.id)).all().map((m) => [m.id, m]),
    );
    return {
      profile,
      avatar,
      card,
      totalViews: counter?.total_views ?? 0,
      pages,
      guestbook: gbRows.map((g) => ({
        ...g,
        author_username: allUsers.get(g.author_id)?.username ?? "member",
        author_display_name: allUsers.get(g.author_id)?.display_name ?? "Member",
      })),
      playlist: playlist
        .map((item) => {
          const media = userMedia.get(item.media_id);
          return media ? { ...item, storage_path: media.storage_path, mime_type: media.mime_type } : null;
        })
        .filter((x): x is NonNullable<typeof x> => x !== null),
    };
  }

  function getPublicPage(username: string, slug: string, viewerDid: string | null) {
    const profile = db
      .select()
      .from(fourmUsers)
      .where(eq(fourmUsers.username, username))
      .get();
    if (!profile || profile.is_disabled) throw new FourmError(404, "Member not found");
    const page = db
      .select()
      .from(fourmPages)
      .where(and(eq(fourmPages.user_id, profile.id), eq(fourmPages.slug, slug)))
      .get();
    if (!page) throw new FourmError(404, "Page not found");
    const viewer = viewerDid ? resolveMemberByDid(viewerDid) : null;
    if (!page.is_public && (!viewer || (viewer.id !== profile.id && !isAdminUser(viewer)))) {
      throw new FourmError(404, "Page not found");
    }
    const pages = db
      .select()
      .from(fourmPages)
      .where(and(eq(fourmPages.user_id, profile.id), eq(fourmPages.is_public, 1)))
      .orderBy(asc(fourmPages.slug))
      .all();
    return { profile, page, pages };
  }

  function listForumThreads() {
    const threads = db
      .select()
      .from(fourmForumThreads)
      .orderBy(desc(fourmForumThreads.is_pinned), desc(fourmForumThreads.last_reply_at), desc(fourmForumThreads.id))
      .all();
    const users = new Map(
      db.select({ id: fourmUsers.id, username: fourmUsers.username, display_name: fourmUsers.display_name })
        .from(fourmUsers)
        .all()
        .map((u) => [u.id, u]),
    );
    return threads.map((t) => ({
      ...t,
      author_username: users.get(t.author_id)?.username ?? "member",
      author_display_name: users.get(t.author_id)?.display_name ?? "Member",
      last_reply_username: t.last_reply_by_id ? (users.get(t.last_reply_by_id)?.username ?? null) : null,
    }));
  }

  function getForumThread(threadId: number) {
    const thread = db
      .select()
      .from(fourmForumThreads)
      .where(eq(fourmForumThreads.id, threadId))
      .get();
    if (!thread) throw new FourmError(404, "Thread not found");
    const posts = db
      .select()
      .from(fourmForumPosts)
      .where(eq(fourmForumPosts.thread_id, threadId))
      .orderBy(asc(fourmForumPosts.id))
      .all();
    const allUsers = new Map(db.select().from(fourmUsers).all().map((u) => [u.id, u]));
    const allMedia = new Map(db.select().from(fourmMedia).all().map((m) => [m.id, m.storage_path]));
    return {
      thread: {
        ...thread,
        author_username: allUsers.get(thread.author_id)?.username ?? "member",
        author_display_name: allUsers.get(thread.author_id)?.display_name ?? "Member",
      },
      posts: posts.map((p) => {
        const author = allUsers.get(p.author_id);
        return {
          ...p,
          author_username: author?.username ?? "member",
          author_display_name: author?.display_name ?? "Member",
          author_signature: author?.forum_signature ?? "",
          author_avatar: author?.avatar_media_id ? (allMedia.get(author.avatar_media_id) ?? null) : null,
        };
      }),
    };
  }

  function createForumThread(
    actorDid: string,
    input: { title: string; content: string; content_format?: string },
  ) {
    const actor = resolveMemberByDid(actorDid);
    if (!actor) throw new FourmError(401, "Sign in required");
    const title = input.title.trim().slice(0, 200);
    const content = input.content.trim();
    if (!title || !content) throw new FourmError(422, "Title and content are required");
    const now = isoNow();
    const threadId = nextIntId(db, fourmForumThreads);
    db.insert(fourmForumThreads)
      .values({
        id: threadId,
        author_id: actor.id,
        title,
        custom_css: "",
        custom_html: "",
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

  function replyForumThread(
    actorDid: string,
    threadId: number,
    input: { content: string; content_format?: string; quoted_post_id?: number | null },
  ) {
    const actor = resolveMemberByDid(actorDid);
    if (!actor) throw new FourmError(401, "Sign in required");
    const thread = db
      .select()
      .from(fourmForumThreads)
      .where(eq(fourmForumThreads.id, threadId))
      .get();
    if (!thread) throw new FourmError(404, "Thread not found");
    if (thread.is_locked && !isAdminUser(actor)) {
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
        reply_count: thread.reply_count + 1,
        last_reply_at: now,
        last_reply_by_id: actor.id,
      })
      .where(eq(fourmForumThreads.id, threadId))
      .run();
    return { postId };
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
      db.select({ id: fourmUsers.id, username: fourmUsers.username, display_name: fourmUsers.display_name })
        .from(fourmUsers)
        .all()
        .map((u) => [u.id, u]),
    );
    return rows.map((m) => ({
      ...m,
      author_username: users.get(m.author_id)?.username ?? "member",
      author_display_name: users.get(m.author_id)?.display_name ?? "Member",
    }));
  }

  function postChatMessage(actorDid: string, message: string) {
    const actor = resolveMemberByDid(actorDid);
    if (!actor) throw new FourmError(401, "Sign in required");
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
      author_username: actor.username,
      author_display_name: actor.display_name,
      message: clean,
      created_at: now,
    };
  }

  function postGuestbook(actorDid: string, targetUsername: string, message: string) {
    const actor = resolveMemberByDid(actorDid);
    if (!actor) throw new FourmError(401, "Sign in required");
    const target = db
      .select()
      .from(fourmUsers)
      .where(eq(fourmUsers.username, targetUsername))
      .get();
    if (!target || target.is_disabled) throw new FourmError(404, "Member not found");
    const clean = message.trim().slice(0, 1000);
    if (!clean) throw new FourmError(422, "Message cannot be empty");
    const id = nextIntId(db, fourmGuestbookEntries);
    db.insert(fourmGuestbookEntries)
      .values({
        id,
        user_id: target.id,
        author_id: actor.id,
        message: clean,
        created_at: isoNow(),
      })
      .run();
    return { id };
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
      status_emoji: string;
      status_text: string;
      forum_signature: string;
      in_webring: number;
    }>,
  ) {
    const actor = resolveMemberByDid(actorDid);
    if (!actor) throw new FourmError(401, "Sign in required");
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
    const actor = resolveMemberByDid(actorDid);
    if (!actor) throw new FourmError(401, "Sign in required");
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

  function listUserPages(actorDid: string) {
    const actor = resolveMemberByDid(actorDid);
    if (!actor) throw new FourmError(401, "Sign in required");
    return db
      .select()
      .from(fourmPages)
      .where(eq(fourmPages.user_id, actor.id))
      .orderBy(asc(fourmPages.slug))
      .all();
  }

  function listUserMedia(actorDid: string) {
    const actor = resolveMemberByDid(actorDid);
    if (!actor) throw new FourmError(401, "Sign in required");
    return db
      .select()
      .from(fourmMedia)
      .where(eq(fourmMedia.user_id, actor.id))
      .orderBy(desc(fourmMedia.id))
      .all();
  }

  function registerMedia(
    actorDid: string,
    input: { storage_path: string; mime_type: string; size_bytes: number; alt_text?: string },
  ) {
    const actor = resolveMemberByDid(actorDid);
    if (!actor) throw new FourmError(401, "Sign in required");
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
        db.insert(table).values(r).onConflictDoUpdate({ target: pkCol, set: r }).run();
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
    getHomeSnapshot,
    getPublicProfile,
    getPublicPage,
    listForumThreads,
    getForumThread,
    createForumThread,
    replyForumThread,
    listChatMessages,
    postChatMessage,
    postGuestbook,
    updateProfile,
    savePage,
    listUserPages,
    listUserMedia,
    registerMedia,
    getMediaByPath,
    importSnapshot,
  };
}

export type FourmStore = Awaited<ReturnType<typeof createFourmStore>>;
