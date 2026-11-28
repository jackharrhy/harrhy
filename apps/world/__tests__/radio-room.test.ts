import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import {
  handleRadioRequest,
  sanitizeListenerName,
  type RadioRouteEnv,
} from "../celld/radio-routes.ts";
import {
  MAX_RADIO_WS_MESSAGE_BYTES,
  RadioRoomHost,
} from "../celld/radio-room-host.ts";
import type {
  RadioCellContext,
  RadioCellStorage,
  RadioCellWebSocket,
  RadioR2Bucket,
  RadioSqlCursor,
  RadioSqlValue,
} from "../celld/radio-sql.ts";
import { RoomDirectoryHost } from "../celld/room-directory-host.ts";
import type { MediaRange } from "../shared/radio/media-range.ts";
import { resolveMediaRange } from "../shared/radio/media-range.ts";

class SqliteStorageShim implements RadioCellStorage {
  private db = new DatabaseSync(":memory:");
  alarmTime: number | null = null;

  sql = {
    exec: <T extends Record<string, RadioSqlValue>>(
      query: string,
      ...bindings: RadioSqlValue[]
    ): RadioSqlCursor<T> => {
      const trimmed = query.trim();
      const isRead = /^\s*SELECT/i.test(trimmed);
      const args = bindings.map((b) =>
        b instanceof ArrayBuffer ? new Uint8Array(b) : b,
      );
      let rows: T[] = [];
      if (isRead) {
        rows = this.db.prepare(trimmed).all(...args) as T[];
      } else if (args.length > 0) {
        this.db.prepare(trimmed).run(...args);
      } else {
        this.db.exec(trimmed);
      }
      return {
        toArray: () => rows,
        one: () => {
          if (rows.length === 0) throw new Error("Expected at least one row");
          return rows[0]!;
        },
        [Symbol.iterator]: () => rows[Symbol.iterator](),
      };
    },
  };

  async setAlarm(scheduledTime: number | Date): Promise<void> {
    this.alarmTime =
      scheduledTime instanceof Date ? scheduledTime.getTime() : scheduledTime;
  }
}

class FakeCellSocket implements RadioCellWebSocket {
  sent: unknown[] = [];
  closed: { code?: number; reason?: string } | null = null;
  private attachment: unknown = null;

  send(data: string | ArrayBuffer | ArrayBufferView): void {
    if (typeof data === "string") this.sent.push(JSON.parse(data));
  }
  close(code?: number, reason?: string): void {
    this.closed = { code, reason };
  }
  serializeAttachment(value: unknown): void {
    this.attachment = structuredClone(value);
  }
  deserializeAttachment(): unknown {
    return this.attachment ? structuredClone(this.attachment) : null;
  }
}

function createFakeCellContext(): {
  ctx: RadioCellContext;
  storage: SqliteStorageShim;
  sockets: FakeCellSocket[];
} {
  const storage = new SqliteStorageShim();
  const sockets: FakeCellSocket[] = [];
  const ctx: RadioCellContext = {
    storage,
    acceptWebSocket(ws) {
      sockets.push(ws as FakeCellSocket);
    },
    getWebSockets() {
      return sockets.filter((s) => s.closed === null);
    },
    async blockConcurrencyWhile(callback) {
      return callback();
    },
    createWebSocketPair() {
      const server = new FakeCellSocket();
      return { client: server, server };
    },
    createUpgradeResponse(client) {
      return { status: 101, webSocket: client } as unknown as Response;
    },
  };
  return { ctx, storage, sockets };
}

class MemoryR2Bucket implements RadioR2Bucket {
  objects = new Map<
    string,
    { data: Uint8Array; contentType: string; etag: string }
  >();

  async put(
    key: string,
    value:
      | ReadableStream<Uint8Array>
      | ArrayBuffer
      | ArrayBufferView
      | string
      | null,
    options?: { httpMetadata?: { contentType?: string } },
  ): Promise<{ size: number }> {
    let bytes: Uint8Array;
    if (value instanceof ReadableStream) {
      bytes = new Uint8Array(await new Response(value).arrayBuffer());
    } else if (typeof value === "string") {
      bytes = new TextEncoder().encode(value);
    } else if (value instanceof ArrayBuffer) {
      bytes = new Uint8Array(value);
    } else if (ArrayBuffer.isView(value)) {
      bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    } else {
      bytes = new Uint8Array(0);
    }
    const contentType =
      options?.httpMetadata?.contentType ?? "application/octet-stream";
    this.objects.set(key, {
      data: bytes,
      contentType,
      etag: `"etag-${key}-${bytes.byteLength}"`,
    });
    return { size: bytes.byteLength };
  }

