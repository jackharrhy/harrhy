import { router } from "../app/router";
import { createChessTable } from "./chess-table";
import { validateChessCommand, type ChessState } from "../shared/chess-wire";
import type { AuthoredTable } from "../shared/table-placement";
import { DurableObject } from "cloudflare:workers";
import { createWorldTable } from "./world-table";
import hall from "../content/hall.bsp";
import { loadBspCollision } from "../shared/bsp-collision";
import { createRoom } from "../shared/room";
import { validatePoolCommand, type PoolState } from "../shared/pool-wire";
import {
  DEFAULT_ROOM_ID,
  getRoom,
  listRooms,
  resolveMapRoomId,
  resolveRoomId,
  type RoomId,
} from "../shared/rooms";
import {
  parseHello,
  TICK_HZ,
  TICK_MS,
  validateInput,
  type MapReady,
  type PlayerIdentity,
  type ServerMessage,
} from "../shared/protocol";

interface Env {
  ASSETS: Fetcher;
  WORLD_ROOM: DurableObjectNamespace<WorldRoomCell>;
  HARRHY_WORLD_ORIGIN?: string;
}

type Room = Awaited<ReturnType<typeof createRoom>>;
type Table =
  | Awaited<ReturnType<typeof createWorldTable>>
  | ReturnType<typeof createChessTable>;
type Peer = {
  token: string;
  subject?: string;
  displayName?: string;
  socket: WebSocket;
  rateStart: number;
  messages: number;
  lastInput: number;
};
const noStore = { "Cache-Control": "no-store" };
const encoder = new TextEncoder();
const snapshotEvery = 3;
let collision: ReturnType<typeof loadBspCollision> | undefined;

function getCollision() {
  return (collision ??= loadBspCollision(
    hall.buffer.slice(hall.byteOffset, hall.byteOffset + hall.byteLength),
  ));
}

function parseRoomRoute(pathname: string): {
  kind: "document" | "ws";
  roomId: RoomId;
} | null {
  if (pathname === "/") return { kind: "document", roomId: DEFAULT_ROOM_ID };
  if (pathname === "/room") return { kind: "ws", roomId: DEFAULT_ROOM_ID };
  if (pathname.startsWith("/rooms/")) {
    const rest = pathname.slice("/rooms/".length);
    if (!rest) return null;
    if (rest.endsWith("/ws")) {
      const roomId = resolveRoomId(rest.slice(0, -"/ws".length));
      return roomId ? { kind: "ws", roomId } : null;
    }
    if (rest.includes("/")) return null;
    const roomId = resolveRoomId(rest);
    return roomId ? { kind: "document", roomId } : null;
  }
  return null;
}

