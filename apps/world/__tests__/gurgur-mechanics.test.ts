import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createBundleMotion } from "../app/gurgur/bundle-motion.ts";
import {
  createBundleSession,
  type BundleSessionView,
} from "../app/gurgur/bundle-session.ts";
import { PresentationBuffer } from "../app/gurgur/presentation.ts";
import { createBundleRoomRuntime } from "../celld/bundle-room.ts";
import {
  addMissingAuthoredIds,
  compileWorld,
} from "../shared/gurgur/compiler.ts";
import {
  NETWORK_FLAG_HELD,
  PHYSICS_DT,
  PHYSICS_SUBSTEPS,
} from "../shared/gurgur/config.ts";
import { stepPlayerController } from "../shared/gurgur/controller.ts";
import type {
  GameEngine,
  HostMechanismEngine,
} from "../shared/gurgur/engine-api.ts";
import {
  createPropGrab,
  grabDistanceFor,
  stepPropGrab,
} from "../shared/gurgur/grab.ts";
import { PhysicsWorld } from "../shared/gurgur/physics.ts";
import {
  createRuntimeBodies,
  type RuntimeBody,
} from "../shared/gurgur/runtime-bodies.ts";
import { createGameSimulation } from "../shared/gurgur/simulation.ts";
import type {
  BundleInputCommand,
  ManipulationDropMessage,
  ManipulationRequestMessage,
  NetworkBodyState,
  NetworkObjectState,
  NetworkPlayerState,
  Quat,
  RuntimeId,
  UseRequestMessage,
} from "../shared/gurgur/types.ts";
import { decodeWorldBundle, type WorldBundle } from "../shared/gurgur/world.ts";

function key(id: RuntimeId): string {
  return `${id.index}:${id.generation}`;
}

function yawRotation(yaw: number): Quat {
  return { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) };
}

function boxBrush(
  minX: number,
  minY: number,
  minZ: number,
  maxX: number,
  maxY: number,
  maxZ: number,
  material = "GURGUR/CONCRETE",
): string {
  return `{
( ${minX} ${minY} ${maxZ} ) ( ${maxX} ${minY} ${maxZ} ) ( ${maxX} ${maxY} ${maxZ} ) ${material} [ 1 0 0 0 ] [ 0 -1 0 0 ] 0 1 1
( ${minX} ${maxY} ${minZ} ) ( ${maxX} ${maxY} ${minZ} ) ( ${maxX} ${minY} ${minZ} ) ${material} [ 1 0 0 0 ] [ 0 -1 0 0 ] 0 1 1
( ${minX} ${maxY} ${maxZ} ) ( ${minX} ${maxY} ${minZ} ) ( ${minX} ${minY} ${minZ} ) ${material} [ 0 1 0 0 ] [ 0 0 -1 0 ] 0 1 1
( ${maxX} ${maxY} ${minZ} ) ( ${maxX} ${maxY} ${maxZ} ) ( ${maxX} ${minY} ${maxZ} ) ${material} [ 0 1 0 0 ] [ 0 0 -1 0 ] 0 1 1
( ${minX} ${maxY} ${maxZ} ) ( ${maxX} ${maxY} ${maxZ} ) ( ${maxX} ${maxY} ${minZ} ) ${material} [ 1 0 0 0 ] [ 0 0 -1 0 ] 0 1 1
( ${maxX} ${minY} ${maxZ} ) ( ${minX} ${minY} ${maxZ} ) ( ${minX} ${minY} ${minZ} ) ${material} [ 1 0 0 0 ] [ 0 0 -1 0 ] 0 1 1
}`;
}

async function createHarness(bundle: WorldBundle) {
  const physics = await PhysicsWorld.create({
    gravity: bundle.settings.gravity,
  });
  physics.createStaticMesh({
    vertices: bundle.staticCollision.vertices,
    triangles: bundle.staticCollision.triangles,
  });
  const bodies: RuntimeBody[] = createRuntimeBodies(physics, bundle, null);
  let tick = 0;

  const engine: GameEngine = {
    get tick() {
      return tick;
    },
    dt: PHYSICS_DT,
    bodies: {
      forEntity: (entityIndex) => {
        const body = bodies.find((b) => b.entityIndex === entityIndex);
        return body ? { id: body.handle, entityIndex: body.entityIndex } : null;
      },
      resolve: (id) => {
        const body = bodies.find((b) => key(b.handle) === key(id));
        return body ? { id: body.handle, entityIndex: body.entityIndex } : null;
      },
      state: (id) => physics.state(id),
    },
    setKinematicTarget: (id, pos) =>
      physics.setKinematicTarget(id, pos, PHYSICS_DT),
    setBodyAwake: (id, awake) => physics.setBodyAwake(id, awake),
    raycast: (origin, disp, opts) => physics.raycastClosest(origin, disp, opts),
    createPlayerProxy: (pos, shape) => physics.createPlayerProxy(pos, shape),
    updatePlayerProxy: (id, pos, yaw) =>
      physics.setKinematicTargetTransform(
        id,
        pos,
        yawRotation(yaw),
        PHYSICS_DT,
      ),
    destroyBody: (id) => {
      physics.destroy(id);
    },
    driveBodyToTarget: (id, opts) =>
      physics.driveBodyToTarget(id, { ...opts, seconds: PHYSICS_DT }),
    requestSave: () => {},
  };

  const mechanisms: HostMechanismEngine = {
    createControl: (opts) => physics.createControlConstraint(opts),
    setControlTarget: (id, pos, rot) => physics.setControlTarget(id, pos, rot),
    destroyConstraint: (id) => physics.destroyConstraint(id),
    createRevolute: (opts) => physics.createRevoluteConstraint(opts),
    setRevoluteMotor: (id, motor) => physics.setRevoluteMotor(id, motor),
    createPrismatic: (opts) => physics.createPrismaticConstraint(opts),
    setPrismaticMotor: (id, motor) => physics.setPrismaticMotor(id, motor),
    createSpherical: (opts) => physics.createSphericalConstraint(opts),
    createWeld: (opts) => physics.createWeldConstraint(opts),
    createDistance: (opts) =>
      physics.createConfigurableDistanceConstraint(opts),
    setSurfaceVelocity: (id, vel) => physics.setSurfaceVelocity(id, vel),
    setGravityScale: (id, scale) => physics.setGravityScale(id, scale),
  };

  let sim!: ReturnType<typeof createGameSimulation>;
  sim = createGameSimulation({
    engine,
    mechanisms,
    bundle,
    restored: null,
    players: {
      restored: [],
      stepController: (state, input, proxy) =>
        stepPlayerController(
          physics,
          state,
          input,
          PHYSICS_DT,
          Math.max(0, -bundle.settings.gravity.y) *
            (sim?.gravityFactor(proxy) ?? 1),
        ),
    },
  });

  function step(ticks = 1) {
    for (let i = 0; i < ticks; i++) {
      sim.step();
      const events = physics.step(PHYSICS_DT, PHYSICS_SUBSTEPS);
      sim.processSensorEvents(events.sensorBegin, events.sensorEnd);
      tick += 1;
    }
  }

  return { physics, bodies, engine, sim, step };
}

