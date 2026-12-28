import { and, eq } from "drizzle-orm";
import {
  authorizeExistingRow,
  OrbAuthError,
  type AuthorizedRow,
} from "@harrhy/orbit";
import type { RebacStore } from "@harrhy/orbit/rebac";
import { getHarbourEntityAccessPolicy } from "@harrhy/spec/rebac";
import {
  transitionHarbourJob,
  type HarbourJobEvent,
  type HarbourJobState,
} from "../../harbour-job.machine.gen.ts";
import { HARBOUR_OPERATIONS } from "../../harbour-ops.gen.ts";
import { harbourSchema } from "../../harbour-schema.gen.ts";
import {
  isCapability,
  sanitizeOptionalHttpUrl,
  sanitizeOptionalMediaSrc,
  slugifyCompanyName,
  strOrNull,
  trimStr,
  validateOptionalHttpUrl,
  writeHarbourAudit,
} from "./helpers.ts";
import {
  HARBOUR_ENTITY_KINDS,
  SYSTEM_ID,
  type HarbourCapability,
  type HarbourEntityRow,
  type HarbourJobRow,
  type HarbourOrbContext,
  type HarbourOrbDb,
  type HarbourOrbHook,
  type HarbourPublicJobSubmission,
  type HarbourTagTargetKind,
} from "./types.ts";

const {
  harbourEntities,
  harbourEntityRelations,
  harbourJobs,
  harbourEvents,
  harbourNewsItems,
  harbourTags,
  harbourEntityTags,
  harbourJobTags,
  harbourEventTags,
  harbourNewsTags,
  harbourImportedRecords,
} = harbourSchema;

const PARENT_RELATION_KINDS = new Set(["member", "alumni", "parent"]);
const VALID_ENTITY_KINDS = new Set<string>([
  ...HARBOUR_ENTITY_KINDS,
  "umbrella",
]);
const MAX_ENTITY_SLUG_LENGTH = 120;
const MAX_ENTITY_NAME_LENGTH = 200;
const MAX_ENTITY_DESCRIPTION_LENGTH = 20_000;
const MAX_ENTITY_TAGS = 32;
const MAX_TAG_SLUG_LENGTH = 64;

function extractAuditReason(input: unknown): string | null {
  if (!input || typeof input !== "object") return null;
  const record = input as Record<string, unknown>;
  return strOrNull(record.reason) ?? strOrNull(record.audit_reason);
}

function hasSystemEntityManagement(
  rebac: RebacStore | undefined,
  actorDid: string,
): boolean {
  if (!rebac) return false;
  return (
    rebac.check("did", actorDid, "manage_entities", "system", SYSTEM_ID) ||
    rebac.check("did", actorDid, "superadmin", "system", SYSTEM_ID)
  );
}

function hasSystemJobManagement(
  rebac: RebacStore | undefined,
  actorDid: string,
): boolean {
  if (!rebac) return false;
  return (
    rebac.check("did", actorDid, "manage_jobs", "system", SYSTEM_ID) ||
    rebac.check("did", actorDid, "superadmin", "system", SYSTEM_ID)
  );
}

function hasSystemEventManagement(
  rebac: RebacStore | undefined,
  actorDid: string,
): boolean {
  if (!rebac) return false;
  return (
    rebac.check("did", actorDid, "manage_events", "system", SYSTEM_ID) ||
    rebac.check("did", actorDid, "superadmin", "system", SYSTEM_ID)
  );
}

interface HarbourTagTargetRow {
  readonly entityKind: HarbourTagTargetKind;
  readonly entityId: string;
  readonly owningEntityId: string | null;
}

function authorizeHarbourEntityRow(
  ctx: HarbourOrbContext,
  actorDid: string,
  entityId: string,
  operation: string,
): AuthorizedRow<HarbourEntityRow> {
  const row = ctx.db
    .select()
    .from(harbourEntities)
    .where(eq(harbourEntities.entity_id, entityId))
    .get();
  if (!row) {
    if (
      ctx.rebac &&
      !hasSystemEntityManagement(ctx.rebac, actorDid) &&
      !ctx.rebac.check("did", actorDid, "manage_entities", "entity", entityId)
    ) {
      throw new OrbAuthError(
        `Forbidden: ${actorDid} lacks manage_entities on entity:${entityId} for '${operation}'`,
      );
    }
    throw new Error(`Entity not found: ${entityId}`);
  }
  return authorizeExistingRow({
    rebac: ctx.rebac,
    actorDid,
    operation,
    row,
    guard: { objectType: "entity", relation: "manage_entities" },
    scopeId: row.entity_id,
    systemId: SYSTEM_ID,
    allowSystemFallback: true,
  });
}

