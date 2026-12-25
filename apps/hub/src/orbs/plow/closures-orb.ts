import { DurableObject } from "cloudflare:workers";
import type { DurableSqlStorage } from "@harrhy/orbit";
import type { HubEnv } from "../../env.ts";
import { runHubOrbOperationLog } from "../../logging.ts";
import {
  createPlowClosuresStore,
  type PlowClosuresStore,
} from "./closures-store.ts";

const SCHOOLS_MS = 5 * 60_000;
const NOTICES_MS = 15 * 60_000;

/** Singleton: NL Schools closures and town storm notices, with history. */
export class PlowClosuresOrbObject extends DurableObject<HubEnv> {
  private readonly storePromise: Promise<PlowClosuresStore>;

  constructor(ctx: DurableObjectState, env: HubEnv) {
    super(ctx, env);
    this.storePromise = createPlowClosuresStore(
      ctx.storage.sql as unknown as DurableSqlStorage,
      { fetchFn: (input, init) => fetch(input, init) },
    );
  }

  /** Idempotent: arms the alarm. */
  async start(): Promise<void> {
    if ((await this.ctx.storage.getAlarm()) === null) {
      await this.ctx.storage.setAlarm(Date.now());
    }
  }

  async snapshot() {
    const [store, schools, notices] = await Promise.all([
      this.storePromise,
      this.ctx.storage.get<number>("schools_at"),
      this.ctx.storage.get<number>("notices_at"),
    ]);
    return store.snapshot({
      schools: schools ?? null,
      notices: notices ?? null,
    });
  }

  async schoolHistory(days: number) {
    return (await this.storePromise).schoolHistory(days);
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
        { operation: "orb.plow_closures.poll", "orb.id": "plow_closures" },
        async (log) => {
          const run = async (name: string, task: () => Promise<void>) => {
            try {
              await task();
            } catch (err) {
              log.warn(`plow.closures_${name}`, { error: String(err) });
            }
          };
          await run("schools", () =>
            this.due("schools_at", SCHOOLS_MS, async () => {
              const r = await store.pollSchools();
              log.set({
                "plow.schools_listed": r.listed,
                "plow.schools_opened": r.opened,
                "plow.schools_ended": r.ended,
              });
            }),
          );
          await run("notices", () =>
            this.due("notices_at", NOTICES_MS, async () => {
              const r = await store.pollNotices();
              log.set({ "plow.notices_added": r.added });
              if (r.failed.length)
                log.warn("plow.closures_feeds", {
                  failed: r.failed.join(", "),
                });
            }),
          );
        },
      );
    } finally {
      await this.ctx.storage.setAlarm(Date.now() + SCHOOLS_MS);
    }
  }
}