test("systems-garden.map compiles to matching entities, brushes, spawns, and settings as systems-garden.bin", async () => {
  const [mapSource, binBytes] = await Promise.all([
    readFile(new URL("../content/systems-garden.map", import.meta.url), "utf8"),
    readFile(new URL("../content/systems-garden.bin", import.meta.url)),
  ]);
  const compiled = compileWorld(mapSource, "content/maps/systems-garden.map");
  const decoded = decodeWorldBundle(binBytes);
  assert.match(compiled.mapRevision, /^[0-9a-f]{64}$/);
  assert.match(decoded.mapRevision, /^[0-9a-f]{64}$/);
  assert.equal(compiled.sourceName, decoded.sourceName);
  assert.deepEqual(compiled.settings, decoded.settings);
  assert.equal(compiled.brushes.length, decoded.brushes.length);
  assert.equal(compiled.playerSpawns.length, decoded.playerSpawns.length);
  assert.deepEqual(
    compiled.entities.map((e) => e.kind),
    decoded.entities.map((e) => e.kind),
  );
  assert.ok(decoded.entities.some((e) => e.kind === "linear-mover"));
  assert.ok(decoded.entities.some((e) => e.kind === "button"));
  assert.ok(decoded.entities.some((e) => e.kind === "trigger"));
  assert.ok(decoded.entities.some((e) => e.kind === "physics-prop"));
  assert.ok(decoded.entities.some((e) => e.kind === "physics-joint"));
  assert.ok(decoded.entities.some((e) => e.kind === "ambient-audio"));
});

test("func_button opens func_door and auto-closes after wait ticks", async () => {
  const rawMap = `// Game: Gurgur
// Format: Valve
{
"classname" "worldspawn"
"mapversion" "220"
"gravity" "10"
${boxBrush(-512, -512, -32, 512, 512, 0)}
}
{
"classname" "info_player_start"
"origin" "0 0 0"
}
{
"classname" "func_door"
"targetname" "gate_door"
"moveDirection" "0 0 1"
"distance" "64"
"speed" "128"
"wait" "0.2"
${boxBrush(-32, 96, 0, 32, 128, 64, "GURGUR/DOOR")}
}
{
"classname" "func_button"
"target" "gate_door"
"wait" "0.5"
${boxBrush(-16, 48, 32, 16, 64, 64, "GURGUR/BUTTON")}
}`;
  const { source } = addMissingAuthoredIds(
    rawMap,
    "door.map",
    (c) => `id.${c}`,
  );
  const bundle = compileWorld(source, "door.map");
  const h = await createHarness(bundle);
  try {
    h.sim.players.connect("p1");
    const doorIdx = bundle.entities.findIndex((e) => e.kind === "linear-mover");
    const btnIdx = bundle.entities.findIndex((e) => e.kind === "button");
    const doorHandle = h.engine.bodies.forEntity(doorIdx)!.id;
    const btnHandle = h.engine.bodies.forEntity(btnIdx)!.id;
    const closedY = h.physics.state(doorHandle).position.y;
    const btnPos = h.physics.state(btnHandle).position;

    assert.equal(
      h.sim.use(
        btnHandle,
        { x: btnPos.x, y: btnPos.y, z: btnPos.z + 1 },
        { x: 0, y: 0, z: -2 },
      ),
      true,
    );
    h.step(35);
    const openY = h.physics.state(doorHandle).position.y;
    assert.ok(openY > closedY + 1.4, `door moved up (${closedY} -> ${openY})`);

    // Wait >0.2s + close time -> door closes back down
    h.step(60);
    const afterCloseY = h.physics.state(doorHandle).position.y;
    assert.ok(afterCloseY < closedY + 0.05);
  } finally {
    h.physics.dispose();
  }
});

test("trigger_once, trigger_multiple, and trigger_gravity drive outputs and gravity scale", async () => {
  const rawMap = `// Game: Gurgur
// Format: Valve
{
"classname" "worldspawn"
"mapversion" "220"
"gravity" "10"
${boxBrush(-512, -512, -32, 512, 512, 0)}
}
{
"classname" "info_player_start"
"origin" "0 0 0"
}
{
"classname" "func_door"
"targetname" "once_door"
"moveDirection" "0 0 1"
"distance" "64"
"speed" "1024"
"wait" "10"
${boxBrush(128, 128, 0, 160, 160, 64, "GURGUR/DOOR")}
}
{
"classname" "func_door"
"targetname" "multi_door"
"moveDirection" "0 0 1"
"distance" "64"
"speed" "1024"
"wait" "10"
${boxBrush(-160, 128, 0, -128, 160, 64, "GURGUR/DOOR")}
}
{
"classname" "trigger_once"
"onEnterTarget" "once_door"
"onEnterInput" "open"
${boxBrush(-32, -32, 0, 32, 32, 96, "GURGUR/TRIGGER")}
}
{
"classname" "trigger_multiple"
"onEnterTarget" "multi_door"
"onEnterInput" "open"
"onExitTarget" "multi_door"
"onExitInput" "close"
"wait" "0"
${boxBrush(-32, -32, 0, 32, 32, 96, "GURGUR/TRIGGER")}
}
{
"classname" "trigger_gravity"
"gravityFactor" "0.25"
"priority" "10"
${boxBrush(-64, -64, 0, 64, 64, 128, "GURGUR/TRIGGER")}
}`;
  const ids = new Map<string, number>();
  const { source } = addMissingAuthoredIds(rawMap, "trig.map", (c) => {
    const n = (ids.get(c) ?? 0) + 1;
    ids.set(c, n);
    return `id.${c}.${n}`;
  });
  const bundle = compileWorld(source, "trig.map");
  const h = await createHarness(bundle);
  try {
    const playerId = h.sim.players.connect("p1");
    h.step(5);
    const proxy = h.sim.players.proxies()[0]!;
    assert.equal(h.sim.gravityFactor(proxy), 0.25);

    // Both doors should open on enter.
    h.step(120);
    const onceIdx = bundle.entities.findIndex(
      (e) => e.kind === "linear-mover" && e.targetName === "once_door",
    );
    const multiIdx = bundle.entities.findIndex(
      (e) => e.kind === "linear-mover" && e.targetName === "multi_door",
    );
    const onceBody = h.engine.bodies.forEntity(onceIdx)!.id;
    const multiBody = h.engine.bodies.forEntity(multiIdx)!.id;
    assert.ok(h.physics.state(onceBody).position.y > 2.0);
    assert.ok(h.physics.state(multiBody).position.y > 2.0);

    // Move player outside trigger volumes (> 64 units = 1.63m).
    for (let i = 0; i < 120; i++) {
      h.sim.players.acceptInput(
        playerId,
        {
          type: "input",
          protocolVersion: 7,
          worldEpoch: 1,
          sequence: i + 1,
          clientTick: i + 1,
          moveX: 1,
          moveZ: 0,
          lookYaw: 0,
          lookPitch: 0,
          buttons: 0,
          jumpCounter: 0,
          interactCounter: 0,
          interactTarget: null,
          primaryCounter: 0,
        },
        1,
      );
      h.step(1);
    }
    assert.equal(h.sim.gravityFactor(proxy), 1);
    assert.ok(h.physics.state(multiBody).position.y < 1.0);
    // trigger_once door remains open.
    assert.ok(h.physics.state(onceBody).position.y > 2.0);
  } finally {
    h.physics.dispose();
  }
});

