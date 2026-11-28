import {
  NETWORK_FLAG_HELD,
  PROTOCOL_VERSION,
} from "../../shared/gurgur/config.ts";
import type { GameEngine } from "../../shared/gurgur/engine-api.ts";
import {
  createHostManipulationTarget,
  grabDistanceFor,
  playerChest,
  playerViewDirection,
  stepHostManipulationTarget,
  type HostManipulationTarget,
} from "../../shared/gurgur/grab.ts";
import type {
  BundleInputCommand,
  NetworkBodyState,
  NetworkObjectState,
  NetworkPlayerState,
  RuntimeId,
} from "../../shared/gurgur/types.ts";
import type { BundleServerMessage } from "../../shared/gurgur/wire.ts";
import type { WorldBundle } from "../../shared/gurgur/world.ts";
import { getPortal, isWithinPortalRange } from "../../shared/portals.ts";
import type { ServerMessage } from "../../shared/protocol.ts";
import type { RoomId } from "../../shared/rooms.ts";
import { createBundleMotion, type BundleMotion } from "./bundle-motion.ts";
import type { BundleView } from "./bundle-view.ts";

const TURN = Math.PI * 2;
const clampPitch = (n: number) => Math.max(-1.5, Math.min(1.5, n));

function idKey(id: RuntimeId): string {
  return `${id.index}:${id.generation}`;
}

function sameId(a: RuntimeId, b: RuntimeId): boolean {
  return a.index === b.index && a.generation === b.generation;
}

export type BundleSessionView = Pick<
  BundleView,
  | "setWorld"
  | "applyNetworkStates"
  | "applyLocalStates"
  | "releaseLocalState"
  | "applyLifecycle"
  | "applyManipulationState"
  | "setViewAngles"
  | "interactionTarget"
  | "updateAudio"
>;

export type BundleSessionTickInput = {
  moveX: number;
  moveZ: number;
  turnYaw?: number;
  turnPitch?: number;
  crouch?: boolean;
};

export type BundleSessionOptions = {
  bundle: WorldBundle;
  view: BundleSessionView;
  send: (message: Record<string, unknown>) => void;
  onTransition: (
    targetRoom: RoomId,
    identity?: { subject?: string; displayName?: string },
    spawn?: string,
  ) => void;
  onRosterChange?: (count: number) => void;
};

