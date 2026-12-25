import { DurableObject } from "cloudflare:workers";
import type { DurableSqlStorage } from "@harrhy/orbit";
import type { HubEnv } from "../../env.ts";
import { runHubOrbOperationLog } from "../../logging.ts";
import type { WeatherForecast } from "../../plow/weather.ts";
import {
  createPlowWeatherStore,
  type PlowWeatherStore,
} from "./weather-store.ts";

/** ECCC radar scans every 6 minutes; polling a little faster keeps lag down. */
const WEATHER_POLL_MS = 4 * 60_000;
const WEATHER_PRUNE_MS = 60 * 60_000;
/** HRDPS gives hourly forecasts from runs four times a day. */
const FORECAST_MS = 30 * 60_000;

/** Singleton: ECCC radar frames (archived to R2), weather warnings and St. John's observations. */
export class PlowWeatherOrbObject extends DurableObject<HubEnv> {
  private readonly storePromise: Promise<PlowWeatherStore>;

  constructor(ctx: DurableObjectState, env: HubEnv) {
    super(ctx, env);
    this.storePromise = createPlowWeatherStore(
      ctx.storage.sql as unknown as DurableSqlStorage,
      {
        fetchFn: (input, init) => fetch(input, init),
        bucket: env.PLOW_BUCKET,
      },
    );
  }

  /** Idempotent: arms the polling alarm. */
  async start(): Promise<void> {
    if ((await this.ctx.storage.getAlarm()) === null) {
      await this.ctx.storage.setAlarm(Date.now());
    }
  }

  async snapshot(frameBase: string) {
    return (await this.storePromise).snapshot(frameBase);
  }

  /** The latest wind grid and snowfall forecast, or null before the first fetch. */
  async forecast(): Promise<WeatherForecast | null> {
    return (await this.ctx.storage.get<WeatherForecast>("forecast")) ?? null;
  }

  async alarm(): Promise<void> {
    const store = await this.storePromise;
    try {
      await runHubOrbOperationLog(
        this.env,
        (p) => this.ctx.waitUntil(p),
        { operation: "orb.plow_weather.poll", "orb.id": "plow_weather" },
        async (log) => {
          // Each feed stands alone: a radar hiccup shouldn't hide a new warning.
          const [radar, alerts, obs] = await Promise.allSettled([
            store.pollRadar(),
            store.pollAlerts(),
            store.pollObservations(),
          ]);
          if (radar.status === "fulfilled")
            log.set({
              "plow.radar_frames": radar.value.stored,
              "plow.radar_bytes": radar.value.bytes,
            });
          else log.warn("plow.weather_radar", { error: String(radar.reason) });
          if (alerts.status === "fulfilled")
            log.set({
              "plow.alerts_active": alerts.value.active,
              "plow.alerts_added": alerts.value.added,
            });
          else
            log.warn("plow.weather_alerts", { error: String(alerts.reason) });
          if (obs.status === "fulfilled")
            log.set({ "plow.obs_reports": obs.value.reports });
          else log.warn("plow.weather_obs", { error: String(obs.reason) });

          const now = Date.now();
          const pruned = (await this.ctx.storage.get<number>("pruned_at")) ?? 0;
          if (now - pruned >= WEATHER_PRUNE_MS) {
            const p = await store.pruneFrames();
            await this.ctx.storage.put("pruned_at", now);
            log.set({ "plow.radar_pruned": p.pruned });
          }

          const forecastAt =
            (await this.ctx.storage.get<number>("forecast_at")) ?? 0;
          if (now - forecastAt >= FORECAST_MS) {
            try {
              const f = await store.pollForecast();
              // Kept whole: one entry, replaced each time, no history.
              await this.ctx.storage.put("forecast", f);
              await this.ctx.storage.put("forecast_at", now);
              log.set({
                "plow.wind_cells": f.wind?.u.length ?? 0,
                "plow.snow_run": f.snow?.run ?? 0,
              });
            } catch (err) {
              log.warn("plow.weather_forecast", { error: String(err) });
            }
          }
        },
      );
    } finally {
      await this.ctx.storage.setAlarm(Date.now() + WEATHER_POLL_MS);
    }
  }
}
