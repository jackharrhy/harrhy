import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { canPlaceCueAt } from "@harrhy/pool";
import { WorldAudio, type WorldAudioState } from "../../app/gurgur/audio.ts";
import { NETWORK_FLAG_HELD } from "../../shared/gurgur/config.ts";
import {
  decodeWorldBundle,
  type WorldBundle,
} from "../../shared/gurgur/world.ts";
import { getRoomPortals } from "../../shared/portals.ts";
import type { RoomId } from "../../shared/rooms.ts";
import {
  bundleIdKey,
  connectRadioSocket,
  createWavBytes,
  fetchRoomRevision,
  joinWorldRoom,
  launchWorldBrowser,
  resolveTargetDir,
  runCommand,
  startMock4ormServer,
  startMockRefServer,
  startMockSlidesServer,
  startWorldWorker,
  type BundleRuntimeEntityRef,
  type Mock4ormServer,
  type MockRefServer,
  type MockSlidesServer,
  type WorldRoomClient,
  type WorldWorkerHandle,
} from "./lib/harness.ts";

interface IntegrationTestContext {
  readonly mock4orm: Mock4ormServer;
  readonly mockRef: MockRefServer;
  readonly mockSlides: MockSlidesServer;
  readonly worker: WorldWorkerHandle;
}

let contextPromise: Promise<IntegrationTestContext> | null = null;
const targetDir = resolveTargetDir();

function getTestContext(): Promise<IntegrationTestContext> {
  contextPromise ??= (async () => {
    const mock4orm = await startMock4ormServer();
    const mockRef = await startMockRefServer();
    const mockSlides = await startMockSlidesServer();
    try {
      const worker = await startWorldWorker({
        origin4orm: mock4orm.origin,
        originRef: mockRef.origin,
        originSlides: mockSlides.origin,
      });
      return { mock4orm, mockRef, mockSlides, worker };
    } catch (error) {
      await mock4orm.close();
      await mockRef.close();
      await mockSlides.close();
      throw error;
    }
  })();
  return contextPromise;
}

after(async () => {
  if (!contextPromise) return;
  const ctx = await contextPromise.catch(() => null);
  if (!ctx) return;
  await ctx.worker.stop();
  await ctx.mock4orm.close();
  await ctx.mockRef.close();
  await ctx.mockSlides.close();
});

async function transitionViaPortal(
  baseUrl: string,
  client: WorldRoomClient,
  targetRoom: RoomId,
  options: {
    readonly resumeToken: string;
    readonly subject?: string;
    readonly displayName?: string;
    readonly tolerance?: number;
  },
): Promise<WorldRoomClient> {
  const portal = getRoomPortals(client.roomId as RoomId).find(
    (p) => p.targetRoom === targetRoom,
  );
  assert.ok(portal, `${targetRoom} portal in ${client.roomId}`);
  await client.walkTo(
    portal.stand.x,
    portal.stand.z,
    options.tolerance ?? 1.5,
    8_000,
  );
  client.send({
    type: "portal-enter",
    portalId: portal.id,
    targetRoom,
  });
  const directive = await client.waitMessage(
    (m) => m.type === "room-transition" && m.targetRoom === targetRoom,
    `${client.roomId}->${targetRoom} transition`,
  );
  assert.equal(directive.targetRoom, targetRoom);
  assert.equal(directive.spawn, portal.targetSpawn);
  const identity = directive.identity as
    | { readonly subject?: string; readonly displayName?: string }
    | undefined;
  if (options.subject !== undefined) {
    assert.equal(identity?.subject, options.subject);
  }
  if (options.displayName !== undefined) {
    assert.equal(identity?.displayName, options.displayName);
  }
  client.close();
  const next = await joinWorldRoom(baseUrl, {
    room: targetRoom,
    resumeToken: options.resumeToken,
    ...(options.subject ? { subject: options.subject } : {}),
    ...(options.displayName ? { displayName: options.displayName } : {}),
    spawn: directive.spawn,
  });
  assert.equal(next.resumeToken, options.resumeToken);
  if (options.subject !== undefined) {
    assert.equal(next.subject, options.subject);
  }
  if (options.displayName !== undefined) {
    assert.equal(next.displayName, options.displayName);
  }
  assert.ok(next.pose !== null);
  return next;
}

let bundlePromise: Promise<WorldBundle> | null = null;

function getSystemsGardenBundle(): Promise<WorldBundle> {
  bundlePromise ??= readFile(
    join(targetDir, "apps/world/content/systems-garden.bin"),
  ).then((bytes) => decodeWorldBundle(bytes));
  return bundlePromise;
}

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

async function releasePoolSeats(
  clients: readonly WorldRoomClient[],
  tableId: string,
): Promise<void> {
  try {
    for (const client of clients) {
      if (client.ws.readyState === client.ws.OPEN) {
        client.send({ type: "pool-leave", tableId });
      }
    }
    const observer = clients.find((c) => c.ws.readyState === c.ws.OPEN);
    if (observer) {
      await observer.waitFor(
        () =>
          clients.every(
            (c) =>
              !(
                (observer.tables.get(tableId)?.seats as string[] | undefined) ??
                []
              ).includes(c.id),
          ),
        `pool seats released on ${tableId}`,
        3_000,
      );
    }
  } catch {
    // Best-effort cleanup before closing sockets.
  } finally {
    for (const client of clients) client.close();
  }
}

async function releaseChessSeats(
  clients: readonly WorldRoomClient[],
  tableId: string,
): Promise<void> {
  try {
    for (const client of clients) {
      if (client.ws.readyState === client.ws.OPEN) {
        client.send({ type: "chess-leave", tableId });
      }
    }
    const observer = clients.find((c) => c.ws.readyState === c.ws.OPEN);
    if (observer) {
      await observer.waitFor(
        () =>
          clients.every(
            (c) =>
              !(
                (observer.tables.get(tableId)?.seats as string[] | undefined) ??
                []
              ).includes(c.id),
          ),
        `chess seats released on ${tableId}`,
        3_000,
      );
    }
  } catch {
    // Best-effort cleanup before closing sockets.
  } finally {
    for (const client of clients) client.close();
  }
}

interface PoolBallView {
  readonly id: number;
  readonly x: number;
  readonly z: number;
  readonly pocketed?: boolean;
}

interface PoolSnapshotView {
  readonly type: "pool";
  readonly table: {
    readonly id: string;
    readonly x: number;
    readonly y: number;
    readonly z: number;
    readonly houseBot?: boolean;
  };
  readonly balls: readonly PoolBallView[];
  readonly seats: readonly string[];
  readonly turn: string | null;
  readonly turnToken: number;
  readonly phase:
    | "waiting"
    | "aiming"
    | "rolling"
    | "ball-in-hand"
    | "finished";
  readonly winner: string | null;
  readonly cue?: {
    readonly id: string;
    readonly yaw: number;
    readonly power: number;
    readonly placement?: { readonly x: number; readonly z: number };
  };
  readonly rematchReady?: readonly string[];
}

function getPool(client: WorldRoomClient, tableId: string): PoolSnapshotView {
  const raw = client.tables.get(tableId);
  assert.ok(raw && raw.type === "pool", `Missing pool table '${tableId}'`);
  return raw as unknown as PoolSnapshotView;
}

function segmentClear(
  balls: readonly PoolBallView[],
  ax: number,
  az: number,
  bx: number,
  bz: number,
  ignoreIds: ReadonlySet<number>,
): boolean {
  const vx = bx - ax;
  const vz = bz - az;
  const lenSq = vx * vx + vz * vz;
  if (lenSq <= 1e-8) return true;
  for (const ball of balls) {
    if (ball.pocketed || ignoreIds.has(ball.id)) continue;
    const t = Math.max(
      0,
      Math.min(1, ((ball.x - ax) * vx + (ball.z - az) * vz) / lenSq),
    );
    const px = ax + t * vx;
    const pz = az + t * vz;
    if (Math.hypot(ball.x - px, ball.z - pz) < 0.062) return false;
  }
  return true;
}

async function shootAndWaitSettled(
  shooter: WorldRoomClient,
  observer: WorldRoomClient,
  tableId: string,
  turnToken: number,
  yaw: number,
  power: number,
  label: string,
): Promise<void> {
  shooter.send({ type: "pool-shot", tableId, turnToken, yaw, power });
  await observer.waitFor(
    () => {
      const next = getPool(observer, tableId);
      return next.turnToken !== turnToken && next.phase !== "rolling";
    },
    label,
    15_000,
  );
}

