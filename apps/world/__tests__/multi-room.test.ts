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
  resolveMapRoomId,
  resolveRoomId,
  roomFromQueryOrHeader,
} from "../shared/rooms.ts";

test("room registry resolves hall, systems-garden, street stub, and map paths", () => {
  assert.equal(DEFAULT_ROOM_ID, "hall");
  assert.deepEqual(
    listRooms().map((r) => r.id),
    ["hall", "systems-garden", "street"],
  );
  assert.equal(resolveRoomId("hall"), "hall");
  assert.equal(resolveRoomId(" Systems-Garden "), "systems-garden");
  assert.equal(resolveRoomId("street"), "street");
  assert.equal(resolveRoomId("missing"), null);

  assert.equal(resolveMapRoomId("hall.bsp"), "hall");
  assert.equal(resolveMapRoomId("hall"), "hall");
  assert.equal(resolveMapRoomId("systems-garden.bin"), "systems-garden");
  assert.equal(resolveMapRoomId("systems-garden"), "systems-garden");
  assert.equal(resolveMapRoomId("street"), "street");
  assert.equal(resolveMapRoomId("evil.bsp"), null);

  assert.equal(getRoom("hall").kind, "bsp30");
  assert.equal(getRoom("systems-garden").kind, "world-bundle");
  assert.equal(getRoom("street").kind, "stub");
  assert.equal(getRoom("street").ready, false);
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

test("parseHello preserves optional subject and displayName alongside resumeToken", () => {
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
