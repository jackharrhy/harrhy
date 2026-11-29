import { DurableObject } from "cloudflare:workers";
import type { Env } from "./env.ts";
import { RadioRoomHost } from "./radio-room-host.ts";

export class RadioRoomCell extends DurableObject<Env> {
  private host: RadioRoomHost;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.host = new RadioRoomHost(
      {
        storage: ctx.storage,
        acceptWebSocket: (ws) =>
          ctx.acceptWebSocket(ws as unknown as WebSocket),
        getWebSockets: () => ctx.getWebSockets(),
        blockConcurrencyWhile: (fn) => ctx.blockConcurrencyWhile(fn),
        createWebSocketPair: () => {
          const pair = new WebSocketPair();
          return { client: pair[0], server: pair[1] };
        },
        createUpgradeResponse: (client) =>
          new Response(null, {
            status: 101,
            webSocket: client as WebSocket,
          }),
      },
      env.TRACKS,
    );
  }

  fetch(request: Request): Promise<Response> {
    return this.host.fetch(request);
  }

  alarm(): void {
    this.host.alarm();
  }

  webSocketMessage(
    socket: WebSocket,
    raw: string | ArrayBuffer,
  ): Promise<void> {
    return this.host.webSocketMessage(socket, raw);
  }

  webSocketClose(): void {
    this.host.webSocketClose();
  }

  webSocketError(): void {
    this.host.webSocketError();
  }
}
