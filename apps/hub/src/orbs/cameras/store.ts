import type { BucketLike } from "@harrhy/orbit/buckets";
import { createSingleBucketInternalScope } from "../../storage/contract.ts";
import {
  FEED_USER_AGENT,
  NL511_ORIGIN,
  nl511ApiUrl,
  type FeedFetch,
} from "../../shared/feed-fetch.ts";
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
  lte,
  min,
  sql,
  sum,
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
  ARCHIVE_COLD_AFTER_MS,
  ARCHIVE_INTERVAL_MS,
  ARCHIVE_THIN_AFTER_MS,
  ARCHIVE_THIN_INTERVAL_MS,
  cameraLocalDay,
  cityCameras,
  frameKey,
  NTV_FEED_URL,
  parse511ApiCameras,
  parse511Detail,
  parse511Icons,
  parseNtvFeed,
  resolveNtvStream,
  shouldArchiveFrame,
  type CameraRecord,
} from "./client.ts";
import { extractHlsKeyframe } from "./hls-keyframe.ts";
import {
  CAMERA_INITIAL_STATE,
  transitionCamera,
  type CameraEvent,
  type CameraState,
} from "../camera.machine.gen.ts";
import {
  cameraDailyCoverage,
  cameraFrames,
  cameraSchema,
  cameras,
} from "../camera-schema.gen.ts";

/** Consecutive failures before a stale camera is called offline. */
const CAMERA_GIVE_UP_AFTER = 6;
/** 511 site details fetched per registry sync (keeps each alarm well under subrequest limits). */
const DETAIL_BATCH = 15;
/** Highway/city cameras checked per poll; the oldest-checked go first. */
const POLL_BATCH = 25;
/** NTV HLS streams archived per poll tick (each takes 3-4 subrequests). */
const NTV_POLL_BATCH = 4;
/** Warm VPS frames tiered to cold Newport storage per hourly run (keeps up with ~768/hr + backlogs). */
const TIER_BATCH = 1000;
/** Max concurrent fetches when polling cameras (fits within workerd's 6-socket ceiling). */
const POLL_CONCURRENCY = 4;
/** Concurrency for S3 PUTs when tiering warm frames to Newport (fits within workerd's 6-socket ceiling). */
const TIER_CONCURRENCY = 4;
/** R2 `delete()` takes at most 1000 keys. */
const PRUNE_BATCH = 1000;

async function runWithConcurrency<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  if (items.length === 0) return;
  let next = 0;
  const workers = Array.from(
    { length: Math.min(limit, items.length) },
    async () => {
      while (next < items.length) {
        const idx = next++;
        await worker(items[idx]!);
      }
    },
  );
  await Promise.all(workers);
}

export type CameraRow = typeof cameras.$inferSelect;
export type CameraFrameRow = typeof cameraFrames.$inferSelect;
type CameraDailyCoverageRow = typeof cameraDailyCoverage.$inferSelect;

export type CameraSummaryRow = CameraRow & {
  first_frame_at: number | null;
  total_frames: number;
  coverage_days: number;
};

export interface CameraCoverageDetail {
  readonly camera: CameraRow;
  readonly days: CameraDailyCoverageRow[];
  readonly total_frames: number;
  readonly first_frame_at: number | null;
  readonly last_frame_at: number | null;
}

export interface CameraBucket {
  put(
    key: string,
    body: Uint8Array,
    options?: { httpMetadata?: { contentType?: string } },
  ): Promise<unknown>;
  delete(keys: string | string[]): Promise<unknown>;
  get?(key: string): Promise<{ arrayBuffer(): Promise<ArrayBuffer> } | null>;
  head?(key: string): Promise<unknown>;
}