function upsertAuthorizedEntityRelation(
  ctx: HarbourOrbContext,
  target: AuthorizedRow<HarbourEntityRow>,
  related: AuthorizedRow<HarbourEntityRow>,
  input: {
    relation_kind: string;
    verified_at?: number | null;
    evidence_json?: string | null;
  },
): void {
  const actorDid = target.actorDid;
  const hasSystemManage = hasSystemEntityManagement(ctx.rebac, actorDid);
  const now = Date.now();
  const verifiedAt =
    typeof input.verified_at === "number" && Number.isFinite(input.verified_at)
      ? input.verified_at
      : now;
  const evidenceJson = strOrNull(input.evidence_json);
  const row = {
    entity_id: target.row.entity_id,
    related_entity_id: related.row.entity_id,
    relation_kind: input.relation_kind,
    verified_at: verifiedAt,
    verified_by: actorDid,
    evidence_json: evidenceJson,
  };
  ctx.db
    .insert(harbourEntityRelations)
    .values(row)
    .onConflictDoUpdate({
      target: [
        harbourEntityRelations.entity_id,
        harbourEntityRelations.related_entity_id,
        harbourEntityRelations.relation_kind,
      ],
      set: {
        verified_at: verifiedAt,
        verified_by: actorDid,
        evidence_json: evidenceJson,
      },
    })
    .run();
  const relationKind = input.relation_kind.trim().toLowerCase();
  if (
    target.row.entity_id !== related.row.entity_id &&
    PARENT_RELATION_KINDS.has(relationKind)
  ) {
    const targetKind = target.row.entity_kind.trim().toLowerCase();
    const relatedKind = related.row.entity_kind.trim().toLowerCase();
    const canGrantParent =
      targetKind === "company" &&
      (relatedKind === "umbrella" ||
        (relatedKind === "company" && hasSystemManage));
    if (canGrantParent) {
      ctx.rebac?.grant(
        {
          objectType: "entity",
          objectId: target.row.entity_id,
          relation: "parent",
          subjectType: "entity",
          subjectId: related.row.entity_id,
        },
        actorDid,
      );
    }
  }
  writeHarbourAudit(ctx.db, {
    actorDid,
    action: "setEntityRelation",
    entityKind: "relation",
    entityId: `${target.row.entity_id}:${related.row.entity_id}:${input.relation_kind}`,
    scopeEntityId: target.row.entity_id,
    reason: extractAuditReason(input),
    after: row,
  });
}

function deleteAuthorizedEntityRelation(
  ctx: HarbourOrbContext,
  target: AuthorizedRow<HarbourEntityRow>,
  related: AuthorizedRow<HarbourEntityRow>,
  relationKind: string,
): void {
  ctx.db
    .delete(harbourEntityRelations)
    .where(
      and(
        eq(harbourEntityRelations.entity_id, target.row.entity_id),
        eq(harbourEntityRelations.related_entity_id, related.row.entity_id),
        eq(harbourEntityRelations.relation_kind, relationKind),
      ),
    )
    .run();
  const remaining = ctx.db
    .select()
    .from(harbourEntityRelations)
    .where(
      and(
        eq(harbourEntityRelations.entity_id, target.row.entity_id),
        eq(harbourEntityRelations.related_entity_id, related.row.entity_id),
      ),
    )
    .all();
  const hasRemainingParentRelation = remaining.some((rel) =>
    PARENT_RELATION_KINDS.has(rel.relation_kind.trim().toLowerCase()),
  );
  if (!hasRemainingParentRelation) {
    ctx.rebac?.revoke({
      objectType: "entity",
      objectId: target.row.entity_id,
      relation: "parent",
      subjectType: "entity",
      subjectId: related.row.entity_id,
    });
  }
  writeHarbourAudit(ctx.db, {
    actorDid: target.actorDid,
    action: "removeEntityRelation",
    entityKind: "relation",
    entityId: `${target.row.entity_id}:${related.row.entity_id}:${relationKind}`,
    scopeEntityId: target.row.entity_id,
  });
}

function replaceAuthorizedEntityTags(
  db: HarbourOrbDb,
  target: AuthorizedRow<HarbourTagTargetRow>,
  cleanSlugs: readonly string[],
): void {
  for (const slug of cleanSlugs) {
    db.insert(harbourTags)
      .values({ tag_slug: slug, tag_label: slug })
      .onConflictDoNothing()
      .run();
  }
  const { entityKind, entityId } = target.row;
  switch (entityKind) {
    case "entity":
      db.delete(harbourEntityTags)
        .where(eq(harbourEntityTags.entity_id, entityId))
        .run();
      for (const slug of cleanSlugs) {
        db.insert(harbourEntityTags)
          .values({ entity_id: entityId, tag_slug: slug })
          .onConflictDoNothing()
          .run();
      }
      break;
    case "job":
      db.delete(harbourJobTags)
        .where(eq(harbourJobTags.job_id, entityId))
        .run();
      for (const slug of cleanSlugs) {
        db.insert(harbourJobTags)
          .values({ job_id: entityId, tag_slug: slug })
          .onConflictDoNothing()
          .run();
      }
      break;
    case "event":
      db.delete(harbourEventTags)
        .where(eq(harbourEventTags.event_id, entityId))
        .run();
      for (const slug of cleanSlugs) {
        db.insert(harbourEventTags)
          .values({ event_id: entityId, tag_slug: slug })
          .onConflictDoNothing()
          .run();
      }
      break;
    case "news":
      db.delete(harbourNewsTags)
        .where(eq(harbourNewsTags.news_id, entityId))
        .run();
      for (const slug of cleanSlugs) {
        db.insert(harbourNewsTags)
          .values({ news_id: entityId, tag_slug: slug })
          .onConflictDoNothing()
          .run();
      }
      break;
  }
}

