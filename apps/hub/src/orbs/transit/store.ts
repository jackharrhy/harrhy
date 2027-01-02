import type { BucketLike } from "@harrhy/orbit/buckets";
import { createSingleBucketInternalScope } from "../../storage/contract.ts";
import {
  type ArchiveBucket,
  fetchFeed,
  type FeedFetch,
  fnv1aHex,
} from "../../shared/feed-fetch.ts";
import {
  and,
  asc,
  desc,
  eq,
  gte,
  isNull,
  lt,
  lte,
  notInArray,
} from "drizzle-orm";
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
  daysInRange,
  gzipNdjson,
  gunzipNdjson,
  utcDay,
  utcDayBounds,
} from "../../plow/coverage.ts";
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
  fetchMetrobusBulletins,
  type MetrobusBulletinsSnapshot,
} from "./client.ts";
import {
  busArchives,
  busBulletins,
  busPolls,
  busPositions,
  busRoutes,
  transitSchema,
} from "../transit-schema.gen.ts";

/** Positions stay in SQLite this long, then move to R2 by UTC day. */
const HOT_DAYS = 14;
/** A bus is stored again once it has moved this far, or this long has passed. */
const MOVE_METRES = 25;
const STILL_MS = 2 * 60_000;
/** FleetView lists buses that have stopped reporting; older than this, they're off the road. */
const LIVE_MAX_AGE_MS = 10 * 60_000;
/** One lateness row a minute is plenty for history. */
const POLL_ROW_MS = 60_000;
const LATENESS_MAX_DAYS = 2000;
const MIN_ROUTES = 5;

export const transitArchiveKey = (day: string) =>
  `plow/transit/metrobus/${day}.ndjson.gz`;

export interface TransitStoreOptions {
  readonly fetchFn: FeedFetch;
  readonly bucket?: ArchiveBucket;
  readonly now?: () => number;
  readonly operatorDid?: string | null;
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

function bulletinHash(b: {
  title: string;
  updated_at: string | null;
  body: string;
}): string {
  return fnv1aHex(`${b.title}\0${b.updated_at ?? ""}\0${b.body}`);
}

export async function createTransitStore(
  storage: OrbStorageInput,
  options: TransitStoreOptions,
) {
  const clock = options.now ?? Date.now;
  const transitOrb = defineOrb({
    id: "harrhy.transit",
    schema: transitSchema,
    views: {},
    queries: {
      live: orbQuery(z.object({}), () => live, {
        description: "Read live Metrobus vehicle positions and route notices",
      }),
      routes: orbQuery(z.object({}), () => routes(), {
        description: "Read Metrobus GTFS route shapes GeoJSON",
      }),
      lateness: orbQuery(
        z.object({
          days: z
            .number()
            .int()
            .min(1)
            .max(LATENESS_MAX_DAYS)
            .optional()
            .describe("Lookback days (1-2000, default 7)"),
        }),
        (_ctx, input) => lateness(input.days ?? 7),
        { description: "Read Metrobus on-time and lateness history" },
      ),
    },
    methods: {
      poll: orbMethod(z.object({}), () => poll(), {
        description: "Poll Metrobus FleetView vehicles and route status",
      }),
      syncRoutes: orbMethod(z.object({}), () => syncRoutes(), {
        description: "Sync Metrobus GTFS route shapes",
      }),
      archiveExpiredDays: orbMethod(z.object({}), () => archiveExpiredDays(), {
        description:
          "Archive hot bus positions older than retention window to R2",
      }),
      importArchiveDay: orbMethod(
        z.object({
          day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          positions: z.array(
            z.object({
              v: z.string(),
              t: z.number(),
              x: z.number(),
              y: z.number(),
              b: z.number().nullable().optional(),
              s: z.number().nullable().optional(),
              r: z.string().nullable().optional(),
              m: z.number().nullable().optional(),
            }),
          ),
          polls: z.array(
            z.object({
              polled_at: z.number(),
              buses: z.number().int(),
              late: z.number().int(),
              early: z.number().int(),
              mins_late_total: z.number().int(),
            }),
          ),
        }),
        (_ctx, input) => importArchiveDay(input),
        {
          description:
            "Import a historical UTC day of bus positions into R2 archive and bus_polls",
        },
      ),
    },
  });
  const runtime = new OrbRuntime(storage, transitOrb, {
    pollIntervalMs: 0,
    authorize:
      options.operatorDid !== undefined
        ? createOperatorAuthorize(options.operatorDid)
        : undefined,
  });
  await runtime.ensureMigrated();
  const db = runtime.db;

  function get(url: string, extra?: Record<string, string>): Promise<Response> {
    return fetchFeed(options.fetchFn, url, {
      headers: extra,
      timeoutMs: 30_000,
    });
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
      .from(busPositions)
      .where(gte(busPositions.observed_at, since))
      .orderBy(asc(busPositions.observed_at))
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
      db.insert(busPositions)
        .values({
          vehicle_id: b.id,
          observed_at: b.at,
          route_id: b.route,
          lng: b.lng,
          lat: b.lat,
          heading: b.heading !== null ? Math.round(b.heading) : null,
          speed: b.speed !== null ? Math.round(b.speed) : null,
          mins_off:
            b.mins_off === null
              ? null
              : Math.round(b.status === "early" ? -b.mins_off : b.mins_off),
        })
        .onConflictDoNothing()
        .run();
      last.set(b.id, { at: b.at, lng: b.lng, lat: b.lat });
      added++;
    }
    if (now - lastPollRow >= POLL_ROW_MS) {
      const late = buses.filter((b) => b.status === "late");
      db.insert(busPolls)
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
      db.insert(busRoutes)
        .values({ route_id: r.id, ...row })
        .onConflictDoUpdate({ target: busRoutes.route_id, set: row })
        .run();
    }
    db.delete(busRoutes)
      .where(
        notInArray(
          busRoutes.route_id,
          fresh.map((r) => r.id),
        ),
      )
      .run();
    routesCache = null;
    return { routes: fresh.length };
  }