export interface CameraStoreOptions {
  readonly fetchFn: FeedFetch;
  readonly now?: () => number;
  readonly bucket?: CameraBucket;
  /** Optional cold archive bucket (Newport VersityGW) for frames older than 24h. */
  readonly coldBucket?: CameraBucket;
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
      listCameras: orbQuery(z.object({}), () => listCameras(), {
        description: "List highway, city, and NTV cameras with archive stats",
      }),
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
            .describe(
              "Epoch ms floor for archived frames (defaults to 24h ago)",
            ),
        }),
        (_ctx, input) =>
          cameraDetail(input.cameraId, input.since ?? clock() - 86_400_000),
        {
          description: "Read a camera with its archived frames",
        },
      ),
      cameraCoverage: orbQuery(
        z.object({
          cameraId: z.string().trim().min(1).describe("Camera ID"),
        }),
        (_ctx, input) => cameraCoverage(input.cameraId),
        {
          description:
            "Read daily archive coverage counts in America/St_Johns for a camera",
        },
      ),
      cameraFramesInRange: orbQuery(
        z.object({
          cameraId: z.string().trim().min(1).describe("Camera ID"),
          since: z.number().int().min(0).describe("Start epoch ms (inclusive)"),
          until: z.number().int().min(0).describe("End epoch ms (inclusive)"),
          limit: z.number().int().min(1).max(2000).optional(),
        }),
        (_ctx, input) =>
          cameraFramesInRange(
            input.cameraId,
            input.since,
            input.until,
            input.limit,
          ),
        {
          description:
            "Read archived frames for a camera within an explicit time window",
        },
      ),
      status: orbQuery(z.object({}), () => ({ cameraCount: cameraCount() }), {
        description: "Read camera registry count",
      }),
    },
    methods: {
      syncRegistry: orbMethod(z.object({}), () => syncRegistry(), {
        description:
          "Sync camera registry from 511 NL, City of St. John's, and NTV",
      }),
      pollFrames: orbMethod(z.object({}), () => pollFrames(), {
        description: "Poll due cameras for updated frames",
      }),
      tierFrames: orbMethod(z.object({}), () => tierFrames(), {
        description:
          "Copy warm VPS frames older than 24h to cold Newport storage and delete local copies",
      }),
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
            "Thin archived camera frames older than retention cutoff",
        },
      ),
    },
  });
  const runtime = new OrbRuntime(storage, cameraOrb, {
    pollIntervalMs: 0,
    authorize:
      options.operatorDid !== undefined
        ? createOperatorAuthorize(options.operatorDid)
        : undefined,
  });
  await runtime.ensureMigrated();
  const db = runtime.db;
  const headers = { "User-Agent": FEED_USER_AGENT };
  let coverageBackfilled = false;

  function recordDailyCoverage(cameraId: string, capturedAt: number) {
    const dayLocal = cameraLocalDay(capturedAt);
    db.insert(cameraDailyCoverage)
      .values({
        camera_id: cameraId,
        day_local: dayLocal,
        frame_count: 1,
        first_at: capturedAt,
        last_at: capturedAt,
      })
      .onConflictDoUpdate({
        target: [cameraDailyCoverage.camera_id, cameraDailyCoverage.day_local],
        set: {
          frame_count: sql`${cameraDailyCoverage.frame_count} + 1`,
          first_at: sql`MIN(${cameraDailyCoverage.first_at}, ${capturedAt})`,
          last_at: sql`MAX(${cameraDailyCoverage.last_at}, ${capturedAt})`,
        },
      })
      .run();
  }

  function ensureDailyCoverageBackfilled() {
    if (coverageBackfilled) return;
    coverageBackfilled = true;
    const existing =
      db.select({ n: count() }).from(cameraDailyCoverage).get()?.n ?? 0;
    if (existing > 0) return;
    const framesCount =
      db.select({ n: count() }).from(cameraFrames).get()?.n ?? 0;
    if (framesCount === 0) return;

    const buckets = new Map<
      string,
      {
        camera_id: string;
        day_local: string;
        frame_count: number;
        first_at: number;
        last_at: number;
      }
    >();
    const allFrames = db
      .select({
        camera_id: cameraFrames.camera_id,
        captured_at: cameraFrames.captured_at,
      })
      .from(cameraFrames)
      .all();
    for (const f of allFrames) {
      const dayLocal = cameraLocalDay(f.captured_at);
      const k = `${f.camera_id}|${dayLocal}`;
      const cur = buckets.get(k);
      if (!cur) {
        buckets.set(k, {
          camera_id: f.camera_id,
          day_local: dayLocal,
          frame_count: 1,
          first_at: f.captured_at,
          last_at: f.captured_at,
        });
      } else {
        cur.frame_count += 1;
        if (f.captured_at < cur.first_at) cur.first_at = f.captured_at;
        if (f.captured_at > cur.last_at) cur.last_at = f.captured_at;
      }
    }
    for (const row of buckets.values()) {
      db.insert(cameraDailyCoverage).values(row).onConflictDoNothing().run();
    }
  }

  function recomputeDailyCoverageDay(cameraId: string, dayLocal: string) {
    // Re-aggregate remaining frames for this camera on this local day (plus ±1 UTC day margin).
    const approxStart = Date.parse(`${dayLocal}T00:00:00Z`) - 12 * 3_600_000;
    const approxEnd = Date.parse(`${dayLocal}T23:59:59Z`) + 12 * 3_600_000;
    const rows = db
      .select({
        captured_at: cameraFrames.captured_at,
      })
      .from(cameraFrames)
      .where(
        and(
          eq(cameraFrames.camera_id, cameraId),
          gte(cameraFrames.captured_at, approxStart),
          lte(cameraFrames.captured_at, approxEnd),
        ),
      )
      .all()
      .filter((r) => cameraLocalDay(r.captured_at) === dayLocal);

    if (rows.length === 0) {
      db.delete(cameraDailyCoverage)
        .where(
          and(
            eq(cameraDailyCoverage.camera_id, cameraId),
            eq(cameraDailyCoverage.day_local, dayLocal),
          ),
        )
        .run();
      return;
    }
    let firstAt = rows[0]!.captured_at;
    let lastAt = rows[0]!.captured_at;
    for (const r of rows) {
      if (r.captured_at < firstAt) firstAt = r.captured_at;
      if (r.captured_at > lastAt) lastAt = r.captured_at;
    }
    db.insert(cameraDailyCoverage)
      .values({
        camera_id: cameraId,
        day_local: dayLocal,
        frame_count: rows.length,
        first_at: firstAt,
        last_at: lastAt,
      })
      .onConflictDoUpdate({
        target: [cameraDailyCoverage.camera_id, cameraDailyCoverage.day_local],
        set: {
          frame_count: rows.length,
          first_at: firstAt,
          last_at: lastAt,
        },
      })
      .run();
  }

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
   * Checks the oldest-checked provincial, city, and NTV cameras in parallel and
   * archives new frames on the uniform 5-minute cadence. A frame only counts as
   * seen once it is archived, so a failed download is retried on the next poll.
   */
  async function pollFrames(): Promise<{
    checked: number;
    stored: number;
  }> {
    const now = clock();
    const offlineCutoff = now - 30 * 60_000;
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
      .all()
      .filter(
        (cam) =>
          cam.camera_state !== "offline" || cam.updated_at <= offlineCutoff,
      )
      .slice(0, POLL_BATCH);
    const ntvCandidates = options.bucket
      ? db
          .select()
          .from(cameras)
          .where(
            and(
              eq(cameras.provider, "ntv"),
              eq(cameras.archive_enabled, 1),
              isNotNull(cameras.feed_url),
            ),
          )
          .orderBy(asc(cameras.updated_at))
          .all()
      : [];
    const dueNtv = ntvCandidates
      .filter((cam) => shouldArchiveFrame(cam.last_frame_at, now))
      .slice(0, NTV_POLL_BATCH);
    let stored = 0;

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
      const warmCameraScope = options.bucket
        ? createSingleBucketInternalScope(
            "plow-cameras",
            options.bucket as unknown as BucketLike,
          )
        : null;
      if (
        warmCameraScope &&
        cam.archive_enabled &&
        shouldArchiveFrame(cam.last_frame_at, now)
      ) {
        const img = await options.fetchFn(cam.image_url!, {
          headers,
          signal: AbortSignal.timeout(15_000),
        });
        if (!img.ok) throw new Error(`image responded ${img.status}`);
        const bytes = new Uint8Array(await img.arrayBuffer());
        if (bytes.byteLength > 0) {
          const key = frameKey(cam.camera_id, now, "jpg");
          const receipt = await warmCameraScope.putExistingKey(key, bytes, {
            httpMetadata: { contentType: "image/jpeg" },
          });
              const inserted = db
                .insert(cameraFrames)
                .values({
                  camera_id: cam.camera_id,
                  captured_at: now,
                  r2_key: receipt.dbValue,
                  byte_size: bytes.byteLength,
                  content_type: "image/jpeg",
                })
                .onConflictDoNothing()
                .returning({ id: cameraFrames.camera_id })
                .all();
              if (inserted.length > 0) {
                recordDailyCoverage(cam.camera_id, now);
              }
              patch.last_frame_at = now;
              stored += 1;
            }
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

    async function pollOneNtv(cam: CameraRow) {
      let state = cam.camera_state;
      let failures = cam.consecutive_failures;
      const patch: Partial<CameraRow> = { updated_at: now };
      try {
        const hlsUrl = await resolveNtvStream(cam.feed_url!, options.fetchFn);
        const { annexB } = await extractHlsKeyframe(hlsUrl, options.fetchFn, {
          headers,
        });
        if (options.bucket && annexB.byteLength > 0) {
          const key = frameKey(cam.camera_id, now, "h264");
          const receipt = await createSingleBucketInternalScope(
            "plow-cameras",
            options.bucket as unknown as BucketLike,
          ).putExistingKey(key, annexB, {
            httpMetadata: { contentType: "video/h264" },
          });
          const inserted = db
            .insert(cameraFrames)
            .values({
              camera_id: cam.camera_id,
              captured_at: now,
              r2_key: receipt.dbValue,
              byte_size: annexB.byteLength,
              content_type: "video/h264",
            })
            .onConflictDoNothing()
            .returning({ id: cameraFrames.camera_id })
            .all();
          if (inserted.length > 0) {
            recordDailyCoverage(cam.camera_id, now);
          }
          patch.last_frame_at = now;
          stored += 1;
        }
        failures = 0;
        state = step(state, "frame");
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

    const tasks: Array<() => Promise<void>> = [
      ...due.map((cam) => () => pollOne(cam)),
      ...dueNtv.map((cam) => () => pollOneNtv(cam)),
    ];
    await runWithConcurrency(tasks, POLL_CONCURRENCY, (task) => task());
    const checked = due.length + dueNtv.length;
    if (checked) runtime.invalidateViews("cameras");
    return { checked, stored };
  }

  /**
   * Moves warm VPS frames older than `ARCHIVE_COLD_AFTER_MS` (24h) to cold
   * storage on Newport VersityGW: PUT remote -> mark `storage_tier = 'remote'`
   * in SQLite -> delete local VPS copy. Crash-safe: if Newport is unreachable,
   * frames stay warm on the VPS and retry on the next hourly run.
   */
  async function tierFrames(): Promise<{
    tiered: number;
    skipped: number;
    errors: number;
  }> {
    const warm = options.bucket;
    const cold = options.coldBucket;
    if (!warm?.get || !cold) {
      return { tiered: 0, skipped: 0, errors: 0 };
    }
    const cutoff = clock() - ARCHIVE_COLD_AFTER_MS;
    const candidates = db
      .select({
        camera_id: cameraFrames.camera_id,
        captured_at: cameraFrames.captured_at,
        r2_key: cameraFrames.r2_key,
        content_type: cameraFrames.content_type,
      })
      .from(cameraFrames)
      .where(
        and(
          eq(cameraFrames.storage_tier, "vps"),
          lt(cameraFrames.captured_at, cutoff),
        ),
      )
      .orderBy(asc(cameraFrames.captured_at))
      .limit(TIER_BATCH)
      .all();

    let tiered = 0;
    let skipped = 0;
    let errors = 0;

    const coldCameraScope = createSingleBucketInternalScope(
      "plow-cold-cameras",
      cold as unknown as BucketLike,
    );

    async function moveOne(f: (typeof candidates)[number]) {
      try {
        const obj = await warm!.get!(f.r2_key);
        if (!obj) {
          // If a previous run died after local delete, reconcile if already on cold.
          const onCold = cold!.head ? await cold!.head(f.r2_key) : null;
          if (onCold) {
            db.update(cameraFrames)
              .set({ storage_tier: "remote" })
              .where(
                and(
                  eq(cameraFrames.camera_id, f.camera_id),
                  eq(cameraFrames.captured_at, f.captured_at),
                ),
              )
              .run();
            tiered += 1;
          } else {
            skipped += 1;
          }
          return;
        }
        const bytes = new Uint8Array(await obj.arrayBuffer());
        try {
          await coldCameraScope.putExistingKey(f.r2_key, bytes, {
            httpMetadata: { contentType: f.content_type || "image/jpeg" },
          });
        } catch (err) {
          // Immutable write-once rule: 409 means a prior run already uploaded this frame to cold storage.
          if (
            !(
              err instanceof Error &&
              "status" in err &&
              (err as { status?: number }).status === 409
            )
          ) {
            throw err;
          }
        }
        db.update(cameraFrames)
          .set({ storage_tier: "remote" })
          .where(
            and(
              eq(cameraFrames.camera_id, f.camera_id),
              eq(cameraFrames.captured_at, f.captured_at),
            ),
          )
          .run();
        await warm!.delete(f.r2_key).catch(() => undefined);
        tiered += 1;
      } catch {
        errors += 1;
      }
    }

    await runWithConcurrency(candidates, TIER_CONCURRENCY, moveOne);
    return { tiered, skipped, errors };
  }

  /**
   * Thins frames older than 30 days to the first of each 30-minute window
   * (48 frames/day), working forward from `from`. Deletes from whichever tier
   * (`vps` or `remote`) holds each frame.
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
        storage_tier: cameraFrames.storage_tier,
      })
      .from(cameraFrames)
      .where(
        and(
          gte(cameraFrames.captured_at, from),
          lt(cameraFrames.captured_at, cutoff),
          sql`${cameraFrames.captured_at} % ${ARCHIVE_THIN_INTERVAL_MS} >= ${ARCHIVE_INTERVAL_MS}`,
        ),
      )
      .orderBy(asc(cameraFrames.captured_at))
      .limit(PRUNE_BATCH)
      .all();
    const removable = doomed.filter(
      (f) => f.storage_tier !== "remote" || Boolean(options.coldBucket),
    );
    if (removable.length) {
      const vpsKeys = removable
        .filter((f) => f.storage_tier !== "remote")
        .map((f) => f.r2_key);
      const remoteKeys = removable
        .filter((f) => f.storage_tier === "remote")
        .map((f) => f.r2_key);
      if (vpsKeys.length) await options.bucket?.delete(vpsKeys);
      if (remoteKeys.length) await options.coldBucket?.delete(remoteKeys);
      const touchedDays = new Set<string>();
      for (const f of removable) {
        db.delete(cameraFrames)
          .where(
            and(
              eq(cameraFrames.camera_id, f.camera_id),
              eq(cameraFrames.captured_at, f.captured_at),
            ),
          )
          .run();
        touchedDays.add(`${f.camera_id}|${cameraLocalDay(f.captured_at)}`);
      }
      for (const pair of touchedDays) {
        const sep = pair.lastIndexOf("|");
        recomputeDailyCoverageDay(pair.slice(0, sep), pair.slice(sep + 1));
      }
    }
    return {
      pruned: removable.length,
      // A full batch may have stopped partway through a poll's frames; resume there.
      through:
        doomed.length < PRUNE_BATCH ? cutoff : doomed.at(-1)!.captured_at,
    };
  }

  function listCameras(): CameraSummaryRow[] {
    ensureDailyCoverageBackfilled();
    const cams = db
      .select()
      .from(cameras)
      .orderBy(asc(cameras.camera_name))
      .all();
    const covStats = new Map(
      db
        .select({
          id: cameraDailyCoverage.camera_id,
          firstAt: min(cameraDailyCoverage.first_at),
          totalFrames: sum(cameraDailyCoverage.frame_count),
          days: count(),
        })
        .from(cameraDailyCoverage)
        .groupBy(cameraDailyCoverage.camera_id)
        .all()
        .map((r) => [
          r.id,
          {
            firstAt: r.firstAt ?? null,
            totalFrames: Number(r.totalFrames ?? 0),
            days: r.days,
          },
        ]),
    );
    return cams.map((c) => {
      const stats = covStats.get(c.camera_id);
      return {
        ...c,
        first_frame_at: stats?.firstAt ?? null,
        total_frames: stats?.totalFrames ?? 0,
        coverage_days: stats?.days ?? 0,
      };
    });
  }

  function cameraCoverage(cameraId: string): CameraCoverageDetail | null {
    ensureDailyCoverageBackfilled();
    const camera = getCamera(cameraId);
    if (!camera) return null;
    const days = db
      .select()
      .from(cameraDailyCoverage)
      .where(eq(cameraDailyCoverage.camera_id, cameraId))
      .orderBy(asc(cameraDailyCoverage.day_local))
      .all();
    let totalFrames = 0;
    let firstFrameAt: number | null = null;
    let lastFrameAt: number | null = null;
    for (const d of days) {
      totalFrames += d.frame_count;
      if (firstFrameAt === null || d.first_at < firstFrameAt)
        firstFrameAt = d.first_at;
      if (lastFrameAt === null || d.last_at > lastFrameAt)
        lastFrameAt = d.last_at;
    }
    return {
      camera,
      days,
      total_frames: totalFrames,
      first_frame_at: firstFrameAt,
      last_frame_at: lastFrameAt,
    };
  }

  function cameraFramesInRange(
    cameraId: string,
    since: number,
    until: number,
    limit = 1500,
  ): {
    camera: CameraRow;
    frames: CameraFrameRow[];
  } | null {
    const camera = getCamera(cameraId);
    if (!camera) return null;
    const capped = Math.min(Math.max(limit, 1), 2000);
    const frames = db
      .select()
      .from(cameraFrames)
      .where(
        and(
          eq(cameraFrames.camera_id, cameraId),
          gte(cameraFrames.captured_at, since),
          lte(cameraFrames.captured_at, until),
        ),
      )
      .orderBy(asc(cameraFrames.captured_at))
      .limit(capped)
      .all();
    return { camera, frames };
  }

  function getCamera(cameraId: string): CameraRow | undefined {
    return db
      .select()
      .from(cameras)
      .where(eq(cameras.camera_id, cameraId))
      .get();
  }

  /** The camera and its newest 500 frames since `since` (oldest first). */
  function cameraDetail(
    cameraId: string,
    since: number,
  ): {
    camera: CameraRow;
    frames: CameraFrameRow[];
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
    return { camera, frames };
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
    tierFrames,
    pruneFrames,
    listCameras,
    getCamera,
    cameraDetail,
    cameraCoverage,
    cameraFramesInRange,
    cameraCount,
  };
}

export type CameraStore = Awaited<ReturnType<typeof createCameraStore>>;
