import { FEED_USER_AGENT, type FeedFetch } from "../../feeds/fetch.ts";
import { and, asc, desc, eq, gte, inArray, isNull, or, sql } from "drizzle-orm";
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
import {
  affectedAreasUrl,
  areasUrl,
  outagesUrl,
  parseAreas,
  parseObjectIds,
  parseOutages,
  POWER_CREDIT,
  type OutageKind,
} from "../../feeds/power.ts";
import {
  powerAreaOutages,
  powerAreas,
  powerOutages,
  powerPolls,
  powerSchema,
} from "../power-schema.gen.ts";

/** Area shapes rarely change; re-read them daily, or sooner when an unknown area goes out. */
const AREAS_SYNC_MS = 24 * 60 * 60_000;
/** Restored areas stay on the map, faded, for this long. */
const RECENT_MS = 24 * 60 * 60_000;
const HISTORY_MAX_DAYS = 90;
/** Area history shown when tapping an area. */
const AREA_HISTORY_MS = 365 * 24 * 60 * 60_000;
/** DO SQLite allows 100 bound parameters a statement. */
const SQL_BATCH = 90;
/** Newfoundland Power's island has ~700 areas; fewer means a bad read. */
const MIN_AREAS = 100;

export interface PowerStoreOptions {
  readonly fetchFn: FeedFetch;
  readonly now?: () => number;
  readonly operatorDid?: string | null;
}

type OutageRow = typeof powerOutages.$inferSelect;

interface PowerOutageView {
  id: number;
  kind: string;
  started_at: number;
  customers: number;
  peak_customers: number;
  cause: string | null;
  areas: string | null;
  region: string | null;
  lng: number;
  lat: number;
  restore_at: number | null;
  crew: string | null;
  remarks: string | null;
  ended_at: number | null;
}

export interface PowerSnapshot {
  readonly credit: string;
  /** Last successful poll, or null before the first. */
  readonly checked_at: number | null;
  readonly customers_out: number;
  readonly outages: PowerOutageView[];
  /** Areas out now, and those restored in the past day. */
  readonly areas: {
    type: "FeatureCollection";
    features: {
      type: "Feature";
      geometry: unknown;
      properties: {
        key: string;
        out: boolean;
        started_at: number;
        ended_at: number | null;
      };
    }[];
  };
}

export interface PowerHistory {
  readonly credit: string;
  readonly since: number;
  /** `[polled_at, customers_out, outage_count]`, one per poll. */
  readonly polls: number[][];
  /** Outages that started in the window, newest first. */
  readonly outages: PowerOutageView[];
}

const view = (o: OutageRow): PowerOutageView => ({
  id: o.outage_id,
  kind: o.outage_kind,
  started_at: o.started_at,
  customers: o.customers,
  peak_customers: o.peak_customers,
  cause: o.cause,
  areas: o.area_names,
  region: o.region,
  lng: o.lng,
  lat: o.lat,
  restore_at: o.restore_at,
  crew: o.crew_status,
  remarks: o.remarks,
  ended_at: o.ended_at,
});

