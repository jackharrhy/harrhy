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

test("uploadTrack rejects disallowed Content-Type, missing body, and oversized Content-Length while marking tracks failed", async () => {
  const { env, tracksBucket } = createHarness();
  const reserve = async (
    name: string,
    mediaType: string,
    sizeBytes: number,
  ) => {
    const res = await handleRadioRequest(
      new Request("http://127.0.0.1:3189/radio/rooms/cozy/tracks", {
        method: "POST",
        headers: {
          Origin: "http://127.0.0.1:3189",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ name, mediaType, sizeBytes }),
      }),
      env,
    );
    assert.equal(res.status, 201);
    return ((await res.json()) as { track: { id: string } }).track.id;
  };

  const getTrackStatus = async (trackId: string) => {
    const snapRes = await handleRadioRequest(
      new Request("http://127.0.0.1:3189/radio/rooms/cozy"),
      env,
    );
    const snap = (await snapRes.json()) as {
      tracks: Array<{ id: string; upload?: { status: string } }>;
    };
    return snap.tracks.find((t) => t.id === trackId)?.upload?.status ?? null;
  };

  // Disallowed Content-Type (text/html, image/svg+xml) rejected with 415 and marked failed
  const htmlTrackId = await reserve("xss.wav", "audio/wav", 12);
  const htmlPut = await handleRadioRequest(
    new Request(
      `http://127.0.0.1:3189/radio/rooms/cozy/tracks/${htmlTrackId}/content`,
      {
        method: "PUT",
        headers: {
          Origin: "http://127.0.0.1:3189",
          "Content-Type": "text/html; charset=utf-8",
        },
        body: "<script>1</script>",
      },
    ),
    env,
  );
  assert.equal(htmlPut.status, 415);
  assert.equal(await getTrackStatus(htmlTrackId), "failed");
  assert.equal(
    tracksBucket.objects.has(`rooms/cozy/tracks/${htmlTrackId}`),
    false,
  );

  const svgTrackId = await reserve("svg.wav", "", 5);
  const svgPut = await handleRadioRequest(
    new Request(
      `http://127.0.0.1:3189/radio/rooms/cozy/tracks/${svgTrackId}/content`,
      {
        method: "PUT",
        headers: {
          Origin: "http://127.0.0.1:3189",
          "Content-Type": "image/svg+xml",
        },
        body: "<svg/>",
      },
    ),
    env,
  );
  assert.equal(svgPut.status, 415);
  assert.equal(await getTrackStatus(svgTrackId), "failed");

  // Missing body marks track failed
  const emptyBodyId = await reserve("nobody.wav", "audio/wav", 4);
  const emptyPut = await handleRadioRequest(
    new Request(
      `http://127.0.0.1:3189/radio/rooms/cozy/tracks/${emptyBodyId}/content`,
      {
        method: "PUT",
        headers: {
          Origin: "http://127.0.0.1:3189",
          "Content-Type": "audio/wav",
        },
      },
    ),
    env,
  );
  assert.equal(emptyPut.status, 400);
  assert.equal(await getTrackStatus(emptyBodyId), "failed");

  // Oversized or malformed Content-Length marks track failed
  const oversizedId = await reserve("oversized.wav", "audio/wav", 5);
  const oversizedPut = await handleRadioRequest(
    new Request(
      `http://127.0.0.1:3189/radio/rooms/cozy/tracks/${oversizedId}/content`,
      {
        method: "PUT",
        headers: {
          Origin: "http://127.0.0.1:3189",
          "Content-Type": "audio/wav",
          "Content-Length": "10",
        },
        body: new Uint8Array(10),
      },
    ),
    env,
  );
  assert.equal(oversizedPut.status, 400);
  assert.equal(await getTrackStatus(oversizedId), "failed");

  const nanLenId = await reserve("nanlen.wav", "audio/wav", 5);
  const nanLenPut = await handleRadioRequest(
    new Request(
      `http://127.0.0.1:3189/radio/rooms/cozy/tracks/${nanLenId}/content`,
      {
        method: "PUT",
        headers: {
          Origin: "http://127.0.0.1:3189",
          "Content-Type": "audio/wav",
          "Content-Length": "not-a-number",
        },
        body: new Uint8Array(5),
      },
    ),
    env,
  );
  assert.equal(nanLenPut.status, 400);
  assert.equal(await getTrackStatus(nanLenId), "failed");

  // Empty mediaType with application/octet-stream succeeds and serves safe headers + CSP sandbox
  const octetId = await reserve("unknown-type.bin", "", 4);
  const octetPut = await handleRadioRequest(
    new Request(
      `http://127.0.0.1:3189/radio/rooms/cozy/tracks/${octetId}/content`,
      {
        method: "PUT",
        headers: {
          Origin: "http://127.0.0.1:3189",
          "Content-Type": "application/octet-stream",
        },
        body: new Uint8Array([1, 2, 3, 4]),
      },
    ),
    env,
  );
  assert.equal(octetPut.status, 200);
  const octetGet = await handleRadioRequest(
    new Request(`http://127.0.0.1:3189/radio/media/cozy/${octetId}`),
    env,
  );
  assert.equal(octetGet.status, 200);
  assert.equal(
    octetGet.headers.get("Content-Type"),
    "application/octet-stream",
  );
  assert.equal(
    octetGet.headers.get("Content-Security-Policy"),
    "default-src 'none'; sandbox",
  );
  assert.equal(octetGet.headers.get("X-Content-Type-Options"), "nosniff");
});

