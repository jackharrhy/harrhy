import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createBundleRoomRuntime } from "../celld/bundle-room.ts";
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
