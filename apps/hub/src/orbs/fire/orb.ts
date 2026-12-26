import { DurableObject } from "cloudflare:workers";
import type {
  DurableSqlStorage,
  OrbInvokePrincipal,
  OrbManifest,
} from "@harrhy/orbit";
import { getOperatorDid, type HubEnv } from "../../env.ts";
import type {
  FireBanInput,
  FireLayer,
  FireMode,
  FireReport,
} from "../../fire/snapshot.ts";
import { armAlarm, defineSchedule, runSchedule } from "../schedule.ts";
import { createFireStore, type FireStore } from "./store.ts";

const schedule = defineSchedule<"FireOrbObject", FireStore>({
  className: "FireOrbObject",
  jobs: {
    prune({ store }) {
      store.prune();
    },
    async feeds({ store, log }) {
      for (const f of await store.refreshFeeds()) {
        log.set({ [`fire.feed.${f.id}`]: f.entries });
        if (f.error)
          log.warn("fire.feed_error", { feed: f.id, error: f.error });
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
