import { DurableObject } from "cloudflare:workers";
import type { DurableSqlStorage } from "@harrhy/orbit";
import {
  getOperatorDid,
  getPlowCameraStub,
  getPlowOrbStub,
  getPlowClosuresStub,
  getPlowPowerStub,
  getPlowSourceStub,
  getPlowStreetsStub,
  getPlowTransitStub,
  getPlowWeatherStub,
  type HubEnv,
} from "../env.ts";
import { runHubOrbOperationLog } from "../logging.ts";
import type { PlowBbox, PlowTrail } from "../plow/coverage.ts";
import {
  createNightmailMailer,
  createOutboxMailer,
  type PlowMailer,
  type PlowOutboxMessage,
} from "../plow/nightmail.ts";
import {
  depotAt,
  getPlowSource,
  PLOW_SOURCES,
  type PlowReading,
} from "../plow/sources.ts";
import { ARCHIVE_THIN_AFTER_MS, resolveNtvStream } from "../plow/cameras.ts";
import {
  createPlowCameraStore,
  type PlowCameraStore,
} from "./plow-camera-store.ts";
import {
  createPlowSourceStore,
  type PlowPollResult,
  type PlowSourceStore,
} from "./plow-source-store.ts";
import {
  createPlowStore,
  type PlowCapabilities,
  type PlowLiveVehicleRow,
  type PlowManageSnapshot,
  type PlowOrbEnv,
  type PlowRequestContext,
  type PlowStore,
} from "./plow-store.ts";

/** How often the PlowOrb watchdog re-arms every source poller. */
const WATCHDOG_INTERVAL_MS = 5 * 60_000;
/** Archive check cadence for each source poller. */
const ARCHIVE_INTERVAL_MS = 60 * 60_000;

function createMailer(env: HubEnv): PlowMailer {
  const apiKey = env.NIGHTMAIL_API_KEY?.trim();
  const listId = env.NIGHTMAIL_PLOW_LIST_ID?.trim();
  if (apiKey && listId) {
    return createNightmailMailer({
      apiKey,
      listId,
      from: env.PLOW_MAIL_FROM?.trim() || "plow@harrhy.xyz",
      fromName: "Where the Plow",
    });
  }
  return createOutboxMailer();
}

/** Singleton: live board (Cap'n Web), subscribers, campaigns, ReBAC, and the poller watchdog. */
export class PlowOrbObject extends DurableObject<HubEnv> {
  private readonly storePromise: Promise<PlowStore>;
  private readonly mailer: PlowMailer;

  constructor(ctx: DurableObjectState, env: HubEnv) {
    super(ctx, env);
    this.mailer = createMailer(env);
    const operatorDid = getOperatorDid(env);
    this.storePromise = createPlowStore(
      ctx.storage.sql as unknown as DurableSqlStorage,
      {
        bootstrapSuperadminDids: operatorDid ? [operatorDid] : [],
        waitUntil: (p) => ctx.waitUntil(p),
        aroundCall: (info, next) =>
          info.method === "ingestLiveSnapshot"
            ? next()
            : runHubOrbOperationLog(
                this.env,
                (p) => this.ctx.waitUntil(p),
                {
                  operation: `orb.plow.${info.method}`,
                  "orb.id": "plow",
                  "orb.transport": info.via,
                  "site.id": "plow",
                  ...(info.principal.did
                    ? { "actor.did": info.principal.did }
                    : {}),
                },
                next,
              ),
      },
    );
  }

  private orbEnv(request: PlowRequestContext): PlowOrbEnv {
    return {
      mailer: this.mailer,
      origin: request.origin,
      now: Date.now,
      requestContext: {
        ip: request.ip ?? null,
        userAgent: request.userAgent ?? null,
      },
    };
  }

  async readLive(): Promise<PlowLiveVehicleRow[]> {
    return (await this.storePromise).readLive();
  }

  async ingestLive(
    sourceId: string,
    readings: PlowReading[],
    receivedAt: number,
  ): Promise<void> {
    await (await this.storePromise).ingestLive(sourceId, readings, receivedAt);
  }

  async subscribe(input: Record<string, unknown>, request: PlowRequestContext) {
    return (await this.storePromise).subscribe(input, this.orbEnv(request));
  }

  async confirm(token: string, request: PlowRequestContext) {
    return (await this.storePromise).confirm(token, this.orbEnv(request));
  }

  async unsubscribe(token: string, request: PlowRequestContext) {
    return (await this.storePromise).unsubscribe(token, this.orbEnv(request));
  }

  async capabilities(did: string): Promise<PlowCapabilities> {
    return (await this.storePromise).capabilities(did);
  }

  async manageSnapshot(did: string): Promise<PlowManageSnapshot> {
    return (await this.storePromise).manageSnapshot(did);
  }

  async mutate(
    did: string,
    op: string,
    input: Record<string, unknown>,
    request: PlowRequestContext,
  ): Promise<unknown> {
    return (await this.storePromise).mutate(
      did,
      op,
      input,
      this.orbEnv(request),
    );
  }

  /** Local development only: the outbox mailer's sent messages. */
  async devOutbox(): Promise<readonly PlowOutboxMessage[] | null> {
    return "messages" in this.mailer
      ? (this.mailer as { messages: readonly PlowOutboxMessage[] }).messages
      : null;
  }