export async function createPowerStore(
  storage: OrbStorageInput,
  options: PowerStoreOptions,
) {
  const clock = options.now ?? Date.now;
  const powerOrb = defineOrb({
    id: "harrhy.power",
    schema: powerSchema,
    views: {},
    queries: {
      snapshot: orbQuery(
        z.object({}),
        () => snapshot(),
        {
          description:
            "Read current Newfoundland Power outages and recently affected areas",
        },
      ),
      history: orbQuery(
        z.object({
          days: z
            .number()
            .int()
            .min(1)
            .max(HISTORY_MAX_DAYS)
            .optional()
            .describe("Lookback days (1-90, default 7)"),
        }),
        (_ctx, input) => history(input.days ?? 7),
        {
          description:
            "Read outage poll series and outages over lookback window",
        },
      ),
      areaHistory: orbQuery(
        z.object({
          key: z.string().trim().min(1).describe("Power outage area key"),
        }),
        (_ctx, input) => areaHistory(input.key),
        {
          description:
            "List outage intervals for a specific area over the past year",
        },
      ),
    },
    methods: {
      poll: orbMethod(
        z.object({}),
        () => poll(),
        {
          description:
            "Poll Newfoundland Power unplanned/planned outages and affected areas",
        },
      ),
      syncAreas: orbMethod(
        z.object({}),
        () => syncAreas(),
        { description: "Sync Newfoundland Power outage area polygons" },
      ),
    },
  });
  const runtime = new OrbRuntime(storage, powerOrb, {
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

  async function getJson(url: string): Promise<unknown> {
    const res = await options.fetchFn(url, {
      headers,
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok)
      throw new Error(`${new URL(url).host} responded ${res.status}`);
    const body = (await res.json()) as { error?: { message?: string } };
    // ArcGIS reports errors with a 200.
    if (body && typeof body === "object" && "error" in body)
      throw new Error(`ArcGIS error: ${body.error?.message ?? "unknown"}`);
    return body;
  }

  let areasSyncedAt = 0;

  /** Copies every area shape; old shapes stay, so past outages keep their outline. */
  async function syncAreas(): Promise<{ areas: number }> {
    const areas = parseAreas(await getJson(areasUrl()));
    if (areas.length < MIN_AREAS)
      throw new Error(`Outage map returned only ${areas.length} areas`);
    const now = clock();
    db.update(powerAreas).set({ object_id: null }).run();
    for (const a of areas) {
      const row = {
        object_id: a.objectId,
        geometry: JSON.stringify(a.geometry),
        synced_at: now,
      };
      db.insert(powerAreas)
        .values({ area_key: a.key, ...row })
        .onConflictDoUpdate({ target: powerAreas.area_key, set: row })
        .run();
    }
    areasSyncedAt = now;
    return { areas: areas.length };
  }

  function keysFor(objectIds: number[]): { keys: string[]; unknown: number } {
    const keys: string[] = [];
    for (let i = 0; i < objectIds.length; i += SQL_BATCH)
      for (const r of db
        .select({ key: powerAreas.area_key })
        .from(powerAreas)
        .where(inArray(powerAreas.object_id, objectIds.slice(i, i + SQL_BATCH)))
        .all())
        keys.push(r.key);
    return { keys, unknown: objectIds.length - keys.length };
  }

  function recordOutages(
    kind: OutageKind,
    now: number,
    seen: ReturnType<typeof parseOutages>,
  ) {
    for (const o of seen) {
      const latest = {
        customers: o.customers,
        cause: o.cause,
        area_names: o.areas,
        region: o.region,
        lng: o.lng,
        lat: o.lat,
        restore_at: o.restoreAt,
        crew_status: o.crew,
        remarks: o.remarks,
        last_seen_at: now,
        ended_at: null,
      };
      db.insert(powerOutages)
        .values({
          outage_id: o.id,
          outage_kind: kind,
          started_at: o.startedAt,
          peak_customers: o.customers,
          first_seen_at: now,
          ...latest,
        })
        .onConflictDoUpdate({
          target: powerOutages.outage_id,
          set: {
            ...latest,
            peak_customers: sql`max(${powerOutages.peak_customers}, ${o.customers})`,
          },
        })
        .run();
    }
    // Whatever this kind's list no longer has is over.
    const ids = new Set(seen.map((o) => o.id));
    for (const open of db
      .select({ id: powerOutages.outage_id })
      .from(powerOutages)
      .where(
        and(eq(powerOutages.outage_kind, kind), isNull(powerOutages.ended_at)),
      )
      .all())
      if (!ids.has(open.id))
        db.update(powerOutages)
          .set({ ended_at: now })
          .where(eq(powerOutages.outage_id, open.id))
          .run();
  }

  function recordAreas(now: number, keys: string[]) {
    const out = new Set(keys);
    const open = db
      .select()
      .from(powerAreaOutages)
      .where(isNull(powerAreaOutages.ended_at))
      .all();
    const stillOpen = new Set<string>();
    for (const row of open) {
      const where = and(
        eq(powerAreaOutages.area_key, row.area_key),
        eq(powerAreaOutages.started_at, row.started_at),
      );
      if (out.has(row.area_key)) {
        stillOpen.add(row.area_key);
        db.update(powerAreaOutages)
          .set({ last_seen_at: now })
          .where(where)
          .run();
      } else {
        db.update(powerAreaOutages).set({ ended_at: now }).where(where).run();
      }
    }
    for (const key of out)
      if (!stillOpen.has(key))
        db.insert(powerAreaOutages)
          .values({
            area_key: key,
            started_at: now,
            last_seen_at: now,
            ended_at: null,
          })
          .onConflictDoNothing()
          .run();
  }

  /**
   * One look at the outage map. Each list is fetched before anything is written,
   * so a failed request never marks outages as restored.
   */
  async function poll(): Promise<{
    outages: number;
    customers: number;
    areas: number;
    syncedAreas: number | null;
  }> {
    const now = clock();
    let syncedAreas: number | null = null;
    if (now - areasSyncedAt >= AREAS_SYNC_MS)
      syncedAreas = (await syncAreas()).areas;
    const [unplanned, planned, affected] = await Promise.all([
      getJson(outagesUrl("unplanned")).then((d) =>
        parseOutages(d, "unplanned"),
      ),
      getJson(outagesUrl("planned")).then((d) => parseOutages(d, "planned")),
      getJson(affectedAreasUrl()).then(parseObjectIds),
    ]);
    let { keys, unknown } = keysFor(affected);
    if (unknown > 0 && syncedAreas === null) {
      syncedAreas = (await syncAreas()).areas;
      ({ keys } = keysFor(affected));
    }
    recordOutages("unplanned", now, unplanned);
    recordOutages("planned", now, planned);
    recordAreas(now, keys);
    const current = [...unplanned, ...planned].filter(
      (o) => o.startedAt <= now,
    );
    const customers = current.reduce((sum, o) => sum + o.customers, 0);
    db.insert(powerPolls)
      .values({
        polled_at: now,
        outage_count: current.length,
        customers_out: customers,
        areas_out: keys.length,
      })
      .onConflictDoNothing()
      .run();
    return {
      outages: current.length,
      customers,
      areas: keys.length,
      syncedAreas,
    };
  }

  function lastPoll() {
    return db
      .select()
      .from(powerPolls)
      .orderBy(desc(powerPolls.polled_at))
      .limit(1)
      .get();
  }

  function snapshot(): PowerSnapshot {
    const now = clock();
    const outages = db
      .select()
      .from(powerOutages)
      .where(isNull(powerOutages.ended_at))
      .orderBy(desc(powerOutages.customers))
      .all();
    const areaRows = db
      .select({
        key: powerAreaOutages.area_key,
        started_at: powerAreaOutages.started_at,
        ended_at: powerAreaOutages.ended_at,
        geometry: powerAreas.geometry,
      })
      .from(powerAreaOutages)
      .innerJoin(powerAreas, eq(powerAreas.area_key, powerAreaOutages.area_key))
      .where(
        or(
          isNull(powerAreaOutages.ended_at),
          gte(powerAreaOutages.ended_at, now - RECENT_MS),
        ),
      )
      .orderBy(asc(powerAreaOutages.started_at))
      .all();
    // One feature per area: an open outage wins over a restored one.
    const byKey = new Map<string, (typeof areaRows)[number]>();
    for (const r of areaRows) {
      const had = byKey.get(r.key);
      if (!had || had.ended_at !== null) byKey.set(r.key, r);
    }
    return {
      credit: POWER_CREDIT,
      checked_at: lastPoll()?.polled_at ?? null,
      customers_out: outages
        .filter((o) => o.started_at <= now)
        .reduce((sum, o) => sum + o.customers, 0),
      outages: outages.map(view),
      areas: {
        type: "FeatureCollection",
        features: [...byKey.values()].map((r) => ({
          type: "Feature",
          geometry: JSON.parse(r.geometry) as unknown,
          properties: {
            key: r.key,
            out: r.ended_at === null,
            started_at: r.started_at,
            ended_at: r.ended_at,
          },
        })),
      },
    };
  }

  function history(days: number): PowerHistory {
    const since =
      clock() - Math.min(Math.max(days, 1), HISTORY_MAX_DAYS) * 86_400_000;
    return {
      credit: POWER_CREDIT,
      since,
      polls: db
        .select()
        .from(powerPolls)
        .where(gte(powerPolls.polled_at, since))
        .orderBy(asc(powerPolls.polled_at))
        .all()
        .map((p) => [p.polled_at, p.customers_out, p.outage_count]),
      outages: db
        .select()
        .from(powerOutages)
        .where(gte(powerOutages.started_at, since))
        .orderBy(desc(powerOutages.started_at))
        .all()
        .map(view),
    };
  }

  /** Every time one area was out over the past year, newest first. */
  function areaHistory(
    key: string,
  ): { started_at: number; ended_at: number | null }[] {
    return db
      .select({
        started_at: powerAreaOutages.started_at,
        ended_at: powerAreaOutages.ended_at,
      })
      .from(powerAreaOutages)
      .where(
        and(
          eq(powerAreaOutages.area_key, key),
          gte(powerAreaOutages.started_at, clock() - AREA_HISTORY_MS),
        ),
      )
      .orderBy(desc(powerAreaOutages.started_at))
      .all();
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
    syncAreas,
    snapshot,
    history,
    areaHistory,
  };
}

export type PowerStore = Awaited<ReturnType<typeof createPowerStore>>;
