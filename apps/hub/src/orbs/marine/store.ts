import type { BucketLike } from "@harrhy/orbit/buckets";
import { createSingleBucketInternalScope } from "../../storage/contract.ts";
import { and, asc, eq, gte, lt, lte } from "drizzle-orm";
import {
  createOperatorAuthorize,
  defineOrb,
  orbQuery,
  OrbRuntime,
  z,
  type OrbInvokePrincipal,
  type OrbManifest,
  type OrbStorageInput,
} from "@harrhy/orbit";
import type { ArchiveBucket, FeedFetch } from "../../shared/feed-fetch.ts";
import {
  fetchNlOceanBuoys,
  fetchNlTides,
  type NlOceanBuoysSnapshot,
  type NlTidesSnapshot,
} from "./client.ts";
import {
  daysInRange,
  gunzipNdjson,
  gzipNdjson,
  utcDay,
  utcDayBounds,
} from "../../plow/coverage.ts";
import {
  buoyObs,
  buoys,
  marineArchives,
  marineSchema,
  tideObs,
  tideStations,
} from "../marine-schema.gen.ts";

/** Hot SQLite retention before archiving to gzipped daily NDJSON in R2. */
const HOT_DAYS = 14;

const marineArchiveKey = (stream: "tides" | "buoys", day: string) =>
  `marine/${stream}/${day}.ndjson.gz`;

export interface MarineStoreOptions {
  readonly fetchFn: FeedFetch;
  readonly bucket?: ArchiveBucket;
  readonly now?: () => number;
  readonly operatorDid?: string | null;
}

