import { DurableObject } from "cloudflare:workers";
import type { DurableSqlStorage } from "@harrhy/orbit";
import { getOperatorDid, type HubEnv } from "../env.ts";
import { runHubOrbOperationLog } from "../logging.ts";
import {
  createHarbourStore,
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
  type HarbourStore,
} from "./harbour-store.ts";

export class HarbourOrbObject extends DurableObject<HubEnv> {
  private readonly storePromise: Promise<HarbourStore>;

  constructor(ctx: DurableObjectState, env: HubEnv) {
    super(ctx, env);
    const sql = ctx.storage.sql as unknown as DurableSqlStorage;
    const operatorDid = getOperatorDid(env);
    this.storePromise = createHarbourStore(sql, {
      bootstrapSuperadminDids: operatorDid ? [operatorDid] : [],
      aroundCall: (info, next) =>
        runHubOrbOperationLog(
          this.env,
          (p) => this.ctx.waitUntil(p),
          {
            operation: `orb.harbour.${info.method}`,
            "orb.id": "harbour",
            "orb.transport": info.via,
            "site.id": "siliconharbour",
            "actor.did": info.principal,
          },
          next,
        ),
    });
  }

  async queryOrganizations(
    filters: HarbourOrgQuery = {},
  ): Promise<EnrichedHarbourOrg[]> {
    return (await this.storePromise).queryOrganizations(filters);
  }

  async queryJobs(
    filters: HarbourJobQuery = {},
  ): Promise<EnrichedHarbourJob[]> {
    return (await this.storePromise).queryJobs(filters);
  }

  async queryEvents(
    filters: HarbourEventQuery = {},
  ): Promise<EnrichedHarbourEvent[]> {
    return (await this.storePromise).queryEvents(filters);
  }

  async queryNews(
    filters: HarbourNewsQuery = {},
  ): Promise<EnrichedHarbourNews[]> {
    return (await this.storePromise).queryNews(filters);
  }

  async queryPeople(
    filters: { q?: string; limit?: number } = {},
  ): Promise<HarbourPersonRow[]> {
    return (await this.storePromise).queryPeople(filters);
  }

  async queryProjects(
    filters: { orgSlug?: string; q?: string; limit?: number } = {},
  ): Promise<HarbourProjectRow[]> {
    return (await this.storePromise).queryProjects(filters);
  }

  async queryAuditLog(params: {
    actorDid: string;
    limit?: number;
  }): Promise<HarbourAuditRow[]> {
    return (await this.storePromise).queryAuditLog(params);
  }

  async getActorCapabilities(
    actorDid: string,
  ): Promise<HarbourActorCapabilities> {
    return (await this.storePromise).getActorCapabilities(actorDid);
  }

  async queryPartnerPolicies(): Promise<HarbourPartnerPolicyRow[]> {
    return (await this.storePromise).queryPartnerPolicies();
  }

  async queryImportSources(): Promise<HarbourImportSourceRow[]> {
    return (await this.storePromise).queryImportSources();
  }

  async queryAffiliations(): Promise<HarbourAffiliationRow[]> {
    return (await this.storePromise).queryAffiliations();
  }

  async queryManageSnapshot(actorDid: string): Promise<HarbourManageSnapshot> {
    return (await this.storePromise).queryManageSnapshot(actorDid);
  }

  async mutate(
    opName: string,
    actorDid: string,
    payload: Record<string, unknown>,
  ): Promise<unknown> {
    return (await this.storePromise).mutate(opName, actorDid, payload);
  }
}
