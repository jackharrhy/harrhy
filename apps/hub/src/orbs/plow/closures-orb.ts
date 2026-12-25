import { DurableObject } from "cloudflare:workers";
import type { DurableSqlStorage } from "@harrhy/orbit";
import type { HubEnv } from "../../env.ts";
import {
  armAlarm,
  defineSchedule,
  lastJobRun,
  runSchedule,
} from "../schedule.ts";
import {
  createPlowClosuresStore,
  type PlowClosuresStore,
} from "./closures-store.ts";

type Store = PlowClosuresStore;

const schedule = defineSchedule<"PlowClosuresOrbObject", Store>({
  className: "PlowClosuresOrbObject",
  orbId: "plow_closures",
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
export class PlowClosuresOrbObject extends DurableObject<HubEnv> {
  private readonly storePromise: Promise<Store>;

  constructor(ctx: DurableObjectState, env: HubEnv) {
    super(ctx, env);
    this.storePromise = createPlowClosuresStore(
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
}