export const harbourMutationHooks: Record<string, HarbourOrbHook> = {
  upsertEntity: {
    prepare(_ctx, input) {
      const slug = trimStr(input.entity_slug).toLowerCase();
      const kind = trimStr(input.entity_kind).toLowerCase() || "company";
      const entityId = trimStr(input.entity_id) || `${kind}-${slug}`;
      return {
        ...input,
        entity_id: entityId,
        entity_slug: slug,
        entity_name: trimStr(input.entity_name),
        entity_kind: kind,
      };
    },
    before(ctx, input, existing) {
      const slug = trimStr(input.entity_slug).toLowerCase();
      const name = trimStr(input.entity_name);
      const requestedKind = trimStr(input.entity_kind).toLowerCase();
      const existingKind = trimStr(existing?.entity_kind).toLowerCase();
      if (!slug) {
        throw new Error("Entity slug is required.");
      }
      if (slug.length > MAX_ENTITY_SLUG_LENGTH) {
        throw new Error(
          `Entity slug must be ${MAX_ENTITY_SLUG_LENGTH} characters or fewer.`,
        );
      }
      if (!name) {
        throw new Error("Entity name is required.");
      }
      if (name.length > MAX_ENTITY_NAME_LENGTH) {
        throw new Error(
          `Entity name must be ${MAX_ENTITY_NAME_LENGTH} characters or fewer.`,
        );
      }
      if (!VALID_ENTITY_KINDS.has(requestedKind)) {
        throw new Error(`Invalid entity_kind: ${requestedKind || "(empty)"}`);
      }
      const description = strOrNull(input.entity_description);
      if (description && description.length > MAX_ENTITY_DESCRIPTION_LENGTH) {
        throw new Error(
          `Entity description must be ${MAX_ENTITY_DESCRIPTION_LENGTH} characters or fewer.`,
        );
      }
      if (
        requestedKind === "umbrella" &&
        existingKind !== "umbrella" &&
        !hasSystemEntityManagement(ctx.rebac, String(ctx.principal))
      ) {
        throw new OrbAuthError(
          "Forbidden: only system entity managers may designate an umbrella organization",
        );
      }
      return {
        entity_id: input.entity_id,
        entity_slug: slug,
        entity_name: name,
        entity_kind: requestedKind,
        entity_website: sanitizeOptionalHttpUrl(
          strOrNull(input.entity_website),
        ),
        entity_description: description,
        entity_logo_r2_key: sanitizeOptionalMediaSrc(
          strOrNull(input.entity_logo_r2_key),
        ),
        entity_created_at:
          (existing?.entity_created_at as number | undefined) ?? Date.now(),
      };
    },
    after(ctx, input) {
      ctx.rebac?.grant(
        {
          objectType: "entity",
          objectId: String(input.entity_id),
          relation: "system",
          subjectType: "system",
          subjectId: SYSTEM_ID,
        },
        String(ctx.principal),
      );
    },
  },
  deleteEntity: {
    after(ctx, _input, _result, existing) {
      if (existing) {
        ctx.rebac?.revoke({
          objectType: "entity",
          objectId: String(existing.entity_id),
          relation: "system",
          subjectType: "system",
          subjectId: SYSTEM_ID,
        });
      }
    },
  },
  upsertJob: {
    prepare(_ctx, input) {
      return {
        ...input,
        job_id: trimStr(input.job_id) || crypto.randomUUID(),
        job_title: trimStr(input.job_title),
      };
    },
    before(ctx, input, existing) {
      const entityId = trimStr(input.entity_id);
      const entity = entityId
        ? ctx.db
            .select({ entity_kind: harbourEntities.entity_kind })
            .from(harbourEntities)
            .where(eq(harbourEntities.entity_id, entityId))
            .get()
        : undefined;
      if (
        entity &&
        !getHarbourEntityAccessPolicy(entity.entity_kind).manageJobs &&
        !hasSystemJobManagement(ctx.rebac, String(ctx.principal))
      ) {
        throw new OrbAuthError(
          `Forbidden: ${entity.entity_kind} entities cannot manage jobs`,
        );
      }
      const defaultStatus: HarbourJobState = "published";
      let sanitizedJobUrl: string | null = null;
      try {
        sanitizedJobUrl = validateOptionalHttpUrl(
          strOrNull(input.job_url),
          "Application URL",
        );
      } catch {
        sanitizedJobUrl = null;
      }
      const base: Record<string, unknown> = {
        job_id: input.job_id,
        entity_id: entityId,
        job_title: input.job_title,
        job_url: sanitizedJobUrl,
        job_description: strOrNull(input.job_description),
        job_location: strOrNull(input.job_location),
        apply_instructions: strOrNull(input.apply_instructions),
        workplace_type: strOrNull(input.workplace_type),
        department: strOrNull(input.department),
        pdf_r2_key: strOrNull(input.pdf_r2_key),
        posted_at:
          (input.posted_at as number | undefined) ??
          (existing?.posted_at as number | undefined) ??
          Date.now(),
        expires_at:
          typeof input.expires_at === "number" ? input.expires_at : null,
        archived_at: (existing?.archived_at as number | null) ?? null,
      };
      if (!existing) {
        base.job_status =
          typeof input.job_status === "string" && input.job_status.length > 0
            ? (input.job_status as HarbourJobState)
            : defaultStatus;
      } else if (input.job_status !== undefined) {
        base.job_status = input.job_status;
      }
      return base;
    },
    after(ctx, input) {
      ctx.rebac?.grant(
        {
          objectType: "job",
          objectId: String(input.job_id),
          relation: "system",
          subjectType: "system",
          subjectId: SYSTEM_ID,
        },
        String(ctx.principal),
      );
    },
  },
  deleteJob: {
    after(ctx, _input, _result, existing) {
      if (existing) {
        ctx.rebac?.revoke({
          objectType: "job",
          objectId: String(existing.job_id),
          relation: "system",
          subjectType: "system",
          subjectId: SYSTEM_ID,
        });
      }
    },
  },
  upsertEvent: {
    prepare(_ctx, input) {
      const slug = trimStr(input.event_slug).toLowerCase();
      return {
        event_id: trimStr(input.event_id) || `event-${slug}`,
        event_slug: slug,
        organizer_entity_id: strOrNull(input.organizer_entity_id),
        organizer_name: strOrNull(input.organizer_name),
        event_title: trimStr(input.event_title),
        event_description: strOrNull(input.event_description),
        event_location: strOrNull(input.event_location),
        event_url: sanitizeOptionalHttpUrl(strOrNull(input.event_url)),
        cover_r2_key: sanitizeOptionalMediaSrc(strOrNull(input.cover_r2_key)),
        icon_r2_key: sanitizeOptionalMediaSrc(strOrNull(input.icon_r2_key)),
        recurrence_rule: strOrNull(input.recurrence_rule),
        starts_at: input.starts_at,
        ends_at: typeof input.ends_at === "number" ? input.ends_at : null,
        event_status: trimStr(input.event_status) || "published",
      };
    },
    before(ctx, input) {
      const organizerId = strOrNull(input.organizer_entity_id);
      if (organizerId) {
        const entity = ctx.db
          .select({ entity_kind: harbourEntities.entity_kind })
          .from(harbourEntities)
          .where(eq(harbourEntities.entity_id, organizerId))
          .get();
        if (
          entity &&
          !getHarbourEntityAccessPolicy(entity.entity_kind).manageEvents &&
          !hasSystemEventManagement(ctx.rebac, String(ctx.principal))
        ) {
          throw new OrbAuthError(
            `Forbidden: ${entity.entity_kind} entities cannot manage events`,
          );
        }
      }
    },
  },
  upsertNewsItem: {
    prepare(_ctx, input) {
      const slug = trimStr(input.news_slug).toLowerCase();
      return {
        news_id: trimStr(input.news_id) || `news-${slug}`,
        news_slug: slug,
        entity_id: strOrNull(input.entity_id),
        news_title: trimStr(input.news_title),
        news_excerpt: strOrNull(input.news_excerpt),
        news_url: sanitizeOptionalHttpUrl(strOrNull(input.news_url)),
        cover_r2_key: sanitizeOptionalMediaSrc(strOrNull(input.cover_r2_key)),
        news_kind: trimStr(input.news_kind) || "announcement",
        published_at:
          typeof input.published_at === "number"
            ? input.published_at
            : Date.now(),
        news_status: trimStr(input.news_status) || "published",
      };
    },
  },
  upsertTag: {
    prepare(_ctx, input) {
      return {
        tag_slug: trimStr(input.tag_slug).toLowerCase(),
        tag_label: trimStr(input.tag_label),
      };
    },
  },
  setEntityTags: {
    prepare(_ctx, input) {
      return {
        ...input,
        entity_id: input.scopeEntityId ?? input.entity_id ?? null,
      };
    },
  },
};