export function createBundleSession({
  bundle,
  view,
  send,
  onTransition,
  onRosterChange,
}: BundleSessionOptions) {
  let motion: BundleMotion | undefined;
  let motionGeneration = 0;
  let motionReady: Promise<void> = Promise.resolve();
  let disposed = false;
  let worldEpoch = 1;
  let localPlayerId: RuntimeId | null = null;
  let yaw = bundle.playerSpawns[0]?.yaw ?? 0;
  let pitch = -0.18;
  let sequence = 0;
  let jumpCounter = 0;
  let primaryCounter = 0;
  let requestCounter = 0;
  let manipulationSequence = 0;
  let pending: BundleInputCommand[] = [];
  let pendingAuthoritative:
    | { player: NetworkPlayerState; bodies: NetworkBodyState[]; ack: number }
    | undefined;
  let activeManipulation: {
    target: RuntimeId;
    authorityVersion: number;
    claimVersion: number;
    state: HostManipulationTarget;
  } | null = null;
  let pendingManipulationRequest: {
    requestId: number;
    target: RuntimeId;
    authorityVersion: number;
    localAnchor: { x: number; y: number; z: number };
    holdDistance: number;
  } | null = null;
  let predictedLocalBodyIds = new Map<string, RuntimeId>();
  const latestAuthoritativeBodies = new Map<string, NetworkBodyState>();
  const roster = new Set<string>();
  const streetPortal = getPortal("systems-garden-to-street");
  let portalArmed = false;
  let portalPending = false;
  let portalPendingTimer: ReturnType<typeof setTimeout> | undefined;

  const clearPortalPending = () => {
    if (portalPendingTimer !== undefined) {
      clearTimeout(portalPendingTimer);
      portalPendingTimer = undefined;
    }
    portalPending = false;
  };

  const sendPortalEnter = () => {
    if (!streetPortal || portalPending) return;
    portalPending = true;
    if (portalPendingTimer !== undefined) clearTimeout(portalPendingTimer);
    portalPendingTimer = setTimeout(() => {
      portalPendingTimer = undefined;
      portalPending = false;
    }, 2000);
    send({
      type: "portal-enter",
      portalId: streetPortal.id,
      targetRoom: streetPortal.targetRoom,
    });
  };

  const releaseAllPredictedBodies = () => {
    for (const [key, id] of predictedLocalBodyIds) {
      view.releaseLocalState(id, latestAuthoritativeBodies.get(key));
    }
    predictedLocalBodyIds.clear();
  };

  const syncLocalStates = (
    localStates: readonly NetworkObjectState[],
    reconciled: boolean,
  ) => {
    const nextBodyIds = new Map<string, RuntimeId>();
    for (const state of localStates) {
      if (state.kind === "body") nextBodyIds.set(idKey(state.id), state.id);
    }
    for (const [key, id] of predictedLocalBodyIds) {
      if (!nextBodyIds.has(key)) {
        view.releaseLocalState(id, latestAuthoritativeBodies.get(key));
      }
    }
    predictedLocalBodyIds = nextBodyIds;
    if (localStates.length) view.applyLocalStates(localStates, reconciled);
  };

  const reset = () => {
    motionGeneration += 1;
    motion?.dispose();
    motion = undefined;
    localPlayerId = null;
    sequence = 0;
    jumpCounter = 0;
    primaryCounter = 0;
    pending = [];
    pendingAuthoritative = undefined;
    activeManipulation = null;
    pendingManipulationRequest = null;
    portalArmed = false;
    clearPortalPending();
    releaseAllPredictedBodies();
    latestAuthoritativeBodies.clear();
    roster.clear();
  };

  return {
    ready(): boolean {
      return motion !== undefined;
    },
    whenReady(): Promise<void> {
      return motionReady;
    },
    rosterCount(): number {
      return roster.size;
    },
    lookDelta(deltaX: number, deltaY: number): void {
      yaw = (yaw - deltaX * 0.0025) % TURN;
      pitch = clampPitch(pitch - deltaY * 0.0025);
      view.setViewAngles(yaw, pitch);
    },
    setLook(nextYaw: number, nextPitch: number): void {
      yaw = nextYaw % TURN;
      pitch = clampPitch(nextPitch);
      view.setViewAngles(yaw, pitch);
    },
    bumpJump(): void {
      jumpCounter = (jumpCounter + 1) >>> 0;
    },
    triggerUse(): void {
      if (!motion) return;
      const hit = motion.raycastInteractable(yaw, pitch);
      const target =
        hit?.interaction === "use" ? hit.target : view.interactionTarget();
      if (target) {
        send({
          type: "use-request",
          protocolVersion: PROTOCOL_VERSION,
          worldEpoch,
          requestId: ++requestCounter,
          target,
        });
        return;
      }
      if (
        streetPortal &&
        !portalPending &&
        isWithinPortalRange(motion.pose().position, streetPortal)
      ) {
        sendPortalEnter();
      }
    },
    triggerGrabOrManipulate(): void {
      if (!motion) return;
      if (activeManipulation) {
        const releasedTarget = activeManipulation.target;
        send({
          type: "manipulation-drop",
          protocolVersion: PROTOCOL_VERSION,
          worldEpoch,
          target: releasedTarget,
          authorityVersion: activeManipulation.authorityVersion,
          claimVersion: activeManipulation.claimVersion,
        });
        activeManipulation = null;
        view.applyManipulationState(releasedTarget, false);
        return;
      }
      const hit = motion.raycastInteractable(yaw, pitch);
      if (!hit) return;
      if (hit.interaction === "grab") {
        const latestBody = latestAuthoritativeBodies.get(idKey(hit.target));
        if (
          !predictedLocalBodyIds.has(idKey(hit.target)) &&
          latestBody &&
          (latestBody.flags & NETWORK_FLAG_HELD) !== 0
        ) {
          return;
        }
        primaryCounter = (primaryCounter + 1) >>> 0;
        return;
      }
      if (hit.interaction === "manipulate") {
        if (pendingManipulationRequest) return;
        const latestBody = latestAuthoritativeBodies.get(idKey(hit.target));
        if (latestBody && (latestBody.flags & NETWORK_FLAG_HELD) !== 0) {
          return;
        }
        const requestId = ++requestCounter;
        const holdDistance =
          hit.entityIndex >= 0
            ? grabDistanceFor(bundle, hit.entityIndex)
            : Math.max(1.2, hit.distance);
        pendingManipulationRequest = {
          requestId,
          target: hit.target,
          authorityVersion: hit.authorityVersion,
          localAnchor: hit.localAnchor,
          holdDistance,
        };
        send({
          type: "manipulation-request",
          protocolVersion: PROTOCOL_VERSION,
          worldEpoch,
          requestId,
          target: hit.target,
          authorityVersion: hit.authorityVersion,
          localAnchor: hit.localAnchor,
          holdDistance,
        });
      }
    },
    handleMessage(msg: ServerMessage | BundleServerMessage): void {
      switch (msg.type) {
        case "welcome":
          break;
        case "roster":
          msg.ids.forEach((id) => roster.add(id));
          onRosterChange?.(roster.size);
          break;
        case "joined":
          roster.add(msg.id);
          onRosterChange?.(roster.size);
          break;
        case "left":
          roster.delete(msg.id);
          onRosterChange?.(roster.size);
          break;
        case "room-transition":
          clearPortalPending();
          onTransition(msg.targetRoom, msg.identity, msg.spawn);
          break;
        case "bundle-world": {
          worldEpoch = msg.worldEpoch;
          localPlayerId = msg.playerId;
          sequence = 0;
          jumpCounter = 0;
          primaryCounter = 0;
          pending = [];
          pendingAuthoritative = undefined;
          activeManipulation = null;
          pendingManipulationRequest = null;
          portalArmed = false;
          clearPortalPending();
          releaseAllPredictedBodies();
          latestAuthoritativeBodies.clear();
          const selfPlayer = msg.states.find(
            (state): state is NetworkPlayerState =>
              state.kind === "player" && sameId(state.id, msg.playerId),
          );
          const bodyStates = msg.states.filter(
            (state): state is NetworkBodyState => state.kind === "body",
          );
          for (const state of bodyStates) {
            latestAuthoritativeBodies.set(idKey(state.id), state);
          }
          view.setWorld(msg);
          if (selfPlayer) {
            yaw = selfPlayer.yaw;
            view.setViewAngles(yaw, pitch);
            motion?.dispose();
            motion = undefined;
            const generation = ++motionGeneration;
            motionReady = createBundleMotion(
              bundle,
              selfPlayer,
              bodyStates,
            ).then((created) => {
              if (disposed || generation !== motionGeneration) {
                created.dispose();
                return;
              }
              motion = created;
              onRosterChange?.(roster.size);
            });
          }
          break;
        }
        case "bundle-lifecycle":
          view.applyLifecycle(msg);
          break;
        case "bundle-states": {
          view.applyNetworkStates(msg.states, msg.serverTick);
          for (const state of msg.states) {
            if (state.kind === "body") {
              latestAuthoritativeBodies.set(idKey(state.id), state);
            }
          }
          if (!localPlayerId) break;
          const selfPlayer = msg.states.find(
            (state): state is NetworkPlayerState =>
              state.kind === "player" && sameId(state.id, localPlayerId!),
          );
          const bodies = msg.states.filter(
            (state): state is NetworkBodyState => state.kind === "body",
          );
          if (selfPlayer) {
            const ack =
              msg.acks?.[
                `${localPlayerId.index}:${localPlayerId.generation}`
              ] ?? -1;
            pendingAuthoritative = { player: selfPlayer, bodies, ack };
          }
          break;
        }
        case "manipulation-changed": {
          const isMine = Boolean(
            localPlayerId &&
            msg.manipulatorPlayerId &&
            sameId(msg.manipulatorPlayerId, localPlayerId),
          );
          if (
            isMine &&
            pendingManipulationRequest?.requestId === msg.requestId
          ) {
            const req = pendingManipulationRequest;
            pendingManipulationRequest = null;
            const pose = motion?.pose();
            const dummyEngine = {
              dt: 1 / 60,
              bodies: {
                state: () => ({
                  id: msg.target,
                  position: pose?.position ?? { x: 0, y: 0, z: 0 },
                  rotation: { x: 0, y: 0, z: 0, w: 1 },
                  linearVelocity: { x: 0, y: 0, z: 0 },
                  angularVelocity: { x: 0, y: 0, z: 0 },
                  awake: true,
                }),
              },
              raycast: () => null,
            } as unknown as GameEngine;
            activeManipulation = {
              target: msg.target,
              authorityVersion: msg.authorityVersion,
              claimVersion: msg.claimVersion,
              state: createHostManipulationTarget(
                dummyEngine,
                msg.target,
                req.localAnchor,
                {
                  position: pose?.position ?? { x: 0, y: 0, z: 0 },
                  yaw,
                  lookYaw: yaw,
                  lookPitch: pitch,
                },
                req.holdDistance,
              ),
            };
            view.applyManipulationState(msg.target, true);
          } else if (
            msg.manipulatorPlayerId === null ||
            (activeManipulation &&
              sameId(activeManipulation.target, msg.target) &&
              !isMine)
          ) {
            if (
              activeManipulation &&
              sameId(activeManipulation.target, msg.target)
            ) {
              activeManipulation = null;
            }
            view.applyManipulationState(msg.target, false);
          }
          break;
        }
        case "manipulation-denied":
          if (pendingManipulationRequest?.requestId === msg.requestId) {
            pendingManipulationRequest = null;
          }
          break;
      }
    },
    stepTick(input: BundleSessionTickInput): string | null {
      if (!motion) return null;
      if (pendingAuthoritative) {
        const auth = pendingAuthoritative;
        pendingAuthoritative = undefined;
        pending = pending.filter((cmd) => cmd.sequence > auth.ack);
        const localStates = motion.reconcile(
          auth.player,
          auth.bodies,
          pending,
          auth.ack,
        );
        syncLocalStates(localStates, true);
      }

      if (input.turnYaw || input.turnPitch) {
        yaw = (yaw + (input.turnYaw ?? 0)) % TURN;
        pitch = clampPitch(pitch + (input.turnPitch ?? 0));
        view.setViewAngles(yaw, pitch);
      }

      const hit = motion.raycastInteractable(yaw, pitch);
      let hint: string | null = null;
      if (hit?.interaction === "use") {
        hint = "Press E to use";
      } else if (
        hit?.interaction === "grab" ||
        hit?.interaction === "manipulate"
      ) {
        hint = activeManipulation
          ? "Press F or Click to drop"
          : "Press F or Click to grab";
      }

      const command: BundleInputCommand = {
        type: "input",
        protocolVersion: PROTOCOL_VERSION,
        worldEpoch,
        sequence: ++sequence,
        clientTick: sequence,
        moveX: input.moveX,
        moveZ: input.moveZ,
        lookYaw: yaw,
        lookPitch: pitch,
        buttons: input.crouch ? 4 : 0,
        jumpCounter,
        interactCounter: 0,
        interactTarget: null,
        primaryCounter,
      };
      send(command);
      pending.push(command);
      if (pending.length > 120) pending.shift();
      const localStates = motion.step(command);
      syncLocalStates(localStates, false);

      const currentPose = motion.pose();
      view.updateAudio(currentPose.position);

      if (streetPortal) {
        if (
          !isWithinPortalRange(
            currentPose.position,
            streetPortal,
            streetPortal.thresholdRadius + 0.25,
          )
        ) {
          portalArmed = true;
        }
        if (
          portalArmed &&
          !portalPending &&
          isWithinPortalRange(
            currentPose.position,
            streetPortal,
            streetPortal.thresholdRadius,
          )
        ) {
          sendPortalEnter();
        } else if (
          !hint &&
          isWithinPortalRange(currentPose.position, streetPortal)
        ) {
          hint = `Press E to enter ${streetPortal.label}`;
        }
      }

      if (activeManipulation) {
        const dummyEngine = {
          dt: 1 / 60,
          raycast: () => null,
        } as unknown as GameEngine;
        stepHostManipulationTarget(dummyEngine, activeManipulation.state, {
          position: currentPose.position,
          yaw,
          lookYaw: yaw,
          lookPitch: pitch,
        });
        const chest = playerChest(currentPose.position);
        const dir = playerViewDirection(yaw, pitch);
        const targetPos = {
          x: chest.x + dir.x * activeManipulation.state.distance,
          y: chest.y + dir.y * activeManipulation.state.distance,
          z: chest.z + dir.z * activeManipulation.state.distance,
        };
        manipulationSequence = (manipulationSequence + 1) & 0xffff;
        send({
          type: "manipulation-state",
          worldEpoch,
          target: activeManipulation.target,
          authorityVersion: activeManipulation.authorityVersion,
          claimVersion: activeManipulation.claimVersion,
          stateSequence: manipulationSequence,
          targetPosition: targetPos,
          targetRotation: activeManipulation.state.targetRotation,
        });
      }
      return hint;
    },
    reset,
    dispose(): void {
      disposed = true;
      reset();
    },
  };
}