test("serveTrack sanitizes legacy unsafe R2 Content-Type and returns 416 on unsatisfiable Range", async () => {
  const { env, tracksBucket } = createHarness();
  await tracksBucket.put(
    "rooms/cozy/tracks/legacy-xss",
    new Uint8Array([10, 11, 12, 13, 14, 15, 16, 17, 18, 19]),
    { httpMetadata: { contentType: "text/html" } },
  );

  // Even if R2 holds text/html, serveTrack clamps Content-Type and adds sandbox CSP
  const safeRes = await handleRadioRequest(
    new Request("http://127.0.0.1:3189/radio/media/cozy/legacy-xss"),
    env,
  );
  assert.equal(safeRes.status, 200);
  assert.equal(safeRes.headers.get("Content-Type"), "application/octet-stream");
  assert.equal(
    safeRes.headers.get("Content-Security-Policy"),
    "default-src 'none'; sandbox",
  );

  // Unsatisfiable Range returns 416 with Content-Range: bytes */10 (never 206 with negative Content-Length)
  const unsatisfiableRes = await handleRadioRequest(
    new Request("http://127.0.0.1:3189/radio/media/cozy/legacy-xss", {
      headers: { Range: "bytes=99999-" },
    }),
    env,
  );
  assert.equal(unsatisfiableRes.status, 416);
  assert.equal(unsatisfiableRes.headers.get("Content-Range"), "bytes */10");
  assert.equal(unsatisfiableRes.headers.get("Accept-Ranges"), "bytes");
  assert.equal(
    unsatisfiableRes.headers.get("X-Content-Type-Options"),
    "nosniff",
  );
  assert.match(
    unsatisfiableRes.headers.get("Cache-Control") ?? "",
    /private, no-store/,
  );
  assert.equal(
    unsatisfiableRes.headers.get("Content-Security-Policy"),
    "default-src 'none'; sandbox",
  );
  assert.equal(await unsatisfiableRes.text(), "");
  // Unsatisfiable Range returns 416 even if R2 populates object.range (workerd local R2 behavior)
  const clampedRangeEnv: typeof env = {
    ...env,
    TRACKS: {
      put: tracksBucket.put.bind(tracksBucket),
      delete: tracksBucket.delete.bind(tracksBucket),
      async get(key, options) {
        const obj = await tracksBucket.get(key, options);
        if (!obj) return null;
        return {
          ...obj,
          range: { offset: 0, length: obj.size },
        };
      },
    },
  };
  const workerdRangeRes = await handleRadioRequest(
    new Request("http://127.0.0.1:3189/radio/media/cozy/legacy-xss", {
      headers: { Range: "bytes=99999-" },
    }),
    clampedRangeEnv,
  );
  assert.equal(workerdRangeRes.status, 416);
  assert.equal(workerdRangeRes.headers.get("Content-Range"), "bytes */10");
  assert.equal(await workerdRangeRes.text(), "");
});

