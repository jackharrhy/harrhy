import type { BucketLike } from "@harrhy/orbit/buckets";
import { createSingleBucketInternalScope } from "../../storage/contract.ts";
import { type ArchiveBucket, type FeedFetch } from "../../shared/feed-fetch.ts";
import { and, asc, eq, gte, inArray, lt, lte } from "drizzle-orm";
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
  archiveKey,
  buildTrails,
  daysInRange,
  gunzipNdjson,
  gzipNdjson,
  inBbox,
  utcDay,
  utcDayBounds,
  type PlowBbox,
  type PlowPositionPoint,
  type PlowTrail,
  type PlowVehicleMeta,
} from "../../plow/coverage.ts";
import {
  depotAt,
  fetchPlowReadings,
  type PlowReading,
  type PlowSourceConfig,
} from "../../plow/sources.ts";
import {
  PLOWSOURCEHEALTH_INITIAL_STATE,
  transitionPlowSourceHealth,
  type PlowSourceHealthEvent,
  type PlowSourceHealthState,
} from "../plow-source-health.machine.gen.ts";
import {
  plowArchives,
  plowPositions,
  plowSourceSchema,
  plowSourceState,
  plowVehicles,
} from "../plow-source-schema.gen.ts";

/** Consecutive failures before a degraded source is declared down. */
export const PLOW_GIVE_UP_AFTER = 5;
/** A down source is re-probed at this slower cadence. */
export const PLOW_DOWN_RETRY_MS = 5 * 60_000;
/** Readings older than this never reach the live board. */
const PLOW_LIVE_MAX_AGE_MS = 60 * 60_000;
/** Full UTC days older than this move from SQLite to R2. */
export const PLOW_HOT_DAYS = 14;
const MAX_COVERAGE_RANGE_MS = 7 * 86_400_000;
const MAX_COVERAGE_EPOCH_MS = 8_600_000_000_000_000;
/** Durable Object SQLite allows at most 100 bound parameters per statement. */
const SQL_PARAM_BATCH = 90;

export type PlowSourceStateRow = typeof plowSourceState.$inferSelect;
export type PlowArchiveRow = typeof plowArchives.$inferSelect;

/** Minimal R2 surface (also satisfied by in-memory test doubles). */
export interface PlowPollResult {
  readonly ok: boolean;
  readonly state: PlowSourceHealthState;
  readonly vehicles: number;
  readonly inserted: number;
  readonly live: number;
  readonly error?: string;
}

export interface PlowSourceStoreOptions {
  readonly source: PlowSourceConfig;
  readonly fetchFn: FeedFetch;
  readonly now?: () => number;
  readonly bucket?: ArchiveBucket;
  readonly operatorDid?: string | null;
  readonly pushLive?: (
    sourceId: string,
    readings: PlowReading[],
  ) => Promise<void>;
}

function transition(
  state: PlowSourceHealthState,
  event: PlowSourceHealthEvent,
) {
  const next = transitionPlowSourceHealth(state, event);
  if (!next) {
    throw new Error(
      `Invalid PlowSourceHealth transition: ${state} --(${event})-->`,
    );
  }
  return next;
}

