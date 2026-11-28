import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import {
  Box3,
  BoxGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  Vector3,
} from "three/webgpu";
import {
  BALL_RADIUS,
  TABLE_HALF_LENGTH,
  TABLE_HALF_WIDTH,
  canPlaceCueAt,
  createRack,
} from "@harrhy/pool";
import { PoolPhysics } from "@harrhy/pool/engine";
import { FELT_Y, POCKETS } from "@harrhy/pool/table";
import { AudioEventGate, consumeHeard } from "../app/audio-mix.ts";
import { listenerPose } from "../app/audio-listener.ts";
import { fixtureOpacity } from "../app/fixture-visibility.ts";
import { createWorldShotPrediction } from "../app/pool-prediction.ts";
import type { TablePresence as TablePresenceClass } from "../app/table-presence.ts";
import type { PoolState } from "../shared/pool-wire.ts";

async function loadTablePresence(): Promise<typeof TablePresenceClass> {
  const externals = new Set([
    "three",
    "three/webgpu",
    "@harrhy/pool",
    "@harrhy/pool/table",
  ]);
  const result = await build({
    entryPoints: [
      fileURLToPath(new URL("../app/table-presence.ts", import.meta.url)),
    ],
    bundle: true,
    write: false,
    format: "esm",
    platform: "neutral",
    define: {
      "import.meta.url": JSON.stringify(
        import.meta.resolve("@harrhy/pool/presentation"),
      ),
    },
    plugins: [
      {
        name: "resolve-node-externals",
        setup(pluginBuild) {
          pluginBuild.onResolve({ filter: /.*/ }, (args) => {
            if (externals.has(args.path)) {
              return { path: import.meta.resolve(args.path), external: true };
            }
            return null;
          });
        },
      },
    ],
  });
  const code = result.outputFiles[0]!.text;
  const mod = (await import(
    `data:text/javascript;base64,${Buffer.from(code).toString("base64")}`
  )) as { TablePresence: typeof TablePresenceClass };
  return mod.TablePresence;
}

test("canPlaceCueAt validates scratched racks without ball 0", () => {
  const withoutCue = createRack().filter((ball) => ball.id !== 0);
  assert.equal(canPlaceCueAt(withoutCue, 0, -0.5), true);
  assert.equal(canPlaceCueAt(withoutCue, POCKETS[0]!.x, POCKETS[0]!.z), false);
  const eight = withoutCue.find((ball) => ball.id === 8)!;
  assert.equal(canPlaceCueAt(withoutCue, eight.x, eight.z), false);
  assert.equal(canPlaceCueAt(withoutCue, TABLE_HALF_WIDTH, 0), false);
  assert.equal(canPlaceCueAt(withoutCue, 0, TABLE_HALF_LENGTH), false);
  assert.equal(canPlaceCueAt(withoutCue, Number.NaN, 0), false);
  assert.equal(
    canPlaceCueAt(withoutCue, TABLE_HALF_WIDTH - BALL_RADIUS - 0.02, -0.3),
    true,
  );
});

test("AudioEventGate and consumeHeard deduplicate predicted vs server sounds", () => {
  const gate = new AudioEventGate();
  const ctx = { tableId: "hall-table", rack: 0, turn: 4 };
  const cueSound = {
    kind: "cue" as const,
    ballId: 0,
    x: 0,
    y: FELT_Y + BALL_RADIUS,
    z: -0.5,
    speed: 3.2,
  };
  gate.begin(1000, 1000);
  gate.remember(ctx, cueSound, 1000, "predicted");

  // Matching server confirmation is consumed once.
  assert.equal(
    consumeHeard(gate.heard, ctx, { ...cueSound, x: 0.02 }, 1050, "predicted"),
    true,
  );
  // A second duplicate is not consumed because the first entry was removed.
  assert.equal(
    consumeHeard(gate.heard, ctx, cueSound, 1060, "predicted"),
    false,
  );

  // Symmetric ball-pair normalization (ballId/otherBallId) matches regardless of order.
  const ballSound = {
    kind: "ball" as const,
    ballId: 1,
    otherBallId: 8,
    x: 0.1,
    y: FELT_Y + BALL_RADIUS,
    z: 0.6,
    speed: 2.1,
  };
  gate.remember(ctx, ballSound, 1100, "predicted");
  assert.equal(
    consumeHeard(
      gate.heard,
      ctx,
      { ...ballSound, ballId: 8, otherBallId: 1 },
      1150,
      "predicted",
    ),
    true,
  );
});

