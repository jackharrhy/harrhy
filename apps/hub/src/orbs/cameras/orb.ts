import { DurableObject } from "cloudflare:workers";
import type {
  DurableSqlStorage,
  OrbInvokePrincipal,
  OrbManifest,
} from "@harrhy/orbit";
import { getOperatorDid, getPlowOrbStub, type HubEnv } from "../../env.ts";
import { runHubOrbOperationLog } from "../../logging.ts";
import { depotAt, getPlowSource } from "../../plow/sources.ts";
import {
  ARCHIVE_THIN_AFTER_MS,
  resolveNtvStream,
} from "../../feeds/cameras.ts";
import { createCameraStore, type CameraStore } from "./store.ts";

/** Camera poll cadence: provincial images refresh every 5-10 minutes. */
const CAMERA_POLL_MS = 5 * 60_000;
const CAMERA_REGISTRY_MS = 6 * 60 * 60_000;
/**
 * Bump when camera placements or parsing change in code (e.g. NTV_PLACES), so the
 * next poll re-syncs the registry instead of waiting out CAMERA_REGISTRY_MS.
 */
const CAMERA_REGISTRY_VERSION = 3;
/** Prune cadence; each run only scans frames newer than the last run's cursor. */
const CAMERA_PRUNE_MS = 60 * 60_000;

/** Singleton: highway + NTV camera registry, R2 frame archive, and plow sightings (#23). */
export class CameraOrbObject extends DurableObject<HubEnv> {
  private readonly storePromise: Promise<CameraStore>;

  constructor(ctx: DurableObjectState, env: HubEnv) {
    super(ctx, env);
    const sql = ctx.storage.sql as unknown as DurableSqlStorage;
    this.storePromise = createCameraStore(sql, {
      fetchFn: (input, init) => fetch(input, init),
      bucket: env.PLOW_BUCKET,
      nl511Key: env.NL511_API_KEY?.trim() || undefined,
      operatorDid: getOperatorDid(env),
      readLive: async () =>
        (await getPlowOrbStub(this.env).readLive()).map((v) => ({
          ...v,
          depot:
            depotAt(getPlowSource(v.source_id), v.lng, v.lat)?.name ?? null,
        })),
    });
  }

  /** Idempotent: arms the polling alarm. */
  async start(): Promise<void> {
    if ((await this.ctx.storage.getAlarm()) === null) {
      await this.ctx.storage.setAlarm(Date.now());
    }
  }

  async listCameras() {
    return (await this.storePromise).listCameras();
  }

  async cameraDetail(cameraId: string, since: number) {
    return (await this.storePromise).cameraDetail(cameraId, since);
  }

  async recentSightings(limit = 30) {
    return (await this.storePromise).recentSightings(limit);
  }

  async streamUrl(cameraId: string): Promise<string | null> {
    const feed = (await this.storePromise).getCamera(cameraId)?.feed_url;
    return feed
      ? resolveNtvStream(feed, (input, init) => fetch(input, init))
      : null;
  }

  async describeOrb(): Promise<OrbManifest> {
    return (await this.storePromise).describe();
  }

  async invokeOrb(
    op: string,
    input: unknown,
    principal: OrbInvokePrincipal | null,
  ): Promise<unknown> {
    return (await this.storePromise).invoke(op, input, principal);
  }

  async alarm(): Promise<void> {
    const store = await this.storePromise;
    const saved = await this.ctx.storage.get<number>([
      "registry_at",
      "registry_pending",
      "registry_version",
      "prune_through",
    ]);
    let pending = saved.get("registry_pending") ?? 0;
    try {
      await runHubOrbOperationLog(
        this.env,
        (p) => this.ctx.waitUntil(p),
        { orb: "do:CameraOrbObject", op: "poll" },
        async (log) => {
          const now = Date.now();
          if (
            pending > 0 ||
            saved.get("registry_version") !== CAMERA_REGISTRY_VERSION ||
            now - (saved.get("registry_at") ?? 0) >= CAMERA_REGISTRY_MS ||
            store.cameraCount() === 0
          ) {
            const reg = await store.syncRegistry();
            pending = reg.pending;
            await this.ctx.storage.put({
              registry_at: now,
              registry_version: CAMERA_REGISTRY_VERSION,
              registry_pending: pending,
            });
            log.set({
              "plow.cameras_added": reg.added,
              "plow.cameras_pending": reg.pending,
            });
            for (const e of reg.errors.slice(0, 3))
              log.warn("plow.camera_registry", { error: e });
          }
          const poll = await store.pollFrames();
          log.set({
            "plow.cameras_checked": poll.checked,
            "plow.frames_stored": poll.stored,
            "plow.sightings": poll.sightings,
          });
          // Hourly; a backlog more than an hour deep keeps it running every alarm.
          const pruneFrom = saved.get("prune_through") ?? 0;
          if (now - ARCHIVE_THIN_AFTER_MS - pruneFrom >= CAMERA_PRUNE_MS) {
            const prune = await store.pruneFrames(pruneFrom);
            await this.ctx.storage.put("prune_through", prune.through);
            log.set({ "plow.frames_pruned": prune.pruned });
          }
        },
      );
    } finally {
      // Finish a partial registry sync quickly, then settle into the poll cadence.
      await this.ctx.storage.setAlarm(
        Date.now() + (pending > 0 ? 15_000 : CAMERA_POLL_MS),
      );
    }
  }
}
