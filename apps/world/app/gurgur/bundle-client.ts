import { PROTOCOL_VERSION } from "../../shared/gurgur/config";
import {
  createHostManipulationTarget,
  grabDistanceFor,
  playerChest,
  playerViewDirection,
  stepHostManipulationTarget,
  type HostManipulationTarget,
} from "../../shared/gurgur/grab";
import type { GameEngine } from "../../shared/gurgur/engine-api";
import type {
  BundleInputCommand,
  NetworkBodyState,
  NetworkPlayerState,
  RuntimeId,
} from "../../shared/gurgur/types";
import type { BundleServerMessage } from "../../shared/gurgur/wire";
import { decodeWorldBundle } from "../../shared/gurgur/world";
import {
  TICK_MS,
  type PlayerIdentity,
  type ServerMessage,
} from "../../shared/protocol";
import type { RoomDefinition, RoomId } from "../../shared/rooms";
import { createBundleMotion, type BundleMotion } from "./bundle-motion";
import { createBundleView } from "./bundle-view";

const turn = Math.PI * 2;
const clampPitch = (n: number) => Math.max(-1.5, Math.min(1.5, n));

const movementKeys = new Set([
  "KeyW",
  "KeyA",
  "KeyS",
  "KeyD",
  "Space",
  "KeyC",
  "ControlLeft",
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
]);

function sameId(a: RuntimeId, b: RuntimeId): boolean {
  return a.index === b.index && a.generation === b.generation;
}

export type BundleRoomContext = {
  root: HTMLElement;
  canvas: HTMLCanvasElement;
  signal: AbortSignal;
  room: RoomDefinition;
  revision: string;
  mapPath: string;
  identity: PlayerIdentity;
  onTransition: (
    targetRoom: RoomId,
    identity?: { subject?: string; displayName?: string },
  ) => void;
};

