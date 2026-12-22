import { and, asc, desc, eq, gte, inArray, isNotNull, lt } from "drizzle-orm";
import { defineOrb, OrbRuntime, type OrbStorageInput } from "@harrhy/orbit";
import {
  frameKey,
  isPrunableFrame,
  NL511_ORIGIN,
  nl511ApiUrl,
  NTV_FEED_URL,
  parse511ApiCameras,
  parse511Detail,
  parse511Icons,
  parseNtvFeed,
  plowsNearCamera,
  shouldArchiveFrame,
  type CameraRecord,
  type LiveVehicleLike,
} from "../plow/cameras.ts";
import type { PlowFetch } from "../plow/sources.ts";
import {
  PLOWCAMERA_INITIAL_STATE,
  transitionPlowCamera,
  type PlowCameraEvent,
  type PlowCameraState,
} from "./plow-camera.machine.gen.ts";
import {
  plowCameraFrames,
  plowCameraSchema,
  plowCameras,
  plowCameraSightings,
} from "./plow-camera-schema.gen.ts";

/** Consecutive failures before a stale camera is called offline. */
const CAMERA_GIVE_UP_AFTER = 6;
/** 511 site details fetched per registry sync (keeps each alarm well under subrequest limits). */
const DETAIL_BATCH = 15;
/** Cameras checked per poll; the oldest-checked go first. */
const POLL_BATCH = 25;
const USER_AGENT = "where-the-plow (+https://plow.harrhy.xyz)";

export type PlowCameraRow = typeof plowCameras.$inferSelect;
export type PlowCameraFrameRow = typeof plowCameraFrames.$inferSelect;
export type PlowCameraSightingRow = typeof plowCameraSightings.$inferSelect;

const PlowCameraOrb = defineOrb({
  id: "harrhy.plow.cameras",
  schema: plowCameraSchema,
  views: {
    cameras: (db): PlowCameraRow[] => db.select().from(plowCameras).all(),
  },
  methods: {},
});

export interface PlowCameraBucket {
  put(
    key: string,
    body: Uint8Array,
    options?: { httpMetadata?: { contentType?: string } },
  ): Promise<unknown>;
  get(key: string): Promise<{ body: ReadableStream<Uint8Array> } | null>;
  delete(keys: string | string[]): Promise<unknown>;
}

export interface PlowCameraStoreOptions {
  readonly fetchFn: PlowFetch;
  readonly now?: () => number;
  readonly bucket?: PlowCameraBucket;
  /** The live board (with depots resolved), for plow sightings. */
  readonly readLive?: () => Promise<LiveVehicleLike[]>;
  /** 511 NL developer API key; without it the registry scrapes the public map. */
  readonly nl511Key?: string;
}

function step(state: PlowCameraState, event: PlowCameraEvent): PlowCameraState {
  return transitionPlowCamera(state, event) ?? state;
}

