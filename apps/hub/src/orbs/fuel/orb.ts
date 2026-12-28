import { DurableObject } from "cloudflare:workers";
import type {
  DurableSqlStorage,
  OrbInvokePrincipal,
  OrbManifest,
} from "@harrhy/orbit";
import { getOperatorDid, type HubEnv } from "../../env.ts";
import { armAlarm, defineSchedule, runSchedule } from "../schedule.ts";
import { createFuelStore, type FuelStore } from "./store.ts";

const schedule = defineSchedule<"FuelOrbObject", FuelStore>({
  className: "FuelOrbObject",
  jobs: {
    async poll({ store, log }) {
      log.set({ "fuel.products": (await store.poll()).products });
    },
  },
  forceDue: (_job, store) => !store.hasData(),
});

/** Singleton: NL PUB regulated maximum petroleum prices and permanent historical series. */
export class FuelOrbObject extends DurableObject<HubEnv> {
  private readonly storePromise: Promise<FuelStore>;

  constructor(ctx: DurableObjectState, env: HubEnv) {
    super(ctx, env);
    const sql = ctx.storage.sql as unknown as DurableSqlStorage;
    this.storePromise = createFuelStore(sql, {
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

  async snapshot() {
    return (await this.storePromise).snapshot();
  }

  async history(opts?: {
    sinceMs?: number;
    untilMs?: number;
    product?: string | null;
  }) {
    return (await this.storePromise).history(opts);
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
