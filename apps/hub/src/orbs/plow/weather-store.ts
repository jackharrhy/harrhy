import { and, asc, desc, eq, gte, lt, max, sql } from "drizzle-orm";
import { defineOrb, OrbRuntime, type OrbStorageInput } from "@harrhy/orbit";
import { PLOW_USER_AGENT } from "../../plow/cameras.ts";
import type { PlowFetch } from "../../plow/sources.ts";
import {
  alertsUrl,
  mergeConditions,
  observationsUrl,
  parseAlerts,
  parseObservations,
  parseRadarTimes,
  RADAR_BOUNDS,
  RADAR_KEY_PREFIX,
  RADAR_KINDS,
  radarCapabilitiesUrl,
  radarFrameUrl,
  radarKey,
  WEATHER_CREDIT,
  parseAaigrid,
  parseLayerTimes,
  SNOW_LAYER,
  snowLegendUrl,
  snowTileUrl,
  WIND_SPEED_LAYER,
  windField,
  windGridUrl,
  type WeatherForecast,
  type RadarKind,
  type WeatherConditions,
} from "../../plow/weather.ts";
import {
  plowWeatherAlerts,
  plowWeatherFrames,
  plowWeatherObs,
  plowWeatherSchema,
} from "../plow-weather-schema.gen.ts";

/**
 * New frames fetched per product per poll, newest first. Keeps a cold start
 * from bursting ~60 requests at ECCC; the 3 h backlog fills in over a few polls.
 */
const FRAMES_PER_POLL = 3;
/** How much radar the map animates. */
const RADAR_WINDOW_MS = 3 * 60 * 60_000;
/** Radar frames kept in R2; about 11 MB a day. */
const RADAR_KEEP_MS = 30 * 24 * 60 * 60_000;
/** An alert missing from this many minutes of polls has been lifted. */
const ALERT_GONE_MS = 20 * 60_000;
/** Conditions older than this aren't "now". */
const CONDITIONS_MAX_AGE_MS = 3 * 60 * 60_000;
const PRUNE_BATCH = 1000;
const PNG = [0x89, 0x50, 0x4e, 0x47];

const PlowWeatherOrb = defineOrb({
  id: "harrhy.plow.weather",
  schema: plowWeatherSchema,
  views: {},
  methods: {},
});

interface PlowWeatherBucket {
  put(
    key: string,
    body: Uint8Array,
    options?: { httpMetadata?: { contentType?: string } },
  ): Promise<unknown>;
  delete(keys: string | string[]): Promise<unknown>;
}

export interface PlowWeatherStoreOptions {
  readonly fetchFn: PlowFetch;
  readonly now?: () => number;
  readonly bucket?: PlowWeatherBucket;
}

export interface WeatherSnapshot {
  readonly credit: string;
  readonly radar: {
    readonly bounds: readonly [number, number, number, number];
    readonly frames: { at: number; rate: string | null; type: string | null }[];
  };
  readonly alerts: {
    id: string;
    type: string;
    name: string;
    area: string;
    text: string;
    colour: string | null;
    geometry: unknown;
    issued_at: number;
    expires_at: number;
  }[];
  readonly conditions: WeatherConditions | null;
}

