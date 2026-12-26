import { and, asc, desc, eq, gt } from "drizzle-orm";
import {
  fourmChatMessages,
  fourmGuestbookEntries,
  fourmMedia,
  fourmPlaylistItems,
  fourmUsers,
  fourmVisitorCounters,
} from "../../fourm-schema.gen.ts";
import { isoNow, nextIntId, type FourmContext } from "./context.ts";
import { FourmError } from "./types.ts";

export function createSocialMethods(ctx: FourmContext) {
  const { db, isAdminUser, requireActor, profileByUsername } = ctx;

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
            .toReversed();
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
      .orderBy(
        desc(fourmGuestbookEntries.created_at),
        desc(fourmGuestbookEntries.id),
      )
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

  function deleteGuestbook(
    actorDid: string,
    username: string,
    entryId: number,
  ) {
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
    const ring = db
      .select({
        username: fourmUsers.username,
        display_name: fourmUsers.display_name,
      })
      .from(fourmUsers)
      .where(and(eq(fourmUsers.in_webring, 1), eq(fourmUsers.is_disabled, 0)))
      .orderBy(asc(fourmUsers.created_at), asc(fourmUsers.id))
      .all();
    const lower = username.trim().toLowerCase();
    const idx = lower
      ? ring.findIndex((m) => m.username.toLowerCase() === lower)
      : -1;
    return {
      members: ring,
      previous: idx < 0 ? null : ring[(idx - 1 + ring.length) % ring.length]!,
      next: idx < 0 ? null : ring[(idx + 1) % ring.length]!,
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

  return {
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
    members,
  };
}
