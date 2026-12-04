import { and, asc, desc, eq, gte, inArray } from "drizzle-orm";
import type { DrizzleSqliteDODatabase } from "drizzle-orm/durable-sqlite";
import { OrbAuthError } from "@harrhy/orbit";
import {
  createRebacStore,
  HARBOUR_REBAC_MODEL,
  orbitRebacSchema,
} from "@harrhy/orbit/rebac";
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

export const harbourOrbSchema = {
  ...harbourSchema,
  ...orbitRebacSchema,
};

export type HarbourOrbDb = DrizzleSqliteDODatabase<typeof harbourOrbSchema>;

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

export type HarbourOrganizationRow = typeof harbourOrganizations.$inferSelect;
export type HarbourPersonRow = typeof harbourPeople.$inferSelect;
export type HarbourProjectRow = typeof harbourProjects.$inferSelect;
export type HarbourJobRow = typeof harbourJobs.$inferSelect;
export type HarbourEventRow = typeof harbourEvents.$inferSelect;
export type HarbourNewsRow = typeof harbourNewsItems.$inferSelect;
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
export type HarbourOrgKind = "company" | "group" | "education" | "partner";
export type HarbourEntityTagKind = "org" | "job" | "event" | "news";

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

export function createHarbourStore(
  db: HarbourOrbDb,
  options?: HarbourStoreOptions,
) {
  const rebac = createRebacStore(db, HARBOUR_REBAC_MODEL);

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

  function requireGuard(
    opName: HarbourOperationName,
    actorDid: string,
    targetObjectId: string,
  ): void {
    const op = HARBOUR_OPERATIONS[opName];
    const objectId =
      op.guard.objectType === "system" ? SYSTEM_ID : targetObjectId;
    const allowed = rebac.check(
      "did",
      actorDid,
      op.guard.relation,
      op.guard.objectType,
      objectId,
    );
    if (!allowed) {
      throw new OrbAuthError(
        `Forbidden: ${actorDid} lacks ${op.guard.objectType}:${objectId}#${op.guard.relation} for ${op.name}`,
      );
    }
  }

  function recordAudit(params: {
    actorDid: string;
    action: HarbourOperationName;
    entityKind: string;
    entityId: string;
    scopeOrgId?: string | null;
    reason?: string | null;
    before?: unknown;
    after?: unknown;
  }): HarbourAuditRow {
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

  function ensureOrgSystemTuple(orgId: string, actorDid: string): void {
    rebac.grant(
      {
        objectType: "org",
        objectId: orgId,
        relation: "system",
        subjectType: "system",
        subjectId: SYSTEM_ID,
      },
      actorDid,
    );
  }

  function getOrgFloodMode(orgId: string): HarbourFloodMode {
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

  // -------------------------------------------------------------------------
  // 22 Lean-Verified Mutations (100% aligned with HARBOUR_OPERATIONS)
  // -------------------------------------------------------------------------

  function upsertOrganization(
    actorDid: string,
    input: {
      org_id?: string;
      org_slug: string;
      org_name: string;
      org_kind: HarbourOrgKind;
      org_website?: string | null;
      org_description?: string | null;
      org_logo_r2_key?: string | null;
    },
  ): HarbourOrganizationRow {
    const orgId = input.org_id?.trim() || `org-${input.org_slug.trim()}`;
    const existing = db
      .select()
      .from(harbourOrganizations)
      .where(eq(harbourOrganizations.org_id, orgId))
      .get();
    if (existing) {
      requireGuard("upsertOrganization", actorDid, orgId);
    } else {
      const isSuperadmin = rebac.check(
        "did",
        actorDid,
        "superadmin",
        "system",
        SYSTEM_ID,
      );
      if (!isSuperadmin) {
        throw new OrbAuthError(
          `Forbidden: ${actorDid} lacks system:${SYSTEM_ID}#superadmin to create organizations`,
        );
      }
    }
    const row: HarbourOrganizationRow = {
      org_id: orgId,
      org_slug: input.org_slug.trim().toLowerCase(),
      org_name: input.org_name.trim(),
      org_kind: input.org_kind,
      org_website: input.org_website ?? null,
      org_description: input.org_description ?? null,
      org_logo_r2_key: input.org_logo_r2_key ?? null,
      org_created_at: existing?.org_created_at ?? Date.now(),
    };
    db.insert(harbourOrganizations)
      .values(row)
      .onConflictDoUpdate({
        target: harbourOrganizations.org_id,
        set: {
          org_slug: row.org_slug,
          org_name: row.org_name,
          org_kind: row.org_kind,
          org_website: row.org_website,
          org_description: row.org_description,
          org_logo_r2_key: row.org_logo_r2_key,
        },
      })
      .run();
    ensureOrgSystemTuple(orgId, actorDid);
    recordAudit({
      actorDid,
      action: "upsertOrganization",
      entityKind: "org",
      entityId: orgId,
      scopeOrgId: orgId,
      before: existing ?? null,
      after: row,
    });
    return row;
  }

  function deleteOrganization(actorDid: string, orgId: string): void {
    requireGuard("deleteOrganization", actorDid, SYSTEM_ID);
    const existing = db
      .select()
      .from(harbourOrganizations)
      .where(eq(harbourOrganizations.org_id, orgId))
      .get();
    db.delete(harbourOrganizations)
      .where(eq(harbourOrganizations.org_id, orgId))
      .run();
    recordAudit({
      actorDid,
      action: "deleteOrganization",
      entityKind: "org",
      entityId: orgId,
      scopeOrgId: null,
      before: existing ?? null,
    });
  }

  function setAffiliation(
    actorDid: string,
    input: {
      org_id: string;
      parent_org_id: string;
      affiliation_kind: string;
    },
  ): void {
    requireGuard("setAffiliation", actorDid, input.parent_org_id);
    const now = Date.now();
    const row = {
      org_id: input.org_id,
      parent_org_id: input.parent_org_id,
      affiliation_kind: input.affiliation_kind,
      verified_at: now,
      verified_by: actorDid,
    };
    db.insert(harbourOrganizationAffiliations)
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
    rebac.grant(
      {
        objectType: "org",
        objectId: input.org_id,
        relation: "parent",
        subjectType: "org",
        subjectId: input.parent_org_id,
      },
      actorDid,
    );
    recordAudit({
      actorDid,
      action: "setAffiliation",
      entityKind: "affiliation",
      entityId: `${input.org_id}:${input.parent_org_id}:${input.affiliation_kind}`,
      scopeOrgId: input.org_id,
      after: row,
    });
  }

  function removeAffiliation(
    actorDid: string,
    input: {
      org_id: string;
      parent_org_id: string;
      affiliation_kind: string;
    },
  ): void {
    requireGuard("removeAffiliation", actorDid, input.parent_org_id);
    db.delete(harbourOrganizationAffiliations)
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
    const remaining = db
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
      rebac.revoke({
        objectType: "org",
        objectId: input.org_id,
        relation: "parent",
        subjectType: "org",
        subjectId: input.parent_org_id,
      });
    }
    recordAudit({
      actorDid,
      action: "removeAffiliation",
      entityKind: "affiliation",
      entityId: `${input.org_id}:${input.parent_org_id}:${input.affiliation_kind}`,
      scopeOrgId: input.org_id,
    });
  }

  function upsertPerson(
    actorDid: string,
    input: {
      person_id?: string;
      person_slug: string;
      person_name: string;
      person_bio?: string | null;
      person_website?: string | null;
    },
  ): HarbourPersonRow {
    requireGuard("upsertPerson", actorDid, SYSTEM_ID);
    const row: HarbourPersonRow = {
      person_id: input.person_id?.trim() || `person-${input.person_slug}`,
      person_slug: input.person_slug.trim().toLowerCase(),
      person_name: input.person_name.trim(),
      person_bio: input.person_bio ?? null,
      person_website: input.person_website ?? null,
    };
    db.insert(harbourPeople)
      .values(row)
      .onConflictDoUpdate({
        target: harbourPeople.person_id,
        set: {
          person_slug: row.person_slug,
          person_name: row.person_name,
          person_bio: row.person_bio,
          person_website: row.person_website,
        },
      })
      .run();
    recordAudit({
      actorDid,
      action: "upsertPerson",
      entityKind: "person",
      entityId: row.person_id,
      after: row,
    });
    return row;
  }

  function deletePerson(actorDid: string, personId: string): void {
    requireGuard("deletePerson", actorDid, SYSTEM_ID);
    db.delete(harbourPeople).where(eq(harbourPeople.person_id, personId)).run();
    recordAudit({
      actorDid,
      action: "deletePerson",
      entityKind: "person",
      entityId: personId,
    });
  }

  function upsertProject(
    actorDid: string,
    input: {
      project_id?: string;
      project_slug: string;
      project_name: string;
      project_url?: string | null;
      project_description?: string | null;
      org_id?: string | null;
      person_id?: string | null;
    },
  ): HarbourProjectRow {
    if (input.org_id) {
      requireGuard("upsertProject", actorDid, input.org_id);
    } else if (
      !rebac.check("did", actorDid, "superadmin", "system", SYSTEM_ID)
    ) {
      throw new OrbAuthError(
        `Forbidden: ${actorDid} lacks superadmin for org-less project`,
      );
    }
    const row: HarbourProjectRow = {
      project_id: input.project_id?.trim() || `project-${input.project_slug}`,
      project_slug: input.project_slug.trim().toLowerCase(),
      project_name: input.project_name.trim(),
      project_url: input.project_url ?? null,
      project_description: input.project_description ?? null,
      org_id: input.org_id ?? null,
      person_id: input.person_id ?? null,
    };
    db.insert(harbourProjects)
      .values(row)
      .onConflictDoUpdate({
        target: harbourProjects.project_id,
        set: {
          project_slug: row.project_slug,
          project_name: row.project_name,
          project_url: row.project_url,
          project_description: row.project_description,
          org_id: row.org_id,
          person_id: row.person_id,
        },
      })
      .run();
    recordAudit({
      actorDid,
      action: "upsertProject",
      entityKind: "project",
      entityId: row.project_id,
      scopeOrgId: row.org_id,
      after: row,
    });
    return row;
  }

  function deleteProject(actorDid: string, projectId: string): void {
    requireGuard("deleteProject", actorDid, SYSTEM_ID);
    db.delete(harbourProjects)
      .where(eq(harbourProjects.project_id, projectId))
      .run();
    recordAudit({
      actorDid,
      action: "deleteProject",
      entityKind: "project",
      entityId: projectId,
    });
  }

  function upsertJob(
    actorDid: string,
    input: {
      job_id?: string;
      org_id: string;
      job_title: string;
      job_url?: string | null;
      workplace_type?: string | null;
      department?: string | null;
      pdf_r2_key?: string | null;
      job_status?: HarbourJobState;
      posted_at?: number;
      expires_at?: number | null;
    },
  ): HarbourJobRow {
    requireGuard("upsertJob", actorDid, input.org_id);
    const jobId = input.job_id?.trim() || crypto.randomUUID();
    const existing = db
      .select()
      .from(harbourJobs)
      .where(eq(harbourJobs.job_id, jobId))
      .get();
    const flood = getOrgFloodMode(input.org_id);
    const defaultStatus: HarbourJobState =
      flood === "normal" ? "published" : "pending";
    const row: HarbourJobRow = {
      job_id: jobId,
      org_id: input.org_id,
      job_title: input.job_title.trim(),
      job_url: input.job_url ?? null,
      workplace_type: input.workplace_type ?? null,
      department: input.department ?? null,
      pdf_r2_key: input.pdf_r2_key ?? null,
      job_status: input.job_status ?? existing?.job_status ?? defaultStatus,
      posted_at: input.posted_at ?? existing?.posted_at ?? Date.now(),
      expires_at: input.expires_at ?? null,
      archived_at: existing?.archived_at ?? null,
    };
    db.insert(harbourJobs)
      .values(row)
      .onConflictDoUpdate({
        target: harbourJobs.job_id,
        set: {
          org_id: row.org_id,
          job_title: row.job_title,
          job_url: row.job_url,
          workplace_type: row.workplace_type,
          department: row.department,
          pdf_r2_key: row.pdf_r2_key,
          job_status: row.job_status,
          expires_at: row.expires_at,
        },
      })
      .run();
    rebac.grant(
      {
        objectType: "job",
        objectId: jobId,
        relation: "org",
        subjectType: "org",
        subjectId: row.org_id,
      },
      actorDid,
    );
    recordAudit({
      actorDid,
      action: "upsertJob",
      entityKind: "job",
      entityId: jobId,
      scopeOrgId: row.org_id,
      before: existing ?? null,
      after: row,
    });
    return row;
  }

  function moderateJob(
    actorDid: string,
    input: {
      job_id: string;
      event: HarbourJobEvent;
      reason?: string | null;
    },
  ): HarbourJobRow {
    requireGuard("moderateJob", actorDid, input.job_id);
    const existing = db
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
    db.update(harbourJobs)
      .set({ job_status: nextStatus, archived_at: archivedAt })
      .where(eq(harbourJobs.job_id, input.job_id))
      .run();
    if (nextStatus === "rejected" || nextStatus === "blocked") {
      db.update(harbourImportedRecords)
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
    recordAudit({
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
  }

  function deleteJob(actorDid: string, jobId: string): void {
    requireGuard("deleteJob", actorDid, SYSTEM_ID);
    const existing = db
      .select()
      .from(harbourJobs)
      .where(eq(harbourJobs.job_id, jobId))
      .get();
    db.delete(harbourJobs).where(eq(harbourJobs.job_id, jobId)).run();
    if (existing) {
      rebac.revoke({
        objectType: "job",
        objectId: jobId,
        relation: "org",
        subjectType: "org",
        subjectId: existing.org_id,
      });
    }
    recordAudit({
      actorDid,
      action: "deleteJob",
      entityKind: "job",
      entityId: jobId,
      scopeOrgId: existing?.org_id ?? null,
      before: existing ?? null,
    });
  }

  function upsertEvent(
    actorDid: string,
    input: {
      event_id?: string;
      event_slug: string;
      organizer_org_id?: string | null;
      event_title: string;
      event_location?: string | null;
      event_url?: string | null;
      cover_r2_key?: string | null;
      starts_at: number;
      ends_at?: number | null;
      event_status?: string;
    },
  ): HarbourEventRow {
    if (input.organizer_org_id) {
      requireGuard("upsertEvent", actorDid, input.organizer_org_id);
    } else if (
      !rebac.check("did", actorDid, "superadmin", "system", SYSTEM_ID)
    ) {
      throw new OrbAuthError(
        `Forbidden: ${actorDid} lacks superadmin for org-less event`,
      );
    }
    const row: HarbourEventRow = {
      event_id: input.event_id?.trim() || `event-${input.event_slug}`,
      event_slug: input.event_slug.trim().toLowerCase(),
      organizer_org_id: input.organizer_org_id ?? null,
      event_title: input.event_title.trim(),
      event_location: input.event_location ?? null,
      event_url: input.event_url ?? null,
      cover_r2_key: input.cover_r2_key ?? null,
      starts_at: input.starts_at,
      ends_at: input.ends_at ?? null,
      event_status: input.event_status ?? "published",
    };
    db.insert(harbourEvents)
      .values(row)
      .onConflictDoUpdate({
        target: harbourEvents.event_id,
        set: {
          event_slug: row.event_slug,
          organizer_org_id: row.organizer_org_id,
          event_title: row.event_title,
          event_location: row.event_location,
          event_url: row.event_url,
          cover_r2_key: row.cover_r2_key,
          starts_at: row.starts_at,
          ends_at: row.ends_at,
          event_status: row.event_status,
        },
      })
      .run();
    recordAudit({
      actorDid,
      action: "upsertEvent",
      entityKind: "event",
      entityId: row.event_id,
      scopeOrgId: row.organizer_org_id,
      after: row,
    });
    return row;
  }

  function deleteEvent(actorDid: string, eventId: string): void {
    requireGuard("deleteEvent", actorDid, SYSTEM_ID);
    db.delete(harbourEvents).where(eq(harbourEvents.event_id, eventId)).run();
    recordAudit({
      actorDid,
      action: "deleteEvent",
      entityKind: "event",
      entityId: eventId,
    });
  }

  function upsertNewsItem(
    actorDid: string,
    input: {
      news_id?: string;
      news_slug: string;
      org_id?: string | null;
      news_title: string;
      news_url?: string | null;
      news_kind?: string;
      published_at?: number;
      news_status?: string;
    },
  ): HarbourNewsRow {
    if (input.org_id) {
      requireGuard("upsertNewsItem", actorDid, input.org_id);
    } else if (
      !rebac.check("did", actorDid, "superadmin", "system", SYSTEM_ID)
    ) {
      throw new OrbAuthError(
        `Forbidden: ${actorDid} lacks superadmin for org-less news item`,
      );
    }
    const row: HarbourNewsRow = {
      news_id: input.news_id?.trim() || `news-${input.news_slug}`,
      news_slug: input.news_slug.trim().toLowerCase(),
      org_id: input.org_id ?? null,
      news_title: input.news_title.trim(),
      news_url: input.news_url ?? null,
      news_kind: input.news_kind ?? "announcement",
      published_at: input.published_at ?? Date.now(),
      news_status: input.news_status ?? "published",
    };
    db.insert(harbourNewsItems)
      .values(row)
      .onConflictDoUpdate({
        target: harbourNewsItems.news_id,
        set: {
          news_slug: row.news_slug,
          org_id: row.org_id,
          news_title: row.news_title,
          news_url: row.news_url,
          news_kind: row.news_kind,
          published_at: row.published_at,
          news_status: row.news_status,
        },
      })
      .run();
    recordAudit({
      actorDid,
      action: "upsertNewsItem",
      entityKind: "news",
      entityId: row.news_id,
      scopeOrgId: row.org_id,
      after: row,
    });
    return row;
  }

  function deleteNewsItem(actorDid: string, newsId: string): void {
    requireGuard("deleteNewsItem", actorDid, SYSTEM_ID);
    db.delete(harbourNewsItems)
      .where(eq(harbourNewsItems.news_id, newsId))
      .run();
    recordAudit({
      actorDid,
      action: "deleteNewsItem",
      entityKind: "news",
      entityId: newsId,
    });
  }

  function upsertTag(
    actorDid: string,
    input: { tag_slug: string; tag_label: string },
  ): void {
    requireGuard("upsertTag", actorDid, SYSTEM_ID);
    const slug = input.tag_slug.trim().toLowerCase();
    db.insert(harbourTags)
      .values({ tag_slug: slug, tag_label: input.tag_label.trim() })
      .onConflictDoUpdate({
        target: harbourTags.tag_slug,
        set: { tag_label: input.tag_label.trim() },
      })
      .run();
    recordAudit({
      actorDid,
      action: "upsertTag",
      entityKind: "tag",
      entityId: slug,
      after: input,
    });
  }

  function setEntityTags(
    actorDid: string,
    input: {
      entityKind: HarbourEntityTagKind;
      entityId: string;
      scopeOrgId?: string | null;
      tagSlugs: string[];
    },
  ): void {
    if (input.scopeOrgId) {
      requireGuard("setEntityTags", actorDid, input.scopeOrgId);
    } else if (
      !rebac.check("did", actorDid, "superadmin", "system", SYSTEM_ID)
    ) {
      throw new OrbAuthError(
        `Forbidden: ${actorDid} lacks permission to tag ${input.entityKind}:${input.entityId}`,
      );
    }
    const cleanSlugs = [
      ...new Set(
        input.tagSlugs.map((s) => s.trim().toLowerCase()).filter(Boolean),
      ),
    ];
    for (const slug of cleanSlugs) {
      db.insert(harbourTags)
        .values({ tag_slug: slug, tag_label: slug })
        .onConflictDoNothing()
        .run();
    }
    switch (input.entityKind) {
      case "org":
        db.delete(harbourOrgTags)
          .where(eq(harbourOrgTags.org_id, input.entityId))
          .run();
        for (const slug of cleanSlugs) {
          db.insert(harbourOrgTags)
            .values({ org_id: input.entityId, tag_slug: slug })
            .onConflictDoNothing()
            .run();
        }
        break;
      case "job":
        db.delete(harbourJobTags)
          .where(eq(harbourJobTags.job_id, input.entityId))
          .run();
        for (const slug of cleanSlugs) {
          db.insert(harbourJobTags)
            .values({ job_id: input.entityId, tag_slug: slug })
            .onConflictDoNothing()
            .run();
        }
        break;
      case "event":
        db.delete(harbourEventTags)
          .where(eq(harbourEventTags.event_id, input.entityId))
          .run();
        for (const slug of cleanSlugs) {
          db.insert(harbourEventTags)
            .values({ event_id: input.entityId, tag_slug: slug })
            .onConflictDoNothing()
            .run();
        }
        break;
      case "news":
        db.delete(harbourNewsTags)
          .where(eq(harbourNewsTags.news_id, input.entityId))
          .run();
        for (const slug of cleanSlugs) {
          db.insert(harbourNewsTags)
            .values({ news_id: input.entityId, tag_slug: slug })
            .onConflictDoNothing()
            .run();
        }
        break;
    }
    recordAudit({
      actorDid,
      action: "setEntityTags",
      entityKind: input.entityKind,
      entityId: input.entityId,
      scopeOrgId: input.scopeOrgId ?? null,
      after: { tagSlugs: cleanSlugs },
    });
  }

  function upsertImportSource(
    actorDid: string,
    input: {
      source_id: string;
      adapter: string;
      org_id?: string | null;
      config_json: string;
      enabled?: number;
    },
  ): void {
    requireGuard("upsertImportSource", actorDid, SYSTEM_ID);
    db.insert(harbourImportSources)
      .values({
        source_id: input.source_id,
        adapter: input.adapter,
        org_id: input.org_id ?? null,
        config_json: input.config_json,
        enabled: input.enabled ?? 1,
        last_run_at: null,
        last_status: null,
        last_error: null,
      })
      .onConflictDoUpdate({
        target: harbourImportSources.source_id,
        set: {
          adapter: input.adapter,
          org_id: input.org_id ?? null,
          config_json: input.config_json,
          enabled: input.enabled ?? 1,
        },
      })
      .run();
    recordAudit({
      actorDid,
      action: "upsertImportSource",
      entityKind: "import_source",
      entityId: input.source_id,
      scopeOrgId: input.org_id ?? null,
      after: input,
    });
  }

  function recordImportRun(
    actorDid: string,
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
  ): { inserted: number; updated: number; skippedBlockedOrRejected: number } {
    requireGuard("recordImportRun", actorDid, SYSTEM_ID);
    const now = Date.now();
    db.update(harbourImportSources)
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
      const rec = db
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
        // Respect Lean-verified HarbourJob no-resurrection invariant!
        db.update(harbourImportedRecords)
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
        const existingJob = db
          .select()
          .from(harbourJobs)
          .where(eq(harbourJobs.job_id, rec.entity_id))
          .get();
        if (existingJob) {
          const nextState = transitionHarbourJob(
            existingJob.job_status as HarbourJobState,
            "scraper_seen",
          );
          db.update(harbourJobs)
            .set({
              job_title: item.job_title.trim(),
              job_url: item.job_url ?? existingJob.job_url,
              workplace_type: item.workplace_type ?? existingJob.workplace_type,
              department: item.department ?? existingJob.department,
              job_status: nextState ?? existingJob.job_status,
            })
            .where(eq(harbourJobs.job_id, existingJob.job_id))
            .run();
          updated += 1;
        }
        db.update(harbourImportedRecords)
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
        const flood = getOrgFloodMode(item.org_id);
        const initialStatus: HarbourJobState =
          flood === "normal" ? "published" : "pending";
        const jobId = crypto.randomUUID();
        db.insert(harbourJobs)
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
        rebac.grant(
          {
            objectType: "job",
            objectId: jobId,
            relation: "org",
            subjectType: "org",
            subjectId: item.org_id,
          },
          actorDid,
        );
        db.insert(harbourImportedRecords)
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
    recordAudit({
      actorDid,
      action: "recordImportRun",
      entityKind: "import_source",
      entityId: input.source_id,
      after: { status: input.status, ...result },
    });
    return result;
  }

  function setPartnerPolicy(
    actorDid: string,
    input: { partner_org_id: string; flood_mode: HarbourFloodMode },
  ): void {
    requireGuard("setPartnerPolicy", actorDid, input.partner_org_id);
    const now = Date.now();
    db.insert(harbourPartnerPolicies)
      .values({
        partner_org_id: input.partner_org_id,
        flood_mode: input.flood_mode,
        updated_at: now,
        updated_by: actorDid,
      })
      .onConflictDoUpdate({
        target: harbourPartnerPolicies.partner_org_id,
        set: {
          flood_mode: input.flood_mode,
          updated_at: now,
          updated_by: actorDid,
        },
      })
      .run();
    recordAudit({
      actorDid,
      action: "setPartnerPolicy",
      entityKind: "partner_policy",
      entityId: input.partner_org_id,
      scopeOrgId: input.partner_org_id,
      after: { flood_mode: input.flood_mode },
    });
  }

  function grantRole(
    actorDid: string,
    input: {
      org_id: string;
      relation: "admin" | "moderator";
      subject_did: string;
    },
  ): void {
    if (input.relation === "admin") {
      if (!rebac.check("did", actorDid, "superadmin", "system", SYSTEM_ID)) {
        throw new OrbAuthError(
          `Forbidden: only superadmin may grant org#admin on ${input.org_id}`,
        );
      }
    } else {
      requireGuard("grantRole", actorDid, input.org_id);
    }
    rebac.grant(
      {
        objectType: "org",
        objectId: input.org_id,
        relation: input.relation,
        subjectType: "did",
        subjectId: input.subject_did,
      },
      actorDid,
    );
    recordAudit({
      actorDid,
      action: "grantRole",
      entityKind: "role",
      entityId: `org:${input.org_id}#${input.relation}@${input.subject_did}`,
      scopeOrgId: input.org_id,
      after: input,
    });
  }

  function revokeRole(
    actorDid: string,
    input: {
      org_id: string;
      relation: "admin" | "moderator";
      subject_did: string;
    },
  ): void {
    if (input.relation === "admin") {
      if (!rebac.check("did", actorDid, "superadmin", "system", SYSTEM_ID)) {
        throw new OrbAuthError(
          `Forbidden: only superadmin may revoke org#admin on ${input.org_id}`,
        );
      }
    } else {
      requireGuard("revokeRole", actorDid, input.org_id);
    }
    rebac.revoke({
      objectType: "org",
      objectId: input.org_id,
      relation: input.relation,
      subjectType: "did",
      subjectId: input.subject_did,
    });
    recordAudit({
      actorDid,
      action: "revokeRole",
      entityKind: "role",
      entityId: `org:${input.org_id}#${input.relation}@${input.subject_did}`,
      scopeOrgId: input.org_id,
      after: input,
    });
  }

  // -------------------------------------------------------------------------
  // Uniform Query Layer (Feeds JSON API, RSS, and @harrhy/mcp identically)
  // -------------------------------------------------------------------------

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
              gte(harbourEvents.starts_at, now),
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
          organizer_name: org?.org_name ?? null,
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
  ): unknown {
    switch (opName) {
      case "upsertOrganization":
        return upsertOrganization(actorDid, payload as never);
      case "deleteOrganization":
        return deleteOrganization(actorDid, String(payload.org_id ?? ""));
      case "setAffiliation":
        return setAffiliation(actorDid, payload as never);
      case "removeAffiliation":
        return removeAffiliation(actorDid, payload as never);
      case "upsertPerson":
        return upsertPerson(actorDid, payload as never);
      case "deletePerson":
        return deletePerson(actorDid, String(payload.person_id ?? ""));
      case "upsertProject":
        return upsertProject(actorDid, payload as never);
      case "deleteProject":
        return deleteProject(actorDid, String(payload.project_id ?? ""));
      case "upsertJob":
        return upsertJob(actorDid, payload as never);
      case "moderateJob":
        return moderateJob(actorDid, payload as never);
      case "deleteJob":
        return deleteJob(actorDid, String(payload.job_id ?? ""));
      case "upsertEvent":
        return upsertEvent(actorDid, payload as never);
      case "deleteEvent":
        return deleteEvent(actorDid, String(payload.event_id ?? ""));
      case "upsertNewsItem":
        return upsertNewsItem(actorDid, payload as never);
      case "deleteNewsItem":
        return deleteNewsItem(actorDid, String(payload.news_id ?? ""));
      case "upsertTag":
        return upsertTag(actorDid, payload as never);
      case "setEntityTags":
        return setEntityTags(actorDid, payload as never);
      case "upsertImportSource":
        return upsertImportSource(actorDid, payload as never);
      case "recordImportRun":
        return recordImportRun(actorDid, payload as never);
      case "setPartnerPolicy":
        return setPartnerPolicy(actorDid, payload as never);
      case "grantRole":
        return grantRole(actorDid, payload as never);
      case "revokeRole":
        return revokeRole(actorDid, payload as never);
      default:
        throw new Error(`Unknown HarbourOrb operation: ${opName}`);
    }
  }

  return {
    rebac,
    // 22 Lean-verified mutations
    upsertOrganization,
    deleteOrganization,
    setAffiliation,
    removeAffiliation,
    upsertPerson,
    deletePerson,
    upsertProject,
    deleteProject,
    upsertJob,
    moderateJob,
    deleteJob,
    upsertEvent,
    deleteEvent,
    upsertNewsItem,
    deleteNewsItem,
    upsertTag,
    setEntityTags,
    upsertImportSource,
    recordImportRun,
    setPartnerPolicy,
    grantRole,
    revokeRole,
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
