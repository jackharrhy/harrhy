import { and, desc, eq } from "drizzle-orm";
import type { DrizzleSqliteDODatabase } from "drizzle-orm/durable-sqlite";
import {
  getHarbourEntityAccessPolicy,
  HARBOUR_ENTITY_ACCESS_POLICIES,
  HARBOUR_REBAC_MODEL,
  type HarbourEntityAccessPolicy,
  type HarbourEntityKind,
  LISTS_REBAC_MODEL,
  normalizeHarbourEntityKind,
  PLOW_REBAC_MODEL,
  TEACMS_REBAC_MODEL,
} from "./rebac-models.gen.ts";
import {
  orbitAuditLog,
  orbitRebacSchema,
  orbitTuples,
} from "./rebac-schema.gen.ts";

export {
  getHarbourEntityAccessPolicy,
  HARBOUR_ENTITY_ACCESS_POLICIES,
  HARBOUR_REBAC_MODEL,
  LISTS_REBAC_MODEL,
  normalizeHarbourEntityKind,
  orbitAuditLog,
  orbitRebacSchema,
  orbitTuples,
  PLOW_REBAC_MODEL,
  TEACMS_REBAC_MODEL,
};
export type { HarbourEntityAccessPolicy, HarbourEntityKind };

export interface RelationTuple {
  objectType: string;
  objectId: string;
  relation: string;
  subjectType: string;
  subjectId: string;
  subjectRelation?: string;
}

export interface AuditEntryInput {
  auditId?: string;
  actorDid: string;
  action: string;
  entityKind: string;
  entityId: string;
  scopeType?: string;
  scopeId?: string;
  reason?: string | null;
  beforeJson?: string | null;
  afterJson?: string | null;
  createdAt?: number;
}

export type AuditEntryRow = typeof orbitAuditLog.$inferSelect;

export type RewriteRule =
  | { kind: "direct" }
  | { kind: "computed"; relation: string }
  | {
      kind: "tupleToUserset";
      tuplesetRelation: string;
      computedRelation: string;
    }
  | { kind: "union"; rules: readonly RewriteRule[] };

export type RebacModel = Record<string, Record<string, RewriteRule>>;

/**
 * Pure, cycle-safe mini-Zanzibar evaluator matching `HarrhyFormal/Semantics/Zanzibar.lean`.
 */
export function evaluateRebacCheck(
  model: RebacModel,
  tuples: readonly RelationTuple[],
  objectType: string,
  objectId: string,
  relation: string,
  subjectType: string,
  subjectId: string,
  maxDepth = 16,
): boolean {
  const visited = new Set<string>();

  function checkInner(
    oType: string,
    oId: string,
    rel: string,
    depth: number,
  ): boolean {
    if (depth <= 0) return false;
    const key = `${oType}:${oId}#${rel}`;
    if (visited.has(key)) return false;
    const rule = model[oType]?.[rel];
    if (!rule) return false;

    visited.add(key);
    try {
      return evalRule(oType, oId, rel, rule, depth - 1);
    } finally {
      visited.delete(key);
    }
  }

  function evalRule(
    oType: string,
    oId: string,
    rel: string,
    rule: RewriteRule,
    nextDepth: number,
  ): boolean {
    switch (rule.kind) {
      case "direct":
        return tuples.some((t) => {
          if (
            t.objectType !== oType ||
            t.objectId !== oId ||
            t.relation !== rel
          ) {
            return false;
          }
          if (!t.subjectRelation) {
            return t.subjectType === subjectType && t.subjectId === subjectId;
          }
          return checkInner(
            t.subjectType,
            t.subjectId,
            t.subjectRelation,
            nextDepth,
          );
        });
      case "computed":
        return checkInner(oType, oId, rule.relation, nextDepth);
      case "tupleToUserset":
        return tuples.some((t) => {
          if (
            t.objectType !== oType ||
            t.objectId !== oId ||
            t.relation !== rule.tuplesetRelation ||
            t.subjectRelation
          ) {
            return false;
          }
          return checkInner(
            t.subjectType,
            t.subjectId,
            rule.computedRelation,
            nextDepth,
          );
        });
      case "union":
        return rule.rules.some((r) => evalRule(oType, oId, rel, r, nextDepth));
    }
  }

  return checkInner(objectType, objectId, relation, maxDepth);
}

