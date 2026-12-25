import { and, asc, gte, lt, notInArray } from "drizzle-orm";
import { defineOrb, OrbRuntime, type OrbStorageInput } from "@harrhy/orbit";
import { PLOW_USER_AGENT } from "../../plow/cameras.ts";
import {
  daysInRange,
  gzipNdjson,
  gunzipNdjson,
  utcDay,
  utcDayBounds,
} from "../../plow/coverage.ts";
import type { PlowArchiveBucket } from "./source-store.ts";
import type { PlowFetch } from "../../plow/sources.ts";
import {
  type Bus,
  FLEETVIEW_HEADERS,
  GTFS_URL,
  parseBuses,
  parseExceptions,
  parseGtfsRoutes,
  routeStatusUrl,
  TRANSIT_CREDIT,
  unzipText,
  vehiclesUrl,
} from "../../plow/transit.ts";
import {
  plowBusArchives,
  plowBusPolls,
  plowBusPositions,
  plowBusRoutes,
  plowTransitSchema,
} from "../plow-transit-schema.gen.ts";

/** Positions stay in SQLite this long, then move to R2 by UTC day. */
const HOT_DAYS = 14;
/** A bus is stored again once it has moved this far, or this long has passed. */
const MOVE_METRES = 25;
const STILL_MS = 2 * 60_000;
/** FleetView lists buses that have stopped reporting; older than this, they're off the road. */
const LIVE_MAX_AGE_MS = 10 * 60_000;
/** One lateness row a minute is plenty for history. */
const POLL_ROW_MS = 60_000;
const LATENESS_MAX_DAYS = 400;
const MIN_ROUTES = 5;

const PlowTransitOrb = defineOrb({
  id: "harrhy.plow.transit",
  schema: plowTransitSchema,
  views: {},
  methods: {},
});

export const transitArchiveKey = (day: string) =>
  `plow/transit/metrobus/${day}.ndjson.gz`;

export interface PlowTransitStoreOptions {
  readonly fetchFn: PlowFetch;
  readonly bucket?: PlowArchiveBucket;
  readonly now?: () => number;
}

export interface TransitLive {
  readonly credit: string;
  /** Last successful poll, or null before the first. */
  readonly polled_at: number | null;
  readonly buses: Bus[];
  /** Detours and suspensions Metrobus has posted, by route. */
  readonly notices: { route: string; text: string }[];
}

export interface TransitRoutes {
  readonly credit: string;
  readonly type: "FeatureCollection";
  readonly features: {
    type: "Feature";
    id: string;
    geometry: { type: "MultiLineString"; coordinates: number[][][] };
    properties: {
      id: string;
      short_name: string;
      long_name: string;
      color: string | null;
      url: string | null;
    };
  }[];
}

export interface TransitLateness {
  readonly credit: string;
  readonly since: number;
  /** `[polled_at, buses, late, early, total minutes late]`, about one a minute. */
  readonly polls: number[][];
}

function metres(
  a: { lng: number; lat: number },
  b: { lng: number; lat: number },
) {
  const k = 111_320;
  return Math.hypot(
    (a.lng - b.lng) * k * Math.cos((a.lat * Math.PI) / 180),
    (a.lat - b.lat) * k,
  );
}

