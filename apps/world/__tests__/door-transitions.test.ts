import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { createBundleRoomRuntime } from "../celld/bundle-room.ts";
import {
  createBundleSession,
  type BundleSessionView,
} from "../app/gurgur/bundle-session.ts";
import { loadBspCollision } from "../shared/bsp-collision.ts";
import {
  getPortal,
  isWithinPortalRange,
  PORTALS,
  resolvePortalTransition,
  resolveRoomSpawn,
} from "../shared/portals.ts";
import { createRoom } from "../shared/room.ts";
import { createStreetRoom } from "../shared/street-room.ts";

test("bidirectional portals link hall <-> street <-> systems-garden with non-bouncing door spawns", () => {
  assert.equal(PORTALS.length, 4);

  for (const portal of PORTALS) {
    const targetSpawn = resolveRoomSpawn(portal.targetRoom, portal.targetSpawn);
    const reversePortal = PORTALS.find(
      (candidate) =>
        candidate.sourceRoom === portal.targetRoom &&
        candidate.targetRoom === portal.sourceRoom,
    );
    assert.ok(reversePortal, `reverse portal exists for ${portal.id}`);
    assert.equal(
      isWithinPortalRange(
        targetSpawn,
        reversePortal,
        reversePortal.thresholdRadius,
      ),
      false,
      `${portal.targetRoom}:${portal.targetSpawn} must spawn outside ${reversePortal.id} thresholdRadius`,
    );
  }
});

test("resolvePortalTransition validates source room, portalId/targetRoom, proximity, and preserves PlayerIdentity", () => {
  const identity = { subject: "sub-42", displayName: "Harrhy" };

  // 1. hall -> street
  const hallToStreet = resolvePortalTransition({
    sourceRoom: "hall",
    pose: { x: 0, y: 0, z: 6.4 },
    portalId: "hall-to-street",
    targetRoom: "street",
    identity,
  });
  assert.deepEqual(hallToStreet, {
    type: "room-transition",
    targetRoom: "street",
    spawn: "hall-door",
    identity,
  });

  // 2. street -> hall
  const streetToHall = resolvePortalTransition({
    sourceRoom: "street",
    pose: { x: -6, y: 0, z: -0.4 },
    portalId: "street-to-hall",
    targetRoom: "hall",
    identity,
  });
  assert.deepEqual(streetToHall, {
    type: "room-transition",
    targetRoom: "hall",
    spawn: "street-door",
    identity,
  });

  // 3. systems-garden -> street
  const gardenToStreet = resolvePortalTransition({
    sourceRoom: "systems-garden",
    pose: { x: 0, y: 0.9, z: -8.2 },
    portalId: "systems-garden-to-street",
    targetRoom: "street",
    identity,
  });
  assert.deepEqual(gardenToStreet, {
    type: "room-transition",
    targetRoom: "street",
    spawn: "systems-garden-door",
    identity,
  });

  // 4. street -> systems-garden
  const streetToGarden = resolvePortalTransition({
    sourceRoom: "street",
    pose: { x: 6, y: 0, z: -0.4 },
    portalId: "street-to-systems-garden",
    targetRoom: "systems-garden",
    identity,
  });
  assert.deepEqual(streetToGarden, {
    type: "room-transition",
    targetRoom: "systems-garden",
    spawn: "street-door",
    identity,
  });

  // Out-of-range rejection (> activationRadius)
  assert.equal(
    resolvePortalTransition({
      sourceRoom: "hall",
      pose: { x: 0, y: 0, z: 1.0 },
      portalId: "hall-to-street",
      targetRoom: "street",
      identity,
    }),
    null,
  );

  // Unlinked direct hall -> systems-garden rejection
  assert.equal(
    resolvePortalTransition({
      sourceRoom: "hall",
      pose: { x: 0, y: 0, z: 6.4 },
      targetRoom: "systems-garden",
      identity,
    }),
    null,
  );

  // Wrong source room / mismatched portalId rejection
  assert.equal(
    resolvePortalTransition({
      sourceRoom: "hall",
      pose: { x: -6, y: 0, z: -0.4 },
      portalId: "street-to-hall",
      identity,
    }),
    null,
  );
  assert.equal(
    resolvePortalTransition({
      sourceRoom: "street",
      pose: { x: -6, y: 0, z: -0.4 },
      portalId: "unknown-portal",
      identity,
    }),
    null,
  );
});