export async function createPlowCameraStore(
  storage: OrbStorageInput,
  options: PlowCameraStoreOptions,
) {
  const clock = options.now ?? Date.now;
  const runtime = new OrbRuntime(storage, PlowCameraOrb, { pollIntervalMs: 0 });
  await runtime.ensureMigrated();
  const db = runtime.db;
  const headers = { "User-Agent": USER_AGENT };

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
    db.insert(plowCameras)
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
        camera_state: c.provider === "ntv" ? "live" : PLOWCAMERA_INITIAL_STATE,
        consecutive_failures: 0,
        last_modified: null,
        last_frame_at: null,
        updated_at: 0,
      })
      .onConflictDoUpdate({
        target: plowCameras.camera_id,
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
      errors.push(`511 API: ${(err as Error).message}`);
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
      const missing = sites.filter(
        (s) =>
          !known.has(`nl511:${s.siteId}`) &&
          ![...known].some((k) => k.startsWith(`nl511:${s.siteId}:`)),
      );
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

  /** Adds new cameras from 511 and NTV. Returns how many 511 sites still need details. */
  async function syncRegistry(): Promise<{
    added: number;
    pending: number;
    errors: string[];
  }> {
    const errors: string[] = [];
    const known = new Set(
      db
        .select({ id: plowCameras.camera_id })
        .from(plowCameras)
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

  /** Checks the oldest-checked provincial cameras; archives new frames and records plow sightings. */
  async function pollFrames(): Promise<{
    checked: number;
    stored: number;
    sightings: number;
  }> {
    const now = clock();
    const due = db
      .select()
      .from(plowCameras)
      .where(
        and(
          eq(plowCameras.provider, "gov_nl"),
          isNotNull(plowCameras.image_url),
        ),
      )
      .orderBy(asc(plowCameras.updated_at))
      .limit(POLL_BATCH)
      .all();
    const live = (await options.readLive?.().catch(() => [])) ?? [];
    let stored = 0;
    let sightings = 0;

    for (const cam of due) {
      let state = cam.camera_state;
      let failures = cam.consecutive_failures;
      const patch: Partial<PlowCameraRow> = { updated_at: now };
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
          state = step(state, "frame");
          patch.last_modified = lastModified;
          const near = plowsNearCamera(cam, live, now);
          for (const s of near) {
            db.insert(plowCameraSightings)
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
              db.insert(plowCameraFrames)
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
        }
      } catch {
        failures += 1;
        state = step(state, "failed");
        if (state === "stale" && failures >= CAMERA_GIVE_UP_AFTER)
          state = step(state, "give_up");
      }
      db.update(plowCameras)
        .set({ ...patch, camera_state: state, consecutive_failures: failures })
        .where(eq(plowCameras.camera_id, cam.camera_id))
        .run();
    }
    if (due.length) runtime.invalidateViews("cameras");
    return { checked: due.length, stored, sightings };
  }

  /** Thins quiet frames older than a week to one per hour (plow frames are kept forever). */
  async function pruneFrames(): Promise<number> {
    const now = clock();
    const old = db
      .select()
      .from(plowCameraFrames)
      .where(lt(plowCameraFrames.captured_at, now - 7 * 86_400_000))
      .limit(500)
      .all()
      .filter((f) => isPrunableFrame(f, now));
    if (!old.length) return 0;
    await options.bucket?.delete(old.map((f) => f.r2_key));
    for (const f of old) {
      db.delete(plowCameraFrames)
        .where(
          and(
            eq(plowCameraFrames.camera_id, f.camera_id),
            eq(plowCameraFrames.captured_at, f.captured_at),
          ),
        )
        .run();
    }
    return old.length;
  }

  function listCameras() {
    const now = clock();
    const cams = db
      .select()
      .from(plowCameras)
      .orderBy(asc(plowCameras.camera_name))
      .all();
    const recent = db
      .select()
      .from(plowCameraSightings)
      .where(gte(plowCameraSightings.captured_at, now - 86_400_000))
      .all();
    const sightedAt = new Map<string, number>();
    for (const s of recent)
      sightedAt.set(
        s.camera_id,
        Math.max(sightedAt.get(s.camera_id) ?? 0, s.captured_at),
      );
    return cams.map((c) => ({
      ...c,
      last_sighting_at: sightedAt.get(c.camera_id) ?? null,
    }));
  }

  function cameraDetail(cameraId: string, since: number) {
    const camera = db
      .select()
      .from(plowCameras)
      .where(eq(plowCameras.camera_id, cameraId))
      .get();
    if (!camera) return null;
    const frames = db
      .select()
      .from(plowCameraFrames)
      .where(
        and(
          eq(plowCameraFrames.camera_id, cameraId),
          gte(plowCameraFrames.captured_at, since),
        ),
      )
      .orderBy(asc(plowCameraFrames.captured_at))
      .limit(500)
      .all();
    const sightings = db
      .select()
      .from(plowCameraSightings)
      .where(
        and(
          eq(plowCameraSightings.camera_id, cameraId),
          gte(plowCameraSightings.captured_at, clock() - 7 * 86_400_000),
        ),
      )
      .orderBy(desc(plowCameraSightings.captured_at))
      .limit(50)
      .all();
    return { camera, frames, sightings };
  }

  function recentSightings(limit = 30) {
    const rows = db
      .select()
      .from(plowCameraSightings)
      .orderBy(desc(plowCameraSightings.captured_at))
      .limit(Math.min(Math.max(limit, 1), 100))
      .all();
    if (!rows.length) return [];
    const ids = [...new Set(rows.map((r) => r.camera_id))].slice(0, 90);
    const cams = new Map(
      db
        .select()
        .from(plowCameras)
        .where(inArray(plowCameras.camera_id, ids))
        .all()
        .map((c) => [c.camera_id, c]),
    );
    const frames = new Map(
      db
        .select()
        .from(plowCameraFrames)
        .where(inArray(plowCameraFrames.camera_id, ids))
        .all()
        .map((f) => [`${f.camera_id}@${f.captured_at}`, f.r2_key]),
    );
    return rows.map((r) => ({
      ...r,
      camera_name: cams.get(r.camera_id)?.camera_name ?? r.camera_id,
      frame_key: frames.get(`${r.camera_id}@${r.captured_at}`) ?? null,
    }));
  }

  async function readFrame(key: string) {
    if (!key.startsWith("plow/cameras/") || key.includes("..")) return null;
    const known = db
      .select({ k: plowCameraFrames.r2_key })
      .from(plowCameraFrames)
      .where(eq(plowCameraFrames.r2_key, key))
      .get();
    return known ? ((await options.bucket?.get(key)) ?? null) : null;
  }

  function cameraCount() {
    return db.select({ id: plowCameras.camera_id }).from(plowCameras).all()
      .length;
  }

  return {
    runtime,
    syncRegistry,
    pollFrames,
    pruneFrames,
    listCameras,
    cameraDetail,
    recentSightings,
    readFrame,
    cameraCount,
  };
}

export type PlowCameraStore = Awaited<ReturnType<typeof createPlowCameraStore>>;