export async function createPlowSourceStore(
  storage: OrbStorageInput,
  options: PlowSourceStoreOptions,
) {
  const { source } = options;
  const clock = options.now ?? Date.now;
  const plowSourceOrb = defineOrb({
    id: "harrhy.plow.source",
    schema: plowSourceSchema,
    views: {
      state: (db): PlowSourceStateRow[] =>
        db.select().from(plowSourceState).all(),
    },
    queries: {
      stats: orbQuery(z.object({}), () => stats(), {
        description: "Read source poller health state and archived R2 days",
      }),
      state: orbQuery(z.object({}), () => readState(), {
        description: "Read current poller health state for this AVL source",
      }),
      coverage: orbQuery(
        z.object({
          since: z
            .number()
            .int()
            .min(0)
            .max(MAX_COVERAGE_EPOCH_MS)
            .describe("Start epoch ms"),
          until: z
            .number()
            .int()
            .min(0)
            .max(MAX_COVERAGE_EPOCH_MS)
            .optional()
            .describe("End epoch ms (defaults to now)"),
          bbox: z
            .object({
              west: z.number(),
              south: z.number(),
              east: z.number(),
              north: z.number(),
            })
            .optional()
            .describe("Optional bounding box filter"),
        }),
        (_ctx, input) =>
          coverage({
            since: input.since,
            until: input.until ?? clock(),
            bbox: input.bbox,
          }),
        { description: "Read plow coverage trails over a time window" },
      ),
    },
    methods: {
      poll: orbMethod(z.object({}), () => poll(), {
        description: "Poll upstream AVL feed once and push live vehicles",
      }),
      archiveExpiredDays: orbMethod(z.object({}), () => archiveExpiredDays(), {
        description: "Archive hot positions older than retention window to R2",
      }),
    },
  });
  const runtime = new OrbRuntime(storage, plowSourceOrb, {
    pollIntervalMs: 0,
    authorize:
      options.operatorDid !== undefined
        ? createOperatorAuthorize(options.operatorDid)
        : undefined,
  });
  await runtime.ensureMigrated();
  const db = runtime.db;
  /** Last stored coordinate per vehicle, so parked trucks don't add a row every poll. */
  const lastPositions = new Map<
    string,
    { lng: number; lat: number; observedAt: number }
  >();

  function readState(): PlowSourceStateRow {
    const row = db
      .select()
      .from(plowSourceState)
      .where(eq(plowSourceState.source_id, source.id))
      .get();
    if (row) return row;
    const fresh = {
      source_id: source.id,
      health_state: PLOWSOURCEHEALTH_INITIAL_STATE,
      consecutive_failures: 0,
      last_polled_at: null,
      last_success_at: null,
      last_vehicle_count: 0,
      last_error: null,
    } satisfies PlowSourceStateRow;
    db.insert(plowSourceState).values(fresh).run();
    return fresh;
  }

  function storeReadings(
    readings: readonly PlowReading[],
    now: number,
  ): number {
    let inserted = 0;
    for (const r of readings) {
      db.insert(plowVehicles)
        .values({
          vehicle_id: r.vehicleId,
          description: r.description,
          vehicle_type: r.vehicleType,
          first_seen_at: now,
          last_seen_at: now,
        })
        .onConflictDoUpdate({
          target: plowVehicles.vehicle_id,
          set: {
            description: r.description,
            vehicle_type: r.vehicleType,
            last_seen_at: now,
          },
        })
        .run();
      const last = lastPositions.get(r.vehicleId);
      if (
        last &&
        (r.observedAt <= last.observedAt ||
          (last.lng === r.lng && last.lat === r.lat))
      ) {
        continue;
      }
      db.insert(plowPositions)
        .values({
          vehicle_id: r.vehicleId,
          observed_at: r.observedAt,
          lng: r.lng,
          lat: r.lat,
          bearing: r.bearing !== null ? Math.trunc(r.bearing) : null,
          speed: r.speed,
        })
        .onConflictDoNothing()
        .run();
      inserted += 1;
      lastPositions.set(r.vehicleId, {
        lng: r.lng,
        lat: r.lat,
        observedAt: r.observedAt,
      });
    }
    return inserted;
  }

  async function poll(): Promise<PlowPollResult> {
    const now = clock();
    const before = readState();
    let readings: PlowReading[];
    try {
      readings = await fetchPlowReadings(source, options.fetchFn, now);
    } catch (err) {
      const failures = before.consecutive_failures + 1;
      let state = transition(before.health_state, "poll_failed");
      if (state === "degraded" && failures >= PLOW_GIVE_UP_AFTER) {
        state = transition(state, "give_up");
      }
      const message = err instanceof Error ? err.message : String(err);
      db.update(plowSourceState)
        .set({
          health_state: state,
          consecutive_failures: failures,
          last_polled_at: now,
          last_error: message.slice(0, 500),
        })
        .where(eq(plowSourceState.source_id, source.id))
        .run();
      runtime.invalidateViews("state");
      return {
        ok: false,
        state,
        vehicles: 0,
        inserted: 0,
        live: 0,
        error: message,
      };
    }

    const inserted = storeReadings(readings, now);
    const state = transition(before.health_state, "poll_ok");
    db.update(plowSourceState)
      .set({
        health_state: state,
        consecutive_failures: 0,
        last_polled_at: now,
        last_success_at: now,
        last_vehicle_count: readings.length,
        last_error: null,
      })
      .where(eq(plowSourceState.source_id, source.id))
      .run();
    runtime.invalidateViews("state");

    const live = readings.filter(
      (r) => now - r.observedAt <= PLOW_LIVE_MAX_AGE_MS,
    );
    if (inserted > 0 || live.length > 0) {
      lastMovementAt = now;
    }
    await options.pushLive?.(source.id, live);
    return {
      ok: true,
      state,
      vehicles: readings.length,
      inserted,
      live: live.length,
    };
  }

  /** Last time any vehicle moved/inserted; used to ease off polling during idle/summer periods. */
  let lastMovementAt = clock();

  function nextPollAt(): number {
    const state = readState();
    if (state.health_state === "down") {
      return clock() + PLOW_DOWN_RETRY_MS;
    }
    const idleForMs = clock() - lastMovementAt;
    const interval =
      idleForMs >= 30 * 60_000
        ? Math.max(source.pollIntervalMs, 120_000)
        : source.pollIntervalMs;
    return clock() + interval;
  }

  /** Moves every full UTC day older than the hot window from SQLite to R2. */
  async function archiveExpiredDays(): Promise<string[]> {
    const bucket = options.bucket;
    if (!bucket) return [];
    const cutoff = Date.parse(
      `${utcDay(clock() - PLOW_HOT_DAYS * 86_400_000)}T00:00:00Z`,
    );
    const oldest = db
      .select({ observed_at: plowPositions.observed_at })
      .from(plowPositions)
      .orderBy(asc(plowPositions.observed_at))
      .limit(1)
      .get();
    if (!oldest || oldest.observed_at >= cutoff) return [];

    const archived: string[] = [];
    for (const day of daysInRange(oldest.observed_at, cutoff)) {
      const { start, end } = utcDayBounds(day);
      const rows = db
        .select()
        .from(plowPositions)
        .where(
          and(
            gte(plowPositions.observed_at, start),
            lt(plowPositions.observed_at, end),
          ),
        )
        .orderBy(asc(plowPositions.observed_at))
        .all();
      if (rows.length === 0) continue;
      const key = archiveKey(source.id, day);
      const existing = await readArchive(day);
      const meta = new Map(
        db
          .select()
          .from(plowVehicles)
          .all()
          .map((v) => [v.vehicle_id, v]),
      );
      const merged = [
        ...existing,
        ...rows.map((r) => ({
          v: r.vehicle_id,
          t: r.observed_at,
          x: r.lng,
          y: r.lat,
          b: r.bearing,
          s: r.speed,
          d: meta.get(r.vehicle_id)?.description,
          k: meta.get(r.vehicle_id)?.vehicle_type,
        })),
      ];
      const receipt = await createSingleBucketInternalScope(
        "plow-positions",
        bucket as unknown as BucketLike,
      ).putExistingKey(key, await gzipNdjson(merged), {
        httpMetadata: { contentType: "application/x-ndjson" },
      });
      db.insert(plowArchives)
        .values({
          archive_day: day,
          r2_key: receipt.dbValue,
          position_count: merged.length,
          archived_at: clock(),
        })
        .onConflictDoUpdate({
          target: plowArchives.archive_day,
          set: { position_count: merged.length, archived_at: clock() },
        })
        .run();
      db.delete(plowPositions)
        .where(
          and(
            gte(plowPositions.observed_at, start),
            lt(plowPositions.observed_at, end),
          ),
        )
        .run();
      archived.push(day);
    }
    return archived;
  }

  async function readArchive(day: string) {
    const obj = await options.bucket?.get(archiveKey(source.id, day));
    return obj ? gunzipNdjson(obj.body) : [];
  }

  async function coverage(params: {
    since: number;
    until: number;
    bbox?: PlowBbox;
  }): Promise<PlowTrail[]> {
    const until = Math.min(params.until, params.since + MAX_COVERAGE_RANGE_MS);
    const points: PlowPositionPoint[] = db
      .select({
        vehicleId: plowPositions.vehicle_id,
        observedAt: plowPositions.observed_at,
        lng: plowPositions.lng,
        lat: plowPositions.lat,
      })
      .from(plowPositions)
      .where(
        and(
          gte(plowPositions.observed_at, params.since),
          lte(plowPositions.observed_at, until),
        ),
      )
      .all()
      .filter((p) => inBbox(p, params.bbox));

    // Every day in range is checked in R2: archived days were removed from SQLite, and
    // history imported from the legacy DuckDB lands in R2 without index rows.
    const archiveMeta = new Map<string, PlowVehicleMeta>();
    for (const day of daysInRange(params.since, until)) {
      for (const line of await readArchive(day)) {
        if (typeof line.d === "string" && !archiveMeta.has(line.v)) {
          archiveMeta.set(line.v, {
            description: line.d,
            vehicleType: typeof line.k === "string" ? line.k : "Unknown",
          });
        }
        const p = {
          vehicleId: line.v,
          observedAt: line.t,
          lng: line.x,
          lat: line.y,
        };
        if (
          p.observedAt >= params.since &&
          p.observedAt <= until &&
          inBbox(p, params.bbox)
        ) {
          points.push(p);
        }
      }
    }

    // Parked trucks jitter around their yard; that isn't plowing, so it never counts as coverage.
    const onRoad = points.filter((p) => !depotAt(source, p.lng, p.lat));
    const ids = [...new Set(onRoad.map((p) => p.vehicleId))];
    const vehicles = new Map<string, PlowVehicleMeta>(archiveMeta);
    for (let i = 0; i < ids.length; i += SQL_PARAM_BATCH) {
      for (const v of db
        .select()
        .from(plowVehicles)
        .where(
          inArray(plowVehicles.vehicle_id, ids.slice(i, i + SQL_PARAM_BATCH)),
        )
        .all()) {
        vehicles.set(v.vehicle_id, {
          description: v.description,
          vehicleType: v.vehicle_type,
        });
      }
    }
    return buildTrails(source.id, onRoad, vehicles);
  }

  function stats(): {
    sourceId: string;
    state: PlowSourceStateRow;
    archives: PlowArchiveRow[];
  } {
    const state = readState();
    const archives = db
      .select()
      .from(plowArchives)
      .orderBy(asc(plowArchives.archive_day))
      .all();
    return { sourceId: source.id, state, archives };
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
    nextPollAt,
    archiveExpiredDays,
    coverage,
    readState,
    stats,
  };
}

export type PlowSourceStore = Awaited<ReturnType<typeof createPlowSourceStore>>;