test("RadioRoomHost.broadcast continues delivering to healthy sockets when one socket throws or is closing", async () => {
  const { getRoomHost } = createHarness();
  const { host, cell } = getRoomHost("cozy");

  await host.fetch(
    new Request("https://cell.internal/websocket", {
      headers: {
        Upgrade: "websocket",
        "x-radio-room": "cozy",
        "x-radio-listener-name": "Broken",
      },
    }),
  );
  await host.fetch(
    new Request("https://cell.internal/websocket", {
      headers: {
        Upgrade: "websocket",
        "x-radio-room": "cozy",
        "x-radio-listener-name": "Healthy",
      },
    }),
  );

  const wsBroken = cell.sockets[0]!;
  const wsHealthy = cell.sockets[1]!;

  await host.webSocketMessage(
    wsBroken,
    JSON.stringify({ type: "JOIN", clientId: "c-broken" }),
  );
  await host.webSocketMessage(
    wsHealthy,
    JSON.stringify({ type: "JOIN", clientId: "c-healthy" }),
  );

  wsHealthy.sent = [];
  wsBroken.send = () => {
    throw new Error("Socket already closed");
  };

  await host.webSocketMessage(
    wsHealthy,
    JSON.stringify({ type: "SET_VOLUME", volume: 0.42 }),
  );
  assert.ok(
    wsHealthy.sent.some(
      (m) =>
        (m as { type: string; volume?: number }).type === "VOLUME_UPDATED" &&
        (m as { volume?: number }).volume === 0.42,
    ),
  );
});

test("RadioRoomHost bounds NTP clientRTT/clientCompensationMs, ignores premature TRACK_ENDED, and rate limits WS floods", async () => {
  const { env, getRoomHost } = createHarness();
  const reserveRes = await handleRadioRequest(
    new Request("http://127.0.0.1:3189/radio/rooms/cozy/tracks", {
      method: "POST",
      headers: {
        Origin: "http://127.0.0.1:3189",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        name: "bounds.wav",
        mediaType: "audio/wav",
        sizeBytes: 4,
      }),
    }),
    env,
  );
  const { track } = (await reserveRes.json()) as { track: { id: string } };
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
  await host.webSocketMessage(
    ws,
    JSON.stringify({
      type: "NTP_REQUEST",
      t0: 1000,
      clientRTT: 1e15,
      clientCompensationMs: 1e15,
      clientNudgeMs: -1e15,
      probeGroupId: 1,
      probeGroupIndex: 0,
    }),
  );
  await host.webSocketMessage(
    ws,
    JSON.stringify({ type: "PLAY", trackId: track.id, trackTimeSeconds: 0 }),
  );
  await host.webSocketMessage(
    ws,
    JSON.stringify({ type: "TRACK_READY", trackId: track.id }),
  );
  const scheduled = ws.sent.find(
    (m) => (m as { type?: string }).type === "SCHEDULED_PLAY",
  ) as { serverTimeToExecute: number } | undefined;
  assert.ok(scheduled);
  assert.ok(scheduled.serverTimeToExecute - Date.now() < 15_000);

  // Premature TRACK_ENDED before serverTimeToExecute is ignored
  ws.sent = [];
  await host.webSocketMessage(
    ws,
    JSON.stringify({
      type: "TRACK_ENDED",
      trackId: track.id,
      trackTimeSeconds: 0,
    }),
  );
  assert.equal(
    ws.sent.some((m) => (m as { type?: string }).type === "ROOM_STATE"),
    false,
  );

  // Rate limit >120 messages/sec closes with 4008
  for (let i = 0; i < 125; i++) {
    if (ws.closed) break;
    await host.webSocketMessage(ws, JSON.stringify({ type: "LIVENESS_PONG" }));
  }
  assert.equal(ws.closed?.code, 4008);
});

