import { DurableObject } from "cloudflare:workers";
import type {
  DurableSqlStorage,
  OrbInvokePrincipal,
  OrbManifest,
} from "@harrhy/orbit";
import { getOperatorDid, type HubEnv } from "../../env.ts";
import { armAlarm, defineSchedule, runSchedule } from "../schedule.ts";
import { createRoadsStore, type RoadsStore } from "./store.ts";

const schedule = defineSchedule<"RoadsOrbObject", RoadsStore>({
  className: "RoadsOrbObject",
  jobs: {
    async conditions({ store, log }) {
      const r = await store.pollConditions();
      log.set({
        "roads.conditions_active": r.active,
        "roads.conditions_changed": r.changed,
      });
    },
    async events({ store, log }) {
      const r = await store.pollEvents();
      log.set({
        "roads.events_active": r.active,
        "roads.events_changed": r.changed,
      });
    },
  },
  forceDue: (job, store) =>
    (job === "conditions" && !store.hasConditions()) ||
    (job === "events" && !store.hasEvents()),
});

/** Singleton: 511 NL winter highway conditions & road events with span history. */
export class RoadsOrbObject extends DurableObject<HubEnv> {
  private readonly storePromise: Promise<RoadsStore>;

  constructor(ctx: DurableObjectState, env: HubEnv) {
    super(ctx, env);
    const sql = ctx.storage.sql as unknown as DurableSqlStorage;
    this.storePromise = createRoadsStore(sql, {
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

  async conditions(opts?: {
    includeHistory?: boolean;
    sinceMs?: number;
    untilMs?: number;
  }) {
    return (await this.storePromise).conditions(opts);
  }

  async events(opts?: {
    includeHistory?: boolean;
    sinceMs?: number;
    untilMs?: number;
  }) {
    return (await this.storePromise).events(opts);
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
