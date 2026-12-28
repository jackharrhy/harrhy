import { DurableObject } from "cloudflare:workers";
import type {
  DurableSqlStorage,
  OrbInvokePrincipal,
  OrbManifest,
} from "@harrhy/orbit";
import { getOperatorDid, type HubEnv } from "../../env.ts";
import type { WeatherForecast } from "../../shared/map-legends.ts";
import { armAlarm, defineSchedule, runSchedule } from "../schedule.ts";
import { createWeatherStore, type WeatherStore } from "./store.ts";

type Store = WeatherStore;

const schedule = defineSchedule<"WeatherOrbObject", Store>({
  className: "WeatherOrbObject",
  jobs: {
    async radar({ store, log }) {
      const r = await store.pollRadar();
      log.set({ "plow.radar_frames": r.stored, "plow.radar_bytes": r.bytes });
    },
    async alerts({ store, log }) {
      const r = await store.pollAlerts();
      log.set({ "plow.alerts_active": r.active, "plow.alerts_added": r.added });
    },
    async observations({ store, log }) {
      log.set({ "plow.obs_reports": (await store.pollObservations()).reports });
    },
    async prune({ store, log }) {
      log.set({ "plow.radar_pruned": (await store.pruneFrames()).pruned });
    },
    async forecast({ store, log, storage }) {
      const f = await store.pollForecast();
      // Kept whole: one entry, replaced each time, no history.
      await storage.put("forecast", f);
      log.set({
        "plow.wind_cells": f.wind?.u.length ?? 0,
        "plow.snow_run": f.snow?.run ?? 0,
      });
    },
  },
});

/** Singleton: ECCC radar frames (archived to R2), weather warnings and St. John's observations. */
export class WeatherOrbObject extends DurableObject<HubEnv> {
  private readonly storePromise: Promise<Store>;

  constructor(ctx: DurableObjectState, env: HubEnv) {
    super(ctx, env);
    const sql = ctx.storage.sql as unknown as DurableSqlStorage;
    this.storePromise = createWeatherStore(sql, {
      fetchFn: (input, init) => fetch(input, init),
      bucket: env.PLOW_BUCKET,
      operatorDid: getOperatorDid(env),
      readForecast: () => this.forecast(),
      writeForecast: (f) => this.ctx.storage.put("forecast", f),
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

  // Each feed is its own job: a radar hiccup shouldn't hide a new warning.

  async snapshot(frameBase: string) {
    return (await this.storePromise).snapshot(frameBase);
  }

  async obsHistory(opts: {
    sinceMs: number;
    untilMs: number;
    station?: string | null;
  }) {
    return (await this.storePromise).obsHistory(opts);
  }

  async alertHistory(opts: { sinceMs: number; untilMs: number }) {
    return (await this.storePromise).alertHistory(opts);
  }

  /** The latest wind grid and snowfall forecast, or null before the first fetch. */
  async forecast(): Promise<WeatherForecast | null> {
    return (await this.ctx.storage.get<WeatherForecast>("forecast")) ?? null;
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
