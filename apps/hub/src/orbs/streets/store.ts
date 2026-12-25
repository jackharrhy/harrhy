import { FEED_USER_AGENT, type FeedFetch } from "../../feeds/fetch.ts";
import { and, desc, eq, gte, lt, max, sql } from "drizzle-orm";
import {
  defineOrb,
  orbMethod,
  orbQuery,
  OrbRuntime,
  z,
  type OrbInvokePrincipal,
  type OrbManifest,
  type OrbStorageInput,
} from "@harrhy/orbit";
import type { PlowTrail } from "../../plow/coverage.ts";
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
} from "../../feeds/streets.ts";
import {
  snowRemovalNotices,
  snowRemovalStreets,
  streetPasses,
  streetSegments,
  streetsSchema,
} from "../streets-schema.gen.ts";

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

export interface StreetsStoreOptions {
  readonly fetchFn: FeedFetch;
  /** St. John's plow trails over a window, from its source DO. */
  readonly readTrails: (since: number, until: number) => Promise<Trail[]>;
  readonly now?: () => number;
  readonly operatorDid?: string | null;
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

export async function createStreetsStore(
  storage: OrbStorageInput,
  options: StreetsStoreOptions,
) {
  const clock = options.now ?? Date.now;
  const streetsOrb = defineOrb({
    id: "harrhy.streets",
    schema: streetsSchema,
    views: {},
    queries: {
      streets: orbQuery(
        z.object({}),
        () => streets(),
        {
          description:
            "Read St. John's street segments GeoJSON with clearing priorities",
        },
      ),
      passes: orbQuery(
        z.object({}),
        () => passes(),
        {
          description:
            "Read latest plow pass timestamp per street segment over the past 7 days",
        },
      ),
      segmentPasses: orbQuery(
        z.object({
          segmentId: z.number().int().describe("Street segment ID"),
        }),
        (_ctx, input) => segmentPasses(input.segmentId),
        {
          description:
            "List plow pass timestamps for a single street segment over the past 7 days",
        },
      ),
      snowRemoval: orbQuery(
        z.object({}),
        () => snowRemoval(),
        {
          description:
            "Read active and upcoming St. John's snow-removal notices",
        },
      ),
    },
    methods: {
      syncStreets: orbMethod(
        z.object({}),
        () => syncStreets(),
        { description: "Sync St. John's street priority segments from GIS" },
      ),
      matchPasses: orbMethod(
        z.object({
          since: z
            .number()
            .int()
            .min(0)
            .nullable()
            .optional()
            .describe("Cursor epoch ms to match plow trails from"),
        }),
        (_ctx, input) => matchPasses(input.since ?? null),
        { description: "Match St. John's plow trails against street segments" },
      ),
      pollSnowRemoval: orbMethod(
        z.object({}),
        () => pollSnowRemoval(),
        { description: "Poll St. John's snow-removal notices feed" },
      ),
      prunePasses: orbMethod(
        z.object({}),
        () => prunePasses(),
        { description: "Prune street pass rows older than retention window" },
      ),
    },
  });
  const runtime = new OrbRuntime(storage, streetsOrb, {
    pollIntervalMs: 0,
    authorize:
      options.operatorDid !== undefined
        ? (principal: OrbInvokePrincipal | null, action) =>
            action.kind !== "method" ||
            Boolean(
              options.operatorDid &&
                principal?.did &&
                principal.did === options.operatorDid,
            )
        : undefined,
  });
  await runtime.ensureMigrated();
  const db = runtime.db;
  const headers = { "User-Agent": FEED_USER_AGENT };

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
      .from(streetSegments)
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
      db.insert(streetSegments)
        .values({ segment_id: s.id, ...row })
        .onConflictDoUpdate({ target: streetSegments.segment_id, set: row })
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
        .from(streetSegments)
        .get()!.n > 0
    );
  }

  /** Records one pass, or extends the pass it continues. Returns true when new. */
  function recordPass(segmentId: number, vehicleId: string, at: number) {
    const last = db
      .select({ at: streetPasses.plowed_at })
      .from(streetPasses)
      .where(
        and(
          eq(streetPasses.segment_id, segmentId),
          gte(streetPasses.plowed_at, at - REPASS_MS),
          lt(streetPasses.plowed_at, at + REPASS_MS),
        ),
      )
      .orderBy(desc(streetPasses.plowed_at))
      .limit(1)
      .get();
    if (last) {
      if (at > last.at)
        db.update(streetPasses)
          .set({ plowed_at: at, vehicle_id: vehicleId })
          .where(
            and(
              eq(streetPasses.segment_id, segmentId),
              eq(streetPasses.plowed_at, last.at),
            ),
          )
          .run();
      return false;
    }
    db.insert(streetPasses)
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
      .select({ id: snowRemovalNotices.notice_id })
      .from(snowRemovalNotices)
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
        .select({ id: snowRemovalNotices.notice_id })
        .from(snowRemovalNotices)
        .where(eq(snowRemovalNotices.notice_id, n.id))
        .get();
      if (known) continue;
      const listed = parseSnowRemovalStreets(
        await (await get(snowRemovalStreetsUrl(n.id))).json(),
      );
      // Streets first: a notice row without them would never be fetched again.
      listed.forEach((s, seq) =>
        db
          .insert(snowRemovalStreets)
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
      db.insert(snowRemovalNotices)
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
        .from(streetPasses)
        .where(lt(streetPasses.plowed_at, cutoff))
        .get()?.n ?? 0;
    if (n > 0)
      db.delete(streetPasses).where(lt(streetPasses.plowed_at, cutoff)).run();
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
        id: streetPasses.segment_id,
        last: max(streetPasses.plowed_at),
      })
      .from(streetPasses)
      .where(gte(streetPasses.plowed_at, since))
      .groupBy(streetPasses.segment_id)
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
      .select({ at: streetPasses.plowed_at })
      .from(streetPasses)
      .where(
        and(
          eq(streetPasses.segment_id, segmentId),
          gte(streetPasses.plowed_at, clock() - PASSES_WINDOW_MS),
        ),
      )
      .orderBy(desc(streetPasses.plowed_at))
      .all()
      .map((r) => r.at);
  }

  /** Notices still in effect or coming up. */
  function snowRemoval(): SnowRemovalSnapshot {
    const notices = db
      .select()
      .from(snowRemovalNotices)
      .where(gte(snowRemovalNotices.ends_at, clock()))
      .orderBy(snowRemovalNotices.starts_at)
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
            .from(snowRemovalStreets)
            .where(eq(snowRemovalStreets.notice_id, n.notice_id))
            .orderBy(snowRemovalStreets.seq)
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

export type StreetsStore = Awaited<ReturnType<typeof createStreetsStore>>;