test("listenerPose follows horizontal camera direction and falls back when vertical", () => {
  const seated = listenerPose(
    { x: 5, y: 0, z: 5 },
    { x: 10, y: 1, z: -2 },
    { x: 0, y: -1, z: 0 },
    FELT_Y,
  );
  assert.deepEqual(seated.forward, { x: 0, y: 0, z: -1 });
  assert.equal(seated.position.y, 1 + FELT_Y + 0.55);
  assert.equal(seated.position.x, 10);
  assert.ok(Math.abs(seated.position.z - (-2 + 0.35)) < 1e-9);

  const walking = listenerPose(
    { x: 2, y: 0.5, z: 3 },
    null,
    { x: 3, y: 0, z: 4 },
    FELT_Y,
  );
  assert.deepEqual(walking.position, { x: 2, y: 2.15, z: 3 });
  assert.ok(Math.abs(walking.forward.x - 0.6) < 1e-9);
  assert.ok(Math.abs(walking.forward.z - 0.8) < 1e-9);
});

test("fixtureOpacity fades pendant shades obstructing the camera-to-felt view", () => {
  const blocker = [
    new Box3(
      new Vector3(-0.3, FELT_Y + 0.8, -0.3),
      new Vector3(0.3, FELT_Y + 1.2, 0.3),
    ),
  ];
  const occluded = fixtureOpacity(blocker, new Vector3(0, FELT_Y + 2.2, 0.05), {
    x: 0,
    z: 0,
  });
  const clear = fixtureOpacity(blocker, new Vector3(0, FELT_Y + 0.2, 4), {
    x: 0,
    z: 0,
  });
  assert.ok(occluded < 0.25, `expected occluded < 0.25, got ${occluded}`);
  assert.ok(clear > 0.99, `expected clear > 0.99, got ${clear}`);
});

test("shot prediction emits predicted cue sound with rolling turnToken", () => {
  const physics = new PoolPhysics();
  const emitted: { tableId: string; turnToken: number; kind: string }[] = [];
  const prediction = createWorldShotPrediction((tableId, turnToken, sound) => {
    emitted.push({ tableId, turnToken, kind: sound.kind });
  });
  try {
    const state: PoolState = {
      type: "pool",
      sampledAt: 0,
      table: { id: "hall-table", x: 0, y: 0, z: 0, yaw: 0 },
      balls: physics.balls.map(({ id, x, y, z, q }) => ({
        id,
        x,
        y,
        z,
        q: [...q],
      })),
      turn: "alice",
      seats: ["alice", "bob"],
      turnToken: 7,
      phase: "aiming",
      winner: null,
      groups: [null, null],
      remaining: { solid: 7, stripe: 7 },
    };
    assert.equal(
      prediction.start(
        state,
        { turnToken: 7, yaw: Math.PI / 2, power: 0.8 },
        0,
      ),
      true,
    );
    prediction.sample(20);
    assert.ok(
      emitted.some(
        (e) =>
          e.tableId === "hall-table" && e.turnToken === 8 && e.kind === "cue",
      ),
    );
  } finally {
    prediction.cancel();
    physics.dispose();
  }
});

async function makePresenceRig() {
  const TablePresence = await loadTablePresence();
  const cueTemplate = new Group();
  const tableGroup = new Group();
  const ballGeometry = new BoxGeometry(0.05, 0.05, 0.05);
  const ballMaterial = new MeshStandardMaterial();
  const ballMesh = new Mesh(ballGeometry, ballMaterial);
  tableGroup.add(ballMesh);
  let shadowInvalidations = 0;
  const presence = new TablePresence(cueTemplate, () => {
    shadowInvalidations++;
  });
  presence.ensure("hall-table", tableGroup, ballMesh);
  const ghost = tableGroup.getObjectByName("placement-ghost") as Mesh;
  const remoteCue = tableGroup.getObjectByName("remote-cue") as Group;
  return {
    presence,
    ballMesh,
    ghost,
    remoteCue,
    shadowInvalidations: () => shadowInvalidations,
    dispose() {
      presence.dispose();
      ballGeometry.dispose();
      ballMaterial.dispose();
    },
  };
}

