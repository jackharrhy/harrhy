import { DurableObject } from "cloudflare:workers";
import * as Y from "yjs";
import type { PdsSession } from "@harrhy/atproto";
import {
  decodeBinaryFrame,
  encodeBinaryFrame,
  OrbitAuthError,
  SchemaSpaceRuntime,
  type DurableSqlStorage,
  type SchemaSpaceClientMessage,
  type SchemaSpacePeerSink,
  type SchemaSpaceServerMessage,
  type SpaceRole,
} from "@harrhy/orbit";
import {
  SiteSpace,
  type SiteAssetRow,
  type SitePageRow,
} from "@harrhy/teacms/site-space";
import {
  devDidForShortName,
  getLocalDomain,
  getOperatorDid,
  makePdsBridge,
  type HubEnv,
} from "../env.ts";

interface YjsPageRoom {
  doc: Y.Doc;
  hasState: boolean;
  sockets: Set<WebSocket>;
  awarenessBySocket: Map<WebSocket, Uint8Array>;
}

/**
 * One TeaCMS Site = one SQLite Durable Object running `SchemaSpaceRuntime(SiteSpace)`.
 * Owns `site_pages` (public + private), `site_assets` (R2 metadata), `site_settings`
 * (quota, chrome), `_orbit_members` / `_orbit_invites` DID ACLs, and per-page Yjs
 * CRDT rooms multiplexed over the same WebSocket.
 */
export class SiteSpaceCell extends DurableObject<HubEnv> {
  private readonly runtime: SchemaSpaceRuntime<
    typeof SiteSpace.views,
    typeof SiteSpace.methods
  >;
  private readonly socketSinks = new Map<WebSocket, SchemaSpacePeerSink>();
  private readonly socketSessions = new Map<WebSocket, PdsSession>();
  private readonly yjsRooms = new Map<string, YjsPageRoom>();
  private readonly socketYjsRoute = new Map<WebSocket, string>();

  constructor(ctx: DurableObjectState, env: HubEnv) {
    super(ctx, env);
    this.runtime = new SchemaSpaceRuntime(
      ctx.storage.sql as unknown as DurableSqlStorage,
      SiteSpace,
      { operatorDid: getOperatorDid(env) },
    );
  }

  private async ensureBootstrapped(siteId: string): Promise<void> {
    const existing = await this.runtime.getMeta();
    if (existing) return;
    const ownerDid =
      siteId === "jack"
        ? getOperatorDid(this.env)
        : devDidForShortName(siteId, getLocalDomain(this.env));
    await this.runtime.create({
      id: `site:${siteId}`,
      title: siteId,
      owner: { did: ownerDid, handle: `${siteId}.harrhy.xyz` },
    });
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;
    const siteId = url.searchParams.get("siteId") ?? "jack";
    await this.ensureBootstrapped(siteId);

    if (pathname === "/views" && request.method === "GET") {
      const [pages, assets, settings, members] = await Promise.all([
        this.runtime.readView("pages") as Promise<SitePageRow[]>,
        this.runtime.readView("assets") as Promise<SiteAssetRow[]>,
        this.runtime.readView("settings") as Promise<Record<string, string>>,
        this.runtime.listMembers(),
      ]);
      return Response.json({ pages, assets, settings, members });
    }

    if (pathname === "/member" && request.method === "GET") {
      const did = url.searchParams.get("did") ?? "";
      const member = await this.runtime.getMember(did);
      return Response.json({ member });
    }

    if (pathname === "/rpc" && request.method === "POST") {
      const body = (await request.json()) as {
        actor: { did: string; handle: string };
        session?: PdsSession;
        method: string;
        arg?: unknown;
      };
      try {
        const pds = body.session
          ? makePdsBridge(this.env, body.session)
          : undefined;
        const result = await this.runtime.callMethod(
          body.actor,
          body.method,
          body.arg ?? {},
          pds,
        );
        return Response.json({ ok: true, result });
      } catch (err) {
        if (err instanceof OrbitAuthError) {
          return Response.json({ error: err.message }, { status: 403 });
        }
        return Response.json(
          { error: err instanceof Error ? err.message : "Site RPC failed" },
          { status: 400 },
        );
      }
    }

    if (pathname === "/invites" && request.method === "POST") {
      const body = (await request.json()) as {
        actorDid: string;
        actorHandle?: string;
        role?: SpaceRole;
      };
      try {
        const invite = await this.runtime.createInvite(
          { did: body.actorDid, handle: body.actorHandle ?? body.actorDid },
          body.role ?? "editor",
        );
        return Response.json({ invite });
      } catch (err) {
        if (err instanceof OrbitAuthError) {
          return Response.json({ error: err.message }, { status: 403 });
        }
        throw err;
      }
    }

    if (pathname === "/ws") {
      if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
        return new Response("Expected WebSocket", { status: 426 });
      }
      const sessionHeader = request.headers.get("x-orbit-session");
      if (!sessionHeader) return new Response("Unauthorized", { status: 401 });
      const session = JSON.parse(sessionHeader) as PdsSession;
      if (!(await this.runtime.getMember(session.did))) {
        return new Response("Forbidden", { status: 403 });
      }
      const peerId = url.searchParams.get("peerId") || crypto.randomUUID();
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
      server.accept();

      const sink: SchemaSpacePeerSink = {
        did: session.did,
        handle: session.handle,
        peerId,
        send(message: SchemaSpaceServerMessage) {
          if (server.readyState === WebSocket.OPEN) {
            server.send(JSON.stringify(message));
          }
        },
      };
      this.socketSinks.set(server, sink);
      this.socketSessions.set(server, session);
      await this.runtime.attachPeer(sink);

      server.addEventListener("message", (event) => {
        if (typeof event.data !== "string") {
          if (event.data instanceof Blob) {
            void event.data
              .arrayBuffer()
              .then((buf) => this.handleBinaryMessage(server, buf));
          } else {
            this.handleBinaryMessage(server, event.data);
          }
          return;
        }
        void this.handleWsMessage(server, event.data);
      });
      server.addEventListener("close", () => this.cleanupSocket(server));
      server.addEventListener("error", () => this.cleanupSocket(server));

      return new Response(null, { status: 101, webSocket: client });
    }