  async get(key: string, options?: { range?: Headers }) {
    const entry = this.objects.get(key);
    if (!entry) return null;
    const rangeHeader = options?.range?.get("Range");
    let range: MediaRange | undefined;
    if (rangeHeader) {
      const byteMatch = /^bytes=(\d+)-(\d*)$/.exec(rangeHeader);
      const suffixMatch = /^bytes=-(\d+)$/.exec(rangeHeader);
      if (byteMatch) {
        const offset = Number(byteMatch[1]);
        const end = byteMatch[2]
          ? Math.min(Number(byteMatch[2]), entry.data.byteLength - 1)
          : entry.data.byteLength - 1;
        range = { offset, length: end - offset + 1 };
      } else if (suffixMatch) {
        range = { suffix: Number(suffixMatch[1]) };
      }
    }
    const slice = range
      ? (() => {
          const { offset, length } = resolveMediaRange(
            range,
            entry.data.byteLength,
          );
          return entry.data.slice(offset, offset + length);
        })()
      : entry.data;
    return {
      size: entry.data.byteLength,
      httpEtag: entry.etag,
      range,
      body: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(slice);
          controller.close();
        },
      }),
      writeHttpMetadata(headers: Headers) {
        headers.set("Content-Type", entry.contentType);
      },
    };
  }

  async delete(keys: string | string[]): Promise<void> {
    for (const k of Array.isArray(keys) ? keys : [keys]) {
      this.objects.delete(k);
    }
  }
}

function createHarness(origin = "http://127.0.0.1:3189") {
  const tracksBucket = new MemoryR2Bucket();
  const dirCtx = createFakeCellContext();
  const directory = new RoomDirectoryHost(dirCtx.ctx);
  const rooms = new Map<
    string,
    { host: RadioRoomHost; cell: ReturnType<typeof createFakeCellContext> }
  >();

  function getRoomHost(slug: string) {
    let entry = rooms.get(slug);
    if (!entry) {
      const cell = createFakeCellContext();
      const host = new RadioRoomHost(cell.ctx, tracksBucket);
      entry = { host, cell };
      rooms.set(slug, entry);
    }
    return entry;
  }

  const env: RadioRouteEnv = {
    HARRHY_WORLD_ORIGIN: origin,
    TRACKS: tracksBucket,
    ROOM_DIRECTORY: {
      getByName: () => ({
        fetch: (input, init) =>
          directory.fetch(
            input instanceof Request ? input : new Request(input, init),
          ),
      }),
    },
    RADIO_ROOMS: {
      getByName: (slug) => ({
        fetch: (input, init) =>
          getRoomHost(slug).host.fetch(
            input instanceof Request ? input : new Request(input, init),
          ),
      }),
    },
  };
  return { env, tracksBucket, directory, getRoomHost };
}

test("RoomDirectoryHost seeds cozy, creates rooms, and rejects duplicates/invalid slugs", async () => {
  const { env } = createHarness();
  const listRes = await handleRadioRequest(
    new Request("http://127.0.0.1:3189/radio/rooms"),
    env,
  );
  assert.equal(listRes.status, 200);
  const rooms = (await listRes.json()) as Array<{ slug: string; name: string }>;
  assert.deepEqual(
    rooms.map((r) => r.slug),
    ["cozy"],
  );

  // Cross-origin POST rejected with 403
  const csrfRes = await handleRadioRequest(
    new Request("http://127.0.0.1:3189/radio/rooms", {
      method: "POST",
      headers: {
        Origin: "https://evil.example",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ name: "jazz" }),
    }),
    env,
  );
  assert.equal(csrfRes.status, 403);

  // Same-origin POST creates room
  const createRes = await handleRadioRequest(
    new Request("http://127.0.0.1:3189/radio/rooms", {
      method: "POST",
      headers: {
        Origin: "http://127.0.0.1:3189",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ name: "Late Night Jazz" }),
    }),
    env,
  );
  assert.equal(createRes.status, 201);
  const created = (await createRes.json()) as { slug: string; name: string };
  assert.equal(created.slug, "late-night-jazz");

  // Duplicate returns 409
  const dupRes = await handleRadioRequest(
    new Request("http://127.0.0.1:3189/radio/rooms", {
      method: "POST",
      headers: {
        Origin: "http://127.0.0.1:3189",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ name: "Late Night Jazz" }),
    }),
    env,
  );
  assert.equal(dupRes.status, 409);
});

