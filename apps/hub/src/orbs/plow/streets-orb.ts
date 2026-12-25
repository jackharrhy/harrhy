import { DurableObject } from "cloudflare:workers";
import type { DurableSqlStorage } from "@harrhy/orbit";
import { getPlowSourceStub, type HubEnv } from "../../env.ts";
import { runHubOrbOperationLog } from "../../logging.ts";
import {
  createPlowStreetsStore,
  type PlowStreetsStore,
} from "./streets-store.ts";

/** The only city whose streets layer we have. */
const STREETS_SOURCE = "st_johns";
const MATCH_MS = 2 * 60_000;
const SNOW_REMOVAL_MS = 15 * 60_000;
const SYNC_MS = 24 * 60 * 60_000;
const PRUNE_MS = 24 * 60 * 60_000;

/** Singleton: St. John's street priority, when plows last passed each street, and snow-removal notices. */
export class PlowStreetsOrbObject extends DurableObject<HubEnv> {
  private readonly storePromise: Promise<PlowStreetsStore>;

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
    if ((await this.ctx.storage.getAlarm()) === null) {
      await this.ctx.storage.setAlarm(Date.now());
    }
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

  /** Runs `task` when `key` last ran at least `every` ago. */
  private async due(key: string, every: number, task: () => Promise<void>) {
    const now = Date.now();
    if (now - ((await this.ctx.storage.get<number>(key)) ?? 0) < every) return;
    await task();
    await this.ctx.storage.put(key, now);
  }

  async alarm(): Promise<void> {
    const store = await this.storePromise;
    try {
      await runHubOrbOperationLog(
        this.env,
        (p) => this.ctx.waitUntil(p),
        { operation: "orb.plow_streets.poll", "orb.id": "plow_streets" },
        async (log) => {
          const run = async (name: string, task: () => Promise<void>) => {
            try {
              await task();
            } catch (err) {
              log.warn(`plow.streets_${name}`, { error: String(err) });
            }
          };
          await run("sync", () =>
            this.due("synced_at", SYNC_MS, async () => {
              const r = await store.syncStreets();
              log.set({ "plow.street_segments": r.segments });
            }),
          );
          await run("match", async () => {
            const cursor =
              (await this.ctx.storage.get<number>("matched_until")) ?? null;
            const r = await store.matchPasses(cursor);
            await this.ctx.storage.put("matched_until", r.until);
            log.set({
              "plow.street_pings": r.pings,
              "plow.street_passes": r.passes,
              "plow.street_passes_added": r.added,
            });
          });
          await run("snow_removal", () =>
            this.due("snow_removal_at", SNOW_REMOVAL_MS, async () => {
              const r = await store.pollSnowRemoval();
              log.set({
                "plow.snow_removal_notices": r.notices,
                "plow.snow_removal_added": r.added,
              });
            }),
          );
          await run("prune", () =>
            this.due("pruned_at", PRUNE_MS, async () => {
              log.set({
                "plow.street_passes_pruned": store.prunePasses().pruned,
              });
            }),
          );
        },
      );
    } finally {
      await this.ctx.storage.setAlarm(Date.now() + MATCH_MS);
    }
  }
}
