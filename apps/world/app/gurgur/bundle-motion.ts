import {
  NETWORK_FLAG_AWAKE,
  NETWORK_FLAG_HELD,
  PHYSICS_DT,
  PHYSICS_SUBSTEPS,
} from "../../shared/gurgur/config.ts";
import {
  stepPlayerController,
  type PlayerControllerState,
} from "../../shared/gurgur/controller.ts";
import type { GameEngine } from "../../shared/gurgur/engine-api.ts";
import {
  createPropGrab,
  grabDistanceFor,
  PLAYER_GRAB_REACH,
  playerChest,
  playerViewDirection,
  stepPropGrab,
  type PropGrab,
} from "../../shared/gurgur/grab.ts";
import { PhysicsWorld } from "../../shared/gurgur/physics.ts";
import {
  createRuntimeBodies,
  type RuntimeBody,
} from "../../shared/gurgur/runtime-bodies.ts";
import type {
  BundleInputCommand,
  NetworkBodyState,
  NetworkObjectState,
  NetworkPlayerState,
  Quat,
  RuntimeId,
  Vec3,
} from "../../shared/gurgur/types.ts";
import type { WorldBundle } from "../../shared/gurgur/world.ts";

function key(id: RuntimeId): string {
  return `${id.index}:${id.generation}`;
}

function sameId(a: RuntimeId, b: RuntimeId): boolean {
  return a.index === b.index && a.generation === b.generation;
}

function yawRotation(yaw: number): Quat {
  return { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) };
}

export interface BundleMotion {
  readonly playerId: RuntimeId;
  pose(): NetworkPlayerState;
  step(command: BundleInputCommand): NetworkObjectState[];
  reconcile(
    authoritativePlayer: NetworkPlayerState,
    authoritativeBodies: readonly NetworkBodyState[],
    pending: readonly BundleInputCommand[],
    authAck?: number,
  ): NetworkObjectState[];
  raycastInteractable(
    lookYaw: number,
    lookPitch: number,
  ): {
    target: RuntimeId;
    entityIndex: number;
    interaction: "use" | "grab" | "manipulate";
    point: Vec3;
    distance: number;
    authorityVersion: number;
    localAnchor: Vec3;
  } | null;
  dispose(): void;
}

