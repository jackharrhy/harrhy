import { DurableObject } from "cloudflare:workers";
import type {
  DurableSqlStorage,
  OrbInvokePrincipal,
  OrbManifest,
} from "@harrhy/orbit";
import { getOperatorDid, type HubEnv } from "../../env.ts";
import { armAlarm, defineSchedule, runSchedule } from "../schedule.ts";
import { createPowerStore, type PowerStore } from "./store.ts";

const schedule = defineSchedule<"PowerOrbObject", PowerStore>({
  className: "PowerOrbObject",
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
export class PowerOrbObject extends DurableObject<HubEnv> {
  private readonly storePromise: Promise<PowerStore>;

  constructor(ctx: DurableObjectState, env: HubEnv) {
    super(ctx, env);
    const sql = ctx.storage.sql as unknown as DurableSqlStorage;
    this.storePromise = createPowerStore(sql, {
      fetchFn: (input, init) => fetch(input, init),
      operatorDid: getOperatorDid(env),
    });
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