  function hasRoutes(): boolean {
    return (
      db.select({ id: busRoutes.route_id }).from(busRoutes).limit(1).get() !==
      undefined
    );
  }

  function routes(): TransitRoutes {
    routesCache ??= {
      credit: TRANSIT_CREDIT,
      type: "FeatureCollection",
      features: db
        .select()
        .from(busRoutes)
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
        .from(busPolls)
        .where(gte(busPolls.polled_at, since))
        .orderBy(asc(busPolls.polled_at))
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
      .select({ at: busPositions.observed_at })
      .from(busPositions)
      .orderBy(asc(busPositions.observed_at))
      .limit(1)
      .get();
    if (!oldest || oldest.at >= cutoff) return [];
    const archived: string[] = [];
    for (const day of daysInRange(oldest.at, cutoff)) {
      const { start, end } = utcDayBounds(day);
      const inDay = and(
        gte(busPositions.observed_at, start),
        lt(busPositions.observed_at, end),
      );
      const rows = db
        .select()
        .from(busPositions)
        .where(inDay)
        .orderBy(asc(busPositions.observed_at))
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
      const receipt = await createSingleBucketInternalScope(
        "plow-transit",
        bucket as unknown as BucketLike,
      ).putExistingKey(key, await gzipNdjson(merged), {
        httpMetadata: { contentType: "application/x-ndjson" },
      });
      db.insert(busArchives)
        .values({
          archive_day: day,
          r2_key: receipt.dbValue,
          position_count: merged.length,
          archived_at: clock(),
        })
        .onConflictDoUpdate({
          target: busArchives.archive_day,
          set: { position_count: merged.length, archived_at: clock() },
        })
        .run();
      db.delete(busPositions).where(inDay).run();
      archived.push(day);
    }
    return archived;
  }

  async function importArchiveDay(input: {
    day: string;
    positions: Array<{
      v: string;
      t: number;
      x: number;
      y: number;
      b?: number | null;
      s?: number | null;
      r?: string | null;
      m?: number | null;
    }>;
    polls: Array<{
      polled_at: number;
      buses: number;
      late: number;
      early: number;
      mins_late_total: number;
    }>;
  }): Promise<{ day: string; positions: number; polls: number }> {
    const bucket = options.bucket;
    if (!bucket) throw new Error("Transit archive bucket not configured");
    const existing = (await readArchive(input.day)) as Array<{
      v?: string;
      t?: number;
    }>;
    const byKey = new Map<string, object>();
    for (const row of existing) {
      if (row.v != null && row.t != null) byKey.set(`${row.v}:${row.t}`, row);
    }
    for (const p of input.positions) {
      byKey.set(`${p.v}:${p.t}`, {
        v: p.v,
        t: p.t,
        x: p.x,
        y: p.y,
        b: p.b ?? null,
        s: p.s ?? null,
        r: p.r ?? null,
        m: p.m ?? null,
      });
    }
    const merged = Array.from(byKey.values()).toSorted(
      (a, b) => ((a as { t?: number }).t ?? 0) - ((b as { t?: number }).t ?? 0),
    );
    const key = transitArchiveKey(input.day);
    if (merged.length > 0) {
      const receipt = await createSingleBucketInternalScope(
        "plow-transit",
        bucket as unknown as BucketLike,
      ).putExistingKey(key, await gzipNdjson(merged), {
        httpMetadata: { contentType: "application/x-ndjson" },
      });
      db.insert(busArchives)
        .values({
          archive_day: input.day,
          r2_key: receipt.dbValue,
          position_count: merged.length,
          archived_at: clock(),
        })
        .onConflictDoUpdate({
          target: busArchives.archive_day,
          set: { position_count: merged.length, archived_at: clock() },
        })
        .run();
    }
    for (const pollRow of input.polls) {
      db.insert(busPolls).values(pollRow).onConflictDoNothing().run();
    }
    return {
      day: input.day,
      positions: merged.length,
      polls: input.polls.length,
    };
  }

  async function syncBulletins(): Promise<{ bulletins: number }> {
    const snap = await fetchMetrobusBulletins(options.fetchFn);
    const now = clock();
    const openRows = db
      .select()
      .from(busBulletins)
      .where(isNull(busBulletins.gone_at))
      .all();
    const openById = new Map(openRows.map((r) => [r.bulletin_id, r]));
    const seenNow = new Set<string>();

    for (const b of snap.bulletins) {
      seenNow.add(b.id);
      const hash = bulletinHash(b);
      const existing = openById.get(b.id);
      if (existing) {
        if (existing.content_hash === hash) {
          db.update(busBulletins)
            .set({ last_seen_at: now })
            .where(
              and(
                eq(busBulletins.bulletin_id, existing.bulletin_id),
                eq(busBulletins.first_seen_at, existing.first_seen_at),
              ),
            )
            .run();
        } else {
          db.update(busBulletins)
            .set({
              content_hash: hash,
              title: b.title,
              updated_at: b.updated_at,
              body: b.body,
              url: b.url,
              last_seen_at: now,
            })
            .where(
              and(
                eq(busBulletins.bulletin_id, existing.bulletin_id),
                eq(busBulletins.first_seen_at, existing.first_seen_at),
              ),
            )
            .run();
        }
      } else {
        // Brand-new bulletin or re-appearance after an earlier removal: open a fresh span.
        db.insert(busBulletins)
          .values({
            bulletin_id: b.id,
            first_seen_at: now,
            last_seen_at: now,
            gone_at: null,
            content_hash: hash,
            title: b.title,
            updated_at: b.updated_at,
            body: b.body,
            url: b.url,
          })
          .run();
      }
    }

    // Close spans for bulletins no longer present on the page (preserving [first_seen_at, gone_at]).
    for (const row of openRows) {
      if (!seenNow.has(row.bulletin_id)) {
        db.update(busBulletins)
          .set({ gone_at: now })
          .where(
            and(
              eq(busBulletins.bulletin_id, row.bulletin_id),
              eq(busBulletins.first_seen_at, row.first_seen_at),
            ),
          )
          .run();
      }
    }

    return { bulletins: snap.bulletins.length };
  }

  let bulletinsBootstrapAt = 0;

  function hasAnyBulletins(): boolean {
    return (
      db
        .select({ id: busBulletins.bulletin_id })
        .from(busBulletins)
        .limit(1)
        .get() !== undefined
    );
  }

  async function bulletins(opts?: {
    includeHistory?: boolean;
    sinceMs?: number;
    untilMs?: number;
  }): Promise<MetrobusBulletinsSnapshot> {
    const includeHistory = Boolean(opts?.includeHistory);
    const now = clock();
    if (!hasAnyBulletins() && now - bulletinsBootstrapAt > 60_000) {
      bulletinsBootstrapAt = now;
      await syncBulletins().catch(() => {});
    }
    const conds = [];
    if (!includeHistory) conds.push(isNull(busBulletins.gone_at));
    if (opts?.sinceMs !== undefined)
      conds.push(gte(busBulletins.last_seen_at, opts.sinceMs));
    if (opts?.untilMs !== undefined)
      conds.push(lte(busBulletins.first_seen_at, opts.untilMs));
    const rows = db
      .select()
      .from(busBulletins)
      .where(conds.length > 0 ? and(...conds) : undefined)
      .orderBy(desc(busBulletins.first_seen_at), asc(busBulletins.bulletin_id))
      .all();
    return {
      credit: TRANSIT_CREDIT,
      fetched_at: new Date(rows[0]?.last_seen_at ?? clock()).toISOString(),
      url: "https://www.metrobusmobile.com/bulletins.asp",
      bulletins: rows.map((r) => ({
        id: r.bulletin_id,
        title: r.title,
        updated_at: r.updated_at,
        body: r.body,
        url: r.url,
        active: r.gone_at === null,
        first_seen_at: r.first_seen_at,
        last_seen_at: r.last_seen_at,
        gone_at: r.gone_at,
      })),
    };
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
    poll,
    syncRoutes,
    syncBulletins,
    hasRoutes,
    live: () => live,
    routes,
    bulletins,
    lateness,
    archiveExpiredDays,
  };
}

export type TransitStore = Awaited<ReturnType<typeof createTransitStore>>;
