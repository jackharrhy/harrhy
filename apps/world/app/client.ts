import {
  BALL_RADIUS,
  TABLE_HALF_LENGTH,
  TABLE_HALF_WIDTH,
  canPlaceCueAt,
} from "@harrhy/pool";
import { FELT_Y } from "@harrhy/pool/table";
import { tableStand } from "../shared/table-placement";
import { squareAt } from "./chess-model";
import {
  chessBot,
  type ChessState,
  type ChessCommand,
} from "../shared/chess-wire";
import { createWorldShotPrediction } from "./pool-prediction";
import { observePoolRolling } from "./pool-rolling";
import { createPoolAudio } from "@harrhy/pool/audio";
import { createPoolInterpolation } from "../shared/pool-interpolation";
import { CueDrag } from "@harrhy/pool/cue-drag";
import type { PoolCommand, PoolState } from "../shared/pool-wire";
import { AudioEventGate, consumeHeard } from "./audio-mix.ts";
import { listenerPose, poolWorldPoint } from "./audio-listener.ts";
import { createChessHud } from "./chess-hud.ts";
import type { LocalPlacement } from "./table-presence.ts";
import { createWorldNavigation, type NavPoint } from "../shared/navigation";
import { loadBspCollision } from "../shared/bsp-collision";
import { createMotion } from "../shared/motion";
import {
  getPortal,
  getRoomPortals,
  isWithinPortalRange,
  normalizeSpawnName,
  type RoomPortalDefinition,
} from "../shared/portals";
import type { WorldPropState } from "../shared/props";
import {
  getRoom,
  resolveClientRoomId,
  resolveRoomId,
  type RoomId,
} from "../shared/rooms";
import {
  TICK_MS,
  type InputCommand,
  type MapReady,
  type PlayerIdentity,
  type Pose,
  type ServerMessage,
} from "../shared/protocol";
import { runBundleRoom } from "./gurgur/bundle-client";
import { isWvParityRenderer } from "./wv-parity-config";
import { createWorldRadioController } from "./radio/radio-hud";
import { createAuthorDock } from "./author-dock";
import { createSurfaceHud } from "./surface-hud";
import {
  getAuthoredSurface,
  nearestSurfaceInRange,
  type AuthoredSurface,
  type HallSurfaceId,
} from "../shared/surfaces";

const movementKeys = new Set([
  "KeyW",
  "KeyA",
  "KeyS",
  "KeyD",
  "Space",
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
]);
const turn = Math.PI * 2;
const clampPitch = (n: number) => Math.max(-1.5, Math.min(1.5, n));
function clampPoolPoint(point: { x: number; z: number }) {
  const xLimit = TABLE_HALF_WIDTH - BALL_RADIUS;
  const zLimit = TABLE_HALF_LENGTH - BALL_RADIUS;
  return {
    x: Math.max(-xLimit, Math.min(xLimit, point.x)),
    z: Math.max(-zLimit, Math.min(zLimit, point.z)),
  };
}

function noop() {}

function loadIdentity(): PlayerIdentity {
  const raw = sessionStorage.getItem("world-room-identity");
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Partial<PlayerIdentity>;
      if (typeof parsed.resumeToken === "string" && parsed.resumeToken) {
        return {
          resumeToken: parsed.resumeToken,
          ...(typeof parsed.subject === "string" && parsed.subject
            ? { subject: parsed.subject }
            : {}),
          ...(typeof parsed.displayName === "string" && parsed.displayName
            ? { displayName: parsed.displayName }
            : {}),
        };
      }
    } catch {
      // Ignore malformed stored identity and fall back.
    }
  }
  const resumeToken =
    sessionStorage.getItem("world-room-resume") ?? crypto.randomUUID();
  const identity: PlayerIdentity = { resumeToken };
  sessionStorage.setItem("world-room-resume", resumeToken);
  sessionStorage.setItem("world-room-identity", JSON.stringify(identity));
  return identity;
}

function saveIdentity(identity: PlayerIdentity): void {
  sessionStorage.setItem("world-room-resume", identity.resumeToken);
  sessionStorage.setItem("world-room-identity", JSON.stringify(identity));
}

function roomFromLocation(root: HTMLElement): RoomId {
  return resolveClientRoomId(
    location.pathname,
    location.search,
    root.dataset.room,
  );
}