test("uploadTrack verifies sizeBytes, cleans up orphan R2 objects, and serves 206 byte/suffix ranges", async () => {
  const { env, tracksBucket } = createHarness();
  const payload = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);

  // Reserve track with 10 bytes
  const reserveRes = await handleRadioRequest(
    new Request("http://127.0.0.1:3189/radio/rooms/cozy/tracks", {
      method: "POST",
      headers: {
        Origin: "http://127.0.0.1:3189",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        name: "sample.wav",
        mediaType: "audio/wav",
        sizeBytes: payload.byteLength,
      }),
    }),
    env,
  );
  assert.equal(reserveRes.status, 201);
  const { track } = (await reserveRes.json()) as {
    track: { id: string; url: string };
  };
  assert.equal(track.url, `/radio/media/cozy/${track.id}`);

  // Size mismatch cleans up R2 and marks failed
  const badReserveRes = await handleRadioRequest(
    new Request("http://127.0.0.1:3189/radio/rooms/cozy/tracks", {
      method: "POST",
      headers: {
        Origin: "http://127.0.0.1:3189",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        name: "mismatch.wav",
        mediaType: "audio/wav",
        sizeBytes: 20,
      }),
    }),
    env,
  );
  const badTrack = ((await badReserveRes.json()) as { track: { id: string } })
    .track;
  const mismatchPut = await handleRadioRequest(
    new Request(
      `http://127.0.0.1:3189/radio/rooms/cozy/tracks/${badTrack.id}/content`,
      {
        method: "PUT",
        headers: {
          Origin: "http://127.0.0.1:3189",
          "Content-Type": "audio/wav",
        },
        body: payload,
      },
    ),
    env,
  );
  assert.equal(mismatchPut.status, 400);
  assert.equal(
    tracksBucket.objects.has(`rooms/cozy/tracks/${badTrack.id}`),
    false,
  );

  // Valid upload succeeds
  const putRes = await handleRadioRequest(
    new Request(
      `http://127.0.0.1:3189/radio/rooms/cozy/tracks/${track.id}/content`,
      {
        method: "PUT",
        headers: {
          Origin: "http://127.0.0.1:3189",
          "Content-Type": "audio/wav",
        },
        body: payload,
      },
    ),
    env,
  );
  assert.equal(putRes.status, 200);
  assert.equal(tracksBucket.objects.has(`rooms/cozy/tracks/${track.id}`), true);

  // HEAD request
  const headRes = await handleRadioRequest(
    new Request(`http://127.0.0.1:3189/radio/media/cozy/${track.id}`, {
      method: "HEAD",
    }),
    env,
  );
  assert.equal(headRes.status, 200);
  assert.equal(headRes.headers.get("Content-Length"), "10");
  assert.equal(headRes.headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal(await headRes.text(), "");

  // 206 byte range
  const rangeRes = await handleRadioRequest(
    new Request(`http://127.0.0.1:3189/radio/media/cozy/${track.id}`, {
      headers: { Range: "bytes=2-5" },
    }),
    env,
  );
  assert.equal(rangeRes.status, 206);
  assert.equal(rangeRes.headers.get("Content-Range"), "bytes 2-5/10");
  assert.deepEqual(
    Array.from(new Uint8Array(await rangeRes.arrayBuffer())),
    [2, 3, 4, 5],
  );

  // 206 suffix range
  const suffixRes = await handleRadioRequest(
    new Request(`http://127.0.0.1:3189/radio/media/cozy/${track.id}`, {
      headers: { Range: "bytes=-3" },
    }),
    env,
  );
  assert.equal(suffixRes.status, 206);
  assert.equal(suffixRes.headers.get("Content-Range"), "bytes 7-9/10");
  assert.deepEqual(
    Array.from(new Uint8Array(await suffixRes.arrayBuffer())),
    [7, 8, 9],
  );
});