test("Box3D func_physics + phys_spring + authoritative manipulation + client prop grab prediction", async () => {
  const rawMap = `// Game: Gurgur
// Format: Valve
{
"classname" "worldspawn"
"mapversion" "220"
"gravity" "10"
${boxBrush(-512, -512, -32, 512, 512, 0)}
}
{
"classname" "info_player_start"
"origin" "0 -128 0"
}
{
"classname" "func_physics"
"targetname" "spring_a"
"grabbable" "0"
"manipulable" "1"
${boxBrush(-16, -16, 16, 16, 16, 48, "GURGUR/WOOD")}
}
{
"classname" "func_physics"
"targetname" "spring_b"
"grabbable" "0"
"manipulable" "1"
${boxBrush(64, -16, 16, 96, 16, 48, "GURGUR/WOOD")}
}
{
"classname" "func_physics"
"targetname" "loose_box"
"grabbable" "1"
${boxBrush(-16, -80, 16, 16, -48, 80, "GURGUR/METAL")}
}
{
"classname" "phys_spring"
"attach1" "spring_a"
"attach2" "spring_b"
"origin" "0 0 32"
"length" "64"
"frequency" "6"
"damping" "0.7"
}`;
  const ids = new Map<string, number>();
  const { source } = addMissingAuthoredIds(rawMap, "phys.map", (c) => {
    const n = (ids.get(c) ?? 0) + 1;
    ids.set(c, n);
    return `id.${c}.${n}`;
  });
  const bundle = compileWorld(source, "phys.map");
  const h = await createHarness(bundle);
  try {
    const p1 = h.sim.players.connect("p1");
    const p2 = h.sim.players.connect("p2");
    h.step(5);

    const springAIdx = bundle.entities.findIndex(
      (e) => e.kind === "physics-prop" && e.targetName === "spring_a",
    );
    const looseIdx = bundle.entities.findIndex(
      (e) => e.kind === "physics-prop" && e.targetName === "loose_box",
    );
    const springA = h.engine.bodies.forEntity(springAIdx)!.id;
    const loose = h.engine.bodies.forEntity(looseIdx)!.id;
    const startY = h.physics.state(springA).position.y;

    // Begin manipulation on spring_a by p1, verify p2 sees busy.
    assert.equal(
      h.sim.beginManipulation(p1, springA, 1, { x: 0, y: 0, z: 0 }),
      true,
    );
    assert.equal(
      h.sim.beginManipulation(p2, springA, 2, { x: 0, y: 0, z: 0 }),
      "busy",
    );
    h.sim.updateManipulation(p1, {
      worldEpoch: 1,
      target: springA,
      authorityVersion: 1,
      claimVersion: 1,
      stateSequence: 1,
      targetPosition: { x: 0, y: startY + 1.5, z: 0 },
      targetRotation: { x: 0, y: 0, z: 0, w: 1 },
    });
    h.step(20);
    assert.ok(h.physics.state(springA).position.y > startY + 0.3);
    assert.ok(h.sim.endManipulation(p1, springA, 1));

    // Direct client prop grab helper + BundleMotion prediction
    const grab = createPropGrab(
      h.engine,
      loose,
      {
        position: h.sim.players.position(p1)!,
        yaw: 0,
        lookYaw: 0,
        lookPitch: 0,
      },
      1.5,
    );
    const looseStartY = h.physics.state(loose).position.y;
    for (let i = 0; i < 15; i++) {
      assert.equal(
        stepPropGrab(h.engine, grab, {
          position: h.sim.players.position(p1)!,
          yaw: 0,
          lookYaw: 0,
          lookPitch: 0.3,
        }),
        true,
      );
      h.step(1);
    }
    assert.ok(h.physics.state(loose).position.y > looseStartY + 0.1);

    const initialPlayer: NetworkPlayerState = h.sim.players.networkStates()[0]!;
    const initialBodies: NetworkBodyState[] = [];
    const motion = await createBundleMotion(
      bundle,
      initialPlayer,
      initialBodies,
    );
    try {
      const hit = motion.raycastInteractable(0, 0);
      assert.ok(hit);
      assert.equal(hit.interaction, "grab");
      const predictedStates = motion.step({
        type: "input",
        protocolVersion: 7,
        worldEpoch: 1,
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
        primaryCounter: 1,
      });
      assert.ok(predictedStates.length >= 1);
    } finally {
      motion.dispose();
    }
  } finally {
    h.physics.dispose();
  }
});

test("func_door with wait: -1 stays open indefinitely across >100 ticks", async () => {
  const rawMap = `// Game: Gurgur
// Format: Valve
{
"classname" "worldspawn"
"mapversion" "220"
"gravity" "10"
${boxBrush(-512, -512, -32, 512, 512, 0)}
}
{
"classname" "info_player_start"
"origin" "0 0 0"
}
{
"classname" "func_door"
"targetname" "stay_open_door"
"moveDirection" "0 0 1"
"distance" "64"
"speed" "256"
"wait" "-1"
${boxBrush(-32, 96, 0, 32, 128, 64, "GURGUR/DOOR")}
}
{
"classname" "func_button"
"target" "stay_open_door"
"wait" "0.2"
${boxBrush(-16, 48, 32, 16, 64, 64, "GURGUR/BUTTON")}
}`;
  const { source } = addMissingAuthoredIds(
    rawMap,
    "wait-forever.map",
    (c) => `id.${c}`,
  );
  const bundle = compileWorld(source, "wait-forever.map");
  const h = await createHarness(bundle);
  try {
    h.sim.players.connect("p1");
    const doorIdx = bundle.entities.findIndex((e) => e.kind === "linear-mover");
    const btnIdx = bundle.entities.findIndex((e) => e.kind === "button");
    const doorHandle = h.engine.bodies.forEntity(doorIdx)!.id;
    const btnHandle = h.engine.bodies.forEntity(btnIdx)!.id;
    const closedY = h.physics.state(doorHandle).position.y;
    const btnPos = h.physics.state(btnHandle).position;

    assert.equal(
      h.sim.use(
        btnHandle,
        { x: btnPos.x, y: btnPos.y, z: btnPos.z + 1 },
        { x: 0, y: 0, z: -2 },
      ),
      true,
    );
    h.step(30);
    const openY = h.physics.state(doorHandle).position.y;
    assert.ok(openY > closedY + 1.4, `door opened (${closedY} -> ${openY})`);

    // wait: -1 must stay open indefinitely (>100 ticks without closing).
    h.step(140);
    const laterY = h.physics.state(doorHandle).position.y;
    assert.ok(
      laterY >= openY - 0.05,
      `door stayed open (${openY} -> ${laterY})`,
    );

    // Explicit trigger toggles a wait: -1 door back closed.
    assert.equal(
      h.sim.use(
        btnHandle,
        { x: btnPos.x, y: btnPos.y, z: btnPos.z + 1 },
        { x: 0, y: 0, z: -2 },
      ),
      true,
    );
    h.step(30);
    assert.ok(h.physics.state(doorHandle).position.y < closedY + 0.05);
  } finally {
    h.physics.dispose();
  }
});

