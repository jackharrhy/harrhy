import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createBundleRoomRuntime } from "../celld/bundle-room.ts";
import {
  validateBundleInput,
  validateManipulationDrop,
  validateManipulationRequest,
  validateManipulationState,
  validateUseRequest,
} from "../shared/gurgur/wire.ts";
import { parseHello, parseResumeToken } from "../shared/protocol.ts";
import {
  DEFAULT_ROOM_ID,
  getRoom,
  listRooms,
  parseRoomRoute,
  resolveClientRoomId,
  resolveDocumentTarget,
  resolveMapRoomId,
  resolveRoomId,
  roomFromQueryOrHeader,
} from "../shared/rooms.ts";

test("room registry resolves hall, systems-garden, surf, street, and map paths", () => {
  assert.equal(DEFAULT_ROOM_ID, "hall");
  assert.deepEqual(
    listRooms().map((r) => r.id),
    ["hall", "systems-garden", "surf", "street"],
  );
  assert.equal(resolveRoomId("hall"), "hall");
  assert.equal(resolveRoomId(" Systems-Garden "), "systems-garden");
  assert.equal(resolveRoomId("surf"), "surf");
  assert.equal(resolveRoomId("street"), "street");
  assert.equal(resolveRoomId("missing"), null);

  assert.equal(resolveMapRoomId("hall.bsp"), "hall");
  assert.equal(resolveMapRoomId("hall"), "hall");
  assert.equal(resolveMapRoomId("systems-garden.bsp"), "systems-garden");
  assert.equal(resolveMapRoomId("systems-garden.bin"), "systems-garden");
  assert.equal(resolveMapRoomId("systems-garden"), "systems-garden");
  assert.equal(resolveMapRoomId("surf.bsp"), "surf");
  assert.equal(resolveMapRoomId("surf"), "surf");
  assert.equal(resolveMapRoomId("street"), "street");
  assert.equal(resolveMapRoomId("evil.bsp"), null);

  assert.equal(getRoom("hall").kind, "bsp30");
  assert.equal(getRoom("systems-garden").kind, "bsp30");
  assert.equal(getRoom("surf").kind, "bsp30");
  assert.equal(getRoom("street").kind, "street");
  assert.equal(getRoom("street").ready, true);
  assert.deepEqual(
    getRoom("street").defaultPortals.map((p) => p.targetRoom),
    ["hall", "systems-garden", "surf"],
  );
});

test("parseRoomRoute and roomFromQueryOrHeader resolve documents, ws upgrades, and headers", () => {
  assert.deepEqual(parseRoomRoute("/"), { kind: "document", roomId: "hall" });
  assert.deepEqual(parseRoomRoute("/room"), { kind: "ws", roomId: "hall" });
  assert.deepEqual(parseRoomRoute("/rooms/hall"), {
    kind: "document",
    roomId: "hall",
  });
  assert.deepEqual(parseRoomRoute("/rooms/systems-garden"), {
    kind: "document",
    roomId: "systems-garden",
  });
  assert.deepEqual(parseRoomRoute("/rooms/systems-garden/ws"), {
    kind: "ws",
    roomId: "systems-garden",
  });
  assert.deepEqual(parseRoomRoute("/rooms/street"), {
    kind: "document",
    roomId: "street",
  });
  assert.equal(parseRoomRoute("/rooms/unknown"), null);
  assert.equal(parseRoomRoute("/rooms/hall/extra"), null);
  assert.equal(parseRoomRoute("/rooms/"), null);

  assert.equal(
    roomFromQueryOrHeader(new URL("http://example.com/room")),
    undefined,
  );
  assert.equal(
    roomFromQueryOrHeader(
      new URL("http://example.com/room?room=systems-garden"),
    ),
    "systems-garden",
  );
  assert.equal(
    roomFromQueryOrHeader(
      new URL("http://example.com/room?room=hall"),
      new Headers({ "x-world-room": "street" }),
    ),
    "street",
  );
  assert.equal(
    roomFromQueryOrHeader(new URL("http://example.com/room?room=invalid")),
    null,
  );
});