test("hall, street, and systems-garden runtimes spawn incoming peers at target door pose while respawn keeps default", async () => {
  const [hallBytes, gardenBytes] = await Promise.all([
    readFile(new URL("../content/hall.bsp", import.meta.url)),
    readFile(new URL("../content/systems-garden.bin", import.meta.url)),
  ]);
  const hallCollision = await loadBspCollision(
    hallBytes.buffer.slice(
      hallBytes.byteOffset,
      hallBytes.byteOffset + hallBytes.byteLength,
    ),
  );
  const hallRoom = await createRoom(hallCollision);
  const streetRoom = createStreetRoom();
  const gardenRuntime = await createBundleRoomRuntime(gardenBytes);

  try {
    // Enter hall from street -> spawns at street-door (0, 0, 5.7, yaw=0)
    const hallPose = hallRoom.join(
      "peer-1",
      resolveRoomSpawn("hall", "street-door"),
    );
    assert.equal(hallPose.x, 0);
    assert.ok(Math.abs(hallPose.z - 5.7) < 0.05);
    assert.equal(hallPose.yaw, 0);
    const hallRespawn = hallRoom.respawn("peer-1")!;
    assert.ok(Math.abs(hallRespawn.z - hallCollision.spawn.z) < 0.05);

    // Enter street from systems-garden -> spawns at systems-garden-door (6, 0, 0.6, yaw=PI)
    const streetPose = streetRoom.join(
      "peer-1",
      resolveRoomSpawn("street", "systems-garden-door"),
    );
    assert.equal(streetPose.x, 6);
    assert.equal(streetPose.z, 0.6);
    assert.equal(streetPose.yaw, Math.PI);

    // Enter systems-garden from street -> spawns at street-door facing +Z
    const gardenJoin = gardenRuntime.join("peer-1", "street-door");
    const gardenPos = gardenRuntime.playerPosition("peer-1")!;
    assert.ok(Math.abs(gardenPos.x) < 0.05);
    assert.ok(Math.abs(gardenPos.z - -6.096) < 0.05);
    assert.equal(
      isWithinPortalRange(
        gardenPos,
        getPortal("systems-garden-to-street")!,
        getPortal("systems-garden-to-street")!.thresholdRadius,
      ),
      false,
    );
    assert.ok(gardenJoin.world.mapRevision.length === 64);
  } finally {
    hallRoom.dispose();
    streetRoom.dispose();
    gardenRuntime.dispose();
  }
});

test("resolveRoomSpawn rejects prototype keys like constructor across all rooms and defaults.namedSpawns", () => {
  const prototypeKeys = [
    "constructor",
    "toString",
    "valueOf",
    "hasOwnProperty",
    "__proto__",
  ];

  for (const key of prototypeKeys) {
    for (const roomId of ["street", "hall", "systems-garden"] as const) {
      const pose = resolveRoomSpawn(roomId, key, {
        namedSpawns: {},
      });
      assert.equal(
        Number.isFinite(pose.x) &&
          Number.isFinite(pose.y) &&
          Number.isFinite(pose.z) &&
          Number.isFinite(pose.yaw),
        true,
        `${roomId} spawn="${key}" must return finite coordinates`,
      );
      assert.deepEqual(pose, resolveRoomSpawn(roomId, "default"));
    }
  }
});

type FakeSocket = {
  readyState: number;
  sent: unknown[];
  attachment: unknown;
  closed?: { code?: number; reason?: string };
  send(data: string): void;
  close(code?: number, reason?: string): void;
  serializeAttachment(value: unknown): void;
  deserializeAttachment(): unknown;
};

function makeFakeSocket(): FakeSocket {
  return {
    readyState: 1,
    sent: [],
    attachment: undefined,
    send(data: string) {
      this.sent.push(JSON.parse(data));
    },
    close(code?: number, reason?: string) {
      this.readyState = 3;
      this.closed = { code, reason };
    },
    serializeAttachment(value: unknown) {
      this.attachment = value;
    },
    deserializeAttachment() {
      return this.attachment;
    },
  };
}

