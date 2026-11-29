import assert from "node:assert/strict";
import test from "node:test";
import { resolveRoomSpawn } from "../shared/portals.ts";
import {
  findStreetPath,
  isStreetPositionClear,
  moveStreetAndSlide,
  STREET_MAX_X,
  STREET_MAX_Z,
  STREET_MIN_X,
  STREET_MIN_Z,
  STREET_PLAYER_HALF,
  streetTileAt,
  worldToStreetCell,
} from "../shared/street.ts";
import { createStreetRoom } from "../shared/street-room.ts";

test("createStreetRoom handles default, hall-door, systems-garden-door spawns, fallback, and respawn", () => {
  const room = createStreetRoom();
  try {
    const defPose = room.join("p-default");
    assert.deepEqual(
      { x: defPose.x, y: defPose.y, z: defPose.z, yaw: defPose.yaw },
      resolveRoomSpawn("street", "default"),
    );

    const hallPose = room.join(
      "p-hall",
      resolveRoomSpawn("street", "hall-door"),
    );
    assert.equal(hallPose.x, -6);
    assert.equal(hallPose.z, 0.6);
    assert.equal(hallPose.yaw, Math.PI);

    const sgPose = room.join(
      "p-sg",
      resolveRoomSpawn("street", "systems-garden-door"),
    );
    assert.equal(sgPose.x, 6);
    assert.equal(sgPose.z, 0.6);
    assert.equal(sgPose.yaw, Math.PI);

    // Unknown or invalid spawn safely falls back to default.
    const fallback = room.join(
      "p-fallback",
      resolveRoomSpawn("street", "nonexistent-spawn"),
    );
    assert.deepEqual(
      { x: fallback.x, y: fallback.y, z: fallback.z, yaw: fallback.yaw },
      resolveRoomSpawn("street", "default"),
    );

    // Stepping moves north with yaw=0 and forward=1; respawn returns to default spawn.
    assert.equal(
      room.input("p-hall", {
        seq: 1,
        forward: 1,
        strafe: 0,
        jump: false,
        yaw: 0,
        pitch: 0,
      }),
      true,
    );
    // Rejects stale sequence numbers.
    assert.equal(
      room.input("p-hall", {
        seq: 1,
        forward: 1,
        strafe: 0,
        jump: false,
        yaw: 0,
        pitch: 0,
      }),
      false,
    );
    room.step();
    const moved = room.getPose("p-hall")!;
    assert.ok(moved.z < hallPose.z);
    assert.equal(moved.ack, 1);

    const respawned = room.respawn("p-hall")!;
    assert.equal(respawned.x, 0);
    assert.equal(respawned.z, 2.5);
    assert.equal(respawned.ack, 1);

    assert.equal(room.leave("p-hall"), true);
    assert.equal(room.getPose("p-hall"), undefined);
  } finally {
    room.dispose();
  }
});

test("moveStreetAndSlide blocks solid walls, applies corner correction, and clamps world bounds", () => {
  // Walking north straight into the Pool Hall facade wall at x=-4, z=0 -> blocked before z=-0.5.
  let pos = { x: -4, z: 0.2 };
  for (let i = 0; i < 30; i += 1) {
    const next = moveStreetAndSlide(
      pos,
      { forward: 1, strafe: 0, yaw: 0 },
      1 / 60,
    );
    pos = { x: next.x, z: next.z };
  }
  assert.ok(
    pos.z >= -0.5 + STREET_PLAYER_HALF - 1e-6,
    `stopped outside solid wall (z=${pos.z})`,
  );
  assert.equal(isStreetPositionClear(pos.x, pos.z), true);

  // Corner correction nudges player past the edge of a planter/wall when clipped by <= 2px.
  const planterTile = streetTileAt(
    worldToStreetCell(-11, 1).col,
    worldToStreetCell(-11, 1).row,
  )!;
  assert.equal(planterTile.solid, true);
  // Position just barely overlapping the south edge of planter at (-11, 1) while moving east/west
  const nudged = moveStreetAndSlide(
    {
      x: planterTile.x - 0.5 - STREET_PLAYER_HALF + 0.02,
      z: planterTile.z + 0.5 + STREET_PLAYER_HALF - 0.03,
    },
    { forward: 0, strafe: 1, yaw: 0 },
    1 / 60,
  );
  assert.ok(nudged.z >= planterTile.z + 0.5 + STREET_PLAYER_HALF - 1e-6);

  // Clamps to outer world bounds even at large step delta.
  const clamped = moveStreetAndSlide(
    { x: STREET_MAX_X - 0.5, z: STREET_MAX_Z - 0.5 },
    { forward: -1, strafe: 1, yaw: 0 },
    10,
  );
  assert.ok(clamped.x <= STREET_MAX_X - STREET_PLAYER_HALF + 1e-6);
  assert.ok(clamped.x >= STREET_MIN_X + STREET_PLAYER_HALF - 1e-6);
  assert.ok(clamped.z <= STREET_MAX_Z - STREET_PLAYER_HALF + 1e-6);
  assert.ok(clamped.z >= STREET_MIN_Z + STREET_PLAYER_HALF - 1e-6);

  // High dt does not tunnel through a 1-tile planter or north facade wall.
  const beforePlanter = { x: -12, z: 1 };
  const afterPlanter = moveStreetAndSlide(
    beforePlanter,
    { forward: 0, strafe: 1, yaw: 0 },
    0.5,
  );
  assert.ok(
    afterPlanter.x <= -11 - 0.5 - STREET_PLAYER_HALF + 1e-6,
    `high-dt did not tunnel past planter (x=${afterPlanter.x})`,
  );
  assert.equal(isStreetPositionClear(afterPlanter.x, afterPlanter.z), true);

  const beforeWall = { x: -4, z: 0.2 };
  const afterWall = moveStreetAndSlide(
    beforeWall,
    { forward: 1, strafe: 0, yaw: 0 },
    0.5,
  );
  assert.ok(
    afterWall.z >= -0.5 + STREET_PLAYER_HALF - 1e-6,
    `high-dt did not tunnel into north facade (z=${afterWall.z})`,
  );
  assert.equal(isStreetPositionClear(afterWall.x, afterWall.z), true);

  // Non-finite coordinates are never clear.
  assert.equal(isStreetPositionClear(Number.NaN, 0), false);
  assert.equal(isStreetPositionClear(0, Number.POSITIVE_INFINITY), false);
  assert.equal(isStreetPositionClear(undefined as unknown as number, 0), false);
});

test("findStreetPath routes from plaza center to both Pool Hall and Systems Garden doors", () => {
  const start = resolveRoomSpawn("street", "default");
  const hallPath = findStreetPath(start, { x: -6, z: -1 });
  assert.ok(hallPath && hallPath.length > 0, "found path to Pool Hall door");
  assert.equal(hallPath.at(-1)!.x, -6);
  assert.equal(hallPath.at(-1)!.z, -1);
  for (const pt of hallPath) {
    const cell = worldToStreetCell(pt.x, pt.z);
    assert.equal(streetTileAt(cell.col, cell.row)?.solid, false);
  }

  const gardenPath = findStreetPath(start, { x: 6, z: -1 });
  assert.ok(
    gardenPath && gardenPath.length > 0,
    "found path to Systems Garden door",
  );
  assert.equal(gardenPath.at(-1)!.x, 6);
  assert.equal(gardenPath.at(-1)!.z, -1);
  for (const pt of gardenPath) {
    const cell = worldToStreetCell(pt.x, pt.z);
    assert.equal(streetTileAt(cell.col, cell.row)?.solid, false);
  }
});
