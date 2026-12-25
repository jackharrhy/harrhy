import { FEED_USER_AGENT, type FeedFetch } from "../../feeds/fetch.ts";
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  lt,
  max,
  sql,
} from "drizzle-orm";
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
  ARCHIVE_INTERVAL_MS,
  ARCHIVE_THIN_AFTER_MS,
  frameKey,
  NL511_ORIGIN,
  nl511ApiUrl,
  NTV_FEED_URL,
  cityCameras,
  parse511ApiCameras,
  parse511Detail,
  parse511Icons,
  parseNtvFeed,
  plowsNearCamera,
  shouldArchiveFrame,
  type CameraRecord,
  type LiveVehicleLike,
} from "../../feeds/cameras.ts";
import {
  CAMERA_INITIAL_STATE,
  transitionCamera,
  type CameraEvent,
  type CameraState,
} from "../camera.machine.gen.ts";
import {
  cameraFrames,
  cameraSchema,
  cameras,
  cameraSightings,
} from "../camera-schema.gen.ts";

/** Consecutive failures before a stale camera is called offline. */
const CAMERA_GIVE_UP_AFTER = 6;
/** 511 site details fetched per registry sync (keeps each alarm well under subrequest limits). */
const DETAIL_BATCH = 15;
/** Cameras checked per poll; the oldest-checked go first. */
const POLL_BATCH = 25;
/** R2 `delete()` takes at most 1000 keys. */
const PRUNE_BATCH = 1000;

export type CameraRow = typeof cameras.$inferSelect;
export type CameraFrameRow = typeof cameraFrames.$inferSelect;
export type CameraSightingRow = typeof cameraSightings.$inferSelect;

export interface CameraBucket {
  put(
    key: string,
    body: Uint8Array,
    options?: { httpMetadata?: { contentType?: string } },
  ): Promise<unknown>;
  delete(keys: string | string[]): Promise<unknown>;
}

export interface CameraStoreOptions {
  readonly fetchFn: FeedFetch;
  readonly now?: () => number;
  readonly bucket?: CameraBucket;
  /** The live board (with depots resolved), for plow sightings. */
  readonly readLive?: () => Promise<LiveVehicleLike[]>;
  /** 511 NL developer API key; without it the registry scrapes the public map. */
  readonly nl511Key?: string;
  /** Cameras with fixed places; the City of St. John's unless a test says otherwise. */
  readonly cityCameras?: readonly CameraRecord[];
  readonly operatorDid?: string | null;
}

function step(state: CameraState, event: CameraEvent): CameraState {
  return transitionCamera(state, event) ?? state;
}