test("grabbed func_physics prop sets NETWORK_FLAG_HELD, releases local track on drop, and resumes pushNetwork updates", async () => {
  const rawMap = `// Game: Gurgur
// Format: Valve
{
"classname" "worldspawn"
"mapversion" "220"
"gravity" "10"
${boxBrush(-512, -512, -32, 512, 512, 0)}
}
{
"classname" "info_player_start"
"origin" "0 -128 0"
}
{
"classname" "func_physics"
"targetname" "grab_box"
"grabbable" "1"
${boxBrush(-16, -80, 16, 16, -48, 80, "GURGUR/METAL")}
}`;
  const { source } = addMissingAuthoredIds(
    rawMap,
    "grab-release.map",
    (c) => `id.${c}`,
  );
  const bytes = new Uint8Array(
    await (async () => {
      const { encodeWorldBundle } = await import("../shared/gurgur/world.ts");
      return encodeWorldBundle(compileWorld(source, "grab-release.map"));
    })(),
  );
  const runtime = await createBundleRoomRuntime(bytes);
  const presentation = new PresentationBuffer();
  const releasedCalls: Array<{
    id: RuntimeId;
    fallback?: NetworkBodyState;
  }> = [];
  const localBodyCalls: NetworkObjectState[] = [];
  let nowMs = 100;

  const view: BundleSessionView = {
    setWorld(msg) {
      presentation.reset(msg.states, nowMs);
    },
    applyNetworkStates(states, serverTick) {
      if (serverTick !== undefined)
        presentation.updateClock(serverTick, nowMs, 0);
      presentation.pushNetwork(states, nowMs);
    },
    applyLocalStates(states, reconciled = false) {
      localBodyCalls.push(...states);
      presentation.pushLocal(states, nowMs, reconciled);
    },
    releaseLocalState(id, fallback) {
      releasedCalls.push({ id, fallback });
      presentation.releaseLocal(id, fallback, nowMs);
    },
    applyLifecycle() {},
    applyManipulationState() {},
    setViewAngles() {},
    interactionTarget: () => null,
    updateAudio() {},
  };

  const sent: Record<string, unknown>[] = [];
  const session = createBundleSession({
    bundle: runtime.bundle,
    view,
    send: (msg) => sent.push(msg),
    onTransition: () => {},
  });

  try {
    const joined = runtime.join("p1");
    session.handleMessage(joined.world);
    await session.whenReady();

    // Grab the box via primary click (KeyF) and step one tick.
    session.triggerGrabOrManipulate();
    nowMs += 16;
    session.stepTick({ moveX: 0, moveZ: 0 });
    const grabbedBody = localBodyCalls.find(
      (state): state is NetworkBodyState => state.kind === "body",
    );
    assert.ok(grabbedBody, "grab emitted local body state");
    assert.notEqual(
      grabbedBody.flags & NETWORK_FLAG_HELD,
      0,
      "grabbed body includes NETWORK_FLAG_HELD",
    );
    assert.ok(presentation.latestLocal(grabbedBody.id));

    // Authoritative network updates are held back while local track is active.
    nowMs += 16;
    const serverMovedWhileHeld: NetworkBodyState = {
      ...grabbedBody,
      stateSequence: 10,
      sourceTick: 10,
      position: { x: 9, y: 2, z: 9 },
    };
    session.handleMessage({
      type: "bundle-states",
      worldEpoch: runtime.worldEpoch,
      serverTick: 10,
      states: [serverMovedWhileHeld],
      acks: {},
    });
    const sampledWhileHeld = presentation
      .sample(nowMs)
      .find((s) => s.id.index === grabbedBody.id.index);
    assert.ok(sampledWhileHeld);
    assert.ok(sampledWhileHeld.position.x < 5);

    // Drop the box and step; releaseLocalState must move it back out of #localTracks.
    session.triggerGrabOrManipulate();
    nowMs += 16;
    session.stepTick({ moveX: 0, moveZ: 0 });
    assert.equal(releasedCalls.length, 1);
    assert.deepEqual(releasedCalls[0]!.id, grabbedBody.id);
    assert.equal(releasedCalls[0]!.fallback?.stateSequence, 10);
    assert.equal(presentation.latestLocal(grabbedBody.id), null);

    // Subsequent authoritative updates must resume driving the dropped prop.
    nowMs += 32;
    const afterDropUpdate: NetworkBodyState = {
      ...grabbedBody,
      stateSequence: 11,
      sourceTick: 11,
      position: { x: 4.5, y: 1.5, z: -2.5 },
    };
    session.handleMessage({
      type: "bundle-states",
      worldEpoch: runtime.worldEpoch,
      serverTick: 11,
      states: [afterDropUpdate],
      acks: {},
    });
    const sampledAfterDrop = presentation
      .sample(nowMs + 200)
      .find((s) => s.id.index === grabbedBody.id.index);
    assert.ok(sampledAfterDrop);
    assert.ok(
      Math.abs(sampledAfterDrop.position.x - 4.5) < 0.01,
      `dropped prop resumed network tracking (x=${sampledAfterDrop.position.x})`,
    );
  } finally {
    session.dispose();
    runtime.dispose();
  }
});

