import { DurableObject } from "cloudflare:workers";
import type {
  DurableSqlStorage,
  OrbInvokePrincipal,
  OrbManifest,
} from "@harrhy/orbit";
import {
  getOperatorDid,
  getPlowOrbStub,
  getPlowSourceStub,
  type HubEnv,
} from "../../env.ts";
import { peer, runHubOrbOperationLog } from "../../logging.ts";
import { armWatchdogOrbs } from "../../orb-bindings.gen.ts";
import type { PlowBbox, PlowTrail } from "../../plow/coverage.ts";
import {
  createNightmailMailer,
  createOutboxMailer,
  type PlowMailer,
  type PlowOutboxMessage,
} from "../../plow/nightmail.ts";
import {
  getPlowSource,
  PLOW_SOURCES,
  type PlowReading,
} from "../../plow/sources.ts";
import {
  createPlowSourceStore,
  type PlowPollResult,
  type PlowSourceStore,
} from "./source-store.ts";
import {
  createPlowStore,
  type PlowCapabilities,
  type PlowLiveVehicleRow,
  type PlowManageSnapshot,
  type PlowOrbEnv,
  type PlowRequestContext,
  type PlowStore,
} from "./store.ts";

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
                  orb: "do:PlowOrbObject",
                  op: info.method,
                  "orb.transport": info.via,
                  "site.id": "plow",
                  ...(info.principal?.did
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

  async describeOrb(): Promise<OrbManifest> {
    return (await this.storePromise).describe();
  }

  async invokeOrb(
    op: string,
    input: unknown,
    principal: OrbInvokePrincipal | null,
  ): Promise<unknown> {
    return (await this.storePromise).invoke(
      op,
      input,
      principal,
      this.orbEnv({ origin: "https://plow.harrhy.xyz" }),
    );
  }

  /** Idempotent: arms the watchdog (and therefore every source poller) if it isn't running. */
  async ensurePollers(): Promise<void> {
    if ((await this.ctx.storage.getAlarm()) === null) {
      await this.alarm();
    }
  }

  async alarm(): Promise<void> {
    // Keyed per source, so armed here; the singletons come from the Orb specs.
    await Promise.all(
      [
        ...PLOW_SOURCES.map((s) =>
          getPlowSourceStub(this.env, s.id).start(s.id),
        ),
        ...armWatchdogOrbs(this.env),
      ].map((p) => p.catch(() => undefined)),
    );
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
      principal: { did: null, readOnly: true },
    });
    return new Response(null, { status: 101, webSocket: client });
  }
}

function parsePlowSourceHint(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  return raw.startsWith("source:") ? raw.slice("source:".length) : raw;
}

/** One per upstream feed (`source:<id>`): alarm-driven poller, hot positions, R2 archives. */
export class PlowSourceOrbObject extends DurableObject<HubEnv> {
  private storePromise: Promise<PlowSourceStore> | null = null;

  private async store(requestedId?: string): Promise<PlowSourceStore> {
    if (!this.storePromise) {
      const id =
        (await this.ctx.storage.get<string>("source_id")) ??
        parsePlowSourceHint(requestedId) ??
        parsePlowSourceHint(this.ctx.id?.name);
      const source = id ? getPlowSource(id) : undefined;
      if (!source) throw new Error(`Unknown plow source: ${id ?? "(unset)"}`);
      const pending = createPlowSourceStore(
        this.ctx.storage.sql as unknown as DurableSqlStorage,
        {
          source,
          fetchFn: (input, init) => fetch(input, init),
          bucket: this.env.PLOW_BUCKET,
          operatorDid: getOperatorDid(this.env),
          pushLive: (sourceId, readings) =>
            getPlowOrbStub(this.env).ingestLive(sourceId, readings, Date.now()),
        },
      );
      pending.catch(() => {
        if (this.storePromise === pending) this.storePromise = null;
      });
      this.storePromise = pending;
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

  async describeOrb(instance?: string): Promise<OrbManifest> {
    return (await this.store(instance)).describe();
  }

  async invokeOrb(
    op: string,
    input: unknown,
    principal: OrbInvokePrincipal | null,
    instance?: string,
  ): Promise<unknown> {
    return (await this.store(instance)).invoke(op, input, principal);
  }

  async alarm(): Promise<void> {
    const store = await this.store();
    const sourceId = store.readState().source_id;
    try {
      await runHubOrbOperationLog(
        this.env,
        (p) => this.ctx.waitUntil(p),
        {
          orb: "do:PlowSourceOrbObject",
          op: "poll",
          ...peer("ext:plow_avl"),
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
