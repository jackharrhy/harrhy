import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { NETWORK_FLAG_HELD } from "../../shared/gurgur/config.ts";
import {
  decodeWorldBundle,
  type WorldBundle,
} from "../../shared/gurgur/world.ts";
import { getRoomPortals } from "../../shared/portals.ts";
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

function findPortals(client: WorldRoomClient) {
  for (let i = client.messages.length - 1; i >= 0; i -= 1) {
    const msg = client.messages[i]!;
    const raw =
      (Array.isArray(msg.portals) ? msg.portals : null) ??
      (Array.isArray(msg.doors) ? msg.doors : null) ??
      (Array.isArray(msg.entities) ? msg.entities : null);
    if (!raw) continue;
    const list = (raw as Record<string, unknown>[])
      .filter(
        (item) =>
          typeof (item.targetRoom ?? item.destination ?? item.room) ===
          "string",
      )
      .map((item) => ({
        id: String(item.id ?? item.name ?? item.targetRoom),
        targetRoom: String(item.targetRoom ?? item.destination ?? item.room),
        x: Number(item.x ?? 0),
        z: Number(item.z ?? 0),
      }));
    if (list.length > 0) return list;
  }
  return [];
}

function findEntities(client: WorldRoomClient): Record<string, unknown>[] {
  for (let i = client.messages.length - 1; i >= 0; i -= 1) {
    const msg = client.messages[i]!;
    if (Array.isArray(msg.entities)) {
      return msg.entities as Record<string, unknown>[];
    }
  }
  return [];
}

function findEntityByName(
  client: WorldRoomClient,
  nameOrId: string,
): Record<string, unknown> | undefined {
  return findEntities(client).find(
    (e) =>
      e.id === nameOrId ||
      e.name === nameOrId ||
      e.targetname === nameOrId ||
      e.classname === nameOrId,
  );
}

