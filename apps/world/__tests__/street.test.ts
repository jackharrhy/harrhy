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
import {
  cleanMagentaPixel,
  StreetPredictor,
} from "../shared/street-predictor.ts";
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

test("StreetPredictor + createStreetRoom stay smooth and monotonic when holding one direction under server clock drift and 60/120fps", () => {
  for (const frameDtMs of [1000 / 60, 1000 / 120]) {
    const room = createStreetRoom();
    try {
      // Spawn at x=-6, z=4 (wide open plaza) and hold Right (+X) for 2 seconds.
      const startPose = room.join("p1", { x: -6, y: 0, z: 4, yaw: 0 });
      const predictor = new StreetPredictor();
      predictor.seedPose(startPose, 32);

      const inFlightToServer: Array<{
        deliverAt: number;
        cmd: unknown;
      }> = [];
      const inFlightToClient: Array<{
        deliverAt: number;
        pose: ReturnType<typeof room.getPose>;
      }> = [];

      let now = 0;
      let nextServerStepAt = 17.5; // Server runs slightly slower (~57Hz) than 60Hz client
      let serverSteps = 0;
      const frames = Math.round(2000 / frameDtMs);
      let prevRenderX = startPose.x;
      let prevCameraX = startPose.x * 32;
      const stepDeltas: number[] = [];

      for (let f = 0; f < frames; f += 1) {
        now += frameDtMs;

        // Deliver packets that arrived at server
        while (
          inFlightToServer.length > 0 &&
          inFlightToServer[0]!.deliverAt <= now
        ) {
          const pkt = inFlightToServer.shift()!;
          room.input("p1", pkt.cmd);
        }

        // Advance server on its drifted clock and broadcast every 3rd tick
        while (nextServerStepAt <= now) {
          room.step();
          serverSteps += 1;
          if (serverSteps % 3 === 0) {
            inFlightToClient.push({
              deliverAt: nextServerStepAt + 22, // ~44ms RTT
              pose: room.getPose("p1"),
            });
          }
          // Add occasional 4ms jitter on server timer
          nextServerStepAt += 17.2 + (serverSteps % 7 === 0 ? 4 : 0);
        }

        // Deliver authoritative snapshots arriving at client
        while (
          inFlightToClient.length > 0 &&
          inFlightToClient[0]!.deliverAt <= now
        ) {
          const pkt = inFlightToClient.shift()!;
          if (pkt.pose) predictor.queueAuthoritativePose(pkt.pose, 32);
        }

        const sample = predictor.advanceFrame(
          frameDtMs,
          () => ({ dx: 1, dz: 0 }),
          (cmd) => {
            inFlightToServer.push({ deliverAt: now + 22, cmd });
          },
          { tilePx: 32, deadzonePx: 100 / 3, canSend: true },
        );
        assert.ok(sample, "predictor produced a render sample");

        const dx = sample.x - prevRenderX;
        assert.ok(
          dx >= -1e-6,
          `frame ${f} (${Math.round(1000 / frameDtMs)}fps): player snapped backwards (dx=${dx})`,
        );
        assert.ok(
          sample.cameraX >= prevCameraX - 1e-6,
          `frame ${f} (${Math.round(1000 / frameDtMs)}fps): camera snapped backwards (${sample.cameraX} < ${prevCameraX})`,
        );
        if (f > 5) stepDeltas.push(dx);
        prevRenderX = sample.x;
        prevCameraX = sample.cameraX;
      }

      // Verify smooth, consistent speed (~5.0 m/s * frameDtSec) without stutter spikes
      const expectedStep = 5.0 * (frameDtMs / 1000);
      const maxStep = Math.max(...stepDeltas);
      const minStep = Math.min(...stepDeltas);
      assert.ok(
        minStep > expectedStep * 0.65 && maxStep < expectedStep * 1.35,
        `smooth velocity at ${Math.round(1000 / frameDtMs)}fps (expected ~${expectedStep.toFixed(4)}, got [${minStep.toFixed(4)}, ${maxStep.toFixed(4)}])`,
      );
      // Verify server kept up without dropping commands
      const finalServerPose = room.getPose("p1")!;
      assert.ok(
        Math.abs(finalServerPose.x - predictor.currentPose!.x) < 0.6,
        `server tracked client cleanly without command drops (server=${finalServerPose.x.toFixed(2)}, client=${predictor.currentPose!.x.toFixed(2)})`,
      );
    } finally {
      room.dispose();
    }
  }
});

test("cleanMagentaPixel removes pure and anti-aliased pink border pixels without touching skin or hair", () => {
  // Pure magenta & anti-aliased pink fringe pixels observed in player.png
  const pinkSamples: Array<[number, number, number]> = [
    [255, 0, 255],
    [190, 32, 186],
    [97, 41, 88],
    [199, 28, 193],
    [223, 20, 219],
    [189, 33, 185],
    [133, 51, 124],
    [242, 12, 240],
  ];
  for (const [r, g, b] of pinkSamples) {
    const [, , , a] = cleanMagentaPixel(r, g, b, 255);
    assert.equal(
      a,
      0,
      `expected pink (${r},${g},${b}) to be keyed transparent`,
    );
  }

  // Warm skin tone and dark hair must stay opaque and intact
  const keepSamples: Array<[number, number, number]> = [
    [215, 162, 125],
    [168, 108, 76],
    [42, 34, 28],
    [245, 224, 205],
  ];
  for (const [r, g, b] of keepSamples) {
    const [cr, cg, cb, ca] = cleanMagentaPixel(r, g, b, 255);
    assert.deepEqual([cr, cg, cb, ca], [r, g, b, 255]);
  }
});
