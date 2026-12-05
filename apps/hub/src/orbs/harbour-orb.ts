import { DurableObject } from "cloudflare:workers";
import type { DurableSqlStorage } from "@harrhy/orbit";
import { getOperatorDid, type HubEnv } from "../env.ts";
import { runHubOrbOperationLog } from "../logging.ts";
import {
  createHarbourStore,
  type EnrichedHarbourEntity,
  type EnrichedHarbourEvent,
  type EnrichedHarbourJob,
  type EnrichedHarbourNews,
  type HarbourActorCapabilities,
  type HarbourAuditRow,
  type HarbourEntityQuery,
  type HarbourEntityRelationRow,
  type HarbourEventQuery,
  type HarbourImportSourceRow,
  type HarbourJobQuery,
  type HarbourManageSnapshot,
  type HarbourNewsQuery,
  type HarbourPartnerPolicyRow,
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

  async queryEntities(
    filters: HarbourEntityQuery = {},
  ): Promise<EnrichedHarbourEntity[]> {
    return (await this.storePromise).queryEntities(filters);
  }

  async queryEntityRelations(): Promise<HarbourEntityRelationRow[]> {
    return (await this.storePromise).queryEntityRelations();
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
