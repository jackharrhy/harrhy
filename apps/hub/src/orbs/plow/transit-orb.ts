import { DurableObject } from "cloudflare:workers";
import type { DurableSqlStorage } from "@harrhy/orbit";
import type { HubEnv } from "../../env.ts";
import { armAlarm, defineSchedule, runSchedule } from "../schedule.ts";
import {
  createPlowTransitStore,
  type PlowTransitStore,
} from "./transit-store.ts";

type Store = PlowTransitStore;

const schedule = defineSchedule<"PlowTransitOrbObject", Store>({
  className: "PlowTransitOrbObject",
  orbId: "plow_transit",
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
export class PlowTransitOrbObject extends DurableObject<HubEnv> {
  private readonly storePromise: Promise<Store>;

  constructor(ctx: DurableObjectState, env: HubEnv) {
    super(ctx, env);
    this.storePromise = createPlowTransitStore(
      ctx.storage.sql as unknown as DurableSqlStorage,
      { fetchFn: (input, init) => fetch(input, init), bucket: env.PLOW_BUCKET },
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
