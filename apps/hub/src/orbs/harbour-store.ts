import { and, asc, desc, eq, gte, inArray, isNotNull, or } from "drizzle-orm";
import type { DrizzleSqliteDODatabase } from "drizzle-orm/durable-sqlite";
import {
  defineOrb,
  OrbAuthError,
  OrbRuntime,
  type OrbOperationAuditEvent,
  type OrbRuntimeOptions,
  type OrbStorageInput,
} from "@harrhy/orbit";
import { HARBOUR_REBAC_MODEL, orbitRebacSchema } from "@harrhy/orbit/rebac";
import {
  transitionHarbourJob,
  type HarbourJobEvent,
  type HarbourJobState,
} from "./harbour-job.machine.gen.ts";
import {
  HARBOUR_OPERATIONS,
  type HarbourOperationName,
} from "./harbour-ops.gen.ts";
import { harbourSchema } from "./harbour-schema.gen.ts";

const harbourOrbSchema = {
  ...harbourSchema,
  ...orbitRebacSchema,
};

type HarbourOrbDb = DrizzleSqliteDODatabase<typeof harbourOrbSchema>;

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
  harbourImportSources,
  harbourImportedRecords,
  harbourPartnerPolicies,
  harbourAuditLog,
} = harbourSchema;

export const HARBOUR_ENTITY_KINDS = [
  "company",
  "group",
  "education",
  "partner",
  "person",
  "project",
] as const;

export const HARBOUR_CAPABILITIES = [
  "manage_entities",
  "manage_jobs",
  "manage_events",
  "manage_news",
  "manage_imports",
  "read_analytics",
] as const;

export type HarbourCapability = (typeof HARBOUR_CAPABILITIES)[number];

type HarbourEntityRow = typeof harbourEntities.$inferSelect;
export type HarbourEntityRelationRow =
  typeof harbourEntityRelations.$inferSelect;
export type HarbourJobRow = typeof harbourJobs.$inferSelect;
type HarbourEventRow = typeof harbourEvents.$inferSelect;
type HarbourNewsRow = typeof harbourNewsItems.$inferSelect;
export type HarbourAuditRow = typeof harbourAuditLog.$inferSelect;
export type HarbourPartnerPolicyRow =
  typeof harbourPartnerPolicies.$inferSelect;
export type HarbourImportSourceRow = typeof harbourImportSources.$inferSelect;

export interface HarbourActorCapabilities {
  isSuperadmin: boolean;
  systemCapabilities: HarbourCapability[];
  canManageEntities: boolean;
  canManageJobs: boolean;
  canManageEvents: boolean;
  canManageNews: boolean;
  canManageImports: boolean;
  canReadAnalytics: boolean;
  adminEntityIds: string[];
  moderatorEntityIds: string[];
  managedEntityIds: string[];
}

interface HarbourRoleTuple {
  entity_id: string;
  relation: "admin" | "moderator";
  subject_did: string;
}

interface HarbourCapabilityTuple {
  capability: HarbourCapability;
  subject_type: "did" | "entity";
  subject_id: string;
  subject_relation: string | null;
}

export interface HarbourManageSnapshot {
  capabilities: HarbourActorCapabilities;
  entities: EnrichedHarbourEntity[];
  relations: HarbourEntityRelationRow[];
  jobs: EnrichedHarbourJob[];
  events: EnrichedHarbourEvent[];
  news: EnrichedHarbourNews[];
  importSources: HarbourImportSourceRow[];
  partnerPolicies: HarbourPartnerPolicyRow[];
  roleTuples: HarbourRoleTuple[];
  capabilityTuples: HarbourCapabilityTuple[];
  auditLog: HarbourAuditRow[];
}

export type HarbourFloodMode = "normal" | "throttle" | "paused";
type HarbourTagTargetKind = "entity" | "job" | "event" | "news";

export interface EnrichedHarbourEntity extends HarbourEntityRow {
  affiliations: string[];
  tags: string[];
}

export interface EnrichedHarbourJob extends HarbourJobRow {
  entity_slug: string;
  entity_name: string;
  entity_logo_r2_key: string | null;
  affiliations: string[];
  tags: string[];
}

export interface EnrichedHarbourEvent extends HarbourEventRow {
  organizer_slug: string | null;
  organizer_name: string | null;
  tags: string[];
}

