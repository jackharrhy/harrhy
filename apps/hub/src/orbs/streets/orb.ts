import { DurableObject } from "cloudflare:workers";
import type {
  DurableSqlStorage,
  OrbInvokePrincipal,
  OrbManifest,
} from "@harrhy/orbit";
import { getOperatorDid, getPlowSourceStub, type HubEnv } from "../../env.ts";
import { armAlarm, defineSchedule, runSchedule } from "../schedule.ts";
import { createStreetsStore, type StreetsStore } from "./store.ts";

/** The only city whose streets layer we have. */
const STREETS_SOURCE = "st_johns";

type Store = StreetsStore;

const schedule = defineSchedule<"StreetsOrbObject", Store>({
  className: "StreetsOrbObject",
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
export class StreetsOrbObject extends DurableObject<HubEnv> {
  private readonly storePromise: Promise<Store>;

  constructor(ctx: DurableObjectState, env: HubEnv) {
    super(ctx, env);
    const sql = ctx.storage.sql as unknown as DurableSqlStorage;
    this.storePromise = createStreetsStore(sql, {
      fetchFn: (input, init) => fetch(input, init),
      operatorDid: getOperatorDid(env),
      readTrails: (since, until) =>
        getPlowSourceStub(env, STREETS_SOURCE).coverage(STREETS_SOURCE, {
          since,
          until,
        }),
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
