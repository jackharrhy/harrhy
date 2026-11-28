import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { after, describe, it } from "node:test";
import {
  COLLABORATION_SCHEMA_VERSION,
  collaborationEditsBetween,
  createBoxBrush,
  createSequentialIdFactory,
  createStarterDocument,
  insertBrush,
  insertEntity,
  serializeMap,
  translateBrush,
  type CollaborationOperation,
  type MapDocument,
} from "@harrhy/maps-editor/core";
import {
  parseCollaborationServerFrame,
  type CollaborationServerFrame,
} from "@harrhy/maps-protocol";
import {
  signTestRealtimeTicket,
  startWorldviewWorker,
  type WorldviewWorkerHandle,
} from "./lib/harness.ts";

let workerPromise: Promise<WorldviewWorkerHandle> | null = null;

function getWorker(): Promise<WorldviewWorkerHandle> {
  workerPromise ??= startWorldviewWorker();
  return workerPromise;
}

after(async () => {
  if (!workerPromise) return;
  const worker = await workerPromise.catch(() => null);
  await worker?.stop();
});

async function sendWebSocketUpgradeProbe(
  urlString: string,
  headers: Record<string, string> = {},
): Promise<number> {
  const url = new URL(urlString);
  const reqFn = url.protocol === "https:" ? httpsRequest : httpRequest;
  return new Promise((resolveStatus, reject) => {
    let settled = false;
    const finish = (status: number) => {
      if (settled) return;
      settled = true;
      resolveStatus(status);
    };
    const req = reqFn(
      url,
      {
        method: "GET",
        headers: {
          Connection: "Upgrade",
          Upgrade: "websocket",
          "Sec-WebSocket-Key": randomBytes(16).toString("base64"),
          "Sec-WebSocket-Version": "13",
          ...headers,
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        res.resume();
        req.destroy();
        finish(status);
      },
    );
    req.on("upgrade", (_res, socket) => {
      socket.destroy();
      finish(101);
    });
    req.setTimeout(5_000, () => {
      req.destroy(new Error(`WS upgrade probe timed out: ${urlString}`));
    });
    req.on("error", (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
    req.end();
  });
}

function uniqueMapId(prefix: string): string {
  return `${prefix}-${randomUUID().slice(0, 8)}`;
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function buildOperation(
  actorId: string,
  operationId: string,
  baseMapVersion: number,
  beforeDoc: MapDocument,
  afterDoc: MapDocument,
): CollaborationOperation {
  return {
    schemaVersion: COLLABORATION_SCHEMA_VERSION,
    operationId,
    transactionId: operationId,
    actorId,
    baseMapVersion,
    label: "E2E edit",
    edits: collaborationEditsBetween(beforeDoc, afterDoc),
  };
}

interface WsClient {
  readonly socket: WebSocket;
  readonly ready: Extract<CollaborationServerFrame, { type: "ready" }>;
  nextFrame(
    predicate?: (frame: CollaborationServerFrame) => boolean,
    timeoutMs?: number,
  ): Promise<CollaborationServerFrame>;
  waitClose(
    timeoutMs?: number,
  ): Promise<{ readonly code: number; readonly reason: string }>;
  close(): Promise<void>;
}

async function connectMapSocket(
  baseUrl: string,
  mapId: string,
  ticket: string,
): Promise<WsClient> {
  const wsOrigin = baseUrl.replace(/^http:/, "ws:").replace(/^https:/, "wss:");
  const url = `${wsOrigin}/sync/maps/${encodeURIComponent(mapId)}/live?access_token=${encodeURIComponent(ticket)}`;
  const socket = new WebSocket(url);
  const queue: CollaborationServerFrame[] = [];
  const waiters: {
    readonly predicate: (frame: CollaborationServerFrame) => boolean;
    readonly resolve: (frame: CollaborationServerFrame) => void;
    readonly reject: (error: Error) => void;
  }[] = [];
  let closedEvent: { readonly code: number; readonly reason: string } | null =
    null;
  const closeWaiters: ((ev: {
    readonly code: number;
    readonly reason: string;
  }) => void)[] = [];

  socket.addEventListener("message", (event) => {
    const frame = parseCollaborationServerFrame(String(event.data));
    const index = waiters.findIndex((w) => w.predicate(frame));
    if (index >= 0) {
      const waiter = waiters.splice(index, 1)[0]!;
      waiter.resolve(frame);
    } else {
      queue.push(frame);
    }
  });

  socket.addEventListener("close", (event) => {
    closedEvent = { code: event.code, reason: event.reason };
    for (const waiter of waiters.splice(0)) {
      waiter.reject(
        new Error(`WebSocket closed (${event.code}: ${event.reason})`),
      );
    }
    for (const resolveClose of closeWaiters.splice(0)) {
      resolveClose(closedEvent);
    }
  });

  await new Promise<void>((resolveOpen, rejectOpen) => {
    socket.addEventListener("open", () => resolveOpen(), { once: true });
    socket.addEventListener(
      "error",
      () => rejectOpen(new Error(`WebSocket connection failed to ${url}`)),
      { once: true },
    );
  });

  const nextFrame = (
    predicate: (frame: CollaborationServerFrame) => boolean = () => true,
    timeoutMs = 10_000,
  ): Promise<CollaborationServerFrame> => {
    const queuedIndex = queue.findIndex(predicate);
    if (queuedIndex >= 0) {
      return Promise.resolve(queue.splice(queuedIndex, 1)[0]!);
    }
    return new Promise((resolveFrame, rejectFrame) => {
      const timer = setTimeout(() => {
        const idx = waiters.findIndex((w) => w.resolve === wrappedResolve);
        if (idx >= 0) waiters.splice(idx, 1);
        rejectFrame(
          new Error(`Timed out waiting for WS frame (${timeoutMs}ms)`),
        );
      }, timeoutMs);
      const wrappedResolve = (frame: CollaborationServerFrame) => {
        clearTimeout(timer);
        resolveFrame(frame);
      };
      const wrappedReject = (error: Error) => {
        clearTimeout(timer);
        rejectFrame(error);
      };
      waiters.push({
        predicate,
        resolve: wrappedResolve,
        reject: wrappedReject,
      });
    });
  };

  const readyFrame = await nextFrame((frame) => frame.type === "ready");
  if (readyFrame.type !== "ready") {
    throw new Error(`Expected ready frame, got ${readyFrame.type}`);
  }

  return {
    socket,
    ready: readyFrame,
    nextFrame,
    waitClose(timeoutMs = 20_000) {
      if (closedEvent) return Promise.resolve(closedEvent);
      return new Promise((resolveClose, rejectClose) => {
        const timer = setTimeout(() => {
          rejectClose(new Error("Timed out waiting for WebSocket close"));
        }, timeoutMs);
        closeWaiters.push((ev) => {
          clearTimeout(timer);
          resolveClose(ev);
        });
      });
    },
    async close() {
      if (
        socket.readyState === WebSocket.CLOSED ||
        socket.readyState === WebSocket.CLOSING
      ) {
        return;
      }
      const closing = new Promise<void>((resolveClose) => {
        socket.addEventListener("close", () => resolveClose(), { once: true });
      });
      socket.close(1000, "test complete");
      await Promise.race([
        closing,
        new Promise<void>((resolveTimer) => setTimeout(resolveTimer, 2_000)),
      ]);
    },
  };
}

async function initMapCell(
  worker: WorldviewWorkerHandle,
  mapId: string,
  actorId = "actor-owner",
  role: "owner" | "editor" | "viewer" = "owner",
  source?: string,
) {
  const starter = createStarterDocument();
  const initialSource = source ?? serializeMap(starter);
  const ticket = signTestRealtimeTicket(
    { mapId, actorId, role },
    worker.realtimeTicketSecret,
  );
  const response = await fetch(
    `${worker.baseUrl}/sync/maps/${encodeURIComponent(mapId)}/initialize`,
    {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${ticket}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ source: initialSource }),
    },
  );
  assert.equal(
    response.status,
    200,
    `PUT /sync/maps/${mapId}/initialize returned ${response.status}: ${await response.clone().text()}`,
  );
  const snapshot = (await response.json()) as {
    readonly mapId: string;
    readonly mapVersion: number;
    readonly document: MapDocument;
    readonly source: string;
    readonly sourceSha256: string;
  };
  return { starter, initialSource, ticket, snapshot };
}

describe("Tier 1: R1.1 Folded MapCell Coverage", () => {
  it("R1.1-T1-01: initialize and snapshot return canonical HostedMapSnapshot with SHA-256", async () => {
    const worker = await getWorker();
    const mapId = uniqueMapId("t1-init");
    const { initialSource, ticket, snapshot } = await initMapCell(
      worker,
      mapId,
    );
    assert.equal(snapshot.mapId, mapId);
    assert.equal(snapshot.mapVersion, 0);
    assert.match(snapshot.sourceSha256, /^[a-f0-9]{64}$/);
    assert.equal(snapshot.sourceSha256, sha256Hex(initialSource));

    const fetched = await fetch(
      `${worker.baseUrl}/sync/maps/${encodeURIComponent(mapId)}/snapshot`,
      { headers: { Authorization: `Bearer ${ticket}` } },
    );
    assert.equal(fetched.status, 200);
    const body = (await fetched.json()) as typeof snapshot;
    assert.equal(body.mapVersion, 0);
    assert.equal(body.sourceSha256, snapshot.sourceSha256);
    assert.equal(body.source, initialSource);
  });

  it("R1.1-T1-02: authenticated WS /sync/maps/:mapId/live delivers ready and accepts insert-brush op", async () => {
    const worker = await getWorker();
    const mapId = uniqueMapId("t1-ws");
    const { snapshot } = await initMapCell(worker, mapId);
    const editorTicket = signTestRealtimeTicket(
      { mapId, actorId: "editor-1", role: "editor" },
      worker.realtimeTicketSecret,
    );
    const client = await connectMapSocket(worker.baseUrl, mapId, editorTicket);
    try {
      assert.equal(client.ready.mapId, mapId);
      assert.equal(client.ready.mapVersion, 0);

      const ids = createSequentialIdFactory("r11-brush");
      const nextDoc = insertBrush(
        snapshot.document,
        snapshot.document.entities[0]!.id,
        createBoxBrush([0, 0, 0], [64, 64, 64], "E2E_BRUSH", ids),
      );
      const op = buildOperation(
        "editor-1",
        "op-1",
        0,
        snapshot.document,
        nextDoc,
      );
      client.socket.send(JSON.stringify({ type: "operation", operation: op }));

      const ack = await client.nextFrame((frame) => frame.type === "ack");
      assert.equal(ack.type, "ack");
      assert.equal(ack.operationId, "op-1");
      assert.equal(ack.mapVersion, 1);
      assert.match(ack.sourceSha256, /^[a-f0-9]{64}$/);

      const afterRes = await fetch(
        `${worker.baseUrl}/sync/maps/${encodeURIComponent(mapId)}/snapshot`,
        { headers: { Authorization: `Bearer ${editorTicket}` } },
      );
      const afterSnap = (await afterRes.json()) as typeof snapshot;
      assert.equal(afterSnap.mapVersion, 1);
      assert.ok(afterSnap.source.includes("E2E_BRUSH"));
    } finally {
      await client.close();
    }
  });

  it("R1.1-T1-03: two connected editors relay operation broadcast in realtime", async () => {
    const worker = await getWorker();
    const mapId = uniqueMapId("t1-relay");
    const { snapshot } = await initMapCell(worker, mapId);
    const ticketA = signTestRealtimeTicket(
      { mapId, actorId: "alice", role: "editor" },
      worker.realtimeTicketSecret,
    );
    const ticketB = signTestRealtimeTicket(
      { mapId, actorId: "bob", role: "editor" },
      worker.realtimeTicketSecret,
    );
    const clientA = await connectMapSocket(worker.baseUrl, mapId, ticketA);
    const clientB = await connectMapSocket(worker.baseUrl, mapId, ticketB);
    try {
      const ids = createSequentialIdFactory("relay");
      const nextDoc = insertBrush(
        snapshot.document,
        snapshot.document.entities[0]!.id,
        createBoxBrush([128, 0, 0], [192, 64, 64], "RELAY_TEX", ids),
      );
      const op = buildOperation(
        "alice",
        "alice-relay-1",
        0,
        snapshot.document,
        nextDoc,
      );
      clientA.socket.send(JSON.stringify({ type: "operation", operation: op }));

      const [ack, broadcast] = await Promise.all([
        clientA.nextFrame((f) => f.type === "ack"),
        clientB.nextFrame((f) => f.type === "operation"),
      ]);
      assert.equal(ack.type, "ack");
      assert.equal(ack.mapVersion, 1);
      assert.equal(broadcast.type, "operation");
      assert.equal(broadcast.mapVersion, 1);
      assert.equal(broadcast.operation.operationId, "alice-relay-1");
    } finally {
      await clientA.close();
      await clientB.close();
    }
  });

  it("R1.1-T1-04: insert-entity operation persists point entity into document and source", async () => {
    const worker = await getWorker();
    const mapId = uniqueMapId("t1-entity");
    const { snapshot } = await initMapCell(worker, mapId);
    const ticket = signTestRealtimeTicket(
      { mapId, actorId: "alice", role: "editor" },
      worker.realtimeTicketSecret,
    );
    const client = await connectMapSocket(worker.baseUrl, mapId, ticket);
    try {
      const ids = createSequentialIdFactory("ent");
      const lightEntity = {
        id: ids.entity(),
        properties: { classname: "light", origin: "64 64 96", light: "450" },
        primitives: [],
      };
      const nextDoc = insertEntity(snapshot.document, lightEntity);
      const op = buildOperation(
        "alice",
        "op-ent-1",
        0,
        snapshot.document,
        nextDoc,
      );
      client.socket.send(JSON.stringify({ type: "operation", operation: op }));

      const ack = await client.nextFrame((f) => f.type === "ack");
      assert.equal(ack.type, "ack");
      assert.equal(ack.mapVersion, 1);

      const snapRes = await fetch(
        `${worker.baseUrl}/sync/maps/${encodeURIComponent(mapId)}/snapshot`,
        { headers: { Authorization: `Bearer ${ticket}` } },
      );
      const updated = (await snapRes.json()) as typeof snapshot;
      assert.ok(updated.source.includes('"classname" "light"'));
      assert.ok(updated.source.includes('"light" "450"'));
    } finally {
      await client.close();
    }
  });

  it("R1.1-T1-05: create, list, and fetch checkpoint source via HTTP endpoints", async () => {
    const worker = await getWorker();
    const mapId = uniqueMapId("t1-ckpt");
    const { initialSource, ticket } = await initMapCell(worker, mapId);

    const createRes = await fetch(
      `${worker.baseUrl}/sync/maps/${encodeURIComponent(mapId)}/checkpoints`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${ticket}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ name: "Baseline E2E Checkpoint" }),
      },
    );
    assert.equal(createRes.status, 200);
    const created = (await createRes.json()) as {
      readonly checkpoint: {
        readonly id: string;
        readonly name: string;
        readonly mapVersion: number;
        readonly sourceSha256: string;
      };
    };
    assert.equal(created.checkpoint.name, "Baseline E2E Checkpoint");
    assert.equal(created.checkpoint.mapVersion, 0);

    const listRes = await fetch(
      `${worker.baseUrl}/sync/maps/${encodeURIComponent(mapId)}/checkpoints`,
      { headers: { Authorization: `Bearer ${ticket}` } },
    );
    assert.equal(listRes.status, 200);
    const listBody = (await listRes.json()) as {
      readonly checkpoints: readonly { readonly id: string }[];
    };
    assert.ok(listBody.checkpoints.some((c) => c.id === created.checkpoint.id));

    const sourceRes = await fetch(
      `${worker.baseUrl}/sync/maps/${encodeURIComponent(mapId)}/checkpoints/${encodeURIComponent(created.checkpoint.id)}`,
      { headers: { Authorization: `Bearer ${ticket}` } },
    );
    assert.equal(sourceRes.status, 200);
    const sourceBody = (await sourceRes.json()) as { readonly source: string };
    assert.equal(sourceBody.source, initialSource);
  });
});

