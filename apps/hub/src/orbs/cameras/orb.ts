import { DurableObject } from "cloudflare:workers";
import type {
  DurableSqlStorage,
  OrbInvokePrincipal,
  OrbManifest,
} from "@harrhy/orbit";
import { getOperatorDid, getPlowOrbStub, type HubEnv } from "../../env.ts";
import { depotAt, getPlowSource } from "../../plow/sources.ts";
import {
  ARCHIVE_THIN_AFTER_MS,
  resolveNtvStream,
} from "../../feeds/cameras.ts";
import { armAlarm, defineSchedule, runSchedule } from "../schedule.ts";
import { createCameraStore, type CameraStore } from "./store.ts";

/**
 * Bump when camera placements or parsing change in code (e.g. NTV_PLACES), so
 * the next tick forces a registry re-sync instead of waiting out the 6h cadence.
 */
const CAMERA_REGISTRY_VERSION = 4;

const schedule = defineSchedule<"CameraOrbObject", CameraStore>({
  className: "CameraOrbObject",
  jobs: {
    async registry({ store, storage, log }) {
      const reg = await store.syncRegistry();
      await storage.put("registry_version", CAMERA_REGISTRY_VERSION);
      log.set({
        "plow.cameras_added": reg.added,
        "plow.cameras_pending": reg.pending,
      });
      for (const e of reg.errors.slice(0, 3)) {
        log.warn("plow.camera_registry", { error: e });
      }
    },
    async poll({ store, storage, log }) {
      const ver = await storage.get<number>("registry_version");
      if (ver !== CAMERA_REGISTRY_VERSION || store.cameraCount() === 0) {
        const reg = await store.syncRegistry();
        await storage.put("registry_version", CAMERA_REGISTRY_VERSION);
        log.set({
          "plow.cameras_added": reg.added,
          "plow.cameras_pending": reg.pending,
        });
      }
      const poll = await store.pollFrames();
      log.set({
        "plow.cameras_checked": poll.checked,
        "plow.frames_stored": poll.stored,
        "plow.sightings": poll.sightings,
      });
    },
    async prune({ store, storage, log }) {
      const pruneFrom = (await storage.get<number>("prune_through")) ?? 0;
      const now = Date.now();
      if (now - ARCHIVE_THIN_AFTER_MS > pruneFrom) {
        const prune = await store.pruneFrames(pruneFrom);
        await storage.put("prune_through", prune.through);
        log.set({ "plow.frames_pruned": prune.pruned });
      }
    },
  },
});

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
    await armAlarm(this.ctx.storage);
  }

  async listCameras() {
    return (await this.storePromise).listCameras();
  }

  async cameraDetail(cameraId: string, since: number) {
    return (await this.storePromise).cameraDetail(cameraId, since);
  }

  async cameraCoverage(cameraId: string) {
    return (await this.storePromise).cameraCoverage(cameraId);
  }

  async cameraFramesInRange(
    cameraId: string,
    since: number,
    until: number,
    limit?: number,
  ) {
    return (await this.storePromise).cameraFramesInRange(
      cameraId,
      since,
      until,
      limit,
    );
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
    await runSchedule(schedule, {
      ctx: this.ctx,
      env: this.env,
      store: await this.storePromise,
    });
  }
}
