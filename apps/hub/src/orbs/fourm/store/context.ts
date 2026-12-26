import { and, eq, sql } from "drizzle-orm";
import type { OrbRuntime } from "@harrhy/orbit";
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
  fourmSchema,
  fourmThreadWatchers,
  fourmUsers,
} from "../../fourm-schema.gen.ts";
import { FourmError, type FourmUserRow } from "./types.ts";

export type FourmDb = OrbRuntime<typeof fourmSchema>["db"];

export const isoNow = () =>
  new Date().toISOString().replace("T", " ").slice(0, 19);

export function nextIntId(
  db: FourmDb,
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

export function createFourmContext(
  db: FourmDb,
  options: { operatorDid?: string | null } = {},
) {
  function ensureUserById(id: number): FourmUserRow {
    const u = db.select().from(fourmUsers).where(eq(fourmUsers.id, id)).get();
    if (!u || u.is_disabled) throw new FourmError(404, "Member not found");
    return u;
  }

  function isAdminUser(user: FourmUserRow): boolean {
    return Boolean(
      user.is_admin ||
      (options.operatorDid && user.did === options.operatorDid),
    );
  }

  function resolveMemberByDid(did: string): FourmUserRow | null {
    const clean = did.trim();
    if (!clean) return null;
    const found = db
      .select()
      .from(fourmUsers)
      .where(eq(fourmUsers.did, clean))
      .get();
    if (found && !found.is_disabled) {
      return isAdminUser(found) && !found.is_admin
        ? { ...found, is_admin: 1 }
        : found;
    }
    return null;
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

  function profileByUsername(username: string): FourmUserRow {
    const clean = username.trim();
    if (!clean) throw new FourmError(404, "Member not found");
    const profile =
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
    if (!profile || profile.is_disabled) {
      throw new FourmError(404, "Member not found");
    }
    return profile;
  }

  function resolveUsernameBySubdomain(subdomain: string): string | null {
    const target = subdomain.trim().toLowerCase();
    if (!target) return null;
    const exact = db
      .select({ username: fourmUsers.username })
      .from(fourmUsers)
      .where(
        and(
          eq(fourmUsers.is_disabled, 0),
          sql`lower(${fourmUsers.username}) = ${target}`,
        ),
      )
      .get();
    if (exact) return exact.username;
    const all = db
      .select({ username: fourmUsers.username })
      .from(fourmUsers)
      .where(eq(fourmUsers.is_disabled, 0))
      .all();
    for (const row of all) {
      if (toFourmSubdomain(row.username) === target) {
        return row.username;
      }
    }
    return null;
  }

  return {
    db,
    ensureUserById,
    resolveMemberByDid,
    isAdminUser,
    requireActor,
    requireAdmin,
    profileByUsername,
    resolveUsernameBySubdomain,
  };
}

export type FourmContext = ReturnType<typeof createFourmContext>;