test("BundleMotion skips grab on NETWORK_FLAG_HELD props and drops stale grab when authAck misses NETWORK_FLAG_HELD", async () => {
  const rawMap = `// Game: Gurgur
// Format: Valve
{
"classname" "worldspawn"
"mapversion" "220"
"gravity" "10"
${boxBrush(-512, -512, -32, 512, 512, 0)}
}
{
"classname" "info_player_start"
"origin" "0 -128 0"
}
{
"classname" "func_physics"
"targetname" "shared_grab_box"
"grabbable" "1"
${boxBrush(-16, -80, 16, 16, -48, 80, "GURGUR/METAL")}
}`;
  const { encodeWorldBundle } = await import("../shared/gurgur/world.ts");
  const { source } = addMissingAuthoredIds(
    rawMap,
    "grab-contention.map",
    (c) => `id.${c}`,
  );
  const bundle = compileWorld(source, "grab-contention.map");
  const runtime = await createBundleRoomRuntime(encodeWorldBundle(bundle));

  try {
    const joined = runtime.join("p1");
    const player = joined.world.states.find(
      (s): s is NetworkPlayerState =>
        s.kind === "player" && s.id.index === joined.playerId.index,
    )!;
    const body = joined.world.states.find(
      (s): s is NetworkBodyState => s.kind === "body",
    )!;

    // Case 1: Prop already has NETWORK_FLAG_HELD -> pressing F must not create a local grab.
    const heldMotion = await createBundleMotion(bundle, player, [
      { ...body, flags: body.flags | NETWORK_FLAG_HELD },
    ]);
    try {
      const states = heldMotion.step({
        type: "input",
        protocolVersion: 7,
        worldEpoch: 1,
        sequence: 1,
        clientTick: 1,
        moveX: 0,
        moveZ: 0,
        lookYaw: 0,
        lookPitch: 0,
        buttons: 0,
        jumpCounter: 0,
        interactCounter: 0,
        interactTarget: null,
        primaryCounter: 1,
      });
      assert.equal(
        states.some((s) => s.kind === "body"),
        false,
        "held prop did not produce local body track",
      );
    } finally {
      heldMotion.dispose();
    }

    // Case 2: Simultaneous race -> local grab starts at seq=1, server acks seq=1 without NETWORK_FLAG_HELD -> reconcile drops grab.
    const raceMotion = await createBundleMotion(bundle, player, [body]);
    try {
      const cmd: BundleInputCommand = {
        type: "input",
        protocolVersion: 7,
        worldEpoch: 1,
        sequence: 1,
        clientTick: 1,
        moveX: 0,
        moveZ: 0,
        lookYaw: 0,
        lookPitch: 0,
        buttons: 0,
        jumpCounter: 0,
        interactCounter: 0,
        interactTarget: null,
        primaryCounter: 1,
      };
      const predictedStates = raceMotion.step(cmd);
      assert.equal(
        predictedStates.some((s) => s.kind === "body"),
        true,
      );

      const reconciledStates = raceMotion.reconcile(
        { ...player, stateSequence: 1 },
        [{ ...body, flags: body.flags & ~NETWORK_FLAG_HELD }],
        [],
        1,
      );
      assert.equal(
        reconciledStates.some((s) => s.kind === "body"),
        false,
        "stale grab released after authAck without NETWORK_FLAG_HELD",
      );
    } finally {
      raceMotion.dispose();
    }
  } finally {
    runtime.dispose();
  }
});

test("BundleSession ignores rapid double-F while pendingManipulationRequest is in flight and blocks NETWORK_FLAG_HELD", async () => {
  const rawMap = `// Game: Gurgur
// Format: Valve
{
"classname" "worldspawn"
"mapversion" "220"
"gravity" "10"
${boxBrush(-512, -512, -32, 512, 512, 0)}
}
{
"classname" "info_player_start"
"origin" "0 -128 0"
}
{
"classname" "func_physics"
"targetname" "manip_box"
"grabbable" "0"
"manipulable" "1"
${boxBrush(-28, -90, 0, 28, -34, 80, "GURGUR/WOOD")}
}`;
  const { encodeWorldBundle } = await import("../shared/gurgur/world.ts");
  const { source } = addMissingAuthoredIds(
    rawMap,
    "double-f.map",
    (c) => `id.${c}`,
  );
  const runtime = await createBundleRoomRuntime(
    encodeWorldBundle(compileWorld(source, "double-f.map")),
  );
  const sent: Record<string, unknown>[] = [];
  const manipCalls: Array<{ target: RuntimeId; local: boolean }> = [];
  const view: BundleSessionView = {
    setWorld() {},
    applyNetworkStates() {},
    applyLocalStates() {},
    releaseLocalState() {},
    applyLifecycle() {},
    applyManipulationState(target, local) {
      manipCalls.push({ target, local });
    },
    setViewAngles() {},
    interactionTarget: () => null,
    updateAudio() {},
  };
  const session = createBundleSession({
    bundle: runtime.bundle,
    view,
    send: (msg) => sent.push(msg),
    onTransition: () => {},
  });

  try {
    const joined = runtime.join("p1");
    session.handleMessage(joined.world);
    await session.whenReady();

    // Rapid double-F before server reply arrives: must emit only ONE manipulation-request.
    session.triggerGrabOrManipulate();
    session.triggerGrabOrManipulate();
    const requests = sent.filter(
      (m): m is ManipulationRequestMessage => m.type === "manipulation-request",
    );
    assert.equal(requests.length, 1);

    const changed = runtime.beginManipulation("p1", requests[0]!);
    assert.equal(changed.type, "manipulation-changed");
    session.handleMessage(changed);
    assert.deepEqual(manipCalls.at(-1), {
      target: requests[0]!.target,
      local: true,
    });

    // Drop manipulation, mark prop NETWORK_FLAG_HELD by another player, and confirm F is ignored.
    session.triggerGrabOrManipulate();
    sent.length = 0;
    const heldBodyState = joined.world.states.find(
      (s): s is NetworkBodyState =>
        s.kind === "body" && s.id.index === requests[0]!.target.index,
    )!;
    session.handleMessage({
      type: "bundle-states",
      worldEpoch: runtime.worldEpoch,
      serverTick: runtime.serverTick + 1,
      states: [
        { ...heldBodyState, flags: heldBodyState.flags | NETWORK_FLAG_HELD },
      ],
      acks: {},
    });
    session.triggerGrabOrManipulate();
    assert.equal(
      sent.some((m) => m.type === "manipulation-request"),
      false,
      "NETWORK_FLAG_HELD blocks new manipulation-request",
    );
  } finally {
    session.dispose();
    runtime.dispose();
  }
});