  /** Idempotent: arms the watchdog (and therefore every source poller) if it isn't running. */
  async ensurePollers(): Promise<void> {
    if ((await this.ctx.storage.getAlarm()) === null) {
      await this.alarm();
    }
  }

  async alarm(): Promise<void> {
    await Promise.all([
      ...PLOW_SOURCES.map((s) =>
        getPlowSourceStub(this.env, s.id)
          .start(s.id)
          .catch(() => undefined),
      ),
      getPlowCameraStub(this.env)
        .start()
        .catch(() => undefined),
      getPlowWeatherStub(this.env)
        .start()
        .catch(() => undefined),
      getPlowStreetsStub(this.env)
        .start()
        .catch(() => undefined),
      getPlowPowerStub(this.env)
        .start()
        .catch(() => undefined),
      getPlowClosuresStub(this.env)
        .start()
        .catch(() => undefined),
      getPlowTransitStub(this.env)
        .start()
        .catch(() => undefined),
    ]);
    await this.ctx.storage.setAlarm(Date.now() + WATCHDOG_INTERVAL_MS);
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname !== "/ws")
      return new Response("Not found", { status: 404 });
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected WebSocket", { status: 426 });
    }
    const store = await this.storePromise;
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
    server.accept();
    await store.runtime.acceptWebSocket(server, {
      id: crypto.randomUUID(),
      label: "plow-viewer",
      principal: { did: null },
    });
    return new Response(null, { status: 101, webSocket: client });
  }
}

/** One per upstream feed (`source:<id>`): alarm-driven poller, hot positions, R2 archives. */
export class PlowSourceOrbObject extends DurableObject<HubEnv> {
  private storePromise: Promise<PlowSourceStore> | null = null;

  private async store(requestedId?: string): Promise<PlowSourceStore> {
    if (!this.storePromise) {
      const id =
        (await this.ctx.storage.get<string>("source_id")) ?? requestedId;
      const source = id ? getPlowSource(id) : undefined;
      if (!source) throw new Error(`Unknown plow source: ${id ?? "(unset)"}`);
      this.storePromise = createPlowSourceStore(
        this.ctx.storage.sql as unknown as DurableSqlStorage,
        {
          source,
          fetchFn: (input, init) => fetch(input, init),
          bucket: this.env.PLOW_BUCKET,
          pushLive: (sourceId, readings) =>
            getPlowOrbStub(this.env).ingestLive(sourceId, readings, Date.now()),
        },
      );
    }
    return this.storePromise;
  }

  /** Idempotent: remembers which feed this object polls and arms its alarm. */
  async start(sourceId: string): Promise<void> {
    if (!getPlowSource(sourceId))
      throw new Error(`Unknown plow source: ${sourceId}`);
    await this.ctx.storage.put("source_id", sourceId);
    await this.store(sourceId);
    if ((await this.ctx.storage.getAlarm()) === null) {
      await this.ctx.storage.setAlarm(Date.now());
    }
  }

  async coverage(
    sourceId: string,
    params: { since: number; until: number; bbox?: PlowBbox },
  ): Promise<PlowTrail[]> {
    return (await this.store(sourceId)).coverage(params);
  }

  async stats(sourceId: string) {
    return (await this.store(sourceId)).stats();
  }

  async alarm(): Promise<void> {
    const store = await this.store();
    const sourceId = store.readState().source_id;
    try {
      await runHubOrbOperationLog(
        this.env,
        (p) => this.ctx.waitUntil(p),
        {
          operation: "orb.plow_source.poll",
          "orb.id": "plow_source",
          "plow.source": sourceId,
        },
        async (log) => {
          const result: PlowPollResult = await store.poll();
          log.set({
            "plow.ok": result.ok,
            "plow.state": result.state,
            "plow.vehicles": result.vehicles,
            "plow.inserted": result.inserted,
            "plow.live": result.live,
          });
          if (!result.ok) log.warn("plow.poll_failed", { error: result.error });

          const lastArchive =
            (await this.ctx.storage.get<number>("last_archive_at")) ?? 0;
          if (Date.now() - lastArchive >= ARCHIVE_INTERVAL_MS) {
            const archived = await store.archiveExpiredDays();
            await this.ctx.storage.put("last_archive_at", Date.now());
            if (archived.length > 0)
              log.set({ "plow.archived_days": archived.length });
          }
        },
      );
    } finally {
      await this.ctx.storage.setAlarm(store.nextPollAt());
    }
  }
}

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
export class PlowCameraOrbObject extends DurableObject<HubEnv> {
  private readonly storePromise: Promise<PlowCameraStore>;

  constructor(ctx: DurableObjectState, env: HubEnv) {
    super(ctx, env);
    this.storePromise = createPlowCameraStore(
      ctx.storage.sql as unknown as DurableSqlStorage,
      {
        fetchFn: (input, init) => fetch(input, init),
        bucket: env.PLOW_BUCKET,
        nl511Key: env.NL511_API_KEY?.trim() || undefined,
        readLive: async () =>
          (await getPlowOrbStub(this.env).readLive()).map((v) => ({
            ...v,
            depot:
              depotAt(getPlowSource(v.source_id), v.lng, v.lat)?.name ?? null,
          })),
      },
    );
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
        { operation: "orb.plow_cameras.poll", "orb.id": "plow_cameras" },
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
