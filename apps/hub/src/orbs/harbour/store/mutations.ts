import { and, desc, eq } from "drizzle-orm";
import { OrbAuthError } from "@harrhy/orbit";
import {
  getHarbourEntityAccessPolicy,
  type RebacStore,
} from "@harrhy/orbit/rebac";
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
  SYSTEM_ID,
  type HarbourCapability,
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
  harbourTags,
  harbourEntityTags,
  harbourJobTags,
  harbourEventTags,
  harbourNewsTags,
  harbourImportedRecords,
  harbourAuditLog,
} = harbourSchema;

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
    before(_ctx, input, existing) {
      return {
        entity_id: input.entity_id,
        entity_slug: input.entity_slug,
        entity_name: input.entity_name,
        entity_kind: input.entity_kind,
        entity_website: sanitizeOptionalHttpUrl(
          strOrNull(input.entity_website),
        ),
        entity_description: strOrNull(input.entity_description),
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
    before(_ctx, input, existing) {
      const entityId = String(input.entity_id);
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
          (input.job_status as HarbourJobState | undefined) ?? defaultStatus;
      } else if (input.job_status !== undefined) {
        base.job_status = input.job_status;
      }
      return base;
    },
    after(ctx, input) {
      const actorDid = String(ctx.principal);
      ctx.rebac?.grant(
        {
          objectType: "job",
          objectId: String(input.job_id),
          relation: "entity",
          subjectType: "entity",
          subjectId: String(input.entity_id),
        },
        actorDid,
      );
      ctx.rebac?.grant(
        {
          objectType: "job",
          objectId: String(input.job_id),
          relation: "system",
          subjectType: "system",
          subjectId: SYSTEM_ID,
        },
        actorDid,
      );
    },
  },
  deleteJob: {
    after(ctx, _input, _result, existing) {
      if (existing) {
        ctx.rebac?.revoke({
          objectType: "job",
          objectId: String(existing.job_id),
          relation: "entity",
          subjectType: "entity",
          subjectId: String(existing.entity_id),
        });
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
      const now = Date.now();
      const verifiedAt =
        typeof input.verified_at === "number" &&
        Number.isFinite(input.verified_at)
          ? input.verified_at
          : now;
      const evidenceJson = strOrNull(input.evidence_json);
      const row = {
        entity_id: input.entity_id,
        related_entity_id: input.related_entity_id,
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
      const relatedEntity = ctx.db
        .select()
        .from(harbourEntities)
        .where(eq(harbourEntities.entity_id, input.related_entity_id))
        .get();
      if (
        relatedEntity &&
        getHarbourEntityAccessPolicy(relatedEntity.entity_kind).manageCompanies
      ) {
        ctx.rebac?.grant(
          {
            objectType: "entity",
            objectId: input.entity_id,
            relation: "parent",
            subjectType: "entity",
            subjectId: input.related_entity_id,
          },
          actorDid,
        );
      }
      writeHarbourAudit(ctx.db, {
        actorDid,
        action: "setEntityRelation",
        entityKind: "relation",
        entityId: `${input.entity_id}:${input.related_entity_id}:${input.relation_kind}`,
        scopeEntityId: input.entity_id,
        after: row,
      });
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
      ctx.db
        .delete(harbourEntityRelations)
        .where(
          and(
            eq(harbourEntityRelations.entity_id, input.entity_id),
            eq(
              harbourEntityRelations.related_entity_id,
              input.related_entity_id,
            ),
            eq(harbourEntityRelations.relation_kind, input.relation_kind),
          ),
        )
        .run();
      const remaining = ctx.db
        .select()
        .from(harbourEntityRelations)
        .where(
          and(
            eq(harbourEntityRelations.entity_id, input.entity_id),
            eq(
              harbourEntityRelations.related_entity_id,
              input.related_entity_id,
            ),
          ),
        )
        .all();
      if (remaining.length === 0) {
        ctx.rebac?.revoke({
          objectType: "entity",
          objectId: input.entity_id,
          relation: "parent",
          subjectType: "entity",
          subjectId: input.related_entity_id,
        });
      }
      writeHarbourAudit(ctx.db, {
        actorDid,
        action: "removeEntityRelation",
        entityKind: "relation",
        entityId: `${input.entity_id}:${input.related_entity_id}:${input.relation_kind}`,
        scopeEntityId: input.entity_id,
      });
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
        scopeEntityId: existing.entity_id,
        reason: input.reason ?? null,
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
      const cleanSlugs = [
        ...new Set(
          input.tagSlugs.map((s) => s.trim().toLowerCase()).filter(Boolean),
        ),
      ];
      for (const slug of cleanSlugs) {
        ctx.db
          .insert(harbourTags)
          .values({ tag_slug: slug, tag_label: slug })
          .onConflictDoNothing()
          .run();
      }
      switch (input.entityKind) {
        case "entity":
          ctx.db
            .delete(harbourEntityTags)
            .where(eq(harbourEntityTags.entity_id, input.entityId))
            .run();
          for (const slug of cleanSlugs) {
            ctx.db
              .insert(harbourEntityTags)
              .values({ entity_id: input.entityId, tag_slug: slug })
              .onConflictDoNothing()
              .run();
          }
          break;
        case "job":
          ctx.db
            .delete(harbourJobTags)
            .where(eq(harbourJobTags.job_id, input.entityId))
            .run();
          for (const slug of cleanSlugs) {
            ctx.db
              .insert(harbourJobTags)
              .values({ job_id: input.entityId, tag_slug: slug })
              .onConflictDoNothing()
              .run();
          }
          break;
        case "event":
          ctx.db
            .delete(harbourEventTags)
            .where(eq(harbourEventTags.event_id, input.entityId))
            .run();
          for (const slug of cleanSlugs) {
            ctx.db
              .insert(harbourEventTags)
              .values({ event_id: input.entityId, tag_slug: slug })
              .onConflictDoNothing()
              .run();
          }
          break;
        case "news":
          ctx.db
            .delete(harbourNewsTags)
            .where(eq(harbourNewsTags.news_id, input.entityId))
            .run();
          for (const slug of cleanSlugs) {
            ctx.db
              .insert(harbourNewsTags)
              .values({ news_id: input.entityId, tag_slug: slug })
              .onConflictDoNothing()
              .run();
          }
          break;
      }
      writeHarbourAudit(ctx.db, {
        actorDid,
        action: "setEntityTags",
        entityKind: input.entityKind,
        entityId: input.entityId,
        scopeEntityId: input.scopeEntityId ?? null,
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
          subjectId: input.subject_did,
        },
        actorDid,
      );
      writeHarbourAudit(ctx.db, {
        actorDid,
        action: "grantRole",
        entityKind: "role",
        entityId: `entity:${input.entity_id}#${input.relation}@${input.subject_did}`,
        scopeEntityId: input.entity_id,
        after: input,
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
        subjectId: input.subject_did,
      });
      writeHarbourAudit(ctx.db, {
        actorDid,
        action: "revokeRole",
        entityKind: "role",
        entityId: `entity:${input.entity_id}#${input.relation}@${input.subject_did}`,
        scopeEntityId: input.entity_id,
        after: input,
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
      const actorDid = String(ctx.principal);
      ctx.rebac?.grant(
        {
          objectType: "system",
          objectId: SYSTEM_ID,
          relation: input.capability,
          subjectType: input.subject_type,
          subjectId: input.subject_id,
          subjectRelation: input.subject_relation,
        },
        actorDid,
      );
      writeHarbourAudit(ctx.db, {
        actorDid,
        action: "grantCapability",
        entityKind: "capability",
        entityId: `system:${SYSTEM_ID}#${input.capability}@${input.subject_type}:${input.subject_id}${input.subject_relation ? `#${input.subject_relation}` : ""}`,
        scopeEntityId:
          input.subject_type === "entity" ? input.subject_id : null,
        after: input,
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
      const actorDid = String(ctx.principal);
      ctx.rebac?.revoke({
        objectType: "system",
        objectId: SYSTEM_ID,
        relation: input.capability,
        subjectType: input.subject_type,
        subjectId: input.subject_id,
        subjectRelation: input.subject_relation,
      });
      writeHarbourAudit(ctx.db, {
        actorDid,
        action: "revokeCapability",
        entityKind: "capability",
        entityId: `system:${SYSTEM_ID}#${input.capability}@${input.subject_type}:${input.subject_id}${input.subject_relation ? `#${input.subject_relation}` : ""}`,
        scopeEntityId:
          input.subject_type === "entity" ? input.subject_id : null,
        after: input,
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
    let entityCreated = false;

    if (entityId) {
      const existingEntity = db
        .select()
        .from(harbourEntities)
        .where(eq(harbourEntities.entity_id, entityId))
        .get();
      if (!existingEntity) {
        throw new Error(`Company not found: ${entityId}`);
      }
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
      } else {
        entityId = `company-${baseSlug}`;
        db.insert(harbourEntities)
          .values({
            entity_id: entityId,
            entity_slug: baseSlug,
            entity_name: companyName,
            entity_kind: "company",
            entity_website: companyWebsite,
            entity_description: null,
            entity_logo_r2_key: null,
            entity_created_at: now,
          })
          .run();
        rebac.grant(
          {
            objectType: "entity",
            objectId: entityId,
            relation: "system",
            subjectType: "system",
            subjectId: SYSTEM_ID,
          },
          actorDid,
        );
        entityCreated = true;
      }
    }

    const jobId = crypto.randomUUID();
    const jobRow: HarbourJobRow = {
      job_id: jobId,
      entity_id: entityId,
      job_title: title,
      job_url: jobUrl,
      job_description: jobDescription,
      job_location: jobLocation,
      apply_instructions: applyInstructions,
      workplace_type: strOrNull(input.workplace_type),
      department,
      pdf_r2_key: null,
      job_status: "pending",
      posted_at: now,
      expires_at: null,
      archived_at: null,
    };

    db.insert(harbourJobs).values(jobRow).run();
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
      scopeEntityId: entityId,
      reason: reasonParts.length > 0 ? reasonParts.join(" · ") : null,
      after: {
        job_title: jobRow.job_title,
        entity_id: entityId,
        job_status: "pending",
        entity_created: entityCreated,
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
    const auditReason = strOrNull(payload.audit_reason);
    const result = await callMethod(actorDid, opName, payload);
    if (auditReason) {
      const latest = db
        .select({
          audit_id: harbourAuditLog.audit_id,
          reason: harbourAuditLog.reason,
        })
        .from(harbourAuditLog)
        .where(
          and(
            eq(harbourAuditLog.actor_did, actorDid),
            eq(harbourAuditLog.action, opName),
          ),
        )
        .orderBy(desc(harbourAuditLog.created_at))
        .limit(1)
        .get();
      if (latest && !latest.reason) {
        db.update(harbourAuditLog)
          .set({ reason: auditReason })
          .where(eq(harbourAuditLog.audit_id, latest.audit_id))
          .run();
      }
    }
    return result;
  }

  return {
    mutate,
    submitPublicJob,
  };
}
