import { DurableObject } from "cloudflare:workers";
import { closuresSchema } from "../closures-schema.gen.ts";
import { renamePlowTables } from "../rename-plow-tables.ts";
import type { DurableSqlStorage } from "@harrhy/orbit";
import type { HubEnv } from "../../env.ts";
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
  orbId: "closures",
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
    renamePlowTables(sql, closuresSchema);
    this.storePromise = createClosuresStore(sql, {
      fetchFn: (input, init) => fetch(input, init),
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
}