export async function runBundleRoom({
  root,
  canvas,
  signal,
  room,
  revision,
  mapPath,
  identity,
  onTransition,
}: BundleRoomContext): Promise<void> {
  const statusEl = root.querySelector<HTMLElement>("#status")!;
  const enterButton = root.querySelector<HTMLButtonElement>("#enter")!;
  const controls = root.querySelector<HTMLElement>("#controls")!;
  const interactHint = root.querySelector<HTMLElement>("#interact-hint")!;

  statusEl.textContent = `Loading ${room.title}…`;
  const mapResponse = await fetch(mapPath, { signal });
  if (!mapResponse.ok) throw Error(`Could not load ${room.title}`);
  const bytes = await mapResponse.arrayBuffer();
  const bundle = decodeWorldBundle(bytes);
  if (bundle.mapRevision !== revision)
    throw Error(`${room.title} changed during loading; reload to join`);
  if (signal.aborted) return;

  const view = await createBundleView(canvas, bundle);
  if (signal.aborted) return view.dispose();

  root.dataset.mode = "fps";
  enterButton.disabled = false;
  controls.textContent =
    "Click canvas to look · WASD move · Space jump · C crouch · E use · F/Click grab · R respawn";

  let ws: WebSocket | undefined;
  let reconnect = 0;
  let tickTimer: number | undefined;
  let motion: BundleMotion | undefined;
  let worldEpoch = 1;
  let localPlayerId: RuntimeId | null = null;
  let yaw = bundle.playerSpawns[0]?.yaw ?? 0;
  let pitch = -0.18;
  let sequence = 0;
  let jumpCounter = 0;
  let interactCounter = 0;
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

  const roster = new Set<string>();
  const keys = new Set<string>();

  const updateStatus = () => {
    if (!motion) return;
    const count = roster.size;
    statusEl.textContent = `In ${room.title} · ${count} ${count === 1 ? "player" : "players"}`;
  };

  const resetSession = () => {
    motion?.dispose();
    motion = undefined;
    localPlayerId = null;
    pending = [];
    pendingAuthoritative = undefined;
    activeManipulation = null;
    pendingManipulationRequest = null;
    roster.clear();
    keys.clear();
    interactHint.hidden = true;
  };

  signal.addEventListener(
    "abort",
    () => {
      window.clearInterval(tickTimer);
      window.clearTimeout(reconnect);
      resetSession();
      ws?.close();
      if (document.pointerLockElement === canvas) document.exitPointerLock();
      delete root.dataset.looking;
      interactHint.hidden = true;
      view.dispose();
    },
    { once: true },
  );

  const focus = () => {
    if (!motion) return;
    canvas.focus();
    void view.unlockAudio().catch(() => {});
    void Promise.resolve(canvas.requestPointerLock?.()).catch(() => {});
  };
  enterButton.addEventListener("click", focus, { signal });

  const unlockAudio = () => {
    void view.unlockAudio().catch(() => {});
  };
  root.addEventListener("pointerdown", unlockAudio, { signal });

  document.addEventListener(
    "pointerlockchange",
    () => {
      if (document.pointerLockElement === canvas) root.dataset.looking = "";
      else {
        delete root.dataset.looking;
        keys.clear();
      }
    },
    { signal },
  );

  document.addEventListener(
    "mousemove",
    (e) => {
      if (document.pointerLockElement !== canvas) return;
      yaw = (yaw - e.movementX * 0.0025) % turn;
      pitch = clampPitch(pitch - e.movementY * 0.0025);
      view.setViewAngles(yaw, pitch);
    },
    { signal },
  );

  const triggerUse = () => {
    if (!motion || ws?.readyState !== WebSocket.OPEN) return;
    const hit = motion.raycastInteractable(yaw, pitch);
    const target =
      hit?.interaction === "use" ? hit.target : view.interactionTarget();
    interactCounter = (interactCounter + 1) >>> 0;
    if (target) {
      ws.send(
        JSON.stringify({
          type: "use-request",
          protocolVersion: PROTOCOL_VERSION,
          worldEpoch,
          requestId: ++requestCounter,
          target,
        }),
      );
    }
  };

  const triggerGrabOrManipulate = () => {
    if (!motion || ws?.readyState !== WebSocket.OPEN) return;
    if (activeManipulation) {
      ws.send(
        JSON.stringify({
          type: "manipulation-drop",
          protocolVersion: PROTOCOL_VERSION,
          worldEpoch,
          target: activeManipulation.target,
          authorityVersion: activeManipulation.authorityVersion,
          claimVersion: activeManipulation.claimVersion,
        }),
      );
      activeManipulation = null;
      view.applyManipulationState(motion.playerId, false);
      return;
    }
    const hit = motion.raycastInteractable(yaw, pitch);
    if (!hit) return;
    if (hit.interaction === "grab") {
      primaryCounter = (primaryCounter + 1) >>> 0;
      return;
    }
    if (hit.interaction === "manipulate") {
      const requestId = ++requestCounter;
      const bodyIndex = bundle.entities.findIndex((_, index) => index >= 0);
      const holdDistance =
        bodyIndex >= 0
          ? grabDistanceFor(bundle, bodyIndex)
          : Math.max(1.2, hit.distance);
      pendingManipulationRequest = {
        requestId,
        target: hit.target,
        authorityVersion: hit.authorityVersion,
        localAnchor: hit.localAnchor,
        holdDistance,
      };
      ws.send(
        JSON.stringify({
          type: "manipulation-request",
          protocolVersion: PROTOCOL_VERSION,
          worldEpoch,
          requestId,
          target: hit.target,
          authorityVersion: hit.authorityVersion,
          localAnchor: hit.localAnchor,
          holdDistance,
        }),
      );
    }
  };

  canvas.addEventListener(
    "click",
    (event) => {
      if (document.pointerLockElement !== canvas) {
        focus();
        return;
      }
      if (event.button === 0) triggerGrabOrManipulate();
    },
    { signal },
  );

  window.addEventListener(
    "keydown",
    (e) => {
      if (e.code === "KeyR" && !e.repeat && ws?.readyState === WebSocket.OPEN) {
        if (
          e
            .composedPath()
            .some(
              (target) =>
                target instanceof HTMLElement &&
                (target.isContentEditable ||
                  target.matches("input, textarea, select, [role=textbox]")),
            )
        )
          return;
        e.preventDefault();
        ws.send(JSON.stringify({ type: "respawn" }));
        return;
      }
      if (e.code === "KeyE" && !e.repeat) {
        triggerUse();
        return;
      }
      if (e.code === "KeyF" && !e.repeat) {
        triggerGrabOrManipulate();
        return;
      }
      if (
        !motion ||
        !movementKeys.has(e.code) ||
        (document.activeElement !== canvas &&
          document.pointerLockElement !== canvas)
      )
        return;
      e.preventDefault();
      if (e.code === "Space" && !e.repeat) {
        jumpCounter = (jumpCounter + 1) >>> 0;
      }
      keys.add(e.code);
    },
    { signal },
  );

  window.addEventListener(
    "keyup",
    (e) => {
      keys.delete(e.code);
    },
    { signal },
  );

  canvas.addEventListener("blur", () => keys.clear(), { signal });
  window.addEventListener("blur", () => keys.clear(), { signal });

  function connect() {
    if (signal.aborted) return;
    statusEl.textContent = `Connecting to ${room.title}…`;
    const socket = new WebSocket(
      `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}/room?room=${encodeURIComponent(room.id)}&revision=${encodeURIComponent(revision)}`,
    );
    ws = socket;
    socket.addEventListener("open", () => {
      socket.send(
        JSON.stringify({
          type: "hello",
          resumeToken: identity.resumeToken,
          ...(identity.subject ? { subject: identity.subject } : {}),
          ...(identity.displayName
            ? { displayName: identity.displayName }
            : {}),
        }),
      );
    });
    socket.addEventListener("message", (event) => {
      if (signal.aborted || ws !== socket || typeof event.data !== "string")
        return;
      const msg = JSON.parse(event.data) as ServerMessage | BundleServerMessage;
      switch (msg.type) {
        case "welcome":
          break;
        case "roster":
          msg.ids.forEach((id) => roster.add(id));
          updateStatus();
          break;
        case "joined":
          roster.add(msg.id);
          updateStatus();
          break;
        case "left":
          roster.delete(msg.id);
          updateStatus();
          break;
        case "room-transition":
          onTransition(msg.targetRoom, msg.identity);
          break;
        case "bundle-world": {
          worldEpoch = msg.worldEpoch;
          localPlayerId = msg.playerId;
          view.setWorld(msg);
          const selfPlayer = msg.states.find(
            (state): state is NetworkPlayerState =>
              state.kind === "player" && sameId(state.id, msg.playerId),
          );
          const bodyStates = msg.states.filter(
            (state): state is NetworkBodyState => state.kind === "body",
          );
          if (selfPlayer) {
            yaw = selfPlayer.yaw;
            view.setViewAngles(yaw, pitch);
            motion?.dispose();
            void createBundleMotion(bundle, selfPlayer, bodyStates).then(
              (created) => {
                if (signal.aborted || ws !== socket) return created.dispose();
                motion = created;
                updateStatus();
              },
            );
          }
          break;
        }
        case "bundle-lifecycle":
          view.applyLifecycle(msg);
          break;
        case "bundle-states": {
          view.applyNetworkStates(msg.states, msg.serverTick);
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
          const isMine =
            localPlayerId &&
            msg.manipulatorPlayerId &&
            sameId(msg.manipulatorPlayerId, localPlayerId);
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
            activeManipulation &&
            sameId(activeManipulation.target, msg.target) &&
            !isMine
          ) {
            activeManipulation = null;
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
    });
    socket.addEventListener("close", (event) => {
      if (signal.aborted || ws !== socket) return;
      resetSession();
      statusEl.textContent = "Disconnected. Rejoining…";
      if (event.code === 4002) {
        statusEl.textContent = "This seat moved to another tab.";
        return;
      }
      reconnect = window.setTimeout(connect, 1500);
    });
  }

  tickTimer = window.setInterval(() => {
    if (
      !motion ||
      ws?.readyState !== WebSocket.OPEN ||
      ws.bufferedAmount > 4096
    )
      return;
    if (pendingAuthoritative) {
      const auth = pendingAuthoritative;
      pendingAuthoritative = undefined;
      pending = pending.filter((cmd) => cmd.sequence > auth.ack);
      const localStates = motion.reconcile(auth.player, auth.bodies, pending);
      if (localStates.length) view.applyLocalStates(localStates, true);
    }

    const forward = Number(keys.has("KeyW")) - Number(keys.has("KeyS"));
    const strafe = Number(keys.has("KeyD")) - Number(keys.has("KeyA"));
    yaw =
      (yaw +
        (Number(keys.has("ArrowLeft")) - Number(keys.has("ArrowRight"))) *
          0.026) %
      turn;
    pitch = clampPitch(
      pitch +
        (Number(keys.has("ArrowUp")) - Number(keys.has("ArrowDown"))) * 0.026,
    );
    view.setViewAngles(yaw, pitch);

    const hit = motion.raycastInteractable(yaw, pitch);
    if (hit?.interaction === "use") {
      interactHint.hidden = false;
      interactHint.textContent = "Press E to use";
    } else if (
      hit?.interaction === "grab" ||
      hit?.interaction === "manipulate"
    ) {
      interactHint.hidden = false;
      interactHint.textContent = activeManipulation
        ? "Press F or Click to drop"
        : "Press F or Click to grab";
    } else {
      interactHint.hidden = true;
    }

    const crouch = keys.has("KeyC") || keys.has("ControlLeft");
    const command: BundleInputCommand = {
      type: "input",
      protocolVersion: PROTOCOL_VERSION,
      worldEpoch,
      sequence: ++sequence,
      clientTick: sequence,
      moveX: strafe,
      moveZ: forward,
      lookYaw: yaw,
      lookPitch: pitch,
      buttons: crouch ? 4 : 0,
      jumpCounter,
      interactCounter,
      interactTarget: hit?.interaction === "use" ? hit.target : null,
      primaryCounter,
    };
    ws.send(JSON.stringify(command));
    pending.push(command);
    if (pending.length > 120) pending.shift();
    const localStates = motion.step(command);
    if (localStates.length) view.applyLocalStates(localStates, false);

    const currentPose = motion.pose();
    view.updateAudio(currentPose.position);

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
      // Keep targetPosition bounded from player chest along look vector.
      const chest = playerChest(currentPose.position);
      const dir = playerViewDirection(yaw, pitch);
      const targetPos = {
        x: chest.x + dir.x * activeManipulation.state.distance,
        y: chest.y + dir.y * activeManipulation.state.distance,
        z: chest.z + dir.z * activeManipulation.state.distance,
      };
      manipulationSequence = (manipulationSequence + 1) & 0xffff;
      ws.send(
        JSON.stringify({
          type: "manipulation-state",
          worldEpoch,
          target: activeManipulation.target,
          authorityVersion: activeManipulation.authorityVersion,
          claimVersion: activeManipulation.claimVersion,
          stateSequence: manipulationSequence,
          targetPosition: targetPos,
          targetRotation: activeManipulation.state.targetRotation,
        }),
      );
    }
  }, TICK_MS);

  connect();
}
