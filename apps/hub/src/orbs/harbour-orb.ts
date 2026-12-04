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
  type HarbourActorCapabilities,
  type HarbourAffiliationRow,
  type HarbourAuditRow,
  type HarbourEventQuery,
  type HarbourImportSourceRow,
  type HarbourJobQuery,
  type HarbourManageSnapshot,
  type HarbourNewsQuery,
  type HarbourOrgQuery,
  type HarbourPartnerPolicyRow,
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

  getActorCapabilities(actorDid: string): HarbourActorCapabilities {
    return this.store.getActorCapabilities(actorDid);
  }

  queryPartnerPolicies(): HarbourPartnerPolicyRow[] {
    return this.store.queryPartnerPolicies();
  }

  queryImportSources(): HarbourImportSourceRow[] {
    return this.store.queryImportSources();
  }

  queryAffiliations(): HarbourAffiliationRow[] {
    return this.store.queryAffiliations();
  }

  queryManageSnapshot(actorDid: string): HarbourManageSnapshot {
    return this.store.queryManageSnapshot(actorDid);
  }

  mutate(
    opName: string,
    actorDid: string,
    payload: Record<string, unknown>,
  ): unknown {
    return this.store.mutate(opName, actorDid, payload);
  }
}