export function mount(canvas: HTMLCanvasElement, lifetime: AbortSignal) {
  const root = canvas.closest<HTMLElement>("#hall")!;
  const hallStatus = root.querySelector<HTMLElement>("#status")!;
  const enterButton = root.querySelector<HTMLButtonElement>("#enter")!;
  const controls = root.querySelector<HTMLElement>("#controls")!;
  const roomStub = root.querySelector<HTMLElement>("#room-stub");
  const roomStubTitle = root.querySelector<HTMLElement>("#room-stub-title");
  const roomStubMessage = root.querySelector<HTMLElement>("#room-stub-message");
  const interactHint = root.querySelector<HTMLElement>("#interact-hint");
  const contextAction =
    root.querySelector<HTMLButtonElement>("#context-action");
  const hudMenuToggle =
    root.querySelector<HTMLButtonElement>("#hud-menu-toggle");
  const hudMenuDrawer = root.querySelector<HTMLElement>("#hud-menu-drawer");
  const hudRadioOpen = root.querySelector<HTMLButtonElement>("#hud-radio-open");
  const hudAuthorToggle =
    root.querySelector<HTMLButtonElement>("#hud-author-toggle");
  const hudRespawn = root.querySelector<HTMLButtonElement>("#hud-respawn");
  const poolControls = root.querySelector<HTMLElement>("#pool-controls")!;
  const poolStatus = root.querySelector<HTMLElement>("#pool-status")!;
  const poolAction = root.querySelector<HTMLElement>("#pool-shot-controls")!;
  const poolJoin = root.querySelector<HTMLButtonElement>("#pool-join")!;
  const poolBot = root.querySelector<HTMLButtonElement>("#pool-bot")!;
  const poolWatch = root.querySelector<HTMLButtonElement>("#pool-watch")!;
  const poolWatchExit =
    root.querySelector<HTMLButtonElement>("#pool-watch-exit")!;
  const poolSound = root.querySelector<HTMLButtonElement>("#pool-sound")!;
  const poolLeave = root.querySelector<HTMLButtonElement>("#pool-leave")!;
  const poolRematch = root.querySelector<HTMLButtonElement>("#pool-rematch")!;
  const poolAim = root.querySelector<HTMLInputElement>("#pool-aim")!;
  const angle = () => (Number(poolAim.value) * Math.PI) / 180;
  const poolPower = root.querySelector<HTMLInputElement>("#pool-power")!;
  const poolShoot = root.querySelector<HTMLButtonElement>("#pool-shoot")!;
  const poolPlace = root.querySelector<HTMLButtonElement>("#pool-place")!;

  let currentRoomId: RoomId = roomFromLocation(root);
  let pendingSpawn: string | undefined = normalizeSpawnName(
    new URLSearchParams(location.search).get("spawn"),
  );
  let identity = loadIdentity();
  let stop = noop;
  let leaveSeatedTable: (() => void) | undefined;
  let onContextAction: (() => void) | undefined;
  let onRespawnAction: (() => void) | undefined;
  let transitionTimer = 0;

  const radioController = createWorldRadioController(root, lifetime, {
    listenerName: identity.displayName ?? "Listener",
  });
  const authorDock = createAuthorDock(root, lifetime);

  function setMenuOpen(open: boolean) {
    if (!hudMenuDrawer || !hudMenuToggle) return;
    hudMenuDrawer.hidden = !open;
    hudMenuToggle.setAttribute("aria-expanded", String(open));
  }

  function setContextAction(label?: string, action?: () => void) {
    onContextAction = action;
    if (!contextAction) return;
    if (!label || !action) {
      contextAction.hidden = true;
      return;
    }
    if (contextAction.textContent !== label) contextAction.textContent = label;
    contextAction.hidden = false;
  }

  hudMenuToggle?.addEventListener(
    "click",
    () => {
      if (!hudMenuDrawer) return;
      setMenuOpen(Boolean(hudMenuDrawer.hidden));
    },
    { signal: lifetime },
  );

  hudRadioOpen?.addEventListener(
    "click",
    () => {
      setMenuOpen(false);
      radioController.toggle();
    },
    { signal: lifetime },
  );

  hudAuthorToggle?.addEventListener(
    "click",
    () => {
      setMenuOpen(false);
      authorDock.toggle();
    },
    { signal: lifetime },
  );

  hudRespawn?.addEventListener(
    "click",
    () => {
      setMenuOpen(false);
      onRespawnAction?.();
    },
    { signal: lifetime },
  );

  contextAction?.addEventListener(
    "click",
    () => {
      onContextAction?.();
    },
    { signal: lifetime },
  );

  window.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Escape" && hudMenuDrawer && !hudMenuDrawer.hidden) {
        setMenuOpen(false);
      }
    },
    { signal: lifetime },
  );

  root.addEventListener(
    "pointerdown",
    (event) => {
      if (
        hudMenuDrawer &&
        !hudMenuDrawer.hidden &&
        !(event.target as Element | null)?.closest(
          "#hud-menu-drawer, #hud-menu-toggle",
        )
      ) {
        setMenuOpen(false);
      }
    },
    { signal: lifetime },
  );

  function syncRoomChrome(roomId: RoomId) {
    const def = getRoom(roomId);
    root.dataset.room = def.id;
    root.dataset.roomKind = def.kind;
    document.title = `World | ${def.title}`;
    for (const link of root.querySelectorAll<HTMLAnchorElement>(
      "[data-room-target]",
    )) {
      if (link.dataset.roomTarget === def.id)
        link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    }
    if (roomStub) roomStub.hidden = def.ready;
    if (roomStubTitle) roomStubTitle.textContent = def.title;
    if (roomStubMessage)
      roomStubMessage.textContent =
        def.message ?? "This room is not ready yet.";
    if (interactHint) interactHint.hidden = true;
    setContextAction();
  }

  function finishTransition() {
    window.clearTimeout(transitionTimer);
    transitionTimer = window.setTimeout(() => {
      transitionTimer = 0;
      delete root.dataset.transitioning;
    }, 120);
  }

  function navigateToRoom(
    targetRoom: RoomId,
    pushHistory = true,
    updatedIdentity?: { subject?: string; displayName?: string },
    spawn?: string,
  ) {
    if (updatedIdentity) {
      identity = {
        ...identity,
        ...(updatedIdentity.subject
          ? { subject: updatedIdentity.subject }
          : {}),
        ...(updatedIdentity.displayName
          ? { displayName: updatedIdentity.displayName }
          : {}),
      };
      saveIdentity(identity);
    }
    const def = getRoom(targetRoom);
    const switching = def.id !== currentRoomId;
    if (switching) {
      leaveSeatedTable?.();
      leaveSeatedTable = undefined;
      setMenuOpen(false);
      radioController.close();
      root.dataset.transitioning = "";
    }
    const commit = () => {
      currentRoomId = def.id;
      pendingSpawn = normalizeSpawnName(spawn);
      if (pushHistory && (location.pathname !== def.route || location.search)) {
        history.pushState({ roomId: def.id }, "", def.route);
      }
      syncRoomChrome(def.id);
      start();
      if (switching) finishTransition();
    };
    if (switching) {
      window.clearTimeout(transitionTimer);
      transitionTimer = window.setTimeout(commit, 180);
    } else {
      commit();
    }
  }

  root.addEventListener(
    "click",
    (event) => {
      const anchor = (
        event.target as Element | null
      )?.closest<HTMLAnchorElement>("a[data-room-target]");
      if (!anchor) return;
      const target = resolveRoomId(anchor.dataset.roomTarget);
      if (!target) return;
      event.preventDefault();
      navigateToRoom(target, true);
    },
    { signal: lifetime },
  );

  window.addEventListener(
    "popstate",
    () => {
      const target = roomFromLocation(root);
      if (target !== currentRoomId) navigateToRoom(target, false);
    },
    { signal: lifetime },
  );

  function start() {
    stop();
    syncRoomChrome(currentRoomId);
    const scope = new AbortController();
    stop = () => scope.abort();
    void run(scope.signal).catch((error: unknown) => {
      if (scope.signal.aborted) return;
      console.error(error);
      hallStatus.textContent = `Cannot start ${getRoom(currentRoomId).title}. Try a desktop browser with graphics acceleration enabled.`;
      scope.abort();
    });
  }
  lifetime.addEventListener(
    "abort",
    () => {
      window.clearTimeout(transitionTimer);
      stop();
      radioController.dispose();
    },
    { once: true },
  );
  window.addEventListener("pagehide", () => stop(), { signal: lifetime });
  window.addEventListener(
    "pageshow",
    (event) => {
      if (event.persisted) start();
    },
    { signal: lifetime },
  );
  start();

  async function run(signal: AbortSignal) {
    const roomDef = getRoom(currentRoomId);
    if (isWvParityRenderer(location.search)) {
      const { runWvParity } = await import("./wv-parity");
      if (signal.aborted) return;
      await runWvParity({ root, canvas, signal, roomDef });
      return;
    }
    hallStatus.textContent =
      roomDef.id === "hall"
        ? "Preparing the hall…"
        : `Preparing ${roomDef.title}…`;
    const health = await fetch(
      `/healthz?room=${encodeURIComponent(roomDef.id)}`,
      { signal, cache: "no-store" },
    );
    if (!health.ok) throw Error("The room is not ready");
    const ready = (await health.json()) as MapReady;
    if (ready.status === "stub" || ready.map === "stub" || !ready.revision) {
      enterButton.disabled = true;
      poolControls.hidden = true;
      const chessControlsEl =
        root.querySelector<HTMLElement>("#chess-controls");
      if (chessControlsEl) chessControlsEl.hidden = true;
      hallStatus.textContent =
        roomDef.message ?? `${roomDef.title} is not ready yet.`;
      controls.textContent = "Choose another room above.";
      return;
    }
    const initialSpawn = pendingSpawn;
    pendingSpawn = undefined;
    if (ready.map === "street") {
      poolControls.hidden = true;
      const chessControlsEl =
        root.querySelector<HTMLElement>("#chess-controls");
      if (chessControlsEl) chessControlsEl.hidden = true;
      const { runStreetRoom } = await import("./street-view");
      if (signal.aborted) return;
      await runStreetRoom({
        root,
        canvas,
        signal,
        room: roomDef,
        revision: ready.revision,
        identity,
        spawn: initialSpawn,
        onTransition: (targetRoom, updatedIdentity, targetSpawn) =>
          navigateToRoom(targetRoom, true, updatedIdentity, targetSpawn),
      });
      return;
    }
    if (!ready.mapPath) throw Error("The room is missing its map path");
    if (ready.map === "world-bundle") {
      poolControls.hidden = true;
      const chessControlsEl =
        root.querySelector<HTMLElement>("#chess-controls");
      if (chessControlsEl) chessControlsEl.hidden = true;
      await runBundleRoom({
        root,
        canvas,
        signal,
        room: roomDef,
        revision: ready.revision,
        mapPath: ready.mapPath,
        identity,
        spawn: initialSpawn,
        onTransition: (targetRoom, updatedIdentity, targetSpawn) =>
          navigateToRoom(targetRoom, true, updatedIdentity, targetSpawn),
      });
      return;
    }
    const { revision, mapPath } = ready;
    const mapResponse = await fetch(mapPath, { signal });
    if (!mapResponse.ok) throw Error(`Could not load ${roomDef.title}`);
    const bytes = await mapResponse.arrayBuffer();
    const collision = await loadBspCollision(bytes);
    const navigation = createWorldNavigation(collision);
    if (collision.revision !== revision)
      throw Error("The hall changed during loading; reload to join");
    if (signal.aborted) return;
    const { createBspView } = await import("./bsp-render");
    const view = await createBspView(canvas, bytes, roomDef.id, {
      onSurfaceSelect(surfaceId, index) {
        if (ws?.readyState !== WebSocket.OPEN) return;
        ws.send(
          JSON.stringify({
            type: "surface-action",
            surfaceId,
            index,
          }),
        );
      },
      onJukeboxAction(action) {
        if (action.type === "toggle-play") radioController.togglePlay();
        else if (action.type === "sync") radioController.syncNow();
        else if (action.type === "upload") radioController.triggerUpload();
        else if (action.type === "select-track")
          radioController.selectTrack(action.trackId);
      },
    });
    if (signal.aborted) return view.dispose();
    const surfaceHud = createSurfaceHud(root, signal, {
      onRefresh: async () => {
        await view.refreshSurfaces();
        return view.getSurfaceState();
      },
    });
    let frame = 0,
      reconnect = 0;
    let ws: WebSocket | undefined;
    let me = "",
      seq = 0,
      yaw = 0,
      pitch = -0.28;
    let facing = 0;
    let orbitDistance = 3.6;
    let mode: "walk" | "fps" = "walk";
    let destination:
      | (NavPoint & { remaining: NavPoint[]; best: number; progressAt: number })
      | undefined;
    let gesture:
      | {
          id: number;
          startX: number;
          startY: number;
          x: number;
          y: number;
          dragged: boolean;
          orbit: boolean;
        }
      | undefined;
    function setMode(next: typeof mode) {
      mode = next;
      root.dataset.mode = mode;
      controls.textContent =
        mode === "walk"
          ? matchMedia("(pointer: coarse)").matches
            ? "Drag to orbit · Tap to walk"
            : "Right-drag to orbit · Click to walk · Scroll to zoom"
          : "WASD to move · Hold Space to bhop · Scroll out for third person";
      destination = undefined;
      gesture = undefined;
      keys.clear();
      if (mode === "walk" && document.pointerLockElement === canvas)
        document.exitPointerLock();
    }
    let predicted: Awaited<ReturnType<typeof createMotion>> | undefined;
    let starting = false;
    let correction: Pose | undefined;
    let pending: InputCommand[] = [];
    const roster = new Map<string, string>();
    const samples: { at: number; players: Pose[] }[] = [];
    const keys = new Set<string>();
    const updateStatus = () => {
      if (!predicted) return;
      const value = `In ${roomDef.title} · ${roster.size} ${roster.size === 1 ? "player" : "players"}`;
      if (hallStatus.textContent !== value) hallStatus.textContent = value;
    };
    function reset() {
      predicted?.dispose();
      predicted = undefined;
      starting = false;
      me = "";
      seq = 0;
      correction = undefined;
      pending = [];
      roster.clear();
      samples.length = 0;
      keys.clear();
      enterButton.disabled = true;
      destination = undefined;
      gesture = undefined;
      clearPortalPending();
    }
    setMode("walk");
    let tick: number | undefined;
    let pool: PoolState | undefined;
    let chess: ChessState | undefined;
    const chessGames = new Map<string, ChessState>();
    let selectedSquare: string | undefined;
    let watchingTableId: string | undefined;
    let screenFocus:
      | { type: "surface"; id: HallSurfaceId }
      | { type: "jukebox" }
      | undefined;
    let localPlacement: LocalPlacement = null;
    const chessControls = root.querySelector<HTMLElement>("#chess-controls")!;
    let pendingPromotion: string[] | undefined;
    const promotion = root.querySelector<HTMLElement>("#chess-promotion")!;
    const promotionButtons =
      promotion.querySelectorAll<HTMLButtonElement>("[data-promotion]");
    function clearChessSelection() {
      selectedSquare = undefined;
      pendingPromotion = undefined;
      promotion.hidden = true;
    }
    leaveSeatedTable = () => {
      if (ws?.readyState !== WebSocket.OPEN) return;
      if (pool?.seats.includes(me)) {
        ws.send(JSON.stringify({ type: "pool-leave", tableId: pool.table.id }));
      }
      if (chess?.seats.includes(me)) {
        ws.send(
          JSON.stringify({ type: "chess-leave", tableId: chess.table.id }),
        );
      }
    };
    signal.addEventListener(
      "abort",
      () => {
        leaveSeatedTable = undefined;
        onRespawnAction = undefined;
        setContextAction();
        window.clearInterval(tick);
        window.clearTimeout(reconnect);
        cancelAnimationFrame(frame);
        reset();
        ws?.close();
        if (document.pointerLockElement === canvas) document.exitPointerLock();
        delete root.dataset.looking;
        delete root.dataset.filter;
        root.removeAttribute("data-pool");
        chessControls.hidden = true;
        poolControls.hidden = true;
        watchingTableId = undefined;
        localPlacement = null;
        clearChessSelection();
        canvas.style.cursor = "";
        view.dispose();
      },
      { once: true },
    );
    function playChessMove(state: ChessState, move: string) {
      clearChessSelection();
      sendCommand({
        type: "chess-move",
        tableId: state.table.id,
        turnToken: state.turnToken,
        move,
      });
    }
    for (const button of promotionButtons)
      button.addEventListener(
        "click",
        () => {
          const move = pendingPromotion?.find(
            (m) => m[4] === button.dataset.promotion,
          );
          if (
            chess?.turn === me &&
            chess.seats.includes(me) &&
            move &&
            chess.legal.includes(move)
          )
            playChessMove(chess, move);
          else clearChessSelection();
          showTables();
        },
        { signal },
      );
    promotion.querySelector("#chess-promotion-cancel")!.addEventListener(
      "click",
      () => {
        clearChessSelection();
        showTables();
      },
      { signal },
    );
    const chessHud = createChessHud(root, {
      signal,
      sendCommand: (cmd) => sendCommand(cmd),
      roster,
      onClearSelection: clearChessSelection,
      onWatch: (tableId) => {
        watchingTableId = tableId;
        clearTravel();
        showTables();
      },
      onWatchExit: () => {
        watchingTableId = undefined;
        showTables();
      },
      onJoin: (targetChess, withBot = false) => {
        const pose = predicted?.pose();
        if (
          pose &&
          Math.hypot(
            pose.x - targetChess.table.x,
            pose.z - targetChess.table.z,
          ) <= 3
        ) {
          sendCommand({
            type: "chess-join",
            tableId: targetChess.table.id,
            withBot,
          });
        } else {
          watchingTableId = undefined;
          joiningTable = { tableId: targetChess.table.id, withBot };
          navigate(
            tableStand(targetChess.table, "chess", targetChess.seats.length),
          );
        }
        showTables();
      },
    });
    const audioGate = new AudioEventGate();
    const audio = createPoolAudio();
    signal.addEventListener("abort", () => audio.dispose(), { once: true });
    let audioError: string | undefined;
    let soundMuted = false;
    try {
      soundMuted = localStorage.getItem("world-pool-sound") === "0";
    } catch {
      // Ignore storage failures.
    }
    function syncSoundButton() {
      poolSound.textContent = audio.enabled ? "Sound: On" : "Sound: Off";
      poolSound.setAttribute("aria-pressed", String(audio.enabled));
    }
    syncSoundButton();
    audio.onError = (message) => {
      audioError = message;
      showTables();
    };
    const shotPrediction = createWorldShotPrediction(
      (tableId, rollingTurn, sound) => {
        const target = pools.get(tableId)?.table;
        if (!target) return;
        const now = performance.now();
        const ctx = { tableId, rack: 0, turn: rollingTurn };
        if (consumeHeard(audioGate.heard, ctx, sound, now, "server")) return;
        if (audio.playImpact(sound, poolWorldPoint(target, sound))) {
          audioGate.remember(ctx, sound, now, "predicted");
        }
      },
    );
    signal.addEventListener("abort", () => shotPrediction.cancel(), {
      once: true,
    });
    const pools = new Map<string, PoolState>();
    const poolMotion = new Map<
      string,
      ReturnType<typeof createPoolInterpolation>
    >();
    const { resumeToken, subject, displayName } = identity;
    function chooseTable(pose: Pick<Pose, "x" | "z">) {
      const states = [...pools.values(), ...chessGames.values()];
      const chosen =
        states.find((state) => state.seats.includes(me)) ??
        (watchingTableId
          ? states.find((state) => state.table.id === watchingTableId)
          : undefined) ??
        states.toSorted(
          (a, b) =>
            Math.hypot(pose.x - a.table.x, pose.z - a.table.z) -
            Math.hypot(pose.x - b.table.x, pose.z - b.table.z),
        )[0];
      pool = chosen?.type === "pool" ? chosen : undefined;
      const nextChess = chosen?.type === "chess" ? chosen : undefined;
      if (nextChess !== chess) clearChessSelection();
      chess = nextChess;
    }
    function navigate(point: NavPoint) {
      const path = predicted && navigation.findPath(predicted.pose(), point);
      const next = path && path.shift();
      destination =
        next && path
          ? {
              ...next,
              remaining: path,
              best: Infinity,
              progressAt: performance.now(),
            }
          : undefined;
    }
    let joiningTable: { tableId: string; withBot?: boolean } | undefined;
    let enteringPortal: RoomPortalDefinition | undefined;
    let openingSurface: AuthoredSurface | undefined;
    let openingJukebox = false;
    let worldProps: WorldPropState[] = [];
    let portalArmed = false;
    let portalPending = false;
    let portalPendingTimer = 0;
    const isHall = roomDef.id === "hall";
    const streetPortal = getRoomPortals(roomDef.id)[0] ?? null;
    const jukeboxPos = { x: -6.82, y: 0, z: -1.6 };
    const jukeboxStand = { x: -5.5, y: 0, z: -1.6 };
    const nearJukebox = (pose: Pick<Pose, "x" | "z">, radius = 3.0) =>
      isHall &&
      Math.hypot(pose.x - jukeboxPos.x, pose.z - jukeboxPos.z) <= radius;
    const syncGardenFilter = () => {
      const holdingFilter = worldProps.some(
        (p) => p.holderId === me && p.kind === "garden-filter",
      );
      if (holdingFilter) root.dataset.filter = "garden";
      else delete root.dataset.filter;
    };
    const nearestPropInRange = (
      pose: Pick<Pose, "x" | "y" | "z">,
      radius = 3.0,
    ) => {
      let best: WorldPropState | undefined;
      let bestDist = radius;
      for (const prop of worldProps) {
        if (prop.holderId) continue;
        const d = Math.hypot(pose.x - prop.x, pose.z - prop.z);
        if (d <= bestDist && Math.abs(prop.y - (pose.y + 0.9)) <= 2.4) {
          bestDist = d;
          best = prop;
        }
      }
      return best;
    };
    const sendPropGrab = (propId?: string) => {
      if (ws?.readyState !== WebSocket.OPEN) return;
      ws.send(
        JSON.stringify({ type: "prop-grab", ...(propId ? { propId } : {}) }),
      );
    };
    const sendPropThrow = () => {
      if (ws?.readyState !== WebSocket.OPEN) return;
      ws.send(JSON.stringify({ type: "prop-throw" }));
    };
    onRespawnAction = () => {
      if (!predicted || tableFocused() || ws?.readyState !== WebSocket.OPEN)
        return;
      clearTravel();
      ws.send(JSON.stringify({ type: "respawn" }));
    };
    function clearPortalPending() {
      window.clearTimeout(portalPendingTimer);
      portalPendingTimer = 0;
      portalPending = false;
    }
    function sendPortalEnter(portal: RoomPortalDefinition) {
      if (portalPending || ws?.readyState !== WebSocket.OPEN) return;
      portalPending = true;
      window.clearTimeout(portalPendingTimer);
      portalPendingTimer = window.setTimeout(() => {
        portalPendingTimer = 0;
        portalPending = false;
      }, 2000);
      ws.send(
        JSON.stringify({
          type: "portal-enter",
          portalId: portal.id,
          targetRoom: portal.targetRoom,
        }),
      );
    }
    function clearTravel() {
      keys.clear();
      destination = undefined;
      gesture = undefined;
      joiningTable = undefined;
      enteringPortal = undefined;
      openingSurface = undefined;
      openingJukebox = false;
    }
    let keyboardCharge: { at: number; token: number } | undefined;
    let lastCuePacket = -Infinity;
    let lastPlacementPacket = -Infinity;
    let tablePan:
      | { id: number; x: number; y: number; orbit: boolean }
      | undefined;
    const enableAudio = (event: PointerEvent) => {
      if (
        soundMuted ||
        (event.target as Element | null)?.closest?.("#pool-sound")
      )
        return;
      if (!audio.enabled) {
        audio.toggle();
        syncSoundButton();
      } else void audio.resume();
    };
    root.addEventListener("pointerdown", enableAudio, { signal });
    let shotCharge: { id: number; drag: CueDrag; power: number } | undefined;
    const seated = () => (pool ?? chess)?.seats.includes(me) ?? false;
    const tableFocused = () =>
      seated() || watchingTableId !== undefined || screenFocus !== undefined;
    function sendCommand(command: PoolCommand | ChessCommand) {
      if (
        command.type === "pool-shot" &&
        pool &&
        ws?.readyState === WebSocket.OPEN
      )
        shotPrediction.start(pool, command, performance.now());
      if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(command));
    }
    function showTables() {
      const pose = predicted?.pose();
      const isSeated = seated();
      const focused = tableFocused();
      root.toggleAttribute("data-pool", focused);
      if (!isSeated || pool?.phase !== "ball-in-hand" || pool?.turn !== me) {
        localPlacement = null;
      }
      const chessWatching =
        !!chess && !isSeated && watchingTableId === chess.table.id;
      const chessVisible = !!chess && !!pose && (isSeated || chessWatching);
      if (!chessVisible || !isSeated || chess?.turn !== me)
        clearChessSelection();
      chessHud.render({
        chess,
        me,
        visible: chessVisible,
        isWatching: chessWatching,
        selectedSquare,
        pendingPromotion,
      });

      const poolWatching =
        !!pool && !isSeated && watchingTableId === pool.table.id;
      poolControls.hidden = !pool || !pose || (!isSeated && !poolWatching);
      if (!pool || poolControls.hidden) return;
      const botId = pool.bot?.id;
      const hasMoss = !!botId && pool.seats.includes(botId);
      const rematchReady = pool.rematchReady ?? [];
      const meReady = rematchReady.includes(me);
      const otherReady = rematchReady.some((id) => id !== me);
      const winnerName = pool.winner
        ? pool.winner === botId
          ? "Moss"
          : pool.winner === me
            ? "You"
            : (roster.get(pool.winner) ?? pool.winner.slice(0, 6))
        : "";
      const label =
        pool.phase === "waiting"
          ? "Waiting for another player"
          : pool.phase === "finished"
            ? pool.winner === me
              ? "You won the rack"
              : winnerName
                ? `${winnerName} won the rack`
                : "Rack finished"
            : pool.phase === "rolling"
              ? "Balls rolling"
              : pool.turn === me
                ? "Your turn"
                : botId === pool.turn
                  ? "Moss is aiming"
                  : isSeated
                    ? "Opponent’s turn"
                    : `${pool.turn ? (roster.get(pool.turn) ?? pool.turn.slice(0, 6)) : "Player"}’s turn`;
      const group = pool.groups[pool.seats.indexOf(me)];
      const score = group
        ? ` · ${group === "solid" ? "Solids" : "Stripes"}: ${pool.remaining[group]} left`
        : isSeated && pool.phase !== "finished"
          ? " · Groups open"
          : "";
      const rematchNote =
        isSeated && pool.phase === "finished" && otherReady && !meReady
          ? " · Opponent wants a rematch"
          : "";
      const audioNote = audioError ? ` · ${audioError}` : "";
      const description = `${label}${score}${pool.message ? ` · ${pool.message}` : ""}${rematchNote}${audioNote}`;
      if (poolStatus.textContent !== description)
        poolStatus.textContent = description;
      poolJoin.hidden = isSeated || pool.seats.length === 2;
      poolJoin.textContent = poolWatching ? "Take seat" : "Join table";
      const canToggleMoss =
        !!pool.table.houseBot &&
        ((!isSeated && pool.seats.length === 0) ||
          (isSeated && pool.phase === "waiting" && pool.seats.length === 1) ||
          (isSeated && hasMoss));
      poolBot.hidden = !canToggleMoss;
      poolBot.textContent = hasMoss ? "Remove Moss" : "Play Moss";
      poolWatch.hidden = isSeated || poolWatching;
      poolWatchExit.hidden = isSeated || !poolWatching;
      poolLeave.hidden = !isSeated;
      poolRematch.hidden = !isSeated || pool.phase !== "finished";
      poolRematch.disabled = meReady;
      poolRematch.textContent = meReady ? "Waiting for opponent" : "Rematch";
      poolAction.hidden =
        !isSeated ||
        pool.turn !== me ||
        !["aiming", "ball-in-hand"].includes(pool.phase);
      poolShoot.hidden = pool.phase !== "aiming";
      poolPlace.hidden = pool.phase !== "ball-in-hand";
    }
    poolJoin.addEventListener(
      "click",
      () => {
        if (!pool) return;
        const pose = predicted?.pose();
        const withBot = pool.table.houseBot ? false : undefined;
        if (
          pose &&
          Math.hypot(pose.x - pool.table.x, pose.z - pool.table.z) <= 3
        ) {
          sendCommand({
            type: "pool-join",
            tableId: pool.table.id,
            ...(withBot !== undefined ? { withBot } : {}),
          });
        } else {
          watchingTableId = undefined;
          joiningTable = {
            tableId: pool.table.id,
            ...(withBot !== undefined ? { withBot } : {}),
          };
          navigate(tableStand(pool.table, "pool", pool.seats.length));
        }
        showTables();
      },
      { signal },
    );
    poolBot.addEventListener(
      "click",
      () => {
        if (!pool || !pool.table.houseBot) return;
        if (!pool.seats.includes(me)) {
          const pose = predicted?.pose();
          if (
            pose &&
            Math.hypot(pose.x - pool.table.x, pose.z - pool.table.z) <= 3
          ) {
            sendCommand({
              type: "pool-join",
              tableId: pool.table.id,
              withBot: true,
            });
          } else {
            watchingTableId = undefined;
            joiningTable = { tableId: pool.table.id, withBot: true };
            navigate(tableStand(pool.table, "pool", pool.seats.length));
            showTables();
          }
        } else {
          const hasMoss = !!pool.bot && pool.seats.includes(pool.bot.id);
          sendCommand({
            type: "pool-bot",
            tableId: pool.table.id,
            enabled: !hasMoss,
          });
        }
      },
      { signal },
    );
    poolWatch.addEventListener(
      "click",
      () => {
        if (!pool) return;
        watchingTableId = pool.table.id;
        clearTravel();
        showTables();
      },
      { signal },
    );
    poolWatchExit.addEventListener(
      "click",
      () => {
        watchingTableId = undefined;
        showTables();
      },
      { signal },
    );
    poolSound.addEventListener(
      "click",
      () => {
        const next = audio.toggle();
        audioError = undefined;
        soundMuted = !next;
        try {
          localStorage.setItem("world-pool-sound", next ? "1" : "0");
        } catch {
          // Ignore storage failures.
        }
        syncSoundButton();
        showTables();
      },
      { signal },
    );
    poolRematch.addEventListener(
      "click",
      () => {
        if (pool)
          sendCommand({
            type: "pool-rematch",
            tableId: pool.table.id,
            turnToken: pool.turnToken,
          });
      },
      { signal },
    );
    poolLeave.addEventListener(
      "click",
      () => {
        if (pool) sendCommand({ type: "pool-leave", tableId: pool.table.id });
      },
      { signal },
    );
    poolShoot.addEventListener(
      "click",
      () => {
        if (pool)
          sendCommand({
            type: "pool-shot",
            turnToken: pool.turnToken,
            tableId: pool.table.id,
            yaw: angle(),
            power: Number(poolPower.value),
          });
      },
      { signal },
    );
    poolPlace.addEventListener(
      "click",
      () => {
        if (!pool) return;
        const point =
          localPlacement?.tableId === pool.table.id
            ? localPlacement.point
            : canPlaceCueAt(pool.balls, 0, -0.5)
              ? { x: 0, z: -0.5 }
              : { x: 0, z: 0 };
        if (!canPlaceCueAt(pool.balls, point.x, point.z)) return;
        localPlacement = null;
        sendCommand({
          type: "pool-place",
          turnToken: pool.turnToken,
          tableId: pool.table.id,
          ...point,
        });
      },
      { signal },
    );
    let activeSpawn = initialSpawn;
    function connect() {
      if (signal.aborted) return;
      hallStatus.textContent = "Connecting to the hall…";
      const params = new URLSearchParams({
        room: roomDef.id,
        revision,
      });
      if (activeSpawn) params.set("spawn", activeSpawn);
      const socket = new WebSocket(
        `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}/room?${params.toString()}`,
      );
      ws = socket;
      socket.addEventListener("open", () =>
        socket.send(
          JSON.stringify({
            type: "hello",
            resumeToken,
            ...(subject ? { subject } : {}),
            ...(displayName ? { displayName } : {}),
            ...(activeSpawn ? { spawn: activeSpawn } : {}),
          }),
        ),
      );
      socket.addEventListener("message", (event) => {
        if (signal.aborted || ws !== socket || typeof event.data !== "string")
          return;
        const message = JSON.parse(event.data) as ServerMessage;
        switch (message.type) {
          case "welcome":
            me = message.id;
            activeSpawn = undefined;
            portalArmed = false;
            clearPortalPending();
            break;
          case "room-transition":
            clearPortalPending();
            navigateToRoom(
              message.targetRoom,
              true,
              message.identity,
              message.spawn,
            );
            break;
          case "surface-state":
            view.setSharedSurfaceState(message.state);
            break;
          case "props":
            worldProps = message.props;
            syncGardenFilter();
            break;
          case "roster":
            roster.clear();
            if (message.players) {
              for (const player of message.players) {
                roster.set(
                  player.id,
                  player.displayName ?? player.id.slice(0, 6),
                );
              }
            } else {
              for (const id of message.ids) roster.set(id, id.slice(0, 6));
            }
            showTables();
            break;
          case "joined":
            roster.set(
              message.id,
              message.displayName ?? message.id.slice(0, 6),
            );
            updateStatus();
            showTables();
            break;
          case "left":
            roster.delete(message.id);
            updateStatus();
            showTables();
            break;
          case "chess":
            chessGames.set(message.table.id, message);
            if (message.seats.includes(me)) {
              watchingTableId = undefined;
              destination = undefined;
              keys.clear();
              joiningTable = undefined;
              if (document.pointerLockElement === canvas)
                document.exitPointerLock();
            }
            if (predicted) chooseTable(predicted.pose());
            showTables();
            break;
          case "pool":
            pools.set(message.table.id, message);
            shotPrediction.ingest(message, performance.now());
            audio.updateRolling(
              [...pools.values()].flatMap(observePoolRolling),
            );
            let interpolation = poolMotion.get(message.table.id);
            if (!interpolation)
              poolMotion.set(
                message.table.id,
                (interpolation = createPoolInterpolation()),
              );
            interpolation.push(message, performance.now());
            if (message.seats.includes(me)) watchingTableId = undefined;
            if (predicted) chooseTable(predicted.pose());
            if (message.sounds?.length) {
              const soundNow = performance.now();
              audioGate.begin(soundNow, soundNow);
              const ctx = {
                tableId: message.table.id,
                rack: 0,
                turn: message.turnToken,
              };
              for (const sound of message.sounds) {
                if (
                  consumeHeard(
                    audioGate.heard,
                    ctx,
                    sound,
                    soundNow,
                    "predicted",
                  )
                )
                  continue;
                if (
                  audio.playImpact(sound, poolWorldPoint(message.table, sound))
                ) {
                  audioGate.remember(ctx, sound, soundNow, "server");
                }
              }
            }
            if (seated()) {
              destination = undefined;
              keys.clear();
              joiningTable = undefined;
              if (document.pointerLockElement === canvas)
                document.exitPointerLock();
            }
            showTables();
            break;
          case "pool-shot-ack":
            shotPrediction.acknowledge(message);
            break;
          case "respawn": {
            const { pose } = message;
            if (pose.id === me) {
              clearTravel();
              pending = [];
              portalArmed = false;
              clearPortalPending();
              correction = predicted ? undefined : pose;
              predicted?.reset(pose);
              yaw = facing = pose.yaw;
              pitch = mode === "walk" ? -0.28 : pose.pitch;
            } else {
              // Do not interpolate the teleport from the old location.
              for (const sample of samples)
                sample.players = sample.players.map((p) =>
                  p.id === pose.id ? pose : p,
                );
            }
            break;
          }
          case "motion": {
            const self = message.players.find((p) => p.id === me);
            if (!self) break;
            samples.push({ at: performance.now(), players: message.players });
            if (samples.length > 8) samples.shift();
            correction = self;
            if (predicted || starting) break;
            starting = true;
            void createMotion(self, collision)
              .then((motion) => {
                if (
                  signal.aborted ||
                  ws !== socket ||
                  socket.readyState !== WebSocket.OPEN
                )
                  return motion.dispose();
                predicted = motion;
                yaw = self.yaw;
                pitch = mode === "walk" ? -0.28 : self.pitch;
                enterButton.disabled = false;
                updateStatus();
              })
              .catch((error: unknown) => {
                if (signal.aborted || ws !== socket) return;
                console.error(error);
                hallStatus.textContent = "Could not initialize movement.";
                stop();
              });
            break;
          }
        }
      });
      socket.addEventListener("close", (event) => {
        if (signal.aborted || ws !== socket) return;
        reset();
        pool = undefined;
        watchingTableId = undefined;
        localPlacement = null;
        poolMotion.clear();
        shotPrediction.cancel();
        pools.clear();
        chessGames.clear();
        chess = undefined;
        clearChessSelection();
        chessHud.resetLocalState();
        chessControls.hidden = true;
        root.removeAttribute("data-pool");
        audio.reset();
        audioGate.reset();
        poolControls.hidden = true;
        if (document.pointerLockElement === canvas) document.exitPointerLock();
        hallStatus.textContent = "Disconnected. Rejoining…";
        if (event.code === 4002) {
          hallStatus.textContent = "This seat moved to another tab.";
          return;
        }
        reconnect = window.setTimeout(connect, 1500);
      });
    }
    const focus = () => {
      if (!predicted || mode !== "fps") return;
      canvas.focus();
      void Promise.resolve(canvas.requestPointerLock?.()).catch(() => {});
    };
    enterButton.addEventListener("click", focus, { signal });
    canvas.addEventListener(
      "click",
      (event) => {
        if (event.shiftKey) return;
        if (screenFocus) {
          if (screenFocus.type === "jukebox") {
            const action = view.clickJukeboxAt(event.clientX, event.clientY);
            if (action) {
              if (action.type === "toggle-play") radioController.togglePlay();
              else if (action.type === "sync") radioController.syncNow();
              else if (action.type === "upload")
                radioController.triggerUpload();
              else if (action.type === "select-track")
                radioController.selectTrack(action.trackId);
              return;
            }
            if (!view.hitJukebox(event.clientX, event.clientY)) {
              screenFocus = undefined;
              showTables();
            }
            return;
          }
          const result = view.clickSurfaceAt(event.clientX, event.clientY);
          if (result) {
            if (result.type === "select" && ws?.readyState === WebSocket.OPEN) {
              ws.send(
                JSON.stringify({
                  type: "surface-action",
                  surfaceId: result.surfaceId,
                  index: result.index,
                }),
              );
            } else if (result.type === "open-url") {
              window.open(result.url, "_blank", "noopener,noreferrer");
            } else if (result.type === "refresh") {
              void view.refreshSurfaces();
            }
            return;
          }
          if (!view.hitSurface(event.clientX, event.clientY)) {
            screenFocus = undefined;
            showTables();
          }
          return;
        }
        if (chess && chess.turn === me && chess.seats.includes(me)) {
          if (pendingPromotion) return;
          const point = view.pickTable(
            chess.table.id,
            event.clientX,
            event.clientY,
          );
          const square = point && squareAt(point.x, point.z);
          const moveSquares =
            selectedSquare && square && selectedSquare + square;
          const moves = moveSquares
            ? chess.legal.filter((m) => m.startsWith(moveSquares))
            : [];
          if (moves[0]?.length === 4) {
            playChessMove(chess, moves[0]);
          } else if (moves.length) {
            pendingPromotion = moves;
            for (const button of promotionButtons)
              button.disabled = !moves.some(
                (m) => m[4] === button.dataset.promotion,
              );
            promotion.hidden = false;
          } else
            selectedSquare =
              square &&
              square !== selectedSquare &&
              chess.legal.some((m) => m.startsWith(square))
                ? square
                : undefined;
          showTables();
          return;
        }
        if (pool?.phase === "ball-in-hand" && pool.turn === me) {
          const raw = view.pickTable(
            pool.table.id,
            event.clientX,
            event.clientY,
          );
          if (raw) {
            const point = clampPoolPoint(raw);
            localPlacement = { tableId: pool.table.id, point };
            if (canPlaceCueAt(pool.balls, point.x, point.z)) {
              localPlacement = null;
              sendCommand({
                type: "pool-place",
                tableId: pool.table.id,
                turnToken: pool.turnToken,
                ...point,
              });
            }
          }
          return;
        }
        if (mode === "fps" && !tableFocused() && event.pointerType !== "touch")
          focus();
      },
      { signal },
    );
    canvas.addEventListener(
      "pointerdown",
      (event) => {
        if (
          !tableFocused() ||
          (event.button !== 1 &&
            event.button !== 2 &&
            !(event.shiftKey && event.button === 0))
        )
          return;
        event.preventDefault();
        canvas.setPointerCapture(event.pointerId);
        tablePan = {
          id: event.pointerId,
          x: event.clientX,
          y: event.clientY,
          orbit: event.button === 2 && !event.shiftKey,
        };
      },
      { signal },
    );
    function aimAt(x: number, y: number) {
      const cue = pool?.balls.find((ball) => ball.id === 0);
      const point = pool && view.pickTable(pool.table.id, x, y);
      if (!cue || !point) return false;
      poolAim.value = String(
        (Math.atan2(point.z - cue.z, point.x - cue.x) * 180) / Math.PI,
      );
      return true;
    }
    canvas.addEventListener(
      "pointerdown",
      (event) => {
        if (
          event.shiftKey ||
          !pool ||
          !seated() ||
          pool.turn !== me ||
          pool.phase !== "aiming" ||
          event.button !== 0
        )
          return;
        if (!aimAt(event.clientX, event.clientY)) return;
        canvas.setPointerCapture(event.pointerId);
        const cue = pool.balls.find((ball) => ball.id === 0);
        if (!cue) return;
        const a = angle();
        const cueScreen = view.projectPool(pool.table.id, cue.x, cue.z);
        const end = view.projectPool(
          pool.table.id,
          cue.x + Math.cos(a) * 0.3,
          cue.z + Math.sin(a) * 0.3,
        );
        if (
          !cueScreen ||
          !end ||
          Math.hypot(end.x - cueScreen.x, end.y - cueScreen.y) < 0.01
        )
          return;
        shotCharge = {
          id: event.pointerId,
          power: 0,
          drag: new CueDrag(
            { x: event.clientX, y: event.clientY },
            { x: end.x - cueScreen.x, y: end.y - cueScreen.y },
            { table: pool.table.id, turn: pool.turnToken, angle: a },
            canvas.clientHeight * 0.2,
          ),
        };
      },
      { signal },
    );
    canvas.addEventListener(
      "pointermove",
      (event) => {
        if (tablePan?.id === event.pointerId) {
          if (tablePan.orbit)
            view.orbitTable(
              event.clientX - tablePan.x,
              event.clientY - tablePan.y,
            );
          else
            view.panTable(
              event.clientX - tablePan.x,
              event.clientY - tablePan.y,
            );
          tablePan.x = event.clientX;
          tablePan.y = event.clientY;
          return;
        }
        if (shotCharge?.id === event.pointerId)
          shotCharge.power = shotCharge.drag.update({
            x: event.clientX,
            y: event.clientY,
          });
        if (
          seated() &&
          pool?.turn === me &&
          pool.phase === "aiming" &&
          !shotCharge
        )
          aimAt(event.clientX, event.clientY);
        if (seated() && pool?.turn === me && pool.phase === "ball-in-hand") {
          const raw = view.pickTable(
            pool.table.id,
            event.clientX,
            event.clientY,
          );
          if (raw) {
            const point = clampPoolPoint(raw);
            localPlacement = { tableId: pool.table.id, point };
            if (performance.now() - lastPlacementPacket > 50) {
              lastPlacementPacket = performance.now();
              sendCommand({
                type: "pool-cue",
                tableId: pool.table.id,
                turnToken: pool.turnToken,
                yaw: 0,
                power: 0,
                placement: point,
              });
            }
          }
        }
        if (!tableFocused() && mode === "walk") {
          const hitDoor = view.hitPortal(event.clientX, event.clientY);
          const hitJuke = hitDoor
            ? false
            : view.hitJukebox(event.clientX, event.clientY);
          const hitPropId =
            hitDoor || hitJuke
              ? undefined
              : view.hitProp(event.clientX, event.clientY);
          const hitSurf =
            hitDoor || hitJuke || hitPropId
              ? undefined
              : view.hitSurface(event.clientX, event.clientY);
          view.setPortalHighlight(Boolean(hitDoor));
          view.setJukeboxHighlight(hitJuke);
          view.setPropHighlight(hitPropId);
          view.setSurfaceHighlight(hitSurf);
          canvas.style.cursor =
            hitDoor || hitJuke || hitPropId || hitSurf ? "pointer" : "";
        }
      },
      { signal },
    );
    canvas.addEventListener(
      "pointerup",
      (event) => {
        if (tablePan?.id === event.pointerId) tablePan = undefined;
        if (shotCharge?.id !== event.pointerId) return;
        const shot = shotCharge.drag.release({
          x: event.clientX,
          y: event.clientY,
        });
        shotCharge = undefined;
        if (
          pool?.phase !== "aiming" ||
          pool.turn !== me ||
          !shot ||
          pool.turnToken !== shot.turn
        )
          return;
        sendCommand({
          type: "pool-shot",
          tableId: pool.table.id,
          yaw: shot.angle,
          power: shot.power,
          turnToken: shot.turn,
        });
      },
      { signal },
    );
    canvas.addEventListener(
      "lostpointercapture",
      () => {
        shotCharge = undefined;
        tablePan = undefined;
      },
      { signal },
    );
    canvas.addEventListener(
      "pointerdown",
      (event) => {
        if (
          tableFocused() ||
          !predicted ||
          !event.isPrimary ||
          (event.button !== 0 && !(mode === "walk" && event.button === 2)) ||
          document.pointerLockElement === canvas
        )
          return;
        if (mode === "fps" && !tableFocused() && event.pointerType !== "touch")
          return;
        canvas.focus();
        canvas.setPointerCapture(event.pointerId);
        gesture = {
          id: event.pointerId,
          startX: event.clientX,
          startY: event.clientY,
          x: event.clientX,
          y: event.clientY,
          dragged: false,
          orbit: event.button === 2 || event.pointerType === "touch",
        };
      },
      { signal },
    );
    canvas.addEventListener(
      "pointermove",
      (event) => {
        if (gesture?.id !== event.pointerId) return;
        if (
          !gesture.dragged &&
          Math.hypot(
            event.clientX - gesture.startX,
            event.clientY - gesture.startY,
          ) < 7
        )
          return;
        gesture.dragged = true;
        if (!gesture.orbit) return;
        yaw = (yaw - (event.clientX - gesture.x) * 0.005) % turn;
        pitch = clampPitch(pitch - (event.clientY - gesture.y) * 0.005);
        gesture.x = event.clientX;
        gesture.y = event.clientY;
      },
      { signal },
    );
    canvas.addEventListener(
      "pointerup",
      (event) => {
        if (gesture?.id !== event.pointerId) return;
        if (mode === "walk" && event.button === 0 && !gesture.dragged) {
          const hitPortalId = view.hitPortal(event.clientX, event.clientY);
          const portal = hitPortalId ? getPortal(hitPortalId) : null;
          if (portal && !seated() && predicted) {
            joiningTable = undefined;
            if (
              isWithinPortalRange(
                predicted.pose(),
                portal,
                portal.thresholdRadius + 0.35,
              ) &&
              !portalPending &&
              ws?.readyState === WebSocket.OPEN
            ) {
              sendPortalEnter(portal);
            } else {
              enteringPortal = portal;
              navigate({
                x: portal.stand.x,
                y: portal.stand.y,
                z: portal.stand.z,
              });
            }
            gesture = undefined;
            return;
          }
          const hitTable = view.hitTable(event.clientX, event.clientY);
          const selected = hitTable
            ? (pools.get(hitTable) ?? chessGames.get(hitTable))
            : undefined;
          if (selected && !tableFocused()) {
            enteringPortal = undefined;
            const hasOpenSeat =
              selected.type === "pool"
                ? selected.seats.length < (selected.table.houseBot ? 1 : 2)
                : selected.seats.length < 2 &&
                  !selected.seats.includes(chessBot);
            if (hasOpenSeat) {
              joiningTable = { tableId: selected.table.id };
              navigate(
                tableStand(
                  selected.table,
                  selected.type,
                  selected.seats.length,
                ),
              );
            } else {
              watchingTableId = selected.table.id;
              clearTravel();
              showTables();
            }
            gesture = undefined;
            return;
          }
          const hitJuke = view.hitJukebox(event.clientX, event.clientY);
          if (hitJuke && !tableFocused() && predicted) {
            joiningTable = undefined;
            enteringPortal = undefined;
            openingSurface = undefined;
            if (nearJukebox(predicted.pose(), 3.8)) {
              openingJukebox = false;
              clearTravel();
              screenFocus = { type: "jukebox" };
              showTables();
            } else {
              openingJukebox = true;
              navigate(jukeboxStand);
            }
            gesture = undefined;
            return;
          }
          const hitPropId = view.hitProp(event.clientX, event.clientY);
          if (hitPropId && !tableFocused() && predicted) {
            sendPropGrab(hitPropId);
            gesture = undefined;
            return;
          }
          const hitSurfId = view.hitSurface(event.clientX, event.clientY);
          const hitSurf = hitSurfId ? getAuthoredSurface(hitSurfId) : null;
          if (hitSurf && !tableFocused() && predicted) {
            joiningTable = undefined;
            enteringPortal = undefined;
            const pose = predicted.pose();
            if (
              Math.hypot(pose.x - hitSurf.pos.x, pose.z - hitSurf.pos.z) <= 4.5
            ) {
              openingSurface = undefined;
              clearTravel();
              screenFocus = {
                type: "surface",
                id: hitSurf.id as HallSurfaceId,
              };
              showTables();
            } else {
              openingSurface = hitSurf;
              navigate(hitSurf.stand);
            }
            gesture = undefined;
            return;
          }
          joiningTable = undefined;
          enteringPortal = undefined;
          openingSurface = undefined;
          openingJukebox = false;
          const point = view.pickFloor(event.clientX, event.clientY);
          if (point) navigate(point);
          else destination = undefined;
        }
        gesture = undefined;
      },
      { signal },
    );
    canvas.addEventListener(
      "lostpointercapture",
      (event) => {
        if (gesture?.id === event.pointerId) gesture = undefined;
      },
      { signal },
    );
    canvas.addEventListener(
      "wheel",
      (event) => {
        if (!predicted || event.ctrlKey || !event.deltaY) return;
        event.preventDefault();
        const scale =
          event.deltaMode === 1
            ? 16
            : event.deltaMode === 2
              ? canvas.clientHeight
              : 1;
        if (tableFocused()) {
          view.zoomTable(event.deltaY * scale);
          return;
        }
        const next = orbitDistance * Math.exp(event.deltaY * scale * 0.002);
        orbitDistance = Math.max(1.4, Math.min(6.5, next));
        if (mode === "walk" && next <= 1.4) {
          setMode("fps");
          canvas.focus();
        } else if (mode === "fps" && event.deltaY > 0) {
          setMode("walk");
        }
      },
      { signal, passive: false },
    );
    canvas.addEventListener(
      "contextmenu",
      (event) => {
        if (mode === "walk" || tableFocused()) event.preventDefault();
      },
      { signal },
    );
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
        if (mode !== "fps" || document.pointerLockElement !== canvas) return;
        yaw = (yaw - e.movementX * 0.0025) % turn;
        pitch = clampPitch(pitch - e.movementY * 0.0025);
      },
      { signal },
    );
    window.addEventListener(
      "keydown",
      (e) => {
        const isTyping = e
          .composedPath()
          .some(
            (target) =>
              target instanceof HTMLElement &&
              (target.isContentEditable ||
                target.matches("input, textarea, select, [role=textbox]")),
          );
        if (isTyping) return;
        if (e.code === "KeyF" && !e.repeat && predicted && !tableFocused()) {
          e.preventDefault();
          sendPropGrab();
          return;
        }
        if (e.code === "KeyG" && !e.repeat && predicted && !tableFocused()) {
          e.preventDefault();
          sendPropThrow();
          return;
        }
        if (e.code === "KeyE" && !e.repeat && predicted && !tableFocused()) {
          if (
            streetPortal &&
            !portalPending &&
            isWithinPortalRange(predicted.pose(), streetPortal) &&
            ws?.readyState === WebSocket.OPEN
          ) {
            e.preventDefault();
            clearTravel();
            sendPortalEnter(streetPortal);
            return;
          }
          if (nearJukebox(predicted.pose(), 3.2)) {
            e.preventDefault();
            clearTravel();
            screenFocus = { type: "jukebox" };
            showTables();
            return;
          }
          const nearbySurf = nearestSurfaceInRange(
            "hall",
            predicted.pose(),
            3.2,
          );
          if (nearbySurf) {
            e.preventDefault();
            clearTravel();
            screenFocus = {
              type: "surface",
              id: nearbySurf.id as HallSurfaceId,
            };
            showTables();
          }
          return;
        }
        if (e.code === "KeyR") {
          if (
            !predicted ||
            tableFocused() ||
            e.repeat ||
            e.isComposing ||
            e.ctrlKey ||
            e.metaKey ||
            e.altKey ||
            e.defaultPrevented ||
            e
              .composedPath()
              .some(
                (target) =>
                  target instanceof HTMLElement &&
                  (target.isContentEditable ||
                    target.matches("input, textarea, select, [role=textbox]")),
              ) ||
            ws?.readyState !== WebSocket.OPEN
          )
            return;
          e.preventDefault();
          clearTravel();
          ws.send(JSON.stringify({ type: "respawn" }));
          return;
        }
        if (e.key === "Escape") {
          if (screenFocus) {
            screenFocus = undefined;
            showTables();
            return;
          }
          if (surfaceHud.isOpen()) {
            surfaceHud.close();
            return;
          }
          if (pendingPromotion || selectedSquare) {
            clearChessSelection();
            showTables();
            return;
          }
          if (chessHud.isResignConfirming()) {
            chessHud.cancelResignConfirm();
            showTables();
            return;
          }
          if (watchingTableId !== undefined) {
            watchingTableId = undefined;
            showTables();
            return;
          }
        }
        if (
          !predicted ||
          !movementKeys.has(e.code) ||
          (document.activeElement !== canvas &&
            document.pointerLockElement !== canvas)
        )
          return;
        e.preventDefault();
        if (tableFocused()) {
          if (pool?.turn === me && pool.phase === "aiming") {
            if (e.code === "Space" && !e.repeat)
              keyboardCharge = { at: performance.now(), token: pool.turnToken };
            if (e.code === "ArrowLeft" || e.code === "ArrowRight")
              poolAim.value = String(
                ((Number(poolAim.value) +
                  (e.code === "ArrowLeft" ? -2 : 2) +
                  540) %
                  360) -
                  180,
              );
          }
          return;
        }
        if (!e.code.startsWith("Arrow")) destination = undefined;
        keys.add(e.code);
      },
      { signal },
    );
    window.addEventListener(
      "keyup",
      (e) => {
        keys.delete(e.code);
        if (e.code !== "Space" || !keyboardCharge) return;
        const charge = keyboardCharge;
        keyboardCharge = undefined;
        if (
          pool?.turn === me &&
          pool.phase === "aiming" &&
          pool.turnToken === charge.token
        )
          sendCommand({
            type: "pool-shot",
            tableId: pool.table.id,
            turnToken: charge.token,
            yaw: angle(),
            power: Math.min(
              1,
              Math.max(0.05, (performance.now() - charge.at) / 1200),
            ),
          });
      },
      { signal },
    );
    canvas.addEventListener("blur", () => keys.clear(), { signal });
    window.addEventListener("blur", () => keys.clear(), { signal });
    tick = window.setInterval(() => {
      if (
        !predicted ||
        ws?.readyState !== WebSocket.OPEN ||
        ws.bufferedAmount > 4096
      )
        return;
      if (correction) {
        const authoritative = correction;
        correction = undefined;
        pending = pending.filter((input) => input.seq > authoritative.ack);
        predicted.reconcile(authoritative, pending);
      }
      yaw =
        (yaw +
          (Number(keys.has("ArrowLeft")) - Number(keys.has("ArrowRight"))) *
            0.026) %
        turn;
      pitch = clampPitch(
        pitch +
          (Number(keys.has("ArrowUp")) - Number(keys.has("ArrowDown"))) * 0.026,
      );
      let forward = Number(keys.has("KeyW")) - Number(keys.has("KeyS"));
      let strafe = Number(keys.has("KeyD")) - Number(keys.has("KeyA"));
      if (
        pool &&
        seated() &&
        pool.turn === me &&
        pool.phase === "aiming" &&
        performance.now() - lastCuePacket > 50
      ) {
        lastCuePacket = performance.now();
        sendCommand({
          type: "pool-cue",
          tableId: pool.table.id,
          turnToken: pool.turnToken,
          yaw: angle(),
          power: shotCharge?.power ?? 0,
        });
      }
      const approachTable = joiningTable
        ? (
            pools.get(joiningTable.tableId) ??
            chessGames.get(joiningTable.tableId)
          )?.table
        : undefined;
      if (approachTable) {
        const pose = predicted.pose();
        if (
          destination &&
          !destination.remaining.length &&
          Math.hypot(pose.x - destination.x, pose.z - destination.z) < 0.18
        ) {
          facing = Math.atan2(
            pose.x - approachTable.x,
            pose.z - approachTable.z,
          );
          destination = undefined;
          sendCommand({
            type: chessGames.has(approachTable.id) ? "chess-join" : "pool-join",
            tableId: approachTable.id,
            ...(joiningTable?.withBot !== undefined
              ? { withBot: joiningTable.withBot }
              : {}),
          });
          joiningTable = undefined;
        } else if (!destination) joiningTable = undefined;
      }
      if (enteringPortal) {
        const pose = predicted.pose();
        if (
          destination &&
          !destination.remaining.length &&
          Math.hypot(pose.x - destination.x, pose.z - destination.z) < 0.35
        ) {
          const portal = enteringPortal;
          enteringPortal = undefined;
          destination = undefined;
          if (!portalPending) {
            sendPortalEnter(portal);
          }
        } else if (!destination) {
          enteringPortal = undefined;
        }
      }
      if (openingSurface) {
        const pose = predicted.pose();
        if (
          destination &&
          !destination.remaining.length &&
          Math.hypot(pose.x - destination.x, pose.z - destination.z) < 0.35
        ) {
          const target = openingSurface;
          openingSurface = undefined;
          destination = undefined;
          screenFocus = { type: "surface", id: target.id as HallSurfaceId };
          showTables();
        } else if (!destination) {
          openingSurface = undefined;
        }
      }
      if (openingJukebox) {
        const pose = predicted.pose();
        if (
          destination &&
          !destination.remaining.length &&
          Math.hypot(pose.x - destination.x, pose.z - destination.z) < 0.4
        ) {
          openingJukebox = false;
          destination = undefined;
          screenFocus = { type: "jukebox" };
          showTables();
        } else if (!destination) {
          openingJukebox = false;
        }
      }
      if (streetPortal && !tableFocused()) {
        const pose = predicted.pose();
        if (
          !isWithinPortalRange(
            pose,
            streetPortal,
            streetPortal.thresholdRadius + 0.2,
          )
        ) {
          portalArmed = true;
        }
        if (
          portalArmed &&
          !portalPending &&
          isWithinPortalRange(pose, streetPortal, streetPortal.thresholdRadius)
        ) {
          clearTravel();
          sendPortalEnter(streetPortal);
        } else {
          if (interactHint) interactHint.hidden = true;
          if (isWithinPortalRange(pose, streetPortal)) {
            setContextAction(`Enter ${streetPortal.label}`, () => {
              clearTravel();
              sendPortalEnter(streetPortal);
            });
          } else if (worldProps.some((p) => p.holderId === me)) {
            setContextAction("Drop Item", () => sendPropGrab());
          } else if (nearJukebox(pose, 3.0)) {
            setContextAction("Use Radio", () => {
              clearTravel();
              screenFocus = { type: "jukebox" };
              showTables();
            });
          } else {
            const nearbySurf = isHall
              ? nearestSurfaceInRange("hall", pose, 3.2)
              : null;
            const nearbyProp = !nearbySurf
              ? nearestPropInRange(pose, 2.8)
              : undefined;
            if (nearbySurf) {
              setContextAction(`View ${nearbySurf.title}`, () => {
                clearTravel();
                screenFocus = {
                  type: "surface",
                  id: nearbySurf.id as HallSurfaceId,
                };
                showTables();
              });
            } else if (nearbyProp) {
              setContextAction(
                nearbyProp.kind === "garden-filter"
                  ? "Grab Filter"
                  : "Grab Crate",
                () => sendPropGrab(nearbyProp.id),
              );
            } else if (
              pool &&
              Math.hypot(pose.x - pool.table.x, pose.z - pool.table.z) <= 3.0
            ) {
              const targetPool = pool;
              const canJoin = targetPool.seats.length < 2;
              setContextAction(canJoin ? "Play Pool" : "Watch Pool", () => {
                if (canJoin) {
                  sendCommand({
                    type: "pool-join",
                    tableId: targetPool.table.id,
                    ...(targetPool.table.houseBot ? { withBot: true } : {}),
                  });
                } else {
                  watchingTableId = targetPool.table.id;
                  clearTravel();
                  showTables();
                }
              });
            } else if (
              chess &&
              Math.hypot(pose.x - chess.table.x, pose.z - chess.table.z) <= 3.0
            ) {
              const targetChess = chess;
              const canJoin =
                targetChess.seats.length < 2 &&
                !targetChess.seats.includes(chessBot);
              setContextAction(canJoin ? "Play Chess" : "Watch Chess", () => {
                if (canJoin) {
                  sendCommand({
                    type: "chess-join",
                    tableId: targetChess.table.id,
                  });
                } else {
                  watchingTableId = targetChess.table.id;
                  clearTravel();
                  showTables();
                }
              });
            } else {
              setContextAction();
            }
          }
        }
      } else {
        if (interactHint) interactHint.hidden = true;
        if (screenFocus) {
          setContextAction("Back", () => {
            screenFocus = undefined;
            showTables();
          });
        } else {
          setContextAction();
        }
      }
      if (destination) {
        const pose = predicted.pose();
        const dx = destination.x - pose.x,
          dz = destination.z - pose.z;
        const distance = Math.hypot(dx, dz);
        const now = performance.now();
        if (destination.best - distance > 0.025) {
          destination.best = distance;
          destination.progressAt = now;
        }
        if (distance < 0.14) {
          const remaining = destination.remaining;
          const next = remaining.shift();
          destination = next && {
            ...next,
            remaining,
            best: Infinity,
            progressAt: now,
          };
        } else if (now - destination.progressAt > 750) destination = undefined;
        else {
          const approach = Math.min(0.65, distance * 0.75);
          forward =
            approach *
            Math.max(
              -1,
              Math.min(
                1,
                (-dx * Math.sin(yaw) - dz * Math.cos(yaw)) / distance,
              ),
            );
          strafe =
            approach *
            Math.max(
              -1,
              Math.min(1, (dx * Math.cos(yaw) - dz * Math.sin(yaw)) / distance),
            );
        }
      }
      if (mode === "fps") facing = yaw;
      else if (forward || strafe) {
        const length = Math.hypot(forward, strafe);
        facing = (yaw - Math.atan2(strafe, forward)) % turn;
        forward = Math.min(1, length);
        strafe = 0;
      }
      const input = {
        seq: ++seq,
        forward: tableFocused() ? 0 : forward,
        strafe: tableFocused() ? 0 : strafe,
        jump: !tableFocused() && keys.has("Space"),
        yaw: facing,
        pitch,
      };
      ws.send(JSON.stringify(input));
      pending.push(input);
      if (pending.length > 120) pending.shift();
      predicted.step(input);
    }, TICK_MS);
    let listenerAt = 0;
    let listenerPos: { x: number; y: number; z: number } | undefined;
    let listenerFwd: { x: number; y: number; z: number } | undefined;
    function paint() {
      if (signal.aborted) return;
      if (predicted) {
        const now = performance.now();
        const target = now - 110;
        const later = samples.findIndex((s) => s.at >= target);
        const a =
          samples[Math.max(0, later === -1 ? samples.length - 1 : later - 1)];
        const b = samples[later] ?? a;
        const weight =
          a && b && b.at > a.at
            ? Math.max(0, Math.min(1, (target - a.at) / (b.at - a.at)))
            : 0;
        const remotes = (b?.players ?? [])
          .filter((p) => p.id !== me && roster.has(p.id))
          .map((p) => {
            const older = a?.players.find((o) => o.id === p.id);
            if (!older) return p;
            const dy = p.yaw - older.yaw;
            return {
              ...p,
              x: older.x + (p.x - older.x) * weight,
              y: older.y + (p.y - older.y) * weight,
              z: older.z + (p.z - older.z) * weight,
              yaw: older.yaw + Math.atan2(Math.sin(dy), Math.cos(dy)) * weight,
            };
          });
        const pose = predicted.pose();
        chooseTable(pose);
        showTables();
        const isSeated = seated();
        const focused = tableFocused();
        const dt = listenerAt ? Math.min(0.1, (now - listenerAt) / 1000) : 0;
        listenerAt = now;
        const targetListener = listenerPose(
          pose,
          focused && pool ? pool.table : null,
          view.cameraDirection(),
          FELT_Y,
        );
        const listenerBlend = dt ? -Math.expm1(-10 * dt) : 1;
        if (!listenerPos || !listenerFwd) {
          listenerPos = { ...targetListener.position };
          listenerFwd = { ...targetListener.forward };
        } else {
          listenerPos.x +=
            (targetListener.position.x - listenerPos.x) * listenerBlend;
          listenerPos.y +=
            (targetListener.position.y - listenerPos.y) * listenerBlend;
          listenerPos.z +=
            (targetListener.position.z - listenerPos.z) * listenerBlend;
          listenerFwd.x +=
            (targetListener.forward.x - listenerFwd.x) * listenerBlend;
          listenerFwd.y +=
            (targetListener.forward.y - listenerFwd.y) * listenerBlend;
          listenerFwd.z +=
            (targetListener.forward.z - listenerFwd.z) * listenerBlend;
        }
        audio.updateListener(listenerPos, listenerFwd);
        try {
          view.draw(
            { ...pose, yaw, pitch },
            remotes,
            destination,
            mode === "walk" && !screenFocus
              ? pose
              : focused && !screenFocus
                ? pose
                : undefined,
            orbitDistance,
            [...pools.values()].map((state) => ({
              ...state,
              balls:
                (state.seats.includes(me)
                  ? shotPrediction.sample(now)
                  : undefined) ??
                poolMotion.get(state.table.id)?.sample(now) ??
                state.balls,
            })),
            focused && !screenFocus && pool
              ? {
                  tableId: pool.table.id,
                  aim:
                    isSeated && pool.turn === me && pool.phase === "aiming"
                      ? angle()
                      : undefined,
                  power:
                    shotCharge?.power ??
                    (keyboardCharge
                      ? Math.min(1, (now - keyboardCharge.at) / 1200)
                      : 0),
                }
              : focused && !screenFocus && chess
                ? { tableId: chess.table.id, blackSide: chess.seats[1] === me }
                : undefined,
            [...chessGames.values()],
            selectedSquare,
            me,
            localPlacement,
            roster,
            screenFocus,
            radioController.getDisplayState(),
            worldProps,
          );
        } catch (error) {
          console.error(error);
          hallStatus.textContent = "Rendering stopped. Reload to retry.";
          stop();
          return;
        }
      }
      frame = requestAnimationFrame(paint);
    }
    frame = requestAnimationFrame(paint);
    connect();
  }
}