export const harbourMutationMethods = {
  setEntityRelation: {
    run(
      ctx: HarbourOrbContext,
      input: {
        entity_id: string;
        related_entity_id: string;
        relation_kind: string;
        verified_at?: number | null;
        evidence_json?: string | null;
      },
    ): void {
      const actorDid = String(ctx.principal);
      const authorizedTarget = authorizeHarbourEntityRow(
        ctx,
        actorDid,
        input.entity_id,
        "setEntityRelation",
      );
      const authorizedRelated = authorizeHarbourEntityRow(
        ctx,
        actorDid,
        input.related_entity_id,
        "setEntityRelation",
      );
      upsertAuthorizedEntityRelation(
        ctx,
        authorizedTarget,
        authorizedRelated,
        input,
      );
    },
  },

  removeEntityRelation: {
    run(
      ctx: HarbourOrbContext,
      input: {
        entity_id: string;
        related_entity_id: string;
        relation_kind: string;
      },
    ): void {
      const actorDid = String(ctx.principal);
      const targetEntity = ctx.db
        .select()
        .from(harbourEntities)
        .where(eq(harbourEntities.entity_id, input.entity_id))
        .get();
      const relatedEntity = ctx.db
        .select()
        .from(harbourEntities)
        .where(eq(harbourEntities.entity_id, input.related_entity_id))
        .get();

      if (!targetEntity || !relatedEntity) {
        const hasSystemManage = hasSystemEntityManagement(ctx.rebac, actorDid);
        if (
          ctx.rebac &&
          !hasSystemManage &&
          !ctx.rebac.check(
            "did",
            actorDid,
            "manage_entities",
            "entity",
            input.entity_id,
          )
        ) {
          throw new OrbAuthError(
            `Forbidden: ${actorDid} lacks manage_entities on entity:${input.entity_id}`,
          );
        }
        ctx.rebac?.revoke({
          objectType: "entity",
          objectId: input.entity_id,
          relation: "parent",
          subjectType: "entity",
          subjectId: input.related_entity_id,
        });
        writeHarbourAudit(ctx.db, {
          actorDid,
          action: "removeEntityRelation",
          entityKind: "relation",
          entityId: `${input.entity_id}:${input.related_entity_id}:${input.relation_kind}`,
          scopeEntityId: input.entity_id,
        });
        return;
      }

      const authorizedTarget = authorizeExistingRow({
        rebac: ctx.rebac,
        actorDid,
        operation: "removeEntityRelation",
        row: targetEntity,
        guard: { objectType: "entity", relation: "manage_entities" },
        scopeId: targetEntity.entity_id,
        systemId: SYSTEM_ID,
        allowSystemFallback: true,
      });
      const authorizedRelated = authorizeExistingRow({
        rebac: ctx.rebac,
        actorDid,
        operation: "removeEntityRelation",
        row: relatedEntity,
        guard: { objectType: "entity", relation: "manage_entities" },
        scopeId: relatedEntity.entity_id,
        systemId: SYSTEM_ID,
        allowSystemFallback: true,
      });
      deleteAuthorizedEntityRelation(
        ctx,
        authorizedTarget,
        authorizedRelated,
        input.relation_kind,
      );
    },
  },

  moderateJob: {
    run(
      ctx: HarbourOrbContext,
      input: {
        job_id: string;
        event: HarbourJobEvent;
        reason?: string | null;
      },
    ): HarbourJobRow {
      const actorDid = String(ctx.principal);
      const existing = ctx.db
        .select()
        .from(harbourJobs)
        .where(eq(harbourJobs.job_id, input.job_id))
        .get();
      if (!existing) throw new Error(`Job not found: ${input.job_id}`);
      const nextStatus = transitionHarbourJob(
        existing.job_status as HarbourJobState,
        input.event,
      );
      if (!nextStatus) {
        throw new Error(
          `Invalid HarbourJob transition: ${existing.job_status} --(${input.event})--> forbidden`,
        );
      }
      const archivedAt =
        nextStatus === "archived"
          ? Date.now()
          : nextStatus === "published"
            ? null
            : existing.archived_at;
      ctx.db
        .update(harbourJobs)
        .set({ job_status: nextStatus, archived_at: archivedAt })
        .where(eq(harbourJobs.job_id, input.job_id))
        .run();
      if (nextStatus === "rejected" || nextStatus === "blocked") {
        ctx.db
          .update(harbourImportedRecords)
          .set({ import_state: nextStatus })
          .where(
            and(
              eq(harbourImportedRecords.entity_kind, "job"),
              eq(harbourImportedRecords.entity_id, input.job_id),
            ),
          )
          .run();
      }
      const updated: HarbourJobRow = {
        ...existing,
        job_status: nextStatus,
        archived_at: archivedAt,
      };
      writeHarbourAudit(ctx.db, {
        actorDid,
        action: "moderateJob",
        entityKind: "job",
        entityId: input.job_id,
        scopeEntityId:
          existing.entity_id &&
          !existing.entity_id.startsWith("pending-company:")
            ? existing.entity_id
            : null,
        reason: extractAuditReason(input),
        before: { job_status: existing.job_status },
        after: { job_status: nextStatus, event: input.event },
      });
      return updated;
    },
  },

  setEntityTags: {
    run(
      ctx: HarbourOrbContext,
      input: {
        entityKind: HarbourTagTargetKind;
        entityId: string;
        scopeEntityId?: string | null;
        tagSlugs: string[];
      },
    ): void {
      const actorDid = String(ctx.principal);
      if (typeof input.entityId !== "string" || !input.entityId.trim()) {
        throw new Error("setEntityTags requires a non-empty entityId.");
      }
      if (!Array.isArray(input.tagSlugs)) {
        throw new Error("setEntityTags requires tagSlugs to be an array.");
      }
      if (input.tagSlugs.length > MAX_ENTITY_TAGS) {
        throw new Error(
          `setEntityTags accepts at most ${MAX_ENTITY_TAGS} tags.`,
        );
      }
      for (const slug of input.tagSlugs) {
        if (typeof slug !== "string") {
          throw new Error("setEntityTags tagSlugs entries must be strings.");
        }
        if (slug.trim().length > MAX_TAG_SLUG_LENGTH) {
          throw new Error(
            `Tag slug must be ${MAX_TAG_SLUG_LENGTH} characters or fewer.`,
          );
        }
      }
      const hasSystemManage = hasSystemEntityManagement(ctx.rebac, actorDid);
      const authorizedScope =
        trimStr(
          input.scopeEntityId ??
            (input as unknown as Record<string, unknown>).entity_id,
        ) || null;

      let targetRow: HarbourTagTargetRow | null = null;
      switch (input.entityKind) {
        case "entity": {
          const row = ctx.db
            .select({ entity_id: harbourEntities.entity_id })
            .from(harbourEntities)
            .where(eq(harbourEntities.entity_id, input.entityId))
            .get();
          if (row) {
            targetRow = {
              entityKind: "entity",
              entityId: input.entityId,
              owningEntityId: row.entity_id,
            };
          }
          break;
        }
        case "job": {
          const row = ctx.db
            .select({ entity_id: harbourJobs.entity_id })
            .from(harbourJobs)
            .where(eq(harbourJobs.job_id, input.entityId))
            .get();
          if (row) {
            targetRow = {
              entityKind: "job",
              entityId: input.entityId,
              owningEntityId: row.entity_id,
            };
          }
          break;
        }
        case "event": {
          const row = ctx.db
            .select({ organizer_entity_id: harbourEvents.organizer_entity_id })
            .from(harbourEvents)
            .where(eq(harbourEvents.event_id, input.entityId))
            .get();
          if (row) {
            targetRow = {
              entityKind: "event",
              entityId: input.entityId,
              owningEntityId: row.organizer_entity_id ?? null,
            };
          }
          break;
        }
        case "news": {
          const row = ctx.db
            .select({ entity_id: harbourNewsItems.entity_id })
            .from(harbourNewsItems)
            .where(eq(harbourNewsItems.news_id, input.entityId))
            .get();
          if (row) {
            targetRow = {
              entityKind: "news",
              entityId: input.entityId,
              owningEntityId: row.entity_id ?? null,
            };
          }
          break;
        }
        default:
          throw new Error(
            `Unknown Harbour tag target kind: ${String(input.entityKind)}`,
          );
      }

      if (!targetRow) {
        if (!hasSystemManage) {
          throw new OrbAuthError(
            `Forbidden: ${actorDid} cannot modify tags on ${input.entityKind}:${input.entityId}`,
          );
        }
        throw new Error(
          `Target ${input.entityKind} not found: ${input.entityId}`,
        );
      }

      const authorizedTarget = authorizeExistingRow({
        rebac: ctx.rebac,
        actorDid,
        operation: "setEntityTags",
        row: targetRow,
        guard: { objectType: "entity", relation: "moderator" },
        scopeId: targetRow.owningEntityId,
        expectedScopeId: authorizedScope,
        systemId: SYSTEM_ID,
        allowSystemFallback: true,
        systemFallbackRelation: "manage_entities",
      });

      const cleanSlugs = [
        ...new Set(
          input.tagSlugs.map((s) => s.trim().toLowerCase()).filter(Boolean),
        ),
      ];
      replaceAuthorizedEntityTags(ctx.db, authorizedTarget, cleanSlugs);

      writeHarbourAudit(ctx.db, {
        actorDid,
        action: "setEntityTags",
        entityKind: input.entityKind,
        entityId: input.entityId,
        scopeEntityId: authorizedTarget.row.owningEntityId ?? authorizedScope,
        reason: extractAuditReason(input),
        after: { tagSlugs: cleanSlugs },
      });
    },
  },

  grantRole: {
    run(
      ctx: HarbourOrbContext,
      input: {
        entity_id: string;
        relation: "admin" | "moderator";
        subject_did: string;
      },
    ): void {
      const actorDid = String(ctx.principal);
      if (input.relation !== "admin" && input.relation !== "moderator") {
        throw new OrbAuthError(
          `Forbidden: unsupported entity role relation '${String(input.relation)}'`,
        );
      }
      const subjectDid = trimStr(input.subject_did);
      if (!subjectDid) {
        throw new Error("grantRole requires a non-empty subject_did");
      }
      const isSuper = Boolean(
        ctx.rebac?.check("did", actorDid, "superadmin", "system", SYSTEM_ID),
      );
      if (input.relation === "admin" && !isSuper) {
        throw new OrbAuthError(
          `Forbidden: only superadmin may grant entity#admin on ${input.entity_id}`,
        );
      }
      if (!isSuper) {
        const targetEntity = ctx.db
          .select()
          .from(harbourEntities)
          .where(eq(harbourEntities.entity_id, input.entity_id))
          .get();
        if (
          !targetEntity ||
          !getHarbourEntityAccessPolicy(targetEntity.entity_kind).manageTeam
        ) {
          throw new OrbAuthError(
            `Forbidden: ${input.entity_id} does not support delegated team management`,
          );
        }
      }
      ctx.rebac?.grant(
        {
          objectType: "entity",
          objectId: input.entity_id,
          relation: input.relation,
          subjectType: "did",
          subjectId: subjectDid,
        },
        actorDid,
      );
      writeHarbourAudit(ctx.db, {
        actorDid,
        action: "grantRole",
        entityKind: "role",
        entityId: `entity:${input.entity_id}#${input.relation}@${subjectDid}`,
        scopeEntityId: input.entity_id,
        after: { ...input, subject_did: subjectDid },
      });
    },
  },

  revokeRole: {
    run(
      ctx: HarbourOrbContext,
      input: {
        entity_id: string;
        relation: "admin" | "moderator";
        subject_did: string;
      },
    ): void {
      const actorDid = String(ctx.principal);
      if (input.relation !== "admin" && input.relation !== "moderator") {
        throw new OrbAuthError(
          `Forbidden: unsupported entity role relation '${String(input.relation)}'`,
        );
      }
      const subjectDid = trimStr(input.subject_did);
      if (!subjectDid) {
        throw new Error("revokeRole requires a non-empty subject_did");
      }
      const isSuper = Boolean(
        ctx.rebac?.check("did", actorDid, "superadmin", "system", SYSTEM_ID),
      );
      if (input.relation === "admin" && !isSuper) {
        throw new OrbAuthError(
          `Forbidden: only superadmin may revoke entity#admin on ${input.entity_id}`,
        );
      }
      if (!isSuper) {
        const targetEntity = ctx.db
          .select()
          .from(harbourEntities)
          .where(eq(harbourEntities.entity_id, input.entity_id))
          .get();
        if (
          !targetEntity ||
          !getHarbourEntityAccessPolicy(targetEntity.entity_kind).manageTeam
        ) {
          throw new OrbAuthError(
            `Forbidden: ${input.entity_id} does not support delegated team management`,
          );
        }
      }
      ctx.rebac?.revoke({
        objectType: "entity",
        objectId: input.entity_id,
        relation: input.relation,
        subjectType: "did",
        subjectId: subjectDid,
      });
      writeHarbourAudit(ctx.db, {
        actorDid,
        action: "revokeRole",
        entityKind: "role",
        entityId: `entity:${input.entity_id}#${input.relation}@${subjectDid}`,
        scopeEntityId: input.entity_id,
        after: { ...input, subject_did: subjectDid },
      });
    },
  },

  grantCapability: {
    run(
      ctx: HarbourOrbContext,
      input: {
        capability: HarbourCapability;
        subject_type: "did" | "entity";
        subject_id: string;
        subject_relation?: string;
      },
    ): void {
      if (!isCapability(input.capability)) {
        throw new Error(
          `Unknown Harbour capability: ${String(input.capability)}`,
        );
      }
      if (input.subject_type !== "did" && input.subject_type !== "entity") {
        throw new Error(
          `Invalid capability subject_type: ${String(input.subject_type)}`,
        );
      }
      const subjectId = trimStr(input.subject_id);
      if (!subjectId) {
        throw new Error("grantCapability requires a non-empty subject_id");
      }
      const actorDid = String(ctx.principal);
      ctx.rebac?.grant(
        {
          objectType: "system",
          objectId: SYSTEM_ID,
          relation: input.capability,
          subjectType: input.subject_type,
          subjectId,
          subjectRelation: input.subject_relation,
        },
        actorDid,
      );
      writeHarbourAudit(ctx.db, {
        actorDid,
        action: "grantCapability",
        entityKind: "capability",
        entityId: `system:${SYSTEM_ID}#${input.capability}@${input.subject_type}:${subjectId}${input.subject_relation ? `#${input.subject_relation}` : ""}`,
        scopeEntityId: input.subject_type === "entity" ? subjectId : null,
        after: { ...input, subject_id: subjectId },
      });
    },
  },

  revokeCapability: {
    run(
      ctx: HarbourOrbContext,
      input: {
        capability: HarbourCapability;
        subject_type: "did" | "entity";
        subject_id: string;
        subject_relation?: string;
      },
    ): void {
      if (!isCapability(input.capability)) {
        throw new Error(
          `Unknown Harbour capability: ${String(input.capability)}`,
        );
      }
      if (input.subject_type !== "did" && input.subject_type !== "entity") {
        throw new Error(
          `Invalid capability subject_type: ${String(input.subject_type)}`,
        );
      }
      const subjectId = trimStr(input.subject_id);
      if (!subjectId) {
        throw new Error("revokeCapability requires a non-empty subject_id");
      }
      const actorDid = String(ctx.principal);
      ctx.rebac?.revoke({
        objectType: "system",
        objectId: SYSTEM_ID,
        relation: input.capability,
        subjectType: input.subject_type,
        subjectId,
        subjectRelation: input.subject_relation,
      });
      writeHarbourAudit(ctx.db, {
        actorDid,
        action: "revokeCapability",
        entityKind: "capability",
        entityId: `system:${SYSTEM_ID}#${input.capability}@${input.subject_type}:${subjectId}${input.subject_relation ? `#${input.subject_relation}` : ""}`,
        scopeEntityId: input.subject_type === "entity" ? subjectId : null,
        after: { ...input, subject_id: subjectId },
      });
    },
  },
};

