import { DurableObject } from "cloudflare:workers";
import type { DurableSqlStorage } from "@harrhy/orbit";
import type { HubEnv } from "../../env.ts";
import { runHubOrbOperationLog } from "../../logging.ts";
import {
  createPlowTransitStore,
  type PlowTransitStore,
} from "./transit-store.ts";

/** FleetView updates every 15 seconds or so. */
const POLL_MS = 20_000;
const ROUTES_MS = 24 * 60 * 60_000;
const ARCHIVE_MS = 6 * 60 * 60_000;

/** Singleton: Metrobus buses now, their route outlines, and every bus position kept long term. */
export class PlowTransitOrbObject extends DurableObject<HubEnv> {
  private readonly storePromise: Promise<PlowTransitStore>;

  constructor(ctx: DurableObjectState, env: HubEnv) {
    super(ctx, env);
    this.storePromise = createPlowTransitStore(
      ctx.storage.sql as unknown as DurableSqlStorage,
      { fetchFn: (input, init) => fetch(input, init), bucket: env.PLOW_BUCKET },
    );
  }

  /** Idempotent: arms the alarm. */
  async start(): Promise<void> {
    if ((await this.ctx.storage.getAlarm()) === null) {
      await this.ctx.storage.setAlarm(Date.now());
    }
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
      if (!store.hasRoutes()) await this.ctx.storage.delete("routes_at");
      await runHubOrbOperationLog(
        this.env,
        (p) => this.ctx.waitUntil(p),
        { operation: "orb.plow_transit.poll", "orb.id": "plow_transit" },
        async (log) => {
          const run = async (name: string, task: () => Promise<void>) => {
            try {
              await task();
            } catch (err) {
              log.warn(`plow.transit_${name}`, { error: String(err) });
            }
          };
          await run("poll", async () => {
            const r = await store.poll();
            log.set({
              "plow.buses": r.buses,
              "plow.bus_positions_stored": r.stored,
            });
          });
          await run("routes", () =>
            this.due("routes_at", ROUTES_MS, async () => {
              log.set({ "plow.bus_routes": (await store.syncRoutes()).routes });
            }),
          );
          await run("archive", () =>
            this.due("archived_at", ARCHIVE_MS, async () => {
              log.set({
                "plow.bus_days_archived": (await store.archiveExpiredDays())
                  .length,
              });
            }),
          );
        },
      );
    } finally {
      await this.ctx.storage.setAlarm(Date.now() + POLL_MS);
    }
  }
}
