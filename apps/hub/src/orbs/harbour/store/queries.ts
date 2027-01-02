import { and, asc, desc, eq, gte, isNotNull, lte, or } from "drizzle-orm";
import { orbitRebacSchema, type RebacStore } from "@harrhy/orbit/rebac";
import { getHarbourEntityAccessPolicy } from "@harrhy/spec/rebac";
import { harbourSchema } from "../../harbour-schema.gen.ts";
import {
  clampLimit,
  isCapability,
  loadEntityMaps,
  matchesSearch,
} from "./helpers.ts";
import {
  HARBOUR_CAPABILITIES,
  SYSTEM_ID,
  type EnrichedHarbourEntity,
  type EnrichedHarbourEvent,
  type EnrichedHarbourJob,
  type EnrichedHarbourNews,
  type HarbourActorCapabilities,
  type HarbourAuditRow,
  type HarbourCapability,
  type HarbourCapabilityTuple,
  type HarbourEntityQuery,
  type HarbourEntityRelationRow,
  type HarbourEventQuery,
  type HarbourImportSourceRow,
  type HarbourJobQuery,
  type HarbourManageSnapshot,
  type HarbourNewsQuery,
  type HarbourOrbDb,
  type HarbourRoleTuple,
  type HarbourViewAsAccounts,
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
  harbourImportSources,
  harbourAuditLog,
} = harbourSchema;

export const harbourOrbViews = {
  entities: (db: HarbourOrbDb) => db.select().from(harbourEntities).all(),
  directory: (db: HarbourOrbDb) => db.select().from(harbourEntities).all(),
  jobs: (db: HarbourOrbDb) =>
    db
      .select()
      .from(harbourJobs)
      .where(eq(harbourJobs.job_status, "published"))
      .all(),
  events: (db: HarbourOrbDb) =>
    db
      .select()
      .from(harbourEvents)
      .where(eq(harbourEvents.event_status, "published"))
      .all(),
  news: (db: HarbourOrbDb) =>
    db
      .select()
      .from(harbourNewsItems)
      .where(eq(harbourNewsItems.news_status, "published"))
      .all(),
  tags: (db: HarbourOrbDb) => db.select().from(harbourTags).all(),
  imports: (db: HarbourOrbDb) => db.select().from(harbourImportSources).all(),
  roles: () => [],
};

const DEFAULT_STALE_PENDING_MS = 48 * 60 * 60 * 1000;

function enrichHarbourJobs(
  db: HarbourOrbDb,
  rows: Array<typeof harbourJobs.$inferSelect>,
): EnrichedHarbourJob[] {
  const { entityById, affSlugsByEntityId } = loadEntityMaps(db);
  const tagRows = db.select().from(harbourJobTags).all();
  const tagsByJob = new Map<string, string[]>();
  for (const r of tagRows) {
    const list = tagsByJob.get(r.job_id) ?? [];
    list.push(r.tag_slug);
    tagsByJob.set(r.job_id, list);
  }
  const entityTagRows = db.select().from(harbourEntityTags).all();
  const tagsByEntity = new Map<string, string[]>();
  for (const r of entityTagRows) {
    const list = tagsByEntity.get(r.entity_id) ?? [];
    list.push(r.tag_slug);
    tagsByEntity.set(r.entity_id, list);
  }

  return rows.map((j) => {
    const entity = entityById.get(j.entity_id);
    const pendingSlug =
      !entity && j.entity_id.startsWith("pending-company:")
        ? j.entity_id.slice("pending-company:".length)
        : "";
    const proposedNameMatch =
      !entity && j.apply_instructions
        ? /^\[Proposed new company:\s*([^\]\n]+?)(?:\s*\(https?:\/\/[^)]+\))?\]/.exec(
            j.apply_instructions,
          )
        : null;
    return {
      ...j,
      entity_slug: entity?.entity_slug ?? pendingSlug,
      entity_name: entity?.entity_name ?? proposedNameMatch?.[1]?.trim() ?? "",
      entity_logo_r2_key: entity?.entity_logo_r2_key ?? null,
      affiliations: affSlugsByEntityId.get(j.entity_id) ?? [],
      entity_tags: tagsByEntity.get(j.entity_id) ?? [],
      tags: tagsByJob.get(j.job_id) ?? [],
    };
  });
}