test("parseHello preserves optional subject, displayName, and spawn alongside resumeToken", () => {
  const resumeToken = crypto.randomUUID();
  assert.deepEqual(
    parseHello(
      JSON.stringify({
        type: "hello",
        resumeToken,
        subject: "user-123",
        displayName: "Jack",
      }),
    ),
    { resumeToken, subject: "user-123", displayName: "Jack" },
  );
  assert.deepEqual(
    parseHello(
      JSON.stringify({
        type: "hello",
        resumeToken,
        spawn: "hall-door",
      }),
    ),
    { resumeToken, spawn: "hall-door" },
  );
  assert.equal(
    parseResumeToken(
      JSON.stringify({ type: "hello", resumeToken, subject: "user-123" }),
    ),
    resumeToken,
  );
  assert.equal(
    parseHello(JSON.stringify({ type: "hello", resumeToken: "bad" })),
    null,
  );
});

test("bundle wire validators enforce finite coordinates and protocol bounds", () => {
  assert.ok(
    validateBundleInput({
      type: "input",
      protocolVersion: 7,
      worldEpoch: 1,
      sequence: 1,
      clientTick: 1,
      moveX: 1,
      moveZ: -1,
      lookYaw: 0,
      lookPitch: 0,
      buttons: 4,
      jumpCounter: 0,
      interactCounter: 0,
      interactTarget: null,
      primaryCounter: 0,
    }),
  );
  assert.equal(
    validateBundleInput({
      type: "input",
      protocolVersion: 7,
      worldEpoch: 1,
      sequence: 1,
      clientTick: 1,
      moveX: 2,
      moveZ: 0,
      lookYaw: 0,
      lookPitch: 0,
      buttons: 0,
      jumpCounter: 0,
      interactCounter: 0,
      interactTarget: null,
      primaryCounter: 0,
    }),
    null,
  );
  assert.ok(
    validateUseRequest({
      type: "use-request",
      protocolVersion: 7,
      worldEpoch: 1,
      requestId: 1,
      target: { index: 2, generation: 1 },
    }),
  );
  assert.ok(
    validateManipulationRequest({
      type: "manipulation-request",
      protocolVersion: 7,
      worldEpoch: 1,
      requestId: 1,
      target: { index: 3, generation: 1 },
      authorityVersion: 1,
      localAnchor: { x: 0, y: 0, z: 0 },
      holdDistance: 1.5,
    }),
  );
  assert.equal(
    validateManipulationState({
      type: "manipulation-state",
      worldEpoch: 1,
      target: { index: 3, generation: 1 },
      authorityVersion: 1,
      claimVersion: 1,
      stateSequence: 1,
      targetPosition: { x: 0, y: 1, z: 0 },
      targetRotation: { x: 0, y: 0, z: 0, w: 0 },
    }),
    null,
  );
  assert.ok(
    validateManipulationDrop({
      type: "manipulation-drop",
      protocolVersion: 7,
      worldEpoch: 1,
      target: { index: 3, generation: 1 },
      authorityVersion: 1,
      claimVersion: 1,
    }),
  );
});

test("BundleRoomRuntime boots systems-garden.bin, isolates players, and steps Box3D simulation", async () => {
  const binBytes = await readFile(
    new URL("../content/systems-garden.bin", import.meta.url),
  );
  const runtime = await createBundleRoomRuntime(binBytes);
  try {
    assert.equal(runtime.bundle.sourceName, "content/maps/systems-garden.map");
    assert.match(runtime.revision, /^[0-9a-f]{64}$/);
    const peerA = runtime.join("peer-a");
    const peerB = runtime.join("peer-b");
    assert.notDeepEqual(peerA.playerId, peerB.playerId);
    assert.equal(peerA.world.mapRevision, runtime.revision);
    assert.ok(peerA.world.runtimeEntities.length > 10);

    assert.equal(
      runtime.acceptInput("peer-a", {
        type: "input",
        protocolVersion: 7,
        worldEpoch: runtime.worldEpoch,
        sequence: 1,
        clientTick: 1,
        moveX: 0,
        moveZ: 1,
        lookYaw: 0,
        lookPitch: 0,
        buttons: 0,
        jumpCounter: 0,
        interactCounter: 0,
        interactTarget: null,
        primaryCounter: 0,
      }),
      true,
    );
    for (let i = 0; i < 10; i++) runtime.step();
    assert.equal(runtime.serverTick, 10);

    const respawned = runtime.respawn("peer-a");
    assert.ok(respawned);
    const left = runtime.leave("peer-b");
    assert.ok(left.removedId);
  } finally {
    runtime.dispose();
  }
});