export async function createPlowTransitStore(
  storage: OrbStorageInput,
  options: PlowTransitStoreOptions,
) {
  const clock = options.now ?? Date.now;
  const runtime = new OrbRuntime(storage, PlowTransitOrb, {
    pollIntervalMs: 0,
  });
  await runtime.ensureMigrated();
  const db = runtime.db;

  async function get(
    url: string,
    extra?: Record<string, string>,
  ): Promise<Response> {
    const res = await options.fetchFn(url, {
      headers: { "User-Agent": PLOW_USER_AGENT, ...extra },
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok)
      throw new Error(`${new URL(url).host} responded ${res.status}`);
    return res;
  }

  let live: TransitLive = {
    credit: TRANSIT_CREDIT,
    polled_at: null,
    buses: [],
    notices: [],
  };
  /** Where each bus was last stored; rebuilt from SQLite after a restart. */
  let lastStored: Map<string, { at: number; lng: number; lat: number }> | null =
    null;
  let lastPollRow = 0;

  function stored() {
    if (lastStored) return lastStored;
    lastStored = new Map();
    const since = clock() - 60 * 60_000;
    for (const r of db
      .select()
      .from(plowBusPositions)
      .where(gte(plowBusPositions.observed_at, since))
      .orderBy(asc(plowBusPositions.observed_at))
      .all())
      lastStored.set(r.vehicle_id, {
        at: r.observed_at,
        lng: r.lng,
        lat: r.lat,
      });
    return lastStored;
  }

  /** One look at FleetView: refreshes the live board and stores buses that moved. */
  async function poll(): Promise<{ buses: number; stored: number }> {
    const [vehicles, status] = await Promise.all([
      get(vehiclesUrl(), FLEETVIEW_HEADERS).then(
        (r) => r.json() as Promise<unknown>,
      ),
      get(routeStatusUrl(), FLEETVIEW_HEADERS).then(
        (r) => r.json() as Promise<unknown>,
      ),
    ]);
    if (!Array.isArray(vehicles))
      throw new Error("FleetView returned no vehicle list");
    const now = clock();
    const buses = parseBuses(vehicles, status).filter(
      (b) => now - b.at <= LIVE_MAX_AGE_MS,
    );
    live = {
      credit: TRANSIT_CREDIT,
      polled_at: now,
      buses,
      notices: parseExceptions(status),
    };
    const last = stored();
    let added = 0;
    for (const b of buses) {
      const prev = last.get(b.id);
      if (
        prev &&
        (b.at <= prev.at ||
          (metres(prev, b) < MOVE_METRES && b.at - prev.at < STILL_MS))
      )
        continue;
      db.insert(plowBusPositions)
        .values({
          vehicle_id: b.id,
          observed_at: b.at,
          route_id: b.route,
          lng: b.lng,
          lat: b.lat,
          heading: b.heading,
          speed: b.speed,
          mins_off:
            b.mins_off === null
              ? null
              : b.status === "early"
                ? -b.mins_off
                : b.mins_off,
        })
        .onConflictDoNothing()
        .run();
      last.set(b.id, { at: b.at, lng: b.lng, lat: b.lat });
      added++;
    }
    if (now - lastPollRow >= POLL_ROW_MS) {
      const late = buses.filter((b) => b.status === "late");
      db.insert(plowBusPolls)
        .values({
          polled_at: now,
          buses: buses.length,
          late: late.length,
          early: buses.filter((b) => b.status === "early").length,
          mins_late_total: late.reduce((s, b) => s + (b.mins_off ?? 0), 0),
        })
        .onConflictDoNothing()
        .run();
      lastPollRow = now;
    }
    return { buses: buses.length, stored: added };
  }

  let routesCache: TransitRoutes | null = null;

  /** Re-reads the GTFS route outlines; routes Metrobus dropped are removed. */
  async function syncRoutes(): Promise<{ routes: number }> {
    const zip = new Uint8Array(await (await get(GTFS_URL)).arrayBuffer());
    const fresh = parseGtfsRoutes(
      await unzipText(zip, ["routes.txt", "trips.txt", "shapes.txt"]),
    ).filter((r) => r.lines.length > 0);
    if (fresh.length < MIN_ROUTES)
      throw new Error(`GTFS listed only ${fresh.length} routes with shapes`);
    const now = clock();
    for (const r of fresh) {
      const row = {
        short_name: r.shortName,
        long_name: r.longName,
        color: r.color,
        url: r.url,
        shape: JSON.stringify(r.lines),
        synced_at: now,
      };
      db.insert(plowBusRoutes)
        .values({ route_id: r.id, ...row })
        .onConflictDoUpdate({ target: plowBusRoutes.route_id, set: row })
        .run();
    }
    db.delete(plowBusRoutes)
      .where(
        notInArray(
          plowBusRoutes.route_id,
          fresh.map((r) => r.id),
        ),
      )
      .run();
    routesCache = null;
    return { routes: fresh.length };
  }

  function hasRoutes(): boolean {
    return (
      db
        .select({ id: plowBusRoutes.route_id })
        .from(plowBusRoutes)
        .limit(1)
        .get() !== undefined
    );
  }

  function routes(): TransitRoutes {
    routesCache ??= {
      credit: TRANSIT_CREDIT,
      type: "FeatureCollection",
      features: db
        .select()
        .from(plowBusRoutes)
        .all()
        .toSorted((a, b) =>
          a.short_name.localeCompare(b.short_name, "en", { numeric: true }),
        )
        .map((r) => ({
          type: "Feature",
          id: r.route_id,
          geometry: {
            type: "MultiLineString",
            coordinates: JSON.parse(r.shape) as number[][][],
          },
          properties: {
            id: r.route_id,
            short_name: r.short_name,
            long_name: r.long_name,
            color: r.color,
            url: r.url,
          },
        })),
    };
    return routesCache;
  }

  function lateness(days: number): TransitLateness {
    const since =
      clock() - Math.min(Math.max(days, 1), LATENESS_MAX_DAYS) * 86_400_000;
    return {
      credit: TRANSIT_CREDIT,
      since,
      polls: db
        .select()
        .from(plowBusPolls)
        .where(gte(plowBusPolls.polled_at, since))
        .orderBy(asc(plowBusPolls.polled_at))
        .all()
        .map((p) => [p.polled_at, p.buses, p.late, p.early, p.mins_late_total]),
    };
  }

  async function readArchive(day: string): Promise<object[]> {
    const obj = await options.bucket?.get(transitArchiveKey(day));
    return obj ? gunzipNdjson(obj.body) : [];
  }

  /** Moves every full UTC day older than the hot window from SQLite to R2. */
  async function archiveExpiredDays(): Promise<string[]> {
    const bucket = options.bucket;
    if (!bucket) return [];
    const cutoff = utcDayBounds(utcDay(clock() - HOT_DAYS * 86_400_000)).start;
    const oldest = db
      .select({ at: plowBusPositions.observed_at })
      .from(plowBusPositions)
      .orderBy(asc(plowBusPositions.observed_at))
      .limit(1)
      .get();
    if (!oldest || oldest.at >= cutoff) return [];
    const archived: string[] = [];
    for (const day of daysInRange(oldest.at, cutoff)) {
      const { start, end } = utcDayBounds(day);
      const inDay = and(
        gte(plowBusPositions.observed_at, start),
        lt(plowBusPositions.observed_at, end),
      );
      const rows = db
        .select()
        .from(plowBusPositions)
        .where(inDay)
        .orderBy(asc(plowBusPositions.observed_at))
        .all();
      if (rows.length === 0) continue;
      const merged = [
        ...(await readArchive(day)),
        ...rows.map((r) => ({
          v: r.vehicle_id,
          t: r.observed_at,
          x: r.lng,
          y: r.lat,
          b: r.heading,
          s: r.speed,
          r: r.route_id,
          m: r.mins_off,
        })),
      ];
      const key = transitArchiveKey(day);
      await bucket.put(key, await gzipNdjson(merged), {
        httpMetadata: { contentType: "application/x-ndjson" },
      });
      db.insert(plowBusArchives)
        .values({
          archive_day: day,
          r2_key: key,
          position_count: merged.length,
          archived_at: clock(),
        })
        .onConflictDoUpdate({
          target: plowBusArchives.archive_day,
          set: { position_count: merged.length, archived_at: clock() },
        })
        .run();
      db.delete(plowBusPositions).where(inDay).run();
      archived.push(day);
    }
    return archived;
  }

  return {
    runtime,
    poll,
    syncRoutes,
    hasRoutes,
    live: () => live,
    routes,
    lateness,
    archiveExpiredDays,
  };
}

export type PlowTransitStore = Awaited<
  ReturnType<typeof createPlowTransitStore>
>;
