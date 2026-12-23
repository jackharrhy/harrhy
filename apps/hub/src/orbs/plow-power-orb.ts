import { DurableObject } from "cloudflare:workers";
import type { DurableSqlStorage } from "@harrhy/orbit";
import type { HubEnv } from "../env.ts";
import { runHubOrbOperationLog } from "../logging.ts";
import {
  createPlowPowerStore,
  type PlowPowerStore,
} from "./plow-power-store.ts";

/** Newfoundland Power's map updates every few minutes. */
const POWER_POLL_MS = 2 * 60_000;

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

  /** Idempotent: arms the polling alarm. */
  async start(): Promise<void> {
    if ((await this.ctx.storage.getAlarm()) === null) {
      await this.ctx.storage.setAlarm(Date.now());
    }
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

  async alarm(): Promise<void> {
    const store = await this.storePromise;
    try {
      await runHubOrbOperationLog(
        this.env,
        (p) => this.ctx.waitUntil(p),
        { operation: "orb.plow_power.poll", "orb.id": "plow_power" },
        async (log) => {
          try {
            const r = await store.poll();
            log.set({
              "plow.power_outages": r.outages,
              "plow.power_customers": r.customers,
              "plow.power_areas": r.areas,
              ...(r.syncedAreas === null
                ? {}
                : { "plow.power_areas_synced": r.syncedAreas }),
            });
          } catch (err) {
            log.warn("plow.power_poll", { error: String(err) });
          }
        },
      );
    } finally {
      await this.ctx.storage.setAlarm(Date.now() + POWER_POLL_MS);
    }
  }
}
