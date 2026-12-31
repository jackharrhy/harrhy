import { DurableObject } from "cloudflare:workers";
import type {
  DurableSqlStorage,
  OrbInvokePrincipal,
  OrbManifest,
} from "@harrhy/orbit";
import { getOperatorDid, type HubEnv } from "../../env.ts";
import { runHubOrbOperationLog } from "../../logging.ts";
import type {
  HistoricalSluggersExport,
  SluggersImportReport,
} from "./importer.ts";
import {
  createSluggersStore,
  type SluggersLeagueArchive,
  type SluggersLeagueSummary,
  type SluggersStore,
} from "./store.ts";

/**
 * Multi-tenant per-league Data Orb for `sluggers.harrhy.xyz` (`league:<slug>`).
 * Each league owns an isolated SQLite database containing its character/Mii
 * stat catalog, chemistry graph, teams, lineups, frozen match box scores,
 * trades, and event history.
 */
export class SluggersOrbObject extends DurableObject<HubEnv> {
  private storePromise: Promise<SluggersStore> | null = null;

  private getStore(): Promise<SluggersStore> {
    if (!this.storePromise) {
      const sql = (this.ctx.storage as unknown as { sql: DurableSqlStorage })
        .sql;
      this.storePromise = createSluggersStore(sql, {
        operatorDid: getOperatorDid(this.env),
      });
    }
    return this.storePromise;
  }

  async summary(): Promise<SluggersLeagueSummary> {
    const store = await this.getStore();
    return store.summary();
  }

  async readArchive(): Promise<SluggersLeagueArchive> {
    const store = await this.getStore();
    return store.readArchive();
  }

  async importHistoricalArchive(
    payload: HistoricalSluggersExport,
  ): Promise<SluggersImportReport> {
    const store = await this.getStore();
    return store.importHistoricalArchive(payload);
  }

  async updateLeagueMeta(input: {
    slug: string;
    name: string;
    visibility: string;
    emoji?: string | null;
    theme?: string | null;
  }): Promise<void> {
    const store = await this.getStore();
    store.updateLeagueMeta(input);
  }

  async describeOrb(): Promise<OrbManifest> {
    const store = await this.getStore();
    return store.describe();
  }

  async invokeOrb(
    op: string,
    params: unknown,
    principal: OrbInvokePrincipal | null,
  ): Promise<unknown> {
    const store = await this.getStore();
    return runHubOrbOperationLog(
      this.env,
      (p) => this.ctx.waitUntil(p),
      {
        orb: "do:SluggersOrbObject",
        op,
        "orb.transport": "rpc",
      },
      () => store.invoke(op, params, principal),
    );
  }
}