export interface EnrichedHarbourNews extends HarbourNewsRow {
  entity_slug: string | null;
  entity_name: string | null;
  tags: string[];
}

export interface HarbourEntityQuery {
  kind?: string;
  kinds?: readonly string[];
  affiliation?: string;
  relatedSlug?: string;
  tag?: string;
  q?: string;
  limit?: number;
}

export interface HarbourJobQuery {
  affiliation?: string;
  entitySlug?: string;
  tag?: string;
  status?: HarbourJobState | "all";
  q?: string;
  limit?: number;
}

export interface HarbourEventQuery {
  entitySlug?: string;
  affiliation?: string;
  tag?: string;
  upcomingOnly?: boolean;
  limit?: number;
}

export interface HarbourNewsQuery {
  entitySlug?: string;
  affiliation?: string;
  kind?: string;
  tag?: string;
  limit?: number;
}

export interface HarbourStoreOptions {
  bootstrapSuperadminDids?: readonly string[];
  aroundCall?: OrbRuntimeOptions<string>["aroundCall"];
}

const SYSTEM_ID = "harbour";

function clampLimit(limit: number | undefined, fallback = 100): number {
  return Math.max(1, Math.min(500, Math.trunc(limit ?? fallback)));
}

function matchesSearch(
  q: string | undefined,
  fields: Array<string | null>,
): boolean {
  const needle = q?.trim().toLowerCase();
  if (!needle) return true;
  return fields.some((f) => (f ?? "").toLowerCase().includes(needle));
}

function getEntityFloodMode(
  db: HarbourOrbDb,
  entityId: string,
): HarbourFloodMode {
  const rels = db
    .select({ related_entity_id: harbourEntityRelations.related_entity_id })
    .from(harbourEntityRelations)
    .where(eq(harbourEntityRelations.entity_id, entityId))
    .all();
  const candidateIds = [entityId, ...rels.map((r) => r.related_entity_id)];
  const policies = db
    .select()
    .from(harbourPartnerPolicies)
    .where(inArray(harbourPartnerPolicies.partner_entity_id, candidateIds))
    .all();
  if (policies.some((p) => p.flood_mode === "paused")) return "paused";
  if (policies.some((p) => p.flood_mode === "throttle")) return "throttle";
  return "normal";
}

function writeHarbourAudit(
  db: HarbourOrbDb,
  params: {
    actorDid: string;
    action: HarbourOperationName;
    entityKind: string;
    entityId: string;
    scopeEntityId?: string | null;
    reason?: string | null;
    before?: unknown;
    after?: unknown;
  },
): HarbourAuditRow {
  const row: HarbourAuditRow = {
    audit_id: crypto.randomUUID(),
    actor_did: params.actorDid,
    action: params.action,
    entity_kind: params.entityKind,
    entity_id: params.entityId,
    scope_entity_id: params.scopeEntityId ?? null,
    reason: params.reason ?? null,
    before_json:
      params.before !== undefined ? JSON.stringify(params.before) : null,
    after_json:
      params.after !== undefined ? JSON.stringify(params.after) : null,
    created_at: Date.now(),
  };
  db.insert(harbourAuditLog).values(row).run();
  return row;
}

function resolveAuditScopeEntityId(
  event: OrbOperationAuditEvent,
): string | null {
  if (event.scopeType === "entity" && event.scopeId) {
    return event.scopeId;
  }
  const source = event.after ?? event.before;
  if (!source) return null;
  const candidate =
    source.entity_id ?? source.organizer_entity_id ?? source.partner_entity_id;
  return typeof candidate === "string" && candidate.length > 0
    ? candidate
    : null;
}

function strOrNull(val: unknown): string | null {
  return typeof val === "string" ? val : null;
}

function trimStr(val: unknown): string {
  return typeof val === "string" ? val.trim() : "";
}

function isCapability(value: string): value is HarbourCapability {
  return (HARBOUR_CAPABILITIES as readonly string[]).includes(value);
}

/**
 * Canonical `HarbourOrb` defined via `@harrhy/orbit`'s `defineOrb(...)`.
 *
 * - All CRUD operations in `HARBOUR_OPERATIONS` are auto-synthesized with Lean-verified
 *   Zanzibar ReBAC guards, `lockedCols` enforcement (`jobs.job_status`), append-only audit
 *   logging, and view invalidation.
 * - Multi-table / state-machine / delegation operations (`setEntityRelation`,
 *   `removeEntityRelation`, `moderateJob`, `setEntityTags`, `recordImportRun`,
 *   `grantRole`, `revokeRole`, `grantCapability`, `revokeCapability`) are wrapped with
 *   the same Lean-verified Zanzibar guards automatically.
 */
