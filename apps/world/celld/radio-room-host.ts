import {
  encodeServerMessage,
  MAX_CLIENT_COMPENSATION_MS,
  MAX_CLIENT_NUDGE_MS,
  MAX_CLIENT_RTT_MS,
  MIN_CLIENT_NUDGE_MS,
  parseClientMessage,
  type ClientInfo,
  type ServerMessage,
} from "../shared/radio/protocol.ts";
import {
  calculateScheduleTimeMs,
  DEFAULT_CLIENT_RTT_MS,
} from "../shared/radio/timing.ts";
import {
  normalizeTrackTitle,
  parseUploadMetadata,
  validateUploadMetadata,
} from "../shared/radio/track-metadata.ts";
import { RadioRoomStore } from "./radio-room-store.ts";
import type {
  RadioCellContext,
  RadioCellWebSocket,
  RadioR2Bucket,
} from "./radio-sql.ts";

type SocketAttachment =
  | { state: "pending"; name: string; expiresAt?: number }
  | ({ state: "joined"; expiresAt?: number } & ClientInfo);
type JoinedSocketAttachment = Extract<SocketAttachment, { state: "joined" }>;

const AUDIO_LOAD_TIMEOUT_MS = 3000;
const REJECTED_SOCKET_CLOSE_CODE = 4008;
const MAX_RADIO_WS_MESSAGES_PER_SEC = 120;
const UPLOAD_LEASE_MS = 5 * 60_000;
export const MAX_RADIO_WS_MESSAGE_BYTES = 16 * 1024;
const encoder = new TextEncoder();

export class RadioRoomHost {
  private store: RadioRoomStore;
  private ctx: RadioCellContext;
  private tracksBucket: Pick<RadioR2Bucket, "delete">;
  private rates = new WeakMap<
    RadioCellWebSocket,
    { rateStart: number; messages: number }
  >();
  private activeUploads = new Map<
    string,
    { attemptId: string; expiresAt: number }
  >();

  constructor(
    ctx: RadioCellContext,
    tracksBucket: Pick<RadioR2Bucket, "delete">,
  ) {
    this.ctx = ctx;
    this.tracksBucket = tracksBucket;
    this.store = new RadioRoomStore(ctx.storage);
    void ctx.blockConcurrencyWhile(async () => this.store.initialize());
  }

  async fetch(request: Request): Promise<Response> {
    const roomSlug = request.headers.get("x-radio-room");
    if (!roomSlug) return new Response("Missing room", { status: 400 });
    this.store.ensureRoom(roomSlug);

    const url = new URL(request.url);
    if (url.pathname === "/websocket") return this.acceptSocket(request);
    if (request.method === "GET" && url.pathname === "/snapshot") {
      return Response.json(this.store.snapshot(this.clients()), {
        headers: { "Cache-Control": "no-store" },
      });
    }
    if (request.method === "POST" && url.pathname === "/tracks") {
      return this.reserveTrack(request);
    }
    return this.trackUploadRequest(request, url.pathname);
  }

  alarm(): void {
    this.flushPendingPlay();
  }