async function transitionViaDoor(
  baseUrl: string,
  client: WorldRoomClient,
  targetRoom: string,
  resumeToken: string,
): Promise<WorldRoomClient> {
  await client.waitFor(
    () => findPortals(client).some((p) => p.targetRoom === targetRoom),
    `${targetRoom} portal in ${client.roomId}`,
  );
  const portal = findPortals(client).find((p) => p.targetRoom === targetRoom)!;
  await client.walkTo(portal.x, portal.z, 2.0, 8_000);
  client.send({
    type: "door-transition",
    doorId: portal.id,
    targetRoom,
  });
  await client.waitMessage(
    (m) =>
      (m.type === "room-transition" || m.type === "transition") &&
      (m.room === targetRoom || m.targetRoom === targetRoom),
    `${client.roomId}->${targetRoom} transition`,
  );
  client.close();
  return joinWorldRoom(baseUrl, {
    room: targetRoom,
    resumeToken,
  });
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
      const browser = await launchWorldBrowser();
      try {
        const { page, errors } = await browser.newTrackedPage();
        await page.goto(`${worker.baseUrl}/rooms/street?renderer=webgl`);
        await page.getByRole("status").waitFor({ timeout: 15_000 });
        assert.deepEqual(errors.pageErrors, []);
        assert.deepEqual(errors.cspErrors, []);
      } finally {
        await browser.close();
      }

      let activeClient: WorldRoomClient | null = null;
      try {
        const street = await joinWorldRoom(worker.baseUrl, {
          room: "street",
          resumeToken: token,
        });
        activeClient = street;

        const hall = await transitionViaDoor(
          worker.baseUrl,
          street,
          "hall",
          token,
        );
        activeClient = hall;
        assert.equal(hall.resumeToken, token);

        await hall.waitFor(
          () => findPortals(hall).length > 0,
          "portals loaded in hall",
        );
        let garden: WorldRoomClient;
        if (findPortals(hall).some((p) => p.targetRoom === "systems-garden")) {
          garden = await transitionViaDoor(
            worker.baseUrl,
            hall,
            "systems-garden",
            token,
          );
        } else {
          const midStreet = await transitionViaDoor(
            worker.baseUrl,
            hall,
            "street",
            token,
          );
          activeClient = midStreet;
          garden = await transitionViaDoor(
            worker.baseUrl,
            midStreet,
            "systems-garden",
            token,
          );
        }
        activeClient = garden;
        assert.equal(garden.resumeToken, token);

        await garden.waitFor(
          () => findEntities(garden).length > 0,
          "systems-garden entities loaded",
        );

        const button = findEntities(garden).find(
          (e) => e.classname === "func_button",
        );
        assert.ok(button, "Expected func_button in systems-garden");
        const buttonId = String(button.id ?? button.name);
        const targetDoorName = String(button.target ?? "door_1");
        await garden.walkTo(
          Number(button.x ?? 0),
          Number(button.z ?? 0),
          2.0,
          8_000,
        );
        garden.send({ type: "use", target: buttonId });
        await garden.waitFor(() => {
          const door = findEntityByName(garden, targetDoorName);
          return Number(door?.progress ?? 0) > 0.1 || door?.open === true;
        }, "func_door opens after func_button use");

        const prop = findEntities(garden).find(
          (e) => e.classname === "func_physics" && e.grabbable !== false,
        );
        assert.ok(
          prop,
          "Expected grabbable func_physics prop in systems-garden",
        );
        const propId = String(prop.id ?? prop.name);
        const px = Number(prop.x ?? 0);
        const pz = Number(prop.z ?? 0);
        await garden.walkTo(px, pz, 2.2, 8_000);
        garden.send({
          type: "beginManipulation",
          target: propId,
          claimVersion: 1,
          localAnchor: [0, 0, 0],
        });
        await garden.waitFor(() => {
          const current = findEntityByName(garden, propId);
          return (
            current?.holder === garden.id || current?.claimedBy === garden.id
          );
        }, "grabbed prop in systems-garden");
        const targetY = Number(prop.y ?? 1) + 0.3;
        garden.send({
          type: "updateManipulation",
          target: propId,
          claimVersion: 1,
          stateSequence: 1,
          targetPosition: [px, targetY, pz],
          targetRotation: [0, 0, 0, 1],
        });
        await garden.waitFor(() => {
          const current = findEntityByName(garden, propId);
          return Math.abs(Number(current?.y ?? 0) - targetY) < 0.25;
        }, "moved grabbed prop in systems-garden");
        garden.send({
          type: "endManipulation",
          target: propId,
          claimVersion: 1,
        });
        await garden.waitFor(() => {
          const current = findEntityByName(garden, propId);
          return !current?.holder && !current?.claimedBy;
        }, "released prop cleanly");

        const trigger = findEntities(garden).find(
          (e) =>
            e.classname === "trigger_multiple" ||
            e.targetname === "trigger.audio.dylan",
        );
        assert.ok(trigger, "Expected trigger_multiple in systems-garden");
        await garden.walkTo(
          Number(trigger.x ?? 0),
          Number(trigger.z ?? 0),
          1.2,
          8_000,
        );
        await garden.waitFor(
          () =>
            garden.messages.some(
              (m) =>
                (m.type === "trigger" || m.type === "audio-trigger") &&
                m.active === true,
            ),
          "trigger_multiple fires in systems-garden",
        );

        const backStreet = await transitionViaDoor(
          worker.baseUrl,
          garden,
          "street",
          token,
        );
        activeClient = backStreet;
        assert.equal(backStreet.resumeToken, token);
        assert.ok(backStreet.pose !== null);
      } finally {
        activeClient?.close();
      }
    },
  );

  it(
    "T4-R2-02: Two-Player Pool Match with TablePresence, ball-in-hand ghost, audio, and 2-player rematch",
    { timeout: 45_000 },
    async () => {
      const { worker } = await getTestContext();
      const a = await joinWorldRoom(worker.baseUrl, { room: "hall" });
      const b = await joinWorldRoom(worker.baseUrl, { room: "hall" });
      try {
        const table = a.tables.get("hall-table")!.table as {
          readonly id: string;
          readonly x: number;
          readonly z: number;
        };
        await Promise.all([
          a.walkTo(table.x, table.z, 2.5, 8_000),
          b.walkTo(table.x, table.z, 2.5, 8_000),
        ]);
        a.send({ type: "pool-join", tableId: "hall-table" });
        await a.waitFor(
          () =>
            ((a.tables.get("hall-table")?.seats as string[]) ?? []).includes(
              a.id,
            ),
          "A seated",
        );
        b.send({ type: "pool-join", tableId: "hall-table" });
        await a.waitFor(
          () => a.tables.get("hall-table")?.phase === "aiming",
          "rack active",
        );
        const cueYaw = Math.atan2(-1.27 - -0.635, -0.635 - 0);
        const turnToken = Number(a.tables.get("hall-table")?.turnToken);
        a.send({
          type: "pool-cue",
          tableId: "hall-table",
          turnToken,
          yaw: cueYaw,
          power: 0.7,
        });
        await b.waitFor(
          () => Boolean((b.tables.get("hall-table") as { cue?: unknown })?.cue),
          "B sees remote cue presence",
        );
        a.send({
          type: "pool-shot",
          tableId: "hall-table",
          turnToken,
          yaw: cueYaw,
          power: 0.72,
        });
        await b.waitFor(
          () => b.tables.get("hall-table")?.phase === "ball-in-hand",
          "scratch gives B ball-in-hand",
          15_000,
        );
        assert.ok(a.sounds.some((s) => s.kind === "cue"));
        const bihState = b.tables.get("hall-table") as {
          readonly turn?: string;
          readonly turnToken: number;
          readonly balls: readonly {
            readonly id: number;
            readonly x: number;
            readonly z: number;
          }[];
        };
        const placer = bihState.turn === a.id ? a : b;
        placer.send({
          type: "pool-cue",
          tableId: "hall-table",
          turnToken: bihState.turnToken,
          yaw: 0,
          power: 0,
          placement: { x: 0.1, z: -0.3 },
        });
        await a.waitFor(
          () =>
            Boolean(
              (
                a.tables.get("hall-table") as {
                  cue?: { placement?: unknown };
                }
              )?.cue?.placement,
            ),
          "A sees ball-in-hand placement ghost",
        );

        const eight = bihState.balls.find((ball) => ball.id === 8)!;
        const pockets: readonly [number, number][] = [
          [-0.635, -1.27],
          [0.635, -1.27],
          [-0.635, 1.27],
          [0.635, 1.27],
        ];
        let bestPocket = pockets[0]!;
        let bestDist = Infinity;
        for (const p of pockets) {
          const d = Math.hypot(p[0] - eight.x, p[1] - eight.z);
          if (d < bestDist) {
            bestDist = d;
            bestPocket = p;
          }
        }
        const dx = (bestPocket[0] - eight.x) / bestDist;
        const dz = (bestPocket[1] - eight.z) / bestDist;
        placer.send({
          type: "pool-place",
          tableId: "hall-table",
          turnToken: bihState.turnToken,
          x: eight.x - dx * 0.085,
          z: eight.z - dz * 0.085,
        });
        await placer.waitFor(
          () => placer.tables.get("hall-table")?.phase === "aiming",
          "cue placed for 8-ball finish shot",
        );
        const aimToken = Number(placer.tables.get("hall-table")?.turnToken);
        placer.send({
          type: "pool-shot",
          tableId: "hall-table",
          turnToken: aimToken,
          yaw: Math.atan2(bestPocket[1] - eight.z, bestPocket[0] - eight.x),
          power: 0.85,
        });
        await Promise.all([
          a.waitFor(
            () => a.tables.get("hall-table")?.phase === "finished",
            "A sees finished rack",
            15_000,
          ),
          b.waitFor(
            () => b.tables.get("hall-table")?.phase === "finished",
            "B sees finished rack",
            15_000,
          ),
        ]);

        const finishedToken = Number(a.tables.get("hall-table")?.turnToken);
        a.send({
          type: "pool-rematch",
          tableId: "hall-table",
          turnToken: finishedToken,
        });
        await a.waitFor(
          () =>
            (
              (
                a.tables.get("hall-table") as {
                  rematchReady?: readonly string[];
                }
              )?.rematchReady ?? []
            ).includes(a.id) &&
            a.tables.get("hall-table")?.phase === "finished",
          "A marks rematchReady while rack stays finished",
        );
        b.send({
          type: "pool-rematch",
          tableId: "hall-table",
          turnToken: Number(b.tables.get("hall-table")?.turnToken),
        });
        await Promise.all([
          a.waitFor(
            () => a.tables.get("hall-table")?.phase === "aiming",
            "A starts rematch rack",
          ),
          b.waitFor(
            () => b.tables.get("hall-table")?.phase === "aiming",
            "B starts rematch rack",
          ),
        ]);
      } finally {
        a.close();
        b.close();
      }
    },
  );

  it(
    "T4-R2-03: Chess Match with capture, checkmate, move log, spectator, and rematch",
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
          readonly captured?: readonly unknown[];
          readonly pieces?: readonly unknown[];
          readonly history?: readonly unknown[];
          readonly moves?: readonly unknown[];
        };
        assert.equal(ended.check, true);
        assert.match(ended.result ?? "", /Checkmate/);
        assert.equal((ended.history ?? ended.moves ?? []).length, 7);
        assert.ok(
          (Array.isArray(ended.captured) && ended.captured.length >= 1) ||
            (Array.isArray(ended.pieces) && ended.pieces.length === 31),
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
      } finally {
        white.close();
        black.close();
        spectator.close();
      }
    },
  );

  it(
    "T4-R2-04: Shared Radio Listening Party with TRACKS R2, multi-client NTP, SCHEDULED_PLAY, and restart persistence",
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
        await page.getByRole("status").waitFor({ timeout: 15_000 });

        const fourOrmOk = await fetch(`${worker.baseUrl}/surfaces/4orm`);
        assert.equal(fourOrmOk.status, 200);
        assert.ok(mock4orm.requests.length > 0);
        const refOk = await fetch(`${worker.baseUrl}/surfaces/ref/b1`);
        assert.equal(refOk.status, 200);
        assert.ok(mockRef.requests.length > 0);
        const slidesOk = await fetch(`${worker.baseUrl}/surfaces/slides`);
        assert.equal(slidesOk.status, 200);
        assert.ok(mockSlides.requests.length > 0);

        mockRef.setMode("error503");
        mockSlides.setMode("error503");
        mockRef.requests.length = 0;
        mockSlides.requests.length = 0;
        const refOutage = await fetch(`${worker.baseUrl}/surfaces/ref/b1`);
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

        mockRef.setMode("ok");
        mockSlides.setMode("ok");
        mockRef.requests.length = 0;
        mockSlides.requests.length = 0;
        const refRecovered = await fetch(`${worker.baseUrl}/surfaces/ref/b1`);
        assert.equal(refRecovered.status, 200);
        assert.ok(mockRef.requests.length > 0);
        const slidesRecovered = await fetch(
          `${worker.baseUrl}/surfaces/slides`,
        );
        assert.equal(slidesRecovered.status, 200);
        assert.ok(mockSlides.requests.length > 0);
        assert.deepEqual(errors.pageErrors, []);
      } finally {
        mockRef.setMode("ok");
        mockSlides.setMode("ok");
        await browser.close();
      }
    },
  );
});
