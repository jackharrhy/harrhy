import { DurableObject } from "cloudflare:workers";
import type {
  DurableSqlStorage,
  OrbInvokePrincipal,
  OrbManifest,
} from "@harrhy/orbit";
import { getOperatorDid, type HubEnv } from "../../env.ts";
import { armAlarm, defineSchedule, runSchedule } from "../schedule.ts";
import { createFerriesStore, type FerriesStore } from "./store.ts";

const schedule = defineSchedule<"FerriesOrbObject", FerriesStore>({
  className: "FerriesOrbObject",
  jobs: {
    async poll({ store, log }) {
      const r = await store.poll();
      log.set({
        "ferries.active": r.active,
        "ferries.changed": r.changed,
      });
    },
  },
  forceDue: (_job, store) => !store.hasData(),
});

/** Singleton: 511 NL provincial ferry terminal statuses with span history. */
export class FerriesOrbObject extends DurableObject<HubEnv> {
  private readonly storePromise: Promise<FerriesStore>;

  constructor(ctx: DurableObjectState, env: HubEnv) {
    super(ctx, env);
    const sql = ctx.storage.sql as unknown as DurableSqlStorage;
    this.storePromise = createFerriesStore(sql, {
      fetchFn: (input, init) => fetch(input, init),
      apiKey: env.NL511_API_KEY,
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

  async list(opts?: {
    includeHistory?: boolean;
    sinceMs?: number;
    untilMs?: number;
  }) {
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