type BundledWorkerModule = {
  default: {
    fetch(
      req: Request,
      env: { HARRHY_WORLD_ORIGIN: string; ASSETS: { fetch: () => Response } },
    ): Promise<Response>;
  };
  WorldRoomCell: new (
    ctx: {
      getWebSockets(): unknown[];
      acceptWebSocket(socket: unknown): void;
      storage?: {
        setAlarm(scheduledTime: number): Promise<void>;
        deleteAlarm?(): Promise<void>;
      };
    },
    env: { HARRHY_WORLD_ORIGIN: string },
  ) => {
    fetch(request: Request): Promise<Response & { webSocket?: unknown }>;
    alarm(): Promise<void>;
    webSocketMessage(socket: unknown, payload: string): Promise<void>;
    webSocketClose(socket: unknown): Promise<void>;
  };
};

let bundledWorkerModulePromise: Promise<BundledWorkerModule> | undefined;

function loadBundledWorkerModule(): Promise<BundledWorkerModule> {
  if (bundledWorkerModulePromise) return bundledWorkerModulePromise;
  bundledWorkerModulePromise = (async () => {
    const workerPath = fileURLToPath(
      new URL("../celld/worker.ts", import.meta.url),
    );
    const built = await build({
      entryPoints: [workerPath],
      bundle: true,
      format: "esm",
      platform: "node",
      write: false,
      loader: {
        ".bsp": "binary",
        ".bin": "binary",
        ".wasm": "binary",
      },
      plugins: [
        {
          name: "world-room-cell-node-test",
          setup(pluginBuild) {
            pluginBuild.onResolve({ filter: /^cloudflare:workers$/ }, () => ({
              path: "cloudflare:workers",
              namespace: "cf-mock",
            }));
            pluginBuild.onLoad({ filter: /.*/, namespace: "cf-mock" }, () => ({
              contents: `export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }`,
              loader: "js",
            }));
            pluginBuild.onResolve({ filter: /^box3d\.js($|\/)/ }, (args) => {
              const parent = args.importer
                ? pathToFileURL(args.importer).href
                : pathToFileURL(workerPath).href;
              return {
                path: import.meta.resolve(args.path, parent),
                external: true,
              };
            });
          },
        },
      ],
    });
    const bundledCode = built.outputFiles[0]!.text;
    return (await import(
      `data:text/javascript;base64,${Buffer.from(bundledCode, "utf8").toString("base64")}`
    )) as BundledWorkerModule;
  })();
  return bundledWorkerModulePromise;
}

function installFakeWorkerGlobals() {
  const originalGlobals = {
    WebSocketPair: (globalThis as Record<string, unknown>).WebSocketPair,
    WebSocket: (globalThis as Record<string, unknown>).WebSocket,
    Response: globalThis.Response,
  };
  let lastPair: [FakeSocket, FakeSocket] | undefined;
  (globalThis as Record<string, unknown>).WebSocketPair = class {
    0: FakeSocket;
    1: FakeSocket;
    constructor() {
      this[0] = makeFakeSocket();
      this[1] = makeFakeSocket();
      lastPair = [this[0], this[1]];
    }
  };
  (globalThis as Record<string, unknown>).WebSocket = { OPEN: 1 };
  const OriginalResponse = originalGlobals.Response;
  (globalThis as Record<string, unknown>).Response = class extends (
    OriginalResponse
  ) {
    webSocket?: unknown;
    constructor(
      body?: BodyInit | null,
      init?: ResponseInit & { webSocket?: unknown },
    ) {
      if (init?.status === 101) {
        super(body, { ...init, status: 200 });
        Object.defineProperty(this, "status", { value: 101 });
        this.webSocket = init.webSocket;
      } else {
        super(body, init);
      }
    }
  };
  return {
    getLastPair: () => lastPair,
    OriginalResponse,
    restore() {
      (globalThis as Record<string, unknown>).WebSocketPair =
        originalGlobals.WebSocketPair;
      (globalThis as Record<string, unknown>).WebSocket =
        originalGlobals.WebSocket;
      globalThis.Response = originalGlobals.Response;
    },
  };
}