async function sinkEightBallToFinish(
  a: WorldRoomClient,
  b: WorldRoomClient,
  tableId: string,
): Promise<void> {
  // Break the 15-ball rack so the 8-ball has open felt around it.
  const opening = getPool(a, tableId);
  if (opening.phase !== "finished") {
    const breaker = opening.turn === a.id ? a : b;
    const cue = opening.balls.find((ball) => ball.id === 0)!;
    const breakYaw = Math.atan2(0.635 - cue.z, 0 - cue.x) + 0.04;
    await shootAndWaitSettled(
      breaker,
      a,
      tableId,
      opening.turnToken,
      breakYaw,
      1,
      "opening break settles",
    );
  }

  const pockets: readonly [number, number][] = [
    [-0.675, -1.31],
    [0.675, -1.31],
    [-0.7025, 0],
    [0.7025, 0],
    [-0.675, 1.31],
    [0.675, 1.31],
  ];
  const ignore = new Set([0, 8]);

  for (let attempt = 0; attempt < 10; attempt++) {
    const state = getPool(a, tableId);
    if (state.phase === "finished") break;
    const active = state.turn === a.id ? a : b;
    if (state.phase === "aiming") {
      const cue = state.balls.find((ball) => ball.id === 0)!;
      const scratchPocket = pockets.find((p) =>
        segmentClear(state.balls, cue.x, cue.z, p[0], p[1], new Set([0])),
      ) ?? [-0.675, -1.31];
      await shootAndWaitSettled(
        active,
        a,
        tableId,
        state.turnToken,
        Math.atan2(scratchPocket[1] - cue.z, scratchPocket[0] - cue.x),
        0.9,
        `scratch attempt ${attempt} settles`,
      );
      continue;
    }
    if (state.phase !== "ball-in-hand") continue;

    const eight = state.balls.find((ball) => ball.id === 8)!;
    const sortedPockets = [...pockets].toSorted(
      (p1, p2) =>
        Math.hypot(p1[0] - eight.x, p1[1] - eight.z) -
        Math.hypot(p2[0] - eight.x, p2[1] - eight.z),
    );
    let chosen: {
      pocket: readonly [number, number];
      placeX: number;
      placeZ: number;
    } | null = null;
    for (const pocket of sortedPockets) {
      const bestDist = Math.hypot(pocket[0] - eight.x, pocket[1] - eight.z);
      if (bestDist <= 1e-6) continue;
      const dx = (pocket[0] - eight.x) / bestDist;
      const dz = (pocket[1] - eight.z) / bestDist;
      if (
        !segmentClear(
          state.balls,
          eight.x,
          eight.z,
          pocket[0],
          pocket[1],
          ignore,
        )
      ) {
        continue;
      }
      for (const offset of [0.085, 0.11, 0.14, 0.18, 0.24, 0.065]) {
        const px = eight.x - dx * offset;
        const pz = eight.z - dz * offset;
        if (
          canPlaceCueAt(state.balls, px, pz) &&
          segmentClear(state.balls, px, pz, eight.x, eight.z, ignore)
        ) {
          chosen = { pocket, placeX: px, placeZ: pz };
          break;
        }
      }
      if (chosen) break;
    }
    if (!chosen) {
      const pocket = sortedPockets[0]!;
      const dist = Math.hypot(pocket[0] - eight.x, pocket[1] - eight.z);
      const dx = (pocket[0] - eight.x) / dist;
      const dz = (pocket[1] - eight.z) / dist;
      for (
        let angle = 0;
        angle < Math.PI * 2 && !chosen;
        angle += Math.PI / 8
      ) {
        for (const offset of [0.09, 0.14, 0.22]) {
          const px = eight.x + Math.cos(angle) * offset;
          const pz = eight.z + Math.sin(angle) * offset;
          if (canPlaceCueAt(state.balls, px, pz)) {
            chosen = {
              pocket: [
                eight.x + (eight.x - px) / offset,
                eight.z + (eight.z - pz) / offset,
              ],
              placeX: px,
              placeZ: pz,
            };
            break;
          }
        }
      }
      chosen ??= {
        pocket,
        placeX: eight.x - dx * 0.085,
        placeZ: eight.z - dz * 0.085,
      };
    }
    const { pocket: bestPocket, placeX, placeZ } = chosen;
    active.send({
      type: "pool-place",
      tableId,
      turnToken: state.turnToken,
      x: placeX,
      z: placeZ,
    });
    await active.waitFor(
      () =>
        getPool(active, tableId).turnToken !== state.turnToken &&
        getPool(active, tableId).phase === "aiming",
      "cue placed for 8-ball finish shot",
    );
    const aimingState = getPool(active, tableId);
    const yaw = Math.atan2(bestPocket[1] - eight.z, bestPocket[0] - eight.x);
    await shootAndWaitSettled(
      active,
      a,
      tableId,
      aimingState.turnToken,
      yaw,
      0.55,
      `8-ball shot attempt ${attempt} settles`,
    );
  }
  await Promise.all([
    a.waitFor(
      () => getPool(a, tableId).phase === "finished",
      "A sees finished rack",
      15_000,
    ),
    b.waitFor(
      () => getPool(b, tableId).phase === "finished",
      "B sees finished rack",
      15_000,
    ),
  ]);
}

async function createAndUploadTrack(baseUrl: string, slug: string) {
  const createRes = await fetch(`${baseUrl}/radio/rooms`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: baseUrl },
    body: JSON.stringify({ slug, name: `Party ${slug}` }),
  });
  assert.ok(createRes.status === 200 || createRes.status === 201);
  const wav = createWavBytes(250);
  const reserveRes = await fetch(
    `${baseUrl}/radio/rooms/${encodeURIComponent(slug)}/tracks`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: baseUrl },
      body: JSON.stringify({
        name: "party.wav",
        mediaType: "audio/wav",
        sizeBytes: wav.byteLength,
      }),
    },
  );
  assert.ok(reserveRes.status === 200 || reserveRes.status === 201);
  const reserved = (await reserveRes.json()) as {
    readonly track?: { readonly id: string };
    readonly trackId?: string;
    readonly id?: string;
  };
  const trackId = reserved.track?.id ?? reserved.trackId ?? reserved.id!;
  assert.ok(trackId);
  const putRes = await fetch(
    `${baseUrl}/radio/rooms/${encodeURIComponent(slug)}/tracks/${encodeURIComponent(trackId)}/content`,
    {
      method: "PUT",
      headers: {
        "Content-Type": "audio/wav",
        "Content-Length": String(wav.byteLength),
        Origin: baseUrl,
      },
      body: new Uint8Array(wav),
    },
  );
  assert.equal(putRes.status, 200);
  return { trackId, wav };
}