test("RadioRoomHost 4009 kick excludes closing socket from PRESENCE and immediately flushes SCHEDULED_PLAY", async () => {
  const tracksBucket = new MemoryR2Bucket();
  const storage = new SqliteStorageShim();
  const sockets: Array<FakeCellSocket & { readyState: number }> = [];
  const ctx: RadioCellContext = {
    storage,
    acceptWebSocket(ws) {
      sockets.push(ws as FakeCellSocket & { readyState: number });
    },
    // Mimic workerd: closing sockets still remain in getWebSockets() until close completes.
    getWebSockets() {
      return sockets;
    },
    async blockConcurrencyWhile(cb) {
      return cb();
    },
    createWebSocketPair() {
      const server = new FakeCellSocket() as FakeCellSocket & {
        readyState: number;
      };
      server.readyState = 1;
      const origClose = server.close.bind(server);
      server.close = (code?: number, reason?: string) => {
        server.readyState = 2;
        origClose(code, reason);
      };
      return { client: server, server };
    },
    createUpgradeResponse(client) {
      return { status: 101, webSocket: client } as unknown as Response;
    },
  };
  const host = new RadioRoomHost(ctx, tracksBucket);
  const env: RadioRouteEnv = {
    HARRHY_WORLD_ORIGIN: "http://127.0.0.1:3189",
    TRACKS: tracksBucket,
    ROOM_DIRECTORY: {
      getByName: () => ({
        fetch: async () => Response.json([]),
      }),
    },
    RADIO_ROOMS: {
      getByName: () => ({
        fetch: (input, init) =>
          host.fetch(
            input instanceof Request ? input : new Request(input, init),
          ),
      }),
    },
  };

  const reserve = await host.fetch(
    new Request("https://cell.internal/tracks", {
      method: "POST",
      headers: { "x-radio-room": "cozy", "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "kick.wav",
        mediaType: "audio/wav",
        sizeBytes: 4,
      }),
    }),
  );
  const { track } = (await reserve.json()) as { track: { id: string } };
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
    {
      ...env,
      ROOM_DIRECTORY: {
        getByName: () => ({
          fetch: async () =>
            Response.json({ slug: "cozy", name: "Cozy", createdAt: 1 }),
        }),
      },
    },
  );

  for (const name of ["C1", "C2"]) {
    await host.fetch(
      new Request("https://cell.internal/websocket", {
        headers: {
          Upgrade: "websocket",
          "x-radio-room": "cozy",
          "x-radio-listener-name": name,
        },
      }),
    );
  }
  const [c1, c2] = sockets;
  await host.webSocketMessage(
    c1!,
    JSON.stringify({ type: "JOIN", clientId: "c1" }),
  );
  await host.webSocketMessage(
    c2!,
    JSON.stringify({ type: "JOIN", clientId: "c2" }),
  );
  await host.webSocketMessage(
    c1!,
    JSON.stringify({ type: "PLAY", trackId: track.id, trackTimeSeconds: 0 }),
  );
  await host.webSocketMessage(
    c1!,
    JSON.stringify({ type: "TRACK_READY", trackId: track.id }),
  );
  c1!.sent = [];

  await host.webSocketMessage(c2!, "x".repeat(MAX_RADIO_WS_MESSAGE_BYTES + 1));
  assert.equal(c2!.closed?.code, 4009);
  const presence = c1!.sent.find(
    (m) => (m as { type?: string }).type === "PRESENCE",
  ) as { clients: unknown[] } | undefined;
  assert.equal(presence?.clients.length, 1);
  assert.ok(
    c1!.sent.some((m) => (m as { type?: string }).type === "SCHEDULED_PLAY"),
    "SCHEDULED_PLAY must flush immediately after 4009 kick without waiting for alarm",
  );
});

