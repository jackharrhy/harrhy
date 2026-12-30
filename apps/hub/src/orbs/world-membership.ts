import {
  createOrbDrizzle,
  syncDrizzleSchema,
  type DurableSqlStorage,
} from "@harrhy/orbit";
import {
  createRebacStore,
  evaluateRebacCheck,
  orbitRebacSchema,
  orbitTuples,
} from "@harrhy/orbit/rebac";
import { WORLD_REBAC_MODEL } from "@harrhy/spec/rebac";
import { and, eq } from "drizzle-orm";
import type { HubEnv } from "../env.ts";

export type Room = "workshop" | "loft";
export type MembershipChange =
  | { action: "invite"; subject: string }
  | { action: "revoke"; subject: string }
  | { action: "request" | "accept" | "leave" };
export type Membership = {
  owner: boolean;
  edit: boolean;
  invited: boolean;
  requested: boolean;
  members: { id: string; relation: string }[];
};
export function isRoom(value: unknown): value is Room {
  return value === "workshop" || value === "loft";
}
export const account = (value: string) =>
  /^did:[a-z0-9]+:[A-Za-z0-9._:%-]+$/.test(value);

// Called synchronously inside the auth actor's storage transaction. The
// configured owner bootstraps an empty room. Reconfiguration cannot silently
// change the owner or inherit an existing room's invitations.
export function worldMembershipStore(
  sql: DurableSqlStorage,
  env: Pick<HubEnv, "WORLD_WORKSHOP_OWNER_DID" | "WORLD_LOFT_OWNER_DID">,
) {
  syncDrizzleSchema(sql, orbitRebacSchema);
  const db = createOrbDrizzle(sql, orbitRebacSchema);
  const rights = createRebacStore(db, WORLD_REBAC_MODEL);
  return (
    room: Room,
    actor: string,
    change?: MembershipChange,
  ): Membership | null => {
    if (!isRoom(room) || !account(actor)) return null;
    const initial =
      room === "workshop"
        ? env.WORLD_WORKSHOP_OWNER_DID
        : env.WORLD_LOFT_OWNER_DID;
    if (!initial || !account(initial)) return null;
    const rows = () =>
      db
        .select({ id: orbitTuples.subject_id, relation: orbitTuples.relation })
        .from(orbitTuples)
        .where(
          and(
            eq(orbitTuples.object_type, "room"),
            eq(orbitTuples.subject_type, "did"),
            eq(orbitTuples.subject_relation, ""),
            eq(orbitTuples.object_id, room),
          ),
        )
        .all();
    const tuple = (relation: string, subjectId: string) => ({
      objectType: "room",
      objectId: room,
      relation,
      subjectType: "did",
      subjectId,
    });
    // Evaluate this direct-only model against a single room snapshot. A
    // heartbeat must not read every other room for each relation.
    const links = rows().map((row) => tuple(row.relation, row.id));
    const check = (rel: string, id = actor) =>
      evaluateRebacCheck(
        WORLD_REBAC_MODEL,
        links,
        "room",
        room,
        rel,
        "did",
        id,
      );
    function set(rel: string, id: string, on: boolean, by = actor) {
      if (check(rel, id) === on) return;
      const entry = tuple(rel, id);
      if (on) {
        rights.grant(entry, by);
        links.push(entry);
      } else {
        rights.revoke(entry);
        links.splice(
          links.findIndex(
            (link) => link.subjectId === id && link.relation === rel,
          ),
          1,
        );
      }
      rights.appendAudit({
        actorDid: by,
        action: on ? "rebac.grant" : "rebac.revoke",
        entityKind: "room",
        entityId: room,
        scopeType: "room",
        scopeId: room,
        ...(on
          ? { afterJson: JSON.stringify(entry) }
          : { beforeJson: JSON.stringify(entry) }),
      });
    }
    if (!links.length) set("owner", initial, true, "system");
    if (!check("owner", initial)) return null;
    const owner = check("owner");
    if (change) {
      switch (change.action) {
        case "request":
          if (check("edit") || check("invited")) return null;
          set("requested", actor, true);
          break;
        case "invite":
          if (
            !owner ||
            !account(change.subject) ||
            check("edit", change.subject)
          )
            return null;
          set("requested", change.subject, false);
          set("invited", change.subject, true);
          break;
        case "accept":
          if (!check("invited")) return null;
          set("invited", actor, false);
          set("editor", actor, true);
          break;
        case "leave":
        case "revoke": {
          if (change.action === "revoke" && !owner) return null;
          const id = change.action === "revoke" ? change.subject : actor;
          if (!account(id) || check("owner", id)) return null;
          for (const rel of ["requested", "invited", "editor"])
            set(rel, id, false);
          break;
        }
        default:
          return null;
      }
    }
    return {
      owner,
      edit: check("edit"),
      requested: check("requested"),
      invited: check("invited"),
      members: owner
        ? links
            .filter((r) => r.relation !== "owner")
            .map(({ subjectId: id, relation }) => ({ id, relation }))
        : [],
    };
  };
}
