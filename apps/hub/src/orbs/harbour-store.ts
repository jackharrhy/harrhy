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
  harbourOrganizations,
  harbourOrganizationAffiliations,
  harbourPeople,
  harbourProjects,
  harbourJobs,
  harbourEvents,
  harbourNewsItems,
  harbourTags,
  harbourOrgTags,
  harbourJobTags,
  harbourEventTags,
  harbourNewsTags,
  harbourImportSources,
  harbourImportedRecords,
  harbourPartnerPolicies,
  harbourAuditLog,
} = harbourSchema;

type HarbourOrganizationRow = typeof harbourOrganizations.$inferSelect;
export type HarbourPersonRow = typeof harbourPeople.$inferSelect;
export type HarbourProjectRow = typeof harbourProjects.$inferSelect;
export type HarbourJobRow = typeof harbourJobs.$inferSelect;
type HarbourEventRow = typeof harbourEvents.$inferSelect;
type HarbourNewsRow = typeof harbourNewsItems.$inferSelect;
export type HarbourAuditRow = typeof harbourAuditLog.$inferSelect;
export type HarbourPartnerPolicyRow =
  typeof harbourPartnerPolicies.$inferSelect;
export type HarbourImportSourceRow = typeof harbourImportSources.$inferSelect;
export type HarbourAffiliationRow =
  typeof harbourOrganizationAffiliations.$inferSelect;

export interface HarbourActorCapabilities {
  isSuperadmin: boolean;
  adminOrgIds: string[];
  moderatorOrgIds: string[];
  managedOrgIds: string[];
}

export interface HarbourManageSnapshot {
  capabilities: HarbourActorCapabilities;
  organizations: EnrichedHarbourOrg[];
  affiliations: HarbourAffiliationRow[];
  jobs: EnrichedHarbourJob[];
  events: EnrichedHarbourEvent[];
  news: EnrichedHarbourNews[];
  importSources: HarbourImportSourceRow[];
  partnerPolicies: HarbourPartnerPolicyRow[];
  auditLog: HarbourAuditRow[];
}

export type HarbourFloodMode = "normal" | "throttle" | "paused";
type HarbourEntityTagKind = "org" | "job" | "event" | "news";

export interface EnrichedHarbourJob extends HarbourJobRow {
  org_slug: string;
  org_name: string;
  org_logo_r2_key: string | null;
  affiliations: string[];
  tags: string[];
}

export interface EnrichedHarbourOrg extends HarbourOrganizationRow {
  affiliations: string[];
  tags: string[];
}

export interface EnrichedHarbourEvent extends HarbourEventRow {
  organizer_slug: string | null;
  organizer_name: string | null;
  tags: string[];
}

export interface EnrichedHarbourNews extends HarbourNewsRow {
  org_slug: string | null;
  org_name: string | null;
  tags: string[];
}

export interface HarbourJobQuery {
  affiliation?: string;
  orgSlug?: string;
  tag?: string;
  status?: HarbourJobState | "all";
  q?: string;
  limit?: number;
}

export interface HarbourOrgQuery {
  kind?: string;
  affiliation?: string;
  tag?: string;
  q?: string;
  limit?: number;
}

export interface HarbourEventQuery {
  orgSlug?: string;
  affiliation?: string;
  tag?: string;
  upcomingOnly?: boolean;
  limit?: number;
}

