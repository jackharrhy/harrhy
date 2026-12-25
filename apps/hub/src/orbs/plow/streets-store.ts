import { and, desc, eq, gte, lt, max, sql } from "drizzle-orm";
import { defineOrb, OrbRuntime, type OrbStorageInput } from "@harrhy/orbit";
import { PLOW_USER_AGENT } from "../../plow/cameras.ts";
import type { PlowTrail } from "../../plow/coverage.ts";
import type { PlowFetch } from "../../plow/sources.ts";
import {
  clearsStreets,
  indexStreets,
  matchStreets,
  parseSnowRemovalNotices,
  parseSnowRemovalStreets,
  parseStreets,
  snowRemovalNoticesUrl,
  snowRemovalStreetsUrl,
  STREET_PAGE,
  streetPageUrl,
  STREETS_CREDIT,
  type StreetIndex,
  type StreetSegment,
} from "../../plow/streets.ts";
import {
  plowSnowRemovalNotices,
  plowSnowRemovalStreets,
  plowStreetPasses,
  plowStreetSegments,
  plowStreetsSchema,
} from "../plow-streets-schema.gen.ts";

/** Each match re-reads this much before the last run, so a pass split across runs still counts. */
const MATCH_OVERLAP_MS = 15 * 60_000;
/** A cold start looks back this far. */
const MATCH_FIRST_MS = 24 * 60 * 60_000;
/** Plow touches of one segment closer together than this are one pass. */
const REPASS_MS = 30 * 60_000;
/** How far back /api/streets/passes looks. */
const PASSES_WINDOW_MS = 7 * 24 * 60 * 60_000;
const PASSES_KEEP_MS = 400 * 24 * 60 * 60_000;
/** Snow-removal notices are posted the morning of; look a little either side. */
const NOTICE_LOOKBACK_MS = 3 * 24 * 60 * 60_000;
/** The first poll copies every past notice too (a few dozen a winter). */
const NOTICE_HISTORY_MS = 3 * 365 * 24 * 60 * 60_000;
const NOTICE_LOOKAHEAD_MS = 7 * 24 * 60 * 60_000;
/** The priority layer has ~4,400 segments; fewer than this means a bad sync. */
const MIN_SEGMENTS = 1000;

const PlowStreetsOrb = defineOrb({
  id: "harrhy.plow.streets",
  schema: plowStreetsSchema,
  views: {},
  methods: {},
});

export interface PlowStreetsStoreOptions {
  readonly fetchFn: PlowFetch;
  /** St. John's plow trails over a window, from its source DO. */
  readonly readTrails: (since: number, until: number) => Promise<Trail[]>;
  readonly now?: () => number;
}

/** Plain arrays: DO RPC types don't keep tuples. */
type Trail = Pick<PlowTrail, "vehicleId" | "vehicleType" | "timestamps"> & {
  readonly coordinates: readonly (readonly number[])[];
};

type Line = { type: "LineString"; coordinates: number[][] };

export interface StreetsGeoJSON {
  readonly credit: string;
  readonly type: "FeatureCollection";
  readonly features: {
    type: "Feature";
    id: number;
    geometry: Line;
    properties: {
      id: number;
      name: string;
      from: string | null;
      to: string | null;
      priority: number | null;
    };
  }[];
}

export interface StreetPassesSnapshot {
  readonly credit: string;
  readonly at: number;
  readonly since: number;
  /** Segment id to when a plow last passed along it. */
  readonly last: Record<string, number>;
}

export interface SnowRemovalSnapshot {
  readonly credit: string;
  readonly notices: {
    id: number;
    starts_at: number;
    ends_at: number;
    posted_at: number;
    streets: {
      type: "FeatureCollection";
      features: {
        type: "Feature";
        geometry: Line;
        properties: { name: string; from: string | null; to: string | null };
      }[];
    };
  }[];
}

const round = (n: number) => Math.round(n * 1e5) / 1e5;
const lineJson = (coords: readonly [number, number][]) =>
  JSON.stringify(coords.map(([x, y]) => [round(x), round(y)]));

