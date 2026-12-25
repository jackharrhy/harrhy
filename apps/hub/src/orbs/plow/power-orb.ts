import { DurableObject } from "cloudflare:workers";
import type { DurableSqlStorage } from "@harrhy/orbit";
import type { HubEnv } from "../../env.ts";
import { armAlarm, defineSchedule, runSchedule } from "../schedule.ts";
import { createPlowPowerStore, type PlowPowerStore } from "./power-store.ts";

const schedule = defineSchedule<"PlowPowerOrbObject", PlowPowerStore>({
  className: "PlowPowerOrbObject",
  orbId: "plow_power",
  jobs: {
    async poll({ store, log }) {
      const r = await store.poll();
      log.set({
        "plow.power_outages": r.outages,
        "plow.power_customers": r.customers,
        "plow.power_areas": r.areas,
        ...(r.syncedAreas === null
          ? {}
          : { "plow.power_areas_synced": r.syncedAreas }),
      });
    },
  },
});

/** Singleton: Newfoundland Power outages and the history their own map doesn't keep. */
export class PlowPowerOrbObject extends DurableObject<HubEnv> {
  private readonly storePromise: Promise<PlowPowerStore>;

  constructor(ctx: DurableObjectState, env: HubEnv) {
    super(ctx, env);
    this.storePromise = createPlowPowerStore(
      ctx.storage.sql as unknown as DurableSqlStorage,
      { fetchFn: (input, init) => fetch(input, init) },
    );
  }

  /** Idempotent: arms the alarm. */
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

  async snapshot() {
    return (await this.storePromise).snapshot();
  }

  async history(days: number) {
    return (await this.storePromise).history(days);
  }

  async areaHistory(key: string) {
    return (await this.storePromise).areaHistory(key);
  }
}
