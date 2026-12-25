import { DurableObject } from "cloudflare:workers";
import type { DurableSqlStorage } from "@harrhy/orbit";
import type { HubEnv } from "../../env.ts";
import type { WeatherForecast } from "../../plow/weather.ts";
import { armAlarm, defineSchedule, runSchedule } from "../schedule.ts";
import {
  createPlowWeatherStore,
  type PlowWeatherStore,
} from "./weather-store.ts";

type Store = PlowWeatherStore;

const schedule = defineSchedule<"PlowWeatherOrbObject", Store>({
  className: "PlowWeatherOrbObject",
  orbId: "plow_weather",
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
export class PlowWeatherOrbObject extends DurableObject<HubEnv> {
  private readonly storePromise: Promise<Store>;

  constructor(ctx: DurableObjectState, env: HubEnv) {
    super(ctx, env);
    this.storePromise = createPlowWeatherStore(
      ctx.storage.sql as unknown as DurableSqlStorage,
      { fetchFn: (input, init) => fetch(input, init), bucket: env.PLOW_BUCKET },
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

  // Each feed is its own job: a radar hiccup shouldn't hide a new warning.

  async snapshot(frameBase: string) {
    return (await this.storePromise).snapshot(frameBase);
  }

  /** The latest wind grid and snowfall forecast, or null before the first fetch. */
  async forecast(): Promise<WeatherForecast | null> {
    return (await this.ctx.storage.get<WeatherForecast>("forecast")) ?? null;
  }
}
