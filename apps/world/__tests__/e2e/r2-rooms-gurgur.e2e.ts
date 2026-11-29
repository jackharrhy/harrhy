import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { WorldAudio, type WorldAudioState } from "../../app/gurgur/audio.ts";
import { NETWORK_FLAG_HELD } from "../../shared/gurgur/config.ts";
import {
  decodeWorldBundle,
  type WorldBundle,
} from "../../shared/gurgur/world.ts";
import {
  bundleIdKey,
  connectRawWorldSocket,
  expectWsRejection,
  fetchRoomRevision,
  httpGetStatus,
  joinWorldRoom,
  resolveTargetDir,
  startWorldWorker,
  type BundleRuntimeEntityRef,
  type WorldRoomClient,
  type WorldWorkerHandle,
} from "./lib/harness.ts";

let workerPromise: Promise<WorldWorkerHandle> | null = null;
let bundlePromise: Promise<WorldBundle> | null = null;

function getWorker(): Promise<WorldWorkerHandle> {
  workerPromise ??= startWorldWorker();
  return workerPromise;
}

function getSystemsGardenBundle(): Promise<WorldBundle> {
  bundlePromise ??= readFile(
    join(resolveTargetDir(), "apps/world/content/systems-garden.bin"),
  ).then((bytes) => decodeWorldBundle(bytes));
  return bundlePromise;
}

after(async () => {
  if (!workerPromise) return;
  const worker = await workerPromise.catch(() => null);
  await worker?.stop();
});

function findBundleEntityRef(
  client: WorldRoomClient,
  bundle: WorldBundle,
  predicate: (
    entity: WorldBundle["entities"][number],
    ref: BundleRuntimeEntityRef,
  ) => boolean,
):
  | {
      readonly ref: BundleRuntimeEntityRef;
      readonly entity: WorldBundle["entities"][number];
      readonly center: {
        readonly x: number;
        readonly y: number;
        readonly z: number;
      };
    }
  | undefined {
  for (const ref of client.bundleEntities) {
    if (ref.kind !== "world-entity" || ref.entityIndex === undefined) continue;
    const entity = bundle.entities[ref.entityIndex];
    if (!entity || !predicate(entity, ref)) continue;
    const brushIdx =
      entity.body && "brushIndices" in entity.body
        ? entity.body.brushIndices[0]
        : undefined;
    const center =
      brushIdx !== undefined
        ? bundle.brushes[brushIdx]!.center
        : (entity.origin ?? { x: 0, y: 0, z: 0 });
    return { ref, entity, center };
  }
  return undefined;
}

function getBodyPosition(
  client: WorldRoomClient,
  ref: BundleRuntimeEntityRef,
): { readonly x: number; readonly y: number; readonly z: number } | undefined {
  const state = client.bundleStates.get(bundleIdKey(ref.id));
  return state?.position as
    | { readonly x: number; readonly y: number; readonly z: number }
    | undefined;
}

function getBodyFlags(
  client: WorldRoomClient,
  ref: BundleRuntimeEntityRef,
): number {
  const state = client.bundleStates.get(bundleIdKey(ref.id));
  return Number(state?.flags ?? 0);
}

async function measureJumpPeakY(client: WorldRoomClient): Promise<number> {
  await client.waitFor(
    () => Boolean(client.pose?.grounded),
    "player grounded before jump",
    5_000,
  );
  let peakY = client.pose!.y;
  client.sendInput({ jump: true });
  const deadline = performance.now() + 2_200;
  let leftGround = false;
  while (performance.now() < deadline) {
    const y = client.pose?.y ?? peakY;
    if (y > peakY) peakY = y;
    if (!client.pose?.grounded) leftGround = true;
    if (leftGround && client.pose?.grounded) break;
    await delay(20);
  }
  return peakY;
}

