import { DurableObject } from "cloudflare:workers";
import { transitSchema } from "../transit-schema.gen.ts";
import { renamePlowTables } from "../rename-plow-tables.ts";
import type { DurableSqlStorage } from "@harrhy/orbit";
import type { HubEnv } from "../../env.ts";
import { armAlarm, defineSchedule, runSchedule } from "../schedule.ts";
import { createTransitStore, type TransitStore } from "./store.ts";

type Store = TransitStore;

const schedule = defineSchedule<"TransitOrbObject", Store>({
  className: "TransitOrbObject",
  orbId: "transit",
  jobs: {
    async poll({ store, log }) {
      const r = await store.poll();
      log.set({
        "plow.buses": r.buses,
        "plow.bus_positions_stored": r.stored,
      });
    },
    async routes({ store, log }) {
      log.set({ "plow.bus_routes": (await store.syncRoutes()).routes });
    },
    async archive({ store, log }) {
      log.set({
        "plow.bus_days_archived": (await store.archiveExpiredDays()).length,
      });
    },
  },
  // Route outlines missing (fresh object, failed first sync): fetch them now.
  forceDue: (job, store) => job === "routes" && !store.hasRoutes(),
});

/** Singleton: Metrobus buses now, their route outlines, and every bus position kept long term. */
export class TransitOrbObject extends DurableObject<HubEnv> {
  private readonly storePromise: Promise<Store>;

  constructor(ctx: DurableObjectState, env: HubEnv) {
    super(ctx, env);
    const sql = ctx.storage.sql as unknown as DurableSqlStorage;
    renamePlowTables(sql, transitSchema);
    this.storePromise = createTransitStore(sql, {
      fetchFn: (input, init) => fetch(input, init),
      bucket: env.PLOW_BUCKET,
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

  async live() {
    return (await this.storePromise).live();
  }

  async routes() {
    return (await this.storePromise).routes();
  }

  async lateness(days: number) {
    return (await this.storePromise).lateness(days);
  }
}
