import { DurableObject } from "cloudflare:workers";
import type {
  DurableSqlStorage,
  OrbInvokePrincipal,
  OrbManifest,
} from "@harrhy/orbit";
import { getOperatorDid, type HubEnv } from "../../env.ts";
import { armAlarm, defineSchedule, runSchedule } from "../schedule.ts";
import { createFoodStore, type FoodStore } from "./store.ts";

const schedule = defineSchedule<"FoodOrbObject", FoodStore>({
  className: "FoodOrbObject",
  jobs: {
    async poll({ store, log }) {
      log.set({ "food.inspections": (await store.poll()).inspections });
    },
  },
  forceDue: (_job, store) => !store.hasData(),
});

/** Singleton: Service NL food premises inspection report metadata archive. */
export class FoodOrbObject extends DurableObject<HubEnv> {
  private readonly storePromise: Promise<FoodStore>;

  constructor(ctx: DurableObjectState, env: HubEnv) {
    super(ctx, env);
    const sql = ctx.storage.sql as unknown as DurableSqlStorage;
    this.storePromise = createFoodStore(sql, {
      fetchFn: (input, init) => fetch(input, init),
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

  async list(opts?: { page?: number; region?: string; q?: string }) {
    return (await this.storePromise).list(opts);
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
