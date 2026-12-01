import { router } from "../app/router";
import type { Env } from "./env";
import { RadioRoomCell } from "./radio-room-cell";
import { RoomDirectoryCell } from "./room-directory-cell";
import { WorldAssetCell } from "./world-asset-cell";
import { handleRadioRequest } from "./radio-routes";
import { handleSurfacesRequest } from "./surfaces";
import { createChessTable } from "./chess-table";
import { type ChessState } from "../shared/chess-wire";
import type { AuthoredTable } from "../shared/table-placement";
import { DurableObject } from "cloudflare:workers";
import { createWorldTable } from "./world-table";
import { dispatchRoomTableCommand } from "./table-command";
import hall from "../content/hall.bsp";
import systemsGardenBsp from "../content/systems-garden.bsp";
import surfBsp from "../content/surf.bsp";
import systemsGarden from "../content/systems-garden.bin";
import box3dWasm from "../node_modules/box3d.js/dist/box3d.wasm";
import createBox3DWorkerd from "./box3d-workerd.mjs";
import { loadBspCollision } from "../shared/bsp-collision";
import { WorldPropsRuntime } from "../shared/props";
import { createRoom } from "../shared/room";
import { type PoolState } from "../shared/pool-wire";
import { createBundleRoomRuntime, type BundleRoomRuntime } from "./bundle-room";
import { decodeWorldBundle } from "../shared/gurgur/world";
import {
  normalizeSpawnName,
  resolvePortalTransition,
  resolveRoomSpawn,
} from "../shared/portals";
import { STREET_REVISION } from "../shared/street";
import {
  createStreetRoom,
  type StreetRoomRuntime,
} from "../shared/street-room";
import {
  validateBundleInput,
  validateManipulationDrop,
  validateManipulationRequest,
  validateManipulationState,
  validateUseRequest,
} from "../shared/gurgur/wire";
import {
  DEFAULT_ROOM_ID,
  getRoom,
  listRooms,
  parseRoomRoute,
  resolveDocumentTarget,
  resolveMapRoomId,
  resolveRoomId,
  roomFromQueryOrHeader,
  type RoomId,
} from "../shared/rooms";
import {
  parseHello,
  TICK_HZ,
  TICK_MS,
  validateInput,
  type HelloIdentity,
  type MapReady,
  type ServerMessage,
} from "../shared/protocol";

export { RadioRoomCell, RoomDirectoryCell, WorldAssetCell };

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
const HELLO_TIMEOUT_MS = 5000;

type PendingAttachment = {
  kind: "pending";
  roomId: RoomId;
  expiresAt: number;
  spawn?: string;
};

type PendingEntry = {
  roomId: RoomId;
  expiresAt: number;
  spawn?: string;
  timer?: ReturnType<typeof setTimeout>;
};

function isPendingAttachment(value: unknown): value is PendingAttachment {
  return (
    typeof value === "object" &&
    value !== null &&
    "kind" in value &&
    (value as { kind?: unknown }).kind === "pending" &&
    "roomId" in value &&
    typeof (value as { roomId?: unknown }).roomId === "string" &&
    "expiresAt" in value &&
    typeof (value as { expiresAt?: unknown }).expiresAt === "number"
  );
}
const collisionCache = new Map<RoomId, ReturnType<typeof loadBspCollision>>();
let systemsGardenRevision: string | undefined;

function instantiateBox3DWasm(
  imports: WebAssembly.Imports,
  receiveInstance: (instance: WebAssembly.Instance) => void,
) {
  if (box3dWasm instanceof WebAssembly.Module) {
    void WebAssembly.instantiate(box3dWasm, imports).then((instance) => {
      receiveInstance(instance);
    });
    return;
  }
  void WebAssembly.compile(box3dWasm)
    .then((mod) => WebAssembly.instantiate(mod, imports))
    .then((instance) => {
      receiveInstance(instance);
    });
}

function getBspBytes(
  roomId: RoomId,
): ArrayBuffer | Uint8Array<ArrayBuffer> | null {
  if (roomId === "hall") return hall;
  if (roomId === "systems-garden") return systemsGardenBsp;
  if (roomId === "surf") return surfBsp;
  return null;
}

