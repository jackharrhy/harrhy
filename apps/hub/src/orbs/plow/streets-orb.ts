import { DurableObject } from "cloudflare:workers";
import type { DurableSqlStorage } from "@harrhy/orbit";
import { getPlowSourceStub, type HubEnv } from "../../env.ts";
import { armAlarm, defineSchedule, runSchedule } from "../schedule.ts";
import {
  createPlowStreetsStore,
  type PlowStreetsStore,
} from "./streets-store.ts";

/** The only city whose streets layer we have. */
const STREETS_SOURCE = "st_johns";

type Store = PlowStreetsStore;

const schedule = defineSchedule<"PlowStreetsOrbObject", Store>({
  className: "PlowStreetsOrbObject",
  orbId: "plow_streets",
  jobs: {
    async sync({ store, log }) {
      log.set({ "plow.street_segments": (await store.syncStreets()).segments });
    },
    async match({ store, log, storage }) {
      const cursor = (await storage.get<number>("matched_until")) ?? null;
      const r = await store.matchPasses(cursor);
      await storage.put("matched_until", r.until);
      log.set({
        "plow.street_pings": r.pings,
        "plow.street_passes": r.passes,
        "plow.street_passes_added": r.added,
      });
    },
    async snow_removal({ store, log }) {
      const r = await store.pollSnowRemoval();
      log.set({
        "plow.snow_removal_notices": r.notices,
        "plow.snow_removal_added": r.added,
      });
    },
    prune({ store, log }) {
      log.set({ "plow.street_passes_pruned": store.prunePasses().pruned });
    },
  },
});

/** Singleton: St. John's street priority, when plows last passed each street, and snow-removal notices. */
export class PlowStreetsOrbObject extends DurableObject<HubEnv> {
  private readonly storePromise: Promise<Store>;

  constructor(ctx: DurableObjectState, env: HubEnv) {
    super(ctx, env);
    this.storePromise = createPlowStreetsStore(
      ctx.storage.sql as unknown as DurableSqlStorage,
      {
        fetchFn: (input, init) => fetch(input, init),
        readTrails: (since, until) =>
          getPlowSourceStub(env, STREETS_SOURCE).coverage(STREETS_SOURCE, {
            since,
            until,
          }),
      },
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

  async streets() {
    return (await this.storePromise).streets();
  }

  async passes() {
    return (await this.storePromise).passes();
  }

  async segmentPasses(segmentId: number) {
    return (await this.storePromise).segmentPasses(segmentId);
  }

  async snowRemoval() {
    return (await this.storePromise).snowRemoval();
  }
}