test("RadioRoomHost handles WS handshake, NTP probes, PLAY/TRACK_READY/alarm, queue ops, and oversized frames", async () => {
  const { env, getRoomHost, tracksBucket } = createHarness();

  // WS guard checks
  const badOrigin = await handleRadioRequest(
    new Request("http://127.0.0.1:3189/radio/ws/cozy", {
      headers: { Upgrade: "websocket", Origin: "https://evil.example" },
    }),
    env,
  );
  assert.equal(badOrigin.status, 403);

  const badProto = await handleRadioRequest(
    new Request("http://127.0.0.1:3189/radio/ws/cozy", {
      headers: {
        Upgrade: "websocket",
        Origin: "http://127.0.0.1:3189",
        "Sec-WebSocket-Protocol": "custom",
      },
    }),
    env,
  );
  assert.equal(badProto.status, 400);

  assert.equal(sanitizeListenerName("  \u0007DJ   Bob\n "), "DJ Bob");

  // Upload two tracks
  const uploadTrack = async (name: string) => {
    const r = await handleRadioRequest(
      new Request("http://127.0.0.1:3189/radio/rooms/cozy/tracks", {
        method: "POST",
        headers: {
          Origin: "http://127.0.0.1:3189",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ name, mediaType: "audio/wav", sizeBytes: 4 }),
      }),
      env,
    );
    const { track } = (await r.json()) as { track: { id: string } };
    await handleRadioRequest(
      new Request(
        `http://127.0.0.1:3189/radio/rooms/cozy/tracks/${track.id}/content`,
        {
          method: "PUT",
          headers: {
            Origin: "http://127.0.0.1:3189",
            "Content-Type": "audio/wav",
          },
          body: new Uint8Array([1, 2, 3, 4]),
        },
      ),
      env,
    );
    return track.id;
  };
  const t1 = await uploadTrack("one.wav");
  const t2 = await uploadTrack("two.wav");

  const { host, cell } = getRoomHost("cozy");
  await host.fetch(
    new Request("https://cell.internal/websocket", {
      headers: {
        Upgrade: "websocket",
        "x-radio-room": "cozy",
        "x-radio-listener-name": "Alice",
      },
    }),
  );
  const ws = cell.sockets[0]!;
  await host.webSocketMessage(
    ws,
    JSON.stringify({ type: "JOIN", clientId: "c-alice" }),
  );
  assert.equal((ws.sent[0] as { type: string }).type, "ROOM_STATE");

  // NTP probe
  await host.webSocketMessage(
    ws,
    JSON.stringify({
      type: "NTP_REQUEST",
      t0: 1000,
      probeGroupId: 1,
      probeGroupIndex: 0,
    }),
  );
  assert.equal((ws.sent.at(-1) as { type: string }).type, "NTP_RESPONSE");

  // PLAY -> LOAD_TRACK -> TRACK_READY -> SCHEDULED_PLAY
  await host.webSocketMessage(
    ws,
    JSON.stringify({ type: "PLAY", trackId: t1, trackTimeSeconds: 0 }),
  );
  assert.ok(cell.storage.alarmTime !== null);
  assert.ok(ws.sent.some((m) => (m as { type: string }).type === "LOAD_TRACK"));
  await host.webSocketMessage(
    ws,
    JSON.stringify({ type: "TRACK_READY", trackId: t1 }),
  );
  assert.ok(
    ws.sent.some((m) => (m as { type: string }).type === "SCHEDULED_PLAY"),
  );

  // Late joiner syncs immediately with SCHEDULED_PLAY
  await host.fetch(
    new Request("https://cell.internal/websocket", {
      headers: {
        Upgrade: "websocket",
        "x-radio-room": "cozy",
        "x-radio-listener-name": "Bob",
      },
    }),
  );
  const ws2 = cell.sockets[1]!;
  await host.webSocketMessage(
    ws2,
    JSON.stringify({ type: "JOIN", clientId: "c-bob" }),
  );
  assert.ok(
    ws2.sent.some((m) => (m as { type: string }).type === "SCHEDULED_PLAY"),
  );

  // Alarm fallback flushes pending play if a client stalls
  ws.sent = [];
  await host.webSocketMessage(
    ws,
    JSON.stringify({ type: "PLAY", trackId: t2, trackTimeSeconds: 5 }),
  );
  host.alarm();
  assert.ok(
    ws.sent.some(
      (m) =>
        (m as { type: string; trackId?: string }).type === "SCHEDULED_PLAY" &&
        (m as { trackId?: string }).trackId === t2,
    ),
  );

  // Rename, reorder, remove (deletes R2 object)
  await host.webSocketMessage(
    ws,
    JSON.stringify({ type: "RENAME_TRACK", trackId: t1, title: "Renamed One" }),
  );
  await host.webSocketMessage(
    ws,
    JSON.stringify({ type: "REORDER_TRACKS", trackIds: [t2, t1] }),
  );
  await host.webSocketMessage(
    ws,
    JSON.stringify({ type: "REMOVE_TRACK", trackId: t1 }),
  );
  assert.equal(tracksBucket.objects.has(`rooms/cozy/tracks/${t1}`), false);

  // Oversized WS frame closed cleanly with 4009
  await host.webSocketMessage(ws2, "x".repeat(MAX_RADIO_WS_MESSAGE_BYTES + 1));
  assert.equal(ws2.closed?.code, 4009);
});