/**
 * Drizzle-backed mini-Zanzibar + Audit Log store usable inside any `@harrhy/orbit` Orb.
 */
export function createRebacStore<TSchema extends Record<string, unknown>>(
  db: DrizzleSqliteDODatabase<TSchema>,
  model: RebacModel,
) {
  function loadTuples(): RelationTuple[] {
    return db
      .select()
      .from(orbitTuples)
      .all()
      .map((row) => ({
        objectType: row.object_type,
        objectId: row.object_id,
        relation: row.relation,
        subjectType: row.subject_type,
        subjectId: row.subject_id,
        subjectRelation: row.subject_relation || undefined,
      }));
  }

  function grant(tuple: RelationTuple, createdBy = "system"): void {
    db.insert(orbitTuples)
      .values({
        object_type: tuple.objectType,
        object_id: tuple.objectId,
        relation: tuple.relation,
        subject_type: tuple.subjectType,
        subject_id: tuple.subjectId,
        subject_relation: tuple.subjectRelation ?? "",
        created_by: createdBy,
        created_at: Date.now(),
      })
      .onConflictDoNothing()
      .run();
  }

  function revoke(tuple: RelationTuple): void {
    db.delete(orbitTuples)
      .where(
        and(
          eq(orbitTuples.object_type, tuple.objectType),
          eq(orbitTuples.object_id, tuple.objectId),
          eq(orbitTuples.relation, tuple.relation),
          eq(orbitTuples.subject_type, tuple.subjectType),
          eq(orbitTuples.subject_id, tuple.subjectId),
          eq(orbitTuples.subject_relation, tuple.subjectRelation ?? ""),
        ),
      )
      .run();
  }

  function check(
    subjectType: string,
    subjectId: string,
    relation: string,
    objectType: string,
    objectId: string,
  ): boolean {
    return evaluateRebacCheck(
      model,
      loadTuples(),
      objectType,
      objectId,
      relation,
      subjectType,
      subjectId,
    );
  }

  /**
   * Delegation-safe grant: verifies `actorDid` holds `requiredRelation` on the
   * target object before inserting the tuple and appends an audit log entry.
   */
  function grantDelegated(params: {
    actorDid: string;
    requiredRelation: string;
    tuple: RelationTuple;
    reason?: string;
  }): AuditEntryRow {
    const allowed = check(
      "did",
      params.actorDid,
      params.requiredRelation,
      params.tuple.objectType,
      params.tuple.objectId,
    );
    if (!allowed) {
      throw new Error(
        `Forbidden: ${params.actorDid} lacks ${params.requiredRelation} on ${params.tuple.objectType}:${params.tuple.objectId}`,
      );
    }
    grant(params.tuple, params.actorDid);
    return appendAudit({
      actorDid: params.actorDid,
      action: "rebac.grant",
      entityKind: params.tuple.objectType,
      entityId: params.tuple.objectId,
      scopeType: params.tuple.objectType,
      scopeId: params.tuple.objectId,
      reason: params.reason ?? null,
      afterJson: JSON.stringify(params.tuple),
    });
  }

  function listObjects(
    subjectType: string,
    subjectId: string,
    relation: string,
    objectType: string,
  ): string[] {
    const tuples = loadTuples();
    const candidateIds = new Set<string>();
    for (const t of tuples) {
      if (t.objectType === objectType) candidateIds.add(t.objectId);
    }
    const allowed: string[] = [];
    for (const id of candidateIds) {
      if (
        evaluateRebacCheck(
          model,
          tuples,
          objectType,
          id,
          relation,
          subjectType,
          subjectId,
        )
      ) {
        allowed.push(id);
      }
    }
    return allowed.toSorted();
  }

  function appendAudit(input: AuditEntryInput): AuditEntryRow {
    const row: AuditEntryRow = {
      audit_id: input.auditId ?? crypto.randomUUID(),
      actor_did: input.actorDid,
      action: input.action,
      entity_kind: input.entityKind,
      entity_id: input.entityId,
      scope_type: input.scopeType ?? "",
      scope_id: input.scopeId ?? "",
      reason: input.reason ?? null,
      before_json: input.beforeJson ?? null,
      after_json: input.afterJson ?? null,
      created_at: input.createdAt ?? Date.now(),
    };
    db.insert(orbitAuditLog).values(row).run();
    return row;
  }

  /**
   * Returns audit log entries visible to `actorDid`:
   * - Superadmins (via optional `superadminSystemId`) see all entries.
   * - Other principals only see entries whose `(scope_type, scope_id)` they satisfy
   *   `scopeRelation` on (e.g. `moderator` on `org`).
   */
  function listAuditForDid(params: {
    actorDid: string;
    scopeRelation: string;
    superadminSystemId?: string;
    limit?: number;
  }): AuditEntryRow[] {
    const tuples = loadTuples();
    const isSuperadmin = params.superadminSystemId
      ? evaluateRebacCheck(
          model,
          tuples,
          "system",
          params.superadminSystemId,
          "superadmin",
          "did",
          params.actorDid,
        )
      : false;
    const limit = Math.max(1, Math.min(500, params.limit ?? 100));
    const allRows = db
      .select()
      .from(orbitAuditLog)
      .orderBy(desc(orbitAuditLog.created_at))
      .limit(isSuperadmin ? limit : limit * 4)
      .all();

    if (isSuperadmin) return allRows.slice(0, limit);

    return allRows
      .filter(
        (row) =>
          row.scope_type !== "" &&
          row.scope_id !== "" &&
          evaluateRebacCheck(
            model,
            tuples,
            row.scope_type,
            row.scope_id,
            params.scopeRelation,
            "did",
            params.actorDid,
          ),
      )
      .slice(0, limit);
  }

  return {
    grant,
    revoke,
    check,
    grantDelegated,
    listObjects,
    appendAudit,
    listAuditForDid,
  };
}