describe("Tier 2: R1.1 MapCell Auth, Conflict & Limit Boundaries", () => {
  it("R1.1-T2-01: unauthenticated, expired, tampered, and wrong-mapId tickets fail with 401", async () => {
    const worker = await getWorker();
    const mapId = uniqueMapId("t2-auth");
    await initMapCell(worker, mapId);

    const unauth = await fetch(
      `${worker.baseUrl}/sync/maps/${encodeURIComponent(mapId)}/snapshot`,
    );
    assert.equal(unauth.status, 401);

    const wrongMapTicket = signTestRealtimeTicket(
      { mapId: "different-map-id", actorId: "alice", role: "editor" },
      worker.realtimeTicketSecret,
    );
    const wrongMapRes = await fetch(
      `${worker.baseUrl}/sync/maps/${encodeURIComponent(mapId)}/snapshot`,
      { headers: { Authorization: `Bearer ${wrongMapTicket}` } },
    );
    assert.equal(wrongMapRes.status, 401);

    const expiredTicket = signTestRealtimeTicket(
      {
        mapId,
        actorId: "alice",
        role: "editor",
        expiresAt: Date.now() - 10_000,
      },
      worker.realtimeTicketSecret,
    );
    const expiredRes = await fetch(
      `${worker.baseUrl}/sync/maps/${encodeURIComponent(mapId)}/snapshot`,
      { headers: { Authorization: `Bearer ${expiredTicket}` } },
    );
    assert.equal(expiredRes.status, 401);

    const tamperedTicket = signTestRealtimeTicket(
      { mapId, actorId: "alice", role: "editor" },
      "wrong-secret-0123456789abcdef0123456789abcdef",
    );
    const tamperedRes = await fetch(
      `${worker.baseUrl}/sync/maps/${encodeURIComponent(mapId)}/snapshot`,
      { headers: { Authorization: `Bearer ${tamperedTicket}` } },
    );
    assert.equal(tamperedRes.status, 401);
  });

  it("R1.1-T2-02: viewer role is read-only across HTTP mutations and WS operations", async () => {
    const worker = await getWorker();
    const mapId = uniqueMapId("t2-viewer");
    const { snapshot, initialSource } = await initMapCell(worker, mapId);
    const viewerTicket = signTestRealtimeTicket(
      { mapId, actorId: "viewer-1", role: "viewer" },
      worker.realtimeTicketSecret,
    );

    const readRes = await fetch(
      `${worker.baseUrl}/sync/maps/${encodeURIComponent(mapId)}/snapshot`,
      { headers: { Authorization: `Bearer ${viewerTicket}` } },
    );
    assert.equal(readRes.status, 200);

    const ckptRes = await fetch(
      `${worker.baseUrl}/sync/maps/${encodeURIComponent(mapId)}/checkpoints`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${viewerTicket}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ name: "Viewer attempt" }),
      },
    );
    assert.equal(ckptRes.status, 403);

    const srcRes = await fetch(
      `${worker.baseUrl}/sync/maps/${encodeURIComponent(mapId)}/source`,
      {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${viewerTicket}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          expectedMapVersion: 0,
          expectedSourceSha256: snapshot.sourceSha256,
          source: initialSource,
        }),
      },
    );
    assert.equal(srcRes.status, 403);

    const wsClient = await connectMapSocket(
      worker.baseUrl,
      mapId,
      viewerTicket,
    );
    try {
      const ids = createSequentialIdFactory("viewer-op");
      const nextDoc = insertBrush(
        snapshot.document,
        snapshot.document.entities[0]!.id,
        createBoxBrush([0, 0, 0], [32, 32, 32], "NOPE", ids),
      );
      const op = buildOperation(
        "viewer-1",
        "viewer-op-1",
        0,
        snapshot.document,
        nextDoc,
      );
      wsClient.socket.send(
        JSON.stringify({ type: "operation", operation: op }),
      );
      const errFrame = await wsClient.nextFrame((f) => f.type === "error");
      assert.equal(errFrame.type, "error");
      assert.match(errFrame.message, /viewer/i);

      const afterRes = await fetch(
        `${worker.baseUrl}/sync/maps/${encodeURIComponent(mapId)}/snapshot`,
        { headers: { Authorization: `Bearer ${viewerTicket}` } },
      );
      assert.equal(
        ((await afterRes.json()) as { mapVersion: number }).mapVersion,
        0,
      );
    } finally {
      await wsClient.close();
    }
  });

  it("R1.1-T2-03: duplicate operationId replay is idempotent and does not duplicate brush", async () => {
    const worker = await getWorker();
    const mapId = uniqueMapId("t2-idem");
    const { snapshot } = await initMapCell(worker, mapId);
    const ticket = signTestRealtimeTicket(
      { mapId, actorId: "alice", role: "editor" },
      worker.realtimeTicketSecret,
    );
    const client = await connectMapSocket(worker.baseUrl, mapId, ticket);
    try {
      const ids = createSequentialIdFactory("idem");
      const nextDoc = insertBrush(
        snapshot.document,
        snapshot.document.entities[0]!.id,
        createBoxBrush([0, 0, 0], [64, 64, 64], "IDEM_TEX", ids),
      );
      const op = buildOperation(
        "alice",
        "same-op-id",
        0,
        snapshot.document,
        nextDoc,
      );
      const payload = JSON.stringify({ type: "operation", operation: op });

      client.socket.send(payload);
      const firstAck = await client.nextFrame((f) => f.type === "ack");
      client.socket.send(payload);
      const secondAck = await client.nextFrame((f) => f.type === "ack");

      assert.deepEqual(secondAck, firstAck);
      const snap = (await (
        await fetch(
          `${worker.baseUrl}/sync/maps/${encodeURIComponent(mapId)}/snapshot`,
          { headers: { Authorization: `Bearer ${ticket}` } },
        )
      ).json()) as typeof snapshot;
      assert.equal(snap.mapVersion, 1);
      assert.equal(
        snap.document.entities[0]!.primitives.length,
        snapshot.document.entities[0]!.primitives.length + 1,
      );
    } finally {
      await client.close();
    }
  });

  it("R1.1-T2-04: stale baseRevision returns conflict frame and preserves authoritative state", async () => {
    const worker = await getWorker();
    const mapId = uniqueMapId("t2-conflict");
    const { snapshot, initialSource } = await initMapCell(worker, mapId);
    const ticket = signTestRealtimeTicket(
      { mapId, actorId: "alice", role: "editor" },
      worker.realtimeTicketSecret,
    );
    const client = await connectMapSocket(worker.baseUrl, mapId, ticket);
    try {
      const firstBrush = snapshot.document.entities[0]!.primitives[0]!;
      assert.equal(firstBrush.kind, "brush");
      const movedDoc: MapDocument = {
        ...snapshot.document,
        entities: snapshot.document.entities.with(0, {
          ...snapshot.document.entities[0]!,
          primitives: [translateBrush(firstBrush, [16, 0, 0])],
        }),
      };
      const validOp = buildOperation(
        "alice",
        "op-stale-test",
        0,
        snapshot.document,
        movedDoc,
      );
      const staleEdits = validOp.edits.map((edit) =>
        edit.kind === "replace-brush"
          ? {
              kind: "replace-brush" as const,
              brushId: edit.brushId,
              baseRevision: 999,
              brush: edit.brush,
            }
          : edit,
      );
      const staleOp: CollaborationOperation = {
        ...validOp,
        edits: staleEdits,
      };
      client.socket.send(
        JSON.stringify({ type: "operation", operation: staleOp }),
      );
      const frame = await client.nextFrame((f) => f.type === "conflict");
      assert.equal(frame.type, "conflict");
      assert.equal(frame.operationId, "op-stale-test");
      assert.ok(frame.conflicts.length > 0);

      const afterSnap = (await (
        await fetch(
          `${worker.baseUrl}/sync/maps/${encodeURIComponent(mapId)}/snapshot`,
          { headers: { Authorization: `Bearer ${ticket}` } },
        )
      ).json()) as typeof snapshot;
      assert.equal(afterSnap.mapVersion, 0);
      assert.equal(afterSnap.source, initialSource);
    } finally {
      await client.close();
    }
  });

  it("R1.1-T2-05: source replace rejects stale expectedMapVersion (409), >2 MiB payload, and binary WS frames", async () => {
    const worker = await getWorker();
    const mapId = uniqueMapId("t2-limits");
    const { snapshot, initialSource, ticket } = await initMapCell(
      worker,
      mapId,
    );

    const staleRes = await fetch(
      `${worker.baseUrl}/sync/maps/${encodeURIComponent(mapId)}/source`,
      {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${ticket}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          expectedMapVersion: 42,
          expectedSourceSha256: snapshot.sourceSha256,
          source: `${initialSource}\n// stale\n`,
        }),
      },
    );
    assert.equal(staleRes.status, 409);

    const oversized = `${initialSource}\n// ${"x".repeat(2 * 1024 * 1024 + 512)}\n`;
    const bigRes = await fetch(
      `${worker.baseUrl}/sync/maps/${encodeURIComponent(mapId)}/source`,
      {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${ticket}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          expectedMapVersion: 0,
          expectedSourceSha256: snapshot.sourceSha256,
          source: oversized,
        }),
      },
    );
    assert.ok(
      bigRes.status === 400 || bigRes.status === 413,
      `Expected 400 or 413 on oversized >2 MiB source rejection, got ${bigRes.status}`,
    );

    const client = await connectMapSocket(worker.baseUrl, mapId, ticket);
    try {
      client.socket.send(new Uint8Array([1, 2, 3, 4]));
      const errFrame = await client.nextFrame((f) => f.type === "error");
      assert.equal(errFrame.type, "error");
      assert.match(errFrame.message, /binary/i);
    } finally {
      await client.close();
    }
  });

  it("R1.1-T2-06: same actor 5th concurrent WS connection is rejected with 429", async () => {
    const worker = await getWorker();
    const mapId = uniqueMapId("t2-conn-limit");
    await initMapCell(worker, mapId);
    const ticket = signTestRealtimeTicket(
      { mapId, actorId: "spam-actor", role: "editor" },
      worker.realtimeTicketSecret,
    );
    const clients: WsClient[] = [];
    try {
      for (let i = 0; i < 4; i += 1) {
        clients.push(await connectMapSocket(worker.baseUrl, mapId, ticket));
      }
      const status = await sendWebSocketUpgradeProbe(
        `${worker.baseUrl}/sync/maps/${encodeURIComponent(mapId)}/live`,
        { Authorization: `Bearer ${ticket}` },
      );
      assert.equal(
        status,
        429,
        `Expected 429 on 5th actor WS connection, got ${status}`,
      );
    } finally {
      for (const c of clients) await c.close();
    }
  });

  it("R1.1-T2-07: exceeding 240 WS operations in 60s closes connection with code 1008", async () => {
    const worker = await getWorker();
    const mapId = uniqueMapId("t2-rate");
    const { snapshot } = await initMapCell(worker, mapId);
    const ticket = signTestRealtimeTicket(
      { mapId, actorId: "fast-actor", role: "editor" },
      worker.realtimeTicketSecret,
    );
    const client = await connectMapSocket(worker.baseUrl, mapId, ticket);
    try {
      const ids = createSequentialIdFactory("rate");
      let doc = snapshot.document;
      const closedPromise = client.waitClose(15_000);
      for (let i = 0; i < 245; i += 1) {
        if (client.socket.readyState !== WebSocket.OPEN) break;
        const nextDoc = insertBrush(
          doc,
          doc.entities[0]!.id,
          createBoxBrush([i * 80, 0, 0], [i * 80 + 32, 32, 32], "RATE", ids),
        );
        const op = buildOperation("fast-actor", `rate-${i}`, i, doc, nextDoc);
        client.socket.send(
          JSON.stringify({ type: "operation", operation: op }),
        );
        doc = nextDoc;
      }
      const closed = await closedPromise;
      assert.equal(
        closed.code,
        1008,
        `Expected close code 1008 on rate limit, got ${closed.code}`,
      );
    } finally {
      await client.close();
    }
  });
});

