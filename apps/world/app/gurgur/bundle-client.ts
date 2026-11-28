import type { BundleServerMessage } from "../../shared/gurgur/wire";
import { decodeWorldBundle } from "../../shared/gurgur/world";
import {
  TICK_MS,
  type PlayerIdentity,
  type ServerMessage,
} from "../../shared/protocol";
import type { RoomDefinition, RoomId } from "../../shared/rooms";
import { createBundleSession } from "./bundle-session";
import { createBundleView } from "./bundle-view";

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

export type BundleRoomContext = {
  root: HTMLElement;
  canvas: HTMLCanvasElement;
  signal: AbortSignal;
  room: RoomDefinition;
  revision: string;
  mapPath: string;
  identity: PlayerIdentity;
  spawn?: string;
  onTransition: (
    targetRoom: RoomId,
    identity?: { subject?: string; displayName?: string },
    spawn?: string,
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
  spawn,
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
  const keys = new Set<string>();

  const session = createBundleSession({
    bundle,
    view,
    send: (message) => {
      if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
    },
    onTransition,
    onRosterChange: (count) => {
      if (!session.ready()) return;
      statusEl.textContent = `In ${room.title} · ${count} ${count === 1 ? "player" : "players"}`;
    },
  });

  const resetSession = () => {
    session.reset();
    keys.clear();
    interactHint.hidden = true;
  };

  signal.addEventListener(
    "abort",
    () => {
      window.clearInterval(tickTimer);
      window.clearTimeout(reconnect);
      session.dispose();
      keys.clear();
      ws?.close();
      if (document.pointerLockElement === canvas) document.exitPointerLock();
      delete root.dataset.looking;
      interactHint.hidden = true;
      view.dispose();
    },
    { once: true },
  );

  const focus = () => {
    if (!session.ready()) return;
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
      session.lookDelta(e.movementX, e.movementY);
    },
    { signal },
  );

  canvas.addEventListener(
    "click",
    (event) => {
      if (document.pointerLockElement !== canvas) {
        focus();
        return;
      }
      if (event.button === 0 && ws?.readyState === WebSocket.OPEN) {
        session.triggerGrabOrManipulate();
      }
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
        if (ws?.readyState === WebSocket.OPEN) session.triggerUse();
        return;
      }
      if (e.code === "KeyF" && !e.repeat) {
        if (ws?.readyState === WebSocket.OPEN)
          session.triggerGrabOrManipulate();
        return;
      }
      if (
        !session.ready() ||
        !movementKeys.has(e.code) ||
        (document.activeElement !== canvas &&
          document.pointerLockElement !== canvas)
      )
        return;
      e.preventDefault();
      if (e.code === "Space" && !e.repeat) {
        session.bumpJump();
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

  let activeSpawn = spawn;

  function connect() {
    if (signal.aborted) return;
    statusEl.textContent = `Connecting to ${room.title}…`;
    const params = new URLSearchParams({
      room: room.id,
      revision,
    });
    if (activeSpawn) params.set("spawn", activeSpawn);
    const socket = new WebSocket(
      `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}/room?${params.toString()}`,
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
          ...(activeSpawn ? { spawn: activeSpawn } : {}),
        }),
      );
    });
    socket.addEventListener("message", (event) => {
      if (signal.aborted || ws !== socket || typeof event.data !== "string")
        return;
      const msg = JSON.parse(event.data) as ServerMessage | BundleServerMessage;
      if (msg.type === "welcome") activeSpawn = undefined;
      session.handleMessage(msg);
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
      !session.ready() ||
      ws?.readyState !== WebSocket.OPEN ||
      ws.bufferedAmount > 4096
    )
      return;
    const hint = session.stepTick({
      moveX: Number(keys.has("KeyD")) - Number(keys.has("KeyA")),
      moveZ: Number(keys.has("KeyW")) - Number(keys.has("KeyS")),
      turnYaw:
        (Number(keys.has("ArrowLeft")) - Number(keys.has("ArrowRight"))) *
        0.026,
      turnPitch:
        (Number(keys.has("ArrowUp")) - Number(keys.has("ArrowDown"))) * 0.026,
      crouch: keys.has("KeyC") || keys.has("ControlLeft"),
    });
    if (hint) {
      interactHint.hidden = false;
      interactHint.textContent = hint;
    } else {
      interactHint.hidden = true;
    }
  }, TICK_MS);

  connect();
}
