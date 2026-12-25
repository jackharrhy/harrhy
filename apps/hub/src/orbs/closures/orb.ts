import { DurableObject } from "cloudflare:workers";
import type {
  DurableSqlStorage,
  OrbInvokePrincipal,
  OrbManifest,
} from "@harrhy/orbit";
import { getOperatorDid, type HubEnv } from "../../env.ts";
import {
  armAlarm,
  defineSchedule,
  lastJobRun,
  runSchedule,
} from "../schedule.ts";
import { createClosuresStore, type ClosuresStore } from "./store.ts";

type Store = ClosuresStore;

const schedule = defineSchedule<"ClosuresOrbObject", Store>({
  className: "ClosuresOrbObject",
  jobs: {
    async schools({ store, log }) {
      const r = await store.pollSchools();
      log.set({
        "plow.schools_listed": r.listed,
        "plow.schools_opened": r.opened,
        "plow.schools_ended": r.ended,
      });
    },
    async notices({ store, log }) {
      const r = await store.pollNotices();
      log.set({ "plow.notices_added": r.added });
      if (r.failed.length)
        log.warn("plow.closures_feeds", { failed: r.failed.join(", ") });
    },
  },
});

/** Singleton: NL Schools closures and town storm notices, with history. */
export class ClosuresOrbObject extends DurableObject<HubEnv> {
  private readonly storePromise: Promise<Store>;

  constructor(ctx: DurableObjectState, env: HubEnv) {
    super(ctx, env);
    const sql = ctx.storage.sql as unknown as DurableSqlStorage;
    this.storePromise = createClosuresStore(sql, {
      fetchFn: (input, init) => fetch(input, init),
      operatorDid: getOperatorDid(env),
      readChecked: async () => {
        const [schools, notices] = await Promise.all([
          lastJobRun(ctx.storage, "schools"),
          lastJobRun(ctx.storage, "notices"),
        ]);
        return { schools, notices };
      },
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
    const [store, schools, notices] = await Promise.all([
      this.storePromise,
      lastJobRun(this.ctx.storage, "schools"),
      lastJobRun(this.ctx.storage, "notices"),
    ]);
    return store.snapshot({ schools, notices });
  }

  async schoolHistory(days: number) {
    return (await this.storePromise).schoolHistory(days);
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