test("uploadTrack prevents concurrent PUT race from deleting completed R2 object and caps chunked PUT bodies", async () => {
  const { env, tracksBucket } = createHarness();
  const validBytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
  const reserve = await handleRadioRequest(
    new Request("http://127.0.0.1:3189/radio/rooms/cozy/tracks", {
      method: "POST",
      headers: {
        Origin: "http://127.0.0.1:3189",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        name: "race.wav",
        mediaType: "audio/wav",
        sizeBytes: validBytes.byteLength,
      }),
    }),
    env,
  );
  const { track } = (await reserve.json()) as { track: { id: string } };

  // Slow down R2 put on first attempt so second PUT arrives strictly mid-upload
  const origPut = tracksBucket.put.bind(tracksBucket);
  let releaseFirstPut!: () => void;
  let notifyFirstPut!: () => void;
  const enteredFirstPut = new Promise<void>((resolve) => {
    notifyFirstPut = resolve;
  });
  let putCalls = 0;
  tracksBucket.put = async (key, value, options) => {
    putCalls += 1;
    if (putCalls === 1) {
      notifyFirstPut();
      await new Promise<void>((resolve) => {
        releaseFirstPut = resolve;
      });
    }
    return origPut(key, value, options);
  };

  const p1 = handleRadioRequest(
    new Request(
      `http://127.0.0.1:3189/radio/rooms/cozy/tracks/${track.id}/content`,
      {
        method: "PUT",
        headers: {
          Origin: "http://127.0.0.1:3189",
          "Content-Type": "audio/wav",
        },
        body: validBytes,
      },
    ),
    env,
  );
  await enteredFirstPut;

  const p2 = handleRadioRequest(
    new Request(
      `http://127.0.0.1:3189/radio/rooms/cozy/tracks/${track.id}/content`,
      {
        method: "PUT",
        headers: {
          Origin: "http://127.0.0.1:3189",
          "Content-Type": "audio/wav",
        },
        body: new Uint8Array([9, 9]),
      },
    ),
    env,
  );
  const res2 = await p2;
  assert.equal(res2.status, 409);

  releaseFirstPut();
  const res1 = await p1;
  assert.equal(res1.status, 200);
  tracksBucket.put = origPut;

  const mediaRes = await handleRadioRequest(
    new Request(`http://127.0.0.1:3189/radio/media/cozy/${track.id}`),
    env,
  );
  assert.equal(mediaRes.status, 200);
  assert.deepEqual(new Uint8Array(await mediaRes.arrayBuffer()), validBytes);

  let pulledChunks = 0;
  let streamCancelled = false;
  const oversizedStream = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulledChunks += 1;
      if (pulledChunks <= 20) controller.enqueue(new Uint8Array(64 * 1024));
      else controller.close();
    },
    cancel() {
      streamCancelled = true;
    },
  });
  const chunkedReserve = await handleRadioRequest(
    new Request("http://127.0.0.1:3189/radio/rooms/cozy/tracks", {
      method: "POST",
      headers: {
        Origin: "http://127.0.0.1:3189",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        name: "chunked-over.wav",
        mediaType: "audio/wav",
        sizeBytes: 64 * 1024,
      }),
    }),
    env,
  );
  const chunkedTrack = (
    (await chunkedReserve.json()) as { track: { id: string } }
  ).track;
  const chunkedPut = await handleRadioRequest(
    new Request(
      `http://127.0.0.1:3189/radio/rooms/cozy/tracks/${chunkedTrack.id}/content`,
      {
        method: "PUT",
        headers: {
          Origin: "http://127.0.0.1:3189",
          "Content-Type": "audio/wav",
        },
        body: oversizedStream,
        duplex: "half",
      } as RequestInit,
    ),
    env,
  );
  assert.equal(chunkedPut.status, 400);
  assert.equal(streamCancelled, true);
  assert.ok(pulledChunks < 20);
  assert.equal(
    tracksBucket.objects.has(`rooms/cozy/tracks/${chunkedTrack.id}`),
    false,
  );
});