function roomFromQueryOrHeader(
  url: URL,
  headers?: Headers,
): RoomId | null | undefined {
  const headerRoom = headers?.get("x-world-room");
  if (headerRoom !== null && headerRoom !== undefined)
    return resolveRoomId(headerRoom);
  const queryRoom = url.searchParams.get("room");
  if (queryRoom !== null) return resolveRoomId(queryRoom);
  return undefined;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;
    const head = request.method === "HEAD";
    if (request.method !== "GET" && !head)
      return new Response(null, { status: 405 });
    const roomRoute = parseRoomRoute(pathname);
    if (roomRoute) {
      const origin = env.HARRHY_WORLD_ORIGIN;
      const publicUrl = origin && URL.parse(origin);
      if (
        !publicUrl ||
        !["http:", "https:"].includes(publicUrl.protocol) ||
        publicUrl.origin !== origin
      )
        return new Response("World origin is not configured", { status: 503 });
      const queryRoom = url.searchParams.get("room");
      const explicitRoom =
        queryRoom !== null ? resolveRoomId(queryRoom) : undefined;
      if (queryRoom !== null && !explicitRoom)
        return new Response(null, { status: 404 });
      const roomId = explicitRoom ?? roomRoute.roomId;
      const isWsUpgrade =
        roomRoute.kind === "ws" ||
        request.headers.get("Upgrade")?.toLowerCase() === "websocket";
      if (isWsUpgrade) {
        if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket")
          return new Response(null, {
            status: 426,
            headers: { Upgrade: "websocket" },
          });
        if (request.headers.get("Origin") !== origin)
          return new Response(null, { status: 403 });
        if (request.headers.has("Sec-WebSocket-Protocol"))
          return new Response(null, { status: 400 });
        const room = getRoom(roomId);
        if (!room.ready)
          return new Response("Room is not ready", { status: 503 });
        if (room.kind !== "bsp30")
          return new Response("Room runtime is not wired yet", { status: 503 });
        const forwardedUrl = new URL("/room", url.origin);
        forwardedUrl.search = url.search;
        forwardedUrl.searchParams.set("room", roomId);
        const forwardedHeaders = new Headers(request.headers);
        forwardedHeaders.set("x-world-room", roomId);
        return env.WORLD_ROOM.getByName(roomId).fetch(
          new Request(forwardedUrl.href, {
            method: request.method,
            headers: forwardedHeaders,
          }),
        );
      }
      // Use the browser-facing origin rather than the listener address for CSP.
      const response = await router.fetch(new Request(publicUrl.href));
      response.headers.set("Cache-Control", "private, no-store");
      return head ? new Response(null, response) : response;
    }
    if (
      pathname === "/world.css" ||
      pathname === "/lumen-license.txt" ||
      /^\/(?:assets|textures|billboard|audio|sprites|gurgur-audio)\/[a-zA-Z0-9._-]+(?:\/[a-zA-Z0-9._-]+)*$/.test(
        pathname,
      )
    ) {
      const asset = await env.ASSETS.fetch(request);
      const headers = new Headers(asset.headers);
      headers.set("X-Content-Type-Options", "nosniff");
      return new Response(head ? null : asset.body, {
        status: asset.status,
        headers,
      });
    }
    if (pathname === "/healthz") {
      const queryRoom = url.searchParams.get("room");
      const roomId =
        queryRoom === null ? DEFAULT_ROOM_ID : resolveRoomId(queryRoom);
      if (!roomId) return new Response(null, { status: 404 });
      const room = getRoom(roomId);
      const rooms = listRooms().map((entry) => ({
        id: entry.id,
        title: entry.title,
        kind: entry.kind,
        route: entry.route,
        ready: entry.ready,
      }));
      if (room.kind === "stub") {
        const stub: MapReady = {
          status: "stub",
          room: room.id,
          map: "stub",
          mapPath: room.mapPath,
          revision: null,
          rooms,
        };
        return new Response(head ? null : JSON.stringify(stub), {
          headers: { ...noStore, "Content-Type": "application/json" },
        });
      }
      if (room.kind === "bsp30") {
        const { revision } = await getCollision();
        const ready: MapReady = {
          status: "ready",
          room: room.id,
          map: "bsp",
          mapPath: room.mapPath,
          revision,
          rooms,
        };
        return new Response(head ? null : JSON.stringify(ready), {
          headers: { ...noStore, "Content-Type": "application/json" },
        });
      }
      const pending: MapReady = {
        status: "stub",
        room: room.id,
        map: "world-bundle",
        mapPath: room.mapPath,
        revision: null,
        rooms,
      };
      return new Response(head ? null : JSON.stringify(pending), {
        headers: { ...noStore, "Content-Type": "application/json" },
      });
    }
    if (pathname.startsWith("/maps/")) {
      const mapName = pathname.slice("/maps/".length);
      if (!mapName || mapName.includes("/"))
        return new Response(null, { status: 404 });
      const roomId = resolveMapRoomId(mapName);
      if (roomId !== "hall") return new Response(null, { status: 404 });
      return new Response(head ? null : hall, {
        headers: {
          ...noStore,
          "Content-Type": "application/octet-stream",
          "Content-Length": String(hall.byteLength),
          "X-Content-Type-Options": "nosniff",
        },
      });
    }
    return new Response(null, { status: 404 });
  },
} satisfies ExportedHandler<Env>;