test("WorldRoomCell admits finite default spawn coordinates for ?spawn=constructor and hello.spawn=constructor across street, hall, and systems-garden", async () => {
  const workerModule = await loadBundledWorkerModule();
  const globals = installFakeWorkerGlobals();

  try {
    const origin = "https://world.example";
    const env = {
      HARRHY_WORLD_ORIGIN: origin,
      ASSETS: {
        fetch: () => new globals.OriginalResponse(null, { status: 404 }),
      },
    };

    for (const roomId of ["street", "hall", "systems-garden"] as const) {
      const healthRes = await workerModule.default.fetch(
        new Request(`${origin}/healthz?room=${roomId}`),
        env,
      );
      assert.equal(healthRes.status, 200);
      const health = (await healthRes.json()) as { revision: string };

      const cell = new workerModule.WorldRoomCell(
        {
          getWebSockets: () => [],
          acceptWebSocket() {},
        },
        env,
      );
      const upgradeRes = await cell.fetch(
        new Request(
          `${origin}/room?room=${roomId}&revision=${encodeURIComponent(health.revision)}&spawn=constructor`,
          {
            headers: {
              Origin: origin,
              Upgrade: "websocket",
            },
          },
        ),
      );
      assert.equal(upgradeRes.status, 101);
      const serverSocket = globals.getLastPair()![1];
      try {
        await cell.webSocketMessage(
          serverSocket,
          JSON.stringify({
            type: "hello",
            resumeToken: crypto.randomUUID(),
            spawn: "constructor",
          }),
        );

        if (roomId === "systems-garden") {
          const worldMsg = serverSocket.sent.find(
            (
              m,
            ): m is {
              type: "bundle-world";
              playerId: { index: number; generation: number };
              states: Array<{
                kind: string;
                id: { index: number; generation: number };
                position: { x: number; y: number; z: number };
                yaw: number;
              }>;
            } =>
              typeof m === "object" &&
              m !== null &&
              (m as { type?: string }).type === "bundle-world",
          );
          assert.ok(worldMsg, "systems-garden sent bundle-world");
          const self = worldMsg.states.find(
            (s) =>
              s.kind === "player" && s.id.index === worldMsg.playerId.index,
          )!;
          assert.equal(Number.isFinite(self.position.x), true);
          assert.equal(Number.isFinite(self.position.y), true);
          assert.equal(Number.isFinite(self.position.z), true);
          assert.equal(Number.isFinite(self.yaw), true);
        } else {
          const motionMsg = serverSocket.sent.find(
            (
              m,
            ): m is {
              type: "motion";
              players: Array<{ x: number; y: number; z: number; yaw: number }>;
            } =>
              typeof m === "object" &&
              m !== null &&
              (m as { type?: string }).type === "motion",
          );
          assert.ok(motionMsg && motionMsg.players[0], `${roomId} sent motion`);
          const pose = motionMsg.players[0];
          assert.equal(Number.isFinite(pose.x), true, `${roomId} finite x`);
          assert.equal(Number.isFinite(pose.y), true, `${roomId} finite y`);
          assert.equal(Number.isFinite(pose.z), true, `${roomId} finite z`);
          assert.equal(Number.isFinite(pose.yaw), true, `${roomId} finite yaw`);
        }
      } finally {
        await cell.webSocketClose(serverSocket);
      }
    }
  } finally {
    globals.restore();
  }
});

test("WorldRoomCell uses DO alarm for pending hello timeout across hibernation reconstruction", async () => {
  const workerModule = await loadBundledWorkerModule();
  const globals = installFakeWorkerGlobals();
  const originalDateNow = Date.now;
  let fakeNow = 1_000_000;
  Date.now = () => fakeNow;

  try {
    const origin = "https://world.example";
    const env = {
      HARRHY_WORLD_ORIGIN: origin,
      ASSETS: {
        fetch: () => new globals.OriginalResponse(null, { status: 404 }),
      },
    };
    const healthRes = await workerModule.default.fetch(
      new Request(`${origin}/healthz?room=street`),
      env,
    );
    const health = (await healthRes.json()) as { revision: string };

    let scheduledAlarm: number | null = null;
    const sockets: FakeSocket[] = [];
    const storage = {
      async setAlarm(ts: number) {
        scheduledAlarm = ts;
      },
      async deleteAlarm() {
        scheduledAlarm = null;
      },
    };
    const cell = new workerModule.WorldRoomCell(
      {
        getWebSockets: () => sockets,
        acceptWebSocket(sock) {
          sockets.push(sock as FakeSocket);
        },
        storage,
      },
      env,
    );

    const res = await cell.fetch(
      new Request(
        `${origin}/room?room=street&revision=${encodeURIComponent(health.revision)}`,
        { headers: { Origin: origin, Upgrade: "websocket" } },
      ),
    );
    assert.equal(res.status, 101);
    const serverSocket = globals.getLastPair()![1];
    assert.equal(scheduledAlarm, fakeNow + 5000);

    // Reconstruct DO cell (simulating hibernation wake) and verify pending socket is preserved.
    const wokenCell = new workerModule.WorldRoomCell(
      {
        getWebSockets: () => sockets,
        acceptWebSocket() {},
        storage,
      },
      env,
    );
    assert.equal(serverSocket.closed, undefined);

    // Alarm firing after deadline closes silent socket with 4003 and clears alarm.
    fakeNow += 5001;
    await wokenCell.alarm();
    assert.deepEqual(serverSocket.closed, {
      code: 4003,
      reason: "Hello timeout",
    });
    assert.equal(scheduledAlarm, null);
  } finally {
    Date.now = originalDateNow;
    globals.restore();
  }
});