const harbourOrb = defineOrb({
  id: "harbour",
  schema: harbourOrbSchema,
  rebac: HARBOUR_REBAC_MODEL,
  systemId: SYSTEM_ID,
  operations: HARBOUR_OPERATIONS,
  onAudit(ctx, event) {
    writeHarbourAudit(ctx.db, {
      actorDid: event.actorDid,
      action: event.action as HarbourOperationName,
      entityKind: event.entityKind,
      entityId: event.entityId,
      scopeEntityId: resolveAuditScopeEntityId(event),
      before: event.before,
      after: event.after,
    });
  },
  hooks: {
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
          entity_website: strOrNull(input.entity_website),
          entity_description: strOrNull(input.entity_description),
          entity_logo_r2_key: strOrNull(input.entity_logo_r2_key),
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
        const entityId = String(input.entity_id);
        const flood = getEntityFloodMode(ctx.db, entityId);
        const defaultStatus: HarbourJobState =
          flood === "normal" ? "published" : "pending";
        const base: Record<string, unknown> = {
          job_id: input.job_id,
          entity_id: entityId,
          job_title: input.job_title,
          job_url: strOrNull(input.job_url),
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
          event_url: strOrNull(input.event_url),
          cover_r2_key: strOrNull(input.cover_r2_key),
          icon_r2_key: strOrNull(input.icon_r2_key),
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
          news_url: strOrNull(input.news_url),
          cover_r2_key: strOrNull(input.cover_r2_key),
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
    upsertImportSource: {
      prepare(_ctx, input) {
        return {
          source_id: input.source_id,
          adapter: input.adapter,
          entity_id: strOrNull(input.entity_id),
          config_json: input.config_json,
          enabled: typeof input.enabled === "number" ? input.enabled : 1,
          last_run_at: null,
          last_status: null,
          last_error: null,
        };
      },
      before(_ctx, input, existing) {
        if (!existing) return input;
        return {
          source_id: input.source_id,
          adapter: input.adapter,
          entity_id: input.entity_id,
          config_json: input.config_json,
          enabled: input.enabled,
        };
      },
    },
    setPartnerPolicy: {
      before(ctx, input) {
        return {
          partner_entity_id: input.partner_entity_id,
          flood_mode: input.flood_mode,
          updated_at: Date.now(),
          updated_by: String(ctx.principal),
        };
      },
    },
  },
  views: {
    entities: (db) => db.select().from(harbourEntities).all(),
    directory: (db) => db.select().from(harbourEntities).all(),
    jobs: (db) => db.select().from(harbourJobs).all(),
    events: (db) => db.select().from(harbourEvents).all(),
    news: (db) => db.select().from(harbourNewsItems).all(),
    tags: (db) => db.select().from(harbourTags).all(),
    imports: (db) => db.select().from(harbourImportSources).all(),
    policies: (db) => db.select().from(harbourPartnerPolicies).all(),
    roles: () => [],
  },
  methods: {
    setEntityRelation: {
      run(
        ctx,
        input: {
          entity_id: string;
          related_entity_id: string;
          relation_kind: string;
        },
      ): void {
        const actorDid = String(ctx.principal);
        const now = Date.now();
        const row = {
          entity_id: input.entity_id,
          related_entity_id: input.related_entity_id,
          relation_kind: input.relation_kind,
          verified_at: now,
          verified_by: actorDid,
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
            set: { verified_at: now, verified_by: actorDid },
          })
          .run();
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
        ctx,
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
        ctx,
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
        ctx,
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

    recordImportRun: {
      run(
        ctx,
        input: {
          source_id: string;
          status: string;
          error?: string | null;
          jobs?: Array<{
            external_id: string;
            entity_id: string;
            job_title: string;
            job_url?: string | null;
            workplace_type?: string | null;
            department?: string | null;
            content_hash?: string | null;
          }>;
        },
      ): {
        inserted: number;
        updated: number;
        skippedBlockedOrRejected: number;
      } {
        const actorDid = String(ctx.principal);
        const now = Date.now();
        ctx.db
          .update(harbourImportSources)
          .set({
            last_run_at: now,
            last_status: input.status,
            last_error: input.error ?? null,
          })
          .where(eq(harbourImportSources.source_id, input.source_id))
          .run();

        let inserted = 0;
        let updated = 0;
        let skippedBlockedOrRejected = 0;

        for (const item of input.jobs ?? []) {
          const rec = ctx.db
            .select()
            .from(harbourImportedRecords)
            .where(
              and(
                eq(harbourImportedRecords.source_id, input.source_id),
                eq(harbourImportedRecords.external_id, item.external_id),
              ),
            )
            .get();
          if (
            rec &&
            (rec.import_state === "blocked" || rec.import_state === "rejected")
          ) {
            ctx.db
              .update(harbourImportedRecords)
              .set({ last_seen_at: now })
              .where(
                and(
                  eq(harbourImportedRecords.source_id, input.source_id),
                  eq(harbourImportedRecords.external_id, item.external_id),
                ),
              )
              .run();
            skippedBlockedOrRejected += 1;
            continue;
          }

          if (rec) {
            const existingJob = ctx.db
              .select()
              .from(harbourJobs)
              .where(eq(harbourJobs.job_id, rec.entity_id))
              .get();
            if (existingJob) {
              const nextState = transitionHarbourJob(
                existingJob.job_status as HarbourJobState,
                "scraper_seen",
              );
              ctx.db
                .update(harbourJobs)
                .set({
                  job_title: item.job_title.trim(),
                  job_url: item.job_url ?? existingJob.job_url,
                  workplace_type:
                    item.workplace_type ?? existingJob.workplace_type,
                  department: item.department ?? existingJob.department,
                  job_status: nextState ?? existingJob.job_status,
                })
                .where(eq(harbourJobs.job_id, existingJob.job_id))
                .run();
              updated += 1;
            }
            ctx.db
              .update(harbourImportedRecords)
              .set({
                content_hash: item.content_hash ?? rec.content_hash,
                last_seen_at: now,
              })
              .where(
                and(
                  eq(harbourImportedRecords.source_id, input.source_id),
                  eq(harbourImportedRecords.external_id, item.external_id),
                ),
              )
              .run();
          } else {
            const flood = getEntityFloodMode(ctx.db, item.entity_id);
            const initialStatus: HarbourJobState =
              flood === "normal" ? "published" : "pending";
            const jobId = crypto.randomUUID();
            ctx.db
              .insert(harbourJobs)
              .values({
                job_id: jobId,
                entity_id: item.entity_id,
                job_title: item.job_title.trim(),
                job_url: item.job_url ?? null,
                workplace_type: item.workplace_type ?? null,
                department: item.department ?? null,
                pdf_r2_key: null,
                job_status: initialStatus,
                posted_at: now,
                expires_at: null,
                archived_at: null,
              })
              .run();
            ctx.rebac?.grant(
              {
                objectType: "job",
                objectId: jobId,
                relation: "entity",
                subjectType: "entity",
                subjectId: item.entity_id,
              },
              actorDid,
            );
            ctx.rebac?.grant(
              {
                objectType: "job",
                objectId: jobId,
                relation: "system",
                subjectType: "system",
                subjectId: SYSTEM_ID,
              },
              actorDid,
            );
            ctx.db
              .insert(harbourImportedRecords)
              .values({
                source_id: input.source_id,
                external_id: item.external_id,
                entity_kind: "job",
                entity_id: jobId,
                import_state: "active",
                content_hash: item.content_hash ?? null,
                last_seen_at: now,
              })
              .run();
            inserted += 1;
          }
        }

        const result = { inserted, updated, skippedBlockedOrRejected };
        writeHarbourAudit(ctx.db, {
          actorDid,
          action: "recordImportRun",
          entityKind: "import_source",
          entityId: input.source_id,
          after: { status: input.status, ...result },
        });
        return result;
      },
    },

    grantRole: {
      run(
        ctx,
        input: {
          entity_id: string;
          relation: "admin" | "moderator";
          subject_did: string;
        },
      ): void {
        const actorDid = String(ctx.principal);
        if (
          input.relation === "admin" &&
          !ctx.rebac?.check("did", actorDid, "superadmin", "system", SYSTEM_ID)
        ) {
          throw new OrbAuthError(
            `Forbidden: only superadmin may grant entity#admin on ${input.entity_id}`,
          );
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
        ctx,
        input: {
          entity_id: string;
          relation: "admin" | "moderator";
          subject_did: string;
        },
      ): void {
        const actorDid = String(ctx.principal);
        if (
          input.relation === "admin" &&
          !ctx.rebac?.check("did", actorDid, "superadmin", "system", SYSTEM_ID)
        ) {
          throw new OrbAuthError(
            `Forbidden: only superadmin may revoke entity#admin on ${input.entity_id}`,
          );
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
        ctx,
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
        ctx,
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
  },
});

export async function createHarbourStore(
  storage: OrbStorageInput,
  options?: HarbourStoreOptions,
) {
  const runtime = new OrbRuntime(storage, harbourOrb, {
    aroundCall: options?.aroundCall,
  });
  await runtime.ensureMigrated();
  const db = runtime.db;
  const rebac = runtime.rebac!;

  for (const did of options?.bootstrapSuperadminDids ?? []) {
    if (!did.trim()) continue;
    rebac.grant(
      {
        objectType: "system",
        objectId: SYSTEM_ID,
        relation: "superadmin",
        subjectType: "did",
        subjectId: did.trim(),
      },
      "bootstrap",
    );
  }

  function loadEntityMaps() {
    const entities = db
      .select()
      .from(harbourEntities)
      .orderBy(asc(harbourEntities.entity_name))
      .all();
    const entityById = new Map(entities.map((e) => [e.entity_id, e]));
    const entityBySlug = new Map(entities.map((e) => [e.entity_slug, e]));
    const relations = db.select().from(harbourEntityRelations).all();
    const affSlugsByEntityId = new Map<string, string[]>();
    for (const r of relations) {
      const target = entityById.get(r.related_entity_id);
      if (!target) continue;
      const list = affSlugsByEntityId.get(r.entity_id) ?? [];
      if (!list.includes(target.entity_slug)) list.push(target.entity_slug);
      affSlugsByEntityId.set(r.entity_id, list);
    }
    return { entities, entityById, entityBySlug, affSlugsByEntityId };
  }

  function queryEntities(
    filters: HarbourEntityQuery = {},
  ): EnrichedHarbourEntity[] {
    const { entities, affSlugsByEntityId } = loadEntityMaps();
    const tagRows = db.select().from(harbourEntityTags).all();
    const tagsByEntity = new Map<string, string[]>();
    for (const r of tagRows) {
      const list = tagsByEntity.get(r.entity_id) ?? [];
      list.push(r.tag_slug);
      tagsByEntity.set(r.entity_id, list);
    }
    const wantKind = filters.kind?.trim().toLowerCase();
    const wantKinds = filters.kinds
      ? new Set(filters.kinds.map((k) => k.trim().toLowerCase()))
      : null;
    const wantAff = (filters.affiliation ?? filters.relatedSlug)
      ?.trim()
      .toLowerCase();
    const wantTag = filters.tag?.trim().toLowerCase();
    const limit = clampLimit(filters.limit);

    return entities
      .map((e) => ({
        ...e,
        affiliations: affSlugsByEntityId.get(e.entity_id) ?? [],
        tags: tagsByEntity.get(e.entity_id) ?? [],
      }))
      .filter((e) => {
        if (wantKind && e.entity_kind !== wantKind) return false;
        if (wantKinds && !wantKinds.has(e.entity_kind)) return false;
        if (wantAff && !e.affiliations.includes(wantAff)) return false;
        if (wantTag && !e.tags.includes(wantTag)) return false;
        return matchesSearch(filters.q, [
          e.entity_name,
          e.entity_slug,
          e.entity_description,
        ]);
      })
      .slice(0, limit);
  }

  function queryJobs(filters: HarbourJobQuery = {}): EnrichedHarbourJob[] {
    const { entityById, affSlugsByEntityId } = loadEntityMaps();
    const tagRows = db.select().from(harbourJobTags).all();
    const tagsByJob = new Map<string, string[]>();
    for (const r of tagRows) {
      const list = tagsByJob.get(r.job_id) ?? [];
      list.push(r.tag_slug);
      tagsByJob.set(r.job_id, list);
    }
    const wantStatus = filters.status?.trim() || "published";
    const wantAff = filters.affiliation?.trim().toLowerCase();
    const wantEntitySlug = filters.entitySlug?.trim().toLowerCase();
    const wantTag = filters.tag?.trim().toLowerCase();
    const limit = clampLimit(filters.limit);

    const rows =
      wantStatus === "all"
        ? db
            .select()
            .from(harbourJobs)
            .orderBy(desc(harbourJobs.posted_at))
            .all()
        : db
            .select()
            .from(harbourJobs)
            .where(eq(harbourJobs.job_status, wantStatus))
            .orderBy(desc(harbourJobs.posted_at))
            .all();

    return rows
      .map((j) => {
        const entity = entityById.get(j.entity_id);
        return {
          ...j,
          entity_slug: entity?.entity_slug ?? "",
          entity_name: entity?.entity_name ?? "",
          entity_logo_r2_key: entity?.entity_logo_r2_key ?? null,
          affiliations: affSlugsByEntityId.get(j.entity_id) ?? [],
          tags: tagsByJob.get(j.job_id) ?? [],
        };
      })
      .filter((j) => {
        if (wantAff && !j.affiliations.includes(wantAff)) return false;
        if (wantEntitySlug && j.entity_slug !== wantEntitySlug) return false;
        if (wantTag && !j.tags.includes(wantTag)) return false;
        return matchesSearch(filters.q, [
          j.job_title,
          j.entity_name,
          j.department,
          j.workplace_type,
        ]);
      })
      .slice(0, limit);
  }

  function queryEvents(
    filters: HarbourEventQuery = {},
  ): EnrichedHarbourEvent[] {
    const { entityById, affSlugsByEntityId } = loadEntityMaps();
    const tagRows = db.select().from(harbourEventTags).all();
    const tagsByEvent = new Map<string, string[]>();
    for (const r of tagRows) {
      const list = tagsByEvent.get(r.event_id) ?? [];
      list.push(r.tag_slug);
      tagsByEvent.set(r.event_id, list);
    }
    const wantAff = filters.affiliation?.trim().toLowerCase();
    const wantEntitySlug = filters.entitySlug?.trim().toLowerCase();
    const wantTag = filters.tag?.trim().toLowerCase();
    const limit = clampLimit(filters.limit);
    const now = Date.now();

    const rows = filters.upcomingOnly
      ? db
          .select()
          .from(harbourEvents)
          .where(
            and(
              eq(harbourEvents.event_status, "published"),
              or(
                gte(harbourEvents.starts_at, now),
                isNotNull(harbourEvents.recurrence_rule),
              ),
            ),
          )
          .orderBy(asc(harbourEvents.starts_at))
          .all()
      : db
          .select()
          .from(harbourEvents)
          .where(eq(harbourEvents.event_status, "published"))
          .orderBy(desc(harbourEvents.starts_at))
          .all();

    return rows
      .map((e) => {
        const entity = e.organizer_entity_id
          ? entityById.get(e.organizer_entity_id)
          : undefined;
        return {
          ...e,
          organizer_slug: entity?.entity_slug ?? null,
          organizer_name: e.organizer_name ?? entity?.entity_name ?? null,
          icon_r2_key: e.icon_r2_key ?? entity?.entity_logo_r2_key ?? null,
          tags: tagsByEvent.get(e.event_id) ?? [],
        };
      })
      .filter((e) => {
        if (wantEntitySlug && e.organizer_slug !== wantEntitySlug) return false;
        if (
          wantAff &&
          (!e.organizer_entity_id ||
            !(affSlugsByEntityId.get(e.organizer_entity_id) ?? []).includes(
              wantAff,
            ))
        ) {
          return false;
        }
        if (wantTag && !e.tags.includes(wantTag)) return false;
        return true;
      })
      .slice(0, limit);
  }

  function queryNews(filters: HarbourNewsQuery = {}): EnrichedHarbourNews[] {
    const { entityById, affSlugsByEntityId } = loadEntityMaps();
    const tagRows = db.select().from(harbourNewsTags).all();
    const tagsByNews = new Map<string, string[]>();
    for (const r of tagRows) {
      const list = tagsByNews.get(r.news_id) ?? [];
      list.push(r.tag_slug);
      tagsByNews.set(r.news_id, list);
    }
    const wantAff = filters.affiliation?.trim().toLowerCase();
    const wantEntitySlug = filters.entitySlug?.trim().toLowerCase();
    const wantKind = filters.kind?.trim().toLowerCase();
    const wantTag = filters.tag?.trim().toLowerCase();
    const limit = clampLimit(filters.limit);

    return db
      .select()
      .from(harbourNewsItems)
      .where(eq(harbourNewsItems.news_status, "published"))
      .orderBy(desc(harbourNewsItems.published_at))
      .all()
      .map((n) => {
        const entity = n.entity_id ? entityById.get(n.entity_id) : undefined;
        return {
          ...n,
          entity_slug: entity?.entity_slug ?? null,
          entity_name: entity?.entity_name ?? null,
          tags: tagsByNews.get(n.news_id) ?? [],
        };
      })
      .filter((n) => {
        if (wantEntitySlug && n.entity_slug !== wantEntitySlug) return false;
        if (wantKind && n.news_kind !== wantKind) return false;
        if (
          wantAff &&
          (!n.entity_id ||
            !(affSlugsByEntityId.get(n.entity_id) ?? []).includes(wantAff))
        ) {
          return false;
        }
        if (wantTag && !n.tags.includes(wantTag)) return false;
        return true;
      })
      .slice(0, limit);
  }

  function queryAuditLog(params: {
    actorDid: string;
    limit?: number;
  }): HarbourAuditRow[] {
    const limit = clampLimit(params.limit, 100);
    const isSuperadmin = rebac.check(
      "did",
      params.actorDid,
      "superadmin",
      "system",
      SYSTEM_ID,
    );
    const rows = db
      .select()
      .from(harbourAuditLog)
      .orderBy(desc(harbourAuditLog.created_at))
      .limit(isSuperadmin ? limit : limit * 4)
      .all();
    if (isSuperadmin) return rows.slice(0, limit);
    return rows
      .filter(
        (r) =>
          r.scope_entity_id !== null &&
          rebac.check(
            "did",
            params.actorDid,
            "moderator",
            "entity",
            r.scope_entity_id,
          ),
      )
      .slice(0, limit);
  }

  function getActorCapabilities(actorDid: string): HarbourActorCapabilities {
    const isSuperadmin = rebac.check(
      "did",
      actorDid,
      "superadmin",
      "system",
      SYSTEM_ID,
    );
    const systemCapabilities = HARBOUR_CAPABILITIES.filter(
      (cap) =>
        isSuperadmin || rebac.check("did", actorDid, cap, "system", SYSTEM_ID),
    );
    const capSet = new Set<HarbourCapability>(systemCapabilities);

    const entities = db
      .select({ entity_id: harbourEntities.entity_id })
      .from(harbourEntities)
      .orderBy(asc(harbourEntities.entity_name))
      .all();

    const adminEntityIds: string[] = [];
    const moderatorEntityIds: string[] = [];
    const managedSet = new Set<string>();

    for (const { entity_id } of entities) {
      const isAdmin =
        isSuperadmin ||
        rebac.check("did", actorDid, "admin", "entity", entity_id);
      const isMod =
        isAdmin ||
        rebac.check("did", actorDid, "moderator", "entity", entity_id);
      if (isAdmin) {
        adminEntityIds.push(entity_id);
        managedSet.add(entity_id);
      }
      if (isMod) {
        moderatorEntityIds.push(entity_id);
        managedSet.add(entity_id);
      }
    }

    return {
      isSuperadmin,
      systemCapabilities,
      canManageEntities: capSet.has("manage_entities"),
      canManageJobs: capSet.has("manage_jobs"),
      canManageEvents: capSet.has("manage_events"),
      canManageNews: capSet.has("manage_news"),
      canManageImports: capSet.has("manage_imports"),
      canReadAnalytics: capSet.has("read_analytics"),
      adminEntityIds,
      moderatorEntityIds,
      managedEntityIds: Array.from(managedSet),
    };
  }

  function queryPartnerPolicies(): HarbourPartnerPolicyRow[] {
    return db
      .select()
      .from(harbourPartnerPolicies)
      .orderBy(asc(harbourPartnerPolicies.partner_entity_id))
      .all();
  }

  function queryImportSources(): HarbourImportSourceRow[] {
    return db
      .select()
      .from(harbourImportSources)
      .orderBy(asc(harbourImportSources.source_id))
      .all();
  }

  function queryEntityRelations(): HarbourEntityRelationRow[] {
    return db
      .select()
      .from(harbourEntityRelations)
      .orderBy(
        asc(harbourEntityRelations.related_entity_id),
        asc(harbourEntityRelations.entity_id),
      )
      .all();
  }

  function queryManageSnapshot(actorDid: string): HarbourManageSnapshot {
    const capabilities = getActorCapabilities(actorDid);
    const hasAnyAccess =
      capabilities.isSuperadmin ||
      capabilities.systemCapabilities.length > 0 ||
      capabilities.managedEntityIds.length > 0;
    if (!hasAnyAccess) {
      return {
        capabilities,
        entities: [],
        relations: [],
        jobs: [],
        events: [],
        news: [],
        importSources: [],
        partnerPolicies: [],
        roleTuples: [],
        capabilityTuples: [],
        auditLog: [],
      };
    }

    const managedSet = new Set(capabilities.managedEntityIds);
    const adminSet = new Set(capabilities.adminEntityIds);

    const allEntities = queryEntities({ limit: 500 });
    const entities = capabilities.canManageEntities
      ? allEntities
      : allEntities.filter((e) => managedSet.has(e.entity_id));

    const allRelations = queryEntityRelations();
    const relations = capabilities.canManageEntities
      ? allRelations
      : allRelations.filter(
          (r) =>
            managedSet.has(r.entity_id) || adminSet.has(r.related_entity_id),
        );

    const allJobs = queryJobs({ status: "all", limit: 500 });
    const jobs = capabilities.canManageJobs
      ? allJobs
      : allJobs.filter((job) => managedSet.has(job.entity_id));

    const allEvents = queryEvents({ limit: 500 });
    const events = capabilities.canManageEvents
      ? allEvents
      : allEvents.filter(
          (ev) =>
            ev.organizer_entity_id !== null &&
            managedSet.has(ev.organizer_entity_id),
        );

    const allNews = queryNews({ limit: 500 });
    const news = capabilities.canManageNews
      ? allNews
      : allNews.filter(
          (n) => n.entity_id !== null && managedSet.has(n.entity_id),
        );

    const importSources = capabilities.canManageImports
      ? queryImportSources()
      : [];

    const allPolicies = queryPartnerPolicies();
    const partnerPolicies = capabilities.isSuperadmin
      ? allPolicies
      : allPolicies.filter((p) => adminSet.has(p.partner_entity_id));

    const allTuples = db.select().from(orbitRebacSchema.orbitTuples).all();
    const roleTuples: HarbourRoleTuple[] = allTuples
      .filter(
        (t) =>
          t.object_type === "entity" &&
          t.subject_type === "did" &&
          (t.relation === "admin" || t.relation === "moderator") &&
          (capabilities.isSuperadmin || adminSet.has(t.object_id)),
      )
      .map((t) => ({
        entity_id: t.object_id,
        relation: t.relation as "admin" | "moderator",
        subject_did: t.subject_id,
      }));

    const capabilityTuples: HarbourCapabilityTuple[] = capabilities.isSuperadmin
      ? allTuples
          .filter(
            (t) =>
              t.object_type === "system" &&
              t.object_id === SYSTEM_ID &&
              isCapability(t.relation) &&
              (t.subject_type === "did" || t.subject_type === "entity"),
          )
          .map((t) => ({
            capability: t.relation as HarbourCapability,
            subject_type: t.subject_type as "did" | "entity",
            subject_id: t.subject_id,
            subject_relation: t.subject_relation || null,
          }))
      : [];

    const auditLog = queryAuditLog({ actorDid, limit: 100 });

    return {
      capabilities,
      entities,
      relations,
      jobs,
      events,
      news,
      importSources,
      partnerPolicies,
      roleTuples,
      capabilityTuples,
      auditLog,
    };
  }

  function mutate(
    opName: string,
    actorDid: string,
    payload: Record<string, unknown>,
  ): Promise<unknown> {
    if (!(opName in HARBOUR_OPERATIONS)) {
      return Promise.reject(
        new Error(`Unknown HarbourOrb operation: ${opName}`),
      );
    }
    return runtime.callMethod(actorDid, opName, payload);
  }

  return {
    runtime,
    rebac,
    mutate,
    queryEntities,
    queryEntityRelations,
    queryJobs,
    queryEvents,
    queryNews,
    queryAuditLog,
    getActorCapabilities,
    queryPartnerPolicies,
    queryImportSources,
    queryManageSnapshot,
  };
}

export type HarbourStore = Awaited<ReturnType<typeof createHarbourStore>>;
