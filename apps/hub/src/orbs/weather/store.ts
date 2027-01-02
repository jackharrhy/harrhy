import type { BucketLike } from "@harrhy/orbit/buckets";
import { createSingleBucketInternalScope } from "../../storage/contract.ts";
import { fetchFeed, type FeedFetch } from "../../shared/feed-fetch.ts";
import { and, asc, desc, eq, gte, lt, lte, max } from "drizzle-orm";
import {
  createOperatorAuthorize,
  defineOrb,
  orbMethod,
  orbQuery,
  OrbRuntime,
  z,
  type OrbInvokePrincipal,
  type OrbManifest,
  type OrbStorageInput,
} from "@harrhy/orbit";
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
} from "./client.ts";
import {
  weatherAlerts,
  weatherFrames,
  weatherObs,
  weatherSchema,
} from "../weather-schema.gen.ts";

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
const DEFAULT_FRAME_BASE = "/api/weather/radar/";

interface WeatherBucket {
  put(
    key: string,
    body: Uint8Array,
    options?: { httpMetadata?: { contentType?: string } },
  ): Promise<unknown>;
  delete(keys: string | string[]): Promise<unknown>;
}

export interface WeatherStoreOptions {
  readonly fetchFn: FeedFetch;
  readonly now?: () => number;
  readonly bucket?: WeatherBucket;
  readonly operatorDid?: string | null;
  readonly readForecast?: () => Promise<WeatherForecast | null>;
  readonly writeForecast?: (forecast: WeatherForecast) => Promise<void>;
}

export interface WeatherObsHistoryRow {
  readonly station_id: string;
  readonly station_name: string;
  readonly observed_at: number;
  readonly lng: number;
  readonly lat: number;
  readonly temp_c: number | null;
  readonly wind_kmh: number | null;
  readonly wind_dir: number | null;
  readonly gust_kmh: number | null;
  readonly visibility_km: number | null;
  readonly snow_depth_cm: number | null;
  readonly precip_1h_mm: number | null;
  readonly precip_24h_mm: number | null;
}

