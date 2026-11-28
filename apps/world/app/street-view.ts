import {
  getRoomPortals,
  isWithinPortalRange,
  resolveRoomSpawn,
  type RoomPortalDefinition,
  type RoomPortalId,
} from "../shared/portals";
import {
  TICK_MS,
  TICK_SECONDS,
  type InputCommand,
  type PlayerIdentity,
  type Pose,
  type ServerMessage,
} from "../shared/protocol";
import type { RoomDefinition, RoomId } from "../shared/rooms";
import { createSurfaceHud } from "./surface-hud";
import { STREET_KIOSK } from "../shared/surfaces";
import {
  findStreetPath,
  moveStreetAndSlide,
  STREET_BUILDINGS,
  STREET_PLAYER_PX,
  STREET_TILE_PX,
  STREET_TILES,
  type StreetNavPoint,
} from "../shared/street";

const ZOOM = 3;
const DEADZONE_PX = 100 / ZOOM;
const CAMERA_LERP_FACTOR = 0.1;
const TURN = Math.PI * 2;

const MOVEMENT_KEYS = new Set([
  "KeyW",
  "KeyA",
  "KeyS",
  "KeyD",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
]);

export type StreetRoomContext = {
  root: HTMLElement;
  canvas: HTMLCanvasElement;
  signal: AbortSignal;
  room: RoomDefinition;
  revision: string;
  identity: PlayerIdentity;
  spawn?: string;
  onTransition: (
    targetRoom: RoomId,
    identity?: { subject?: string; displayName?: string },
    spawn?: string,
  ) => void;
};

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.addEventListener("load", () => resolve(img), { once: true });
    img.addEventListener("error", () => resolve(null), { once: true });
    img.src = src;
  });
}

function applyPredictedCommand(pose: Pose, cmd: InputCommand): Pose {
  const moved = moveStreetAndSlide(pose, cmd, TICK_SECONDS);
  return {
    ...pose,
    x: moved.x,
    z: moved.z,
    yaw: cmd.yaw,
    pitch: cmd.pitch,
    ack: cmd.seq,
    velocityX: moved.vx,
    velocityZ: moved.vz,
    jumpHeld: cmd.jump,
  };
}