export async function createPlowWeatherStore(
  storage: OrbStorageInput,
  options: PlowWeatherStoreOptions,
) {
  const clock = options.now ?? Date.now;
  const runtime = new OrbRuntime(storage, PlowWeatherOrb, {
    pollIntervalMs: 0,
  });
  await runtime.ensureMigrated();
  const db = runtime.db;
  const headers = { "User-Agent": PLOW_USER_AGENT };

  async function get(url: string): Promise<Response> {
    const res = await options.fetchFn(url, {
      headers,
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok)
      throw new Error(`${new URL(url).host} responded ${res.status}`);
    return res;
  }

  /** Fetches radar frames GeoMet has that we don't, newest first. */
  async function pollRadar(): Promise<{ stored: number; bytes: number }> {
    const bucket = options.bucket;
    if (!bucket) return { stored: 0, bytes: 0 };
    let stored = 0;
    let bytes = 0;
    const since = clock() - RADAR_WINDOW_MS;
    for (const kind of RADAR_KINDS) {
      const times = parseRadarTimes(
        await (await get(radarCapabilitiesUrl(kind.layer))).text(),
      ).filter((t) => t >= since);
      const have = new Set(
        db
          .select({ at: plowWeatherFrames.frame_at })
          .from(plowWeatherFrames)
          .where(
            and(
              eq(plowWeatherFrames.kind, kind.key),
              gte(plowWeatherFrames.frame_at, since),
            ),
          )
          .all()
          .map((r) => r.at),
      );
      const missing = times
        .filter((t) => !have.has(t))
        .toReversed()
        .slice(0, FRAMES_PER_POLL);
      for (const at of missing) {
        const body = new Uint8Array(
          await (await get(radarFrameUrl(kind.layer, at))).arrayBuffer(),
        );
        // GeoMet answers some errors with 200 and an XML body.
        if (!PNG.every((b, i) => body[i] === b))
          throw new Error(`GeoMet sent a non-PNG ${kind.key} frame`);
        const key = radarKey(kind.key, at);
        await bucket.put(key, body, {
          httpMetadata: { contentType: "image/png" },
        });
        db.insert(plowWeatherFrames)
          .values({
            kind: kind.key,
            frame_at: at,
            r2_key: key,
            byte_size: body.byteLength,
          })
          .onConflictDoNothing()
          .run();
        stored++;
        bytes += body.byteLength;
      }
    }
    return { stored, bytes };
  }

  async function pollAlerts(): Promise<{ active: number; added: number }> {
    const alerts = parseAlerts(await (await get(alertsUrl())).json());
    const now = clock();
    const known = new Set(
      db
        .select({ id: plowWeatherAlerts.alert_id })
        .from(plowWeatherAlerts)
        .where(gte(plowWeatherAlerts.last_seen_at, now - ALERT_GONE_MS))
        .all()
        .map((r) => r.id),
    );
    for (const a of alerts) {
      db.insert(plowWeatherAlerts)
        .values({
          alert_id: a.id,
          alert_type: a.type,
          alert_name: a.name,
          area_name: a.area,
          alert_text: a.text,
          risk_colour: a.colour,
          geometry: JSON.stringify(a.geometry),
          issued_at: a.issuedAt,
          expires_at: a.expiresAt,
          first_seen_at: now,
          last_seen_at: now,
        })
        .onConflictDoUpdate({
          target: plowWeatherAlerts.alert_id,
          set: {
            alert_text: a.text,
            risk_colour: a.colour,
            expires_at: a.expiresAt,
            last_seen_at: now,
          },
        })
        .run();
    }
    return {
      active: alerts.length,
      added: alerts.filter((a) => !known.has(a.id)).length,
    };
  }

  async function pollObservations(): Promise<{ reports: number }> {
    const latest =
      db
        .select({ at: max(plowWeatherObs.observed_at) })
        .from(plowWeatherObs)
        .get()?.at ?? 0;
    const since = Math.max(latest + 1, clock() - CONDITIONS_MAX_AGE_MS);
    const rows = parseObservations(
      await (await get(observationsUrl(since))).json(),
    );
    for (const o of rows) {
      db.insert(plowWeatherObs)
        .values({
          station_id: o.stationId,
          observed_at: o.observedAt,
          station_name: o.stationName,
          lng: o.lng,
          lat: o.lat,
          temp_c: o.tempC,
          wind_kmh: o.windKmh,
          wind_dir: o.windDir,
          gust_kmh: o.gustKmh,
          visibility_km: o.visibilityKm,
          snow_depth_cm: o.snowDepthCm,
          precip_1h_mm: o.precip1hMm,
          precip_24h_mm: o.precip24hMm,
        })
        .onConflictDoNothing()
        .run();
    }
    return { reports: rows.length };
  }

  /** Deletes radar frames past `RADAR_KEEP_MS`, oldest first. */
  async function pruneFrames(): Promise<{ pruned: number }> {
    const old = db
      .select({
        kind: plowWeatherFrames.kind,
        at: plowWeatherFrames.frame_at,
        key: plowWeatherFrames.r2_key,
      })
      .from(plowWeatherFrames)
      .where(lt(plowWeatherFrames.frame_at, clock() - RADAR_KEEP_MS))
      .orderBy(asc(plowWeatherFrames.frame_at))
      .limit(PRUNE_BATCH)
      .all();
    if (old.length === 0) return { pruned: 0 };
    await options.bucket?.delete(old.map((r) => r.key));
    const cutoff = old.at(-1)!.at;
    db.delete(plowWeatherFrames)
      .where(sql`${plowWeatherFrames.frame_at} <= ${cutoff}`)
      .run();
    return { pruned: old.length };
  }

  /** Frame URLs are `frameBase` + the key below `plow/weather/radar/`. */
  function snapshot(frameBase: string): WeatherSnapshot {
    const frameUrl = (key: string) =>
      frameBase + key.slice(RADAR_KEY_PREFIX.length);
    const now = clock();
    const byTime = new Map<
      number,
      { rate: string | null; type: string | null }
    >();
    for (const f of db
      .select()
      .from(plowWeatherFrames)
      .where(gte(plowWeatherFrames.frame_at, now - RADAR_WINDOW_MS))
      .orderBy(asc(plowWeatherFrames.frame_at))
      .all()) {
      const slot = byTime.get(f.frame_at) ?? { rate: null, type: null };
      slot[f.kind as RadarKind] = frameUrl(f.r2_key);
      byTime.set(f.frame_at, slot);
    }
    const alerts = db
      .select()
      .from(plowWeatherAlerts)
      .where(
        and(
          gte(plowWeatherAlerts.last_seen_at, now - ALERT_GONE_MS),
          gte(plowWeatherAlerts.expires_at, now),
        ),
      )
      .orderBy(desc(plowWeatherAlerts.issued_at))
      .all();
    const obs = db
      .select()
      .from(plowWeatherObs)
      .where(gte(plowWeatherObs.observed_at, now - CONDITIONS_MAX_AGE_MS))
      .all();
    return {
      credit: WEATHER_CREDIT,
      radar: {
        bounds: RADAR_BOUNDS,
        frames: [...byTime].map(([at, f]) => ({ at, ...f })),
      },
      alerts: alerts.map((a) => ({
        id: a.alert_id,
        type: a.alert_type,
        name: a.alert_name,
        area: a.area_name,
        text: a.alert_text,
        colour: a.risk_colour,
        geometry: JSON.parse(a.geometry) as unknown,
        issued_at: a.issued_at,
        expires_at: a.expires_at,
      })),
      conditions: mergeConditions(obs),
    };
  }

  /** The latest HRDPS wind grid and snowfall run; one failure leaves the other. */
  async function pollForecast(): Promise<WeatherForecast> {
    const [wind, snow] = await Promise.allSettled([
      (async () => {
        const times = parseLayerTimes(
          await (await get(radarCapabilitiesUrl(WIND_SPEED_LAYER))).text(),
        );
        if (!times) throw new Error("No wind forecast times");
        const [speed, direction] = await Promise.all(
          (["speed", "direction"] as const).map(async (k) =>
            parseAaigrid(await (await get(windGridUrl(k))).text()),
          ),
        );
        return windField(speed!, direction!, times);
      })(),
      (async () => {
        const times = parseLayerTimes(
          await (await get(radarCapabilitiesUrl(SNOW_LAYER))).text(),
        );
        if (!times) throw new Error("No snowfall forecast times");
        return {
          run: times.run,
          until: times.at,
          tiles: snowTileUrl(times.at),
          legend: snowLegendUrl(),
        };
      })(),
    ]);
    if (wind.status === "rejected" && snow.status === "rejected")
      throw new Error(`Forecast unavailable: ${String(wind.reason)}`);
    return {
      credit: WEATHER_CREDIT,
      wind: wind.status === "fulfilled" ? wind.value : null,
      snow: snow.status === "fulfilled" ? snow.value : null,
    };
  }

  return {
    runtime,
    pollForecast,
    pollRadar,
    pollAlerts,
    pollObservations,
    pruneFrames,
    snapshot,
  };
}

export type PlowWeatherStore = Awaited<
  ReturnType<typeof createPlowWeatherStore>
>;
