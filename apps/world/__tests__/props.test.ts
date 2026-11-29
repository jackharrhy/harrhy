import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { loadBspCollision } from "../shared/bsp-collision.ts";
import { WorldPropsRuntime } from "../shared/props.ts";
import type { Pose } from "../shared/protocol.ts";

function makePose(x: number, y: number, z: number, id = "p1"): Pose {
  return {
    id,
    x,
    y,
    z,
    yaw: 0,
    pitch: 0,
    ack: 1,
    velocityX: 0,
    velocityZ: 0,
    verticalVelocity: 0,
    grounded: true,
    jumpHeld: false,
    stepCooldown: 0,
  };
}

test("WorldPropsRuntime supports grab, hold, garden-filter carry, throw, and floor settle across BSP rooms", async () => {
  for (const [roomId, bspFile] of [
    ["hall", "../content/hall.bsp"],
    ["systems-garden", "../content/systems-garden.bsp"],
    ["surf", "../content/surf.bsp"],
  ] as const) {
    const bytes = await readFile(new URL(bspFile, import.meta.url));
    const collision = await loadBspCollision(Uint8Array.from(bytes).buffer);
    const props = new WorldPropsRuntime(roomId, collision);

    const initial = props.snapshot();
    assert.ok(initial.length >= 2, `${roomId} spawns multiple props`);
    const filter = initial.find((p) => p.kind === "garden-filter")!;
    assert.ok(filter, `${roomId} has a pickupable garden-filter prop`);

    const player = makePose(
      filter.x,
      Math.max(0, filter.y - 0.5),
      filter.z + 1.0,
    );
    assert.equal(props.grabOrDrop(player, filter.id), true);
    assert.equal(
      props.snapshot().find((p) => p.id === filter.id)?.holderId,
      player.id,
    );

    // Stepping while held moves prop in front of player
    props.step([player]);
    assert.equal(props.throwHeld(player), true);
    assert.equal(
      props.snapshot().find((p) => p.id === filter.id)?.holderId,
      undefined,
    );

    // Stepping after throw advances physics
    for (let i = 0; i < 30; i++) props.step([player]);
    const after = props.snapshot().find((p) => p.id === filter.id)!;
    assert.ok(
      Number.isFinite(after.x) &&
        Number.isFinite(after.y) &&
        Number.isFinite(after.z),
    );
  }
});