function getCollision(roomId: RoomId = DEFAULT_ROOM_ID) {
  const existing = collisionCache.get(roomId);
  if (existing) return existing;
  const raw = getBspBytes(roomId) ?? hall;
  const buffer =
    raw instanceof ArrayBuffer
      ? raw
      : raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
  const promise = loadBspCollision(buffer);
  collisionCache.set(roomId, promise);
  return promise;
}

function getBundleBytes(
  roomId: RoomId,
): ArrayBuffer | Uint8Array<ArrayBuffer> | null {
  if (roomId === "systems-garden") return systemsGarden;
  return null;
}

function getBundleRevision(roomId: RoomId): string | null {
  const bytes = getBundleBytes(roomId);
  if (!bytes) return null;
  return (systemsGardenRevision ??= decodeWorldBundle(bytes).mapRevision);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;
    if (pathname.startsWith("/radio/")) {
      return handleRadioRequest(request, env);
    }
    if (pathname.startsWith("/author/")) {
      if (!env.WORLD_ASSETS) {
        return new Response("Authoring asset store unavailable", {
          status: 503,
        });
      }
      const stub = env.WORLD_ASSETS.get(env.WORLD_ASSETS.idFromName("default"));
      return stub.fetch(request);
    }
    const head = request.method === "HEAD";
    if (request.method !== "GET" && !head)
      return new Response(null, { status: 405 });
    if (pathname.startsWith("/surfaces/")) {
      return handleSurfacesRequest(request, env);
    }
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
      const docTarget = resolveDocumentTarget(
        roomRoute.roomId,
        url.searchParams.get("room"),
      );
      if (!docTarget) return new Response(null, { status: 404 });
      const { roomId, docPath } = docTarget;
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
      const docUrl = new URL(docPath, publicUrl.origin);
      if (url.searchParams.get("renderer") === "wv") {
        docUrl.search = url.search;
      }
      const response = await router.fetch(new Request(docUrl.href));
      response.headers.set("Cache-Control", "private, no-store");
      return head ? new Response(null, response) : response;
    }
    if (
      pathname === "/lumen-license.txt" ||
      /^\/(?:assets|textures|billboard|audio|sprites|gurgur-audio|street)\/[a-zA-Z0-9._-]+(?:\/[a-zA-Z0-9._-]+)*$/.test(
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
        const { revision } = await getCollision(room.id);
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
      if (room.kind === "street") {
        const ready: MapReady = {
          status: "ready",
          room: room.id,
          map: "street",
          mapPath: room.mapPath,
          revision: STREET_REVISION,
          rooms,
        };
        return new Response(head ? null : JSON.stringify(ready), {
          headers: { ...noStore, "Content-Type": "application/json" },
        });
      }
      const revision = getBundleRevision(room.id);
      if (!revision) return new Response(null, { status: 404 });
      const ready: MapReady = {
        status: "ready",
        room: room.id,
        map: "world-bundle",
        mapPath: room.mapPath,
        revision,
        rooms,
      };
      return new Response(head ? null : JSON.stringify(ready), {
        headers: { ...noStore, "Content-Type": "application/json" },
      });
    }
    if (pathname.startsWith("/maps/")) {
      const mapName = pathname.slice("/maps/".length);
      if (!mapName || mapName.includes("/"))
        return new Response(null, { status: 404 });
      const roomId = resolveMapRoomId(mapName);
      if (!roomId) return new Response(null, { status: 404 });
      const bspBytes = getBspBytes(roomId);
      if (bspBytes && mapName.endsWith(".bsp")) {
        return new Response(head ? null : bspBytes, {
          headers: {
            ...noStore,
            "Content-Type": "application/octet-stream",
            "Content-Length": String(bspBytes.byteLength),
            "X-Content-Type-Options": "nosniff",
          },
        });
      }
      const bundleBytes = getBundleBytes(roomId);
      if (!bundleBytes) return new Response(null, { status: 404 });
      return new Response(head ? null : bundleBytes, {
        headers: {
          ...noStore,
          "Content-Type": "application/octet-stream",
          "Content-Length": String(bundleBytes.byteLength),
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
  private propsRuntime?: WorldPropsRuntime;
  private bundleRoom?: Promise<BundleRoomRuntime>;
  private streetRoom?: StreetRoomRuntime;
  private tables = new Map<string, Table>();
  private loading?: Promise<void>;
  private surfaceState: Record<
    | "4orm-cards"
    | "4orm-forum"
    | "4orm-pages"
    | "ref-wall"
    | "slides-projector",
    number
  > = {
    "4orm-cards": 0,
    "4orm-forum": 0,
    "4orm-pages": 0,
    "ref-wall": 0,
    "slides-projector": -1,
  };
  private pending = new Map<WebSocket, PendingEntry>();
  private retained = new Map<
    string,
    { id: string; until: number; timer: ReturnType<typeof setTimeout> }
  >();
  private timer?: ReturnType<typeof setTimeout>;
  private deadline = 0;
  private frame = 0;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // A replacement cell cannot resume an active simulation, but pending
    // handshake sockets survive hibernation until hello or alarm().
    for (const socket of ctx.getWebSockets()) {
      const attachment = socket.deserializeAttachment();
      if (isPendingAttachment(attachment)) {
        if (this.roomId === undefined) this.roomId = attachment.roomId;
        this.pending.set(socket, {
          roomId: attachment.roomId,
          expiresAt: attachment.expiresAt,
          ...(attachment.spawn ? { spawn: attachment.spawn } : {}),
        });
      } else {
        socket.close(4001, "Room reset");
      }
    }
  }

  private async syncPendingAlarm(): Promise<void> {
    const storage = this.ctx.storage as
      | Pick<DurableObjectStorage, "setAlarm" | "deleteAlarm">
      | undefined;
    if (!storage?.setAlarm) return;
    let nextExpiresAt: number | null = null;
    for (const entry of this.pending.values()) {
      if (nextExpiresAt === null || entry.expiresAt < nextExpiresAt) {
        nextExpiresAt = entry.expiresAt;
      }
    }
    if (nextExpiresAt !== null) {
      await storage.setAlarm(nextExpiresAt);
    } else if (storage.deleteAlarm) {
      await storage.deleteAlarm();
    }
  }

  async alarm(): Promise<void> {
    const now = Date.now();
    for (const [socket, entry] of this.pending.entries()) {
      if (entry.expiresAt > now) continue;
      if (entry.timer !== undefined) clearTimeout(entry.timer);
      this.pending.delete(socket);
      try {
        socket.close(4003, "Hello timeout");
      } catch {
        // Socket may already be closed.
      }
    }
    await this.syncPendingAlarm();
    this.releaseEmptyRoom();
  }

  private isBundleRoom() {
    return getRoom(this.roomId ?? DEFAULT_ROOM_ID).kind === "world-bundle";
  }

  private isStreetRoom() {
    return getRoom(this.roomId ?? DEFAULT_ROOM_ID).kind === "street";
  }

  private getRoomPromise(): Promise<Room> {
    const roomId = this.roomId ?? DEFAULT_ROOM_ID;
    return (this.room ??= getCollision(roomId).then((col) => {
      this.propsRuntime = new WorldPropsRuntime(roomId, col);
      return createRoom(col);
    }));
  }

  private getStreetRoom(): StreetRoomRuntime {
    return (this.streetRoom ??= createStreetRoom());
  }

  private getBundleRoomPromise(): Promise<BundleRoomRuntime> {
    const roomId = this.roomId ?? DEFAULT_ROOM_ID;
    const bytes = getBundleBytes(roomId);
    if (!bytes) throw new Error(`Missing world bundle for room ${roomId}`);
    return (this.bundleRoom ??= createBundleRoomRuntime(bytes, {
      createBox3D: createBox3DWorkerd,
      instantiateWasm: instantiateBox3DWasm,
    }));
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
    const def = getRoom(roomId);
    if (!def.ready) return new Response("Room is not ready", { status: 503 });
    if (!this.env.HARRHY_WORLD_ORIGIN)
      return new Response("World origin is not configured", { status: 503 });
    if (request.headers.get("Origin") !== this.env.HARRHY_WORLD_ORIGIN)
      return new Response(null, { status: 403 });

    let revision: string;
    let tables: AuthoredTable[] = [];
    if (def.kind === "bsp30") {
      const bsp = await getCollision(roomId);
      revision = bsp.revision;
      tables = bsp.tables;
    } else if (def.kind === "street") {
      revision = STREET_REVISION;
    } else {
      const bundleRev = getBundleRevision(roomId);
      if (!bundleRev) return new Response(null, { status: 404 });
      revision = bundleRev;
    }
    const requested = url.searchParams.getAll("revision");
    if (requested.length !== 1 || requested[0] !== revision)
      return new Response("World map revision mismatch", { status: 409 });
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket")
      return new Response(null, { status: 426 });
    if (this.pending.size >= 12)
      return new Response("Handshake capacity", { status: 503 });
    if (def.kind === "world-bundle") {
      await this.getBundleRoomPromise();
    } else if (def.kind === "street") {
      this.getStreetRoom();
    } else {
      this.getRoomPromise();
      await (this.loading ??= this.loadTables(tables));
    }
    if (this.pending.size >= 12)
      return new Response("Handshake capacity", { status: 503 });
    const { 0: client, 1: socket } = new WebSocketPair();
    this.ctx.acceptWebSocket(socket);
    const spawn = normalizeSpawnName(url.searchParams.get("spawn"));
    const expiresAt = Date.now() + HELLO_TIMEOUT_MS;
    const attachment: PendingAttachment = {
      kind: "pending",
      roomId,
      expiresAt,
      ...(spawn ? { spawn } : {}),
    };
    socket.serializeAttachment(attachment);
    const hasAlarm = Boolean(
      (this.ctx.storage as { setAlarm?: unknown } | undefined)?.setAlarm,
    );
    this.pending.set(socket, {
      roomId,
      expiresAt,
      ...(spawn ? { spawn } : {}),
      ...(!hasAlarm
        ? {
            timer: setTimeout(() => {
              this.pending.delete(socket);
              socket.close(4003, "Hello timeout");
              this.releaseEmptyRoom();
            }, HELLO_TIMEOUT_MS),
          }
        : {}),
    });
    await this.syncPendingAlarm();
    return new Response(null, { status: 101, webSocket: client });
  }

  private async loadTables(tables: AuthoredTable[]) {
    const hosts = new Map<string, Table>();
    try {
      for (const table of tables)
        hosts.set(
          table.id,
          table.kind === "pool"
            ? await createWorldTable(table, {
                createBox3D: createBox3DWorkerd,
                instantiateWasm: instantiateBox3DWasm,
              })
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
    if (this.streetRoom) {
      this.streetRoom.dispose();
      this.streetRoom = undefined;
    }
    if (this.bundleRoom) {
      const pending = this.bundleRoom;
      this.bundleRoom = undefined;
      void pending.then((runtime) => runtime.dispose()).catch(() => {});
    }
  }

  private admit(
    socket: WebSocket,
    identity: HelloIdentity,
    revision: string,
    spawnName?: string,
    bspRoom?: Room,
    bundleRoom?: BundleRoomRuntime,
    streetRoom?: StreetRoomRuntime,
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
      if (bspRoom) {
        bspRoom.leave(id); // Reset motion input sequence for the new socket.
        for (const pool of this.tables.values())
          if (pool.kind === "pool") this.broadcastTable(pool.clearAim(id));
      } else if (streetRoom) {
        streetRoom.leave(id);
      } else if (bundleRoom) {
        const left = bundleRoom.leave(id);
        for (const msg of left.manipulations) this.broadcast(msg);
        if (left.removedId) {
          this.broadcast({
            type: "bundle-lifecycle",
            protocolVersion: 7,
            worldEpoch: bundleRoom.worldEpoch,
            created: [],
            removed: [left.removedId],
          });
        }
      }
    }
    if (reservation) {
      clearTimeout(reservation.timer);
      this.retained.delete(token);
    }
    socket.serializeAttachment(id);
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
    if (bspRoom) {
      const spawnPose = resolveRoomSpawn(roomId, spawnName);
      bspRoom.join(id, spawnPose);
      this.send(socket, { type: "motion", ...bspRoom.snapshot() });
      for (const pool of this.tables.values())
        this.send(socket, pool.snapshot());
      this.send(socket, {
        type: "surface-state",
        state: { ...this.surfaceState },
      });
      if (this.propsRuntime) {
        this.send(socket, {
          type: "props",
          props: this.propsRuntime.snapshot(),
        });
      }
    } else if (streetRoom) {
      const spawnPose = resolveRoomSpawn("street", spawnName);
      streetRoom.join(id, spawnPose);
      this.send(socket, { type: "motion", ...streetRoom.snapshot() });
    } else if (bundleRoom) {
      const joined = bundleRoom.join(id, spawnName);
      this.send(socket, joined.world);
      for (const [peerId, peer] of this.peers) {
        if (peerId !== id) {
          this.send(peer.socket, {
            type: "bundle-lifecycle",
            protocolVersion: 7,
            worldEpoch: bundleRoom.worldEpoch,
            created: [joined.playerRef],
            removed: [],
          });
        }
      }
    }
    if (this.timer === undefined) {
      this.deadline = now + TICK_MS;
      this.schedule();
    }
  }

  async webSocketMessage(socket: WebSocket, payload: string | ArrayBuffer) {
    const isBundle = this.isBundleRoom();
    const isStreet = this.isStreetRoom();
    const bspRoom =
      isBundle || isStreet ? undefined : await this.getRoomPromise();
    const pendingBundle = isBundle ? this.getBundleRoomPromise() : undefined;
    const bundleRoom = pendingBundle ? await pendingBundle : undefined;
    if (isBundle && (!bundleRoom || this.bundleRoom !== pendingBundle)) return;
    const streetRoom = isStreet ? this.getStreetRoom() : undefined;
    const pendingEntry = this.pending.get(socket);
    if (pendingEntry !== undefined) {
      if (pendingEntry.timer !== undefined) clearTimeout(pendingEntry.timer);
      this.pending.delete(socket);
      await this.syncPendingAlarm();
      const identity =
        typeof payload === "string" && payload.length <= 512
          ? parseHello(payload)
          : null;
      if (!identity) {
        socket.close(4003, "Invalid hello");
        this.releaseEmptyRoom();
        return;
      }
      const revision = isBundle
        ? (getBundleRevision(this.roomId ?? DEFAULT_ROOM_ID) ?? "")
        : isStreet
          ? STREET_REVISION
          : (await getCollision()).revision;
      const spawnName = identity.spawn ?? pendingEntry.spawn;
      this.admit(
        socket,
        identity,
        revision,
        spawnName,
        bspRoom,
        bundleRoom,
        streetRoom,
      );
      return;
    }
    const attachment = socket.deserializeAttachment();
    const id = typeof attachment === "string" ? attachment : "";
    const peer = id ? this.peers.get(id) : undefined;
    if (peer?.socket !== socket) return;
    const now = performance.now();
    peer.lastInput = now;
    if (now - peer.rateStart >= 1000) {
      peer.rateStart = now;
      peer.messages = 0;
    }
    if (++peer.messages > 120) {
      socket.close(4008, "Input rate limit");
      this.leave(id);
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
      this.leave(id);
      return;
    }
    if (typeof payload !== "string") return;
    let value: unknown;
    try {
      value = JSON.parse(payload);
    } catch {
      return;
    }
    if (value && typeof value === "object" && "type" in value) {
      if (value.type === "portal-enter") {
        if ([...this.tables.values()].some((table) => table.hasSeat(id)))
          return;
        const pose = bspRoom
          ? bspRoom.snapshot().players.find((p) => p.id === id)
          : streetRoom
            ? streetRoom.getPose(id)
            : (bundleRoom?.playerPosition(id) ?? undefined);
        const transition = resolvePortalTransition({
          sourceRoom: this.roomId ?? DEFAULT_ROOM_ID,
          pose,
          portalId:
            "portalId" in value
              ? (value as { portalId?: unknown }).portalId
              : undefined,
          targetRoom:
            "targetRoom" in value
              ? (value as { targetRoom?: unknown }).targetRoom
              : undefined,
          identity: {
            ...(peer.subject ? { subject: peer.subject } : {}),
            ...(peer.displayName ? { displayName: peer.displayName } : {}),
          },
        });
        if (transition) this.send(socket, transition);
        return;
      }
      if (value.type === "prop-grab" && bspRoom && this.propsRuntime) {
        const player = bspRoom.snapshot().players.find((p) => p.id === id);
        if (player) {
          const propId =
            "propId" in value &&
            typeof (value as { propId?: unknown }).propId === "string"
              ? (value as { propId: string }).propId
              : undefined;
          if (this.propsRuntime.grabOrDrop(player, propId)) {
            this.broadcast({
              type: "props",
              props: this.propsRuntime.snapshot(),
            });
          }
        }
        return;
      }
      if (value.type === "prop-throw" && bspRoom && this.propsRuntime) {
        const player = bspRoom.snapshot().players.find((p) => p.id === id);
        if (player && this.propsRuntime.throwHeld(player)) {
          this.broadcast({
            type: "props",
            props: this.propsRuntime.snapshot(),
          });
        }
        return;
      }
      if (value.type === "surface-action") {
        const surfaceId =
          "surfaceId" in value
            ? (value as { surfaceId?: unknown }).surfaceId
            : undefined;
        const index =
          "index" in value ? (value as { index?: unknown }).index : undefined;
        if (
          typeof surfaceId === "string" &&
          Object.hasOwn(this.surfaceState, surfaceId) &&
          typeof index === "number" &&
          Number.isInteger(index) &&
          index >= -1 &&
          index <= 999
        ) {
          this.surfaceState[
            surfaceId as
              | "4orm-cards"
              | "4orm-forum"
              | "4orm-pages"
              | "ref-wall"
              | "slides-projector"
          ] = index;
          this.broadcast({
            type: "surface-state",
            state: { ...this.surfaceState },
          });
        }
        return;
      }
      if (value.type === "respawn") {
        if (bspRoom) {
          if ([...this.tables.values()].some((table) => table.hasSeat(id)))
            return;
          const pose = bspRoom.respawn(id);
          if (pose) this.broadcast({ type: "respawn", pose });
        } else if (streetRoom) {
          const pose = streetRoom.respawn(id);
          if (pose) this.broadcast({ type: "respawn", pose });
        } else if (bundleRoom) {
          const result = bundleRoom.respawn(id);
          if (result) {
            for (const msg of result.manipulations) this.broadcast(msg);
            if (result.removedId) {
              this.broadcast({
                type: "bundle-lifecycle",
                protocolVersion: 7,
                worldEpoch: bundleRoom.worldEpoch,
                created: [result.playerRef],
                removed: [result.removedId],
              });
            }
            const rejoined = bundleRoom.join(id);
            this.send(socket, rejoined.world);
          }
        }
        return;
      }
    }
    if (streetRoom) {
      const input = validateInput(value);
      if (input) streetRoom.input(id, input);
      return;
    }
    if (bundleRoom) {
      const input = validateBundleInput(value);
      if (input) {
        bundleRoom.acceptInput(id, input);
        return;
      }
      const useReq = validateUseRequest(value);
      if (useReq) {
        bundleRoom.use(id, useReq);
        return;
      }
      const manipReq = validateManipulationRequest(value);
      if (manipReq) {
        const result = bundleRoom.beginManipulation(id, manipReq);
        if (result.type === "manipulation-denied") this.send(socket, result);
        else this.broadcast(result);
        return;
      }
      const manipState = validateManipulationState(value);
      if (manipState) {
        bundleRoom.updateManipulation(id, manipState);
        return;
      }
      const manipDrop = validateManipulationDrop(value);
      if (manipDrop) {
        const result = bundleRoom.dropManipulation(id, manipDrop);
        if (result) this.broadcast(result);
      }
      return;
    }
    if (!bspRoom) return;
    const input = validateInput(value);
    if (input) {
      bspRoom.input(id, input);
      return;
    }
    const result = dispatchRoomTableCommand({
      players: bspRoom.snapshot().players,
      tables: this.tables,
      id,
      value,
    });
    if (!result) return;
    if (result.shotAck) {
      this.send(this.peers.get(id)!.socket, result.shotAck);
    }
    this.broadcastTable(result.update);
  }
  private broadcast(message: ServerMessage) {
    const raw = JSON.stringify(message);
    for (const { socket } of this.peers.values()) {
      if (socket.readyState === WebSocket.OPEN) socket.send(raw);
    }
  }
  private broadcastTable(state: ChessState | PoolState | undefined) {
    if (!state) return;
    const message = JSON.stringify(state);
    for (const { socket } of this.peers.values()) {
      if (socket.readyState === WebSocket.OPEN) socket.send(message);
    }
  }

  async webSocketClose(socket: WebSocket, code?: number, reason?: string) {
    this.disconnect(socket);
    if (socket.readyState !== WebSocket.OPEN) return;
    if (
      typeof code === "number" &&
      code !== 1005 &&
      code !== 1006 &&
      code !== 1015
    ) {
      socket.close(code, reason);
    } else {
      socket.close();
    }
  }

  async webSocketError(socket: WebSocket) {
    this.disconnect(socket);
  }

  private disconnect(socket: WebSocket) {
    const pendingEntry = this.pending.get(socket);
    if (pendingEntry !== undefined) {
      if (pendingEntry.timer !== undefined) clearTimeout(pendingEntry.timer);
      this.pending.delete(socket);
      void this.syncPendingAlarm();
    }
    const attachment = socket.deserializeAttachment();
    const id = typeof attachment === "string" ? attachment : "";
    if (id && this.peers.get(id)?.socket === socket) this.leave(id);
    this.releaseEmptyRoom();
  }

  private leave(id: string) {
    const peer = this.peers.get(id);
    if (!peer) return;
    this.peers.delete(id);
    if (this.isBundleRoom()) {
      if (this.bundleRoom) {
        void this.bundleRoom.then((bundleRoom) => {
          const left = bundleRoom.leave(id);
          for (const msg of left.manipulations) this.broadcast(msg);
          if (left.removedId) {
            this.broadcast({
              type: "bundle-lifecycle",
              protocolVersion: 7,
              worldEpoch: bundleRoom.worldEpoch,
              created: [],
              removed: [left.removedId],
            });
          }
        });
      }
    } else if (this.isStreetRoom()) {
      this.streetRoom?.leave(id);
    } else if (this.room) {
      if (this.propsRuntime?.releasePlayer(id)) {
        this.broadcast({
          type: "props",
          props: this.propsRuntime.snapshot(),
        });
      }
      void this.room.then((bspRoom) => bspRoom.leave(id));
    }
    this.broadcast({ type: "left", id });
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

  private schedule() {
    this.timer = setTimeout(
      () => void this.step(),
      Math.max(1, Math.ceil(this.deadline - performance.now())),
    );
  }

  private async step() {
    this.timer = undefined;
    const now = performance.now();
    for (const [id, peer] of this.peers) {
      if (now - peer.lastInput < 60_000) continue;
      peer.socket.close(4000, "Input idle timeout");
      this.leave(id);
    }
    if (!this.peers.size) return;
    // Keep phase without bursting simulation steps after a stalled turn.
    const late = Math.max(0, now - this.deadline);
    const missed = Math.floor(late / TICK_MS);
    this.deadline += (1 + missed) * TICK_MS;
    if (this.isBundleRoom()) {
      const pending = this.getBundleRoomPromise();
      const bundleRoom = await pending;
      if (!this.peers.size || this.bundleRoom !== pending) return;
      const { timedOutManipulations } = bundleRoom.step();
      for (const msg of timedOutManipulations) this.broadcast(msg);
      const snapshotDue = ++this.frame % snapshotEvery === 0;
      if (snapshotDue) {
        this.broadcast({
          type: "bundle-states",
          worldEpoch: bundleRoom.worldEpoch,
          serverTick: bundleRoom.serverTick,
          states: bundleRoom.snapshotStates(false),
          acks: bundleRoom.playerAcks(),
        });
      }
    } else if (this.isStreetRoom()) {
      const streetRoom = this.getStreetRoom();
      streetRoom.step();
      if (++this.frame % snapshotEvery === 0) {
        this.broadcast({
          type: "motion",
          ...streetRoom.snapshot(),
        });
      }
    } else {
      const pending = this.getRoomPromise();
      const bspRoom = await pending;
      if (!this.peers.size || this.room !== pending) return;
      bspRoom.step();
      const propsChanged = this.propsRuntime?.step(bspRoom.snapshot().players);
      for (const pool of this.tables.values()) {
        if (pool.kind === "pool")
          this.broadcastTable(pool.tick(now, 1 / TICK_HZ));
        else this.broadcastTable(pool.tick(now));
      }
      if (propsChanged && this.propsRuntime) {
        this.broadcast({
          type: "props",
          props: this.propsRuntime.snapshot(),
        });
      }
      const snapshotDue = ++this.frame % snapshotEvery === 0;
      if (snapshotDue) {
        this.broadcast({
          type: "motion",
          ...bspRoom.snapshot(),
        });
      }
    }
    this.schedule();
  }
}
