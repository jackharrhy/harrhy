import { DurableObject } from "cloudflare:workers";
import type {
  DurableSqlStorage,
  OrbInvokePrincipal,
  OrbManifest,
} from "@harrhy/orbit";
import { getOperatorDid, type HubEnv } from "../../env.ts";
import {
  refreshTripwireFeedPaths,
  TRIPWIRE_REV_KEY,
  TRIPWIRE_STORAGE_KEY,
} from "../../fire/feeds.ts";
import type {
  FireBanInput,
  FireLayer,
  FireMode,
  FireReport,
} from "../../fire/snapshot.ts";
import {
  createFireRateLimitStore,
  type ConsumeRateLimitOptions,
  type DurableRateLimitResult,
  type FireRateLimitStore,
} from "../../fire/table.ts";
import { armAlarm, defineSchedule, runSchedule } from "../schedule.ts";
import { createFireStore, type FireStore } from "./store.ts";

const schedule = defineSchedule<"FireOrbObject", FireStore>({
  className: "FireOrbObject",
  jobs: {
    prune({ store }) {
      store.prune();
    },
    async feeds({ storage, store, log }) {
      for (const f of await store.refreshFeeds()) {
        log.set({ [`fire.feed.${f.id}`]: f.entries });
        if (f.error)
          log.warn("fire.feed_error", { feed: f.id, error: f.error });
      }
      const { counts, errors } = await refreshTripwireFeedPaths(storage);
      for (const [id, n] of Object.entries(counts)) {
        log.set({ [`fire.tripwire_feed.${id}`]: n });
      }
      for (const [id, error] of Object.entries(errors)) {
        log.warn("fire.tripwire_feed_error", { feed: id, error });
      }
    },
  },
});

/** Singleton: the hub's firewall rules. Workers cache its snapshot; it's never on the request path. */
export class FireOrbObject extends DurableObject<HubEnv> {
  private readonly storePromise: Promise<FireStore>;
  private readonly rateLimitStore: FireRateLimitStore;

  constructor(ctx: DurableObjectState, env: HubEnv) {
    super(ctx, env);
    const sql = ctx.storage.sql as unknown as DurableSqlStorage;
    this.storePromise = createFireStore(sql, {
      fetchFn: (input, init) => fetch(input, init),
      operatorDid: getOperatorDid(env),
    });
    this.rateLimitStore = createFireRateLimitStore(sql);
  }

  /** Idempotent: arms the alarm. */
  async start(): Promise<void> {
    await armAlarm(this.ctx.storage);
  }

  async alarm(): Promise<void> {
    this.rateLimitStore.prune();
    await runSchedule(schedule, {
      ctx: this.ctx,
      env: this.env,
      store: await this.storePromise,
    });
  }

  private async armed(): Promise<FireStore> {
    await armAlarm(this.ctx.storage);
    return this.storePromise;
  }

  /** The compiled rules, or null when the caller already has this version. */
  async snapshot(knownVersion?: number) {
    const store = await this.armed();
    const rev = (await this.ctx.storage.get<number>(TRIPWIRE_REV_KEY)) ?? 0;
    const storeSnap = store.snapshot(
      knownVersion !== undefined ? knownVersion - rev * 100_000 : undefined,
    );
    if (!storeSnap) return null;
    const tripwirePaths =
      (await this.ctx.storage.get<string[]>(TRIPWIRE_STORAGE_KEY)) ?? [];
    return {
      ...storeSnap,
      version: storeSnap.version + rev * 100_000,
      tripwirePaths,
    };
  }

  async report(r: FireReport) {
    (await this.storePromise).report(r);
  }

  async ban(input: FireBanInput) {
    return (await this.armed()).ban(input);
  }

  async consumeRateLimit(
    key: string,
    ip: string,
    limit: number,
    windowMs: number,
    options?: ConsumeRateLimitOptions,
  ): Promise<DurableRateLimitResult> {
    const store = await this.armed();
    return this.rateLimitStore.consume(key, ip, limit, windowMs, {
      ...options,
      onEscalateBan: (input) => store.ban(input),
    });
  }

  async unban(ip: string) {
    return (await this.storePromise).unban(ip);
  }

  async listBans(limit?: number) {
    return (await this.storePromise).listBans(limit);
  }

  async allow(cidr: string, note?: string) {
    (await this.storePromise).allow(cidr, note);
  }

  async disallow(cidr: string) {
    return (await this.storePromise).disallow(cidr);
  }

  async setMode(layer: FireLayer, mode: FireMode) {
    (await this.storePromise).setMode(layer, mode);
  }

  async refreshFeeds() {
    const results = await (await this.armed()).refreshFeeds(true);
    await refreshTripwireFeedPaths(this.ctx.storage);
    return results;
  }

  async check(ip: string) {
    return (await this.storePromise).check(ip);
  }

  async status(days?: number) {
    return (await this.armed()).status(days);
  }

  async describeOrb(): Promise<OrbManifest> {
    return (await this.storePromise).describe();
  }

  async invokeOrb(
    op: string,
    input: unknown,
    principal: OrbInvokePrincipal | null,
  ): Promise<unknown> {
    const store = await this.armed();
    const result = await store.invoke(op, input, principal);
    if (op === "refreshFeeds") {
      await refreshTripwireFeedPaths(this.ctx.storage);
    }
    return result;
  }
}
