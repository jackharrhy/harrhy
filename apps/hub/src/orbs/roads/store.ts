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
import { and, desc, eq, gte, isNull, lte } from "drizzle-orm";
import { fnv1aHex, type FeedFetch } from "../../shared/feed-fetch.ts";
import type { RoadEventKind, RoadLevel } from "../../shared/map-legends.ts";
import {
  roadConditions,
  roadEvents,
  roadsSchema,
} from "../roads-schema.gen.ts";
import {
  fetch511RoadEvents,
  fetch511WinterRoads,
  ROADS_CREDIT,
  type RoadEventFeature,
  type RoadFeature,
  type RoadReport,
} from "./client.ts";

export interface RoadsStoreOptions {
  readonly fetchFn: FeedFetch;
  readonly apiKey?: string | null;
  readonly now?: () => number;
  readonly operatorDid?: string | null;
}

function conditionHash(f: RoadFeature): string {
  const p = f.properties;
  return fnv1aHex(
    `${p.condition}\0${p.level}\0${p.visibility ?? ""}\0${p.secondary.join(",")}`,
  );
}

function eventHash(f: RoadEventFeature): string {
  const p = f.properties;
  return fnv1aHex(
    `${p.kind}\0${p.subtype ?? ""}\0${p.description}\0${p.comment ?? ""}\0${p.severity ?? ""}\0${p.closure ? 1 : 0}`,
  );
}