function makePoolState(overrides: Partial<PoolState> = {}): PoolState {
  const rack = createRack().map((b) => ({
    id: b.id,
    x: b.x,
    y: FELT_Y + BALL_RADIUS,
    z: b.z,
    q: [0, 0, 0, 1] as [number, number, number, number],
  }));
  return {
    type: "pool",
    sampledAt: 1000,
    table: { id: "hall-table", x: 0, y: 0, z: 0, yaw: 0 },
    balls: rack,
    turn: "alice",
    seats: ["alice", "bob"],
    turnToken: 3,
    phase: "aiming",
    winner: null,
    groups: [null, null],
    remaining: { solid: 7, stripe: 7 },
    ...overrides,
  };
}

test("TablePresence keeps newly placed scratched cue ball visible when transitioning to aiming", async (t) => {
  const rig = await makePresenceRig();
  t.after(rig.dispose);
  const withoutCue = createRack()
    .filter((b) => b.id !== 0)
    .map((b) => ({
      id: b.id,
      x: b.x,
      y: FELT_Y + BALL_RADIUS,
      z: b.z,
      q: [0, 0, 0, 1] as [number, number, number, number],
    }));

  // During ball-in-hand after scratch, pool-overlay sets ballMesh.visible = false.
  rig.ballMesh.visible = false;
  rig.presence.update(
    [makePoolState({ phase: "ball-in-hand", balls: withoutCue })],
    "alice",
    { tableId: "hall-table", point: { x: 0, z: -0.5 } },
    1 / 60,
  );
  assert.equal(rig.ghost.visible, true);
  assert.equal(rig.ballMesh.visible, false);

  // If placement exits while still ball-in-hand with ball 0 absent, cue ball stays hidden.
  rig.presence.update(
    [makePoolState({ phase: "ball-in-hand", balls: withoutCue })],
    "alice",
    null,
    1 / 60,
  );
  assert.equal(rig.ghost.visible, false);
  assert.equal(rig.ballMesh.visible, false);

  // Re-enter placement while scratched, then place cue ball -> pool-overlay sets ballMesh.visible = true.
  rig.presence.update(
    [makePoolState({ phase: "ball-in-hand", balls: withoutCue })],
    "alice",
    { tableId: "hall-table", point: { x: 0, z: -0.5 } },
    1 / 60,
  );
  rig.ballMesh.visible = true;
  rig.presence.update(
    [makePoolState({ phase: "aiming", turnToken: 4 })],
    "alice",
    null,
    1 / 60,
  );
  assert.equal(rig.ghost.visible, false);
  assert.equal(rig.ballMesh.visible, true);
});

test("TablePresence ignores non-finite placement and remote cue values without poisoning transforms", async (t) => {
  const rig = await makePresenceRig();
  t.after(rig.dispose);

  rig.presence.update(
    [
      makePoolState({
        phase: "ball-in-hand",
        turn: "bob",
        cue: {
          id: "bob",
          yaw: 0,
          power: 0,
          at: 950,
          placement: { x: Number.NaN, z: 0 },
        },
      }),
    ],
    "alice",
    null,
    1 / 60,
  );
  assert.equal(rig.ghost.visible, false);
  assert.equal(Number.isFinite(rig.ghost.position.x), true);
  assert.equal(Number.isFinite(rig.ghost.position.z), true);

  rig.presence.update(
    [
      makePoolState({
        phase: "ball-in-hand",
        turn: "bob",
        cue: {
          id: "bob",
          yaw: 0,
          power: 0,
          at: 960,
          placement: { x: 0.1, z: 0.2 },
        },
      }),
    ],
    "alice",
    null,
    1 / 60,
  );
  assert.equal(rig.ghost.visible, true);
  assert.equal(Number.isFinite(rig.ghost.position.x), true);
  assert.equal(Number.isFinite(rig.ghost.position.z), true);
  assert.ok(Math.abs(rig.ghost.position.x - 0.1) < 1e-9);

  // Non-finite yaw or power must not show or poison remote cue.
  rig.presence.update(
    [
      makePoolState({
        phase: "aiming",
        turn: "bob",
        cue: { id: "bob", yaw: Number.NaN, power: 0.5, at: 970 },
      }),
    ],
    "alice",
    null,
    1 / 60,
  );
  assert.equal(rig.remoteCue.visible, false);
  assert.equal(Number.isFinite(rig.remoteCue.position.x), true);
});