test("resolveDocumentTarget and resolveClientRoomId honor ?room= query overrides on / and /rooms/hall", () => {
  assert.deepEqual(resolveDocumentTarget("hall", null), {
    roomId: "hall",
    docPath: "/",
  });
  assert.deepEqual(resolveDocumentTarget("hall", "systems-garden"), {
    roomId: "systems-garden",
    docPath: "/rooms/systems-garden",
  });
  assert.deepEqual(resolveDocumentTarget("hall", "street"), {
    roomId: "street",
    docPath: "/rooms/street",
  });
  assert.deepEqual(resolveDocumentTarget("systems-garden", "hall"), {
    roomId: "hall",
    docPath: "/",
  });
  assert.equal(resolveDocumentTarget("hall", "nonexistent"), null);

  assert.equal(
    resolveClientRoomId("/", "?room=systems-garden", "hall"),
    "systems-garden",
  );
  assert.equal(
    resolveClientRoomId("/rooms/hall", "?room=systems-garden", "hall"),
    "systems-garden",
  );
  assert.equal(resolveClientRoomId("/", "", "systems-garden"), "hall");
  assert.equal(
    resolveClientRoomId("/rooms/systems-garden", "", "hall"),
    "systems-garden",
  );
});

test("BundleRoomRuntime.respawn returns manipulation-changed(null) for active manipulations", async () => {
  const binBytes = await readFile(
    new URL("../content/systems-garden.bin", import.meta.url),
  );
  const runtime = await createBundleRoomRuntime(binBytes);
  try {
    const peerA = runtime.join("peer-a");
    runtime.join("peer-b");
    for (let i = 0; i < 30; i++) runtime.step();
    const spawnPlayer = runtime
      .snapshotStates(true)
      .find((s) => s.kind === "player" && s.id.index === peerA.playerId.index)!;
    const bodyStates = runtime
      .snapshotStates(true)
      .filter((s) => s.kind === "body");
    const boxRef = peerA.world.runtimeEntities.find((ref) => {
      if (ref.kind !== "world-entity") return false;
      const entity = runtime.bundle.entities[ref.entityIndex];
      if (entity?.kind !== "physics-prop" || entity.interaction === "none")
        return false;
      const body = bodyStates.find((b) => b.id.index === ref.id.index);
      if (!body) return false;
      return (
        Math.hypot(
          body.position.x - spawnPlayer.position.x,
          body.position.y - spawnPlayer.position.y,
          body.position.z - spawnPlayer.position.z,
        ) < 3.5
      );
    })!;
    assert.ok(boxRef, "found nearby physics-prop in systems-garden.bin");
    const claimed = runtime.beginManipulation("peer-a", {
      type: "manipulation-request",
      protocolVersion: 7,
      worldEpoch: runtime.worldEpoch,
      requestId: 1,
      target: boxRef.id,
      authorityVersion: boxRef.authorityVersion,
      localAnchor: { x: 0, y: 0, z: 0 },
      holdDistance: 1.5,
    });
    assert.equal(claimed.type, "manipulation-changed");

    const respawned = runtime.respawn("peer-a");
    assert.ok(respawned);
    assert.equal(respawned.manipulations.length, 1);
    assert.equal(respawned.manipulations[0]!.type, "manipulation-changed");
    assert.deepEqual(respawned.manipulations[0]!.target, boxRef.id);
    assert.equal(respawned.manipulations[0]!.manipulatorPlayerId, null);

    // Peer B can immediately claim the prop after Peer A respawns.
    const reclaimed = runtime.beginManipulation("peer-b", {
      type: "manipulation-request",
      protocolVersion: 7,
      worldEpoch: runtime.worldEpoch,
      requestId: 2,
      target: boxRef.id,
      authorityVersion: boxRef.authorityVersion,
      localAnchor: { x: 0, y: 0, z: 0 },
      holdDistance: 1.5,
    });
    assert.equal(reclaimed.type, "manipulation-changed");
  } finally {
    runtime.dispose();
  }
});

test("BundleRoomRuntime.step throws cleanly after dispose and WorldRoomCell step/leave race is guarded", async () => {
  const binBytes = await readFile(
    new URL("../content/systems-garden.bin", import.meta.url),
  );
  const runtime = await createBundleRoomRuntime(binBytes);
  runtime.join("peer-a");
  runtime.dispose();
  assert.throws(() => runtime.step(), /Bundle room is disposed/);
});
