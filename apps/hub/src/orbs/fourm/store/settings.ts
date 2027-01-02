import {
  parseStorageDbValue,
  unsafeStorageDbValue,
} from "@harrhy/orbit/storage";
import { BUCKET_PREFIX_SPECS } from "@harrhy/spec/bucket-layout";
import { and, asc, desc, eq, inArray, or, sql } from "drizzle-orm";
import { toFourmSubdomain } from "../../../fourm/subdomain.ts";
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

export const MAX_USER_STORAGE_BYTES = 500 * 1024 * 1024;

const ALLOWED_CARD_BORDERS = new Set([
  "solid",
  "double",
  "dashed",
  "dotted",
  "outset",
  "inset",
  "ridge",
  "groove",
]);

function validateUsername(raw: string): string {
  const clean = raw.trim();
  if (!clean || clean.length > 40) {
    throw new FourmError(422, "Username must be 1–40 characters");
  }
  if (!/^[a-zA-Z0-9 _.-]+$/.test(clean) || clean.includes("..")) {
    throw new FourmError(422, "Username contains invalid characters");
  }
  if (!toFourmSubdomain(clean)) {
    throw new FourmError(
      422,
      "Username must include at least one letter or number",
    );
  }
  return clean;
}

export function createSettingsMethods(
  ctx: FourmContext,
  deps: { playlist: ReturnType<typeof createSocialMethods>["playlist"] },
) {
  const { db, ensureUserById, isAdminUser, requireActor, requireAdmin } = ctx;

  function userStorageStats(userId: number) {
    const rows = db
      .select({ size_bytes: fourmMedia.size_bytes })
      .from(fourmMedia)
      .where(eq(fourmMedia.user_id, userId))
      .all();
    return {
      id: userId,
      file_count: rows.length,
      total_bytes: rows.reduce((sum, r) => sum + (r.size_bytes ?? 0), 0),
    };
  }

  function findUserRowById(userId: number) {
    const user = db
      .select()
      .from(fourmUsers)
      .where(eq(fourmUsers.id, userId))
      .get();
    if (!user) throw new FourmError(404, "Member not found");
    return user;
  }

  function assertUsernameAvailable(username: string, excludeUserId: number) {
    const targetLower = username.toLowerCase();
    const targetSub = toFourmSubdomain(username);
    const others = db
      .select({ id: fourmUsers.id, username: fourmUsers.username })
      .from(fourmUsers)
      .all();
    for (const row of others) {
      if (row.id === excludeUserId) continue;
      if (
        row.username.toLowerCase() === targetLower ||
        (targetSub && toFourmSubdomain(row.username) === targetSub)
      ) {
        throw new FourmError(409, "Username already taken");
      }
    }
  }

  function settingsSnapshot(actorDid: string) {
    const user = requireActor(actorDid);
    const pages = db
      .select({
        slug: fourmPages.slug,
        title: fourmPages.title,
        layout: fourmPages.layout,
        is_public: fourmPages.is_public,
        created_at: fourmPages.created_at,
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
    const now = isoNow();
    const invitedUsers = db
      .select({
        invite_id: fourmUsers.invite_id,
        username: fourmUsers.username,
        display_name: fourmUsers.display_name,
      })
      .from(fourmUsers)
      .where(eq(fourmUsers.invited_by_user_id, user.id))
      .all();
    const invites = db
      .select()
      .from(fourmInvites)
      .where(eq(fourmInvites.created_by_user_id, user.id))
      .orderBy(desc(fourmInvites.id))
      .all()
      .map((inv) => {
        const status = inv.disabled
          ? "disabled"
          : inv.uses_count >= inv.max_uses
            ? "exhausted"
            : inv.expires_at && inv.expires_at < now
              ? "expired"
              : "active";
        return {
          ...inv,
          status,
          pending_reservations: 0,
          redeemed_by: invitedUsers
            .filter((u) => u.invite_id === inv.id)
            .map((u) => ({
              username: u.username,
              display_name: u.display_name,
            })),
        };
      });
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
      notifications_enabled: number;
      watch_all_threads: number;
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
    const rawAccent = (input.accent_color ?? "").trim();
    const accentColor = /^#[0-9a-fA-F]{3,8}$/.test(rawAccent)
      ? rawAccent
      : "#00ffff";
    const rawBorder = (input.border_style ?? "").trim().toLowerCase();
    const borderStyle = ALLOWED_CARD_BORDERS.has(rawBorder)
      ? rawBorder
      : "outset";
    const row = {
      user_id: actor.id,
      headline: input.headline.trim().slice(0, 120) || actor.username,
      content: input.content,
      content_format: input.content_format || "html",
      accent_color: accentColor,
      border_style: borderStyle,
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
    const rawSlug = input.slug.trim();
    const now = isoNow();
    const directExisting = rawSlug
      ? db
          .select()
          .from(fourmPages)
          .where(
            and(eq(fourmPages.user_id, actor.id), eq(fourmPages.slug, rawSlug)),
          )
          .get()
      : undefined;
    const normalizedSlug = rawSlug
      .toLowerCase()
      .replace(/[^a-z0-9/_-]+/g, "-")
      .replace(/\/+/g, "/")
      .replace(/-+/g, "-")
      .replace(/^[/-]+|[/-]+$/g, "")
      .slice(0, 80);
    const existing =
      directExisting ??
      (normalizedSlug
        ? db
            .select()
            .from(fourmPages)
            .where(
              and(
                eq(fourmPages.user_id, actor.id),
                eq(fourmPages.slug, normalizedSlug),
              ),
            )
            .get()
        : undefined);
    if (existing) {
      db.update(fourmPages)
        .set({
          title: input.title.trim().slice(0, 140) || existing.slug,
          content: input.content,
          content_format: input.content_format || existing.content_format,
          layout: input.layout || existing.layout,
          is_public: input.is_public ?? existing.is_public,
          updated_at: now,
        })
        .where(eq(fourmPages.id, existing.id))
        .run();
      return { id: existing.id, slug: existing.slug };
    }
    const slug = normalizedSlug;
    if (!slug) throw new FourmError(422, "Invalid slug");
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
    const page =
      db
        .select({ id: fourmPages.id, slug: fourmPages.slug })
        .from(fourmPages)
        .where(and(eq(fourmPages.user_id, actor.id), eq(fourmPages.slug, slug)))
        .get() ??
      db
        .select({ id: fourmPages.id, slug: fourmPages.slug })
        .from(fourmPages)
        .where(
          and(
            eq(fourmPages.user_id, actor.id),
            sql`lower(${fourmPages.slug}) = ${slug.toLowerCase()}`,
          ),
        )
        .get();
    if (page) {
      db.delete(fourmPages).where(eq(fourmPages.id, page.id)).run();
    }
    return { deleted: page?.slug ?? slug };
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
    if (!Number.isFinite(input.size_bytes) || input.size_bytes < 0) {
      throw new FourmError(400, "Invalid media size");
    }
    const actor = requireActor(actorDid);
    const existing = getMediaByPath(input.storage_path);
    if (existing && existing.user_id !== actor.id) {
      throw new FourmError(409, "A file with this name already exists");
    }
    const stats = userStorageStats(actor.id);
    const effectiveTotal = stats.total_bytes - (existing?.size_bytes ?? 0);
    if (effectiveTotal + input.size_bytes > MAX_USER_STORAGE_BYTES) {
      throw new FourmError(413, "Storage quota (500 MB) exceeded");
    }
    const brandedStoragePath = parseStorageDbValue(
      BUCKET_PREFIX_SPECS,
      "fourm-media",
      input.storage_path,
    );
    if (existing) {
      db.update(fourmMedia)
        .set({
          storage_path: brandedStoragePath,
          mime_type: input.mime_type,
          size_bytes: input.size_bytes,
          alt_text:
            input.alt_text !== undefined && input.alt_text !== ""
              ? input.alt_text.slice(0, 255)
              : existing.alt_text,
          created_at: isoNow(),
        })
        .where(eq(fourmMedia.id, existing.id))
        .run();
      return { id: existing.id, storage_path: brandedStoragePath };
    }
    const id = nextIntId(db, fourmMedia);
    db.insert(fourmMedia)
      .values({
        id,
        user_id: actor.id,
        storage_path: brandedStoragePath,
        mime_type: input.mime_type,
        width: null,
        height: null,
        size_bytes: input.size_bytes,
        alt_text: (input.alt_text ?? "").slice(0, 255),
        created_at: isoNow(),
      })
      .run();
    return { id, storage_path: brandedStoragePath };
  }

  function getMediaByPath(storagePath: string): FourmMediaRow | null {
    return (
      db
        .select()
        .from(fourmMedia)
        .where(
          eq(
            fourmMedia.storage_path,
            unsafeStorageDbValue<"fourm-media">(storagePath),
          ),
        )
        .get() ??
      db
        .select()
        .from(fourmMedia)
        .where(
          sql`lower(${fourmMedia.storage_path}) = ${storagePath.toLowerCase()}`,
        )
        .get() ??
      null
    );
  }

  function updateUsername(actorDid: string, rawUsername: string) {
    const actor = requireActor(actorDid);
    const username = validateUsername(rawUsername);
    assertUsernameAvailable(username, actor.id);
    db.update(fourmUsers)
      .set({ username, updated_at: isoNow() })
      .where(eq(fourmUsers.id, actor.id))
      .run();
    return ensureUserById(actor.id);
  }

  function getOwnPage(actorDid: string, slug: string) {
    const actor = requireActor(actorDid);
    const page =
      db
        .select()
        .from(fourmPages)
        .where(and(eq(fourmPages.user_id, actor.id), eq(fourmPages.slug, slug)))
        .get() ??
      db
        .select()
        .from(fourmPages)
        .where(
          and(
            eq(fourmPages.user_id, actor.id),
            sql`lower(${fourmPages.slug}) = ${slug.toLowerCase()}`,
          ),
        )
        .get();
    if (!page) throw new FourmError(404, "Page not found");
    return page;
  }

  function addPlaylistTrack(actorDid: string, mediaId: number) {
    const actor = requireActor(actorDid);
    const media = db
      .select()
      .from(fourmMedia)
      .where(and(eq(fourmMedia.id, mediaId), eq(fourmMedia.user_id, actor.id)))
      .get();
    if (!media) throw new FourmError(404, "Media item not found");
    const existing = db
      .select({ position: fourmPlaylistItems.position })
      .from(fourmPlaylistItems)
      .where(eq(fourmPlaylistItems.user_id, actor.id))
      .all();
    const maxPos = existing.reduce((m, r) => Math.max(m, r.position), -1);
    const id = nextIntId(db, fourmPlaylistItems);
    const filename = media.storage_path.split("/").pop() ?? media.storage_path;
    db.insert(fourmPlaylistItems)
      .values({
        id,
        user_id: actor.id,
        media_id: media.id,
        position: maxPos + 1,
        title: filename,
      })
      .run();
    return { id };
  }

  function movePlaylistTrack(
    actorDid: string,
    trackId: number,
    direction: "up" | "down",
  ) {
    const actor = requireActor(actorDid);
    const items = db
      .select()
      .from(fourmPlaylistItems)
      .where(eq(fourmPlaylistItems.user_id, actor.id))
      .orderBy(asc(fourmPlaylistItems.position), asc(fourmPlaylistItems.id))
      .all();
    const idx = items.findIndex((item) => item.id === trackId);
    if (idx < 0) throw new FourmError(404, "Track not found");
    const swapIdx = direction === "up" ? idx - 1 : idx + 1;
    if (swapIdx >= 0 && swapIdx < items.length) {
      const tmp = items[idx]!;
      items[idx] = items[swapIdx]!;
      items[swapIdx] = tmp;
      items.forEach((item, pos) => {
        db.update(fourmPlaylistItems)
          .set({ position: pos })
          .where(eq(fourmPlaylistItems.id, item.id))
          .run();
      });
    }
    return { ok: true };
  }

  function removePlaylistTrack(actorDid: string, trackId: number) {
    const actor = requireActor(actorDid);
    db.delete(fourmPlaylistItems)
      .where(
        and(
          eq(fourmPlaylistItems.id, trackId),
          eq(fourmPlaylistItems.user_id, actor.id),
        ),
      )
      .run();
    return { deleted: trackId };
  }

  function createInvite(actorDid: string, maxUses = 1) {
    const actor = requireActor(actorDid);
    const clamped = Math.min(50, Math.max(1, Math.trunc(maxUses) || 1));
    const code = crypto.randomUUID().replace(/-/g, "").slice(0, 12);
    const id = nextIntId(db, fourmInvites);
    const now = isoNow();
    db.insert(fourmInvites)
      .values({
        id,
        code,
        created_by_user_id: actor.id,
        used_by_user_id: null,
        max_uses: clamped,
        uses_count: 0,
        expires_at: null,
        disabled: 0,
        created_at: now,
        used_at: null,
      })
      .run();
    return { id, code };
  }

  function updateInvite(
    actorDid: string,
    inviteId: number,
    action: "delete" | "disable",
  ) {
    const actor = requireActor(actorDid);
    const invite = db
      .select()
      .from(fourmInvites)
      .where(eq(fourmInvites.id, inviteId))
      .get();
    if (!invite) throw new FourmError(404, "Invite not found");
    if (invite.created_by_user_id !== actor.id && !isAdminUser(actor)) {
      throw new FourmError(403, "Forbidden");
    }
    if (action === "delete") {
      if (invite.uses_count > 0) {
        throw new FourmError(400, "Cannot delete a used invite");
      }
      db.delete(fourmInvites).where(eq(fourmInvites.id, inviteId)).run();
      return { id: inviteId, action: "deleted" as const };
    }
    db.update(fourmInvites)
      .set({ disabled: 1 })
      .where(eq(fourmInvites.id, inviteId))
      .run();
    return { id: inviteId, action: "disabled" as const };
  }

  function previewInvite(rawCode: string) {
    const code = rawCode.trim().toLowerCase();
    if (!code || code.length > 64) {
      return { valid: false as const, reason: "Invalid invite code." };
    }
    const invite = db
      .select()
      .from(fourmInvites)
      .where(eq(fourmInvites.code, code))
      .get();
    if (!invite) {
      return { valid: false as const, reason: "Invite code not found." };
    }
    if (invite.disabled) {
      return {
        valid: false as const,
        reason: "This invite has been disabled.",
      };
    }
    if (invite.expires_at && Date.parse(invite.expires_at) <= Date.now()) {
      return { valid: false as const, reason: "This invite has expired." };
    }
    if (invite.uses_count >= invite.max_uses) {
      return {
        valid: false as const,
        reason: "This invite has already been used.",
      };
    }
    const inviter = db
      .select({
        username: fourmUsers.username,
        display_name: fourmUsers.display_name,
      })
      .from(fourmUsers)
      .where(eq(fourmUsers.id, invite.created_by_user_id))
      .get();
    return {
      valid: true as const,
      code: invite.code,
      inviter_username: inviter?.username ?? "member",
      inviter_display_name:
        inviter?.display_name || inviter?.username || "a 4orm member",
      remaining_uses: invite.max_uses - invite.uses_count,
    };
  }

  function checkInviteForRedemption(rawCode: string, rawUsername: string) {
    const code = (rawCode ?? "").trim().toLowerCase();
    if (!code || code.length > 64) {
      throw new FourmError(400, "Enter a valid invite code.");
    }
    const invite = db
      .select()
      .from(fourmInvites)
      .where(eq(fourmInvites.code, code))
      .get();
    if (!invite) {
      throw new FourmError(404, "Invite code not found.");
    }
    if (invite.disabled) {
      throw new FourmError(400, "This invite has been disabled.");
    }
    if (invite.expires_at && Date.parse(invite.expires_at) <= Date.now()) {
      throw new FourmError(400, "This invite has expired.");
    }
    if (invite.uses_count >= invite.max_uses) {
      throw new FourmError(400, "This invite has already been used.");
    }
    const username = validateUsername(rawUsername ?? "");
    assertUsernameAvailable(username, -1);
    return { code: invite.code, username };
  }

  function redeemInvite(
    actorDid: string,
    actorHandle: string,
    input: { code: string; username: string; displayName?: string },
  ) {
    const did = actorDid.trim();
    if (!did) {
      throw new FourmError(401, "Sign in to redeem an invite.");
    }
    const existingMember = db
      .select({ id: fourmUsers.id, username: fourmUsers.username })
      .from(fourmUsers)
      .where(eq(fourmUsers.did, did))
      .get();
    if (existingMember) {
      throw new FourmError(
        409,
        `Your account is already a 4orm member (@${existingMember.username}).`,
      );
    }

    const code = (input.code ?? "").trim().toLowerCase();
    if (!code || code.length > 64) {
      throw new FourmError(400, "Enter a valid invite code.");
    }
    const invite = db
      .select()
      .from(fourmInvites)
      .where(eq(fourmInvites.code, code))
      .get();
    if (!invite) {
      throw new FourmError(404, "Invite code not found.");
    }
    if (invite.disabled) {
      throw new FourmError(400, "This invite has been disabled.");
    }
    if (invite.expires_at && Date.parse(invite.expires_at) <= Date.now()) {
      throw new FourmError(400, "This invite has expired.");
    }
    if (invite.uses_count >= invite.max_uses) {
      throw new FourmError(400, "This invite has already been used.");
    }

    const username = validateUsername(input.username ?? "");
    assertUsernameAvailable(username, -1);
    const displayName =
      (input.displayName ?? "").trim().slice(0, 60) ||
      actorHandle.split(".")[0]?.trim().slice(0, 60) ||
      username;

    const newUserId = nextIntId(db, fourmUsers);
    const now = isoNow();
    db.insert(fourmUsers)
      .values({
        id: newUserId,
        did,
        username,
        display_name: displayName,
        content: "",
        content_format: "markdown",
        avatar_media_id: null,
        custom_css: "",
        custom_html: "",
        layout: "classic",
        guestbook_css: "",
        guestbook_html: "",
        counter_css: "",
        counter_html: "",
        in_webring: 1,
        status_emoji: "",
        status_text: "",
        status_updated_at: null,
        status_css: "",
        status_html: "",
        player_css: "",
        player_html: "",
        forum_signature: "",
        is_admin: 0,
        has_accepted_trust: 1,
        notifications_enabled: 1,
        watch_all_threads: 0,
        is_disabled: 0,
        invited_by_user_id: invite.created_by_user_id,
        invite_id: invite.id,
        created_at: now,
        updated_at: now,
      })
      .run();

    db.update(fourmInvites)
      .set({
        uses_count: invite.uses_count + 1,
        used_by_user_id: newUserId,
        used_at: now,
      })
      .where(eq(fourmInvites.id, invite.id))
      .run();

    return {
      id: newUserId,
      username,
      display_name: displayName,
      invited_by_user_id: invite.created_by_user_id,
      invite_id: invite.id,
    };
  }

  function deleteMedia(actorDid: string, mediaId: number) {
    const actor = requireActor(actorDid);
    const media = db
      .select()
      .from(fourmMedia)
      .where(eq(fourmMedia.id, mediaId))
      .get();
    if (!media) throw new FourmError(404, "Media not found");
    if (media.user_id !== actor.id && !isAdminUser(actor)) {
      throw new FourmError(403, "Forbidden");
    }
    db.delete(fourmPlaylistItems)
      .where(eq(fourmPlaylistItems.media_id, mediaId))
      .run();
    db.delete(fourmMedia).where(eq(fourmMedia.id, mediaId)).run();
    return { id: mediaId, storage_path: media.storage_path };
  }

  function exportUserBundle(actorDid: string, username: string) {
    const actor = requireActor(actorDid);
    const clean = username.trim();
    const target =
      db
        .select()
        .from(fourmUsers)
        .where(eq(fourmUsers.username, clean))
        .get() ??
      db
        .select()
        .from(fourmUsers)
        .where(sql`lower(${fourmUsers.username}) = ${clean.toLowerCase()}`)
        .get();
    if (!target) throw new FourmError(404, "Member not found");
    if (actor.id !== target.id && !isAdminUser(actor)) {
      throw new FourmError(403, "Forbidden");
    }
    const card =
      db
        .select()
        .from(fourmProfileCards)
        .where(eq(fourmProfileCards.user_id, target.id))
        .get() ?? null;
    const pages = db
      .select()
      .from(fourmPages)
      .where(eq(fourmPages.user_id, target.id))
      .orderBy(desc(fourmPages.updated_at))
      .all();
    const media = db
      .select()
      .from(fourmMedia)
      .where(eq(fourmMedia.user_id, target.id))
      .orderBy(desc(fourmMedia.id))
      .all();
    const guestbook = db
      .select()
      .from(fourmGuestbookEntries)
      .where(eq(fourmGuestbookEntries.user_id, target.id))
      .orderBy(desc(fourmGuestbookEntries.id))
      .all();
    const playlistItems = db
      .select()
      .from(fourmPlaylistItems)
      .where(eq(fourmPlaylistItems.user_id, target.id))
      .orderBy(asc(fourmPlaylistItems.position), asc(fourmPlaylistItems.id))
      .all();
    return {
      exported_at: isoNow(),
      profile: target,
      card,
      pages,
      playlist: playlistItems,
      guestbook,
      media,
    };
  }

  function adminUsers(actorDid: string) {
    requireAdmin(actorDid);
    return db.select().from(fourmUsers).orderBy(asc(fourmUsers.id)).all();
  }

  function adminStorageStats(actorDid: string) {
    requireAdmin(actorDid);
    const rows = db
      .select({
        user_id: fourmMedia.user_id,
        size_bytes: fourmMedia.size_bytes,
      })
      .from(fourmMedia)
      .all();
    const byUser = new Map<
      number,
      { id: number; file_count: number; total_bytes: number }
    >();
    for (const r of rows) {
      const entry = byUser.get(r.user_id) ?? {
        id: r.user_id,
        file_count: 0,
        total_bytes: 0,
      };
      entry.file_count += 1;
      entry.total_bytes += r.size_bytes ?? 0;
      byUser.set(r.user_id, entry);
    }
    return Array.from(byUser.values());
  }

  function adminRandomizeDefaultCardColors(actorDid: string) {
    requireAdmin(actorDid);
    const palette = [
      "#ff6b6b",
      "#feca57",
      "#48dbfb",
      "#ff9ff3",
      "#54a0ff",
      "#5f27cd",
      "#1dd1a1",
      "#ff9f43",
      "#ee5253",
      "#00d2d3",
      "#c8d6e5",
      "#a29bfe",
      "#fd79a8",
      "#55efc4",
      "#ffeaa7",
    ];
    const cards = db.select().from(fourmProfileCards).all();
    const now = isoNow();
    let updated = 0;
    for (const card of cards) {
      if (card.accent_color.trim().toLowerCase() === "#00ffff") {
        const nextColor =
          palette[Math.floor(Math.random() * palette.length)] ?? "#ff6b6b";
        db.update(fourmProfileCards)
          .set({ accent_color: nextColor, updated_at: now })
          .where(eq(fourmProfileCards.user_id, card.user_id))
          .run();
        updated += 1;
      }
    }
    return { updated };
  }

  function adminToggleWebring(
    actorDid: string,
    userId: number,
    inWebring?: boolean,
  ) {
    requireAdmin(actorDid);
    const user = findUserRowById(userId);
    const next =
      inWebring !== undefined ? (inWebring ? 1 : 0) : user.in_webring ? 0 : 1;
    db.update(fourmUsers)
      .set({ in_webring: next, updated_at: isoNow() })
      .where(eq(fourmUsers.id, userId))
      .run();
    return { user: findUserRowById(userId), stats: userStorageStats(userId) };
  }

  function adminRenameUser(
    actorDid: string,
    userId: number,
    input: { username: string; display_name?: string },
  ) {
    requireAdmin(actorDid);
    const user = findUserRowById(userId);
    const username = validateUsername(input.username);
    assertUsernameAvailable(username, userId);
    const displayName =
      input.display_name !== undefined
        ? input.display_name.trim().slice(0, 80) || username
        : user.display_name;
    db.update(fourmUsers)
      .set({ username, display_name: displayName, updated_at: isoNow() })
      .where(eq(fourmUsers.id, userId))
      .run();
    return { user: findUserRowById(userId), stats: userStorageStats(userId) };
  }

  function adminUserIdentity(actorDid: string, userId: number) {
    requireAdmin(actorDid);
    const user = findUserRowById(userId);
    return { user, stats: userStorageStats(userId) };
  }

  function adminToggleDisabled(actorDid: string, userId: number) {
    const actor = requireAdmin(actorDid);
    const user = findUserRowById(userId);
    if (actor.id === user.id) {
      throw new FourmError(400, "Cannot disable your own account");
    }
    db.update(fourmUsers)
      .set({ is_disabled: user.is_disabled ? 0 : 1, updated_at: isoNow() })
      .where(eq(fourmUsers.id, userId))
      .run();
    return { user: findUserRowById(userId), stats: userStorageStats(userId) };
  }

  function adminToggleAdmin(actorDid: string, userId: number) {
    const actor = requireAdmin(actorDid);
    const user = findUserRowById(userId);
    if (actor.id === user.id) {
      throw new FourmError(400, "Cannot change your own admin status");
    }
    db.update(fourmUsers)
      .set({ is_admin: user.is_admin ? 0 : 1, updated_at: isoNow() })
      .where(eq(fourmUsers.id, userId))
      .run();
    return { user: findUserRowById(userId), stats: userStorageStats(userId) };
  }

  function adminDeleteUser(
    actorDid: string,
    userId: number,
    mode: "reparent" | "prune" = "reparent",
  ) {
    const actor = requireAdmin(actorDid);
    const target = findUserRowById(userId);
    if (actor.id === target.id || target.is_admin) {
      throw new FourmError(403, "Cannot delete an admin account");
    }

    const toDelete = new Set<number>([target.id]);
    if (mode === "prune") {
      const allUsers = db
        .select({
          id: fourmUsers.id,
          invited_by_user_id: fourmUsers.invited_by_user_id,
          is_admin: fourmUsers.is_admin,
        })
        .from(fourmUsers)
        .all();
      const queue = [target.id];
      while (queue.length) {
        const parentId = queue.shift()!;
        for (const u of allUsers) {
          if (
            u.invited_by_user_id === parentId &&
            !u.is_admin &&
            !toDelete.has(u.id)
          ) {
            toDelete.add(u.id);
            queue.push(u.id);
          }
        }
      }
    } else {
      db.update(fourmUsers)
        .set({ invited_by_user_id: target.invited_by_user_id ?? null })
        .where(eq(fourmUsers.invited_by_user_id, target.id))
        .run();
    }

    const ids = Array.from(toDelete);
    const deletedMediaPaths = db
      .select({ storage_path: fourmMedia.storage_path })
      .from(fourmMedia)
      .where(inArray(fourmMedia.user_id, ids))
      .all()
      .map((m) => m.storage_path);
    db.delete(fourmThreadWatchers)
      .where(inArray(fourmThreadWatchers.user_id, ids))
      .run();
    db.delete(fourmPlaylistItems)
      .where(inArray(fourmPlaylistItems.user_id, ids))
      .run();
    db.delete(fourmGuestbookEntries)
      .where(
        or(
          inArray(fourmGuestbookEntries.user_id, ids),
          inArray(fourmGuestbookEntries.author_id, ids),
        ),
      )
      .run();
    db.delete(fourmVisitorCounters)
      .where(inArray(fourmVisitorCounters.user_id, ids))
      .run();
    db.delete(fourmProfileCards)
      .where(inArray(fourmProfileCards.user_id, ids))
      .run();
    db.delete(fourmPages).where(inArray(fourmPages.user_id, ids)).run();
    db.delete(fourmMedia).where(inArray(fourmMedia.user_id, ids)).run();
    db.delete(fourmInvites)
      .where(inArray(fourmInvites.created_by_user_id, ids))
      .run();
    db.delete(fourmChatMessages)
      .where(inArray(fourmChatMessages.author_id, ids))
      .run();
    db.delete(fourmForumPosts)
      .where(inArray(fourmForumPosts.author_id, ids))
      .run();
    const userThreads = db
      .select({ id: fourmForumThreads.id })
      .from(fourmForumThreads)
      .where(inArray(fourmForumThreads.author_id, ids))
      .all()
      .map((t) => t.id);
    if (userThreads.length) {
      db.delete(fourmThreadWatchers)
        .where(inArray(fourmThreadWatchers.thread_id, userThreads))
        .run();
      db.delete(fourmForumPosts)
        .where(inArray(fourmForumPosts.thread_id, userThreads))
        .run();
      db.delete(fourmForumThreads)
        .where(inArray(fourmForumThreads.id, userThreads))
        .run();
    }
    db.delete(fourmUsers).where(inArray(fourmUsers.id, ids)).run();
    return { deletedIds: ids, deletedMediaPaths };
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
    userStorageStats,
    updateProfile,
    updateUsername,
    saveCard,
    savePage,
    getOwnPage,
    deletePage,
    addPlaylistTrack,
    movePlaylistTrack,
    removePlaylistTrack,
    createInvite,
    updateInvite,
    previewInvite,
    checkInviteForRedemption,
    redeemInvite,
    registerMedia,
    deleteMedia,
    getMediaByPath,
    exportUserBundle,
    adminUsers,
    adminStorageStats,
    adminRandomizeDefaultCardColors,
    adminToggleWebring,
    adminRenameUser,
    adminUserIdentity,
    adminToggleDisabled,
    adminToggleAdmin,
    adminDeleteUser,
    importSnapshot,
  };
}