export async function createMarineStore(
  storage: OrbStorageInput,
  options: MarineStoreOptions,
) {
  const clock = options.now ?? Date.now;
  const marineOrb = defineOrb({
    id: "harrhy.marine",
    schema: marineSchema,
    views: {},
    queries: {
      stats: orbQuery(z.object({}), () => stats(), {
        description: "Read marine tide/buoy row counts and archive summary",
      }),
    },
    methods: {},
  });

  const runtime = new OrbRuntime(storage, marineOrb, {
    pollIntervalMs: 0,
    authorize:
      options.operatorDid !== undefined
        ? createOperatorAuthorize(options.operatorDid)
        : undefined,
  });
  await runtime.ensureMigrated();
  const db = runtime.db;

  async function syncTides(): Promise<{ stations: number; obs: number }> {
    const snap = await fetchNlTides(options.fetchFn);
    const now = clock();
    let obsStored = 0;
    for (const s of snap.stations) {
      db.insert(tideStations)
        .values({
          station_code: s.code,
          station_id: s.id,
          name: s.name,
          lat: s.lat,
          lon: s.lon,
          latest_meters: s.latest_meters,
          latest_at: s.latest_at,
          trend: s.trend,
          extremes_json: JSON.stringify(s.extremes),
          updated_at: now,
        })
        .onConflictDoUpdate({
          target: tideStations.station_code,
          set: {
            station_id: s.id,
            name: s.name,
            lat: s.lat,
            lon: s.lon,
            latest_meters: s.latest_meters,
            latest_at: s.latest_at,
            trend: s.trend,
            extremes_json: JSON.stringify(s.extremes),
            updated_at: now,
          },
        })
        .run();

      if (s.latest_meters !== null && s.latest_at) {
        const ts = Date.parse(s.latest_at);
        if (Number.isFinite(ts)) {
          db.insert(tideObs)
            .values({
              station_code: s.code,
              observed_at: ts,
              meters: s.latest_meters,
            })
            .onConflictDoNothing()
            .run();
          obsStored += 1;
        }
      }
    }
    return { stations: snap.stations.length, obs: obsStored };
  }

  async function syncBuoys(): Promise<{ buoys: number; obs: number }> {
    const snap = await fetchNlOceanBuoys(options.fetchFn);
    const now = clock();
    let obsStored = 0;
    for (const b of snap.buoys) {
      db.insert(buoys)
        .values({
          buoy_id: b.id,
          name: b.name,
          lat: b.lat,
          lon: b.lon,
          observed_at: b.observed_at,
          wave_ht_sig_m: b.wave_ht_sig_m,
          wave_ht_max_m: b.wave_ht_max_m,
          wave_dir_deg: b.wave_dir_deg,
          curr_spd_ms: b.curr_spd_ms,
          curr_dir_deg: b.curr_dir_deg,
          wind_spd_ms: b.wind_spd_ms,
          wind_dir_deg: b.wind_dir_deg,
          surface_temp_c: b.surface_temp_c,
          air_temp_c: b.air_temp_c,
          url: b.url,
          updated_at: now,
        })
        .onConflictDoUpdate({
          target: buoys.buoy_id,
          set: {
            name: b.name,
            lat: b.lat,
            lon: b.lon,
            observed_at: b.observed_at,
            wave_ht_sig_m: b.wave_ht_sig_m,
            wave_ht_max_m: b.wave_ht_max_m,
            wave_dir_deg: b.wave_dir_deg,
            curr_spd_ms: b.curr_spd_ms,
            curr_dir_deg: b.curr_dir_deg,
            wind_spd_ms: b.wind_spd_ms,
            wind_dir_deg: b.wind_dir_deg,
            surface_temp_c: b.surface_temp_c,
            air_temp_c: b.air_temp_c,
            url: b.url,
            updated_at: now,
          },
        })
        .run();

      const ts = Date.parse(b.observed_at);
      if (Number.isFinite(ts)) {
        db.insert(buoyObs)
          .values({
            buoy_id: b.id,
            observed_at: ts,
            wave_ht_sig_m: b.wave_ht_sig_m,
            wave_ht_max_m: b.wave_ht_max_m,
            wave_dir_deg: b.wave_dir_deg,
            curr_spd_ms: b.curr_spd_ms,
            curr_dir_deg: b.curr_dir_deg,
            wind_spd_ms: b.wind_spd_ms,
            wind_dir_deg: b.wind_dir_deg,
            surface_temp_c: b.surface_temp_c,
            air_temp_c: b.air_temp_c,
          })
          .onConflictDoNothing()
          .run();
        obsStored += 1;
      }
    }
    return { buoys: snap.buoys.length, obs: obsStored };
  }

  async function readArchive(key: string): Promise<object[]> {
    const obj = await options.bucket?.get(key);
    return obj ? gunzipNdjson(obj.body) : [];
  }

  /** Moves every full UTC day older than HOT_DAYS from SQLite to R2 (merging with any existing day archive). */
  async function archiveExpiredDays(): Promise<string[]> {
    const bucket = options.bucket;
    if (!bucket) return [];
    const cutoff = utcDayBounds(utcDay(clock() - HOT_DAYS * 86_400_000)).start;
    const archived: string[] = [];

    const oldestTide = db
      .select({ at: tideObs.observed_at })
      .from(tideObs)
      .orderBy(asc(tideObs.observed_at))
      .limit(1)
      .get();
    if (oldestTide && oldestTide.at < cutoff) {
      for (const day of daysInRange(oldestTide.at, cutoff)) {
        const { start, end } = utcDayBounds(day);
        const inDay = and(
          gte(tideObs.observed_at, start),
          lt(tideObs.observed_at, end),
        );
        const rows = db
          .select()
          .from(tideObs)
          .where(inDay)
          .orderBy(asc(tideObs.observed_at))
          .all();
        if (rows.length === 0) continue;
        const key = marineArchiveKey("tides", day);
        const merged = [...(await readArchive(key)), ...rows];
        const receipt = await createSingleBucketInternalScope(
          "plow-marine",
          bucket as unknown as BucketLike,
        ).putExistingKey(key, await gzipNdjson(merged), {
          httpMetadata: { contentType: "application/x-ndjson" },
        });
        db.insert(marineArchives)
          .values({
            stream: "tides",
            archive_day: day,
            r2_key: receipt.dbValue,
            row_count: merged.length,
            archived_at: clock(),
          })
          .onConflictDoUpdate({
            target: [marineArchives.stream, marineArchives.archive_day],
            set: { row_count: merged.length, archived_at: clock() },
          })
          .run();
        db.delete(tideObs).where(inDay).run();
        archived.push(`tides:${day}`);
      }
    }

    const oldestBuoy = db
      .select({ at: buoyObs.observed_at })
      .from(buoyObs)
      .orderBy(asc(buoyObs.observed_at))
      .limit(1)
      .get();
    if (oldestBuoy && oldestBuoy.at < cutoff) {
      for (const day of daysInRange(oldestBuoy.at, cutoff)) {
        const { start, end } = utcDayBounds(day);
        const inDay = and(
          gte(buoyObs.observed_at, start),
          lt(buoyObs.observed_at, end),
        );
        const rows = db
          .select()
          .from(buoyObs)
          .where(inDay)
          .orderBy(asc(buoyObs.observed_at))
          .all();
        if (rows.length === 0) continue;
        const key = marineArchiveKey("buoys", day);
        const merged = [...(await readArchive(key)), ...rows];
        const receipt = await createSingleBucketInternalScope(
          "plow-marine",
          bucket as unknown as BucketLike,
        ).putExistingKey(key, await gzipNdjson(merged), {
          httpMetadata: { contentType: "application/x-ndjson" },
        });
        db.insert(marineArchives)
          .values({
            stream: "buoys",
            archive_day: day,
            r2_key: receipt.dbValue,
            row_count: merged.length,
            archived_at: clock(),
          })
          .onConflictDoUpdate({
            target: [marineArchives.stream, marineArchives.archive_day],
            set: { row_count: merged.length, archived_at: clock() },
          })
          .run();
        db.delete(buoyObs).where(inDay).run();
        archived.push(`buoys:${day}`);
      }
    }

    return archived;
  }

  async function tides(stationCode?: string | null): Promise<NlTidesSnapshot> {
    let rows = db.select().from(tideStations).all();
    if (rows.length === 0) {
      await syncTides().catch(() => {});
      rows = db.select().from(tideStations).all();
    }
    const filtered = stationCode
      ? rows.filter((r) => r.station_code === stationCode.trim())
      : rows;
    return {
      credit: "Canadian Hydrographic Service (CHS) IWLS — not for navigation",
      fetched_at: new Date(
        Math.max(0, ...filtered.map((r) => r.updated_at)) || clock(),
      ).toISOString(),
      stations: filtered.map((r) => ({
        id: r.station_id,
        code: r.station_code,
        name: r.name,
        lat: r.lat,
        lon: r.lon,
        latest_meters: r.latest_meters,
        latest_at: r.latest_at,
        trend:
          r.trend === "rising" || r.trend === "falling" ? r.trend : "steady",
        extremes: JSON.parse(
          r.extremes_json,
        ) as NlTidesSnapshot["stations"][number]["extremes"],
      })),
    };
  }

  async function listBuoys(): Promise<NlOceanBuoysSnapshot> {
    let rows = db.select().from(buoys).all();
    if (rows.length === 0) {
      await syncBuoys().catch(() => {});
      rows = db.select().from(buoys).all();
    }
    return {
      credit:
        "SmartAtlantic Alliance / Fisheries and Marine Institute (MUN) via ERDDAP",
      fetched_at: new Date(
        Math.max(0, ...rows.map((r) => r.updated_at)) || clock(),
      ).toISOString(),
      buoys: rows.map((r) => ({
        id: r.buoy_id,
        name: r.name,
        lat: r.lat,
        lon: r.lon,
        observed_at: r.observed_at,
        wave_ht_sig_m: r.wave_ht_sig_m,
        wave_ht_max_m: r.wave_ht_max_m,
        wave_dir_deg: r.wave_dir_deg,
        curr_spd_ms: r.curr_spd_ms,
        curr_dir_deg: r.curr_dir_deg,
        wind_spd_ms: r.wind_spd_ms,
        wind_dir_deg: r.wind_dir_deg,
        surface_temp_c: r.surface_temp_c,
        air_temp_c: r.air_temp_c,
        url: r.url,
      })),
    };
  }

  function tideHistory(opts: {
    station?: string | null;
    sinceMs: number;
    untilMs: number;
  }) {
    const conds = [
      gte(tideObs.observed_at, opts.sinceMs),
      lte(tideObs.observed_at, opts.untilMs),
    ];
    if (opts.station?.trim()) {
      conds.push(eq(tideObs.station_code, opts.station.trim()));
    }
    return db
      .select()
      .from(tideObs)
      .where(and(...conds))
      .orderBy(asc(tideObs.observed_at))
      .limit(5000)
      .all()
      .map((r) => ({
        station_code: r.station_code,
        observed_at: new Date(r.observed_at).toISOString(),
        meters: r.meters,
      }));
  }

  function buoyHistory(opts: {
    buoy?: string | null;
    sinceMs: number;
    untilMs: number;
  }) {
    const conds = [
      gte(buoyObs.observed_at, opts.sinceMs),
      lte(buoyObs.observed_at, opts.untilMs),
    ];
    if (opts.buoy?.trim()) {
      conds.push(eq(buoyObs.buoy_id, opts.buoy.trim()));
    }
    return db
      .select()
      .from(buoyObs)
      .where(and(...conds))
      .orderBy(asc(buoyObs.observed_at))
      .limit(5000)
      .all()
      .map((r) => ({
        buoy_id: r.buoy_id,
        observed_at: new Date(r.observed_at).toISOString(),
        wave_ht_sig_m: r.wave_ht_sig_m,
        wave_ht_max_m: r.wave_ht_max_m,
        wave_dir_deg: r.wave_dir_deg,
        curr_spd_ms: r.curr_spd_ms,
        curr_dir_deg: r.curr_dir_deg,
        wind_spd_ms: r.wind_spd_ms,
        wind_dir_deg: r.wind_dir_deg,
        surface_temp_c: r.surface_temp_c,
        air_temp_c: r.air_temp_c,
      }));
  }

  function stats(): {
    tide_stations: number;
    tide_obs_hot: number;
    buoys: number;
    buoy_obs_hot: number;
    archives: number;
  } {
    return {
      tide_stations: db.select().from(tideStations).all().length,
      tide_obs_hot: db.select().from(tideObs).all().length,
      buoys: db.select().from(buoys).all().length,
      buoy_obs_hot: db.select().from(buoyObs).all().length,
      archives: db.select().from(marineArchives).all().length,
    };
  }

  function hasTides(): boolean {
    return (
      db
        .select({ id: tideStations.station_id })
        .from(tideStations)
        .limit(1)
        .get() !== undefined
    );
  }

  function hasBuoys(): boolean {
    return (
      db.select({ id: buoys.buoy_id }).from(buoys).limit(1).get() !== undefined
    );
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
    syncTides,
    syncBuoys,
    archiveExpiredDays,
    tides,
    tideHistory,
    buoys: listBuoys,
    buoyHistory,
    hasTides,
    hasBuoys,
  };
}

export type MarineStore = Awaited<ReturnType<typeof createMarineStore>>;