test("manipulate resolves target entityIndex and clears dropped target RuntimeId", async () => {
  // Verify systems-garden.bin test_box_1 entityIndex differs from entities[0].
  const binBytes = await readFile(
    new URL("../content/systems-garden.bin", import.meta.url),
  );
  const decoded = decodeWorldBundle(binBytes);
  const testBoxIdx = decoded.entities.findIndex(
    (e) => e.kind === "physics-prop" && e.targetName === "test_box_1",
  );
  assert.ok(testBoxIdx > 0);
  assert.notEqual(
    grabDistanceFor(decoded, testBoxIdx),
    grabDistanceFor(decoded, 0),
  );

  // Build map where entities[0] is a small func_door and entities[>0] is a large manipulate box.
  const rawMap = `// Game: Gurgur
// Format: Valve
{
"classname" "worldspawn"
"mapversion" "220"
"gravity" "10"
${boxBrush(-512, -512, -32, 512, 512, 0)}
}
{
"classname" "info_player_start"
"origin" "0 -128 0"
}
{
"classname" "func_door"
"targetname" "small_door"
"moveDirection" "0 0 1"
"distance" "32"
"speed" "64"
${boxBrush(200, 200, 0, 208, 208, 8, "GURGUR/DOOR")}
}
{
"classname" "func_physics"
"targetname" "test_box_1"
"grabbable" "0"
"manipulable" "1"
${boxBrush(-28, -90, 0, 28, -34, 80, "GURGUR/WOOD")}
}`;
  const { encodeWorldBundle } = await import("../shared/gurgur/world.ts");
  const { source } = addMissingAuthoredIds(
    rawMap,
    "manip.map",
    (c) => `id.${c}`,
  );
  const bundle = compileWorld(source, "manip.map");
  const runtime = await createBundleRoomRuntime(encodeWorldBundle(bundle));
  const manipIdx = bundle.entities.findIndex(
    (e) => e.kind === "physics-prop" && e.targetName === "test_box_1",
  );
  assert.ok(manipIdx > 0);
  const expectedHoldDistance = grabDistanceFor(bundle, manipIdx);
  assert.notEqual(expectedHoldDistance, grabDistanceFor(bundle, 0));

  const manipCalls: Array<{ target: RuntimeId; local: boolean }> = [];
  const sent: Record<string, unknown>[] = [];
  const view: BundleSessionView = {
    setWorld() {},
    applyNetworkStates() {},
    applyLocalStates() {},
    releaseLocalState() {},
    applyLifecycle() {},
    applyManipulationState(target, local) {
      manipCalls.push({ target, local });
    },
    setViewAngles() {},
    interactionTarget: () => null,
    updateAudio() {},
  };
  const session = createBundleSession({
    bundle: runtime.bundle,
    view,
    send: (msg) => sent.push(msg),
    onTransition: () => {},
  });

  try {
    const joined = runtime.join("p1");
    session.handleMessage(joined.world);
    await session.whenReady();

    session.triggerGrabOrManipulate();
    const req = sent.find(
      (m): m is ManipulationRequestMessage => m.type === "manipulation-request",
    );
    assert.ok(req, "sent manipulation-request");
    assert.equal(req.holdDistance, expectedHoldDistance);

    const changed = runtime.beginManipulation("p1", req);
    assert.equal(changed.type, "manipulation-changed");
    session.handleMessage(changed);
    assert.deepEqual(manipCalls.at(-1), { target: req.target, local: true });

    // Dropping must call applyManipulationState with req.target (not playerId).
    session.triggerGrabOrManipulate();
    assert.deepEqual(manipCalls.at(-1), { target: req.target, local: false });
    const dropMsg = sent.find(
      (m): m is ManipulationDropMessage => m.type === "manipulation-drop",
    );
    assert.ok(dropMsg);
    const serverDrop = runtime.dropManipulation("p1", dropMsg);
    assert.ok(serverDrop);
    session.handleMessage(serverDrop);
    assert.deepEqual(manipCalls.at(-1), { target: req.target, local: false });
  } finally {
    session.dispose();
    runtime.dispose();
  }
});

test("BundleMotion skips grab on NETWORK_FLAG_HELD props and drops stale grab when authAck misses NETWORK_FLAG_HELD", async () => {
  const rawMap = `// Game: Gurgur
// Format: Valve
{
"classname" "worldspawn"
"mapversion" "220"
"gravity" "10"
${boxBrush(-512, -512, -32, 512, 512, 0)}
}
{
"classname" "info_player_start"
"origin" "0 -128 0"
}
{
"classname" "func_physics"
"targetname" "shared_grab_box"
"grabbable" "1"
${boxBrush(-16, -80, 16, 16, -48, 80, "GURGUR/METAL")}
}`;
  const { encodeWorldBundle } = await import("../shared/gurgur/world.ts");
  const { source } = addMissingAuthoredIds(
    rawMap,
    "grab-contention.map",
    (c) => `id.${c}`,
  );
  const bundle = compileWorld(source, "grab-contention.map");
  const runtime = await createBundleRoomRuntime(encodeWorldBundle(bundle));

  try {
    const joined = runtime.join("p1");
    const player = joined.world.states.find(
      (s): s is NetworkPlayerState =>
        s.kind === "player" && s.id.index === joined.playerId.index,
    )!;
    const body = joined.world.states.find(
      (s): s is NetworkBodyState => s.kind === "body",
    )!;

    // Case 1: Prop already has NETWORK_FLAG_HELD -> pressing F must not create a local grab.
    const heldMotion = await createBundleMotion(bundle, player, [
      { ...body, flags: body.flags | NETWORK_FLAG_HELD },
    ]);
    try {
      const states = heldMotion.step({
        type: "input",
        protocolVersion: 7,
        worldEpoch: 1,
        sequence: 1,
        clientTick: 1,
        moveX: 0,
        moveZ: 0,
        lookYaw: 0,
        lookPitch: 0,
        buttons: 0,
        jumpCounter: 0,
        interactCounter: 0,
        interactTarget: null,
        primaryCounter: 1,
      });
      assert.equal(
        states.some((s) => s.kind === "body"),
        false,
        "held prop did not produce local body track",
      );
    } finally {
      heldMotion.dispose();
    }

    // Case 2: Simultaneous race -> local grab starts at seq=1, server acks seq=1 without NETWORK_FLAG_HELD -> reconcile drops grab.
    const raceMotion = await createBundleMotion(bundle, player, [body]);
    try {
      const cmd: BundleInputCommand = {
        type: "input",
        protocolVersion: 7,
        worldEpoch: 1,
        sequence: 1,
        clientTick: 1,
        moveX: 0,
        moveZ: 0,
        lookYaw: 0,
        lookPitch: 0,
        buttons: 0,
        jumpCounter: 0,
        interactCounter: 0,
        interactTarget: null,
        primaryCounter: 1,
      };
      const predictedStates = raceMotion.step(cmd);
      assert.equal(
        predictedStates.some((s) => s.kind === "body"),
        true,
      );

      const reconciledStates = raceMotion.reconcile(
        { ...player, stateSequence: 1 },
        [{ ...body, flags: body.flags & ~NETWORK_FLAG_HELD }],
        [],
        1,
      );
      assert.equal(
        reconciledStates.some((s) => s.kind === "body"),
        false,
        "stale grab released after authAck without NETWORK_FLAG_HELD",
      );
    } finally {
      raceMotion.dispose();
    }
  } finally {
    runtime.dispose();
  }
});