test("WorldRoomCell blocks portal-enter while seated at a table and allows transition after leaving seat", async () => {
  const workerModule = await loadBundledWorkerModule();
  const globals = installFakeWorkerGlobals();

  try {
    const origin = "https://world.example";
    const env = {
      HARRHY_WORLD_ORIGIN: origin,
      ASSETS: {
        fetch: () => new globals.OriginalResponse(null, { status: 404 }),
      },
    };
    const healthRes = await workerModule.default.fetch(
      new Request(`${origin}/healthz?room=hall`),
      env,
    );
    const health = (await healthRes.json()) as { revision: string };

    const cell = new workerModule.WorldRoomCell(
      {
        getWebSockets: () => [],
        acceptWebSocket() {},
      },
      env,
    );
    await cell.fetch(
      new Request(
        `${origin}/room?room=hall&revision=${encodeURIComponent(health.revision)}`,
        { headers: { Origin: origin, Upgrade: "websocket" } },
      ),
    );
    const serverSocket = globals.getLastPair()![1];
    await cell.webSocketMessage(
      serverSocket,
      JSON.stringify({
        type: "hello",
        resumeToken: crypto.randomUUID(),
      }),
    );

    const welcome = serverSocket.sent.find(
      (m): m is { type: string; id: string } =>
        typeof m === "object" &&
        m !== null &&
        (m as { type?: string }).type === "welcome",
    )!;
    const peerId = welcome.id;

    const latestPose = () => {
      for (let i = serverSocket.sent.length - 1; i >= 0; i--) {
        const msg = serverSocket.sent[i] as {
          type?: string;
          players?: Array<{ id: string; x: number; z: number }>;
        };
        if (msg.type === "motion") {
          const p = msg.players?.find((entry) => entry.id === peerId);
          if (p) return p;
        }
      }
      return undefined;
    };

    const walkTo = async (tx: number, tz: number, tol: number) => {
      let seq = 1;
      for (let i = 0; i < 200; i++) {
        const pose = latestPose();
        if (pose && Math.hypot(tx - pose.x, tz - pose.z) <= tol) return;
        const dx = pose ? tx - pose.x : 0;
        const dz = pose ? tz - pose.z : 1;
        await cell.webSocketMessage(
          serverSocket,
          JSON.stringify({
            seq: seq++,
            forward: 0.9,
            strafe: 0,
            jump: false,
            yaw: Math.atan2(-dx, -dz),
            pitch: 0,
          }),
        );
        await new Promise((r) => setTimeout(r, 20));
      }
      throw new Error(`Did not reach (${tx}, ${tz})`);
    };

    try {
      // Walk to hall-table (2.1, -1.33) and take a seat.
      await walkTo(2.1, -1.33, 2.2);
      await cell.webSocketMessage(
        serverSocket,
        JSON.stringify({ type: "pool-join", tableId: "hall-table" }),
      );
      const isSeated = () =>
        serverSocket.sent.some(
          (m) =>
            typeof m === "object" &&
            m !== null &&
            (m as { type?: string }).type === "pool" &&
            ((m as { seats?: string[] }).seats ?? []).includes(peerId),
        );
      assert.equal(isSeated(), true);

      // Walk into hall-to-street activation radius while still seated and try portal-enter.
      await walkTo(0, 6.1, 1.5);
      await cell.webSocketMessage(
        serverSocket,
        JSON.stringify({
          type: "portal-enter",
          portalId: "hall-to-street",
          targetRoom: "street",
        }),
      );
      assert.equal(
        serverSocket.sent.some(
          (m) => (m as { type?: string }).type === "room-transition",
        ),
        false,
        "Seated player must be blocked from portal-enter even within portal range",
      );

      // Leave seat and retry portal-enter -> transition succeeds.
      await cell.webSocketMessage(
        serverSocket,
        JSON.stringify({ type: "pool-leave", tableId: "hall-table" }),
      );
      await cell.webSocketMessage(
        serverSocket,
        JSON.stringify({
          type: "portal-enter",
          portalId: "hall-to-street",
          targetRoom: "street",
        }),
      );
      const transition = serverSocket.sent.find(
        (m) => (m as { type?: string }).type === "room-transition",
      ) as { targetRoom?: string } | undefined;
      assert.equal(transition?.targetRoom, "street");
    } finally {
      await cell.webSocketClose(serverSocket);
    }
  } finally {
    globals.restore();
  }
});