describe("Tier 3: R1.1 Cross-Feature Pairwise Interactions", () => {
  it("R1.1-T3-01: presence relay + replaceSource creates Before project sync checkpoint and closes WS 1012", async () => {
    const worker = await getWorker();
    const mapId = uniqueMapId("t3-replace");
    const { snapshot, initialSource } = await initMapCell(worker, mapId);
    const ticketA = signTestRealtimeTicket(
      { mapId, actorId: "alice", role: "editor" },
      worker.realtimeTicketSecret,
    );
    const ticketB = signTestRealtimeTicket(
      { mapId, actorId: "bob", role: "editor" },
      worker.realtimeTicketSecret,
    );
    const clientA = await connectMapSocket(worker.baseUrl, mapId, ticketA);
    const clientB = await connectMapSocket(worker.baseUrl, mapId, ticketB);
    try {
      clientA.socket.send(
        JSON.stringify({
          type: "presence",
          presence: {
            actorId: "alice",
            displayName: "Alice",
            viewport: "xy",
            pointer: [32, 64, 0],
            sentAt: Date.now(),
          },
        }),
      );
      const presence = await clientB.nextFrame((f) => f.type === "presence");
      assert.equal(presence.type, "presence");
      assert.equal(presence.presence.actorId, "alice");
      assert.equal(presence.presence.viewport, "xy");

      const closeA = clientA.waitClose();
      const closeB = clientB.waitClose();
      const updatedSource = `${initialSource}\n// project sync replacement\n`;
      const replaceRes = await fetch(
        `${worker.baseUrl}/sync/maps/${encodeURIComponent(mapId)}/source`,
        {
          method: "PUT",
          headers: {
            Authorization: `Bearer ${ticketA}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            expectedMapVersion: snapshot.mapVersion,
            expectedSourceSha256: snapshot.sourceSha256,
            source: updatedSource,
          }),
        },
      );
      assert.equal(replaceRes.status, 200);
      const [evA, evB] = await Promise.all([closeA, closeB]);
      assert.equal(evA.code, 1012);
      assert.equal(evB.code, 1012);

      const ckpts = (await (
        await fetch(
          `${worker.baseUrl}/sync/maps/${encodeURIComponent(mapId)}/checkpoints`,
          { headers: { Authorization: `Bearer ${ticketA}` } },
        )
      ).json()) as {
        readonly checkpoints: readonly {
          readonly name: string;
          readonly mapVersion: number;
        }[];
      };
      assert.ok(
        ckpts.checkpoints.some(
          (c) => c.name === "Before project sync" && c.mapVersion === 0,
        ),
      );

      const reconnected = await connectMapSocket(
        worker.baseUrl,
        mapId,
        ticketA,
      );
      try {
        assert.equal(reconnected.ready.mapVersion, 1);
        assert.equal(reconnected.ready.source, updatedSource);
      } finally {
        await reconnected.close();
      }
    } finally {
      await clientA.close();
      await clientB.close();
    }
  });

  it("R1.1-T3-02: concurrent disjoint insertBrush edits from two editors both commit cleanly", async () => {
    const worker = await getWorker();
    const mapId = uniqueMapId("t3-concurrent");
    const { snapshot } = await initMapCell(worker, mapId);
    const ticketA = signTestRealtimeTicket(
      { mapId, actorId: "alice", role: "editor" },
      worker.realtimeTicketSecret,
    );
    const ticketB = signTestRealtimeTicket(
      { mapId, actorId: "bob", role: "editor" },
      worker.realtimeTicketSecret,
    );
    const clientA = await connectMapSocket(worker.baseUrl, mapId, ticketA);
    const clientB = await connectMapSocket(worker.baseUrl, mapId, ticketB);
    try {
      const idsA = createSequentialIdFactory("conc-a");
      const idsB = createSequentialIdFactory("conc-b");
      const docA = insertBrush(
        snapshot.document,
        snapshot.document.entities[0]!.id,
        createBoxBrush([0, 0, 0], [64, 64, 64], "ALICE_TEX", idsA),
      );
      const docB = insertBrush(
        snapshot.document,
        snapshot.document.entities[0]!.id,
        createBoxBrush([256, 0, 0], [320, 64, 64], "BOB_TEX", idsB),
      );
      const opA = buildOperation(
        "alice",
        "conc-op-a",
        0,
        snapshot.document,
        docA,
      );
      const opB = buildOperation(
        "bob",
        "conc-op-b",
        0,
        snapshot.document,
        docB,
      );

      clientA.socket.send(
        JSON.stringify({ type: "operation", operation: opA }),
      );
      clientB.socket.send(
        JSON.stringify({ type: "operation", operation: opB }),
      );

      const [ackA, ackB] = await Promise.all([
        clientA.nextFrame((f) => f.type === "ack"),
        clientB.nextFrame((f) => f.type === "ack"),
      ]);
      assert.equal(ackA.type, "ack");
      assert.equal(ackB.type, "ack");

      const finalSnap = (await (
        await fetch(
          `${worker.baseUrl}/sync/maps/${encodeURIComponent(mapId)}/snapshot`,
          { headers: { Authorization: `Bearer ${ticketA}` } },
        )
      ).json()) as typeof snapshot;
      assert.equal(finalSnap.mapVersion, 2);
      assert.ok(finalSnap.source.includes("ALICE_TEX"));
      assert.ok(finalSnap.source.includes("BOB_TEX"));
    } finally {
      await clientA.close();
      await clientB.close();
    }
  });
});

describe("Tier 4: R1.1 Sustained Collab & Worker Restart Durability", () => {
  it("T4-R1-01: 50-op sustained collaboration stream + checkpoint survive Worker cold restart", async (t) => {
    const worker = await getWorker();
    if (!worker.managed) {
      t.diagnostic("External base URL configured; skipping managed restart");
      assert.fail("T4-R1-01 requires managed wrangler dev for cold restart");
    }
    const mapId = uniqueMapId("t4-durable");
    const { snapshot, ticket } = await initMapCell(worker, mapId);
    const ticketA = signTestRealtimeTicket(
      { mapId, actorId: "alice", role: "editor" },
      worker.realtimeTicketSecret,
    );
    const ticketB = signTestRealtimeTicket(
      { mapId, actorId: "bob", role: "editor" },
      worker.realtimeTicketSecret,
    );
    const clientA = await connectMapSocket(worker.baseUrl, mapId, ticketA);
    const clientB = await connectMapSocket(worker.baseUrl, mapId, ticketB);
    let doc = snapshot.document;
    let lastSha = snapshot.sourceSha256;
    const ids = createSequentialIdFactory("sustained");
    try {
      for (let i = 0; i < 50; i += 1) {
        const actor = i % 2 === 0 ? "alice" : "bob";
        const sender = i % 2 === 0 ? clientA : clientB;
        const receiver = i % 2 === 0 ? clientB : clientA;
        const nextDoc = insertBrush(
          doc,
          doc.entities[0]!.id,
          createBoxBrush(
            [i * 80, 0, 0],
            [i * 80 + 64, 64, 64],
            `DUR_${i}`,
            ids,
          ),
        );
        const op = buildOperation(actor, `sust-${i}`, i, doc, nextDoc);
        sender.socket.send(
          JSON.stringify({ type: "operation", operation: op }),
        );
        const [ack, peer] = await Promise.all([
          sender.nextFrame((f) => f.type === "ack"),
          receiver.nextFrame((f) => f.type === "operation"),
        ]);
        assert.equal(ack.type, "ack");
        assert.equal(ack.mapVersion, i + 1);
        assert.equal(peer.type, "operation");
        lastSha = ack.sourceSha256;
        doc = nextDoc;
      }

      const ckptRes = await fetch(
        `${worker.baseUrl}/sync/maps/${encodeURIComponent(mapId)}/checkpoints`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${ticket}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ name: "Post-50 Checkpoint" }),
        },
      );
      assert.equal(ckptRes.status, 200);
    } finally {
      await clientA.close();
      await clientB.close();
    }

    await worker.restart();

    const recoveredRes = await fetch(
      `${worker.baseUrl}/sync/maps/${encodeURIComponent(mapId)}/snapshot`,
      { headers: { Authorization: `Bearer ${ticket}` } },
    );
    assert.equal(recoveredRes.status, 200);
    const recovered = (await recoveredRes.json()) as typeof snapshot;
    assert.equal(recovered.mapVersion, 50);
    assert.equal(recovered.sourceSha256, lastSha);
    assert.ok(recovered.source.includes("DUR_49"));

    const ckptsRes = await fetch(
      `${worker.baseUrl}/sync/maps/${encodeURIComponent(mapId)}/checkpoints`,
      { headers: { Authorization: `Bearer ${ticket}` } },
    );
    assert.equal(ckptsRes.status, 200);
    const ckpts = (await ckptsRes.json()) as {
      readonly checkpoints: readonly {
        readonly id: string;
        readonly name: string;
        readonly mapVersion: number;
      }[];
    };
    const post50Ckpt = ckpts.checkpoints.find(
      (c) => c.name === "Post-50 Checkpoint" && c.mapVersion === 50,
    );
    assert.ok(post50Ckpt);

    const ckptSourceRes = await fetch(
      `${worker.baseUrl}/sync/maps/${encodeURIComponent(mapId)}/checkpoints/${encodeURIComponent(post50Ckpt.id)}`,
      { headers: { Authorization: `Bearer ${ticket}` } },
    );
    assert.equal(ckptSourceRes.status, 200);
    const ckptSource = (await ckptSourceRes.json()) as {
      readonly checkpoint: { readonly sourceSha256: string };
      readonly source: string;
    };
    assert.equal(ckptSource.source, recovered.source);
    assert.equal(ckptSource.checkpoint.sourceSha256, recovered.sourceSha256);
  });
});