export type RebacStore = ReturnType<typeof createRebacStore>;

export interface RebacDrtQuery {
  readonly label: string;
  readonly objectType: string;
  readonly objectId: string;
  readonly relation: string;
  readonly subjectType: string;
  readonly subjectId: string;
  readonly expected: boolean;
}

export interface RebacDrtScenario<TModel extends string = string> {
  readonly name: string;
  readonly model: TModel;
  readonly tuples: readonly RelationTuple[];
  readonly queries: readonly RebacDrtQuery[];
}

export interface MachineDrtVector {
  readonly state: string;
  readonly event: string;
  readonly expected: string | null;
}

export interface MachineDrtSuite<TMachine extends string = string> {
  readonly machine: TMachine;
  readonly vectors: readonly MachineDrtVector[];
}

export interface RowTransitionDrtVector {
  readonly label: string;
  readonly kind: "upsert" | "delete";
  readonly actorDid: string;
  readonly guardObjType: string;
  readonly guardRel: string;
  readonly pk: string;
  readonly dbHasRow: boolean;
  readonly dbScope: string | null;
  readonly existingScope: string | null;
  readonly inputScope: string | null;
  readonly expectedAllowed: boolean;
  readonly expectedNextScope: string | null;
}

export interface ParentMintDrtVector {
  readonly label: string;
  readonly actorDid: string;
  readonly entityId: string;
  readonly entityKind: string;
  readonly relatedEntityId: string;
  readonly relatedEntityKind: string;
  readonly expectedAllowed: boolean;
  readonly probeEntityId: string;
  readonly probeRel: string;
  readonly probeBefore: boolean;
  readonly probeAfter: boolean;
}