export async function createBundleMotion(
  bundle: WorldBundle,
  initialPlayer: NetworkPlayerState,
  initialBodies: readonly NetworkBodyState[],
): Promise<BundleMotion> {
  const physics = await PhysicsWorld.create({
    gravity: bundle.settings.gravity,
  });
  physics.createStaticMesh({
    vertices: bundle.staticCollision.vertices,
    triangles: bundle.staticCollision.triangles,
  });

  const runtimeBodies: RuntimeBody[] = createRuntimeBodies(
    physics,
    bundle,
    null,
  );
  const bodyByKey = new Map<string, RuntimeBody>(
    runtimeBodies.map((body) => [key(body.id), body]),
  );

  const networkHeldKeys = new Set<string>();

  // Align predicted bodies with server bootstrap states.
  for (const state of initialBodies) {
    if ((state.flags & NETWORK_FLAG_HELD) !== 0) {
      networkHeldKeys.add(key(state.id));
    }
    const body = bodyByKey.get(key(state.id));
    if (!body) continue;
    physics.setBodyTransform(body.handle, state.position, state.rotation);
    physics.setBodyVelocity(
      body.handle,
      state.linearVelocity,
      state.angularVelocity,
    );
  }

  let playerState: PlayerControllerState = {
    position: { ...initialPlayer.position },
    verticalVelocity: initialPlayer.verticalVelocity,
    yaw: initialPlayer.yaw,
    grounded: initialPlayer.grounded,
    lastJumpCounter: initialPlayer.lastJumpCounter,
    stepCooldown: initialPlayer.stepCooldown,
    crouched: initialPlayer.crouched,
  };
  let lastSequence = initialPlayer.stateSequence;
  let lastPrimaryCounter = 0;
  let grab: PropGrab | null = null;
  let grabStartSeq: number | null = null;
  let disposed = false;

  const gravityMagnitude = Math.max(0, -bundle.settings.gravity.y);

  const engine: GameEngine = {
    get tick() {
      return lastSequence;
    },
    dt: PHYSICS_DT,
    bodies: {
      forEntity: (entityIndex) => {
        const body = runtimeBodies.find(
          (candidate) => candidate.entityIndex === entityIndex,
        );
        return body ? { id: body.handle, entityIndex: body.entityIndex } : null;
      },
      resolve: (id) => {
        const body = bodyByKey.get(key(id));
        return body ? { id: body.handle, entityIndex: body.entityIndex } : null;
      },
      state: (id) => physics.state(id),
    },
    setKinematicTarget: (id, position) =>
      physics.setKinematicTarget(id, position, PHYSICS_DT),
    setBodyAwake: (id, awake) => physics.setBodyAwake(id, awake),
    raycast: (origin, displacement, options) =>
      physics.raycastClosest(origin, displacement, options),
    createPlayerProxy: (position, shape) =>
      physics.createPlayerProxy(position, shape),
    updatePlayerProxy: (id, position, yaw) =>
      physics.setKinematicTargetTransform(
        id,
        position,
        yawRotation(yaw),
        PHYSICS_DT,
      ),
    destroyBody: (id) => {
      physics.destroy(id);
    },
    driveBodyToTarget: (id, options) =>
      physics.driveBodyToTarget(id, { ...options, seconds: PHYSICS_DT }),
    requestSave: () => {},
  };

  function currentNetworkPlayer(): NetworkPlayerState {
    return {
      kind: "player",
      id: { ...initialPlayer.id },
      authorityVersion: initialPlayer.authorityVersion,
      stateSequence: lastSequence,
      sourceTick: lastSequence,
      position: { ...playerState.position },
      rotation: yawRotation(playerState.yaw),
      linearVelocity: { x: 0, y: playerState.verticalVelocity, z: 0 },
      angularVelocity: { x: 0, y: 0, z: 0 },
      flags: 0,
      yaw: playerState.yaw,
      verticalVelocity: playerState.verticalVelocity,
      grounded: playerState.grounded,
      crouched: playerState.crouched,
      lastJumpCounter: playerState.lastJumpCounter,
      stepCooldown: playerState.stepCooldown,
      grabTarget: grab ? { ...grab.target } : null,
    };
  }

  function stepSingle(command: BundleInputCommand) {
    playerState = stepPlayerController(
      physics,
      playerState,
      {
        moveX: command.moveX,
        moveZ: command.moveZ,
        lookYaw: command.lookYaw,
        jumpCounter: command.jumpCounter,
        buttons: command.buttons,
      },
      PHYSICS_DT,
      gravityMagnitude,
    );
    if (command.primaryCounter !== lastPrimaryCounter) {
      lastPrimaryCounter = command.primaryCounter;
      if (grab) {
        grab = null;
        grabStartSeq = null;
      } else {
        const origin = playerChest(playerState.position);
        const dir = playerViewDirection(command.lookYaw, command.lookPitch);
        const hit = physics.raycastClosest(origin, {
          x: dir.x * PLAYER_GRAB_REACH,
          y: dir.y * PLAYER_GRAB_REACH,
          z: dir.z * PLAYER_GRAB_REACH,
        });
        const body = hit ? bodyByKey.get(key(hit.body)) : null;
        if (
          body &&
          !networkHeldKeys.has(key(body.id)) &&
          bundle.entities[body.entityIndex]?.interaction === "grab"
        ) {
          grab = createPropGrab(
            engine,
            body.id,
            {
              position: playerState.position,
              yaw: playerState.yaw,
              lookYaw: command.lookYaw,
              lookPitch: command.lookPitch,
            },
            grabDistanceFor(bundle, body.entityIndex),
          );
          grabStartSeq = command.sequence;
        }
      }
    }
    if (grab) {
      const ok = stepPropGrab(engine, grab, {
        position: playerState.position,
        yaw: playerState.yaw,
        lookYaw: command.lookYaw,
        lookPitch: command.lookPitch,
      });
      if (!ok) {
        grab = null;
        grabStartSeq = null;
      }
    }
    physics.step(PHYSICS_DT, PHYSICS_SUBSTEPS);
    lastSequence = command.sequence & 0xffff;
  }

  function currentLocalStates(): NetworkObjectState[] {
    const states: NetworkObjectState[] = [currentNetworkPlayer()];
    if (grab) {
      const body = bodyByKey.get(key(grab.target));
      if (body) {
        const state = physics.state(body.handle);
        states.push({
          kind: "body",
          id: { ...body.id },
          authorityVersion: body.authorityVersion,
          stateSequence: lastSequence,
          sourceTick: lastSequence,
          position: state.position,
          rotation: state.rotation,
          linearVelocity: state.linearVelocity,
          angularVelocity: state.angularVelocity,
          flags: NETWORK_FLAG_HELD | (state.awake ? NETWORK_FLAG_AWAKE : 0),
        });
      }
    }
    return states;
  }

  return {
    playerId: { ...initialPlayer.id },
    pose: currentNetworkPlayer,
    step(command) {
      if (disposed) return [];
      stepSingle(command);
      return currentLocalStates();
    },
    reconcile(authoritativePlayer, authoritativeBodies, pending, authAck) {
      if (disposed) return [];
      for (const bodyState of authoritativeBodies) {
        const bodyKey = key(bodyState.id);
        if ((bodyState.flags & NETWORK_FLAG_HELD) !== 0) {
          networkHeldKeys.add(bodyKey);
        } else {
          networkHeldKeys.delete(bodyKey);
        }
      }
      const authGrabTarget = authoritativePlayer.grabTarget ?? null;
      const localPlayerHoldsGrab =
        grab !== null &&
        authGrabTarget !== null &&
        sameId(authGrabTarget, grab.target);
      if (
        grab &&
        authAck !== undefined &&
        grabStartSeq !== null &&
        authAck >= grabStartSeq &&
        !localPlayerHoldsGrab
      ) {
        grab = null;
        grabStartSeq = null;
      }
      for (const bodyState of authoritativeBodies) {
        if (grab && sameId(grab.target, bodyState.id)) continue;
        const body = bodyByKey.get(key(bodyState.id));
        if (!body) continue;
        physics.setBodyTransform(
          body.handle,
          bodyState.position,
          bodyState.rotation,
        );
        physics.setBodyVelocity(
          body.handle,
          bodyState.linearVelocity,
          bodyState.angularVelocity,
        );
      }
      const drift = Math.hypot(
        playerState.position.x - authoritativePlayer.position.x,
        playerState.position.y - authoritativePlayer.position.y,
        playerState.position.z - authoritativePlayer.position.z,
      );
      if (drift > 0.04 || pending.length === 0) {
        playerState = {
          position: { ...authoritativePlayer.position },
          verticalVelocity: authoritativePlayer.verticalVelocity,
          yaw: authoritativePlayer.yaw,
          grounded: authoritativePlayer.grounded,
          lastJumpCounter: authoritativePlayer.lastJumpCounter,
          stepCooldown: authoritativePlayer.stepCooldown,
          crouched: authoritativePlayer.crouched,
        };
        for (const cmd of pending) stepSingle(cmd);
      }
      return currentLocalStates();
    },
    raycastInteractable(lookYaw, lookPitch) {
      if (disposed) return null;
      const origin = playerChest(playerState.position);
      const dir = playerViewDirection(lookYaw, lookPitch);
      const disp = {
        x: dir.x * PLAYER_GRAB_REACH,
        y: dir.y * PLAYER_GRAB_REACH,
        z: dir.z * PLAYER_GRAB_REACH,
      };
      const hit = physics.raycastClosest(origin, disp);
      if (!hit) return null;
      const body = bodyByKey.get(key(hit.body));
      if (!body) return null;
      const entity = bundle.entities[body.entityIndex];
      if (!entity || entity.interaction === "none") return null;
      const state = physics.state(body.handle);
      const worldOffset = {
        x: hit.point.x - state.position.x,
        y: hit.point.y - state.position.y,
        z: hit.point.z - state.position.z,
      };
      // Inverse rotate offset by body rotation for local anchor.
      const inv = {
        x: -state.rotation.x,
        y: -state.rotation.y,
        z: -state.rotation.z,
        w: state.rotation.w,
      };
      const tx = 2 * (inv.y * worldOffset.z - inv.z * worldOffset.y);
      const ty = 2 * (inv.z * worldOffset.x - inv.x * worldOffset.z);
      const tz = 2 * (inv.x * worldOffset.y - inv.y * worldOffset.x);
      const localAnchor = {
        x: worldOffset.x + inv.w * tx + inv.y * tz - inv.z * ty,
        y: worldOffset.y + inv.w * ty + inv.z * tx - inv.x * tz,
        z: worldOffset.z + inv.w * tz + inv.x * ty - inv.y * tx,
      };
      return {
        target: { ...body.id },
        entityIndex: body.entityIndex,
        interaction: entity.interaction,
        point: hit.point,
        distance: hit.fraction * PLAYER_GRAB_REACH,
        authorityVersion: body.authorityVersion,
        localAnchor,
      };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      physics.dispose();
    },
  };
}