export async function createPlowStreetsStore(
  storage: OrbStorageInput,
  options: PlowStreetsStoreOptions,
) {
  const clock = options.now ?? Date.now;
  const runtime = new OrbRuntime(storage, PlowStreetsOrb, {
    pollIntervalMs: 0,
  });
  await runtime.ensureMigrated();
  const db = runtime.db;
  const headers = { "User-Agent": PLOW_USER_AGENT };

  async function get(url: string): Promise<Response> {
    const res = await options.fetchFn(url, {
      headers,
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok)
      throw new Error(`${new URL(url).host} responded ${res.status}`);
    return res;
  }

  let index: StreetIndex | null = null;
  let geojson: StreetsGeoJSON | null = null;

  function segments(): StreetSegment[] {
    return db
      .select()
      .from(plowStreetSegments)
      .all()
      .map((r) => ({
        id: r.segment_id,
        name: r.street_name,
        from: r.from_street,
        to: r.to_street,
        priority: r.priority,
        coordinates: JSON.parse(r.geometry) as [number, number][],
      }));
  }

  /** Copies the city's priority layer; segments are never deleted, so old passes keep their street. */
  async function syncStreets(): Promise<{ segments: number }> {
    const all: StreetSegment[] = [];
    for (let offset = 0; ; offset += STREET_PAGE) {
      const page = parseStreets(
        await (await get(streetPageUrl(offset))).json(),
      );
      all.push(...page);
      if (page.length < STREET_PAGE || offset > 50_000) break;
    }
    if (all.length < MIN_SEGMENTS)
      throw new Error(`City street layer returned only ${all.length} segments`);
    const now = clock();
    for (const s of all) {
      const row = {
        street_name: s.name,
        from_street: s.from,
        to_street: s.to,
        priority: s.priority,
        geometry: lineJson(s.coordinates),
        synced_at: now,
      };
      db.insert(plowStreetSegments)
        .values({ segment_id: s.id, ...row })
        .onConflictDoUpdate({ target: plowStreetSegments.segment_id, set: row })
        .run();
    }
    index = null;
    geojson = null;
    return { segments: all.length };
  }

  function hasStreets(): boolean {
    return (
      db
        .select({ n: sql<number>`count(*)` })
        .from(plowStreetSegments)
        .get()!.n > 0
    );
  }

  /** Records one pass, or extends the pass it continues. Returns true when new. */
  function recordPass(segmentId: number, vehicleId: string, at: number) {
    const last = db
      .select({ at: plowStreetPasses.plowed_at })
      .from(plowStreetPasses)
      .where(
        and(
          eq(plowStreetPasses.segment_id, segmentId),
          gte(plowStreetPasses.plowed_at, at - REPASS_MS),
          lt(plowStreetPasses.plowed_at, at + REPASS_MS),
        ),
      )
      .orderBy(desc(plowStreetPasses.plowed_at))
      .limit(1)
      .get();
    if (last) {
      if (at > last.at)
        db.update(plowStreetPasses)
          .set({ plowed_at: at, vehicle_id: vehicleId })
          .where(
            and(
              eq(plowStreetPasses.segment_id, segmentId),
              eq(plowStreetPasses.plowed_at, last.at),
            ),
          )
          .run();
      return false;
    }
    db.insert(plowStreetPasses)
      .values({ segment_id: segmentId, plowed_at: at, vehicle_id: vehicleId })
      .onConflictDoNothing()
      .run();
    return true;
  }

  /**
   * Matches plow trails from `since` (minus an overlap) to now against the
   * street segments. Returns the cursor for the next run.
   */
  async function matchPasses(
    since: number | null,
  ): Promise<{ until: number; pings: number; passes: number; added: number }> {
    const until = clock();
    if (!hasStreets())
      return { until: since ?? until, pings: 0, passes: 0, added: 0 };
    index ??= indexStreets(segments());
    const from = Math.max(
      (since ?? until - MATCH_FIRST_MS) - MATCH_OVERLAP_MS,
      until - MATCH_FIRST_MS,
    );
    const trails = (await options.readTrails(from, until)).filter((t) =>
      clearsStreets(t.vehicleType),
    );
    const pings = trails.flatMap((t) =>
      t.coordinates.map((c, i) => ({
        vehicleId: t.vehicleId,
        observedAt: t.timestamps[i]!,
        lng: c[0]!,
        lat: c[1]!,
      })),
    );
    const found = matchStreets(index, pings).toSorted(
      (a, b) => a.plowedAt - b.plowedAt,
    );
    let added = 0;
    for (const p of found)
      if (recordPass(p.segmentId, p.vehicleId, p.plowedAt)) added++;
    return { until, pings: pings.length, passes: found.length, added };
  }

  async function pollSnowRemoval(): Promise<{
    notices: number;
    added: number;
  }> {
    const now = clock();
    const empty = !db
      .select({ id: plowSnowRemovalNotices.notice_id })
      .from(plowSnowRemovalNotices)
      .limit(1)
      .get();
    const lookback = empty ? NOTICE_HISTORY_MS : NOTICE_LOOKBACK_MS;
    const notices = parseSnowRemovalNotices(
      await (
        await get(
          snowRemovalNoticesUrl(now - lookback, now + NOTICE_LOOKAHEAD_MS),
        )
      ).text(),
    );
    let added = 0;
    for (const n of notices) {
      const known = db
        .select({ id: plowSnowRemovalNotices.notice_id })
        .from(plowSnowRemovalNotices)
        .where(eq(plowSnowRemovalNotices.notice_id, n.id))
        .get();
      if (known) continue;
      const listed = parseSnowRemovalStreets(
        await (await get(snowRemovalStreetsUrl(n.id))).json(),
      );
      // Streets first: a notice row without them would never be fetched again.
      listed.forEach((s, seq) =>
        db
          .insert(plowSnowRemovalStreets)
          .values({
            notice_id: n.id,
            seq,
            street_name: s.name,
            from_street: s.from,
            to_street: s.to,
            geometry: lineJson(s.coordinates),
          })
          .onConflictDoNothing()
          .run(),
      );
      db.insert(plowSnowRemovalNotices)
        .values({
          notice_id: n.id,
          starts_at: n.startsAt,
          ends_at: n.endsAt,
          posted_at: n.postedAt,
        })
        .run();
      added++;
    }
    return { notices: notices.length, added };
  }

  function prunePasses(): { pruned: number } {
    const cutoff = clock() - PASSES_KEEP_MS;
    const n =
      db
        .select({ n: sql<number>`count(*)` })
        .from(plowStreetPasses)
        .where(lt(plowStreetPasses.plowed_at, cutoff))
        .get()?.n ?? 0;
    if (n > 0)
      db.delete(plowStreetPasses)
        .where(lt(plowStreetPasses.plowed_at, cutoff))
        .run();
    return { pruned: n };
  }

  function streets(): StreetsGeoJSON {
    geojson ??= {
      credit: STREETS_CREDIT,
      type: "FeatureCollection",
      features: segments().map((s) => ({
        type: "Feature",
        id: s.id,
        geometry: { type: "LineString", coordinates: s.coordinates },
        properties: {
          id: s.id,
          name: s.name,
          from: s.from,
          to: s.to,
          priority: s.priority,
        },
      })),
    };
    return geojson;
  }

  function passes(): StreetPassesSnapshot {
    const at = clock();
    const since = at - PASSES_WINDOW_MS;
    const rows = db
      .select({
        id: plowStreetPasses.segment_id,
        last: max(plowStreetPasses.plowed_at),
      })
      .from(plowStreetPasses)
      .where(gte(plowStreetPasses.plowed_at, since))
      .groupBy(plowStreetPasses.segment_id)
      .all();
    return {
      credit: STREETS_CREDIT,
      at,
      since,
      last: Object.fromEntries(rows.map((r) => [String(r.id), r.last!])),
    };
  }

  /** Every pass along one segment in the window, newest first. */
  function segmentPasses(segmentId: number): number[] {
    return db
      .select({ at: plowStreetPasses.plowed_at })
      .from(plowStreetPasses)
      .where(
        and(
          eq(plowStreetPasses.segment_id, segmentId),
          gte(plowStreetPasses.plowed_at, clock() - PASSES_WINDOW_MS),
        ),
      )
      .orderBy(desc(plowStreetPasses.plowed_at))
      .all()
      .map((r) => r.at);
  }

  /** Notices still in effect or coming up. */
  function snowRemoval(): SnowRemovalSnapshot {
    const notices = db
      .select()
      .from(plowSnowRemovalNotices)
      .where(gte(plowSnowRemovalNotices.ends_at, clock()))
      .orderBy(plowSnowRemovalNotices.starts_at)
      .all();
    return {
      credit: STREETS_CREDIT,
      notices: notices.map((n) => ({
        id: n.notice_id,
        starts_at: n.starts_at,
        ends_at: n.ends_at,
        posted_at: n.posted_at,
        streets: {
          type: "FeatureCollection",
          features: db
            .select()
            .from(plowSnowRemovalStreets)
            .where(eq(plowSnowRemovalStreets.notice_id, n.notice_id))
            .orderBy(plowSnowRemovalStreets.seq)
            .all()
            .map((s) => ({
              type: "Feature",
              geometry: {
                type: "LineString",
                coordinates: JSON.parse(s.geometry) as [number, number][],
              },
              properties: {
                name: s.street_name,
                from: s.from_street,
                to: s.to_street,
              },
            })),
        },
      })),
    };
  }

  return {
    runtime,
    syncStreets,
    hasStreets,
    matchPasses,
    pollSnowRemoval,
    prunePasses,
    streets,
    passes,
    segmentPasses,
    snowRemoval,
  };
}

export type PlowStreetsStore = Awaited<
  ReturnType<typeof createPlowStreetsStore>
>;