export function createHarbourMutations(params: {
  db: HarbourOrbDb;
  rebac: RebacStore;
  callMethod: (
    actorDid: string,
    opName: string,
    payload: Record<string, unknown>,
  ) => Promise<unknown>;
}) {
  const { db, rebac, callMethod } = params;

  function submitPublicJob(input: HarbourPublicJobSubmission): {
    job: HarbourJobRow;
    entityCreated: boolean;
  } {
    const title = trimStr(input.job_title);
    if (!title) {
      throw new Error("Job title is required.");
    }
    if (title.length > 200) {
      throw new Error("Job title must be 200 characters or fewer.");
    }
    const jobUrl = validateOptionalHttpUrl(input.job_url, "Application URL");
    const companyWebsite = validateOptionalHttpUrl(
      input.company_website,
      "Company website",
    );
    const jobDescription = strOrNull(input.job_description);
    if (jobDescription && jobDescription.length > 20_000) {
      throw new Error("Job description must be 20,000 characters or fewer.");
    }
    const applyInstructions = strOrNull(input.apply_instructions);
    if (applyInstructions && applyInstructions.length > 2000) {
      throw new Error("Apply instructions must be 2,000 characters or fewer.");
    }
    const jobLocation = strOrNull(input.job_location);
    if (jobLocation && jobLocation.length > 120) {
      throw new Error("Location must be 120 characters or fewer.");
    }
    const department = strOrNull(input.department);
    if (department && department.length > 120) {
      throw new Error("Department must be 120 characters or fewer.");
    }
    if (!jobUrl && !applyInstructions && !jobDescription) {
      throw new Error(
        "Provide either an application URL, apply instructions/email, or a job description.",
      );
    }

    const now = Date.now();
    const actorDid = trimStr(input.actor_did) || "public:web";
    let entityId = trimStr(input.entity_id);
    const entityCreated = false;
    let hasExistingEntity = false;
    let proposedCompanyName: string | null = null;

    if (entityId) {
      const existingEntity = db
        .select()
        .from(harbourEntities)
        .where(eq(harbourEntities.entity_id, entityId))
        .get();
      if (!existingEntity) {
        throw new Error(`Company not found: ${entityId}`);
      }
      hasExistingEntity = true;
    } else {
      const companyName = trimStr(input.company_name);
      if (!companyName) {
        throw new Error("Select an existing company or enter a company name.");
      }
      if (companyName.length > 120) {
        throw new Error("Company name must be 120 characters or fewer.");
      }
      const baseSlug = slugifyCompanyName(companyName);
      const existingBySlug = db
        .select()
        .from(harbourEntities)
        .where(eq(harbourEntities.entity_slug, baseSlug))
        .get();
      if (existingBySlug) {
        entityId = existingBySlug.entity_id;
        hasExistingEntity = true;
      } else {
        // Do NOT create a live public company row before moderator approval.
        // Keep a deterministic pending-company reference on the pending job
        // and record the proposed company details for moderation review.
        entityId = `pending-company:${baseSlug}`;
        proposedCompanyName = companyName;
      }
    }

    const proposedCompanyHeader = proposedCompanyName
      ? companyWebsite
        ? `[Proposed new company: ${proposedCompanyName} (${companyWebsite})]`
        : `[Proposed new company: ${proposedCompanyName}]`
      : null;
    const finalApplyInstructions = proposedCompanyHeader
      ? applyInstructions
        ? `${proposedCompanyHeader}\n\n${applyInstructions}`
        : proposedCompanyHeader
      : applyInstructions;

    const jobId = crypto.randomUUID();
    const jobRow: HarbourJobRow = {
      job_id: jobId,
      entity_id: entityId,
      job_title: title,
      job_url: jobUrl,
      job_description: jobDescription,
      job_location: jobLocation,
      apply_instructions: finalApplyInstructions,
      workplace_type: strOrNull(input.workplace_type),
      department,
      pdf_r2_key: null,
      job_status: "pending",
      posted_at: now,
      expires_at: null,
      archived_at: null,
    };

    db.insert(harbourJobs).values(jobRow).run();
    if (hasExistingEntity) {
      rebac.grant(
        {
          objectType: "job",
          objectId: jobId,
          relation: "entity",
          subjectType: "entity",
          subjectId: entityId,
        },
        actorDid,
      );
    }
    rebac.grant(
      {
        objectType: "job",
        objectId: jobId,
        relation: "system",
        subjectType: "system",
        subjectId: SYSTEM_ID,
      },
      actorDid,
    );

    if (input.is_non_technical) {
      db.insert(harbourTags)
        .values({ tag_slug: "non-technical", tag_label: "non-technical" })
        .onConflictDoNothing()
        .run();
      db.insert(harbourJobTags)
        .values({ job_id: jobId, tag_slug: "non-technical" })
        .onConflictDoNothing()
        .run();
    }

    const reasonParts: string[] = [];
    if (trimStr(input.via)) reasonParts.push(`via:${trimStr(input.via)}`);
    if (trimStr(input.submitter_contact)) {
      reasonParts.push(`contact:${trimStr(input.submitter_contact)}`);
    }
    writeHarbourAudit(db, {
      actorDid,
      action: "submitPublicJob",
      entityKind: "job",
      entityId: jobId,
      scopeEntityId: hasExistingEntity ? entityId : null,
      reason: reasonParts.length > 0 ? reasonParts.join(" · ") : null,
      after: {
        job_title: jobRow.job_title,
        entity_id: entityId,
        job_status: "pending",
        entity_created: entityCreated,
        ...(proposedCompanyName
          ? {
              proposed_company_name: proposedCompanyName,
              proposed_company_website: companyWebsite,
            }
          : {}),
      },
    });

    return { job: jobRow, entityCreated };
  }

  async function mutate(
    opName: string,
    actorDid: string,
    payload: Record<string, unknown>,
  ): Promise<unknown> {
    if (!(opName in HARBOUR_OPERATIONS)) {
      throw new Error(`Unknown HarbourOrb operation: ${opName}`);
    }
    return callMethod(actorDid, opName, payload);
  }

  return {
    mutate,
    submitPublicJob,
  };
}