describe("Tier 3: R2 Cross-Feature Pairwise Integration", () => {
  it("T3-R2-01: R2.1 + R2.4 multi-room routing paired with street -> hall door transition", async () => {
    const { worker } = await getTestContext();
    const hallRev = await fetchRoomRevision(worker.baseUrl, "hall");
    const streetPeer = await joinWorldRoom(worker.baseUrl, { room: "street" });
    try {
      const portal = getRoomPortals("street").find(
        (p) => p.targetRoom === "hall",
      );
      assert.ok(portal, "hall portal defined in street");
      await streetPeer.walkTo(portal.stand.x, portal.stand.z, 1.5, 8_000);
      streetPeer.send({
        type: "portal-enter",
        portalId: portal.id,
        targetRoom: "hall",
      });
      const directive = await streetPeer.waitMessage(
        (m) =>
          (m.type === "room-transition" || m.type === "transition") &&
          (m.room === "hall" || m.targetRoom === "hall"),
        "street->hall directive",
      );
      assert.equal(directive.targetRoom, "hall");
      assert.equal(directive.spawn, portal.targetSpawn);
      streetPeer.close();
      const hallPeer = await joinWorldRoom(worker.baseUrl, {
        room: "hall",
        revision: hallRev,
        resumeToken: streetPeer.resumeToken,
        spawn: directive.spawn,
      });
      try {
        assert.equal(hallPeer.revision, hallRev);
        assert.equal(hallPeer.resumeToken, streetPeer.resumeToken);
        assert.ok(hallPeer.pose !== null);
      } finally {
        hallPeer.close();
      }
    } finally {
      streetPeer.close();
    }
  });

  it("T3-R2-02: R2.1 + R2.2 hall and systems-garden isolate doors and Box3D props per DO", async () => {
    const { worker } = await getTestContext();
    const bundle = await getSystemsGardenBundle();
    const hallPeer = await joinWorldRoom(worker.baseUrl, { room: "hall" });
    const gardenPeer = await joinWorldRoom(worker.baseUrl, {
      room: "systems-garden",
    });
    try {
      await gardenPeer.waitFor(
        () => Boolean(gardenPeer.pose?.grounded),
        "player grounded in systems-garden",
        5_000,
      );
      await gardenPeer.walkTo(4.0, 0, 0.5, 8_000);
      const prop = findBundleEntityRef(gardenPeer, bundle, (e, ref) => {
        if (e.kind !== "physics-prop" || e.interaction !== "grab") return false;
        const pos = getBodyPosition(gardenPeer, ref);
        return (
          Boolean(pos) && pos!.x > 2.2 && pos!.x < 2.8 && Math.abs(pos!.z) < 0.5
        );
      });
      assert.ok(prop, "Expected unobstructed outer grabbable physics-prop");
      const startPos = getBodyPosition(gardenPeer, prop.ref)!;

      const reqId = gardenPeer.beginManipulation(
        prop.ref.id,
        prop.ref.authorityVersion,
        1.5,
      );
      const claimed = await gardenPeer.waitMessage(
        (m) =>
          m.type === "manipulation-changed" &&
          m.requestId === reqId &&
          m.manipulatorPlayerId !== null,
        "manipulation-changed claim accepted",
      );
      const claimVersion = Number(claimed.claimVersion);
      assert.ok(claimVersion >= 1);
      await gardenPeer.waitFor(
        () => (getBodyFlags(gardenPeer, prop.ref) & NETWORK_FLAG_HELD) !== 0,
        "held flag set on claimed prop",
      );

      gardenPeer.updateManipulation({
        target: prop.ref.id,
        authorityVersion: prop.ref.authorityVersion,
        claimVersion,
        targetPosition: { x: startPos.x, y: startPos.y + 0.5, z: startPos.z },
      });
      await gardenPeer.waitFor(
        () =>
          (getBodyPosition(gardenPeer, prop.ref)?.y ?? startPos.y) >
          startPos.y + 0.2,
        "prop lifts in systems-garden DO",
      );

      gardenPeer.dropManipulation(
        prop.ref.id,
        prop.ref.authorityVersion,
        claimVersion,
      );
      await gardenPeer.waitFor(
        () => (getBodyFlags(gardenPeer, prop.ref) & NETWORK_FLAG_HELD) === 0,
        "held flag cleared on drop",
      );

      assert.equal(
        hallPeer.bundleEntities.length,
        0,
        "hall room DO must not expose systems-garden bundle entities",
      );
      assert.equal(
        hallPeer.bundleStates.size,
        0,
        "hall room DO must not receive systems-garden bundle states",
      );
      assert.equal(
        hallPeer.messages.some(
          (m) =>
            m.type === "bundle-world" ||
            m.type === "bundle-states" ||
            m.type === "manipulation-changed",
        ),
        false,
        "systems-garden world-bundle messages must not leak into hall room DO",
      );
      assert.ok(hallPeer.tables.size > 0, "hall DO must retain its tables");
      assert.equal(
        gardenPeer.tables.size,
        0,
        "systems-garden DO must not expose hall tables",
      );
      assert.equal(
        hallPeer.roster.includes(gardenPeer.id),
        false,
        "systems-garden peer must not appear in hall roster",
      );
    } finally {
      hallPeer.close();
      gardenPeer.close();
    }
  });

  it("T3-R2-03: R2.2 + R2.4 street -> systems-garden transition, func_button door open, and exit back to street", async () => {
    const { worker } = await getTestContext();
    const bundle = await getSystemsGardenBundle();
    const streetPeer = await joinWorldRoom(worker.baseUrl, { room: "street" });
    try {
      const entryPortal = getRoomPortals("street").find(
        (p) => p.targetRoom === "systems-garden",
      );
      assert.ok(entryPortal, "systems-garden portal defined in street");
      await streetPeer.walkTo(
        entryPortal.stand.x,
        entryPortal.stand.z,
        1.5,
        8_000,
      );
      streetPeer.send({
        type: "portal-enter",
        portalId: entryPortal.id,
        targetRoom: "systems-garden",
      });
      const entryDirective = await streetPeer.waitMessage(
        (m) =>
          (m.type === "room-transition" || m.type === "transition") &&
          (m.room === "systems-garden" || m.targetRoom === "systems-garden"),
        "transition to systems-garden",
      );
      assert.equal(entryDirective.targetRoom, "systems-garden");
      assert.equal(entryDirective.spawn, entryPortal.targetSpawn);
      streetPeer.close();

      const gardenPeer = await joinWorldRoom(worker.baseUrl, {
        room: "systems-garden",
        resumeToken: streetPeer.resumeToken,
        spawn: entryDirective.spawn,
      });
      try {
        assert.equal(gardenPeer.resumeToken, streetPeer.resumeToken);
        const button = findBundleEntityRef(
          gardenPeer,
          bundle,
          (e) => e.kind === "button" && e.target === "door_1",
        );
        const door = findBundleEntityRef(
          gardenPeer,
          bundle,
          (e) => e.kind === "linear-mover" && e.targetName === "door_1",
        );
        assert.ok(button, "Expected func_button targeting door_1");
        assert.ok(door, "Expected func_door door_1");
        const closedY = getBodyPosition(gardenPeer, door.ref)!.y;

        await gardenPeer.walkTo(-4.99, -4.0, 0.8, 8_000);
        await gardenPeer.walkTo(
          button.center.x + 0.5,
          button.center.z - 1.5,
          0.8,
          8_000,
        );
        gardenPeer.sendUseRequest(button.ref.id);
        await gardenPeer.waitFor(
          () =>
            (getBodyPosition(gardenPeer, door.ref)?.y ?? closedY) >
            closedY + 1.0,
          "door_1 opens after func_button use-request",
          5_000,
        );

        const exitPortal = getRoomPortals("systems-garden").find(
          (p) => p.targetRoom === "street",
        );
        assert.ok(
          exitPortal,
          "systems-garden must expose exit portal to street",
        );
        await gardenPeer.walkTo(-4.99, -4.0, 0.8, 8_000);
        await gardenPeer.walkTo(
          exitPortal.stand.x,
          exitPortal.stand.z,
          0.4,
          8_000,
        );
        gardenPeer.send({
          type: "portal-enter",
          portalId: exitPortal.id,
          targetRoom: "street",
        });
        const exitDirective = await gardenPeer.waitMessage(
          (m) =>
            (m.type === "room-transition" || m.type === "transition") &&
            (m.room === "street" || m.targetRoom === "street"),
          "systems-garden->street transition",
        );
        assert.equal(exitDirective.targetRoom, "street");
        assert.equal(exitDirective.spawn, exitPortal.targetSpawn);
        gardenPeer.close();

        const returnedStreet = await joinWorldRoom(worker.baseUrl, {
          room: "street",
          resumeToken: streetPeer.resumeToken,
          spawn: exitDirective.spawn,
        });
        try {
          assert.equal(returnedStreet.resumeToken, streetPeer.resumeToken);
          assert.ok(returnedStreet.pose !== null);
        } finally {
          returnedStreet.close();
        }
      } finally {
        gardenPeer.close();
      }
    } finally {
      streetPeer.close();
    }
  });

  it("T3-R2-04: R2.1 + R2.6 seated pool player cannot transition rooms until leaving table", async () => {
    const { worker } = await getTestContext();
    const peer = await joinWorldRoom(worker.baseUrl, { room: "hall" });
    const tableId = "hall-table";
    try {
      const pool = peer.tables.get(tableId)!;
      const table = pool.table as {
        readonly id: string;
        readonly x: number;
        readonly z: number;
      };
      const exitPortal = getRoomPortals("hall").find(
        (p) => p.targetRoom === "street",
      );
      assert.ok(exitPortal, "street exit portal defined in hall");

      await peer.walkTo(table.x, table.z, 2.5, 8_000);
      peer.send({ type: "pool-join", tableId: table.id });
      await peer.waitFor(
        () =>
          ((peer.tables.get(table.id)?.seats as string[]) ?? []).includes(
            peer.id,
          ),
        "seated at hall-table",
      );

      await peer.walkTo(exitPortal.stand.x, exitPortal.stand.z, 1.5, 8_000);
      peer.send({
        type: "portal-enter",
        portalId: exitPortal.id,
        targetRoom: "street",
      });
      await delay(150);
      assert.equal(
        peer.messages.some(
          (m) => m.type === "room-transition" || m.type === "transition",
        ),
        false,
        "seated pool player must be blocked from transitioning even inside portal range",
      );

      peer.send({ type: "pool-leave", tableId: table.id });
      await peer.waitFor(
        () =>
          !((peer.tables.get(table.id)?.seats as string[]) ?? []).includes(
            peer.id,
          ),
        "left pool table",
      );
      peer.send({
        type: "portal-enter",
        portalId: exitPortal.id,
        targetRoom: "street",
      });
      const directive = await peer.waitMessage(
        (m) =>
          (m.type === "room-transition" || m.type === "transition") &&
          (m.room === "street" || m.targetRoom === "street"),
        "allowed transition after pool-leave",
      );
      assert.equal(directive.targetRoom, "street");
      assert.equal(directive.spawn, exitPortal.targetSpawn);
      peer.close();

      const streetPeer = await joinWorldRoom(worker.baseUrl, {
        room: "street",
        resumeToken: peer.resumeToken,
        spawn: directive.spawn,
      });
      try {
        assert.equal(streetPeer.resumeToken, peer.resumeToken);
        assert.ok(streetPeer.pose !== null);
      } finally {
        streetPeer.close();
      }
    } finally {
      await releasePoolSeats([peer], tableId);
    }
  });

  it("T3-R2-05: R2.6 + R2.2 pool physics simulation and Box3D prop manipulation run concurrently without interference", async () => {
    const { worker } = await getTestContext();
    const bundle = await getSystemsGardenBundle();
    const poolPlayer = await joinWorldRoom(worker.baseUrl, { room: "hall" });
    const gardenPlayer = await joinWorldRoom(worker.baseUrl, {
      room: "systems-garden",
    });
    try {
      const moss = poolPlayer.tables.get("moss-table")!;
      const table = moss.table as {
        readonly id: string;
        readonly x: number;
        readonly z: number;
      };
      await Promise.all([
        poolPlayer.walkTo(table.x, table.z, 2.5, 8_000),
        gardenPlayer.waitFor(
          () => Boolean(gardenPlayer.pose?.grounded),
          "garden player grounded",
          5_000,
        ),
      ]);
      await gardenPlayer.walkTo(4.0, 0, 0.5, 8_000);
      const prop = findBundleEntityRef(gardenPlayer, bundle, (e, ref) => {
        if (e.kind !== "physics-prop" || e.interaction !== "grab") return false;
        const pos = getBodyPosition(gardenPlayer, ref);
        return (
          Boolean(pos) && pos!.x > 2.2 && pos!.x < 2.8 && Math.abs(pos!.z) < 0.5
        );
      });
      assert.ok(prop, "Expected outer grabbable physics-prop in garden");
      const startPos = getBodyPosition(gardenPlayer, prop.ref)!;

      poolPlayer.send({
        type: "pool-join",
        tableId: "moss-table",
        withBot: true,
      });
      await poolPlayer.waitFor(
        () => poolPlayer.tables.get("moss-table")?.phase === "aiming",
        "pool match aiming",
      );
      const token = Number(poolPlayer.tables.get("moss-table")?.turnToken);
      poolPlayer.send({
        type: "pool-shot",
        tableId: "moss-table",
        turnToken: token,
        yaw: 0,
        power: 0.4,
      });

      const reqId = gardenPlayer.beginManipulation(
        prop.ref.id,
        prop.ref.authorityVersion,
        1.5,
      );
      const claimed = await gardenPlayer.waitMessage(
        (m) =>
          m.type === "manipulation-changed" &&
          m.requestId === reqId &&
          m.manipulatorPlayerId !== null,
        "garden prop claim accepted during pool shot",
      );
      const claimVersion = Number(claimed.claimVersion);
      await gardenPlayer.waitFor(
        () => (getBodyFlags(gardenPlayer, prop.ref) & NETWORK_FLAG_HELD) !== 0,
        "held flag set on garden prop",
      );
      gardenPlayer.updateManipulation({
        target: prop.ref.id,
        authorityVersion: prop.ref.authorityVersion,
        claimVersion,
        targetPosition: { x: startPos.x, y: startPos.y + 0.5, z: startPos.z },
      });

      await Promise.all([
        poolPlayer.waitFor(
          () => poolPlayer.sounds.some((s) => s.kind === "cue"),
          "pool shot processed cleanly",
        ),
        gardenPlayer.waitFor(
          () =>
            (getBodyPosition(gardenPlayer, prop.ref)?.y ?? startPos.y) >
            startPos.y + 0.2,
          "garden prop lifted cleanly during pool simulation",
        ),
      ]);

      gardenPlayer.dropManipulation(
        prop.ref.id,
        prop.ref.authorityVersion,
        claimVersion,
      );
      await gardenPlayer.waitFor(
        () => (getBodyFlags(gardenPlayer, prop.ref) & NETWORK_FLAG_HELD) === 0,
        "garden prop released cleanly",
      );
    } finally {
      await releasePoolSeats([poolPlayer], "moss-table");
      gardenPlayer.close();
    }
  });

  it("T3-R2-06: R2.8 + R2.1 Radio SCHEDULED_PLAY remains healthy while peer switches rooms", async () => {
    const { worker } = await getTestContext();
    const slug = `t3-radio-${randomUUID().slice(0, 8)}`;
    const { trackId } = await createAndUploadTrack(worker.baseUrl, slug);
    const radioWs = await connectRadioSocket(worker.baseUrl, slug, {
      path: `/radio/ws/${slug}`,
    });
    const hallPeer = await joinWorldRoom(worker.baseUrl, { room: "hall" });
    try {
      radioWs.send({ type: "JOIN", clientId: "roamer" });
      await radioWs.waitMessage((m) => m.type === "ROOM_STATE", "ROOM_STATE");
      radioWs.send({ type: "PLAY", trackId, trackTimeSeconds: 0 });
      await radioWs.waitMessage((m) => m.type === "LOAD_TRACK", "LOAD_TRACK");
      radioWs.send({ type: "TRACK_READY", trackId });
      await radioWs.waitMessage(
        (m) => m.type === "SCHEDULED_PLAY",
        "SCHEDULED_PLAY",
      );
      hallPeer.close();
      const streetPeer = await joinWorldRoom(worker.baseUrl, {
        room: "street",
        resumeToken: hallPeer.resumeToken,
      });
      try {
        assert.ok(streetPeer.pose !== null);
        radioWs.send({
          type: "NTP_REQUEST",
          t0: Date.now(),
          probeGroupId: 1,
          probeGroupIndex: 0,
        });
        const ntp = await radioWs.waitMessage(
          (m) => m.type === "NTP_RESPONSE",
          "radio NTP_RESPONSE healthy after room switch",
        );
        assert.equal(ntp.probeGroupId, 1);
      } finally {
        streetPeer.close();
      }
    } finally {
      radioWs.close();
      hallPeer.close();
    }
  });

  it("T3-R2-07: R2.8 + R2.6 Radio playback and Pool audio assets coexist cleanly", async () => {
    const { worker } = await getTestContext();
    const slug = `t3-audio-${randomUUID().slice(0, 8)}`;
    const { trackId, wav } = await createAndUploadTrack(worker.baseUrl, slug);
    const [poolAudioRes, radioAudioRes] = await Promise.all([
      fetch(`${worker.baseUrl}/audio/cue.wav`),
      fetch(`${worker.baseUrl}/radio/media/${slug}/${trackId}`),
    ]);
    assert.equal(poolAudioRes.status, 200);
    assert.equal(radioAudioRes.status, 200);
    assert.deepEqual(Buffer.from(await radioAudioRes.arrayBuffer()), wav);
  });

  it("T3-R2-08: R2.9 + R2.4 4orm posters render cleanly across street and hall room routes", async () => {
    const { mock4orm, worker } = await getTestContext();
    mock4orm.setMode("ok");
    mock4orm.requests.length = 0;
    const browser = await launchWorldBrowser();
    try {
      const { page, errors } = await browser.newTrackedPage();
      await page.goto(`${worker.baseUrl}/rooms/street?renderer=webgl`);
      await page
        .locator("#status")
        .filter({ hasText: /player/i })
        .waitFor({ timeout: 25_000 });
      const streetCanvas = page.locator(".world-street-layer");
      await streetCanvas.focus();
      await page.keyboard.down("w");
      try {
        await page
          .locator("#interact-hint")
          .filter({ hasText: /4orm/i })
          .waitFor({ state: "visible", timeout: 10_000 });
      } finally {
        await page.keyboard.up("w");
      }
      await page.keyboard.press("e");
      await page.locator("#surface-drawer").waitFor({
        state: "visible",
        timeout: 8_000,
      });
      await page.waitForFunction(
        () =>
          /Alice Zine Poster|zine|@alice/i.test(
            document.querySelector("#surface-body")?.textContent ?? "",
          ),
        undefined,
        { timeout: 8_000 },
      );
      assert.ok(
        mock4orm.requests.length > 0,
        "Expected street 4orm kiosk to query HARRHY_WORLD_4ORM_ORIGIN",
      );

      mock4orm.requests.length = 0;
      await page.goto(`${worker.baseUrl}/rooms/hall?renderer=webgl`);
      await page
        .locator("#status")
        .filter({ hasText: /player/i })
        .waitFor({ timeout: 25_000 });
      const deadline = Date.now() + 5_000;
      while (Date.now() < deadline && mock4orm.requests.length === 0) {
        await delay(50);
      }
      assert.ok(
        mock4orm.requests.length > 0,
        "Expected hall room to query HARRHY_WORLD_4ORM_ORIGIN for poster surfaces",
      );
      assert.deepEqual(errors.pageErrors, []);
      assert.deepEqual(errors.cspErrors, []);
      assert.deepEqual(errors.serverErrors, []);
    } finally {
      await browser.close();
    }
  });

  it("T3-R2-09: R2.10 + R2.1 ref board snapshot and slides /watch update independently in hall", async () => {
    const { mockRef, mockSlides, worker } = await getTestContext();
    mockRef.setMode("ok");
    mockSlides.setMode("ok");
    mockRef.setBoardItems("default", [
      {
        id: "pair-1",
        kind: "image",
        filename: "Pairwise Board",
        title: "Pairwise Board",
        assetId: "a1",
      },
    ]);
    const refRes = await fetch(`${worker.baseUrl}/surfaces/ref`);
    assert.equal(refRes.status, 200);
    assert.match(await refRes.text(), /Pairwise Board/);

    mockSlides.pushPosition({ position: 2, slideId: "s3", mediaId: "m3" });
    const [slidesRes, slidesPosRes] = await Promise.all([
      fetch(`${worker.baseUrl}/surfaces/slides`),
      fetch(`${worker.baseUrl}/surfaces/slides/position`),
    ]);
    assert.equal(slidesRes.status, 200);
    assert.equal(slidesPosRes.status, 200);
    const slidesJson = (await slidesRes.json()) as {
      readonly position?: { readonly slideId?: string };
    };
    const slidesPosJson = (await slidesPosRes.json()) as {
      readonly position?: { readonly slideId?: string };
    };
    assert.equal(slidesJson.position?.slideId, "s3");
    assert.equal(slidesPosJson.position?.slideId, "s3");

    const hallPeer = await joinWorldRoom(worker.baseUrl, { room: "hall" });
    try {
      const seq = hallPeer.sendInput({ forward: 0.4 });
      await hallPeer.waitFor(
        () => (hallPeer.pose?.ack ?? 0) >= seq,
        "hall room remains responsive alongside ref and slides surface updates",
      );
    } finally {
      hallPeer.close();
    }
  });

  it("T3-R2-10: R2.3 + R2.5 + R2.7 + R2.8 full retirement set keeps CI unit tests and knip/lint green", async () => {
    const testDir = join(targetDir, "scripts/ci/__tests__");
    const files = (await readdir(testDir))
      .filter((n) => n.endsWith(".test.mjs"))
      .map((n) => join(testDir, n));
    const ciRes = await runCommand(
      process.execPath,
      ["--test", ...files],
      targetDir,
    );
    assert.equal(ciRes.code, 0, `CI unit tests failed:\n${ciRes.output}`);
    const preflight = await runCommand(
      "pnpm",
      ["run", "ci:preflight"],
      targetDir,
    );
    assert.equal(
      preflight.code,
      0,
      `ci:preflight failed:\n${preflight.output}`,
    );
  });
});

