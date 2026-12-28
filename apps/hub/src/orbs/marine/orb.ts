import { DurableObject } from "cloudflare:workers";
import type {
  DurableSqlStorage,
  OrbInvokePrincipal,
  OrbManifest,
} from "@harrhy/orbit";
import { getOperatorDid, type HubEnv } from "../../env.ts";
import { armAlarm, defineSchedule, runSchedule } from "../schedule.ts";
import { createMarineStore, type MarineStore } from "./store.ts";

const schedule = defineSchedule<"MarineOrbObject", MarineStore>({
  className: "MarineOrbObject",
  jobs: {
    async tides({ store, log }) {
      const r = await store.syncTides();
      log.set({ "marine.tide_stations": r.stations, "marine.tide_obs": r.obs });
    },
    async buoys({ store, log }) {
      const r = await store.syncBuoys();
      log.set({ "marine.buoys": r.buoys, "marine.buoy_obs": r.obs });
    },
    async archive({ store, log }) {
      log.set({
        "marine.days_archived": (await store.archiveExpiredDays()).length,
      });
    },
  },
  forceDue: (job, store) =>
    (job === "tides" && !store.hasTides()) ||
    (job === "buoys" && !store.hasBuoys()),
});

/** Singleton: CHS IWLS harbour tides and SmartAtlantic ERDDAP buoys with R2 archival. */
export class MarineOrbObject extends DurableObject<HubEnv> {
  private readonly storePromise: Promise<MarineStore>;

  constructor(ctx: DurableObjectState, env: HubEnv) {
    super(ctx, env);
    const sql = ctx.storage.sql as unknown as DurableSqlStorage;
    this.storePromise = createMarineStore(sql, {
      fetchFn: (input, init) => fetch(input, init),
      bucket: env.PLOW_BUCKET,
      operatorDid: getOperatorDid(env),
    });
  }

  async start(): Promise<void> {
    await armAlarm(this.ctx.storage);
  }

  async alarm(): Promise<void> {
    await runSchedule(schedule, {
      ctx: this.ctx,
      env: this.env,
      store: await this.storePromise,
    });
  }

  async tides(station?: string | null) {
    return (await this.storePromise).tides(station);
  }

  async tideHistory(opts: {
    station?: string | null;
    sinceMs: number;
    untilMs: number;
  }) {
    return (await this.storePromise).tideHistory(opts);
  }

  async buoys() {
    return (await this.storePromise).buoys();
  }

  async buoyHistory(opts: {
    buoy?: string | null;
    sinceMs: number;
    untilMs: number;
  }) {
    return (await this.storePromise).buoyHistory(opts);
  }

  async describeOrb(): Promise<OrbManifest> {
    return (await this.storePromise).describe();
  }

  async invokeOrb(
    op: string,
    input: unknown,
    principal: OrbInvokePrincipal | null,
  ): Promise<unknown> {
    return (await this.storePromise).invoke(op, input, principal);
  }
}