describe("Tier 1: R2.1–R2.2 Multi-Room Routing & Gurgur Mechanics Coverage", () => {
  it("R2.1-T1-01: home and /rooms/hall return nonce-protected HTML shell and static assets", async () => {
    const worker = await getWorker();
    for (const path of ["/", "/rooms/hall"]) {
      const res = await fetch(`${worker.baseUrl}${path}`);
      assert.equal(res.status, 200, `Expected 200 for ${path}`);
      assert.match(res.headers.get("cache-control") ?? "", /no-store/);
      const csp = res.headers.get("content-security-policy") ?? "";
      const nonceMatch = /script-src [^;]*'nonce-([^']+)'/.exec(csp);
      assert.ok(nonceMatch?.[1], `Missing script-src nonce in CSP for ${path}`);
      const html = await res.text();
      assert.ok(
        html.includes(`nonce="${nonceMatch[1]}" src="/assets/boot.js"`),
        `HTML missing nonce-tagged boot script on ${path}`,
      );
    }
    const bootRes = await fetch(`${worker.baseUrl}/assets/boot.js`);
    assert.equal(bootRes.status, 200);
    assert.equal(bootRes.headers.get("x-content-type-options"), "nosniff");
  });

  it("R2.1-T1-02: /rooms/street and /rooms/systems-garden serve room-scoped HTML documents", async () => {
    const worker = await getWorker();
    for (const roomId of ["street", "systems-garden"]) {
      const res = await fetch(`${worker.baseUrl}/rooms/${roomId}`);
      assert.equal(
        res.status,
        200,
        `Expected 200 for /rooms/${roomId}, got ${res.status}`,
      );
      assert.match(res.headers.get("cache-control") ?? "", /no-store/);
      const csp = res.headers.get("content-security-policy") ?? "";
      assert.match(csp, /script-src [^;]*'nonce-[^']+'/);
      const html = await res.text();
      assert.ok(
        html.includes(roomId),
        `/rooms/${roomId} HTML shell should reference room '${roomId}'`,
      );
    }
  });

  it("R2.1-T1-03: /healthz and /maps/:roomId.{bsp,bin} serve valid room revisions and binary bytes", async () => {
    const worker = await getWorker();
    const cases = [
      {
        roomId: "hall",
        mapKind: "bsp",
        revPattern: /^bsp30-/,
        mapPath: "/maps/hall.bsp",
      },
      {
        roomId: "systems-garden",
        mapKind: "world-bundle",
        revPattern: /^[0-9a-f]{64}$/,
        mapPath: "/maps/systems-garden.bin",
      },
    ] as const;
    for (const c of cases) {
      const healthRes = await fetch(
        `${worker.baseUrl}/healthz?room=${encodeURIComponent(c.roomId)}`,
        { cache: "no-store" },
      );
      assert.equal(healthRes.status, 200);
      const health = (await healthRes.json()) as {
        readonly status?: string;
        readonly room?: string;
        readonly map?: string;
        readonly revision?: string;
      };
      assert.equal(health.status, "ready");
      assert.equal(health.room, c.roomId);
      assert.equal(health.map, c.mapKind);
      assert.ok(health.revision, `Missing revision for ${c.roomId}`);
      assert.match(health.revision, c.revPattern);

      const mapRes = await fetch(`${worker.baseUrl}${c.mapPath}`);
      assert.equal(mapRes.status, 200, `Expected 200 for ${c.mapPath}`);
      assert.equal(
        mapRes.headers.get("content-type")?.split(";")[0],
        "application/octet-stream",
      );
      assert.equal(mapRes.headers.get("x-content-type-options"), "nosniff");
      const bytes = Buffer.from(await mapRes.arrayBuffer());
      assert.ok(bytes.length > 100, `${c.mapPath} should be non-empty`);
      const headRes = await fetch(`${worker.baseUrl}${c.mapPath}`, {
        method: "HEAD",
      });
      assert.equal(headRes.status, 200);
      assert.equal(headRes.headers.get("content-length"), String(bytes.length));
    }
  });

  it("R2.1-T1-04: room-scoped WebSocket admission delivers welcome, roster, motion, and tables", async () => {
    const worker = await getWorker();
    const client = await joinWorldRoom(worker.baseUrl, { room: "hall" });
    try {
      assert.ok(client.id.length > 0);
      assert.ok(client.roster.includes(client.id));
      assert.ok(client.pose !== null);
      assert.ok(client.tables.size > 0, "Expected hall table snapshots");
    } finally {
      client.close();
    }
  });

  it("R2.1-T1-05: separate rooms isolate Durable Object rosters and motion snapshots", async () => {
    const worker = await getWorker();
    const hallPeer = await joinWorldRoom(worker.baseUrl, { room: "hall" });
    const gardenPeer = await joinWorldRoom(worker.baseUrl, {
      room: "systems-garden",
    });
    try {
      await delay(150);
      assert.equal(
        hallPeer.roster.includes(gardenPeer.id),
        false,
        "hall roster must not include systems-garden peer",
      );
      assert.equal(
        gardenPeer.roster.includes(hallPeer.id),
        false,
        "systems-garden roster must not include hall peer",
      );
    } finally {
      hallPeer.close();
      gardenPeer.close();
    }
  });

  it("R2.2-T1-01: systems-garden loads systems-garden.map spawn and interactive entities", async () => {
    const worker = await getWorker();
    const bundle = await getSystemsGardenBundle();
    const client = await joinWorldRoom(worker.baseUrl, {
      room: "systems-garden",
    });
    try {
      assert.ok(client.pose, "Expected initial pose in systems-garden");
      await client.waitFor(
        () => Boolean(client.pose?.grounded),
        "player lands at systems-garden spawn",
        5_000,
      );
      assert.ok(Math.abs(client.pose.x) < 1.5, "Expected spawn near x=0");
      assert.ok(Math.abs(client.pose.z) < 1.5, "Expected spawn near z=0");
      assert.ok(
        client.bundleEntities.length > 0,
        "systems-garden must deliver bundle-world runtimeEntities",
      );
      assert.ok(
        findBundleEntityRef(
          client,
          bundle,
          (e) => e.kind === "linear-mover" && e.targetName === "door_1",
        ),
        "systems-garden must expose func_door entities",
      );
      assert.ok(
        findBundleEntityRef(client, bundle, (e) => e.kind === "physics-prop"),
        "systems-garden must expose func_physics entities",
      );
      assert.ok(
        bundle.entities.some((e) => e.kind === "trigger" && e.mode === "once"),
        "systems-garden must include trigger_once",
      );
      assert.ok(
        bundle.entities.some(
          (e) => e.kind === "trigger" && e.mode === "multiple",
        ),
        "systems-garden must include trigger_multiple",
      );
      assert.ok(
        bundle.entities.some((e) => e.kind === "gravity-field"),
        "systems-garden must include trigger_gravity",
      );
    } finally {
      client.close();
    }
  });

  it("R2.2-T1-02: activating func_button opens linked func_door and resets after wait", async () => {
    const worker = await getWorker();
    const bundle = await getSystemsGardenBundle();
    const client = await joinWorldRoom(worker.baseUrl, {
      room: "systems-garden",
    });
    try {
      const button = findBundleEntityRef(
        client,
        bundle,
        (e) => e.kind === "button" && e.target === "door_1",
      );
      const door = findBundleEntityRef(
        client,
        bundle,
        (e) => e.kind === "linear-mover" && e.targetName === "door_1",
      );
      assert.ok(button, "Expected func_button targeting door_1");
      assert.ok(door, "Expected func_door door_1");
      const closedY = getBodyPosition(client, door.ref)!.y;

      await client.walkTo(
        button.center.x + 0.5,
        button.center.z - 1.5,
        0.8,
        8_000,
      );
      client.sendUseRequest(button.ref.id);
      await client.waitFor(
        () => (getBodyPosition(client, door.ref)?.y ?? closedY) > closedY + 1.0,
        "door_1 opens after func_button use-request",
        5_000,
      );
      await client.waitFor(
        () => (getBodyPosition(client, door.ref)?.y ?? 99) < closedY + 0.15,
        "door_1 auto-closes after wait",
        6_000,
      );
    } finally {
      client.close();
    }
  });

  it("R2.2-T1-03: trigger_once and trigger_multiple fire on entry and stop/consume appropriately", async () => {
    const worker = await getWorker();
    const bundle = await getSystemsGardenBundle();
    const audioEvents: WorldAudioState[] = [];
    const audio = new WorldAudio(
      { dylan: `${worker.baseUrl}/gurgur-audio/dylan.mp3` },
      (state) => audioEvents.push(state),
    );
    audio.setWorld(bundle);
    const client = await joinWorldRoom(worker.baseUrl, {
      room: "systems-garden",
    });
    try {
      const door3 = findBundleEntityRef(
        client,
        bundle,
        (e) => e.kind === "linear-mover" && e.targetName === "door_3",
      );
      const onceTrigger = bundle.entities.find(
        (e) => e.kind === "trigger" && e.mode === "once",
      );
      assert.ok(door3, "Expected door_3");
      assert.ok(
        onceTrigger && onceTrigger.kind === "trigger",
        "Expected trigger_once in systems-garden",
      );
      const onceCenter =
        bundle.brushes[onceTrigger.body.brushIndices[0]!]!.center;
      const closedDoor3Y = getBodyPosition(client, door3.ref)!.y;

      // Walk into trigger_once volume -> door_3 opens once and auto-closes.
      await client.walkTo(onceCenter.x, onceCenter.z, 0.6, 8_000);
      await client.waitFor(
        () =>
          (getBodyPosition(client, door3.ref)?.y ?? closedDoor3Y) >
          closedDoor3Y + 1.0,
        "door_3 opens on trigger_once entry",
        5_000,
      );
      await client.walkTo(0, -4.0, 0.8, 8_000);
      await client.waitFor(
        () =>
          (getBodyPosition(client, door3.ref)?.y ?? 99) < closedDoor3Y + 0.15,
        "door_3 closes after wait",
        6_000,
      );
      // Re-entering trigger_once must not re-open door_3.
      await client.walkTo(onceCenter.x, onceCenter.z, 0.6, 8_000);
      await delay(300);
      assert.ok(
        (getBodyPosition(client, door3.ref)?.y ?? 99) < closedDoor3Y + 0.15,
        "trigger_once must not re-fire on second entry",
      );

      // Open door_2 via the east-side func_button and walk into trigger_multiple (trigger.audio.dylan) & back out.
      const door2Button = findBundleEntityRef(
        client,
        bundle,
        (e) =>
          e.kind === "button" &&
          e.target === "door_2" &&
          (bundle.brushes[e.body.brushIndices[0]!]?.center.x ?? -99) > -9.45,
      );
      const door2 = findBundleEntityRef(
        client,
        bundle,
        (e) => e.kind === "linear-mover" && e.targetName === "door_2",
      );
      assert.ok(door2Button && door2, "Expected door_2 and its button");
      const closedDoor2Y = getBodyPosition(client, door2.ref)!.y;
      await client.walkTo(
        door2Button.center.x + 1.0,
        door2Button.center.z,
        0.7,
        8_000,
      );
      client.sendUseRequest(door2Button.ref.id);
      await client.waitFor(
        () =>
          (getBodyPosition(client, door2.ref)?.y ?? closedDoor2Y) >
          closedDoor2Y + 1.0,
        "door_2 opens before entering west room",
        5_000,
      );
      await client.walkTo(-11.5, -3.25, 0.8, 8_000);
      audio.update({
        x: client.pose!.x,
        y: client.pose!.y,
        z: client.pose!.z,
      });
      assert.ok(
        audioEvents.some((s) => s.asset === "dylan"),
        "trigger_multiple activates ambient_audio on entry",
      );
      await client.walkTo(-7.0, -3.25, 0.8, 8_000);
      audio.update({
        x: client.pose!.x,
        y: client.pose!.y,
        z: client.pose!.z,
      });
      assert.equal(
        audioEvents.at(-1)?.state,
        "idle",
        "trigger_multiple stops ambient_audio on exit",
      );
    } finally {
      audio.dispose();
      client.close();
    }
  });

  it("R2.2-T1-04: func_physics Box3D prop grab moves prop and releases cleanly", async () => {
    const worker = await getWorker();
    const bundle = await getSystemsGardenBundle();
    const client = await joinWorldRoom(worker.baseUrl, {
      room: "systems-garden",
    });
    try {
      await client.waitFor(
        () => Boolean(client.pose?.grounded),
        "player grounded",
        5_000,
      );
      // Step off the central crate pyramid onto the floor with capsule clearance from the outer crate.
      await client.walkTo(4.0, 0, 0.5, 8_000);
      const prop = findBundleEntityRef(client, bundle, (e, ref) => {
        if (e.kind !== "physics-prop" || e.interaction !== "grab") return false;
        const pos = getBodyPosition(client, ref);
        return (
          Boolean(pos) && pos!.x > 2.2 && pos!.x < 2.8 && Math.abs(pos!.z) < 0.5
        );
      });
      assert.ok(
        prop,
        "Expected unobstructed outer grabbable func_physics prop",
      );
      const startPos = getBodyPosition(client, prop.ref)!;

      const reqId = client.beginManipulation(
        prop.ref.id,
        prop.ref.authorityVersion,
        1.5,
      );
      const claimed = await client.waitMessage(
        (m) =>
          m.type === "manipulation-changed" &&
          m.requestId === reqId &&
          m.manipulatorPlayerId !== null,
        "manipulation-changed claim accepted",
      );
      const claimVersion = Number(claimed.claimVersion);
      assert.ok(claimVersion >= 1);
      await client.waitFor(
        () => (getBodyFlags(client, prop.ref) & NETWORK_FLAG_HELD) !== 0,
        "held flag set on claimed prop",
      );

      const targetY = startPos.y + 0.65;
      client.updateManipulation({
        target: prop.ref.id,
        authorityVersion: prop.ref.authorityVersion,
        claimVersion,
        targetPosition: { x: startPos.x, y: targetY, z: startPos.z },
      });
      await client.waitFor(
        () =>
          (getBodyPosition(client, prop.ref)?.y ?? startPos.y) >
          startPos.y + 0.25,
        "prop lifts toward targetPosition",
      );

      client.dropManipulation(
        prop.ref.id,
        prop.ref.authorityVersion,
        claimVersion,
      );
      await client.waitMessage(
        (m) =>
          m.type === "manipulation-changed" &&
          (m.target as { readonly index?: number })?.index ===
            prop.ref.id.index &&
          m.manipulatorPlayerId === null,
        "manipulation-changed drop confirmed",
      );
      await client.waitFor(
        () => (getBodyFlags(client, prop.ref) & NETWORK_FLAG_HELD) === 0,
        "held flag cleared after drop",
      );
    } finally {
      client.close();
    }
  });

  it("R2.2-T1-05: trigger_gravity updates gravity factor inside volume and restores 1 on exit", async () => {
    const worker = await getWorker();
    const bundle = await getSystemsGardenBundle();
    const client = await joinWorldRoom(worker.baseUrl, {
      room: "systems-garden",
    });
    try {
      const gravEntity = bundle.entities.find(
        (e) => e.kind === "gravity-field",
      );
      assert.ok(
        gravEntity && gravEntity.kind === "gravity-field",
        "Expected trigger_gravity volume in systems-garden",
      );
      const gravCenter =
        bundle.brushes[gravEntity.body.brushIndices[0]!]!.center;

      // Measure baseline jump apex outside trigger_gravity.
      await client.walkTo(0, 3.8, 0.7, 8_000);
      const normalPeakY = await measureJumpPeakY(client);

      // Walk inside trigger_gravity (gravityFactor=0.25) and verify higher jump apex.
      await client.walkTo(gravCenter.x, gravCenter.z, 0.7, 8_000);
      await delay(150);
      const lowGravPeakY = await measureJumpPeakY(client);
      assert.ok(
        lowGravPeakY > normalPeakY + 0.6,
        `Expected low-gravity jump apex (${lowGravPeakY.toFixed(2)}) > baseline (${normalPeakY.toFixed(2)}) + 0.6`,
      );

      // Walk outside trigger_gravity and verify normal gravity restores.
      await client.walkTo(1.5, gravCenter.z, 0.7, 8_000);
      await delay(150);
      const restoredPeakY = await measureJumpPeakY(client);
      assert.ok(
        restoredPeakY < lowGravPeakY - 0.5,
        `Expected restored jump apex (${restoredPeakY.toFixed(2)}) < low-grav (${lowGravPeakY.toFixed(2)}) - 0.5`,
      );
    } finally {
      client.close();
    }
  });
});