test("BundleSession ignores rapid double-F while pendingManipulationRequest is in flight and blocks NETWORK_FLAG_HELD", async () => {
  const rawMap = `// Game: Gurgur
// Format: Valve
{
"classname" "worldspawn"
"mapversion" "220"
"gravity" "10"
${boxBrush(-512, -512, -32, 512, 512, 0)}
}
{
"classname" "info_player_start"
"origin" "0 -128 0"
}
{
"classname" "func_physics"
"targetname" "manip_box"
"grabbable" "0"
"manipulable" "1"
${boxBrush(-28, -90, 0, 28, -34, 80, "GURGUR/WOOD")}
}`;
  const { encodeWorldBundle } = await import("../shared/gurgur/world.ts");
  const { source } = addMissingAuthoredIds(
    rawMap,
    "double-f.map",
    (c) => `id.${c}`,
  );
  const runtime = await createBundleRoomRuntime(
    encodeWorldBundle(compileWorld(source, "double-f.map")),
  );
  const sent: Record<string, unknown>[] = [];
  const manipCalls: Array<{ target: RuntimeId; local: boolean }> = [];
  const view: BundleSessionView = {
    setWorld() {},
    applyNetworkStates() {},
    applyLocalStates() {},
    releaseLocalState() {},
    applyLifecycle() {},
    applyManipulationState(target, local) {
      manipCalls.push({ target, local });
    },
    setViewAngles() {},
    interactionTarget: () => null,
    updateAudio() {},
  };
  const session = createBundleSession({
    bundle: runtime.bundle,
    view,
    send: (msg) => sent.push(msg),
    onTransition: () => {},
  });

  try {
    const joined = runtime.join("p1");
    session.handleMessage(joined.world);
    await session.whenReady();

    // Rapid double-F before server reply arrives: must emit only ONE manipulation-request.
    session.triggerGrabOrManipulate();
    session.triggerGrabOrManipulate();
    const requests = sent.filter(
      (m): m is ManipulationRequestMessage => m.type === "manipulation-request",
    );
    assert.equal(requests.length, 1);

    const changed = runtime.beginManipulation("p1", requests[0]!);
    assert.equal(changed.type, "manipulation-changed");
    session.handleMessage(changed);
    assert.deepEqual(manipCalls.at(-1), {
      target: requests[0]!.target,
      local: true,
    });

    // Drop manipulation, mark prop NETWORK_FLAG_HELD by another player, and confirm F is ignored.
    session.triggerGrabOrManipulate();
    sent.length = 0;
    const heldBodyState = joined.world.states.find(
      (s): s is NetworkBodyState =>
        s.kind === "body" && s.id.index === requests[0]!.target.index,
    )!;
    session.handleMessage({
      type: "bundle-states",
      worldEpoch: runtime.worldEpoch,
      serverTick: runtime.serverTick + 1,
      states: [
        { ...heldBodyState, flags: heldBodyState.flags | NETWORK_FLAG_HELD },
      ],
      acks: {},
    });
    session.triggerGrabOrManipulate();
    assert.equal(
      sent.some((m) => m.type === "manipulation-request"),
      false,
      "NETWORK_FLAG_HELD blocks new manipulation-request",
    );
  } finally {
    session.dispose();
    runtime.dispose();
  }
});

test("triggerUse fires wait: 0 button once per keypress and bundle-world clears stale pending on respawn", async () => {
  const rawMap = `// Game: Gurgur
// Format: Valve
{
"classname" "worldspawn"
"mapversion" "220"
"gravity" "10"
${boxBrush(-512, -512, -32, 512, 512, 0)}
}
{
"classname" "info_player_start"
"origin" "0 -96 0"
}
{
"classname" "func_door"
"targetname" "toggle_door"
"moveDirection" "0 0 1"
"distance" "64"
"speed" "256"
"wait" "-1"
${boxBrush(-32, 96, 0, 32, 128, 64, "GURGUR/DOOR")}
}
{
"classname" "func_button"
"target" "toggle_door"
"wait" "0"
${boxBrush(-16, -48, 24, 16, -32, 64, "GURGUR/BUTTON")}
}`;
  const { encodeWorldBundle } = await import("../shared/gurgur/world.ts");
  const { source } = addMissingAuthoredIds(
    rawMap,
    "single-use.map",
    (c) => `id.${c}`,
  );
  const runtime = await createBundleRoomRuntime(
    encodeWorldBundle(compileWorld(source, "single-use.map")),
  );
  const sent: Record<string, unknown>[] = [];
  let latestPlayer: NetworkPlayerState | undefined;
  const view: BundleSessionView = {
    setWorld() {},
    applyNetworkStates() {},
    applyLocalStates(states) {
      const p = states.find(
        (s): s is NetworkPlayerState => s.kind === "player",
      );
      if (p) latestPlayer = p;
    },
    releaseLocalState() {},
    applyLifecycle() {},
    applyManipulationState() {},
    setViewAngles() {},
    interactionTarget: () => null,
    updateAudio() {},
  };
  const session = createBundleSession({
    bundle: runtime.bundle,
    view,
    send: (msg) => sent.push(msg),
    onTransition: () => {},
  });

  try {
    const joined = runtime.join("p1");
    session.handleMessage(joined.world);
    await session.whenReady();

    // Press E once and step input tick: must fire button once (door opens and stays open).
    session.triggerUse();
    session.stepTick({ moveX: 0, moveZ: 0 });

    const useMsgs = sent.filter(
      (m): m is UseRequestMessage => m.type === "use-request",
    );
    const inputMsgs = sent.filter(
      (m): m is BundleInputCommand => m.type === "input",
    );
    assert.equal(useMsgs.length, 1);
    assert.equal(inputMsgs.length, 1);
    assert.equal(inputMsgs[0]!.interactCounter, 0);
    assert.equal(inputMsgs[0]!.interactTarget, null);

    assert.equal(runtime.use("p1", useMsgs[0]!), true);
    assert.equal(runtime.acceptInput("p1", inputMsgs[0]!), true);
    for (let i = 0; i < 25; i++) runtime.step();

    const doorRef = joined.world.runtimeEntities.find(
      (r) =>
        r.kind === "world-entity" &&
        runtime.bundle.entities[r.entityIndex]?.kind === "linear-mover",
    )!;
    const doorAfterUse = runtime
      .snapshotStates(true)
      .find((s) => s.kind === "body" && s.id.index === doorRef.id.index)!;
    assert.ok(
      doorAfterUse.position.y > 2.0,
      `wait: 0 button opened door once without double-toggling (y=${doorAfterUse.position.y})`,
    );

    const initialPlayer = joined.world.states.find(
      (s): s is NetworkPlayerState =>
        s.kind === "player" && s.id.index === joined.playerId.index,
    )!;
    // Queue pending movement inputs before respawn.
    for (let i = 0; i < 10; i++) session.stepTick({ moveX: 0, moveZ: 1 });
    assert.ok(
      latestPlayer && latestPlayer.position.z < initialPlayer.position.z - 0.1,
    );

    // Respawn resets client sequence & pending inputs cleanly.
    const respawned = runtime.respawn("p1");
    assert.ok(respawned);
    const rejoined = runtime.join("p1");
    session.handleMessage(rejoined.world);
    await session.whenReady();

    const spawnPlayer = rejoined.world.states.find(
      (s): s is NetworkPlayerState =>
        s.kind === "player" && s.id.index === rejoined.playerId.index,
    )!;
    session.handleMessage({
      type: "bundle-states",
      worldEpoch: runtime.worldEpoch,
      serverTick: runtime.serverTick,
      states: [spawnPlayer],
      acks: {},
    });
    sent.length = 0;
    session.stepTick({ moveX: 0, moveZ: 0 });
    const postRespawnInput = sent.find(
      (m): m is BundleInputCommand => m.type === "input",
    )!;
    assert.equal(postRespawnInput.sequence, 1);
    assert.equal(runtime.acceptInput("p1", postRespawnInput), true);
    assert.ok(
      Math.abs(latestPlayer!.position.z - spawnPlayer.position.z) < 0.05,
      "stale pending inputs were cleared on respawn bundle-world",
    );
  } finally {
    session.dispose();
    runtime.dispose();
  }
});