  async webSocketMessage(
    socket: RadioCellWebSocket,
    raw: string | ArrayBuffer,
  ): Promise<void> {
    const size =
      typeof raw === "string"
        ? raw.length > MAX_RADIO_WS_MESSAGE_BYTES
          ? raw.length
          : encoder.encode(raw).byteLength
        : raw.byteLength;
    if (size > MAX_RADIO_WS_MESSAGE_BYTES) {
      socket.serializeAttachment(null);
      socket.close(4009, "Message too large");
      this.connectionLeft();
      return;
    }

    const nowMs = Date.now();
    let rate = this.rates.get(socket);
    if (!rate || nowMs - rate.rateStart >= 1000) {
      rate = { rateStart: nowMs, messages: 0 };
      this.rates.set(socket, rate);
    }
    if (++rate.messages > MAX_RADIO_WS_MESSAGES_PER_SEC) {
      socket.serializeAttachment(null);
      socket.close(REJECTED_SOCKET_CLOSE_CODE, "Rate limit exceeded");
      this.connectionLeft();
      return;
    }

    const attachment =
      socket.deserializeAttachment() as SocketAttachment | null;
    if (attachment?.expiresAt && attachment.expiresAt <= Date.now()) {
      socket.serializeAttachment(null);
      socket.close(REJECTED_SOCKET_CLOSE_CODE, "Session expired");
      this.connectionLeft();
      return;
    }
    const message = parseSocketMessage(raw);
    if (!message) {
      this.send(socket, { type: "ERROR", message: "Invalid message" });
      return;
    }
    if (message.type === "JOIN") {
      this.join(socket, message.clientId);
      return;
    }

    const client = attachment;
    if (!client || client.state !== "joined") {
      this.send(socket, {
        type: "ERROR",
        message: "Join before sending commands",
      });
      return;
    }
    client.lastSeenAt = Date.now();

    if (message.type === "NTP_REQUEST") {
      this.processClockProbe(socket, client, message);
      return;
    }

    switch (message.type) {
      case "TRACK_READY":
        this.markTrackReady(client.clientId, message.trackId);
        break;
      case "PLAY":
        await this.requestPlay(
          socket,
          message.trackId,
          message.trackTimeSeconds,
        );
        break;
      case "PAUSE":
        this.requestPause(message.trackId, message.trackTimeSeconds);
        break;
      case "SET_VOLUME":
        this.broadcast({
          type: "VOLUME_UPDATED",
          volume: this.store.setVolume(message.volume),
        });
        break;
      case "REMOVE_TRACK":
        await this.removeTrack(message.trackId);
        break;
      case "RENAME_TRACK":
        this.renameTrack(socket, message.trackId, message.title);
        break;
      case "TRACK_ENDED":
        await this.trackEnded(
          socket,
          message.trackId,
          message.trackTimeSeconds,
        );
        break;
      case "REORDER_TRACKS":
        if (this.store.reorderTracks(message.trackIds)) this.broadcastQueue();
        break;
      case "LIVENESS_PONG":
        socket.serializeAttachment(client);
        break;
    }
  }

  webSocketClose(): void {
    this.connectionLeft();
  }

  webSocketError(): void {
    this.connectionLeft();
  }

  private trackUploadRequest(request: Request, pathname: string): Response {
    const match = /^\/tracks\/([^/]+)\/(upload|complete|failed)$/.exec(
      pathname,
    );
    if (!match) return new Response("Not Found", { status: 404 });
    const trackId = decodeURIComponent(match[1]!);

    if (request.method === "GET" && match[2] === "upload") {
      const now = Date.now();
      const existingLease = this.activeUploads.get(trackId);
      if (existingLease && existingLease.expiresAt > now) {
        return Response.json(
          { error: "Upload already in progress" },
          { status: 409 },
        );
      }
      if (existingLease) this.activeUploads.delete(trackId);
      const track = this.store.track(trackId);
      if (track?.upload?.status !== "uploading") {
        return Response.json(
          { error: "Upload no longer exists" },
          { status: 404 },
        );
      }
      const attemptId = crypto.randomUUID();
      this.activeUploads.set(trackId, {
        attemptId,
        expiresAt: now + UPLOAD_LEASE_MS,
      });
      return Response.json({
        track,
        objectKey: this.store.objectKey(trackId),
        attemptId,
      });
    }
    if (request.method !== "POST")
      return new Response("Method Not Allowed", { status: 405 });

    const attemptId = request.headers.get("x-upload-attempt");
    const activeLease = this.activeUploads.get(trackId);
    if (match[2] === "complete") {
      if (
        (activeLease && attemptId !== activeLease.attemptId) ||
        (attemptId && !activeLease)
      ) {
        return Response.json(
          { error: "Upload lease mismatch" },
          { status: 409 },
        );
      }
      this.activeUploads.delete(trackId);
      const track = this.store.completeUpload(trackId);
      if (!track)
        return Response.json(
          { error: "Upload no longer exists" },
          { status: 404 },
        );
      this.broadcastQueue();
      return Response.json({ track });
    }
    if (match[2] === "failed") {
      if (
        (activeLease && attemptId !== activeLease.attemptId) ||
        (attemptId && !activeLease)
      ) {
        return Response.json(
          { error: "Upload lease mismatch" },
          { status: 409 },
        );
      }
      const current = this.store.track(trackId);
      if (current?.upload?.status !== "uploading") {
        this.activeUploads.delete(trackId);
        return Response.json(
          { error: "Upload no longer exists" },
          { status: 409 },
        );
      }
      this.activeUploads.delete(trackId);
      this.store.failUpload(trackId);
      this.broadcastQueue();
      return Response.json({ ok: true });
    }
    return new Response("Not Found", { status: 404 });
  }