export async function createCameraStore(
  storage: OrbStorageInput,
  options: CameraStoreOptions,
) {
  const clock = options.now ?? Date.now;
  const cameraOrb = defineOrb({
    id: "harrhy.cameras",
    schema: cameraSchema,
    views: {
      cameras: (db): CameraRow[] => db.select().from(cameras).all(),
    },
    queries: {
      listCameras: orbQuery(
        z.object({}),
        () => listCameras(),
        {
          description:
            "List highway, city, and NTV cameras with recent plow sighting timestamps",
        },
      ),
      cameraDetail: orbQuery(
        z.object({
          cameraId: z
            .string()
            .trim()
            .min(1)
            .describe("Camera ID (e.g. nl511:123:0)"),
          since: z
            .number()
            .int()
            .min(0)
            .optional()
            .describe("Epoch ms floor for archived frames (defaults to 24h ago)"),
        }),
        (_ctx, input) =>
          cameraDetail(input.cameraId, input.since ?? clock() - 86_400_000),
        {
          description:
            "Read a camera with its archived frames and recent plow sightings",
        },
      ),
      recentSightings: orbQuery(
        z.object({
          limit: z
            .number()
            .int()
            .min(1)
            .max(100)
            .optional()
            .describe("Max sightings to return (1-100, default 30)"),
        }),
        (_ctx, input) => recentSightings(input.limit ?? 30),
        { description: "List recent plow sightings captured near cameras" },
      ),
      status: orbQuery(
        z.object({}),
        () => ({ cameraCount: cameraCount() }),
        { description: "Read camera registry count" },
      ),
    },
    methods: {
      syncRegistry: orbMethod(
        z.object({}),
        () => syncRegistry(),
        {
          description:
            "Sync camera registry from 511 NL, City of St. John's, and NTV",
        },
      ),
      pollFrames: orbMethod(
        z.object({}),
        () => pollFrames(),
        {
          description:
            "Poll due cameras for updated frames and plow sightings",
        },
      ),
      pruneFrames: orbMethod(
        z.object({
          from: z
            .number()
            .int()
            .min(0)
            .optional()
            .describe("Cursor epoch ms to prune forward from (default 0)"),
        }),
        (_ctx, input) => pruneFrames(input.from ?? 0),
        {
          description:
            "Thin quiet archived camera frames older than retention cutoff",
        },
      ),
    },
  });
  const runtime = new OrbRuntime(storage, cameraOrb, {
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
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok)
      throw new Error(`${new URL(url).host} responded ${res.status}`);
    return res.json();
  }

  function upsertCamera(c: CameraRecord) {
    db.insert(cameras)
      .values({
        camera_id: c.cameraId,
        provider: c.provider,
        camera_name: c.name,
        roadway: c.roadway,
        view_note: c.viewNote,
        lng: c.lng,
        lat: c.lat,
        image_url: c.imageUrl,
        feed_url: c.feedUrl,
        archive_enabled: c.archive ? 1 : 0,
        camera_state: c.provider === "ntv" ? "live" : CAMERA_INITIAL_STATE,
        consecutive_failures: 0,
        last_modified: null,
        last_frame_at: null,
        updated_at: 0,
      })
      .onConflictDoUpdate({
        target: cameras.camera_id,
        set: {
          camera_name: c.name,
          roadway: c.roadway,
          // 511's developer API has no per-view notes; keep any scraped earlier.
          ...(c.viewNote || c.provider === "ntv"
            ? { view_note: c.viewNote }
            : {}),
          lng: c.lng,
          lat: c.lat,
          image_url: c.imageUrl,
          feed_url: c.feedUrl,
          archive_enabled: c.archive ? 1 : 0,
        },
      })
      .run();
  }

  /** All 511 cameras in one call. Null without a key or when the API fails. */
  async function sync511Api(
    key: string,
    known: Set<string>,
    errors: string[],
  ): Promise<number | null> {
    try {
      const cams = parse511ApiCameras(
        await getJson(nl511ApiUrl("cameras", key)),
      );
      if (cams.length === 0) throw new Error("no cameras in response");
      for (const cam of cams) upsertCamera(cam);
      return cams.filter((c) => !known.has(c.cameraId)).length;
    } catch (err) {
      // getJson only names the host, but runtime errors could still quote the URL.
      errors.push(`511 API: ${(err as Error).message.replaceAll(key, "***")}`);
      return null;
    }
  }

  /** Keyless fallback: the public map's icon list, then details for a batch of unknown sites. */
  async function sync511Map(
    known: Set<string>,
    errors: string[],
  ): Promise<{ added: number; pending: number }> {
    let added = 0;
    try {
      const sites = parse511Icons(
        await getJson(`${NL511_ORIGIN}/map/mapIcons/Cameras`),
      );
      // Multi-view sites are stored as `nl511:{site}:{view}`.
      const knownSites = new Set([...known].map((id) => id.split(":")[1]));
      const missing = sites.filter((s) => !knownSites.has(s.siteId));
      for (const site of missing.slice(0, DETAIL_BATCH)) {
        try {
          for (const cam of parse511Detail(
            await getJson(`${NL511_ORIGIN}/map/data/Cameras/${site.siteId}`),
            site,
          )) {
            upsertCamera(cam);
            added += 1;
          }
        } catch (err) {
          errors.push(`511 site ${site.siteId}: ${(err as Error).message}`);
        }
      }
      return { added, pending: Math.max(0, missing.length - DETAIL_BATCH) };
    } catch (err) {
      errors.push(`511 registry: ${(err as Error).message}`);
      return { added, pending: 0 };
    }
  }

  /** Adds new cameras from 511, the city and NTV. Returns how many 511 sites still need details. */
  async function syncRegistry(): Promise<{
    added: number;
    pending: number;
    errors: string[];
  }> {
    const errors: string[] = [];
    const known = new Set(
      db
        .select({ id: cameras.camera_id })
        .from(cameras)
        .all()
        .map((r) => r.id),
    );
    const fromApi = options.nl511Key
      ? await sync511Api(options.nl511Key, known, errors)
      : null;
    const nl511 =
      fromApi === null
        ? await sync511Map(known, errors)
        : { added: fromApi, pending: 0 };
    let added = nl511.added;
    for (const cam of options.cityCameras ?? cityCameras()) {
      if (!known.has(cam.cameraId)) added += 1;
      upsertCamera(cam);
    }
    try {
      for (const cam of parseNtvFeed(await getJson(NTV_FEED_URL))) {
        if (!known.has(cam.cameraId)) added += 1;
        upsertCamera(cam);
      }
    } catch (err) {
      errors.push(`NTV registry: ${(err as Error).message}`);
    }
    // The API refreshes every camera's details, so its runs always invalidate.
    if (added || fromApi !== null) runtime.invalidateViews("cameras");
    return { added, pending: nl511.pending, errors };
  }

  /**
   * Checks the oldest-checked provincial and city cameras in parallel; archives new frames
   * and records plow sightings. A frame only counts as seen once it is archived,
   * so a failed download is retried on the next poll.
   */
  async function pollFrames(): Promise<{
    checked: number;
    stored: number;
    sightings: number;
  }> {
    const now = clock();
    const due = db
      .select()
      .from(cameras)
      .where(
        and(
          inArray(cameras.provider, ["gov_nl", "city"]),
          isNotNull(cameras.image_url),
        ),
      )
      .orderBy(asc(cameras.updated_at))
      .limit(POLL_BATCH)
      .all();
    const live = (await options.readLive?.().catch(() => [])) ?? [];
    let stored = 0;
    let sightings = 0;

    async function pollOne(cam: CameraRow) {
      let state = cam.camera_state;
      let failures = cam.consecutive_failures;
      const patch: Partial<CameraRow> = { updated_at: now };
      try {
        const head = await options.fetchFn(cam.image_url!, {
          method: "HEAD",
          headers,
          signal: AbortSignal.timeout(10_000),
        });
        if (!head.ok) throw new Error(`image responded ${head.status}`);
        const lastModified = head.headers.get("Last-Modified");
        failures = 0;
        if (lastModified && lastModified === cam.last_modified) {
          state = step(state, "unchanged");
        } else {
          const near = plowsNearCamera(cam, live, now);
          if (
            options.bucket &&
            cam.archive_enabled &&
            shouldArchiveFrame(cam.last_frame_at, now, near.length)
          ) {
            const img = await options.fetchFn(cam.image_url!, {
              headers,
              signal: AbortSignal.timeout(15_000),
            });
            if (!img.ok) throw new Error(`image responded ${img.status}`);
            const bytes = new Uint8Array(await img.arrayBuffer());
            if (bytes.byteLength > 0) {
              const key = frameKey(cam.camera_id, now);
              await options.bucket.put(key, bytes, {
                httpMetadata: { contentType: "image/jpeg" },
              });
              db.insert(cameraFrames)
                .values({
                  camera_id: cam.camera_id,
                  captured_at: now,
                  r2_key: key,
                  byte_size: bytes.byteLength,
                  plow_count: near.length,
                })
                .onConflictDoNothing()
                .run();
              patch.last_frame_at = now;
              stored += 1;
            }
          }
          for (const s of near) {
            db.insert(cameraSightings)
              .values({
                camera_id: cam.camera_id,
                captured_at: now,
                source_id: s.sourceId,
                vehicle_id: s.vehicleId,
                description: s.description,
                vehicle_type: s.vehicleType,
                distance_m: s.distanceM,
              })
              .onConflictDoNothing()
              .run();
            sightings += 1;
          }
          state = step(state, "frame");
          patch.last_modified = lastModified;
        }
      } catch {
        failures += 1;
        state = step(state, "failed");
        if (state === "stale" && failures >= CAMERA_GIVE_UP_AFTER)
          state = step(state, "give_up");
      }
      db.update(cameras)
        .set({ ...patch, camera_state: state, consecutive_failures: failures })
        .where(eq(cameras.camera_id, cam.camera_id))
        .run();
    }

    await Promise.all(due.map(pollOne));
    if (due.length) runtime.invalidateViews("cameras");
    return { checked: due.length, stored, sightings };
  }

  /**
   * Thins quiet frames older than a week to the first of each hour (plow frames
   * are kept forever), working forward from `from`. Returns how far it got, so the
   * next run skips frames already handled rather than rescanning every kept one.
   */
  async function pruneFrames(
    from: number,
  ): Promise<{ pruned: number; through: number }> {
    const cutoff = clock() - ARCHIVE_THIN_AFTER_MS;
    const doomed = db
      .select({
        camera_id: cameraFrames.camera_id,
        captured_at: cameraFrames.captured_at,
        r2_key: cameraFrames.r2_key,
      })
      .from(cameraFrames)
      .where(
        and(
          gte(cameraFrames.captured_at, from),
          lt(cameraFrames.captured_at, cutoff),
          eq(cameraFrames.plow_count, 0),
          sql`${cameraFrames.captured_at} % 3600000 >= ${ARCHIVE_INTERVAL_MS}`,
        ),
      )
      .orderBy(asc(cameraFrames.captured_at))
      .limit(PRUNE_BATCH)
      .all();
    if (doomed.length) {
      await options.bucket?.delete(doomed.map((f) => f.r2_key));
      for (const f of doomed) {
        db.delete(cameraFrames)
          .where(
            and(
              eq(cameraFrames.camera_id, f.camera_id),
              eq(cameraFrames.captured_at, f.captured_at),
            ),
          )
          .run();
      }
    }
    return {
      pruned: doomed.length,
      // A full batch may have stopped partway through a poll's frames; resume there.
      through:
        doomed.length < PRUNE_BATCH ? cutoff : doomed.at(-1)!.captured_at,
    };
  }

  function listCameras(): (CameraRow & { last_sighting_at: number | null })[] {
    const now = clock();
    const cams = db
      .select()
      .from(cameras)
      .orderBy(asc(cameras.camera_name))
      .all();
    const sightedAt = new Map(
      db
        .select({
          id: cameraSightings.camera_id,
          at: max(cameraSightings.captured_at),
        })
        .from(cameraSightings)
        .where(gte(cameraSightings.captured_at, now - 86_400_000))
        .groupBy(cameraSightings.camera_id)
        .all()
        .map((r) => [r.id, r.at]),
    );
    return cams.map((c) => ({
      ...c,
      last_sighting_at: sightedAt.get(c.camera_id) ?? null,
    }));
  }

  function getCamera(cameraId: string): CameraRow | undefined {
    return db
      .select()
      .from(cameras)
      .where(eq(cameras.camera_id, cameraId))
      .get();
  }

  /** The camera, its newest 500 frames since `since` (oldest first), and a week of sightings. */
  function cameraDetail(
    cameraId: string,
    since: number,
  ): {
    camera: CameraRow;
    frames: CameraFrameRow[];
    sightings: CameraSightingRow[];
  } | null {
    const camera = getCamera(cameraId);
    if (!camera) return null;
    const frames = db
      .select()
      .from(cameraFrames)
      .where(
        and(
          eq(cameraFrames.camera_id, cameraId),
          gte(cameraFrames.captured_at, since),
        ),
      )
      .orderBy(desc(cameraFrames.captured_at))
      .limit(500)
      .all()
      .toReversed();
    const sightings = db
      .select()
      .from(cameraSightings)
      .where(
        and(
          eq(cameraSightings.camera_id, cameraId),
          gte(cameraSightings.captured_at, clock() - 7 * 86_400_000),
        ),
      )
      .orderBy(desc(cameraSightings.captured_at))
      .limit(50)
      .all();
    return { camera, frames, sightings };
  }

  function recentSightings(limit = 30): (CameraSightingRow & {
    camera_name: string;
    frame_key: string | null;
  })[] {
    const rows = db
      .select()
      .from(cameraSightings)
      .orderBy(desc(cameraSightings.captured_at))
      .limit(Math.min(Math.max(limit, 1), 100))
      .all();
    if (!rows.length) return [];
    // DO SQLite allows 100 bound parameters per statement.
    const ids = [...new Set(rows.map((r) => r.camera_id))].slice(0, 90);
    const cams = new Map(
      db
        .select()
        .from(cameras)
        .where(inArray(cameras.camera_id, ids))
        .all()
        .map((c) => [c.camera_id, c]),
    );
    const frames = new Map(
      db
        .select()
        .from(cameraFrames)
        .where(
          and(
            inArray(cameraFrames.camera_id, ids),
            gte(cameraFrames.captured_at, rows.at(-1)!.captured_at),
          ),
        )
        .all()
        .map((f) => [`${f.camera_id}@${f.captured_at}`, f.r2_key]),
    );
    return rows.map((r) => ({
      ...r,
      camera_name: cams.get(r.camera_id)?.camera_name ?? r.camera_id,
      frame_key: frames.get(`${r.camera_id}@${r.captured_at}`) ?? null,
    }));
  }

  function cameraCount(): number {
    return db.select({ n: count() }).from(cameras).get()?.n ?? 0;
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
    syncRegistry,
    pollFrames,
    pruneFrames,
    listCameras,
    getCamera,
    cameraDetail,
    recentSightings,
    cameraCount,
  };
}

export type CameraStore = Awaited<ReturnType<typeof createCameraStore>>;
