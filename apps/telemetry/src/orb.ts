import { DurableObject } from "cloudflare:workers";
import { OrbRuntime, type DurableSqlStorage } from "@harrhy/orbit";
import type { TelemetryEnv } from "./env.ts";
import type { TelemetryEventRow } from "./otlp.ts";
import {
  createTelemetryStore,
  TelemetryOrb,
  type TelemetryArchiveRow,
  type TelemetryFlushResult,
  type TelemetryQueryFilters,
  type TelemetryStatsSnapshot,
} from "./store.ts";

export class TelemetryOrbObject extends DurableObject<TelemetryEnv> {
  private readonly runtime: OrbRuntime<
    typeof TelemetryOrb.views,
    typeof TelemetryOrb.methods,
    { role: string }
  >;
  private readonly store: ReturnType<typeof createTelemetryStore>;

  constructor(ctx: DurableObjectState, env: TelemetryEnv) {
    super(ctx, env);
    this.runtime = new OrbRuntime(
      ctx.storage.sql as unknown as DurableSqlStorage,
      TelemetryOrb,
      {
        waitUntil: (p) => ctx.waitUntil(p),
        authorize: () => true,
      },
    );
    this.store = createTelemetryStore(this.runtime, {
      bucket: env.TELEMETRY_BUCKET,
      scheduleAlarm: async (whenMs) => {
        const current = await ctx.storage.getAlarm();
        if (current === null || current > whenMs) {
          await ctx.storage.setAlarm(whenMs);
        }
      },
    });
  }

  async ingestEvents(
    events: TelemetryEventRow[],
  ): Promise<{ accepted: number }> {
    return this.store.ingestEvents(events);
  }

  async queryEvents(
    filters: TelemetryQueryFilters = {},
  ): Promise<TelemetryEventRow[]> {
    return this.store.queryEvents(filters);
  }

  async getTrace(traceId: string): Promise<TelemetryEventRow[]> {
    return this.store.getTrace(traceId);
  }

  async getStats(): Promise<TelemetryStatsSnapshot> {
    return this.store.getStats();
  }

  async listArchives(limit = 50): Promise<TelemetryArchiveRow[]> {
    return this.store.listArchives(limit);
  }

  async flushToR2(): Promise<TelemetryFlushResult> {
    return this.store.flushToR2();
  }

  async alarm(): Promise<void> {
    await this.store.flushToR2();
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname !== "/ws") {
      return new Response("Not found", { status: 404 });
    }
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected WebSocket", { status: 426 });
    }
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
    server.accept();
    await this.runtime.acceptWebSocket(server, {
      id: url.searchParams.get("peerId") || crypto.randomUUID(),
      label: "inspector",
      principal: { role: "viewer" },
    });
    return new Response(null, { status: 101, webSocket: client });
  }
}