  private async reserveTrack(request: Request): Promise<Response> {
    const input = parseUploadMetadata(await request.json().catch(() => null));
    if (!input)
      return Response.json(
        { error: "Invalid upload metadata" },
        { status: 400 },
      );
    const error = validateUploadMetadata(input);
    if (error) return Response.json({ error }, { status: 400 });

    const track = this.store.reserveTrack(input);
    this.broadcastQueue();
    return Response.json({ track }, { status: 201 });
  }

  private acceptSocket(request: Request): Response {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected WebSocket upgrade", { status: 426 });
    }
    const name = request.headers.get("x-radio-listener-name")?.trim();
    if (!name)
      return new Response("Missing listener identity", { status: 401 });
    const rawExpiry = request.headers.get("x-radio-session-expires-at");
    const expiresAt = rawExpiry ? Number(rawExpiry) : undefined;
    if (
      rawExpiry &&
      (!Number.isSafeInteger(expiresAt) ||
        expiresAt! <= Date.now() ||
        expiresAt! > Date.now() + 3600000)
    )
      return new Response("Invalid listener session", { status: 401 });

    const pair = this.ctx.createWebSocketPair();
    this.ctx.acceptWebSocket(pair.server);
    pair.server.serializeAttachment({
      state: "pending",
      name,
      expiresAt,
    } satisfies SocketAttachment);
    return this.ctx.createUpgradeResponse(pair.client);
  }

  private join(socket: RadioCellWebSocket, clientId: string): void {
    const previous = socket.deserializeAttachment() as SocketAttachment | null;
    if (!previous) {
      this.send(socket, {
        type: "ERROR",
        message: "Missing listener identity",
      });
      socket.close(REJECTED_SOCKET_CLOSE_CODE);
      return;
    }
    for (const existing of this.ctx.getWebSockets()) {
      const info = existing.deserializeAttachment() as SocketAttachment | null;
      if (
        existing !== socket &&
        info?.state === "joined" &&
        info.clientId === clientId
      ) {
        existing.serializeAttachment(null);
        existing.close(1000);
      }
    }
    socket.serializeAttachment({
      state: "joined",
      clientId,
      name: previous.name,
      expiresAt: previous.expiresAt,
      rtt: previous.state === "joined" ? previous.rtt : 0,
      compensationMs: previous.state === "joined" ? previous.compensationMs : 0,
      nudgeMs: previous.state === "joined" ? previous.nudgeMs : 0,
      joinedAt: previous.state === "joined" ? previous.joinedAt : Date.now(),
      lastSeenAt: Date.now(),
    } satisfies SocketAttachment);
    this.send(socket, {
      type: "ROOM_STATE",
      snapshot: this.store.snapshot(this.clients()),
    });
    this.broadcastPresence();
    this.syncLateClient(socket);
  }

  private processClockProbe(
    socket: RadioCellWebSocket,
    client: JoinedSocketAttachment,
    message: Extract<
      ReturnType<typeof parseClientMessage>,
      { type: "NTP_REQUEST" }
    >,
  ): void {
    if (message.clientRTT !== undefined && message.clientRTT > 0) {
      const boundedRtt = Math.max(
        0,
        Math.min(MAX_CLIENT_RTT_MS, message.clientRTT),
      );
      client.rtt =
        client.rtt > 0 ? client.rtt * 0.8 + boundedRtt * 0.2 : boundedRtt;
    }
    if (
      message.clientCompensationMs !== undefined &&
      message.clientCompensationMs >= 0
    ) {
      client.compensationMs = Math.max(
        0,
        Math.min(MAX_CLIENT_COMPENSATION_MS, message.clientCompensationMs),
      );
    }
    if (message.clientNudgeMs !== undefined)
      client.nudgeMs = Math.max(
        MIN_CLIENT_NUDGE_MS,
        Math.min(MAX_CLIENT_NUDGE_MS, message.clientNudgeMs),
      );
    socket.serializeAttachment(client);
    const t1 = Date.now();
    this.send(socket, {
      type: "NTP_RESPONSE",
      t0: message.t0,
      t1,
      t2: Date.now(),
      probeGroupId: message.probeGroupId,
      probeGroupIndex: message.probeGroupIndex,
    });
  }

  private async requestPlay(
    socket: RadioCellWebSocket,
    trackId: string,
    trackTimeSeconds: number,
  ): Promise<void> {
    const track = this.store.track(trackId);
    if (!track || track.upload) {
      this.send(socket, {
        type: "ERROR",
        message: track ? "Track is uploading" : "Track no longer exists",
      });
      return;
    }
    const deadline = Date.now() + AUDIO_LOAD_TIMEOUT_MS;
    this.store.replacePendingPlay(trackId, trackTimeSeconds, deadline);
    await this.ctx.storage.setAlarm(deadline);
    this.broadcast({ type: "LOAD_TRACK", track });
    this.broadcastBuffering();
    this.maybeFlushPendingPlay();
  }

  private markTrackReady(clientId: string, trackId: string): void {
    const pending = this.store.pendingPlay();
    if (!pending || pending.trackId !== trackId) return;
    this.store.markReady(clientId);
    this.broadcastBuffering();
    this.maybeFlushPendingPlay();
  }

  private maybeFlushPendingPlay(): void {
    if (
      this.store.pendingPlay() &&
      this.store.readyCount() >= this.clients().length
    ) {
      this.flushPendingPlay();
    }
  }

  private flushPendingPlay(): void {
    const pending = this.store.pendingPlay();
    if (!pending) return;
    const serverTimeToExecute = this.scheduledExecutionTime();
    this.store.clearPendingPlay();
    this.store.play(
      pending.trackId,
      pending.trackTimeSeconds,
      serverTimeToExecute,
    );
    this.broadcast({
      type: "SCHEDULED_PLAY",
      trackId: pending.trackId,
      trackTimeSeconds: pending.trackTimeSeconds,
      serverTimeToExecute,
    });
  }

  private requestPause(trackId: string, trackTimeSeconds: number): void {
    if (!this.store.track(trackId)) return;
    const serverTimeToExecute = this.scheduledExecutionTime();
    this.store.pause(trackId, trackTimeSeconds, serverTimeToExecute);
    this.broadcast({
      type: "SCHEDULED_PAUSE",
      trackId,
      trackTimeSeconds: Math.max(0, trackTimeSeconds),
      serverTimeToExecute,
    });
  }

  private renameTrack(
    socket: RadioCellWebSocket,
    trackId: string,
    requestedTitle: string,
  ): void {
    const track = this.store.track(trackId);
    const title = normalizeTrackTitle(requestedTitle);
    if (!track || track.upload || !title) {
      this.send(socket, { type: "ERROR", message: "Track cannot be renamed" });
      return;
    }
    this.store.renameTrack(trackId, title);
    this.broadcastQueue();
  }

  private async removeTrack(trackId: string): Promise<void> {
    if (!this.store.track(trackId)) return;
    this.activeUploads.delete(trackId);
    await this.tracksBucket.delete(this.store.objectKey(trackId));
    this.store.removeTrack(trackId);
    this.broadcastQueue();
    this.broadcast({
      type: "ROOM_STATE",
      snapshot: this.store.snapshot(this.clients()),
    });
  }

  private async trackEnded(
    socket: RadioCellWebSocket,
    trackId: string,
    trackTimeSeconds: number,
  ): Promise<void> {
    const playback = this.store.playback();
    if (
      playback.type !== "playing" ||
      playback.trackId !== trackId ||
      this.store.pendingPlay() ||
      Date.now() < playback.serverTimeToExecute
    ) {
      return;
    }
    const playable = this.store.tracks().filter((track) => !track.upload);
    const index = playable.findIndex((track) => track.id === trackId);
    const next =
      playable.length > 1 && index >= 0
        ? playable[(index + 1) % playable.length]
        : null;
    this.store.markTrackEnded(trackTimeSeconds);
    if (next) await this.requestPlay(socket, next.id, 0);
    else
      this.broadcast({
        type: "ROOM_STATE",
        snapshot: this.store.snapshot(this.clients()),
      });
  }

  private scheduledExecutionTime(): number {
    let maxRtt = DEFAULT_CLIENT_RTT_MS;
    let maxCompensation = 0;
    for (const client of this.clients()) {
      const rtt = Number.isFinite(client.rtt)
        ? Math.max(0, Math.min(MAX_CLIENT_RTT_MS, client.rtt))
        : 0;
      const comp = Number.isFinite(client.compensationMs)
        ? Math.max(
            0,
            Math.min(MAX_CLIENT_COMPENSATION_MS, client.compensationMs),
          )
        : 0;
      maxRtt = Math.max(maxRtt, rtt);
      maxCompensation = Math.max(maxCompensation, comp);
    }
    return (
      Date.now() +
      Math.max(calculateScheduleTimeMs(maxRtt), maxCompensation + 200)
    );
  }

  private syncLateClient(socket: RadioCellWebSocket): void {
    const playback = this.store.playback();
    if (playback.type !== "playing" || !playback.trackId) return;
    const serverTimeToExecute = this.scheduledExecutionTime() + 1500;
    this.send(socket, {
      type: "SCHEDULED_PLAY",
      trackId: playback.trackId,
      trackTimeSeconds:
        playback.trackTimeSeconds +
        (serverTimeToExecute - playback.serverTimeToExecute) / 1000,
      serverTimeToExecute,
    });
  }

  private clients(): ClientInfo[] {
    return this.ctx
      .getWebSockets()
      .filter(
        (socket) =>
          socket.readyState === undefined ||
          socket.readyState === WebSocket.OPEN,
      )
      .map(
        (socket) => socket.deserializeAttachment() as SocketAttachment | null,
      )
      .filter(
        (info): info is JoinedSocketAttachment => info?.state === "joined",
      );
  }

  private connectionLeft(): void {
    this.broadcastPresence();
    this.maybeFlushPendingPlay();
  }

  private broadcastBuffering(): void {
    const pending = this.store.pendingPlay();
    if (!pending) return;
    this.broadcast({
      type: "TRACK_BUFFERING",
      trackId: pending.trackId,
      readyClientCount: this.store.readyCount(),
      totalClientCount: this.clients().length,
    });
  }

  private broadcastPresence(): void {
    this.broadcast({ type: "PRESENCE", clients: this.clients() });
  }

  private broadcastQueue(): void {
    this.broadcast({ type: "QUEUE_UPDATED", tracks: this.store.tracks() });
  }

  private broadcast(message: ServerMessage): void {
    const encoded = encodeServerMessage(message);
    for (const socket of this.ctx.getWebSockets()) {
      if (
        socket.readyState !== undefined &&
        socket.readyState !== WebSocket.OPEN
      ) {
        continue;
      }
      try {
        socket.send(encoded);
      } catch {
        // Ignore sockets that closed or errored mid-broadcast.
      }
    }
  }

  private send(socket: RadioCellWebSocket, message: ServerMessage): void {
    if (
      socket.readyState !== undefined &&
      socket.readyState !== WebSocket.OPEN
    ) {
      return;
    }
    try {
      socket.send(encodeServerMessage(message));
    } catch {
      // Ignore sockets that closed or errored before send.
    }
  }
}

function parseSocketMessage(raw: string | ArrayBuffer) {
  try {
    return parseClientMessage(
      typeof raw === "string"
        ? JSON.parse(raw)
        : JSON.parse(new TextDecoder().decode(raw)),
    );
  } catch {
    return null;
  }
}
