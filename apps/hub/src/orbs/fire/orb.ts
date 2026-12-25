import { DurableObject } from "cloudflare:workers";
import type { DurableSqlStorage } from "@harrhy/orbit";
import type { HubEnv } from "../../env.ts";
import type {
  FireBanInput,
  FireLayer,
  FireMode,
  FireReport,
} from "../../fire/snapshot.ts";
import { runHubOrbOperationLog } from "../../logging.ts";
import { createFireStore, type FireStore } from "./store.ts";

/** Prunes expired bans; feeds refresh hourly inside the same tick. */
const FIRE_TICK_MS = 5 * 60_000;

/** Singleton: the hub's firewall rules. Workers cache its snapshot; it's never on the request path. */
export class FireOrbObject extends DurableObject<HubEnv> {
  private readonly storePromise: Promise<FireStore>;

  constructor(ctx: DurableObjectState, env: HubEnv) {
    super(ctx, env);
    this.storePromise = createFireStore(
      ctx.storage.sql as unknown as DurableSqlStorage,
      { fetchFn: (input, init) => fetch(input, init) },
    );
  }

  private async armed(): Promise<FireStore> {
    if ((await this.ctx.storage.getAlarm()) === null) {
      await this.ctx.storage.setAlarm(Date.now());
    }
    return this.storePromise;
  }

  /** The compiled rules, or null when the caller already has this version. */
  async snapshot(knownVersion?: number) {
    return (await this.armed()).snapshot(knownVersion);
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
    return (await this.armed()).refreshFeeds(true);
  }

  async check(ip: string) {
    return (await this.storePromise).check(ip);
  }

  async status(days?: number) {
    return (await this.armed()).status(days);
  }

  async alarm(): Promise<void> {
    const store = await this.storePromise;
    try {
      await runHubOrbOperationLog(
        this.env,
        (p) => this.ctx.waitUntil(p),
        { operation: "orb.fire.tick", "orb.id": "fire" },
        async (log) => {
          store.prune();
          const feeds = await store.refreshFeeds();
          for (const f of feeds) {
            log.set({ [`fire.feed.${f.id}`]: f.entries });
            if (f.error)
              log.warn("fire.feed_error", { feed: f.id, error: f.error });
          }
        },
      );
    } finally {
      await this.ctx.storage.setAlarm(Date.now() + FIRE_TICK_MS);
    }
  }
}
