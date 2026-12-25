import { and, asc, desc, eq } from "drizzle-orm";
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
  fourmSiteSettings,
  fourmThreadWatchers,
  fourmUsers,
  fourmVisitorCounters,
} from "../../fourm-schema.gen.ts";
import { isoNow, nextIntId, type FourmContext } from "./context.ts";
import type { createSocialMethods } from "./social.ts";
import {
  FourmError,
  type FourmImportSnapshot,
  type FourmMediaRow,
} from "./types.ts";

export function createSettingsMethods(
  ctx: FourmContext,
  deps: { playlist: ReturnType<typeof createSocialMethods>["playlist"] },
) {
  const { db, ensureUserById, requireActor, requireAdmin } = ctx;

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
      .map((inv) => ({
        ...inv,
        redeemed_by: [] as Array<{ username: string; display_name: string }>,
      }));
    return {
      profile: user,
      pages,
      card,
      media,
      tracks: deps.playlist(user.username),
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
    upsertRows(
      "site_settings",
      fourmSiteSettings,
      fourmSiteSettings.id,
      snapshot.site_settings,
    );
    upsertRows("users", fourmUsers, fourmUsers.id, snapshot.users);
    upsertRows("invites", fourmInvites, fourmInvites.id, snapshot.invites);
    upsertRows("media", fourmMedia, fourmMedia.id, snapshot.media);
    upsertRows("pages", fourmPages, fourmPages.id, snapshot.pages);
    upsertRows(
      "profile_cards",
      fourmProfileCards,
      fourmProfileCards.user_id,
      snapshot.profile_cards,
    );
    upsertRows(
      "visitor_counters",
      fourmVisitorCounters,
      fourmVisitorCounters.user_id,
      snapshot.visitor_counters,
    );
    upsertRows(
      "guestbook_entries",
      fourmGuestbookEntries,
      fourmGuestbookEntries.id,
      snapshot.guestbook_entries,
    );
    upsertRows(
      "playlist_items",
      fourmPlaylistItems,
      fourmPlaylistItems.id,
      snapshot.playlist_items,
    );
    upsertRows(
      "forum_threads",
      fourmForumThreads,
      fourmForumThreads.id,
      snapshot.forum_threads,
    );
    upsertRows(
      "forum_posts",
      fourmForumPosts,
      fourmForumPosts.id,
      snapshot.forum_posts,
    );
    upsertRows(
      "thread_watchers",
      fourmThreadWatchers,
      fourmThreadWatchers.id,
      snapshot.thread_watchers,
    );
    upsertRows(
      "chat_messages",
      fourmChatMessages,
      fourmChatMessages.id,
      snapshot.chat_messages,
    );
    return { ok: true, counts };
  }

  return {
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