export interface WeatherAlertHistoryRow {
  readonly id: string;
  readonly type: string;
  readonly name: string;
  readonly area: string;
  readonly text: string;
  readonly colour: string | null;
  readonly geometry: unknown;
  readonly issued_at: number;
  readonly expires_at: number;
  readonly first_seen_at: number;
  readonly last_seen_at: number;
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

export async function createWeatherStore(
  storage: OrbStorageInput,
  options: WeatherStoreOptions,
) {
  const clock = options.now ?? Date.now;
  let latestForecast: WeatherForecast | null = null;
  const weatherOrb = defineOrb({
    id: "harrhy.weather",
    schema: weatherSchema,
    views: {},
    queries: {
      snapshot: orbQuery(
        z.object({
          frameBase: z
            .string()
            .optional()
            .describe("URL prefix for radar frame keys"),
        }),
        (_ctx, input) => snapshot(input.frameBase ?? DEFAULT_FRAME_BASE),
        {
          description:
            "Read active radar frames, ECCC weather alerts, and merged station conditions",
        },
      ),
      alerts: orbQuery(
        z.object({}),
        () => snapshot(DEFAULT_FRAME_BASE).alerts,
        { description: "List active ECCC weather alerts" },
      ),
      forecast: orbQuery(
        z.object({}),
        async () =>
          options.readForecast ? await options.readForecast() : latestForecast,
        {
          description: "Read cached HRDPS wind grid and snowfall forecast",
        },
      ),
    },
    methods: {
      pollAlerts: orbMethod(z.object({}), () => pollAlerts(), {
        description: "Poll ECCC weather alerts feed",
      }),
      pollObservations: orbMethod(z.object({}), () => pollObservations(), {
        description: "Poll ECCC weather station observations",
      }),
      pollRadar: orbMethod(z.object({}), () => pollRadar(), {
        description: "Poll GeoMet radar frames into R2 and SQLite",
      }),
      pollForecast: orbMethod(
        z.object({}),
        async () => {
          const f = await pollForecast();
          latestForecast = f;
          await options.writeForecast?.(f);
          return f;
        },
        { description: "Poll HRDPS wind grid and snowfall forecast" },
      ),
      pruneFrames: orbMethod(z.object({}), () => pruneFrames(), {
        description: "Prune expired radar frames from R2 and SQLite",
      }),
    },
  });
  const runtime = new OrbRuntime(storage, weatherOrb, {
    pollIntervalMs: 0,
    authorize:
      options.operatorDid !== undefined
        ? createOperatorAuthorize(options.operatorDid)
        : undefined,
  });
  await runtime.ensureMigrated();
  const db = runtime.db;

  function get(url: string): Promise<Response> {
    return fetchFeed(options.fetchFn, url, { timeoutMs: 20_000 });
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
          .select({ at: weatherFrames.frame_at })
          .from(weatherFrames)
          .where(
            and(
              eq(weatherFrames.kind, kind.key),
              gte(weatherFrames.frame_at, since),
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
        const receipt = await createSingleBucketInternalScope(
          "plow-radar",
          bucket as unknown as BucketLike,
        ).putExistingKey(key, body, {
          httpMetadata: { contentType: "image/png" },
        });
        db.insert(weatherFrames)
          .values({
            kind: kind.key,
            frame_at: at,
            r2_key: receipt.dbValue,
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
        .select({ id: weatherAlerts.alert_id })
        .from(weatherAlerts)
        .where(gte(weatherAlerts.last_seen_at, now - ALERT_GONE_MS))
        .all()
        .map((r) => r.id),
    );
    for (const a of alerts) {
      db.insert(weatherAlerts)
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
          target: weatherAlerts.alert_id,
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
        .select({ at: max(weatherObs.observed_at) })
        .from(weatherObs)
        .get()?.at ?? 0;
    const since = Math.max(latest + 1, clock() - CONDITIONS_MAX_AGE_MS);
    const rows = parseObservations(
      await (await get(observationsUrl(since))).json(),
    );
    for (const o of rows) {
      db.insert(weatherObs)
        .values({
          station_id: o.stationId,
          observed_at: o.observedAt,
          station_name: o.stationName,
          lng: o.lng,
          lat: o.lat,
          temp_c: o.tempC,
          wind_kmh: o.windKmh,
          wind_dir: o.windDir !== null ? Math.round(o.windDir) : null,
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

  /** Deletes radar frames past `RADAR_KEEP_MS`, oldest first (exact pairs only so R2 never orphans). */
  async function pruneFrames(): Promise<{ pruned: number }> {
    const old = db
      .select({
        kind: weatherFrames.kind,
        at: weatherFrames.frame_at,
        key: weatherFrames.r2_key,
      })
      .from(weatherFrames)
      .where(lt(weatherFrames.frame_at, clock() - RADAR_KEEP_MS))
      .orderBy(asc(weatherFrames.frame_at), asc(weatherFrames.kind))
      .limit(PRUNE_BATCH)
      .all();
    if (old.length === 0) return { pruned: 0 };
    await options.bucket?.delete(old.map((r) => r.key));
    for (const row of old) {
      db.delete(weatherFrames)
        .where(
          and(
            eq(weatherFrames.kind, row.kind),
            eq(weatherFrames.frame_at, row.at),
          ),
        )
        .run();
    }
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
      .from(weatherFrames)
      .where(gte(weatherFrames.frame_at, now - RADAR_WINDOW_MS))
      .orderBy(asc(weatherFrames.frame_at))
      .all()) {
      const slot = byTime.get(f.frame_at) ?? { rate: null, type: null };
      slot[f.kind as RadarKind] = frameUrl(f.r2_key);
      byTime.set(f.frame_at, slot);
    }
    const alerts = db
      .select()
      .from(weatherAlerts)
      .where(
        and(
          gte(weatherAlerts.last_seen_at, now - ALERT_GONE_MS),
          gte(weatherAlerts.expires_at, now),
        ),
      )
      .orderBy(desc(weatherAlerts.issued_at))
      .all();
    const obs = db
      .select()
      .from(weatherObs)
      .where(gte(weatherObs.observed_at, now - CONDITIONS_MAX_AGE_MS))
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

  function obsHistory(opts: {
    sinceMs: number;
    untilMs: number;
    station?: string | null;
  }): WeatherObsHistoryRow[] {
    const conds = [
      gte(weatherObs.observed_at, opts.sinceMs),
      lte(weatherObs.observed_at, opts.untilMs),
    ];
    if (opts.station?.trim()) {
      conds.push(eq(weatherObs.station_id, opts.station.trim()));
    }
    return db
      .select()
      .from(weatherObs)
      .where(and(...conds))
      .orderBy(asc(weatherObs.observed_at))
      .limit(5000)
      .all()
      .map((r) => ({
        station_id: r.station_id,
        station_name: r.station_name,
        observed_at: r.observed_at,
        lng: r.lng,
        lat: r.lat,
        temp_c: r.temp_c,
        wind_kmh: r.wind_kmh,
        wind_dir: r.wind_dir,
        gust_kmh: r.gust_kmh,
        visibility_km: r.visibility_km,
        snow_depth_cm: r.snow_depth_cm,
        precip_1h_mm: r.precip_1h_mm,
        precip_24h_mm: r.precip_24h_mm,
      }));
  }

  function alertHistory(opts: {
    sinceMs: number;
    untilMs: number;
  }): WeatherAlertHistoryRow[] {
    return db
      .select()
      .from(weatherAlerts)
      .where(
        and(
          gte(weatherAlerts.last_seen_at, opts.sinceMs),
          lte(weatherAlerts.first_seen_at, opts.untilMs),
        ),
      )
      .orderBy(desc(weatherAlerts.issued_at))
      .limit(1000)
      .all()
      .map((a) => ({
        id: a.alert_id,
        type: a.alert_type,
        name: a.alert_name,
        area: a.area_name,
        text: a.alert_text,
        colour: a.risk_colour,
        geometry: JSON.parse(a.geometry) as unknown,
        issued_at: a.issued_at,
        expires_at: a.expires_at,
        first_seen_at: a.first_seen_at,
        last_seen_at: a.last_seen_at,
      }));
  }

  function describe(): OrbManifest {
    return runtime.describe();
  }

  function invoke(
    op: string,
    input: unknown,
    principal: OrbInvokePrincipal | null,
  ): Promise<unknown> {
    return runtime.invoke(op, input, principal);
  }

  return {
    runtime,
    describe,
    invoke,
    pollForecast,
    pollRadar,
    pollAlerts,
    pollObservations,
    pruneFrames,
    snapshot,
    obsHistory,
    alertHistory,
  };
}

export type WeatherStore = Awaited<ReturnType<typeof createWeatherStore>>;