export interface HarbourNewsQuery {
  orgSlug?: string;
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

function getOrgFloodMode(db: HarbourOrbDb, orgId: string): HarbourFloodMode {
  const affs = db
    .select({ parent_org_id: harbourOrganizationAffiliations.parent_org_id })
    .from(harbourOrganizationAffiliations)
    .where(eq(harbourOrganizationAffiliations.org_id, orgId))
    .all();
  const candidateOrgIds = [orgId, ...affs.map((a) => a.parent_org_id)];
  const policies = db
    .select()
    .from(harbourPartnerPolicies)
    .where(inArray(harbourPartnerPolicies.partner_org_id, candidateOrgIds))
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
    scopeOrgId?: string | null;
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
    scope_org_id: params.scopeOrgId ?? null,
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

function resolveAuditScopeOrgId(event: OrbOperationAuditEvent): string | null {
  if (event.scopeType === "org" && event.scopeId) {
    return event.scopeId;
  }
  const source = event.after ?? event.before;
  if (!source) return null;
  const candidate =
    source.org_id ?? source.organizer_org_id ?? source.partner_org_id;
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

/**
 * Canonical `HarbourOrb` defined via `@harrhy/orbit`'s `defineOrb(...)`.
 *
 * - All 15 CRUD operations in `HARBOUR_OPERATIONS` are auto-synthesized with Lean-verified
 *   Zanzibar ReBAC guards, `lockedCols` enforcement (`jobs.job_status`), append-only audit
 *   logging, and view invalidation.
 * - The 7 multi-table / state-machine / delegation operations (`setAffiliation`,
 *   `removeAffiliation`, `moderateJob`, `setEntityTags`, `recordImportRun`, `grantRole`,
 *   `revokeRole`) are wrapped with the same Lean-verified Zanzibar guards automatically.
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
      scopeOrgId: resolveAuditScopeOrgId(event),
      before: event.before,
      after: event.after,
    });
  },
  hooks: {
    upsertOrganization: {
      prepare(_ctx, input) {
        const slug = trimStr(input.org_slug).toLowerCase();
        const orgId = trimStr(input.org_id) || `org-${slug}`;
        return {
          ...input,
          org_id: orgId,
          org_slug: slug,
          org_name: trimStr(input.org_name),
        };
      },
      before(_ctx, input, existing) {
        return {
          org_id: input.org_id,
          org_slug: input.org_slug,
          org_name: input.org_name,
          org_kind: input.org_kind,
          org_website: strOrNull(input.org_website),
          org_description: strOrNull(input.org_description),
          org_logo_r2_key: strOrNull(input.org_logo_r2_key),
          org_created_at:
            (existing?.org_created_at as number | undefined) ?? Date.now(),
        };
      },
      after(ctx, input) {
        ctx.rebac?.grant(
          {
            objectType: "org",
            objectId: String(input.org_id),
            relation: "system",
            subjectType: "system",
            subjectId: SYSTEM_ID,
          },
          String(ctx.principal),
        );
      },
    },
    upsertPerson: {
      prepare(_ctx, input) {
        const slug = trimStr(input.person_slug).toLowerCase();
        return {
          person_id: trimStr(input.person_id) || `person-${slug}`,
          person_slug: slug,
          person_name: trimStr(input.person_name),
          person_bio: strOrNull(input.person_bio),
          person_website: strOrNull(input.person_website),
        };
      },
    },
    upsertProject: {
      prepare(_ctx, input) {
        const slug = trimStr(input.project_slug).toLowerCase();
        return {
          project_id: trimStr(input.project_id) || `project-${slug}`,
          project_slug: slug,
          project_name: trimStr(input.project_name),
          project_url: strOrNull(input.project_url),
          project_description: strOrNull(input.project_description),
          org_id: strOrNull(input.org_id),
          person_id: strOrNull(input.person_id),
        };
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
        const orgId = String(input.org_id);
        const flood = getOrgFloodMode(ctx.db, orgId);
        const defaultStatus: HarbourJobState =
          flood === "normal" ? "published" : "pending";
        const base: Record<string, unknown> = {
          job_id: input.job_id,
          org_id: orgId,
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
        ctx.rebac?.grant(
          {
            objectType: "job",
            objectId: String(input.job_id),
            relation: "org",
            subjectType: "org",
            subjectId: String(input.org_id),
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
            relation: "org",
            subjectType: "org",
            subjectId: String(existing.org_id),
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
          organizer_org_id: strOrNull(input.organizer_org_id),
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
          org_id: strOrNull(input.org_id),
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
          org_id: input.scopeOrgId ?? input.org_id ?? null,
        };
      },
    },
    upsertImportSource: {
      prepare(_ctx, input) {
        return {
          source_id: input.source_id,
          adapter: input.adapter,
          org_id: strOrNull(input.org_id),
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
          org_id: input.org_id,
          config_json: input.config_json,
          enabled: input.enabled,
        };
      },
    },
    setPartnerPolicy: {
      before(ctx, input) {
        return {
          partner_org_id: input.partner_org_id,
          flood_mode: input.flood_mode,
          updated_at: Date.now(),
          updated_by: String(ctx.principal),
        };
      },
    },
  },
  views: {
    organizations: (db) => db.select().from(harbourOrganizations).all(),
    directory: (db) => db.select().from(harbourOrganizations).all(),
    people: (db) => db.select().from(harbourPeople).all(),
    projects: (db) => db.select().from(harbourProjects).all(),
    jobs: (db) => db.select().from(harbourJobs).all(),
    events: (db) => db.select().from(harbourEvents).all(),
    news: (db) => db.select().from(harbourNewsItems).all(),
    tags: (db) => db.select().from(harbourTags).all(),
    imports: (db) => db.select().from(harbourImportSources).all(),
    policies: (db) => db.select().from(harbourPartnerPolicies).all(),
    roles: () => [],
  },
  methods: {
    setAffiliation: {
      run(
        ctx,
        input: {
          org_id: string;
          parent_org_id: string;
          affiliation_kind: string;
        },
      ): void {
        const actorDid = String(ctx.principal);
        const now = Date.now();
        const row = {
          org_id: input.org_id,
          parent_org_id: input.parent_org_id,
          affiliation_kind: input.affiliation_kind,
          verified_at: now,
          verified_by: actorDid,
        };
        ctx.db
          .insert(harbourOrganizationAffiliations)
          .values(row)
          .onConflictDoUpdate({
            target: [
              harbourOrganizationAffiliations.org_id,
              harbourOrganizationAffiliations.parent_org_id,
              harbourOrganizationAffiliations.affiliation_kind,
            ],
            set: { verified_at: now, verified_by: actorDid },
          })
          .run();
        ctx.rebac?.grant(
          {
            objectType: "org",
            objectId: input.org_id,
            relation: "parent",
            subjectType: "org",
            subjectId: input.parent_org_id,
          },
          actorDid,
        );
        writeHarbourAudit(ctx.db, {
          actorDid,
          action: "setAffiliation",
          entityKind: "affiliation",
          entityId: `${input.org_id}:${input.parent_org_id}:${input.affiliation_kind}`,
          scopeOrgId: input.org_id,
          after: row,
        });
      },
    },

    removeAffiliation: {
      run(
        ctx,
        input: {
          org_id: string;
          parent_org_id: string;
          affiliation_kind: string;
        },
      ): void {
        const actorDid = String(ctx.principal);
        ctx.db
          .delete(harbourOrganizationAffiliations)
          .where(
            and(
              eq(harbourOrganizationAffiliations.org_id, input.org_id),
              eq(
                harbourOrganizationAffiliations.parent_org_id,
                input.parent_org_id,
              ),
              eq(
                harbourOrganizationAffiliations.affiliation_kind,
                input.affiliation_kind,
              ),
            ),
          )
          .run();
        const remaining = ctx.db
          .select()
          .from(harbourOrganizationAffiliations)
          .where(
            and(
              eq(harbourOrganizationAffiliations.org_id, input.org_id),
              eq(
                harbourOrganizationAffiliations.parent_org_id,
                input.parent_org_id,
              ),
            ),
          )
          .all();
        if (remaining.length === 0) {
          ctx.rebac?.revoke({
            objectType: "org",
            objectId: input.org_id,
            relation: "parent",
            subjectType: "org",
            subjectId: input.parent_org_id,
          });
        }
        writeHarbourAudit(ctx.db, {
          actorDid,
          action: "removeAffiliation",
          entityKind: "affiliation",
          entityId: `${input.org_id}:${input.parent_org_id}:${input.affiliation_kind}`,
          scopeOrgId: input.org_id,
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
          scopeOrgId: existing.org_id,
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
          entityKind: HarbourEntityTagKind;
          entityId: string;
          scopeOrgId?: string | null;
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
          case "org":
            ctx.db
              .delete(harbourOrgTags)
              .where(eq(harbourOrgTags.org_id, input.entityId))
              .run();
            for (const slug of cleanSlugs) {
              ctx.db
                .insert(harbourOrgTags)
                .values({ org_id: input.entityId, tag_slug: slug })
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
          scopeOrgId: input.scopeOrgId ?? null,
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
            org_id: string;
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
            const flood = getOrgFloodMode(ctx.db, item.org_id);
            const initialStatus: HarbourJobState =
              flood === "normal" ? "published" : "pending";
            const jobId = crypto.randomUUID();
            ctx.db
              .insert(harbourJobs)
              .values({
                job_id: jobId,
                org_id: item.org_id,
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
                relation: "org",
                subjectType: "org",
                subjectId: item.org_id,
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
          org_id: string;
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
            `Forbidden: only superadmin may grant org#admin on ${input.org_id}`,
          );
        }
        ctx.rebac?.grant(
          {
            objectType: "org",
            objectId: input.org_id,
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
          entityId: `org:${input.org_id}#${input.relation}@${input.subject_did}`,
          scopeOrgId: input.org_id,
          after: input,
        });
      },
    },

    revokeRole: {
      run(
        ctx,
        input: {
          org_id: string;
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
            `Forbidden: only superadmin may revoke org#admin on ${input.org_id}`,
          );
        }
        ctx.rebac?.revoke({
          objectType: "org",
          objectId: input.org_id,
          relation: input.relation,
          subjectType: "did",
          subjectId: input.subject_did,
        });
        writeHarbourAudit(ctx.db, {
          actorDid,
          action: "revokeRole",
          entityKind: "role",
          entityId: `org:${input.org_id}#${input.relation}@${input.subject_did}`,
          scopeOrgId: input.org_id,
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

  function loadOrgMaps() {
    const orgs = db
      .select()
      .from(harbourOrganizations)
      .orderBy(asc(harbourOrganizations.org_name))
      .all();
    const orgById = new Map(orgs.map((o) => [o.org_id, o]));
    const orgBySlug = new Map(orgs.map((o) => [o.org_slug, o]));
    const affs = db.select().from(harbourOrganizationAffiliations).all();
    const affSlugsByOrgId = new Map<string, string[]>();
    for (const a of affs) {
      const parent = orgById.get(a.parent_org_id);
      if (!parent) continue;
      const list = affSlugsByOrgId.get(a.org_id) ?? [];
      if (!list.includes(parent.org_slug)) list.push(parent.org_slug);
      affSlugsByOrgId.set(a.org_id, list);
    }
    return { orgs, orgById, orgBySlug, affSlugsByOrgId };
  }

  function queryOrganizations(
    filters: HarbourOrgQuery = {},
  ): EnrichedHarbourOrg[] {
    const { orgs, affSlugsByOrgId } = loadOrgMaps();
    const tagRows = db.select().from(harbourOrgTags).all();
    const tagsByOrg = new Map<string, string[]>();
    for (const r of tagRows) {
      const list = tagsByOrg.get(r.org_id) ?? [];
      list.push(r.tag_slug);
      tagsByOrg.set(r.org_id, list);
    }
    const wantKind = filters.kind?.trim().toLowerCase();
    const wantAff = filters.affiliation?.trim().toLowerCase();
    const wantTag = filters.tag?.trim().toLowerCase();
    const limit = clampLimit(filters.limit);

    return orgs
      .map((o) => ({
        ...o,
        affiliations: affSlugsByOrgId.get(o.org_id) ?? [],
        tags: tagsByOrg.get(o.org_id) ?? [],
      }))
      .filter((o) => {
        if (wantKind && o.org_kind !== wantKind) return false;
        if (wantAff && !o.affiliations.includes(wantAff)) return false;
        if (wantTag && !o.tags.includes(wantTag)) return false;
        return matchesSearch(filters.q, [
          o.org_name,
          o.org_slug,
          o.org_description,
        ]);
      })
      .slice(0, limit);
  }

  function queryJobs(filters: HarbourJobQuery = {}): EnrichedHarbourJob[] {
    const { orgById, affSlugsByOrgId } = loadOrgMaps();
    const tagRows = db.select().from(harbourJobTags).all();
    const tagsByJob = new Map<string, string[]>();
    for (const r of tagRows) {
      const list = tagsByJob.get(r.job_id) ?? [];
      list.push(r.tag_slug);
      tagsByJob.set(r.job_id, list);
    }
    const wantStatus = filters.status?.trim() || "published";
    const wantAff = filters.affiliation?.trim().toLowerCase();
    const wantOrgSlug = filters.orgSlug?.trim().toLowerCase();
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
        const org = orgById.get(j.org_id);
        return {
          ...j,
          org_slug: org?.org_slug ?? "",
          org_name: org?.org_name ?? "",
          org_logo_r2_key: org?.org_logo_r2_key ?? null,
          affiliations: affSlugsByOrgId.get(j.org_id) ?? [],
          tags: tagsByJob.get(j.job_id) ?? [],
        };
      })
      .filter((j) => {
        if (wantAff && !j.affiliations.includes(wantAff)) return false;
        if (wantOrgSlug && j.org_slug !== wantOrgSlug) return false;
        if (wantTag && !j.tags.includes(wantTag)) return false;
        return matchesSearch(filters.q, [
          j.job_title,
          j.org_name,
          j.department,
          j.workplace_type,
        ]);
      })
      .slice(0, limit);
  }

  function queryEvents(
    filters: HarbourEventQuery = {},
  ): EnrichedHarbourEvent[] {
    const { orgById, affSlugsByOrgId } = loadOrgMaps();
    const tagRows = db.select().from(harbourEventTags).all();
    const tagsByEvent = new Map<string, string[]>();
    for (const r of tagRows) {
      const list = tagsByEvent.get(r.event_id) ?? [];
      list.push(r.tag_slug);
      tagsByEvent.set(r.event_id, list);
    }
    const wantAff = filters.affiliation?.trim().toLowerCase();
    const wantOrgSlug = filters.orgSlug?.trim().toLowerCase();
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
        const org = e.organizer_org_id
          ? orgById.get(e.organizer_org_id)
          : undefined;
        return {
          ...e,
          organizer_slug: org?.org_slug ?? null,
          organizer_name: e.organizer_name ?? org?.org_name ?? null,
          icon_r2_key: e.icon_r2_key ?? org?.org_logo_r2_key ?? null,
          tags: tagsByEvent.get(e.event_id) ?? [],
        };
      })
      .filter((e) => {
        if (wantOrgSlug && e.organizer_slug !== wantOrgSlug) return false;
        if (
          wantAff &&
          (!e.organizer_org_id ||
            !(affSlugsByOrgId.get(e.organizer_org_id) ?? []).includes(wantAff))
        ) {
          return false;
        }
        if (wantTag && !e.tags.includes(wantTag)) return false;
        return true;
      })
      .slice(0, limit);
  }

  function queryNews(filters: HarbourNewsQuery = {}): EnrichedHarbourNews[] {
    const { orgById, affSlugsByOrgId } = loadOrgMaps();
    const tagRows = db.select().from(harbourNewsTags).all();
    const tagsByNews = new Map<string, string[]>();
    for (const r of tagRows) {
      const list = tagsByNews.get(r.news_id) ?? [];
      list.push(r.tag_slug);
      tagsByNews.set(r.news_id, list);
    }
    const wantAff = filters.affiliation?.trim().toLowerCase();
    const wantOrgSlug = filters.orgSlug?.trim().toLowerCase();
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
        const org = n.org_id ? orgById.get(n.org_id) : undefined;
        return {
          ...n,
          org_slug: org?.org_slug ?? null,
          org_name: org?.org_name ?? null,
          tags: tagsByNews.get(n.news_id) ?? [],
        };
      })
      .filter((n) => {
        if (wantOrgSlug && n.org_slug !== wantOrgSlug) return false;
        if (wantKind && n.news_kind !== wantKind) return false;
        if (
          wantAff &&
          (!n.org_id ||
            !(affSlugsByOrgId.get(n.org_id) ?? []).includes(wantAff))
        ) {
          return false;
        }
        if (wantTag && !n.tags.includes(wantTag)) return false;
        return true;
      })
      .slice(0, limit);
  }

  function queryPeople(
    filters: { q?: string; limit?: number } = {},
  ): HarbourPersonRow[] {
    return db
      .select()
      .from(harbourPeople)
      .orderBy(asc(harbourPeople.person_name))
      .all()
      .filter((p) =>
        matchesSearch(filters.q, [p.person_name, p.person_slug, p.person_bio]),
      )
      .slice(0, clampLimit(filters.limit));
  }

  function queryProjects(
    filters: { orgSlug?: string; q?: string; limit?: number } = {},
  ): HarbourProjectRow[] {
    const { orgBySlug } = loadOrgMaps();
    const wantOrgId = filters.orgSlug
      ? orgBySlug.get(filters.orgSlug.trim().toLowerCase())?.org_id
      : undefined;
    if (filters.orgSlug && !wantOrgId) return [];
    return db
      .select()
      .from(harbourProjects)
      .orderBy(asc(harbourProjects.project_name))
      .all()
      .filter((p) => {
        if (wantOrgId && p.org_id !== wantOrgId) return false;
        return matchesSearch(filters.q, [
          p.project_name,
          p.project_slug,
          p.project_description,
        ]);
      })
      .slice(0, clampLimit(filters.limit));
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
          r.scope_org_id !== null &&
          rebac.check(
            "did",
            params.actorDid,
            "moderator",
            "org",
            r.scope_org_id,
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
    const orgs = db
      .select({ org_id: harbourOrganizations.org_id })
      .from(harbourOrganizations)
      .orderBy(asc(harbourOrganizations.org_name))
      .all();

    const adminOrgIds: string[] = [];
    const moderatorOrgIds: string[] = [];
    const managedSet = new Set<string>();

    for (const { org_id } of orgs) {
      const isAdmin =
        isSuperadmin || rebac.check("did", actorDid, "admin", "org", org_id);
      const isMod =
        isAdmin || rebac.check("did", actorDid, "moderator", "org", org_id);
      if (isAdmin) {
        adminOrgIds.push(org_id);
        managedSet.add(org_id);
      }
      if (isMod) {
        moderatorOrgIds.push(org_id);
        managedSet.add(org_id);
      }
    }

    return {
      isSuperadmin,
      adminOrgIds,
      moderatorOrgIds,
      managedOrgIds: Array.from(managedSet),
    };
  }

  function queryPartnerPolicies(): HarbourPartnerPolicyRow[] {
    return db
      .select()
      .from(harbourPartnerPolicies)
      .orderBy(asc(harbourPartnerPolicies.partner_org_id))
      .all();
  }

  function queryImportSources(): HarbourImportSourceRow[] {
    return db
      .select()
      .from(harbourImportSources)
      .orderBy(asc(harbourImportSources.source_id))
      .all();
  }

  function queryAffiliations(): HarbourAffiliationRow[] {
    return db
      .select()
      .from(harbourOrganizationAffiliations)
      .orderBy(
        asc(harbourOrganizationAffiliations.parent_org_id),
        asc(harbourOrganizationAffiliations.org_id),
      )
      .all();
  }

  function queryManageSnapshot(actorDid: string): HarbourManageSnapshot {
    const capabilities = getActorCapabilities(actorDid);
    if (!capabilities.isSuperadmin && capabilities.managedOrgIds.length === 0) {
      return {
        capabilities,
        organizations: [],
        affiliations: [],
        jobs: [],
        events: [],
        news: [],
        importSources: [],
        partnerPolicies: [],
        auditLog: [],
      };
    }

    const managedSet = new Set(capabilities.managedOrgIds);
    const adminSet = new Set(capabilities.adminOrgIds);

    const allOrgs = queryOrganizations({ limit: 500 });
    const organizations = capabilities.isSuperadmin
      ? allOrgs
      : allOrgs.filter((org) => managedSet.has(org.org_id));

    const allAffiliations = queryAffiliations();
    const affiliations = capabilities.isSuperadmin
      ? allAffiliations
      : allAffiliations.filter(
          (a) => managedSet.has(a.org_id) || adminSet.has(a.parent_org_id),
        );

    const allJobs = queryJobs({ status: "all", limit: 500 });
    const jobs = capabilities.isSuperadmin
      ? allJobs
      : allJobs.filter((job) => managedSet.has(job.org_id));

    const events = capabilities.isSuperadmin ? queryEvents({ limit: 500 }) : [];
    const news = capabilities.isSuperadmin ? queryNews({ limit: 500 }) : [];
    const importSources = capabilities.isSuperadmin ? queryImportSources() : [];

    const allPolicies = queryPartnerPolicies();
    const partnerPolicies = capabilities.isSuperadmin
      ? allPolicies
      : allPolicies.filter((p) => adminSet.has(p.partner_org_id));

    const auditLog = queryAuditLog({ actorDid, limit: 100 });

    return {
      capabilities,
      organizations,
      affiliations,
      jobs,
      events,
      news,
      importSources,
      partnerPolicies,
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
    // Uniform queries
    queryOrganizations,
    queryJobs,
    queryEvents,
    queryNews,
    queryPeople,
    queryProjects,
    queryAuditLog,
    // Manage capabilities & workbench queries
    getActorCapabilities,
    queryPartnerPolicies,
    queryImportSources,
    queryAffiliations,
    queryManageSnapshot,
  };
}

export type HarbourStore = Awaited<ReturnType<typeof createHarbourStore>>;