test("BundleSession clears portalPending after timeout if server drops portal-enter", async (t) => {
  const gardenBytes = await readFile(
    new URL("../content/systems-garden.bin", import.meta.url),
  );
  const runtime = await createBundleRoomRuntime(gardenBytes);
  const sent: Record<string, unknown>[] = [];
  const view: BundleSessionView = {
    setWorld() {},
    applyNetworkStates() {},
    applyLocalStates() {},
    releaseLocalState() {},
    applyLifecycle() {},
    applyManipulationState() {},
    setViewAngles() {},
    interactionTarget: () => null,
    updateAudio() {},
  };
  const session = createBundleSession({
    bundle: runtime.bundle,
    view,
    send: (msg) => sent.push(msg),
    onTransition: () => {},
  });

  try {
    const joined = runtime.join("p1", "street-door");
    session.handleMessage(joined.world);
    await session.whenReady();

    t.mock.timers.enable({ apis: ["setTimeout"] });

    session.triggerUse();
    session.triggerUse();
    assert.equal(
      sent.filter((m) => m.type === "portal-enter").length,
      1,
      "duplicate portal-enter blocked while pending",
    );

    t.mock.timers.tick(2000);
    session.triggerUse();
    assert.equal(
      sent.filter((m) => m.type === "portal-enter").length,
      2,
      "portalPending cleared after 2s timeout when no room-transition arrived",
    );
  } finally {
    session.dispose();
    runtime.dispose();
  }
});

test("WorldRoomCell step() guards against concurrent last-peer leave and BundleRoomRuntime disposal", async () => {
  const workerModule = await loadBundledWorkerModule();
  const globals = installFakeWorkerGlobals();
  try {
    const origin = "https://world.example";
    const env = {
      HARRHY_WORLD_ORIGIN: origin,
      ASSETS: {
        fetch: () => new globals.OriginalResponse(null, { status: 404 }),
      },
    };
    const healthRes = await workerModule.default.fetch(
      new Request(`${origin}/healthz?room=systems-garden`),
      env,
    );
    const health = (await healthRes.json()) as { revision: string };
    const cell = new workerModule.WorldRoomCell(
      {
        getWebSockets: () => [],
        acceptWebSocket() {},
      },
      env,
    ) as unknown as {
      fetch(req: Request): Promise<Response>;
      webSocketMessage(sock: unknown, payload: string): Promise<void>;
      webSocketClose(sock: unknown): Promise<void>;
      step(): Promise<void>;
    };
    const res = await cell.fetch(
      new Request(
        `${origin}/room?room=systems-garden&revision=${encodeURIComponent(health.revision)}`,
        { headers: { Origin: origin, Upgrade: "websocket" } },
      ),
    );
    assert.equal(res.status, 101);
    const sock = globals.getLastPair()![1];
    await cell.webSocketMessage(
      sock,
      JSON.stringify({ type: "hello", resumeToken: crypto.randomUUID() }),
    );
    // Start step() and concurrently close the last peer so releaseEmptyRoom() disposes bundleRoom.
    const stepPromise = cell.step();
    await cell.webSocketClose(sock);
    await stepPromise;
  } finally {
    globals.restore();
  }
});