test("BundleMotion skips grab on NETWORK_FLAG_HELD props and drops stale grab when authAck misses NETWORK_FLAG_HELD", async () => {
  const rawMap = `// Game: Gurgur
// Format: Valve
{
"classname" "worldspawn"
"mapversion" "220"
"gravity" "10"
${boxBrush(-512, -512, -32, 512, 512, 0)}
}
{
"classname" "info_player_start"
"origin" "0 -128 0"
}
{
"classname" "func_physics"
"targetname" "shared_grab_box"
"grabbable" "1"
${boxBrush(-16, -80, 16, 16, -48, 80, "GURGUR/METAL")}
}`;
  const { encodeWorldBundle } = await import("../shared/gurgur/world.ts");
  const { source } = addMissingAuthoredIds(
    rawMap,
    "grab-contention.map",
    (c) => `id.${c}`,
  );
  const bundle = compileWorld(source, "grab-contention.map");
  const runtime = await createBundleRoomRuntime(encodeWorldBundle(bundle));

  try {
    const joined = runtime.join("p1");
    const player = joined.world.states.find(
      (s): s is NetworkPlayerState =>
        s.kind === "player" && s.id.index === joined.playerId.index,
    )!;
    const body = joined.world.states.find(
      (s): s is NetworkBodyState => s.kind === "body",
    )!;

    // Case 1: Prop already has NETWORK_FLAG_HELD -> pressing F must not create a local grab.
    const heldMotion = await createBundleMotion(bundle, player, [
      { ...body, flags: body.flags | NETWORK_FLAG_HELD },
    ]);
    try {
      const states = heldMotion.step({
        type: "input",
        protocolVersion: 7,
        worldEpoch: 1,
        sequence: 1,
        clientTick: 1,
        moveX: 0,
        moveZ: 0,
        lookYaw: 0,
        lookPitch: 0,
        buttons: 0,
        jumpCounter: 0,
        interactCounter: 0,
        interactTarget: null,
        primaryCounter: 1,
      });
      assert.equal(
        states.some((s) => s.kind === "body"),
        false,
        "held prop did not produce local body track",
      );
    } finally {
      heldMotion.dispose();
    }

    // Case 2: Simultaneous race -> local grab starts at seq=1, server acks seq=1 without NETWORK_FLAG_HELD -> reconcile drops grab.
    const raceMotion = await createBundleMotion(bundle, player, [body]);
    try {
      const cmd: BundleInputCommand = {
        type: "input",
        protocolVersion: 7,
        worldEpoch: 1,
        sequence: 1,
        clientTick: 1,
        moveX: 0,
        moveZ: 0,
        lookYaw: 0,
        lookPitch: 0,
        buttons: 0,
        jumpCounter: 0,
        interactCounter: 0,
        interactTarget: null,
        primaryCounter: 1,
      };
      const predictedStates = raceMotion.step(cmd);
      assert.equal(
        predictedStates.some((s) => s.kind === "body"),
        true,
      );

      const reconciledStates = raceMotion.reconcile(
        { ...player, stateSequence: 1 },
        [{ ...body, flags: body.flags & ~NETWORK_FLAG_HELD }],
        [],
        1,
      );
      assert.equal(
        reconciledStates.some((s) => s.kind === "body"),
        false,
        "stale grab released after authAck without NETWORK_FLAG_HELD",
      );
    } finally {
      raceMotion.dispose();
    }
  } finally {
    runtime.dispose();
  }
});

test("BundleSession ignores rapid double-F while pendingManipulationRequest is in flight and blocks NETWORK_FLAG_HELD", async () => {
  const rawMap = `// Game: Gurgur
// Format: Valve
{
"classname" "worldspawn"
"mapversion" "220"
"gravity" "10"
${boxBrush(-512, -512, -32, 512, 512, 0)}
}
{
"classname" "info_player_start"
"origin" "0 -128 0"
}
{
"classname" "func_physics"
"targetname" "manip_box"
"grabbable" "0"
"manipulable" "1"
${boxBrush(-28, -90, 0, 28, -34, 80, "GURGUR/WOOD")}
}`;
  const { encodeWorldBundle } = await import("../shared/gurgur/world.ts");
  const { source } = addMissingAuthoredIds(
    rawMap,
    "double-f.map",
    (c) => `id.${c}`,
  );
  const runtime = await createBundleRoomRuntime(
    encodeWorldBundle(compileWorld(source, "double-f.map")),
  );
  const sent: Record<string, unknown>[] = [];
  const manipCalls: Array<{ target: RuntimeId; local: boolean }> = [];
  const view: BundleSessionView = {
    setWorld() {},
    applyNetworkStates() {},
    applyLocalStates() {},
    releaseLocalState() {},
    applyLifecycle() {},
    applyManipulationState(target, local) {
      manipCalls.push({ target, local });
    },
    setViewAngles() {},
    interactionTarget: () => null,
    updateAudio() {},
  };
  const session = createBundleSession({
    bundle: runtime.bundle,
    view,
    send: (msg) => sent.push(msg),
    onTransition: () => {},
  });

  try {
    const joined = runtime.join("p1");
    session.handleMessage(joined.world);
    await session.whenReady();

    // Rapid double-F before server reply arrives: must emit only ONE manipulation-request.
    session.triggerGrabOrManipulate();
    session.triggerGrabOrManipulate();
    const requests = sent.filter(
      (m): m is ManipulationRequestMessage => m.type === "manipulation-request",
    );
    assert.equal(requests.length, 1);

    const changed = runtime.beginManipulation("p1", requests[0]!);
    assert.equal(changed.type, "manipulation-changed");
    session.handleMessage(changed);
    assert.deepEqual(manipCalls.at(-1), {
      target: requests[0]!.target,
      local: true,
    });

    // Drop manipulation, mark prop NETWORK_FLAG_HELD by another player, and confirm F is ignored.
    session.triggerGrabOrManipulate();
    sent.length = 0;
    const heldBodyState = joined.world.states.find(
      (s): s is NetworkBodyState =>
        s.kind === "body" && s.id.index === requests[0]!.target.index,
    )!;
    session.handleMessage({
      type: "bundle-states",
      worldEpoch: runtime.worldEpoch,
      serverTick: runtime.serverTick + 1,
      states: [
        { ...heldBodyState, flags: heldBodyState.flags | NETWORK_FLAG_HELD },
      ],
      acks: {},
    });
    session.triggerGrabOrManipulate();
    assert.equal(
      sent.some((m) => m.type === "manipulation-request"),
      false,
      "NETWORK_FLAG_HELD blocks new manipulation-request",
    );
  } finally {
    session.dispose();
    runtime.dispose();
  }
});