export class WorldRoomCell extends DurableObject<Env> {
  private readonly peers = new Map<string, Peer>();
  private roomId?: RoomId;
  private room?: Promise<Room>;
  private tables = new Map<string, Table>();
  private loading?: Promise<void>;
  private pending = new Map<WebSocket, ReturnType<typeof setTimeout>>();
  private retained = new Map<
    string,
    { id: string; until: number; timer: ReturnType<typeof setTimeout> }
  >();
  private timer?: ReturnType<typeof setTimeout>;
  private deadline = 0;
  private frame = 0;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // A replacement cell cannot resume the discarded simulation.
    for (const socket of ctx.getWebSockets()) socket.close(4001, "Room reset");
  }

  private getRoomPromise(): Promise<Room> {
    return (this.room ??= getCollision().then(createRoom));
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (request.method !== "GET" || url.pathname !== "/room")
      return new Response(null, { status: 405 });
    const requestedRoom = roomFromQueryOrHeader(url, request.headers);
    if (requestedRoom === null) return new Response(null, { status: 404 });
    const roomId = requestedRoom ?? this.roomId ?? DEFAULT_ROOM_ID;
    if (this.roomId !== undefined && this.roomId !== roomId)
      return new Response("Room mismatch for cell", { status: 409 });
    this.roomId = roomId;
    if (!this.env.HARRHY_WORLD_ORIGIN)
      return new Response("World origin is not configured", { status: 503 });
    if (request.headers.get("Origin") !== this.env.HARRHY_WORLD_ORIGIN)
      return new Response(null, { status: 403 });
    const { revision, tables } = await getCollision();
    const requested = url.searchParams.getAll("revision");
    if (requested.length !== 1 || requested[0] !== revision)
      return new Response("World map revision mismatch", { status: 409 });
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket")
      return new Response(null, { status: 426 });
    if (this.pending.size >= 12)
      return new Response("Handshake capacity", { status: 503 });
    this.getRoomPromise();
    await (this.loading ??= this.loadTables(tables));
    if (this.pending.size >= 12)
      return new Response("Handshake capacity", { status: 503 });
    const { 0: client, 1: socket } = new WebSocketPair();
    this.ctx.acceptWebSocket(socket);
    this.pending.set(
      socket,
      setTimeout(() => {
        this.pending.delete(socket);
        socket.close(4003, "Hello timeout");
        this.releaseEmptyRoom();
      }, 5000),
    );
    return new Response(null, { status: 101, webSocket: client });
  }

  private async loadTables(tables: AuthoredTable[]) {
    const hosts = new Map<string, Table>();
    try {
      for (const table of tables)
        hosts.set(
          table.id,
          table.kind === "pool"
            ? await createWorldTable(table)
            : createChessTable(table),
        );
      this.tables = hosts;
    } catch (error) {
      for (const host of hosts.values())
        if (host.kind === "pool") host.dispose();
      this.loading = undefined;
      throw error;
    }
  }

  private releaseEmptyRoom() {
    if (this.peers.size || this.pending.size || this.retained.size) return;
    for (const host of this.tables.values())
      if (host.kind === "pool") host.dispose();
    this.tables.clear();
    this.loading = undefined;
  }

  private admit(
    room: Room,
    socket: WebSocket,
    identity: PlayerIdentity,
    revision: string,
  ) {
    const { resumeToken: token, subject, displayName } = identity;
    const roomId = this.roomId ?? DEFAULT_ROOM_ID;
    const now = performance.now();
    const retained = this.retained.get(token);
    if (retained && now >= retained.until) this.expire(token, false);
    const previous = [...this.peers].find(([, p]) => p.token === token);
    const reservation = this.retained.get(token);
    if (
      !previous &&
      !reservation &&
      this.peers.size + this.retained.size >= 12
    ) {
      socket.close(4012, "Room full");
      return;
    }
    const id = previous?.[0] ?? reservation?.id ?? crypto.randomUUID();
    if (previous) {
      previous[1].socket.close(4002, "Connection replaced");
      room.leave(id); // Reset motion input sequence for the new socket.
      for (const pool of this.tables.values())
        if (pool.kind === "pool") this.broadcastTable(pool.clearAim(id));
    }
    if (reservation) {
      clearTimeout(reservation.timer);
      this.retained.delete(token);
    }
    socket.serializeAttachment(id);
    room.join(id);
    this.peers.set(id, {
      token,
      subject,
      displayName,
      socket,
      rateStart: now,
      messages: 0,
      lastInput: now,
    });
    this.send(socket, {
      type: "welcome",
      id,
      room: roomId,
      revision,
      ...(subject ? { subject } : {}),
      ...(displayName ? { displayName } : {}),
    });
    for (const [peerId, peer] of this.peers) {
      if (!previous && peerId !== id)
        this.send(peer.socket, {
          type: "joined",
          id,
          ...(subject ? { subject } : {}),
          ...(displayName ? { displayName } : {}),
        });
    }
    this.send(socket, {
      type: "roster",
      ids: [...this.peers.keys()],
      players: [...this.peers.entries()].map(([peerId, peer]) => ({
        id: peerId,
        ...(peer.subject ? { subject: peer.subject } : {}),
        ...(peer.displayName ? { displayName: peer.displayName } : {}),
      })),
    });
    this.send(socket, { type: "motion", ...room.snapshot() });
    for (const pool of this.tables.values()) this.send(socket, pool.snapshot());
    if (this.timer === undefined) {
      this.deadline = now + TICK_MS;
      this.schedule(room);
    }
  }

  async webSocketMessage(socket: WebSocket, payload: string | ArrayBuffer) {
    const room = await this.getRoomPromise();
    const timer = this.pending.get(socket);
    if (timer !== undefined) {
      clearTimeout(timer);
      this.pending.delete(socket);
      const identity =
        typeof payload === "string" && payload.length <= 512
          ? parseHello(payload)
          : null;
      if (!identity) {
        socket.close(4003, "Invalid hello");
        this.releaseEmptyRoom();
        return;
      }
      this.admit(room, socket, identity, (await getCollision()).revision);
      return;
    }
    const id = socket.deserializeAttachment() as string;
    const peer = this.peers.get(id);
    if (peer?.socket !== socket) return;
    const now = performance.now();
    peer.lastInput = now;
    if (now - peer.rateStart >= 1000) {
      peer.rateStart = now;
      peer.messages = 0;
    }
    if (++peer.messages > 120) {
      socket.close(4008, "Input rate limit");
      this.leave(room, id);
      return;
    }
    const size =
      typeof payload === "string"
        ? payload.length > 512
          ? payload.length
          : encoder.encode(payload).byteLength
        : payload.byteLength;
    if (size > 512) {
      socket.close(4009, "Input too large");
      this.leave(room, id);
      return;
    }
    if (typeof payload !== "string") return;
    let value: unknown;
    try {
      value = JSON.parse(payload);
    } catch {
      return;
    }
    if (
      value &&
      typeof value === "object" &&
      "type" in value &&
      value.type === "respawn"
    ) {
      if ([...this.tables.values()].some((table) => table.hasSeat(id))) return;
      const pose = room.respawn(id);
      if (pose) {
        for (const { socket: peerSocket } of this.peers.values())
          this.send(peerSocket, { type: "respawn", pose });
      }
      return;
    }
    const input = validateInput(value);
    if (input) {
      room.input(id, input);
      return;
    }
    if (
      !value ||
      typeof value !== "object" ||
      !("tableId" in value) ||
      typeof value.tableId !== "string"
    )
      return;
    const pool = this.tables.get(value.tableId);
    if (!pool) return;
    if (pool.kind === "chess") {
      const command = validateChessCommand(value);
      if (
        command &&
        (command.type !== "chess-join" || this.canJoin(room, id, pool))
      )
        this.broadcastTable(pool.command(id, command));
      return;
    }
    const command = validatePoolCommand(value);
    if (!command) return;
    const { table } = pool;
    if (command.type === "pool-join" && !this.canJoin(room, id, pool)) return;
    const update = pool.command(id, command);
    if (command.type === "pool-shot")
      this.send(this.peers.get(id)!.socket, {
        type: "pool-shot-ack",
        tableId: table.id,
        turnToken: command.turnToken,
        accepted: update !== undefined,
      });
    this.broadcastTable(update);
  }
  private canJoin(room: Room, id: string, host: Table) {
    const pose = room.snapshot().players.find((p) => p.id === id);
    const { table } = host;
    return (
      pose &&
      Math.hypot(pose.x - table.x, pose.z - table.z) <= 3 &&
      Math.abs(pose.y - table.y) <= 1.5 &&
      ![...this.tables.values()].some(
        (other) => other !== host && other.hasSeat(id),
      )
    );
  }
  private broadcastTable(state: ChessState | PoolState | undefined) {
    if (!state) return;
    const message = JSON.stringify(state);
    for (const { socket } of this.peers.values()) {
      if (socket.readyState === WebSocket.OPEN) socket.send(message);
    }
  }

  async webSocketClose(socket: WebSocket) {
    this.disconnect(await this.getRoomPromise(), socket);
    socket.close();
  }

  async webSocketError(socket: WebSocket) {
    this.disconnect(await this.getRoomPromise(), socket);
  }

  private disconnect(room: Room, socket: WebSocket) {
    const timer = this.pending.get(socket);
    if (timer !== undefined) clearTimeout(timer);
    this.pending.delete(socket);
    const id = socket.deserializeAttachment() as string;
    if (this.peers.get(id)?.socket === socket) this.leave(room, id);
    this.releaseEmptyRoom();
  }

  private leave(room: Room, id: string) {
    const peer = this.peers.get(id);
    if (!peer) return;
    this.peers.delete(id);
    room.leave(id);
    for (const { socket } of this.peers.values())
      this.send(socket, { type: "left", id });
    if ([...this.tables.values()].some((pool) => pool.hasSeat(id))) {
      this.retained.set(peer.token, {
        id,
        until: performance.now() + 30000,
        timer: setTimeout(() => this.expire(peer.token), 30000),
      });
    }
    for (const pool of this.tables.values())
      if (pool.kind === "pool") this.broadcastTable(pool.clearAim(id));
    if (this.peers.size) return;
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
    this.releaseEmptyRoom();
  }

  private expire(token: string, release = true) {
    const reservation = this.retained.get(token);
    if (!reservation) return;
    clearTimeout(reservation.timer);
    this.retained.delete(token);
    for (const pool of this.tables.values())
      this.broadcastTable(pool.leave(reservation.id));
    if (release) this.releaseEmptyRoom();
  }
  private send(socket: WebSocket, message: ServerMessage) {
    if (socket.readyState === WebSocket.OPEN)
      socket.send(JSON.stringify(message));
  }

  private schedule(room: Room) {
    this.timer = setTimeout(
      () => this.step(room),
      Math.max(1, Math.ceil(this.deadline - performance.now())),
    );
  }

  private step(room: Room) {
    this.timer = undefined;
    const now = performance.now();
    for (const [id, peer] of this.peers) {
      if (now - peer.lastInput < 60_000) continue;
      peer.socket.close(4000, "Input idle timeout");
      this.leave(room, id);
    }
    if (!this.peers.size) return;
    // Keep phase without bursting simulation steps after a stalled turn.
    const late = Math.max(0, now - this.deadline);
    const missed = Math.floor(late / TICK_MS);
    this.deadline += (1 + missed) * TICK_MS;
    room.step();
    for (const pool of this.tables.values()) {
      if (pool.kind === "pool")
        this.broadcastTable(pool.tick(now, 1 / TICK_HZ));
      else this.broadcastTable(pool.tick(now));
    }
    const snapshotDue = ++this.frame % snapshotEvery === 0;
    if (snapshotDue) {
      const message = JSON.stringify({
        type: "motion",
        ...room.snapshot(),
      } satisfies ServerMessage);
      for (const { socket } of this.peers.values()) {
        if (socket.readyState === WebSocket.OPEN) socket.send(message);
      }
    }
    this.schedule(room);
  }
}