describe("Tier 2: R2.1–R2.2 Multi-Room & Gurgur Boundary Cases", () => {
  it("R2.1-T2-01: unconfigured or trailing-slash HARRHY_WORLD_ORIGIN returns 503", async () => {
    const omitted = await startWorldWorker({
      omitWorldOrigin: true,
      allowUnconfiguredOrigin: true,
    });
    try {
      assert.equal((await fetch(`${omitted.baseUrl}/`)).status, 503);
      assert.equal((await fetch(`${omitted.baseUrl}/room`)).status, 503);
    } finally {
      await omitted.stop();
    }

    const trailing = await startWorldWorker({
      worldOriginOverride: "http://127.0.0.1:49999/",
      allowUnconfiguredOrigin: true,
    });
    try {
      assert.equal((await fetch(`${trailing.baseUrl}/`)).status, 503);
    } finally {
      await trailing.stop();
    }
  });

  it("R2.1-T2-02: unknown rooms, path traversal, and missing BSPs return 404 safely", async () => {
    const worker = await getWorker();
    for (const path of [
      "/rooms/nonexistent",
      "/rooms/..%2F..%2Fetc",
      "/maps/nonexistent.bsp",
    ]) {
      const res = await fetch(`${worker.baseUrl}${path}`);
      assert.equal(res.status, 404, `Expected 404 for ${path}`);
    }
    await expectWsRejection(
      worker.baseUrl,
      "/room?room=nonexistent&revision=x",
      {
        origin: worker.baseUrl,
        expectedStatus: 404,
      },
    );
  });

  it("R2.1-T2-03: WS /room rejects bad Origin (403), subprotocol (400), non-WS (426), and stale revision (409)", async () => {
    const worker = await getWorker();
    assert.equal(await httpGetStatus(`${worker.baseUrl}/room`), 426);
    const rev = await fetchRoomRevision(worker.baseUrl, "hall");
    await expectWsRejection(worker.baseUrl, `/room?room=hall&revision=${rev}`, {
      expectedStatus: 403,
    });
    await expectWsRejection(worker.baseUrl, `/room?room=hall&revision=${rev}`, {
      origin: `${worker.baseUrl}/`,
      expectedStatus: 403,
    });
    await expectWsRejection(worker.baseUrl, `/room?room=hall&revision=${rev}`, {
      origin: worker.baseUrl,
      protocols: ["unsupported"],
      expectedStatus: 400,
    });
    await expectWsRejection(worker.baseUrl, "/room?room=hall&revision=stale", {
      origin: worker.baseUrl,
      expectedStatus: 409,
    });
  });

  it(
    "R2.1-T2-04: WS closes with 4003 on bad/timed-out hello, 4009 on oversize (>512B), 4008 on >120 msg/s",
    { timeout: 20_000 },
    async () => {
      const worker = await getWorker();
      const rev = await fetchRoomRevision(worker.baseUrl, "hall");
      const badToken = await connectRawWorldSocket(
        worker.baseUrl,
        `/room?room=hall&revision=${rev}`,
      );
      try {
        badToken.send(JSON.stringify({ type: "hello", resumeToken: "bad-id" }));
        assert.equal((await badToken.waitClose()).code, 4003);
      } finally {
        badToken.close();
      }

      const silent = await connectRawWorldSocket(
        worker.baseUrl,
        `/room?room=hall&revision=${rev}`,
      );
      try {
        assert.equal((await silent.waitClose(10_000)).code, 4003);
      } finally {
        silent.close();
      }

      const oversize = await joinWorldRoom(worker.baseUrl, {
        room: "hall",
        revision: rev,
      });
      try {
        oversize.ws.send(Buffer.alloc(513));
        assert.equal((await oversize.waitClose()).code, 4009);
      } finally {
        oversize.close();
      }

      const flood = await joinWorldRoom(worker.baseUrl, {
        room: "hall",
        revision: rev,
      });
      try {
        for (let i = 0; i < 125; i += 1) {
          flood.sendInput({ forward: 0 });
        }
        assert.equal((await flood.waitClose()).code, 4008);
      } finally {
        flood.close();
      }
    },
  );

  it("R2.1-T2-05: 13th concurrent room peer closes 4012; duplicate resumeToken replaces with 4002", async () => {
    const worker = await getWorker();
    const rev = await fetchRoomRevision(worker.baseUrl, "hall");
    const peers: WorldRoomClient[] = [];
    try {
      for (let i = 0; i < 12; i += 1) {
        peers.push(
          await joinWorldRoom(worker.baseUrl, { room: "hall", revision: rev }),
        );
      }
      const thirteenth = await connectRawWorldSocket(
        worker.baseUrl,
        `/room?room=hall&revision=${rev}`,
      );
      try {
        thirteenth.send(
          JSON.stringify({ type: "hello", resumeToken: randomUUID() }),
        );
        assert.equal((await thirteenth.waitClose()).code, 4012);
      } finally {
        thirteenth.close();
      }

      const targetToken = peers[0]!.resumeToken;
      const oldClosePromise = peers[0]!.waitClose();
      const replacement = await joinWorldRoom(worker.baseUrl, {
        room: "hall",
        revision: rev,
        resumeToken: targetToken,
      });
      peers.push(replacement);
      assert.equal((await oldClosePromise).code, 4002);
      assert.equal(replacement.id, peers[0]!.id);
    } finally {
      for (const p of peers) p.close();
    }
  });

  it("R2.1-T2-06: unsupported HTTP methods return 405 and missing/internal paths return 404", async () => {
    const worker = await getWorker();
    assert.equal(
      (await fetch(`${worker.baseUrl}/`, { method: "POST" })).status,
      405,
    );
    assert.equal(
      (await fetch(`${worker.baseUrl}/healthz`, { method: "PUT" })).status,
      405,
    );
    for (const missing of ["/assets/absent.js", "/celld/worker.ts"]) {
      assert.equal((await fetch(`${worker.baseUrl}${missing}`)).status, 404);
    }
  });

  it("R2.2-T2-01: out-of-range (>4.25m) Box3D grab and distant func_button activation are rejected", async () => {
    const worker = await getWorker();
    const bundle = await getSystemsGardenBundle();
    const client = await joinWorldRoom(worker.baseUrl, {
      room: "systems-garden",
    });
    try {
      await client.waitFor(
        () => Boolean(client.pose?.grounded),
        "player grounded in systems-garden",
        5_000,
      );
      const prop = findBundleEntityRef(client, bundle, (e, ref) => {
        if (e.kind !== "physics-prop" || e.interaction !== "grab") return false;
        const pos = getBodyPosition(client, ref);
        return (
          Boolean(pos) && pos!.x > 2.2 && pos!.x < 2.8 && Math.abs(pos!.z) < 0.5
        );
      });
      const button = findBundleEntityRef(
        client,
        bundle,
        (e) => e.kind === "button" && e.target === "door_1",
      );
      const door = findBundleEntityRef(
        client,
        bundle,
        (e) => e.kind === "linear-mover" && e.targetName === "door_1",
      );
      assert.ok(prop, "Expected outer grabbable func_physics prop");
      assert.ok(button && door, "Expected func_button and door_1");

      // Walk to (-2.5, 3.8): >4.25m from outer prop (~2.5, 0) and >3.25m from door_1 button.
      await client.walkTo(-2.5, 3.8, 0.8, 8_000);
      const propPos = getBodyPosition(client, prop.ref)!;
      assert.ok(
        Math.hypot(client.pose!.x - propPos.x, client.pose!.z - propPos.z) >
          4.25,
        "Expected player >4.25m from outer prop",
      );
      assert.ok(
        Math.hypot(
          client.pose!.x - button.center.x,
          client.pose!.z - button.center.z,
        ) > 3.25,
        "Expected player >3.25m from func_button",
      );

      const reqId = client.beginManipulation(
        prop.ref.id,
        prop.ref.authorityVersion,
        1.5,
      );
      const denied = await client.waitMessage(
        (m) => m.type === "manipulation-denied" && m.requestId === reqId,
        "out-of-range manipulation-denied",
      );
      assert.equal(denied.reason, "out-of-range");

      const closedY = getBodyPosition(client, door.ref)!.y;
      client.sendUseRequest(button.ref.id);
      await delay(300);
      assert.ok(
        (getBodyPosition(client, door.ref)?.y ?? closedY) < closedY + 0.1,
        "distant func_button activation (>3.25m) must leave door_1 closed",
      );
    } finally {
      client.close();
    }
  });

  it("R2.2-T2-02: concurrent grab contention returns busy and preserves holder ownership", async () => {
    const worker = await getWorker();
    const bundle = await getSystemsGardenBundle();
    const a = await joinWorldRoom(worker.baseUrl, { room: "systems-garden" });
    const b = await joinWorldRoom(worker.baseUrl, { room: "systems-garden" });
    try {
      await Promise.all([
        a.waitFor(() => Boolean(a.pose?.grounded), "A grounded", 5_000),
        b.waitFor(() => Boolean(b.pose?.grounded), "B grounded", 5_000),
      ]);
      await Promise.all([
        a.walkTo(3.8, 0.7, 0.6, 8_000),
        b.walkTo(3.8, -0.7, 0.6, 8_000),
      ]);
      const prop = findBundleEntityRef(a, bundle, (e, ref) => {
        if (e.kind !== "physics-prop" || e.interaction !== "grab") return false;
        const pos = getBodyPosition(a, ref);
        return (
          Boolean(pos) && pos!.x > 2.2 && pos!.x < 2.8 && Math.abs(pos!.z) < 0.5
        );
      });
      assert.ok(prop, "Expected outer grabbable func_physics prop");
      const startPos = getBodyPosition(a, prop.ref)!;

      const reqA = a.beginManipulation(
        prop.ref.id,
        prop.ref.authorityVersion,
        1.5,
      );
      const claimed = await a.waitMessage(
        (m) =>
          m.type === "manipulation-changed" &&
          m.requestId === reqA &&
          m.manipulatorPlayerId !== null,
        "A claims prop",
      );
      const claimVersion = Number(claimed.claimVersion);
      await a.waitFor(
        () => (getBodyFlags(a, prop.ref) & NETWORK_FLAG_HELD) !== 0,
        "held flag set on claimed prop",
      );

      const reqB = b.beginManipulation(
        prop.ref.id,
        prop.ref.authorityVersion,
        1.5,
      );
      const busyMsg = await b.waitMessage(
        (m) => m.type === "manipulation-denied" && m.requestId === reqB,
        "B receives busy rejection",
      );
      assert.equal(busyMsg.reason, "busy");

      // Holder A retains ownership and can still manipulate the prop.
      assert.notEqual(getBodyFlags(a, prop.ref) & NETWORK_FLAG_HELD, 0);
      a.updateManipulation({
        target: prop.ref.id,
        authorityVersion: prop.ref.authorityVersion,
        claimVersion,
        targetPosition: { x: startPos.x, y: startPos.y + 0.65, z: startPos.z },
      });
      await a.waitFor(
        () =>
          (getBodyPosition(a, prop.ref)?.y ?? startPos.y) > startPos.y + 0.2,
        "holder A still moves prop after B busy rejection",
      );
    } finally {
      a.close();
      b.close();
    }
  });

  it("R2.2-T2-03: invalid localAnchor and out-of-bounds targetPosition are rejected safely", async () => {
    const worker = await getWorker();
    const bundle = await getSystemsGardenBundle();
    const client = await joinWorldRoom(worker.baseUrl, {
      room: "systems-garden",
    });
    try {
      await client.waitFor(
        () => Boolean(client.pose?.grounded),
        "player grounded",
        5_000,
      );
      await client.walkTo(4.0, 0, 0.5, 8_000);
      const prop = findBundleEntityRef(client, bundle, (e, ref) => {
        if (e.kind !== "physics-prop" || e.interaction !== "grab") return false;
        const pos = getBodyPosition(client, ref);
        return (
          Boolean(pos) && pos!.x > 2.2 && pos!.x < 2.8 && Math.abs(pos!.z) < 0.5
        );
      });
      assert.ok(prop, "Expected outer grabbable func_physics prop");

      const badReq = client.beginManipulation(
        prop.ref.id,
        prop.ref.authorityVersion,
        1.5,
        { x: 99, y: 99, z: 99 },
      );
      const denied = await client.waitMessage(
        (m) => m.type === "manipulation-denied" && m.requestId === badReq,
        "invalid anchor rejected",
      );
      assert.equal(denied.reason, "unavailable");

      const goodReq = client.beginManipulation(
        prop.ref.id,
        prop.ref.authorityVersion,
        1.5,
      );
      const claimed = await client.waitMessage(
        (m) =>
          m.type === "manipulation-changed" &&
          m.requestId === goodReq &&
          m.manipulatorPlayerId !== null,
        "valid claim accepted",
      );
      const claimVersion = Number(claimed.claimVersion);
      client.updateManipulation({
        target: prop.ref.id,
        authorityVersion: prop.ref.authorityVersion,
        claimVersion,
        targetPosition: { x: 25_000, y: 0, z: 0 },
      });
      await delay(200);
      const updatedPos = getBodyPosition(client, prop.ref);
      assert.ok(
        updatedPos && Math.abs(updatedPos.x) < 1000,
        "prop must reject out-of-bounds targetPosition > 10_000",
      );
    } finally {
      client.close();
    }
  });

  it("R2.2-T2-04: manipulation auto-releases after 1.5s update silence", async () => {
    const worker = await getWorker();
    const bundle = await getSystemsGardenBundle();
    const client = await joinWorldRoom(worker.baseUrl, {
      room: "systems-garden",
    });
    try {
      await client.waitFor(
        () => Boolean(client.pose?.grounded),
        "player grounded",
        5_000,
      );
      await client.walkTo(4.0, 0, 0.5, 8_000);
      const prop = findBundleEntityRef(client, bundle, (e, ref) => {
        if (e.kind !== "physics-prop" || e.interaction !== "grab") return false;
        const pos = getBodyPosition(client, ref);
        return (
          Boolean(pos) && pos!.x > 2.2 && pos!.x < 2.8 && Math.abs(pos!.z) < 0.5
        );
      });
      assert.ok(prop, "Expected outer grabbable func_physics prop");

      const reqId = client.beginManipulation(
        prop.ref.id,
        prop.ref.authorityVersion,
        1.5,
      );
      await client.waitMessage(
        (m) =>
          m.type === "manipulation-changed" &&
          m.requestId === reqId &&
          m.manipulatorPlayerId !== null,
        "prop claimed",
      );
      await client.waitFor(
        () => (getBodyFlags(client, prop.ref) & NETWORK_FLAG_HELD) !== 0,
        "held flag set",
      );

      await client.waitMessage(
        (m) =>
          m.type === "manipulation-changed" &&
          (m.target as { readonly index?: number })?.index ===
            prop.ref.id.index &&
          m.manipulatorPlayerId === null,
        "prop auto-released after 1.5s silence",
        5_000,
      );
      await client.waitFor(
        () => (getBodyFlags(client, prop.ref) & NETWORK_FLAG_HELD) === 0,
        "held flag cleared after auto-release",
      );
    } finally {
      client.close();
    }
  });

  it("R2.2-T2-05: trigger_once fires only once and func_button enforces cooldown", async () => {
    const worker = await getWorker();
    const bundle = await getSystemsGardenBundle();
    const client = await joinWorldRoom(worker.baseUrl, {
      room: "systems-garden",
    });
    try {
      const button = findBundleEntityRef(
        client,
        bundle,
        (e) => e.kind === "button" && e.target === "door_1",
      );
      const door1 = findBundleEntityRef(
        client,
        bundle,
        (e) => e.kind === "linear-mover" && e.targetName === "door_1",
      );
      const door3 = findBundleEntityRef(
        client,
        bundle,
        (e) => e.kind === "linear-mover" && e.targetName === "door_3",
      );
      const onceTrigger = bundle.entities.find(
        (e) => e.kind === "trigger" && e.mode === "once",
      );
      assert.ok(button && door1, "Expected func_button and door_1");
      assert.ok(
        door3 && onceTrigger && onceTrigger.kind === "trigger",
        "Expected door_3 and trigger_once",
      );

      const closedDoor1Y = getBodyPosition(client, door1.ref)!.y;
      await client.walkTo(
        button.center.x + 0.5,
        button.center.z - 1.5,
        0.8,
        8_000,
      );

      // Open door_1 and wait >1s so func_button cooldown expires while door_1 is open.
      client.sendUseRequest(button.ref.id);
      await client.waitFor(
        () =>
          (getBodyPosition(client, door1.ref)?.y ?? closedDoor1Y) >
          closedDoor1Y + 1.0,
        "door_1 opens on first func_button press",
        5_000,
      );
      await delay(1_150);

      // Press button to close door_1, then immediately press again during the 1s cooldown:
      // the second press must be ignored so door_1 finishes closing without reversing open.
      client.sendUseRequest(button.ref.id);
      await delay(150);
      client.sendUseRequest(button.ref.id);
      await client.waitFor(
        () =>
          (getBodyPosition(client, door1.ref)?.y ?? 99) < closedDoor1Y + 0.15,
        "door_1 closes monotonically despite press during 1s cooldown",
        5_000,
      );

      // Once cooldown has elapsed, pressing button opens door_1 again.
      await delay(1_050);
      client.sendUseRequest(button.ref.id);
      await client.waitFor(
        () =>
          (getBodyPosition(client, door1.ref)?.y ?? closedDoor1Y) >
          closedDoor1Y + 1.0,
        "door_1 re-opens once func_button cooldown expires",
        5_000,
      );

      // trigger_once opens door_3 on first entry and stays consumed on re-entry.
      const onceCenter =
        bundle.brushes[onceTrigger.body.brushIndices[0]!]!.center;
      const closedDoor3Y = getBodyPosition(client, door3.ref)!.y;
      await client.walkTo(onceCenter.x, onceCenter.z, 0.6, 8_000);
      await client.waitFor(
        () =>
          (getBodyPosition(client, door3.ref)?.y ?? closedDoor3Y) >
          closedDoor3Y + 1.0,
        "trigger_once opens door_3 on first entry",
        5_000,
      );
      await client.walkTo(0, -4.0, 0.8, 8_000);
      await client.waitFor(
        () =>
          (getBodyPosition(client, door3.ref)?.y ?? 99) < closedDoor3Y + 0.15,
        "door_3 closes after wait",
        6_000,
      );
      await client.walkTo(onceCenter.x, onceCenter.z, 0.6, 8_000);
      await delay(300);
      assert.ok(
        (getBodyPosition(client, door3.ref)?.y ?? 99) < closedDoor3Y + 0.15,
        "trigger_once must not re-fire on second entry",
      );
    } finally {
      client.close();
    }
  });
});
