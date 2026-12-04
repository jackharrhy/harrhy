import { DurableObject } from "cloudflare:workers";
import {
  createOrbDrizzle,
  syncDrizzleSchema,
  type DurableSqlStorage,
} from "@harrhy/orbit";
import { getOperatorDid, type HubEnv } from "../env.ts";
import {
  createHarbourStore,
  harbourOrbSchema,
  type EnrichedHarbourEvent,
  type EnrichedHarbourJob,
  type EnrichedHarbourNews,
  type EnrichedHarbourOrg,
  type HarbourAuditRow,
  type HarbourEventQuery,
  type HarbourJobQuery,
  type HarbourNewsQuery,
  type HarbourOrgQuery,
  type HarbourPersonRow,
  type HarbourProjectRow,
} from "./harbour-store.ts";

export class HarbourOrbObject extends DurableObject<HubEnv> {
  private readonly store: ReturnType<typeof createHarbourStore>;

  constructor(ctx: DurableObjectState, env: HubEnv) {
    super(ctx, env);
    const sql = ctx.storage.sql as unknown as DurableSqlStorage;
    syncDrizzleSchema(sql, harbourOrbSchema);
    const db = createOrbDrizzle(sql, harbourOrbSchema);
    const operatorDid = getOperatorDid(env);
    this.store = createHarbourStore(db, {
      bootstrapSuperadminDids: operatorDid ? [operatorDid] : [],
    });
  }

  queryOrganizations(filters: HarbourOrgQuery = {}): EnrichedHarbourOrg[] {
    return this.store.queryOrganizations(filters);
  }

  queryJobs(filters: HarbourJobQuery = {}): EnrichedHarbourJob[] {
    return this.store.queryJobs(filters);
  }

  queryEvents(filters: HarbourEventQuery = {}): EnrichedHarbourEvent[] {
    return this.store.queryEvents(filters);
  }

  queryNews(filters: HarbourNewsQuery = {}): EnrichedHarbourNews[] {
    return this.store.queryNews(filters);
  }

  queryPeople(
    filters: { q?: string; limit?: number } = {},
  ): HarbourPersonRow[] {
    return this.store.queryPeople(filters);
  }

  queryProjects(
    filters: { orgSlug?: string; q?: string; limit?: number } = {},
  ): HarbourProjectRow[] {
    return this.store.queryProjects(filters);
  }

  queryAuditLog(params: {
    actorDid: string;
    limit?: number;
  }): HarbourAuditRow[] {
    return this.store.queryAuditLog(params);
  }

  mutate(
    opName: string,
    actorDid: string,
    payload: Record<string, unknown>,
  ): unknown {
    switch (opName) {
      case "upsertOrganization":
        return this.store.upsertOrganization(actorDid, payload as never);
      case "deleteOrganization":
        return this.store.deleteOrganization(
          actorDid,
          String(payload.org_id ?? ""),
        );
      case "setAffiliation":
        return this.store.setAffiliation(actorDid, payload as never);
      case "removeAffiliation":
        return this.store.removeAffiliation(actorDid, payload as never);
      case "upsertPerson":
        return this.store.upsertPerson(actorDid, payload as never);
      case "deletePerson":
        return this.store.deletePerson(
          actorDid,
          String(payload.person_id ?? ""),
        );
      case "upsertProject":
        return this.store.upsertProject(actorDid, payload as never);
      case "deleteProject":
        return this.store.deleteProject(
          actorDid,
          String(payload.project_id ?? ""),
        );
      case "upsertJob":
        return this.store.upsertJob(actorDid, payload as never);
      case "moderateJob":
        return this.store.moderateJob(actorDid, payload as never);
      case "deleteJob":
        return this.store.deleteJob(actorDid, String(payload.job_id ?? ""));
      case "upsertEvent":
        return this.store.upsertEvent(actorDid, payload as never);
      case "deleteEvent":
        return this.store.deleteEvent(actorDid, String(payload.event_id ?? ""));
      case "upsertNewsItem":
        return this.store.upsertNewsItem(actorDid, payload as never);
      case "deleteNewsItem":
        return this.store.deleteNewsItem(
          actorDid,
          String(payload.news_id ?? ""),
        );
      case "upsertTag":
        return this.store.upsertTag(actorDid, payload as never);
      case "setEntityTags":
        return this.store.setEntityTags(actorDid, payload as never);
      case "upsertImportSource":
        return this.store.upsertImportSource(actorDid, payload as never);
      case "recordImportRun":
        return this.store.recordImportRun(actorDid, payload as never);
      case "setPartnerPolicy":
        return this.store.setPartnerPolicy(actorDid, payload as never);
      case "grantRole":
        return this.store.grantRole(actorDid, payload as never);
      case "revokeRole":
        return this.store.revokeRole(actorDid, payload as never);
      default:
        throw new Error(`Unknown HarbourOrb operation: ${opName}`);
    }
  }
}