    return new Response("Not found", { status: 404 });
  }

  private async handleWsMessage(ws: WebSocket, raw: string): Promise<void> {
    const sink = this.socketSinks.get(ws);
    const session = this.socketSessions.get(ws);
    if (!sink || !session) return;
    let msg: SchemaSpaceClientMessage;
    try {
      msg = JSON.parse(raw) as SchemaSpaceClientMessage;
    } catch {
      return;
    }
    const pds = makePdsBridge(this.env, session);
    await this.runtime.handleClientMessage(sink, msg, pds);
  }

  private getOrCreateYjsRoom(routeId: string): YjsPageRoom {
    let room = this.yjsRooms.get(routeId);
    if (!room) {
      room = {
        doc: new Y.Doc(),
        hasState: false,
        sockets: new Set(),
        awarenessBySocket: new Map(),
      };
      this.yjsRooms.set(routeId, room);
    }
    return room;
  }

  private leaveYjsRoom(ws: WebSocket): void {
    const prevRoute = this.socketYjsRoute.get(ws);
    if (!prevRoute) return;
    this.socketYjsRoute.delete(ws);
    const room = this.yjsRooms.get(prevRoute);
    if (!room) return;
    room.sockets.delete(ws);
    room.awarenessBySocket.delete(ws);
    if (room.sockets.size === 0) {
      room.doc.destroy();
      this.yjsRooms.delete(prevRoute);
    }
  }

  private handleBinaryMessage(ws: WebSocket, raw: unknown): void {
    const frame = decodeBinaryFrame(raw);
    if (!frame) return;
    const { channel, payload } = frame;

    if (channel.startsWith("yjs:join:")) {
      const routeId = channel.slice("yjs:join:".length);
      if (!routeId) return;
      this.leaveYjsRoom(ws);
      const room = this.getOrCreateYjsRoom(routeId);
      room.sockets.add(ws);
      this.socketYjsRoute.set(ws, routeId);
      const syncPayload = room.hasState
        ? Y.encodeStateAsUpdate(room.doc)
        : new Uint8Array(0);
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(encodeBinaryFrame(`yjs:sync:${routeId}`, syncPayload));
        for (const [peerWs, awPayload] of room.awarenessBySocket) {
          if (peerWs === ws) continue;
          ws.send(encodeBinaryFrame(`yjs:aw:${routeId}`, awPayload));
        }
      }
      return;
    }

    if (channel.startsWith("yjs:update:")) {
      const routeId = channel.slice("yjs:update:".length);
      const room = this.yjsRooms.get(routeId);
      if (!room || payload.length === 0) return;
      try {
        Y.applyUpdate(room.doc, payload);
        if (room.doc.getXmlFragment("prosemirror").length > 0) {
          room.hasState = true;
        }
      } catch {
        return;
      }
      const out = encodeBinaryFrame(channel, payload);
      for (const peerWs of room.sockets) {
        if (peerWs === ws || peerWs.readyState !== WebSocket.OPEN) continue;
        peerWs.send(out);
      }
      return;
    }

    if (channel.startsWith("yjs:aw:")) {
      const routeId = channel.slice("yjs:aw:".length);
      const room = this.yjsRooms.get(routeId);
      if (!room) return;
      room.awarenessBySocket.set(ws, payload);
      const out = encodeBinaryFrame(channel, payload);
      for (const peerWs of room.sockets) {
        if (peerWs === ws || peerWs.readyState !== WebSocket.OPEN) continue;
        peerWs.send(out);
      }
    }
  }

  private cleanupSocket(ws: WebSocket): void {
    this.leaveYjsRoom(ws);
    const sink = this.socketSinks.get(ws);
    if (sink) {
      this.runtime.detachPeer(sink);
      this.socketSinks.delete(ws);
    }
    this.socketSessions.delete(ws);
  }
}