export async function runStreetRoom({
  root,
  canvas,
  signal,
  room,
  revision,
  identity,
  spawn,
  onTransition,
}: StreetRoomContext): Promise<void> {
  const statusEl = root.querySelector<HTMLElement>("#status")!;
  const enterButton = root.querySelector<HTMLButtonElement>("#enter")!;
  const controlsEl = root.querySelector<HTMLElement>("#controls")!;
  const interactHint = root.querySelector<HTMLElement>("#interact-hint");

  root.dataset.mode = "street";
  enterButton.disabled = true;
  controlsEl.textContent =
    "WASD/Arrows move · Click to walk or enter doors · E enter door · R respawn";
  statusEl.textContent = `Loading ${room.title}…`;

  const layer = document.createElement("canvas");
  layer.className = "world-street-layer";
  layer.tabIndex = 0;
  layer.setAttribute("aria-label", room.title);
  layer.setAttribute("aria-describedby", "controls");
  canvas.hidden = true;
  canvas.after(layer);

  const ctx = layer.getContext("2d");
  if (!ctx) {
    layer.remove();
    canvas.hidden = false;
    throw new Error("Could not initialize 2D street canvas");
  }

  const [atlasImg, playerImg] = await Promise.all([
    loadImage("/street/atlas.png"),
    loadImage("/street/player.png"),
  ]);
  if (signal.aborted) {
    layer.remove();
    canvas.hidden = false;
    return;
  }

  const portals = getRoomPortals("street");
  const surfaceHud = createSurfaceHud(root, signal);
  const keys = new Set<string>();
  const roster = new Map<string, string>();
  const samples: Array<{ at: number; players: Pose[] }> = [];
  let pending: InputCommand[] = [];
  let ws: WebSocket | undefined;
  let me = "";
  let seq = 0;
  let reconnectTimer = 0;
  let tickTimer = 0;
  let frameId = 0;
  let activeSpawn = spawn;

  let predicted: Pose | undefined;
  let correction: Pose | undefined;
  let pathQueue: StreetNavPoint[] = [];
  let targetPortal: RoomPortalDefinition | undefined;
  let openingKiosk = false;
  let hoveredPortalId: RoomPortalId | undefined;
  let hoveredKiosk = false;
  let transitionSent = false;
  let transitionTimer = 0;
  const armedPortals = new Set<RoomPortalId>();

  function clearTransitionPending() {
    window.clearTimeout(transitionTimer);
    transitionTimer = 0;
    transitionSent = false;
  }

  const camera = { x: 0, y: 0, initialized: false };

  function syncArmedPortals(pose: Pose) {
    for (const portal of portals) {
      const dist = Math.hypot(
        pose.x - portal.position.x,
        pose.z - portal.position.z,
      );
      if (dist > portal.thresholdRadius + 0.2) {
        armedPortals.add(portal.id);
      }
    }
  }

  function nearestPortal(pose: Pose): RoomPortalDefinition | undefined {
    let best: RoomPortalDefinition | undefined;
    let bestDist = Infinity;
    for (const portal of portals) {
      if (!isWithinPortalRange(pose, portal)) continue;
      const dist = Math.hypot(
        pose.x - portal.position.x,
        pose.z - portal.position.z,
      );
      if (dist < bestDist) {
        bestDist = dist;
        best = portal;
      }
    }
    return best;
  }

  function sendPortalEnter(portal: RoomPortalDefinition) {
    if (transitionSent || ws?.readyState !== WebSocket.OPEN) return;
    transitionSent = true;
    window.clearTimeout(transitionTimer);
    transitionTimer = window.setTimeout(() => {
      transitionTimer = 0;
      transitionSent = false;
    }, 2000);
    pathQueue = [];
    targetPortal = undefined;
    ws.send(
      JSON.stringify({
        type: "portal-enter",
        portalId: portal.id,
        targetRoom: portal.targetRoom,
      }),
    );
  }

  function updateStatus() {
    if (!predicted) return;
    const count = Math.max(1, roster.size);
    const value = `In ${room.title} · ${count} ${count === 1 ? "player" : "players"}`;
    if (statusEl.textContent !== value) statusEl.textContent = value;
  }

  function screenToWorld(
    clientX: number,
    clientY: number,
  ): StreetNavPoint | null {
    const rect = layer.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const cssX = clientX - rect.left;
    const cssY = clientY - rect.top;
    const worldPxX = (cssX - rect.width / 2) / ZOOM + camera.x;
    const worldPxY = (cssY - rect.height / 2) / ZOOM + camera.y;
    return {
      x: worldPxX / STREET_TILE_PX,
      z: worldPxY / STREET_TILE_PX,
    };
  }

  function portalAtWorld(
    point: StreetNavPoint,
  ): RoomPortalDefinition | undefined {
    for (const portal of portals) {
      if (
        Math.abs(point.x - portal.position.x) <= 0.75 &&
        Math.abs(point.z - portal.position.z) <= 0.85
      ) {
        return portal;
      }
    }
    return undefined;
  }

  function isKioskAtWorld(point: StreetNavPoint): boolean {
    return (
      Math.abs(point.x - STREET_KIOSK.pos.x) <= 0.7 &&
      Math.abs(point.z - STREET_KIOSK.pos.z) <= 0.7
    );
  }

  function isNearKiosk(pose: { x: number; z: number }): boolean {
    return (
      Math.hypot(pose.x - STREET_KIOSK.pos.x, pose.z - STREET_KIOSK.pos.z) <=
      2.0
    );
  }

  function resetConnectionState() {
    me = "";
    seq = 0;
    predicted = undefined;
    correction = undefined;
    pending = [];
    roster.clear();
    samples.length = 0;
    pathQueue = [];
    targetPortal = undefined;
    clearTransitionPending();
    armedPortals.clear();
    if (interactHint) interactHint.hidden = true;
  }

  signal.addEventListener(
    "abort",
    () => {
      window.clearInterval(tickTimer);
      window.clearTimeout(reconnectTimer);
      cancelAnimationFrame(frameId);
      resetConnectionState();
      ws?.close();
      layer.remove();
      canvas.hidden = false;
    },
    { once: true },
  );

  layer.addEventListener(
    "pointermove",
    (event) => {
      const point = screenToWorld(event.clientX, event.clientY);
      const portal = point ? portalAtWorld(point) : undefined;
      hoveredPortalId = portal?.id;
      hoveredKiosk = !portal && point ? isKioskAtWorld(point) : false;
      layer.style.cursor = portal || hoveredKiosk ? "pointer" : "default";
    },
    { signal },
  );

  layer.addEventListener(
    "click",
    (event) => {
      layer.focus();
      if (!predicted || transitionSent) return;
      const point = screenToWorld(event.clientX, event.clientY);
      if (!point) return;
      const portal = portalAtWorld(point);
      if (portal) {
        openingKiosk = false;
        if (
          isWithinPortalRange(predicted, portal, portal.thresholdRadius + 0.35)
        ) {
          sendPortalEnter(portal);
          return;
        }
        const path = findStreetPath(predicted, portal.position);
        if (path) {
          pathQueue = path;
          targetPortal = portal;
          return;
        }
      }
      if (isKioskAtWorld(point)) {
        targetPortal = undefined;
        if (isNearKiosk(predicted)) {
          openingKiosk = false;
          void surfaceHud.open(STREET_KIOSK.id);
          return;
        }
        const path = findStreetPath(predicted, STREET_KIOSK.stand);
        if (path) {
          pathQueue = path;
          openingKiosk = true;
          return;
        }
      }
      openingKiosk = false;
      targetPortal = undefined;
      const path = findStreetPath(predicted, point);
      if (path) pathQueue = path;
    },
    { signal },
  );

  window.addEventListener(
    "keydown",
    (event) => {
      if (
        event
          .composedPath()
          .some(
            (target) =>
              target instanceof HTMLElement &&
              (target.isContentEditable ||
                target.matches("input, textarea, select, [role=textbox]")),
          )
      ) {
        return;
      }
      if (event.code === "KeyR" && !event.repeat && predicted) {
        if (ws?.readyState === WebSocket.OPEN) {
          event.preventDefault();
          pathQueue = [];
          targetPortal = undefined;
          clearTransitionPending();
          ws.send(JSON.stringify({ type: "respawn" }));
        }
        return;
      }
      if (event.code === "KeyE" && !event.repeat && predicted) {
        const portal = nearestPortal(predicted);
        if (portal) {
          event.preventDefault();
          sendPortalEnter(portal);
          return;
        }
        if (isNearKiosk(predicted)) {
          event.preventDefault();
          void surfaceHud.open(STREET_KIOSK.id);
        }
        return;
      }
      if (event.key === "Escape" && surfaceHud.isOpen()) {
        surfaceHud.close();
        return;
      }
      if (!MOVEMENT_KEYS.has(event.code)) return;
      if (
        document.activeElement !== layer &&
        document.activeElement !== document.body &&
        document.activeElement !== null
      ) {
        return;
      }
      event.preventDefault();
      pathQueue = [];
      targetPortal = undefined;
      keys.add(event.code);
    },
    { signal },
  );

  window.addEventListener(
    "keyup",
    (event) => {
      keys.delete(event.code);
    },
    { signal },
  );

  layer.addEventListener("blur", () => keys.clear(), { signal });
  window.addEventListener("blur", () => keys.clear(), { signal });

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
      if (signal.aborted || ws !== socket || typeof event.data !== "string") {
        return;
      }
      const message = JSON.parse(event.data) as ServerMessage;
      switch (message.type) {
        case "welcome":
          me = message.id;
          activeSpawn = undefined;
          break;
        case "room-transition":
          clearTransitionPending();
          onTransition(message.targetRoom, message.identity, message.spawn);
          break;
        case "roster":
          roster.clear();
          if (message.players) {
            for (const p of message.players) {
              roster.set(p.id, p.displayName ?? p.id.slice(0, 6));
            }
          } else {
            for (const id of message.ids) {
              roster.set(id, id.slice(0, 6));
            }
          }
          updateStatus();
          break;
        case "joined":
          roster.set(message.id, message.displayName ?? message.id.slice(0, 6));
          updateStatus();
          break;
        case "left":
          roster.delete(message.id);
          updateStatus();
          break;
        case "respawn": {
          const { pose } = message;
          if (pose.id === me) {
            pending = [];
            pathQueue = [];
            targetPortal = undefined;
            clearTransitionPending();
            predicted = { ...pose };
            correction = undefined;
            syncArmedPortals(predicted);
          } else {
            for (const sample of samples) {
              sample.players = sample.players.map((p) =>
                p.id === pose.id ? pose : p,
              );
            }
          }
          break;
        }
        case "motion": {
          const self = message.players.find((p) => p.id === me);
          if (!self) break;
          samples.push({ at: performance.now(), players: message.players });
          if (samples.length > 8) samples.shift();
          correction = self;
          if (!predicted) {
            predicted = { ...self };
            camera.x = predicted.x * STREET_TILE_PX;
            camera.y = predicted.z * STREET_TILE_PX;
            camera.initialized = true;
            syncArmedPortals(predicted);
            updateStatus();
          }
          break;
        }
      }
    });
    socket.addEventListener("close", (event) => {
      if (signal.aborted || ws !== socket) return;
      resetConnectionState();
      statusEl.textContent = "Disconnected. Rejoining…";
      if (event.code === 4002) {
        statusEl.textContent = "This seat moved to another tab.";
        return;
      }
      reconnectTimer = window.setTimeout(connect, 1500);
    });
  }

  tickTimer = window.setInterval(() => {
    if (
      !predicted ||
      ws?.readyState !== WebSocket.OPEN ||
      ws.bufferedAmount > 4096
    ) {
      return;
    }

    if (correction) {
      const auth = correction;
      correction = undefined;
      pending = pending.filter((cmd) => cmd.seq > auth.ack);
      let reconciled: Pose = { ...auth };
      for (const cmd of pending) {
        reconciled = applyPredictedCommand(reconciled, cmd);
      }
      const drift = Math.hypot(
        reconciled.x - predicted.x,
        reconciled.z - predicted.z,
      );
      if (drift > 0.04 || pending.length === 0) {
        predicted = reconciled;
      }
    }

    let dx =
      Number(keys.has("KeyD") || keys.has("ArrowRight")) -
      Number(keys.has("KeyA") || keys.has("ArrowLeft"));
    let dz =
      Number(keys.has("KeyS") || keys.has("ArrowDown")) -
      Number(keys.has("KeyW") || keys.has("ArrowUp"));

    if (dx === 0 && dz === 0 && pathQueue.length > 0) {
      const waypoint = pathQueue[0]!;
      const wx = waypoint.x - predicted.x;
      const wz = waypoint.z - predicted.z;
      const dist = Math.hypot(wx, wz);
      if (dist < 0.14) {
        pathQueue.shift();
        if (pathQueue.length === 0 && targetPortal) {
          sendPortalEnter(targetPortal);
        } else if (pathQueue.length === 0 && openingKiosk) {
          openingKiosk = false;
          void surfaceHud.open(STREET_KIOSK.id);
        }
      } else {
        dx = wx / dist;
        dz = wz / dist;
      }
    }

    let forward = 0;
    let yaw = predicted.yaw;
    if (dx !== 0 || dz !== 0) {
      const len = Math.hypot(dx, dz);
      const nx = dx / len;
      const nz = dz / len;
      forward = Math.min(1, len);
      yaw = Math.atan2(-nx, -nz) % TURN;
    }

    const input: InputCommand = {
      seq: ++seq,
      forward,
      strafe: 0,
      jump: false,
      yaw,
      pitch: 0,
    };
    ws.send(JSON.stringify(input));
    pending.push(input);
    if (pending.length > 120) pending.shift();
    predicted = applyPredictedCommand(predicted, input);

    syncArmedPortals(predicted);
    const nearby = nearestPortal(predicted);
    if (interactHint) {
      if (nearby) {
        interactHint.hidden = false;
        interactHint.textContent = `Press E to enter ${nearby.label}`;
      } else if (isNearKiosk(predicted)) {
        interactHint.hidden = false;
        interactHint.textContent = `Press E to inspect ${STREET_KIOSK.title}`;
      } else {
        interactHint.hidden = true;
      }
    }
    if (!transitionSent) {
      for (const portal of portals) {
        if (!armedPortals.has(portal.id)) continue;
        if (isWithinPortalRange(predicted, portal, portal.thresholdRadius)) {
          sendPortalEnter(portal);
          break;
        }
      }
    }
  }, TICK_MS);

  function drawTile(
    kind: string,
    px: number,
    py: number,
    col: number,
    row: number,
    building?: string,
    portalId?: RoomPortalId,
  ) {
    const s = STREET_TILE_PX;
    if (kind === "sky") return;

    if (atlasImg) {
      let sx = 32;
      let sy = 0;
      if (kind === "wall" || kind === "facade") {
        sx = 0;
        sy = 0;
      } else if (kind === "planter" || kind === "lamp") {
        sx = 0;
        sy = 32;
      } else if (kind === "sidewalk" || kind === "door") {
        sx = 32;
        sy = 0;
      }
      if (kind !== "road" && kind !== "crosswalk") {
        ctx!.drawImage(atlasImg, sx, sy, s, s, px, py, s, s);
      }
    } else {
      ctx!.fillStyle =
        kind === "wall" || kind === "facade"
          ? "#5a4a3f"
          : kind === "planter"
            ? "#3f704d"
            : "#b8ab96";
      ctx!.fillRect(px, py, s, s);
    }

    if (kind === "facade" || kind === "wall") {
      if (building === "hall") {
        ctx!.fillStyle =
          kind === "wall"
            ? "rgba(138, 63, 43, 0.78)"
            : "rgba(94, 42, 31, 0.85)";
        ctx!.fillRect(px, py, s, s);
      } else if (building === "systems-garden") {
        ctx!.fillStyle =
          kind === "wall" ? "rgba(49, 98, 79, 0.78)" : "rgba(36, 71, 58, 0.85)";
        ctx!.fillRect(px, py, s, s);
      } else {
        ctx!.fillStyle = "rgba(42, 56, 48, 0.55)";
        ctx!.fillRect(px, py, s, s);
      }
      if (kind === "wall" && building) {
        ctx!.fillStyle = "rgba(255, 240, 200, 0.16)";
        ctx!.fillRect(px, py, s, 3);
      }
    } else if (kind === "road") {
      ctx!.fillStyle = "#30343b";
      ctx!.fillRect(px, py, s, s);
      if (row === 10 && col % 2 === 0) {
        ctx!.fillStyle = "#e6c45c";
        ctx!.fillRect(px + 6, py + s / 2 - 2, s - 12, 4);
      }
      if (row === 8) {
        ctx!.fillStyle = "#5c626e";
        ctx!.fillRect(px, py, s, 2);
      }
      if (row === 12) {
        ctx!.fillStyle = "#5c626e";
        ctx!.fillRect(px, py + s - 2, s, 2);
      }
    } else if (kind === "crosswalk") {
      ctx!.fillStyle = "#30343b";
      ctx!.fillRect(px, py, s, s);
      ctx!.fillStyle = "#ece9df";
      ctx!.fillRect(px + 4, py + 4, s - 8, 8);
      ctx!.fillRect(px + 4, py + 20, s - 8, 8);
    } else if (kind === "planter") {
      ctx!.fillStyle = "rgba(46, 125, 68, 0.72)";
      ctx!.fillRect(px + 4, py + 4, s - 8, s - 8);
      ctx!.fillStyle = "#62b56f";
      ctx!.fillRect(px + 8, py + 8, s - 16, s - 16);
    } else if (kind === "lamp") {
      ctx!.fillStyle = "#2b2f36";
      ctx!.fillRect(px + 12, py + 12, 8, 8);
      ctx!.fillStyle = "#ffdf7a";
      ctx!.beginPath();
      ctx!.arc(px + 16, py + 16, 6, 0, Math.PI * 2);
      ctx!.fill();
    } else if (kind === "door") {
      const hovered = portalId !== undefined && portalId === hoveredPortalId;
      ctx!.fillStyle = building === "hall" ? "#472118" : "#1b362b";
      ctx!.fillRect(px + 2, py, s - 4, s - 2);
      ctx!.fillStyle = hovered ? "#ffd778" : "#d99b43";
      ctx!.fillRect(px + 4, py + 2, s - 8, s - 8);
      ctx!.fillStyle = hovered ? "#fff4c9" : "#2b1d14";
      ctx!.fillRect(px + 7, py + 5, s - 14, s - 12);
    }
  }

  function drawPlayer(
    x: number,
    z: number,
    yaw: number,
    label: string,
    isSelf: boolean,
  ) {
    const px = x * STREET_TILE_PX;
    const py = z * STREET_TILE_PX;

    ctx!.fillStyle = "rgba(0, 0, 0, 0.28)";
    ctx!.beginPath();
    ctx!.ellipse(px, py + 9, 9, 4, 0, 0, Math.PI * 2);
    ctx!.fill();

    if (playerImg) {
      ctx!.save();
      ctx!.translate(px, py);
      if (Math.sin(yaw) > 0.25) ctx!.scale(-1, 1);
      ctx!.drawImage(
        playerImg,
        -STREET_PLAYER_PX / 2,
        -STREET_PLAYER_PX / 2,
        STREET_PLAYER_PX,
        STREET_PLAYER_PX,
      );
      ctx!.restore();
    } else {
      ctx!.fillStyle = isSelf ? "#ffd166" : "#70d6ff";
      ctx!.fillRect(
        px - STREET_PLAYER_PX / 2,
        py - STREET_PLAYER_PX / 2,
        STREET_PLAYER_PX,
        STREET_PLAYER_PX,
      );
    }

    if (label) {
      ctx!.font = "bold 7px monospace";
      ctx!.textAlign = "center";
      ctx!.textBaseline = "bottom";
      ctx!.fillStyle = "rgba(18, 14, 12, 0.72)";
      const width = Math.max(20, ctx!.measureText(label).width + 6);
      ctx!.fillRect(px - width / 2, py - STREET_PLAYER_PX / 2 - 11, width, 10);
      ctx!.fillStyle = isSelf ? "#fff3c4" : "#ffffff";
      ctx!.fillText(label, px, py - STREET_PLAYER_PX / 2 - 2);
    }
  }

  function paint() {
    if (signal.aborted) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, layer.clientWidth);
    const height = Math.max(1, layer.clientHeight);
    if (
      layer.width !== Math.floor(width * dpr) ||
      layer.height !== Math.floor(height * dpr)
    ) {
      layer.width = Math.floor(width * dpr);
      layer.height = Math.floor(height * dpr);
    }

    ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx!.imageSmoothingEnabled = false;
    ctx!.fillStyle = "#87CEEB";
    ctx!.fillRect(0, 0, width, height);

    if (predicted) {
      const px = predicted.x * STREET_TILE_PX;
      const py = predicted.z * STREET_TILE_PX;
      if (!camera.initialized) {
        camera.x = px;
        camera.y = py;
        camera.initialized = true;
      }
      let targetX = camera.x;
      let targetY = camera.y;
      if (px < camera.x - DEADZONE_PX / 2) targetX = px + DEADZONE_PX / 2;
      else if (px > camera.x + DEADZONE_PX / 2) targetX = px - DEADZONE_PX / 2;
      if (py < camera.y - DEADZONE_PX / 2) targetY = py + DEADZONE_PX / 2;
      else if (py > camera.y + DEADZONE_PX / 2) targetY = py - DEADZONE_PX / 2;
      camera.x += (targetX - camera.x) * CAMERA_LERP_FACTOR;
      camera.y += (targetY - camera.y) * CAMERA_LERP_FACTOR;

      ctx!.save();
      ctx!.translate(
        Math.round(width / 2 - camera.x * ZOOM),
        Math.round(height / 2 - camera.y * ZOOM),
      );
      ctx!.scale(ZOOM, ZOOM);

      for (const tile of STREET_TILES) {
        drawTile(
          tile.kind,
          (tile.x - 0.5) * STREET_TILE_PX,
          (tile.z - 0.5) * STREET_TILE_PX,
          tile.col,
          tile.row,
          tile.building,
          tile.portalId,
        );
      }

      for (const building of STREET_BUILDINGS) {
        const cx = building.doorX * STREET_TILE_PX;
        const cy = (building.minZ + 1.2) * STREET_TILE_PX;
        ctx!.font = "bold 9px monospace";
        ctx!.textAlign = "center";
        ctx!.textBaseline = "middle";
        const textWidth = ctx!.measureText(building.name.toUpperCase()).width;
        ctx!.fillStyle = "rgba(24, 18, 14, 0.85)";
        ctx!.fillRect(cx - textWidth / 2 - 6, cy - 8, textWidth + 12, 16);
        ctx!.strokeStyle = building.trimColor;
        ctx!.lineWidth = 1;
        ctx!.strokeRect(cx - textWidth / 2 - 6, cy - 8, textWidth + 12, 16);
        ctx!.fillStyle = "#fff8ea";
        ctx!.fillText(building.name.toUpperCase(), cx, cy);
      }

      const kx = STREET_KIOSK.pos.x * STREET_TILE_PX;
      const ky = STREET_KIOSK.pos.z * STREET_TILE_PX;
      ctx!.fillStyle = hoveredKiosk ? "#4f321e" : "#342114";
      ctx!.fillRect(kx - 13, ky - 11, 26, 22);
      ctx!.strokeStyle = hoveredKiosk ? "#ffd778" : "#d99b43";
      ctx!.lineWidth = 1.5;
      ctx!.strokeRect(kx - 13, ky - 11, 26, 22);
      ctx!.fillStyle = "#f2dfb8";
      ctx!.font = "bold 7px monospace";
      ctx!.textAlign = "center";
      ctx!.textBaseline = "middle";
      ctx!.fillText("4ORM", kx, ky);

      if (pathQueue.length > 0) {
        const dest = pathQueue[pathQueue.length - 1]!;
        ctx!.strokeStyle = "rgba(255, 226, 122, 0.9)";
        ctx!.lineWidth = 1.5;
        ctx!.beginPath();
        ctx!.arc(
          dest.x * STREET_TILE_PX,
          dest.z * STREET_TILE_PX,
          6,
          0,
          Math.PI * 2,
        );
        ctx!.stroke();
      }

      const targetTime = performance.now() - 110;
      const later = samples.findIndex((sample) => sample.at >= targetTime);
      const a =
        samples[Math.max(0, later === -1 ? samples.length - 1 : later - 1)];
      const b = samples[later] ?? a;
      const weight =
        a && b && b.at > a.at
          ? Math.max(0, Math.min(1, (targetTime - a.at) / (b.at - a.at)))
          : 0;

      for (const remote of b?.players ?? []) {
        if (remote.id === me || !roster.has(remote.id)) continue;
        const older = a?.players.find((o) => o.id === remote.id);
        const rx = older ? older.x + (remote.x - older.x) * weight : remote.x;
        const rz = older ? older.z + (remote.z - older.z) * weight : remote.z;
        drawPlayer(
          rx,
          rz,
          remote.yaw,
          roster.get(remote.id) ?? remote.id.slice(0, 6),
          false,
        );
      }

      const selfLabel =
        identity.displayName ?? roster.get(me) ?? (me ? me.slice(0, 6) : "You");
      drawPlayer(predicted.x, predicted.z, predicted.yaw, selfLabel, true);

      ctx!.restore();
    }

    frameId = requestAnimationFrame(paint);
  }

  // Seed initial pose immediately if connection takes a frame
  const fallbackSpawn = resolveRoomSpawn("street", spawn);
  camera.x = fallbackSpawn.x * STREET_TILE_PX;
  camera.y = fallbackSpawn.z * STREET_TILE_PX;
  camera.initialized = true;

  frameId = requestAnimationFrame(paint);
  connect();
}