/**
 * Returns unreviewed `pending` jobs whose `posted_at <= now - olderThanMs`
 * (default 48h), ordered oldest-first for moderation reminders and dashboards.
 */
function queryStalePendingJobs(
  db: HarbourOrbDb,
  olderThanMs = DEFAULT_STALE_PENDING_MS,
  now = Date.now(),
): EnrichedHarbourJob[] {
  const cutoff = now - Math.max(0, olderThanMs);
  const rows = db
    .select()
    .from(harbourJobs)
    .where(
      and(
        eq(harbourJobs.job_status, "pending"),
        lte(harbourJobs.posted_at, cutoff),
      ),
    )
    .orderBy(asc(harbourJobs.posted_at))
    .all();
  return enrichHarbourJobs(db, rows);
}

export function createHarbourQueries(db: HarbourOrbDb, rebac: RebacStore) {
  function queryEntities(
    filters: HarbourEntityQuery = {},
  ): EnrichedHarbourEntity[] {
    const { entities, affSlugsByEntityId } = loadEntityMaps(db);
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
    const wantStatus = filters.status?.trim() || "published";
    const wantAff = filters.affiliation?.trim().toLowerCase();
    const wantEntitySlug = filters.entitySlug?.trim().toLowerCase();
    const wantEntityTag = filters.entityTag?.trim().toLowerCase();
    const wantTag = filters.tag?.trim().toLowerCase();
    const wantTechBoard = Boolean(filters.techBoard);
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
            .where(
              eq(
                harbourJobs.job_status,
                wantStatus as (typeof harbourJobs.$inferSelect)["job_status"],
              ),
            )
            .orderBy(desc(harbourJobs.posted_at))
            .all();

    return enrichHarbourJobs(db, rows)
      .filter((j) => {
        if (wantAff && !j.affiliations.includes(wantAff)) return false;
        if (wantEntitySlug && j.entity_slug !== wantEntitySlug) return false;
        if (wantEntityTag && !j.entity_tags.includes(wantEntityTag))
          return false;
        if (wantTag && !j.tags.includes(wantTag)) return false;
        if (wantTechBoard) {
          const isTechnicalRole = !j.tags.includes("non-technical");
          const isTechCompany = j.entity_tags.includes("tech-company");
          if (!isTechnicalRole && !isTechCompany) return false;
        }
        return matchesSearch(filters.q, [
          j.job_title,
          j.entity_name,
          j.department,
          j.workplace_type,
          j.job_location,
          j.job_description,
        ]);
      })
      .slice(0, limit);
  }

  function queryEvents(
    filters: HarbourEventQuery = {},
  ): EnrichedHarbourEvent[] {
    const { entityById, affSlugsByEntityId } = loadEntityMaps(db);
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
    const { entityById, affSlugsByEntityId } = loadEntityMaps(db);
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
    const actorDid = params.actorDid.trim();
    if (!actorDid) return [];
    const limit = clampLimit(params.limit, 100);
    const isSuperadmin = rebac.check(
      "did",
      actorDid,
      "superadmin",
      "system",
      SYSTEM_ID,
    );
    const hasSharedAuditAccess =
      isSuperadmin ||
      rebac.check("did", actorDid, "manage_jobs", "system", SYSTEM_ID);
    const scanLimit = hasSharedAuditAccess
      ? limit
      : Math.min(2000, Math.max(limit * 8, 500));
    const rows = db
      .select()
      .from(harbourAuditLog)
      .orderBy(desc(harbourAuditLog.created_at))
      .limit(scanLimit)
      .all();
    if (hasSharedAuditAccess) return rows.slice(0, limit);
    return rows
      .filter(
        (r) =>
          r.scope_entity_id !== null &&
          rebac.check(
            "did",
            actorDid,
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
        publicCompanies: [],
        relations: [],
        jobs: [],
        events: [],
        news: [],
        importSources: [],
        roleTuples: [],
        capabilityTuples: [],
        auditLog: [],
      };
    }

    const managedSet = new Set(capabilities.managedEntityIds);
    const adminSet = new Set(capabilities.adminEntityIds);

    const allEntities = queryEntities({ limit: 2000 });
    const entities = capabilities.canManageEntities
      ? allEntities
      : allEntities.filter((e) => managedSet.has(e.entity_id));
    const needsCompanyList =
      capabilities.isSuperadmin ||
      capabilities.canManageEntities ||
      capabilities.adminEntityIds.length > 0;
    const publicCompanies = needsCompanyList
      ? allEntities.filter((e) => e.entity_kind === "company")
      : [];

    const allRelations = queryEntityRelations();
    const relations = capabilities.canManageEntities
      ? allRelations
      : allRelations.filter(
          (r) =>
            managedSet.has(r.entity_id) || adminSet.has(r.related_entity_id),
        );

    const allJobs = queryJobs({ status: "all", limit: 2000 });
    const jobs = capabilities.canManageJobs
      ? allJobs
      : allJobs.filter((job) => managedSet.has(job.entity_id));

    const needsEvents =
      capabilities.canManageEvents ||
      entities.some(
        (e) => getHarbourEntityAccessPolicy(e.entity_kind).manageEvents,
      );
    const events = needsEvents
      ? capabilities.canManageEvents
        ? queryEvents({ limit: 500 })
        : queryEvents({ limit: 500 }).filter(
            (ev) =>
              ev.organizer_entity_id !== null &&
              managedSet.has(ev.organizer_entity_id),
          )
      : [];

    const news = capabilities.canManageNews ? queryNews({ limit: 500 }) : [];

    const importSources = capabilities.canManageImports
      ? queryImportSources()
      : [];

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
      publicCompanies,
      relations,
      jobs,
      events,
      news,
      importSources,
      roleTuples,
      capabilityTuples,
      auditLog,
    };
  }

  function queryViewAsAccounts(actorDid: string): HarbourViewAsAccounts {
    const isSuperadmin = rebac.check(
      "did",
      actorDid,
      "superadmin",
      "system",
      SYSTEM_ID,
    );
    if (!isSuperadmin) {
      return { roleTuples: [], capabilityTuples: [], entityNames: {} };
    }
    const allTuples = db.select().from(orbitRebacSchema.orbitTuples).all();
    const roleTuples: HarbourRoleTuple[] = allTuples
      .filter(
        (t) =>
          t.object_type === "entity" &&
          t.subject_type === "did" &&
          (t.relation === "admin" || t.relation === "moderator"),
      )
      .map((t) => ({
        entity_id: t.object_id,
        relation: t.relation as "admin" | "moderator",
        subject_did: t.subject_id,
      }));
    const capabilityTuples: HarbourCapabilityTuple[] = allTuples
      .filter(
        (t) =>
          t.object_type === "system" &&
          t.object_id === SYSTEM_ID &&
          isCapability(t.relation) &&
          t.subject_type === "did",
      )
      .map((t) => ({
        capability: t.relation as HarbourCapability,
        subject_type: "did",
        subject_id: t.subject_id,
        subject_relation: t.subject_relation || null,
      }));
    const neededEntityIds = new Set(roleTuples.map((r) => r.entity_id));
    const entityNames: Record<string, { name: string; slug: string }> = {};
    if (neededEntityIds.size > 0) {
      const rows = db
        .select({
          entity_id: harbourEntities.entity_id,
          entity_name: harbourEntities.entity_name,
          entity_slug: harbourEntities.entity_slug,
        })
        .from(harbourEntities)
        .all();
      for (const row of rows) {
        if (neededEntityIds.has(row.entity_id)) {
          entityNames[row.entity_id] = {
            name: row.entity_name,
            slug: row.entity_slug,
          };
        }
      }
    }
    return { roleTuples, capabilityTuples, entityNames };
  }

  function stalePendingModeration(
    olderThanMs?: number,
    now?: number,
  ): EnrichedHarbourJob[] {
    return queryStalePendingJobs(db, olderThanMs, now);
  }

  return {
    queryEntities,
    queryEntityRelations,
    queryJobs,
    stalePendingModeration,
    queryEvents,
    queryNews,
    queryAuditLog,
    getActorCapabilities,
    queryImportSources,
    queryManageSnapshot,
    queryViewAsAccounts,
  };
}