describe("Tier 4: R2 Real-World End-to-End Application Scenarios", () => {
  it(
    "T4-R2-01: Full World Tour (street -> hall -> systems-garden -> street) with doors, button, grab, trigger_multiple, and identity preservation",
    { timeout: 60_000 },
    async () => {
      const { worker } = await getTestContext();
      const token = randomUUID();
      const subject = "e2e-tour-user";
      const displayName = "Tour Explorer";
      const browser = await launchWorldBrowser();
      try {
        const { page, errors } = await browser.newTrackedPage();
        await page.goto(`${worker.baseUrl}/rooms/street?renderer=webgl`);
        await page
          .locator("#status")
          .filter({ hasText: /player/i })
          .waitFor({ timeout: 25_000 });
        assert.deepEqual(errors.pageErrors, []);
        assert.deepEqual(errors.cspErrors, []);
        assert.deepEqual(errors.serverErrors, []);
      } finally {
        await browser.close();
      }

      const bundle = await getSystemsGardenBundle();
      const audioEvents: WorldAudioState[] = [];
      const audio = new WorldAudio(
        { dylan: `${worker.baseUrl}/gurgur-audio/dylan.mp3` },
        (state) => audioEvents.push(state),
      );
      audio.setWorld(bundle);

      let activeClient: WorldRoomClient | null = null;
      try {
        const street = await joinWorldRoom(worker.baseUrl, {
          room: "street",
          resumeToken: token,
          subject,
          displayName,
        });
        activeClient = street;
        assert.equal(street.resumeToken, token);
        assert.equal(street.subject, subject);
        assert.equal(street.displayName, displayName);

        const hall = await transitionViaPortal(worker.baseUrl, street, "hall", {
          resumeToken: token,
          subject,
          displayName,
        });
        activeClient = hall;

        const midStreet = await transitionViaPortal(
          worker.baseUrl,
          hall,
          "street",
          { resumeToken: token, subject, displayName },
        );
        activeClient = midStreet;

        const garden = await transitionViaPortal(
          worker.baseUrl,
          midStreet,
          "systems-garden",
          { resumeToken: token, subject, displayName },
        );
        activeClient = garden;

        await garden.waitFor(
          () =>
            Boolean(garden.pose?.grounded) && garden.bundleEntities.length > 0,
          "systems-garden entities loaded and player grounded",
          8_000,
        );

        // 1. func_button -> func_door (door_1)
        const button = findBundleEntityRef(
          garden,
          bundle,
          (e) => e.kind === "button" && e.target === "door_1",
        );
        const door1 = findBundleEntityRef(
          garden,
          bundle,
          (e) => e.kind === "linear-mover" && e.targetName === "door_1",
        );
        assert.ok(button, "Expected func_button targeting door_1");
        assert.ok(door1, "Expected func_door door_1");
        const closedDoor1Y = getBodyPosition(garden, door1.ref)!.y;

        await garden.walkTo(-4.99, -4.0, 0.8, 8_000);
        await garden.walkTo(
          button.center.x + 0.5,
          button.center.z - 1.5,
          0.8,
          8_000,
        );
        garden.sendUseRequest(button.ref.id);
        await garden.waitFor(
          () =>
            (getBodyPosition(garden, door1.ref)?.y ?? closedDoor1Y) >
            closedDoor1Y + 1.0,
          "func_door opens after func_button use",
          5_000,
        );

        // 2. func_physics Box3D prop grab
        await garden.walkTo(-4.99, -4.0, 0.8, 8_000);
        await garden.walkTo(0, -4.0, 0.8, 8_000);
        await garden.walkTo(4.0, -4.0, 0.8, 8_000);
        await garden.walkTo(4.0, 0, 0.5, 8_000);
        const prop = findBundleEntityRef(garden, bundle, (e, ref) => {
          if (e.kind !== "physics-prop" || e.interaction !== "grab") {
            return false;
          }
          const pos = getBodyPosition(garden, ref);
          return (
            Boolean(pos) &&
            pos!.x > 2.2 &&
            pos!.x < 2.8 &&
            Math.abs(pos!.z) < 0.5
          );
        });
        assert.ok(
          prop,
          "Expected unobstructed grabbable func_physics prop in systems-garden",
        );
        const startPos = getBodyPosition(garden, prop.ref)!;

        const reqId = garden.beginManipulation(
          prop.ref.id,
          prop.ref.authorityVersion,
          1.5,
        );
        const claimed = await garden.waitMessage(
          (m) =>
            m.type === "manipulation-changed" &&
            m.requestId === reqId &&
            m.manipulatorPlayerId !== null,
          "grabbed prop in systems-garden",
        );
        const claimVersion = Number(claimed.claimVersion);
        assert.ok(claimVersion >= 1);
        await garden.waitFor(
          () => (getBodyFlags(garden, prop.ref) & NETWORK_FLAG_HELD) !== 0,
          "held flag set on claimed prop",
        );

        garden.updateManipulation({
          target: prop.ref.id,
          authorityVersion: prop.ref.authorityVersion,
          claimVersion,
          targetPosition: { x: startPos.x, y: startPos.y + 0.5, z: startPos.z },
        });
        await garden.waitFor(
          () =>
            (getBodyPosition(garden, prop.ref)?.y ?? startPos.y) >
            startPos.y + 0.2,
          "moved grabbed prop in systems-garden",
        );

        garden.dropManipulation(
          prop.ref.id,
          prop.ref.authorityVersion,
          claimVersion,
        );
        await Promise.all([
          garden.waitMessage(
            (m) =>
              m.type === "manipulation-changed" &&
              m.manipulatorPlayerId === null,
            "manipulation-changed release observed",
          ),
          garden.waitFor(
            () => (getBodyFlags(garden, prop.ref) & NETWORK_FLAG_HELD) === 0,
            "released prop cleanly",
          ),
        ]);

        // 3. trigger_multiple (trigger.audio.dylan) + /gurgur-audio/dylan.mp3
        const dylanAudioRes = await fetch(
          `${worker.baseUrl}/gurgur-audio/dylan.mp3`,
        );
        assert.equal(dylanAudioRes.status, 200);
        assert.ok((await dylanAudioRes.arrayBuffer()).byteLength > 0);

        const door2Button = findBundleEntityRef(
          garden,
          bundle,
          (e) =>
            e.kind === "button" &&
            e.target === "door_2" &&
            (bundle.brushes[e.body.brushIndices[0]!]?.center.x ?? -99) > -9.45,
        );
        const door2 = findBundleEntityRef(
          garden,
          bundle,
          (e) => e.kind === "linear-mover" && e.targetName === "door_2",
        );
        assert.ok(door2Button && door2, "Expected door_2 and east button");
        const closedDoor2Y = getBodyPosition(garden, door2.ref)!.y;

        await garden.walkTo(4.0, -4.0, 0.8, 8_000);
        await garden.walkTo(0, -4.0, 0.8, 8_000);
        await garden.walkTo(-4.99, -4.0, 0.8, 8_000);
        await garden.walkTo(
          door2Button.center.x + 1.0,
          door2Button.center.z,
          0.7,
          8_000,
        );
        garden.sendUseRequest(door2Button.ref.id);
        await garden.waitFor(
          () =>
            (getBodyPosition(garden, door2.ref)?.y ?? closedDoor2Y) >
            closedDoor2Y + 1.0,
          "door_2 opens before entering trigger_multiple",
          5_000,
        );

        await garden.walkTo(-11.5, -3.25, 0.8, 8_000);
        audio.update({
          x: garden.pose!.x,
          y: garden.pose!.y,
          z: garden.pose!.z,
        });
        assert.ok(
          audioEvents.some((s) => s.asset === "dylan"),
          "trigger_multiple activates ambient_audio on entry",
        );

        await garden.walkTo(-7.0, -3.25, 0.8, 8_000);
        audio.update({
          x: garden.pose!.x,
          y: garden.pose!.y,
          z: garden.pose!.z,
        });
        assert.equal(
          audioEvents.at(-1)?.state,
          "idle",
          "trigger_multiple stops ambient_audio on exit",
        );

        // 4. Exit systems-garden -> street preserving identity
        await garden.walkTo(-4.99, -4.0, 0.8, 8_000);
        const backStreet = await transitionViaPortal(
          worker.baseUrl,
          garden,
          "street",
          { resumeToken: token, subject, displayName, tolerance: 0.4 },
        );
        activeClient = backStreet;
        assert.equal(backStreet.resumeToken, token);
        assert.equal(backStreet.subject, subject);
        assert.equal(backStreet.displayName, displayName);
        assert.ok(backStreet.pose !== null);
      } finally {
        audio.dispose();
        activeClient?.close();
      }
    },
  );

  it(
    "T4-R2-02: Two-Player Pool Match with TablePresence, ball-in-hand ghost, audio, 3D plaque, and 2-player rematch",
    { timeout: 60_000 },
    async () => {
      const { worker } = await getTestContext();
      for (const wav of ["/audio/cue.wav", "/audio/impact.wav"]) {
        const res = await fetch(`${worker.baseUrl}${wav}`);
        assert.equal(res.status, 200, `Expected 200 for ${wav}`);
        assert.equal(
          res.headers.get("content-type")?.split(";")[0],
          "audio/wav",
        );
        assert.ok((await res.arrayBuffer()).byteLength > 44);
      }

      const browser = await launchWorldBrowser();
      const a = await joinWorldRoom(worker.baseUrl, { room: "hall" });
      const b = await joinWorldRoom(worker.baseUrl, { room: "hall" });
      try {
        // Verify 3D plaque + #pool-status + canvas update when player A occupies hall-table.
        const { page, errors } = await browser.newTrackedPage();
        let selfId = "";
        let browserPose: { x: number; y: number; z: number } | undefined;
        page.on("websocket", (socket) => {
          if (new URL(socket.url()).pathname !== "/room") return;
          socket.on("framereceived", ({ payload }) => {
            try {
              const msg = JSON.parse(payload.toString()) as {
                type?: string;
                id?: string;
                players?: { id: string; x: number; y: number; z: number }[];
              };
              if (msg.type === "welcome" && msg.id) selfId = msg.id;
              if (msg.type === "motion" && msg.players && selfId) {
                const me = msg.players.find((p) => p.id === selfId);
                if (me) browserPose = me;
              }
            } catch {
              // ignore
            }
          });
        });

        await page.goto(`${worker.baseUrl}/?renderer=webgl`);
        await page
          .locator("#status")
          .filter({ hasText: /player/i })
          .waitFor({ timeout: 25_000 });
        const canvas = page.locator("canvas[aria-label]");
        await canvas.focus();
        const getPose = () => browserPose;
        await page.keyboard.down("w");
        try {
          const deadline = Date.now() + 10_000;
          while (Date.now() < deadline && (!getPose() || getPose()!.z > -1.0)) {
            await delay(40);
          }
        } finally {
          await page.keyboard.up("w");
        }
        await page.keyboard.down("d");
        try {
          const deadline = Date.now() + 6_000;
          while (Date.now() < deadline && (!getPose() || getPose()!.x < 0.8)) {
            await delay(40);
          }
        } finally {
          await page.keyboard.up("d");
        }
        await page.locator("#pool-controls").waitFor({
          state: "visible",
          timeout: 10_000,
        });
        const beforeCanvas = await canvas.screenshot();

        const { table } = getPool(a, "hall-table");
        await Promise.all([
          a.walkTo(table.x, table.z, 2.5, 8_000),
          b.walkTo(table.x, table.z, 2.5, 8_000),
        ]);
        a.send({ type: "pool-join", tableId: "hall-table" });
        await a.waitFor(
          () => getPool(a, "hall-table").seats.includes(a.id),
          "A seated",
        );

        await page.waitForFunction(
          () =>
            (
              document.querySelector("#pool-status")?.textContent ?? ""
            ).includes("Waiting for another player"),
          undefined,
          { timeout: 10_000 },
        );
        const afterCanvas = await canvas.screenshot();
        assert.notDeepEqual(
          afterCanvas,
          beforeCanvas,
          "Expected 3D plaque / canvas to update on hall-table occupancy",
        );
        assert.deepEqual(errors.pageErrors, []);
        assert.deepEqual(errors.cspErrors, []);
        assert.deepEqual(errors.serverErrors, []);
        await browser.close();

        b.send({ type: "pool-join", tableId: "hall-table" });
        await a.waitFor(
          () => getPool(a, "hall-table").phase === "aiming",
          "rack active",
        );

        const aimState = getPool(a, "hall-table");
        const shooter = aimState.turn === a.id ? a : b;
        const observer = shooter === a ? b : a;
        const cueBall = aimState.balls.find((ball) => ball.id === 0)!;
        const cueYaw = Math.atan2(-1.27 - cueBall.z, -0.635 - cueBall.x);

        shooter.send({
          type: "pool-cue",
          tableId: "hall-table",
          turnToken: aimState.turnToken,
          yaw: cueYaw,
          power: 0.7,
        });
        await observer.waitFor(
          () => Boolean(getPool(observer, "hall-table").cue),
          "observer sees remote cue presence",
        );
        shooter.send({
          type: "pool-shot",
          tableId: "hall-table",
          turnToken: aimState.turnToken,
          yaw: cueYaw,
          power: 0.72,
        });
        await observer.waitFor(
          () => getPool(observer, "hall-table").phase === "ball-in-hand",
          "scratch gives opponent ball-in-hand",
          15_000,
        );
        assert.ok(a.sounds.some((s) => s.kind === "cue"));

        const bihState = getPool(observer, "hall-table");
        const placer = bihState.turn === a.id ? a : b;
        const watcher = placer === a ? b : a;
        placer.send({
          type: "pool-cue",
          tableId: "hall-table",
          turnToken: bihState.turnToken,
          yaw: 0,
          power: 0,
          placement: { x: 0.1, z: -0.3 },
        });
        await watcher.waitFor(
          () => Boolean(getPool(watcher, "hall-table").cue?.placement),
          "watcher sees ball-in-hand placement ghost",
        );

        let placeX = 0;
        let placeZ = -0.635;
        if (!canPlaceCueAt(bihState.balls, placeX, placeZ)) {
          outer: for (let x = -0.45; x <= 0.45; x += 0.15) {
            for (let z = -1.0; z <= 0.0; z += 0.15) {
              if (canPlaceCueAt(bihState.balls, x, z)) {
                placeX = x;
                placeZ = z;
                break outer;
              }
            }
          }
        }
        placer.send({
          type: "pool-place",
          tableId: "hall-table",
          turnToken: bihState.turnToken,
          x: placeX,
          z: placeZ,
        });
        await placer.waitFor(
          () =>
            getPool(placer, "hall-table").turnToken !== bihState.turnToken &&
            getPool(placer, "hall-table").phase === "aiming",
          "cue placed cleanly after ball-in-hand",
        );

        // Break the rack and finish the 8-ball cleanly using canPlaceCueAt + segmentClear.
        await sinkEightBallToFinish(a, b, "hall-table");

        const finishedToken = getPool(a, "hall-table").turnToken;
        a.send({
          type: "pool-rematch",
          tableId: "hall-table",
          turnToken: finishedToken,
        });
        await a.waitFor(
          () =>
            (getPool(a, "hall-table").rematchReady ?? []).includes(a.id) &&
            getPool(a, "hall-table").phase === "finished",
          "A marks rematchReady while rack stays finished",
        );
        b.send({
          type: "pool-rematch",
          tableId: "hall-table",
          turnToken: getPool(b, "hall-table").turnToken,
        });
        await Promise.all([
          a.waitFor(
            () => getPool(a, "hall-table").phase === "aiming",
            "A starts rematch rack",
          ),
          b.waitFor(
            () => getPool(b, "hall-table").phase === "aiming",
            "B starts rematch rack",
          ),
        ]);
      } finally {
        await browser.close().catch(() => {});
        await releasePoolSeats([a, b], "hall-table");
      }
    },
  );

  it(
    "T4-R2-03: Chess Match with capture, checkmate, move log, draw/resign, spectator, and rematch",
    { timeout: 30_000 },
    async () => {
      const { worker } = await getTestContext();
      const white = await joinWorldRoom(worker.baseUrl, { room: "hall" });
      const black = await joinWorldRoom(worker.baseUrl, { room: "hall" });
      const spectator = await joinWorldRoom(worker.baseUrl, { room: "hall" });
      try {
        const table = white.tables.get("chess-table")!.table as {
          readonly id: string;
          readonly x: number;
          readonly z: number;
        };
        await Promise.all([
          white.walkTo(table.x, table.z, 2.5, 8_000),
          black.walkTo(table.x, table.z, 2.5, 8_000),
          spectator.walkTo(table.x, table.z, 2.5, 8_000),
        ]);
        white.send({ type: "chess-join", tableId: "chess-table" });
        await white.waitFor(
          () =>
            (
              (white.tables.get("chess-table")?.seats as string[]) ?? []
            ).includes(white.id),
          "White seated",
        );
        black.send({ type: "chess-join", tableId: "chess-table" });
        await white.waitFor(
          () => white.tables.get("chess-table")?.turn === white.id,
          "Chess started",
        );
        const move = async (player: WorldRoomClient, lan: string) => {
          const token = Number(player.tables.get("chess-table")?.turnToken);
          player.send({
            type: "chess-move",
            tableId: "chess-table",
            turnToken: token,
            move: lan,
          });
          await spectator.waitFor(
            () =>
              Number(spectator.tables.get("chess-table")?.turnToken) > token,
            `spectator observes ${lan}`,
          );
        };
        // Scholar's Mate includes a capture (Qxf7#), check, checkmate, and 7-ply move log.
        await move(white, "e2e4");
        await move(black, "e7e5");
        await move(white, "d1h5");
        await move(black, "b8c6");
        await move(white, "f1c4");
        await move(black, "g8f6");
        await move(white, "h5f7");
        const ended = spectator.tables.get("chess-table") as {
          readonly check?: boolean;
          readonly result?: string;
          readonly turnToken: number;
          readonly captured?: {
            readonly w?: readonly string[];
            readonly b?: readonly string[];
          };
          readonly pieces?: readonly unknown[];
          readonly history?: readonly unknown[];
          readonly moves?: readonly unknown[];
        };
        assert.equal(ended.check, true);
        assert.match(ended.result ?? "", /Checkmate/);
        assert.equal((ended.history ?? ended.moves ?? []).length, 7);
        assert.ok(
          (ended.captured?.w?.length ?? 0) >= 1 &&
            Array.isArray(ended.pieces) &&
            ended.pieces.length === 31,
          "Expected captured f7 pawn reflected in spectator chess state",
        );

        white.send({
          type: "chess-rematch",
          tableId: "chess-table",
          turnToken: ended.turnToken,
        });
        await delay(100);
        if (spectator.tables.get("chess-table")?.result !== null) {
          black.send({
            type: "chess-rematch",
            tableId: "chess-table",
            turnToken: Number(black.tables.get("chess-table")?.turnToken),
          });
        }
        await spectator.waitFor(
          () =>
            spectator.tables.get("chess-table")?.result === null &&
            spectator.tables.get("chess-table")?.turn === white.id,
          "spectator observes chess rematch reset",
        );

        // Exercise draw offer/decline and resignation on the rematched game.
        const rematchToken = Number(
          spectator.tables.get("chess-table")?.turnToken,
        );
        white.send({
          type: "chess-draw-offer",
          tableId: "chess-table",
          turnToken: rematchToken,
        });
        await spectator.waitFor(
          () => spectator.tables.get("chess-table")?.drawOffer === white.id,
          "spectator observes draw offer",
        );
        black.send({
          type: "chess-draw-respond",
          tableId: "chess-table",
          turnToken: rematchToken,
          accept: false,
        });
        await spectator.waitFor(
          () =>
            spectator.tables.get("chess-table")?.drawOffer === null &&
            spectator.tables.get("chess-table")?.result === null,
          "spectator observes declined draw offer",
        );
        white.send({
          type: "chess-resign",
          tableId: "chess-table",
          turnToken: rematchToken,
        });
        await spectator.waitFor(
          () =>
            /resigned/i.test(
              String(spectator.tables.get("chess-table")?.result ?? ""),
            ),
          "spectator observes resignation result",
        );
      } finally {
        await releaseChessSeats([white, black], "chess-table");
        spectator.close();
      }
    },
  );

  it(
    "T4-R2-04: Shared Radio Listening Party with TRACKS R2, 206 range, multi-client NTP, SCHEDULED_PLAY, and restart persistence",
    { timeout: 60_000 },
    async () => {
      const { worker } = await getTestContext();
      const slug = `t4-party-${randomUUID().slice(0, 8)}`;
      const { trackId, wav } = await createAndUploadTrack(worker.baseUrl, slug);
      const a = await connectRadioSocket(worker.baseUrl, slug, {
        path: `/radio/ws/${slug}`,
      });
      const b = await connectRadioSocket(worker.baseUrl, slug, {
        path: `/radio/ws/${slug}`,
      });
      try {
        a.send({ type: "JOIN", clientId: "dj" });
        b.send({ type: "JOIN", clientId: "listener" });
        await a.waitMessage((m) => m.type === "ROOM_STATE", "A ROOM_STATE");
        await b.waitMessage((m) => m.type === "ROOM_STATE", "B ROOM_STATE");
        for (const [idx, client] of [a, b].entries()) {
          client.send({
            type: "NTP_REQUEST",
            t0: Date.now(),
            probeGroupId: idx + 1,
            probeGroupIndex: 0,
          });
          await client.waitMessage(
            (m) => m.type === "NTP_RESPONSE",
            "NTP_RESPONSE",
          );
        }
        a.send({ type: "PLAY", trackId, trackTimeSeconds: 0 });
        await Promise.all([
          a.waitMessage((m) => m.type === "LOAD_TRACK", "A LOAD_TRACK"),
          b.waitMessage((m) => m.type === "LOAD_TRACK", "B LOAD_TRACK"),
        ]);
        a.send({ type: "TRACK_READY", trackId });
        b.send({ type: "TRACK_READY", trackId });
        await Promise.all([
          a.waitMessage((m) => m.type === "SCHEDULED_PLAY", "A SCHEDULED_PLAY"),
          b.waitMessage((m) => m.type === "SCHEDULED_PLAY", "B SCHEDULED_PLAY"),
        ]);
      } finally {
        a.close();
        b.close();
      }

      if (worker.managed) {
        await worker.restart();
      }
      const afterRestart = await fetch(
        `${worker.baseUrl}/radio/media/${slug}/${trackId}`,
      );
      assert.equal(afterRestart.status, 200);
      assert.deepEqual(Buffer.from(await afterRestart.arrayBuffer()), wav);

      const rangeRes = await fetch(
        `${worker.baseUrl}/radio/media/${slug}/${trackId}`,
        { headers: { Range: "bytes=0-63" } },
      );
      assert.equal(rangeRes.status, 206);
      assert.equal(
        rangeRes.headers.get("content-range"),
        `bytes 0-63/${wav.byteLength}`,
      );
      assert.deepEqual(
        Buffer.from(await rangeRes.arrayBuffer()),
        wav.subarray(0, 64),
      );

      const snapshotRes = await fetch(`${worker.baseUrl}/radio/rooms/${slug}`);
      assert.equal(snapshotRes.status, 200);
      const snapshot = (await snapshotRes.json()) as {
        readonly tracks?: readonly { readonly id: string }[];
        readonly playback?: {
          readonly type?: string;
          readonly trackId?: string | null;
        };
      };
      assert.ok(
        snapshot.tracks?.some((t) => t.id === trackId),
        "Expected RadioRoomCell SQLite snapshot to retain uploaded track after restart",
      );
      assert.equal(snapshot.playback?.trackId, trackId);
      assert.equal(snapshot.playback?.type, "playing");

      const c = await connectRadioSocket(worker.baseUrl, slug, {
        path: `/radio/ws/${slug}`,
      });
      try {
        c.send({ type: "JOIN", clientId: "reconnected-listener" });
        const stateMsg = await c.waitMessage(
          (m) => m.type === "ROOM_STATE",
          "post-restart ROOM_STATE",
        );
        const wsSnapshot = stateMsg.snapshot as
          | {
              readonly tracks?: readonly { readonly id: string }[];
              readonly playback?: { readonly trackId?: string | null };
            }
          | undefined;
        assert.ok(wsSnapshot?.tracks?.some((t) => t.id === trackId));
        assert.equal(wsSnapshot?.playback?.trackId, trackId);
      } finally {
        c.close();
      }
    },
  );

  it(
    "T4-R2-05: Living Gallery (4orm + ref + slides) degrades cleanly on mid-session upstream outage and recovers",
    { timeout: 45_000 },
    async () => {
      const { mock4orm, mockRef, mockSlides, worker } = await getTestContext();
      mock4orm.setMode("ok");
      mockRef.setMode("ok");
      mockSlides.setMode("ok");
      mock4orm.requests.length = 0;
      mockRef.requests.length = 0;
      mockSlides.requests.length = 0;
      const browser = await launchWorldBrowser();
      try {
        const { page, errors } = await browser.newTrackedPage();
        await page.goto(`${worker.baseUrl}/?renderer=webgl`);
        await page
          .locator("#status")
          .filter({ hasText: /player/i })
          .waitFor({ timeout: 25_000 });

        const fourOrmOk = await fetch(`${worker.baseUrl}/surfaces/4orm`, {
          headers: { "Cache-Control": "no-cache" },
        });
        assert.equal(fourOrmOk.status, 200);
        const fourOrmOkBody = (await fourOrmOk.json()) as {
          readonly status?: string;
        };
        assert.equal(fourOrmOkBody.status, "ok");
        assert.ok(mock4orm.requests.length > 0);
        const refOk = await fetch(`${worker.baseUrl}/surfaces/ref`);
        assert.equal(refOk.status, 200);
        const refOkBody = (await refOk.json()) as {
          readonly status?: string;
        };
        assert.equal(refOkBody.status, "ok");
        assert.ok(mockRef.requests.length > 0);
        const slidesOk = await fetch(`${worker.baseUrl}/surfaces/slides`);
        assert.equal(slidesOk.status, 200);
        assert.ok(mockSlides.requests.length > 0);

        mock4orm.setMode("error503");
        mockRef.setMode("error503");
        mockSlides.setMode("error503");
        mock4orm.requests.length = 0;
        mockRef.requests.length = 0;
        mockSlides.requests.length = 0;

        const fourOrmOutage = await fetch(`${worker.baseUrl}/surfaces/4orm`, {
          headers: { "Cache-Control": "no-cache" },
        });
        assert.equal(fourOrmOutage.status, 200);
        const fourOrmOutageBody = (await fourOrmOutage.json()) as {
          readonly status?: string;
        };
        assert.match(
          fourOrmOutageBody.status ?? "",
          /offline|unavailable|error/i,
        );
        assert.ok(mock4orm.requests.length > 0);

        const refOutage = await fetch(`${worker.baseUrl}/surfaces/ref`);
        assert.equal(refOutage.status, 200);
        const refOutageBody = (await refOutage.json()) as {
          readonly status?: string;
        };
        assert.match(refOutageBody.status ?? "", /offline|unavailable|error/i);
        assert.ok(mockRef.requests.length > 0);

        const slidesOutage = await fetch(`${worker.baseUrl}/surfaces/slides`);
        assert.equal(slidesOutage.status, 200);
        const slidesOutageBody = (await slidesOutage.json()) as {
          readonly status?: string;
        };
        assert.match(
          slidesOutageBody.status ?? "",
          /offline|unavailable|error/i,
        );
        assert.ok(mockSlides.requests.length > 0);

        const peer = await joinWorldRoom(worker.baseUrl, { room: "hall" });
        try {
          const seq = peer.sendInput({ forward: 0.5 });
          await peer.waitFor(
            () => (peer.pose?.ack ?? 0) >= seq,
            "hall stays responsive during upstream outage",
          );
        } finally {
          peer.close();
        }

        mock4orm.setMode("ok");
        mockRef.setMode("ok");
        mockSlides.setMode("ok");
        mock4orm.requests.length = 0;
        mockRef.requests.length = 0;
        mockSlides.requests.length = 0;

        const fourOrmRecovered = await fetch(
          `${worker.baseUrl}/surfaces/4orm`,
          { headers: { "Cache-Control": "no-cache" } },
        );
        assert.equal(fourOrmRecovered.status, 200);
        const fourOrmRecoveredBody = (await fourOrmRecovered.json()) as {
          readonly status?: string;
        };
        assert.equal(fourOrmRecoveredBody.status, "ok");
        assert.ok(mock4orm.requests.length > 0);

        const refRecovered = await fetch(`${worker.baseUrl}/surfaces/ref`);
        assert.equal(refRecovered.status, 200);
        const refRecoveredBody = (await refRecovered.json()) as {
          readonly status?: string;
        };
        assert.equal(refRecoveredBody.status, "ok");
        assert.ok(mockRef.requests.length > 0);

        const refMediaRes = await fetch(
          `${worker.baseUrl}/surfaces/ref/media/default/a1`,
        );
        assert.equal(refMediaRes.status, 200);

        const slidesRecovered = await fetch(
          `${worker.baseUrl}/surfaces/slides`,
        );
        assert.equal(slidesRecovered.status, 200);
        assert.ok(mockSlides.requests.length > 0);
        assert.deepEqual(errors.pageErrors, []);
        assert.deepEqual(errors.cspErrors, []);
        assert.deepEqual(errors.serverErrors, []);
      } finally {
        mock4orm.setMode("ok");
        mockRef.setMode("ok");
        mockSlides.setMode("ok");
        await browser.close();
      }
    },
  );
});
