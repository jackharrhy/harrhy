import { and, desc, eq } from "drizzle-orm";
import type { DrizzleSqliteDODatabase } from "drizzle-orm/durable-sqlite";
import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
} from "drizzle-orm/sqlite-core";

/**
 * Embedded mini-Zanzibar (ReBAC) tuple table for `@harrhy/orbit`.
 * Mirrors `formal/harbour/HarbourFormal/Zanzibar.lean` 1:1.
 */
export const orbitTuples = sqliteTable(
  "orbit_tuples",
  {
    object_type: text("object_type").notNull(),
    object_id: text("object_id").notNull(),
    relation: text("relation").notNull(),
    subject_type: text("subject_type").notNull(),
    subject_id: text("subject_id").notNull(),
    subject_relation: text("subject_relation").notNull().default(""),
    created_by: text("created_by").notNull().default(""),
    created_at: integer("created_at").notNull(),
  },
  (table) => [
    primaryKey({
      columns: [
        table.object_type,
        table.object_id,
        table.relation,
        table.subject_type,
        table.subject_id,
        table.subject_relation,
      ],
    }),
    index("idx_orbit_tuples_object").on(
      table.object_type,
      table.object_id,
      table.relation,
    ),
    index("idx_orbit_tuples_subject").on(
      table.subject_type,
      table.subject_id,
      table.relation,
    ),
  ],
);

/**
 * Append-only, Zanzibar-scopable audit log table for `@harrhy/orbit`.
 */
export const orbitAuditLog = sqliteTable(
  "orbit_audit_log",
  {
    audit_id: text("audit_id").primaryKey(),
    actor_did: text("actor_did").notNull(),
    action: text("action").notNull(),
    entity_kind: text("entity_kind").notNull(),
    entity_id: text("entity_id").notNull(),
    scope_type: text("scope_type").notNull().default(""),
    scope_id: text("scope_id").notNull().default(""),
    reason: text("reason"),
    before_json: text("before_json"),
    after_json: text("after_json"),
    created_at: integer("created_at").notNull(),
  },
  (table) => [
    index("idx_orbit_audit_scope").on(
      table.scope_type,
      table.scope_id,
      table.created_at,
    ),
    index("idx_orbit_audit_created").on(table.created_at),
  ],
);

export const orbitRebacSchema = {
  orbitTuples,
  orbitAuditLog,
};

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
 * Harbour ReBAC model — mirrors `harbourModel` in `HarbourFormal/Zanzibar.lean`.
 */
export const HARBOUR_REBAC_MODEL: RebacModel = {
  system: {
    superadmin: { kind: "direct" },
  },
  org: {
    admin: {
      kind: "union",
      rules: [
        { kind: "direct" },
        {
          kind: "tupleToUserset",
          tuplesetRelation: "system",
          computedRelation: "superadmin",
        },
      ],
    },
    can_grant_moderator: { kind: "computed", relation: "admin" },
    moderator: {
      kind: "union",
      rules: [
        { kind: "direct" },
        { kind: "computed", relation: "admin" },
        {
          kind: "tupleToUserset",
          tuplesetRelation: "parent",
          computedRelation: "moderator",
        },
      ],
    },
  },
  job: {
    moderate: {
      kind: "tupleToUserset",
      tuplesetRelation: "org",
      computedRelation: "moderator",
    },
  },
  audit: {
    read: {
      kind: "union",
      rules: [
        {
          kind: "tupleToUserset",
          tuplesetRelation: "scope_org",
          computedRelation: "moderator",
        },
        {
          kind: "tupleToUserset",
          tuplesetRelation: "system",
          computedRelation: "superadmin",
        },
      ],
    },
  },
};

/**
 * TeaCMS ReBAC model — mirrors `teacmsModel` in `HarbourFormal/Zanzibar.lean`.
 */
export const TEACMS_REBAC_MODEL: RebacModel = {
  system: {
    superadmin: { kind: "direct" },
  },
  site: {
    owner: {
      kind: "union",
      rules: [
        { kind: "direct" },
        {
          kind: "tupleToUserset",
          tuplesetRelation: "system",
          computedRelation: "superadmin",
        },
      ],
    },
    editor: {
      kind: "union",
      rules: [{ kind: "direct" }, { kind: "computed", relation: "owner" }],
    },
  },
  folder: {
    editor: {
      kind: "union",
      rules: [
        { kind: "direct" },
        {
          kind: "tupleToUserset",
          tuplesetRelation: "parent",
          computedRelation: "editor",
        },
        {
          kind: "tupleToUserset",
          tuplesetRelation: "site",
          computedRelation: "editor",
        },
      ],
    },
  },
  plugin: {
    viewer: {
      kind: "union",
      rules: [
        { kind: "direct" },
        {
          kind: "tupleToUserset",
          tuplesetRelation: "site",
          computedRelation: "owner",
        },
      ],
    },
  },
};

/**
 * Pure, cycle-safe mini-Zanzibar evaluator (1:1 with `HarbourFormal/Zanzibar.lean`).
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
