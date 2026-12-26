import { DurableObject } from "cloudflare:workers";
import type {
  DurableSqlStorage,
  OrbInvokePrincipal,
  OrbManifest,
} from "@harrhy/orbit";
import { getOperatorDid, type HubEnv } from "../../env.ts";
import { TRIPWIRE_FEEDS } from "../../fire/feeds.ts";
import type {
  FireBanInput,
  FireLayer,
  FireMode,
  FireReport,
} from "../../fire/snapshot.ts";
import { armAlarm, defineSchedule, runSchedule } from "../schedule.ts";
import { createFireStore, type FireStore } from "./store.ts";

const TRIPWIRE_STORAGE_KEY = "fire:tripwire_paths";
const TRIPWIRE_REV_KEY = "fire:tripwire_rev";

async function fetchTripwireFeedPaths(
  storage: DurableObjectStorage,
): Promise<{ paths: string[]; counts: Record<string, number> }> {
  const merged = new Set<string>();
  const counts: Record<string, number> = {};
  for (const feed of TRIPWIRE_FEEDS) {
    let count = 0;
    for (const url of feed.urls) {
      try {
        const res = await fetch(url, {
          headers: { "User-Agent": "harrhy-fire-orb/1.0" },
          signal: AbortSignal.timeout(10_000),
        });
        if (!res.ok) continue;
        const parsed = feed.parse(await res.text());
        for (const p of parsed) merged.add(p);
        count += parsed.length;
      } catch {
        // Non-fatal: keep previously cached paths if upstream is unreachable.
      }
    }
    counts[feed.id] = count;
  }
  const paths = [...merged];
  if (paths.length > 0) {
    const rev = ((await storage.get<number>(TRIPWIRE_REV_KEY)) ?? 0) + 1;
    await storage.put({
      [TRIPWIRE_STORAGE_KEY]: paths,
      [TRIPWIRE_REV_KEY]: rev,
    });
  }
  return { paths, counts };
}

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
      const { counts } = await fetchTripwireFeedPaths(storage);
      for (const [id, n] of Object.entries(counts)) {
        log.set({ [`fire.tripwire_feed.${id}`]: n });
      }
    },
  },
});

/** Singleton: the hub's firewall rules. Workers cache its snapshot; it's never on the request path. */
export class FireOrbObject extends DurableObject<HubEnv> {
  private readonly storePromise: Promise<FireStore>;

  constructor(ctx: DurableObjectState, env: HubEnv) {
    super(ctx, env);
    this.storePromise = createFireStore(
      ctx.storage.sql as unknown as DurableSqlStorage,
      {
        fetchFn: (input, init) => fetch(input, init),
        operatorDid: getOperatorDid(env),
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
    await fetchTripwireFeedPaths(this.ctx.storage);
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
    return (await this.storePromise).invoke(op, input, principal);
  }
}