export async function createRoadsStore(
  storage: OrbStorageInput,
  options: RoadsStoreOptions,
) {
  const clock = options.now ?? Date.now;
  const apiKey = options.apiKey?.trim() || null;

  const roadsOrb = defineOrb({
    id: "harrhy.roads",
    schema: roadsSchema,
    views: {},
    queries: {
      stats: orbQuery(z.object({}), () => stats(), {
        description: "Read 511 NL road condition and event span counts",
      }),
    },
    methods: {},
  });

  const runtime = new OrbRuntime(storage, roadsOrb, {
    pollIntervalMs: 0,
    authorize:
      options.operatorDid !== undefined
        ? createOperatorAuthorize(options.operatorDid)
        : undefined,
  });
  await runtime.ensureMigrated();
  const db = runtime.db;

  async function pollConditions(): Promise<{
    active: number;
    changed: number;
  }> {
    if (!apiKey) return { active: 0, changed: 0 };
    const fresh = await fetch511WinterRoads(apiKey, options.fetchFn);
    const now = clock();
    const openRows = db
      .select()
      .from(roadConditions)
      .where(isNull(roadConditions.gone_at))
      .all();
    const openById = new Map(openRows.map((r) => [r.segment_id, r]));
    const seenNow = new Set<number>();
    let changed = 0;

    for (const f of fresh) {
      const p = f.properties;
      seenNow.add(p.id);
      const hash = conditionHash(f);
      const existing = openById.get(p.id);
      if (existing && existing.content_hash === hash) {
        db.update(roadConditions)
          .set({ last_seen_at: now, updated_at: p.updated_at })
          .where(
            and(
              eq(roadConditions.segment_id, existing.segment_id),
              eq(roadConditions.first_seen_at, existing.first_seen_at),
            ),
          )
          .run();
      } else {
        if (existing) {
          db.update(roadConditions)
            .set({ gone_at: now })
            .where(
              and(
                eq(roadConditions.segment_id, existing.segment_id),
                eq(roadConditions.first_seen_at, existing.first_seen_at),
              ),
            )
            .run();
        }
        db.insert(roadConditions)
          .values({
            segment_id: p.id,
            first_seen_at: now,
            last_seen_at: now,
            gone_at: null,
            content_hash: hash,
            roadway: p.roadway,
            location: p.location,
            area: p.area,
            condition: p.condition,
            level: p.level,
            secondary_json: JSON.stringify(p.secondary),
            visibility: p.visibility,
            updated_at: p.updated_at,
            coordinates_json: JSON.stringify(f.geometry.coordinates),
          })
          .onConflictDoNothing()
          .run();
        changed++;
      }
    }

    for (const row of openRows) {
      if (!seenNow.has(row.segment_id)) {
        db.update(roadConditions)
          .set({ gone_at: now })
          .where(
            and(
              eq(roadConditions.segment_id, row.segment_id),
              eq(roadConditions.first_seen_at, row.first_seen_at),
            ),
          )
          .run();
      }
    }

    return { active: fresh.length, changed };
  }

  async function pollEvents(): Promise<{ active: number; changed: number }> {
    if (!apiKey) return { active: 0, changed: 0 };
    const fresh = await fetch511RoadEvents(apiKey, options.fetchFn);
    const now = clock();
    const openRows = db
      .select()
      .from(roadEvents)
      .where(isNull(roadEvents.gone_at))
      .all();
    const openById = new Map(openRows.map((r) => [r.event_id, r]));
    const seenNow = new Set<number>();
    let changed = 0;

    for (const f of fresh) {
      const p = f.properties;
      seenNow.add(p.id);
      const hash = eventHash(f);
      const existing = openById.get(p.id);
      if (existing && existing.content_hash === hash) {
        db.update(roadEvents)
          .set({ last_seen_at: now, updated_at: p.updated_at })
          .where(
            and(
              eq(roadEvents.event_id, existing.event_id),
              eq(roadEvents.first_seen_at, existing.first_seen_at),
            ),
          )
          .run();
      } else {
        if (existing) {
          db.update(roadEvents)
            .set({ gone_at: now })
            .where(
              and(
                eq(roadEvents.event_id, existing.event_id),
                eq(roadEvents.first_seen_at, existing.first_seen_at),
              ),
            )
            .run();
        }
        db.insert(roadEvents)
          .values({
            event_id: p.id,
            first_seen_at: now,
            last_seen_at: now,
            gone_at: null,
            content_hash: hash,
            kind: p.kind,
            subtype: p.subtype,
            roadway: p.roadway,
            description: p.description,
            comment: p.comment,
            severity: p.severity,
            closure: p.closure ? 1 : 0,
            starts_at: p.starts_at,
            ends_at: p.ends_at,
            updated_at: p.updated_at,
            lng: f.geometry.coordinates[0],
            lat: f.geometry.coordinates[1],
          })
          .onConflictDoNothing()
          .run();
        changed++;
      }
    }

    for (const row of openRows) {
      if (!seenNow.has(row.event_id)) {
        db.update(roadEvents)
          .set({ gone_at: now })
          .where(
            and(
              eq(roadEvents.event_id, row.event_id),
              eq(roadEvents.first_seen_at, row.first_seen_at),
            ),
          )
          .run();
      }
    }

    return { active: fresh.length, changed };
  }

  let conditionsBootstrapAt = 0;
  let eventsBootstrapAt = 0;

  async function conditions(opts?: {
    includeHistory?: boolean;
    sinceMs?: number;
    untilMs?: number;
  }): Promise<RoadReport<RoadFeature> | null> {
    if (!apiKey && !hasConditions()) return null;
    const includeHistory = Boolean(opts?.includeHistory);
    const now = clock();
    if (!hasConditions() && apiKey && now - conditionsBootstrapAt > 60_000) {
      conditionsBootstrapAt = now;
      await pollConditions().catch(() => {});
    }
    const conds = [];
    if (!includeHistory) conds.push(isNull(roadConditions.gone_at));
    if (opts?.sinceMs !== undefined)
      conds.push(gte(roadConditions.last_seen_at, opts.sinceMs));
    if (opts?.untilMs !== undefined)
      conds.push(lte(roadConditions.first_seen_at, opts.untilMs));
    const rows = db
      .select()
      .from(roadConditions)
      .where(conds.length > 0 ? and(...conds) : undefined)
      .orderBy(desc(roadConditions.last_seen_at))
      .limit(2000)
      .all();
    return {
      credit: ROADS_CREDIT,
      fetched_at: rows[0]?.last_seen_at ?? clock(),
      type: "FeatureCollection",
      features: rows.map((r) => ({
        type: "Feature",
        geometry: {
          type: "LineString",
          coordinates: JSON.parse(r.coordinates_json) as [number, number][],
        },
        properties: {
          id: r.segment_id,
          roadway: r.roadway,
          location: r.location,
          area: r.area,
          condition: r.condition,
          level: r.level as RoadLevel,
          secondary: JSON.parse(r.secondary_json) as string[],
          visibility: r.visibility,
          updated_at: r.updated_at,
          active: r.gone_at === null,
          first_seen_at: r.first_seen_at,
          last_seen_at: r.last_seen_at,
          gone_at: r.gone_at,
        },
      })),
    };
  }

  async function events(opts?: {
    includeHistory?: boolean;
    sinceMs?: number;
    untilMs?: number;
  }): Promise<RoadReport<RoadEventFeature> | null> {
    if (!apiKey && !hasEvents()) return null;
    const includeHistory = Boolean(opts?.includeHistory);
    const now = clock();
    if (!hasEvents() && apiKey && now - eventsBootstrapAt > 60_000) {
      eventsBootstrapAt = now;
      await pollEvents().catch(() => {});
    }
    const conds = [];
    if (!includeHistory) conds.push(isNull(roadEvents.gone_at));
    if (opts?.sinceMs !== undefined)
      conds.push(gte(roadEvents.last_seen_at, opts.sinceMs));
    if (opts?.untilMs !== undefined)
      conds.push(lte(roadEvents.first_seen_at, opts.untilMs));
    const rows = db
      .select()
      .from(roadEvents)
      .where(conds.length > 0 ? and(...conds) : undefined)
      .orderBy(desc(roadEvents.last_seen_at))
      .limit(2000)
      .all();
    return {
      credit: ROADS_CREDIT,
      fetched_at: rows[0]?.last_seen_at ?? clock(),
      type: "FeatureCollection",
      features: rows.map((r) => ({
        type: "Feature",
        geometry: { type: "Point", coordinates: [r.lng, r.lat] },
        properties: {
          id: r.event_id,
          kind: r.kind as RoadEventKind,
          subtype: r.subtype,
          roadway: r.roadway,
          description: r.description,
          comment: r.comment,
          severity: r.severity,
          closure: r.closure === 1,
          starts_at: r.starts_at,
          ends_at: r.ends_at,
          updated_at: r.updated_at,
          active: r.gone_at === null,
          first_seen_at: r.first_seen_at,
          last_seen_at: r.last_seen_at,
          gone_at: r.gone_at,
        },
      })),
    };
  }

  function hasConditions(): boolean {
    return (
      db
        .select({ id: roadConditions.segment_id })
        .from(roadConditions)
        .limit(1)
        .get() !== undefined
    );
  }

  function hasEvents(): boolean {
    return (
      db.select({ id: roadEvents.event_id }).from(roadEvents).limit(1).get() !==
      undefined
    );
  }

  function stats(): {
    conditions_active: number;
    conditions_total: number;
    events_active: number;
    events_total: number;
  } {
    const condAll = db
      .select({ gone: roadConditions.gone_at })
      .from(roadConditions)
      .all();
    const evAll = db
      .select({ gone: roadEvents.gone_at })
      .from(roadEvents)
      .all();
    return {
      conditions_active: condAll.filter((r) => r.gone === null).length,
      conditions_total: condAll.length,
      events_active: evAll.filter((r) => r.gone === null).length,
      events_total: evAll.length,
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
    pollConditions,
    pollEvents,
    conditions,
    events,
    hasConditions,
    hasEvents,
  };
}

export type RoadsStore = Awaited<ReturnType<typeof createRoadsStore>>;
