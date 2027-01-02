import { sessionCore } from "./session.ts";
import { loadLibrary } from "./machine.ts";
import { viewerQuality, type ViewerQuality } from "./quality.ts";
import { resourceRoom } from "./media.ts";
import { approved } from "./execution.ts";
import { RESTORE_ASSET, RESOURCE_REQUEST } from "./protocol.ts";
import { CameraInput } from "./camera.ts";
import { localPanel, readRack, storeRack } from "./rack-profile.ts";
import { AudioDevices } from "./audio-devices.ts";
import { HEADER as AUDIO_HEADER, type ChipMessage } from "./audio-chip.ts";
import { earshot } from "./earshot.ts";
import { shareDisplay } from "./display.ts";
import type {
  App,
  Bytes,
  Frame,
  HostEvent,
  Lease,
  ExecutorGrant,
  ProjectedFrame,
  Readback,
  Request,
  Response,
  Update,
} from "./protocol.ts";
import type { Rect, Shared } from "./gpu.ts";
import type { Handles } from "./programs.ts";
type Globe = ReturnType<typeof createBrowserGlobeNet>;
type Snapshot = {
  feedId: number;
  provMask: number;
  seq: number;
  dropped: number;
  flags: number;
  statusCode: number;
  eventsPerMin: number;
  updatedUnixS: number;
  records: ReturnType<typeof buildReplayRecords>;
};
type Child =
  | ReturnType<Awaited<ReturnType<typeof gpuDisplay>>["createChildTarget"]>
  | ReturnType<ReturnType<typeof initCanvas2dFallback>["createChildTarget"]>;
const AUDIO_OUT = 1 << 19,
  AUDIO_SINK = 1 << 20;
type Mixer = {
  live: Slot[];
  links: number[];
  armed: boolean;
  loading: boolean;
};
interface Nested {
  receive(data: Uint8Array): void;
  collect(mix: Mixer, muted: boolean): void;
  apply(frame: Frame): void;
  inspect(): unknown;
  close(): void;
  advance(delta: number): void;
  updates(): Update[];
  draw(
    projected: ProjectedFrame | null | undefined,
    focus: number | null,
  ): Promise<Handles>;
}
interface Slot {
  density?: number;
  tickMods?: number;
  visual?: { mesh: Frame["meshUploads"]; frame: Frame };
  audioId?: number;
  sink?: number;
  loss?: number;
  lastLoss?: number;
  cursorChanged?: () => void;
  nested?: Nested;
  checkpoint?: number[];
  panel?: { start(): void; visible: boolean };
  controls?: number[];
  projectValues?: number[];
  restoringControls?: boolean;
  processor?: WebAssembly.Module;
  scoreSource?: Slot;
  documentKey?: number;
  lastDocument?: Uint8Array;
  cursorView?: Slot;
  processorData?: Uint8Array;
  camera?: CameraInput;
  monitor?: Uint8Array<ArrayBuffer>;
  audioCursor?: number;
  port: number;
  gen: number;
  epoch: number;
  handle: number;
  state: number;
  terminal?: string;
  appIdx: number;
  app: App | null;
  w: number;
  h: number;
  texW: number;
  texH: number;
  flags: number;
  worker: Worker | null;
  gpu: Child | null;
  pixels: Bytes | null;
  instanceId: number;
  revSeq: number;
  inFlight: boolean;
  pendingFrameSeq: number;
  pendingEvents: HostEvent[];
  heldMods: number;
  watchdog: number;
  accMs: number;
  dtUnits: number;
  paused: boolean;
  publishedLive: boolean;
  bootReady: boolean;
  globeNet: Globe | null;
  owner: number;
  move: number | null;
  grant?: ExecutorGrant;
  remoteExecutor?: boolean;
  movable: boolean;
  lastMove?: Response["moved"] | null;
  fields?: FieldPrograms;
  bento?: { revision: number; label: string; bytes: Bytes };
  sources?: (Bytes | undefined)[];
  activeProgram?: number;
  documentName?: string;
  patched?: {
    editor: Slot;
    epoch: number;
    source: Slot["bento"];
    name: string;
    index: number;
  };
}
interface Wire {
  srcPort: number;
  srcPin: number;
  srcEpoch: number;
  dstPort: number;
  dstPin: number;
  dstEpoch: number;
  dstSocket: number;
}
type Track = {
  filename?: string;
  file?: string;
  src?: string;
  artist?: string;
  title?: string;
  id?: string;
};
declare global {
  interface Window {
    __fbStitchDebug?: unknown;
  }
}

import {
  FE_INTENT_CLIPBOARD_SET,
  FE_INTENT_ROUTE_SET,
  FE_INTENT_OPEN_BOARD_PRESET,
  FE_INTENT_PRINT_FGS1,
  FE_RX_INTENT_ROUTE_OPEN,
  FE_RX_INTENT_PASTE_UTF8,
  FE_RX_INTENT_FIND_OPEN,
  FE_RX_INTENT_PRINT_REQ,
  FE_RX_INTENT_THEME_CHANGE,
} from "./abi.ts";
/*
 * host.ts - Canonical WebGPU Host #5 Main-Thread Transducer
 *
 * Thin, framework-free ES module:
 *   - WebGPU 1-draw-call unified Slug pipeline + RGBA8 + Indexed pipelines
 *   - Bounded Canvas2D software-winding fallback when WebGPU is unavailable
 *   - Dedicated terminable Web Worker + external wall-clock watchdog
 *   - ResizeObserver, HID keyboard/text/pointer/wheel -> FE_FEATURE_RX_RING
 *   - Zero-COOP/COEP MessagePort stereo 48 kHz AudioWorklet
 *   - Atomic post-publish gesture-gated Layer-2 FE_CMD_HOST_INTENT executor
 */
import { FieldPrograms } from "./fields.ts";
import { gpuDisplay, gpuOffer, requestGpuDevice } from "./gpu.ts";

const STITCH_IMPORT_SLOT_BASE = 1;
const STITCH_MAX_PORTS = 0x10000 - STITCH_IMPORT_SLOT_BASE;
const STITCH_PORT_EMPTY = 0;
const STITCH_PORT_BOOTING = 1;
const STITCH_PORT_LIVE = 2;
const STITCH_PORT_PAUSED = 3;
const STITCH_PORT_FAULTED = 4;
const STITCH_PORT_REVOKED = 5;

const STITCH_CTL_SPAWN = 1;
const STITCH_CTL_CLOSE = 2;
const STITCH_CTL_PAUSE = 3;
const STITCH_CTL_RESUME = 4;
const STITCH_CTL_RESTART = 5;
const STITCH_CTL_AUDIO_FOCUS = 6;
const STITCH_CTL_MOVE = 7;
const STITCH_CTL_SET_THEME = 8;
const STITCH_CTL_WIRE_ADD = 9;
const STITCH_CTL_WIRE_DEL = 10;
const STITCH_CTL_SOCKET = 11;
const SPEAKER_PIN = 4,
  IMAGE_PIN = 5,
  PROJECTOR_PIN = IMAGE_PIN + 1;
const BENTO_PIN = 7,
  BENTO_OUT = 1 << 22,
  PROJECT_FIELDS = 1 << 23,
  PARKABLE = 1 << 24;
const IMAGE_OUT = 1 << 8;
const MATERIAL_PIN = 15;
const layout = (app: App | null) =>
  app?.inputs ? app.inputs.split(";")[0]!.split(",").filter(Boolean) : [];

const APP_AUDIO = 1;
const APP_THEME = 128;
const STITCH_AUDIO_MUTE_ALL = 0xffffffff;

const STITCH_ROUTE_EV_KEY = 1;
const STITCH_ROUTE_EV_TEXT = 2;
const STITCH_ROUTE_EV_PTR = 3;
const STITCH_ROUTE_EV_PICK = 6;
const STITCH_ROUTE_EV_CANCEL = 4;
const STITCH_ROUTE_EV_ROUTE_OPEN = 5;

const F32_BITS_BUF = new ArrayBuffer(4);
const F32_BITS_U32 = new Uint32Array(F32_BITS_BUF);
const F32_BITS_F32 = new Float32Array(F32_BITS_BUF);
function bitsToF32(u: number) {
  F32_BITS_U32[0] = u >>> 0;
  return F32_BITS_F32[0];
}

const BOOT_WATCHDOG_MS = 10000;
const TICK_WATCHDOG_MS = 2000;
const GESTURE_TTL_MS = 1200;
const MAX_PENDING_EVENTS = 128;

const assetBase = new URL("./", document.baseURI).href;
const canvas = document.querySelector<HTMLCanvasElement>("#fb-canvas")!;
const statusBar = document.getElementById("fb-status")!;
const faultOut = document.getElementById("fb-fault")!;
const rebootBtn = document.getElementById("fb-reboot")!;

const worker = new Worker(
  new URL(import.meta.env.DEV ? "src/worker.ts" : "worker.js", assetBase),
  {
    type: "module",
  },
);

const sessionId =
  (globalThis.crypto && typeof globalThis.crypto.getRandomValues === "function"
    ? globalThis.crypto.getRandomValues(new Uint32Array(1))[0]
    : (Date.now() ^ ((Math.random() * 0xffffffff) >>> 0)) >>> 0) || 1;
const instanceId = 0;
let revocationSeq = 1;

let stopped = false;
let watchdog = 0;
let guestRemaining = 0;
let ioRemaining = 0;
let phaseStart = 0;
let ioWait = false;

function armWatchdog(ms: number, phase: string) {
  clearTimeout(watchdog);
  phaseStart = performance.now();
  watchdog = window.setTimeout(
    () => quarantine("Watchdog expired during " + phase),
    ms,
  );
}
let basePath = "";
let dtUnits = 5;
let softwareFallback = false;
let gpuFeatures = 0,
  textureEdge: number | undefined,
  storageBytes: number | undefined,
  deviceProfile: number[] | undefined;
let useP3 = false;

let vpW = Math.max(
  1,
  Math.round(canvas.clientWidth || window.innerWidth || 1280),
);
let vpH = Math.max(
  1,
  Math.round(canvas.clientHeight || window.innerHeight || 800),
);
let dpr = 1;
let canvasW = vpW;
let canvasH = vpH;
let canvasAspect = vpW / vpH;
let rawFrame: {
  w: number;
  h: number;
  paint: (rect: Rect) => void;
  rect: Rect;
} | null = null;

/* Single-use user gesture window for CLIPBOARD_SET / OPEN_BOARD_PRESET / PRINT_FGS1 */
let gestureArmed = false;
let gestureUntil = 0;

/* History rate limit (<= 10/s) */
const routeTimestamps: number[] = [];

/* Input state & RX event queue */
const pendingEvents: HostEvent[] = [];
let droppedEvents = 0;
let heldMods = 0;
let lastPtrX = 0;
let lastPtrY = 0;
let haveLastPtr = false;
let relativePointer = false;
let quality: ViewerQuality | undefined;
let pointerPending = false;

function lockFromGesture() {
  if (
    !relativePointer ||
    stopped ||
    !canvas.requestPointerLock ||
    pointerPending ||
    document.pointerLockElement ||
    !document.hasFocus() ||
    !navigator.userActivation?.isActive
  )
    return;
  pointerPending = true;
  try {
    canvas.requestPointerLock()?.catch(() => {
      pointerPending = false;
    });
  } catch {
    pointerPending = false;
  }
}

document.addEventListener("pointerlockerror", () => {
  pointerPending = false;
});
document.addEventListener("pointerlockchange", () => {
  haveLastPtr = false;
  pointerPending = false;
  if (document.pointerLockElement === canvas) {
    if (stopped || !relativePointer) document.exitPointerLock();
  } else if (!stopped && relativePointer) {
    quality?.release();
    relativePointer = false;
    pushEvent({
      type: "ptr",
      x: lastPtrX,
      y: lastPtrY,
      dx: 0,
      dy: 0,
      wx: 0,
      wy: 0,
      buttons: 0,
      kind: 4,
    });
  }
});
let tickStartPerf = performance.now();

/* Optional stereo AudioWorklet state */
let roomVoice: ReturnType<typeof earshot> | undefined;
let audioCtx: AudioContext | null = null;
let localMonitor: GainNode | undefined;
let audioNode: AudioWorkletNode | null = null;
let chipPort: MessagePort | undefined;
let roomOrigin = 0;
let lastClock = -Infinity;
let audioInitStarted = false;
let patchRequested = false;
let copyGrant: Slot | undefined, focusedKeys: Slot | undefined;
let midiArmed = false,
  chipReady = false,
  editorFocused = false;
const devices = new AudioDevices((word, stamp) =>
  playEvent({ type: "midi", word }, stamp),
);
type MusicEvent =
  | { type: "midi"; word: number }
  | { type: "typing"; code: number; state: number; mods: number };
const waiting: ChipMessage[] = [];
function playEvent(event: MusicEvent, stamp = performance.now()) {
  const e = {
    ...event,
    stamp: performance.timeOrigin + stamp,
    audioMs: (audioCtx?.currentTime ?? 0) * 1000 + (stamp - performance.now()),
  };
  if (chipReady && chipPort) chipPort.postMessage(e);
  else if (midiArmed) waiting.push(e);
}
function releaseKeys() {
  devices.clearNotes();
  waiting.length = 0;
  if (chipReady) playEvent({ type: "midi", word: 0 });
}
const pianoKey = (code: number) =>
  [
    4, 26, 22, 8, 7, 9, 23, 10, 28, 11, 24, 13, 14, 18, 15, 19, 51, 29, 27, 44,
  ].includes(code);

function showBanner(msg: string, isFault: boolean) {
  faultOut.textContent = msg;
  statusBar.classList.toggle("fallback", !isFault);
  statusBar.hidden = false;
  rebootBtn.hidden = !isFault;
}

function showTransientNotice(msg: string) {
  if (stopped) return;
  showBanner(msg, false);
  setTimeout(() => {
    if (!stopped && !softwareFallback) {
      statusBar.hidden = true;
    } else if (!stopped && softwareFallback) {
      showBanner("SOFTWARE WINDING FALLBACK: WEBGPU UNAVAILABLE", false);
    }
  }, 2400);
}

rebootBtn.addEventListener("click", () => {
  location.reload();
});

function stopRoot() {
  if (stopped) return;
  stopped = true;
  if (document.pointerLockElement === canvas) document.exitPointerLock();
  clearTimeout(watchdog);
  gestureArmed = false;
  revocationSeq = (revocationSeq + 1) >>> 0;
  try {
    worker.onmessage = null;
    worker.onerror = null;
    worker.terminate();
  } catch {
    /* ignore */
  }
  devices.close();
  roomVoice?.stop();
  audioCtx?.close().catch(() => {});
}

function quarantine(reason: unknown) {
  if (stopped) return;
  stopRoot();
  showBanner("COMPUTER HALTED: " + String(reason), true);
  console.error("Computer fault:", reason);
}

// Capture the requesting worker and its lease without arming the input watchdog.
function downloadTo(
  owner: Worker,
  { session, instanceId: leaseId, revocationSeq: leaseRevocation }: Lease,
) {
  return (download: Readback) =>
    owner.postMessage(
      {
        session,
        instanceId: leaseId,
        revocationSeq: leaseRevocation,
        download,
      },
      download.bytes ? [download.bytes.buffer] : [],
    );
}

function sendWorker(
  msg: Request,
  timeoutMs: number,
  transfers: Transferable[] = [],
) {
  if (stopped) return;
  guestRemaining = timeoutMs;
  ioRemaining = BOOT_WATCHDOG_MS;
  ioWait = false;
  armWatchdog(
    timeoutMs,
    msg.tick ? "cartridge tick" : msg.ack ? "frame commit" : "boot",
  );
  worker.postMessage(
    {
      ...msg,
      session: sessionId,
      instanceId,
      revocationSeq,
    },
    transfers,
  );
}

function armGesture() {
  gestureArmed = true;
  gestureUntil = performance.now() + GESTURE_TTL_MS;
  if (patchRequested && !audioInitStarted) void ensureAudio();
  if (audioCtx && audioCtx.state === "suspended") {
    audioCtx.resume().catch(() => {});
  }
}

function consumeGesture() {
  if (!gestureArmed || performance.now() > gestureUntil) {
    gestureArmed = false;
    return false;
  }
  gestureArmed = false;
  return true;
}

function pushEvent(ev: HostEvent) {
  if (quality?.input(ev, vpW, vpH)) return false;
  if (rawFrame && ev.type === "ptr") {
    // Invert the same physical viewport used for standalone pixels. Relative
    // motion and wheel deltas remain in the original input units.
    const { x, y, w, h } = rawFrame.rect;
    ev.x = (ev.x * canvasW - x * vpW) / w;
    ev.y = (ev.y * canvasH - y * vpH) / h;
    if (
      (ev.kind === 1 || ev.kind === 3) &&
      (ev.x < 0 || ev.x >= vpW || ev.y < 0 || ev.y >= vpH)
    )
      return false;
  }
  ev.subtickUs = Math.max(
    0,
    Math.round((performance.now() - tickStartPerf) * 1000),
  );
  if (pendingEvents.length < MAX_PENDING_EVENTS) {
    pendingEvents.push(ev);
  } else {
    droppedEvents++;
  }
  return true;
}

function stripBasePath(pathname: string, base: string) {
  let p = pathname || "/";
  if (base && (p === base || p.startsWith(base + "/"))) {
    p = p.slice(base.length) || "/";
  }
  if (!p.startsWith("/")) p = "/" + p;
  if (p.length > 1 && p.endsWith("/")) p = p.slice(0, -1);
  return p;
}

// Pass only IDs to the compositor. It resolves them against its own catalog.
function resolveInitialRoute() {
  const h = location.hash || "";
  if (h.length > 1) {
    const m = /^#(room|exhibit|canvas)=([a-z0-9_-]{1,32})$/.exec(h);
    if (m) return "/" + m[1] + "/" + m[2];
    const selectedLayout =
      /^#(tiles|desk|canvas)=([a-z0-9_-]+(?:,[a-z0-9_-]+)*)$/.exec(h);
    if (selectedLayout && h.length <= 127)
      return "/" + selectedLayout[1] + "/" + selectedLayout[2];
  }
  return stripBasePath(location.pathname, basePath);
}

function encodeMods(e: KeyboardEvent | MouseEvent) {
  return (
    (e.shiftKey ? 1 : 0) |
    (e.ctrlKey ? 2 : 0) |
    (e.altKey ? 4 : 0) |
    (e.metaKey ? 8 : 0)
  );
}

/* Canonical USB HID Usage Page 0x07 codes (RFD 0019 §5.5). */
const HID_PAGE7_BY_CODE: Record<string, number> = {
  Enter: 40,
  NumpadEnter: 40,
  Escape: 41,
  Backspace: 42,
  Tab: 43,
  Space: 44,
  Minus: 45,
  Equal: 46,
  BracketLeft: 47,
  BracketRight: 48,
  Backslash: 49,
  Semicolon: 51,
  Quote: 52,
  Backquote: 53,
  Comma: 54,
  Period: 55,
  Slash: 56,
  CapsLock: 57,
  Insert: 73,
  Home: 74,
  PageUp: 75,
  Delete: 76,
  End: 77,
  PageDown: 78,
  ArrowRight: 79,
  ArrowLeft: 80,
  ArrowDown: 81,
  ArrowUp: 82,
};

function mapKeyCode(e: KeyboardEvent) {
  const c = e.code || "";
  if (HID_PAGE7_BY_CODE[c] !== undefined) return HID_PAGE7_BY_CODE[c];
  if (c.startsWith("Key") && c.length === 4) {
    const ch = c.charCodeAt(3);
    if (ch >= 65 && ch <= 90) return 4 + (ch - 65);
  }
  if (c.startsWith("Digit") && c.length === 6) {
    const d = c.charCodeAt(5);
    if (d >= 49 && d <= 57) return 30 + (d - 49);
    if (d === 48) return 39;
  }
  if (c.startsWith("F") && c.length >= 2 && c.length <= 3) {
    const fn = parseInt(c.slice(1), 10);
    if (fn >= 1 && fn <= 12) return 57 + fn;
  }
  /* Fallback for synthetic key events without KeyboardEvent.code */
  const k = e.key || "";
  if (HID_PAGE7_BY_CODE[k] !== undefined) return HID_PAGE7_BY_CODE[k];
  if (k === " ") return 44;
  if (k.length === 1) {
    const ch = k.toUpperCase().charCodeAt(0);
    if (ch >= 65 && ch <= 90) return 4 + (ch - 65);
    if (ch >= 49 && ch <= 57) return 30 + (ch - 49);
    if (ch === 48) return 39;
    if (k === "-") return 45;
    if (k === "=") return 46;
    if (k === "[") return 47;
    if (k === "]") return 48;
    if (k === "\\") return 49;
    if (k === ";") return 51;
    if (k === "'") return 52;
    if (k === "`") return 53;
    if (k === ",") return 54;
    if (k === ".") return 55;
    if (k === "/") return 56;
  }
  return 0;
}

const reservedDownCodes = new Set<number>();

// Software can cap each backing dimension independently. Fit on the visible
// canvas, then snap the rectangle to whole backing pixels.
function fitImage(w: number, h: number) {
  const ratio = w / h / canvasAspect;
  w = Math.max(1, Math.round(canvasW * Math.min(1, ratio)));
  h = Math.max(1, Math.round(canvasH * Math.min(1, 1 / ratio)));
  return {
    x: Math.floor((canvasW - w) / 2),
    y: Math.floor((canvasH - h) / 2),
    w,
    h,
  };
}

function presentRaw(w: number, h: number, paint: (r: Rect) => void) {
  const rect = fitImage(w, h);
  rawFrame = { w, h, paint, rect };
  paint(rect);
}

function updateCanvasSize(emitEvent: boolean) {
  const rect = canvas.getBoundingClientRect();
  const nextW = Math.max(
    1,
    Math.round(rect.width || window.innerWidth || 1280),
  );
  const nextH = Math.max(
    1,
    Math.round(rect.height || window.innerHeight || 800),
  );
  const rawDpr = softwareFallback
    ? 1
    : Math.min(8, Math.max(0.25, window.devicePixelRatio || 1));
  const clampedW = softwareFallback ? Math.min(1280, nextW) : nextW;
  const clampedH = softwareFallback ? Math.min(800, nextH) : nextH;
  const pxW = Math.max(1, Math.round(clampedW * rawDpr));
  const pxH = Math.max(1, Math.round(clampedH * rawDpr));

  const changed =
    clampedW !== vpW ||
    clampedH !== vpH ||
    rawDpr !== dpr ||
    pxW !== canvasW ||
    pxH !== canvasH;
  const aspectChanged = nextW / nextH !== canvasAspect;
  canvasAspect = nextW / nextH;
  vpW = clampedW;
  vpH = clampedH;
  dpr = rawDpr;
  canvasW = pxW;
  canvasH = pxH;

  if (canvas.width !== canvasW) canvas.width = canvasW;
  if (canvas.height !== canvasH) canvas.height = canvasH;
  if (rawFrame && (changed || aspectChanged)) {
    presentRaw(rawFrame.w, rawFrame.h, rawFrame.paint);
  }

  if (emitEvent && changed) {
    pushEvent({
      type: "viewport",
      w: vpW,
      h: vpH,
      dprX100: Math.round(dpr * 100),
    });
  }
}

/* --- Input Listeners --- */

window.addEventListener("keydown", (e) => {
  if (stopped || e.isComposing) return;
  const mods = encodeMods(e);
  heldMods = mods;
  if (!e.repeat) armGesture();

  const code = mapKeyCode(e);
  if (midiArmed && !editorFocused && !(mods & 14)) {
    if (code === 41) releaseKeys();
    if (code === 16) {
      if (!e.repeat) void devices.connectMidi();
      e.preventDefault();
      return;
    }
    if (pianoKey(code)) {
      e.preventDefault();
      if (!e.repeat)
        playEvent({ type: "typing", code, state: 1, mods }, e.timeStamp);
      return;
    }
  }
  if ((e.metaKey || e.ctrlKey) && !e.altKey) {
    const low = e.key ? e.key.toLowerCase() : "";
    if (
      editorFocused &&
      (low === "c" || low === "x") &&
      !e.repeat &&
      e.isTrusted
    )
      copyGrant = focusedKeys;
    if (
      (roomVoice?.editor && (low === "s" || low === "z" || low === "y")) ||
      (editorFocused &&
        (low === "x" ||
          low === "a" ||
          low === "z" ||
          low === "f" ||
          (low === "r" && e.ctrlKey) ||
          low === "enter"))
    ) {
      e.preventDefault();
      pushEvent({ type: "key", code, state: e.repeat ? 2 : 1, mods });
      return;
    }
    if (low === "f") {
      e.preventDefault();
      if (code) reservedDownCodes.add(code);
      pushEvent({ type: "intent", intent: FE_RX_INTENT_FIND_OPEN, text: "" });
      return;
    }
    if (low === "p") {
      e.preventDefault();
      if (code) reservedDownCodes.add(code);
      pushEvent({ type: "intent", intent: FE_RX_INTENT_PRINT_REQ, text: "" });
      return;
    }
    if (low === "c") {
      e.preventDefault();
      pushEvent({ type: "key", code: 6, state: e.repeat ? 2 : 1, mods });
      return;
    }
    /* Reserve browser/OS chords (reload, address bar, paste, tab switch, zoom, devtools) symmetrically */
    if (code) reservedDownCodes.add(code);
    return;
  }

  if (code !== 0) {
    if (
      code === 40 ||
      code === 41 ||
      code === 42 ||
      code === 43 ||
      code === 44 ||
      code === 56 ||
      (code >= 74 && code <= 82)
    ) {
      e.preventDefault();
    }
    pushEvent({ type: "key", code, state: e.repeat ? 2 : 1, mods });
  }

  if (
    !e.ctrlKey &&
    !e.metaKey &&
    (!e.altKey || editorFocused) &&
    e.key &&
    Array.from(e.key).length === 1
  ) {
    const cp = e.key.charCodeAt(0);
    if (cp >= 0x20 && cp !== 0x7f) {
      pushEvent({ type: "text", text: e.key });
    }
  }
});

window.addEventListener("keyup", (e) => {
  if (stopped || e.isComposing) return;
  const mods = encodeMods(e);
  heldMods = mods;
  const code = mapKeyCode(e);
  if (code !== 0) {
    if (reservedDownCodes.delete(code)) return;
    if (midiArmed && pianoKey(code)) {
      playEvent({ type: "typing", code, state: 0, mods }, e.timeStamp);
      if (!editorFocused) return;
    }
    pushEvent({ type: "key", code, state: 0, mods });
  }
});

window.addEventListener("blur", () => {
  releaseKeys();
  reservedDownCodes.clear();
  if (haveLastPtr) {
    pushEvent({
      type: "ptr",
      x: lastPtrX,
      y: lastPtrY,
      dx: 0,
      dy: 0,
      wx: 0,
      wy: 0,
      buttons: 0,
      kind: 4,
    });
  }
  heldMods = 0;
  haveLastPtr = false;
});

window.addEventListener("compositionend", (e) => {
  if (!stopped && editorFocused && e.data)
    pushEvent({
      type: "intent",
      intent: FE_RX_INTENT_PASTE_UTF8,
      text: e.data,
    });
});

window.addEventListener("paste", (e) => {
  if (stopped) return;
  const raw = e.clipboardData ? e.clipboardData.getData("text/plain") : "";
  if (!raw) return;
  e.preventDefault();
  const enc = new TextEncoder();
  if (editorFocused) pushEvent({ type: "key", code: 25, state: 1, mods: 2 });
  const bytes = enc.encode(raw);
  const decoder = new TextDecoder();
  for (let at = 0; at < bytes.length;) {
    let end = Math.min(bytes.length, at + 14336);
    while (end < bytes.length && (bytes[end] & 0xc0) === 0x80) end--;
    pushEvent({
      type: "intent",
      intent: FE_RX_INTENT_PASTE_UTF8,
      text: decoder.decode(bytes.subarray(at, end)),
    });
    at = end;
  }
  if (editorFocused) pushEvent({ type: "key", code: 25, state: 0, mods: 2 });
});

window.addEventListener("popstate", () => {
  if (stopped) return;
  pushEvent({
    type: "intent",
    intent: FE_RX_INTENT_ROUTE_OPEN,
    text: resolveInitialRoute(),
  });
});

window.addEventListener("hashchange", () => {
  if (stopped) return;
  pushEvent({
    type: "intent",
    intent: FE_RX_INTENT_ROUTE_OPEN,
    text: resolveInitialRoute(),
  });
});

function pointerCoords(e: MouseEvent) {
  if (document.pointerLockElement === canvas) {
    return { x: vpW / 2, y: vpH / 2, dx: e.movementX, dy: e.movementY };
  }
  const rect = canvas.getBoundingClientRect();
  const scaleX = rect.width > 0 ? vpW / rect.width : 1;
  const scaleY = rect.height > 0 ? vpH / rect.height : 1;
  const x = (e.clientX - rect.left) * scaleX;
  const y = (e.clientY - rect.top) * scaleY;
  const dx = haveLastPtr ? x - lastPtrX : 0;
  const dy = haveLastPtr ? y - lastPtrY : 0;
  lastPtrX = x;
  lastPtrY = y;
  haveLastPtr = true;
  return { x, y, dx, dy };
}

canvas.addEventListener("contextmenu", (e) => e.preventDefault());

canvas.addEventListener("pointermove", (e) => {
  if (stopped) return;
  const p = pointerCoords(e);
  const btns = e.buttons & 7;
  pushEvent({
    type: "ptr",
    x: p.x,
    y: p.y,
    dx: p.dx,
    dy: p.dy,
    wx: 0,
    wy: 0,
    buttons: btns,
    kind: 0,
  });
});

canvas.addEventListener("pointerdown", (e) => {
  if (stopped) return;
  const p = pointerCoords(e);
  const btns = e.buttons & 7;
  if (
    !pushEvent({
      type: "ptr",
      x: p.x,
      y: p.y,
      dx: p.dx,
      dy: p.dy,
      wx: 0,
      wy: 0,
      buttons: btns,
      kind: 1,
    })
  )
    return;
  if (e.isTrusted) lockFromGesture();
  armGesture();
  canvas.focus({ preventScroll: true });
  try {
    canvas.setPointerCapture(e.pointerId);
  } catch {
    /* ignore */
  }
});

canvas.addEventListener("pointerup", (e) => {
  if (stopped) return;
  const p = pointerCoords(e);
  const btns = e.buttons & 7;
  pushEvent({
    type: "ptr",
    x: p.x,
    y: p.y,
    dx: p.dx,
    dy: p.dy,
    wx: 0,
    wy: 0,
    buttons: btns,
    kind: 2,
  });
});

canvas.addEventListener("pointerleave", (e) => {
  if (document.pointerLockElement === canvas) return;
  if (stopped) return;
  const p = pointerCoords(e);
  haveLastPtr = false;
  pushEvent({
    type: "ptr",
    x: p.x,
    y: p.y,
    dx: 0,
    dy: 0,
    wx: 0,
    wy: 0,
    buttons: 0,
    kind: 4,
  });
});

canvas.addEventListener(
  "wheel",
  (e) => {
    if (stopped) return;
    e.preventDefault();
    const p = pointerCoords(e);
    let mul = 1;
    if (e.deltaMode === 1) mul = 16;
    else if (e.deltaMode === 2) mul = vpH;
    pushEvent({
      type: "ptr",
      x: p.x,
      y: p.y,
      dx: 0,
      dy: 0,
      wx: e.deltaX * mul,
      wy: e.deltaY * mul,
      wheelMods: encodeMods(e),
      buttons: e.buttons & 7,
      kind: 3,
    });
  },
  { passive: false },
);

const resizeObs = new ResizeObserver(() => {
  updateCanvasSize(true);
});
resizeObs.observe(canvas);

/* --- AudioWorklet Lazy Setup --- */

async function ensureAudio() {
  if (audioInitStarted || typeof AudioContext === "undefined") return;
  audioInitStarted = true;
  try {
    // Ask for the shortest render period. A browser can clamp the hint.
    const ctx = new AudioContext({ sampleRate: 48000, latencyHint: 0 });
    audioCtx = ctx;
    void ctx.resume().catch(() => {});
    await ctx.audioWorklet.addModule(
      new URL(
        import.meta.env.DEV ? "src/audio-worklet.ts" : "audio-worklet.js",
        assetBase,
      ),
    );
    const node = new AudioWorkletNode(ctx, "fb-host-audio-sink", {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [2],
    });
    localMonitor = ctx.createGain();
    node.connect(localMonitor);
    localMonitor.connect(ctx.destination);
    audioNode = node;
    if (patchRequested) devices.attach(ctx);
  } catch (err) {
    audioInitStarted = false;
    void audioCtx?.close();
    audioCtx = null;
    console.warn("AudioWorklet unavailable:", err);
  }
}

function pushAudioChunks(chunks: Frame["audioChunks"]) {
  if (!chunks || chunks.length === 0) return;
  if (!audioInitStarted) {
    ensureAudio();
    return;
  }
  if (!audioCtx || !audioNode || audioCtx.state !== "running") return;
  for (let i = 0; i < chunks.length; i++) {
    const ch = chunks[i];
    audioNode.port.postMessage(
      { type: "pcm", channels: ch.channels, samples: ch.samples },
      [ch.samples.buffer],
    );
  }
}

/* --- Atomic Post-Publish Layer-2 Host Intent Executor --- */

function executePrintSvg(svgBytes: Bytes) {
  const blob = new Blob([svgBytes], { type: "image/svg+xml" });
  const blobUrl = URL.createObjectURL(blob);
  const iframe = document.createElement("iframe");
  iframe.setAttribute("sandbox", "allow-same-origin allow-modals");
  iframe.style.position = "fixed";
  iframe.style.width = "0";
  iframe.style.height = "0";
  iframe.style.border = "0";
  iframe.style.visibility = "hidden";
  document.body.appendChild(iframe);

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    URL.revokeObjectURL(blobUrl);
    if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
  };

  const doc = iframe.contentDocument;
  if (!doc) {
    cleanup();
    return;
  }
  doc.open();
  doc.write(
    "<!doctype html><style>@page{margin:0}body{margin:0}img{width:100%;height:auto;display:block}</style><body></body>",
  );
  doc.close();
  const img = doc.createElement("img");
  img.alt = "Computer display";
  img.addEventListener("load", () => {
    try {
      iframe.contentWindow!.addEventListener("afterprint", cleanup, {
        once: true,
      });
      iframe.contentWindow!.focus();
      iframe.contentWindow!.print();
    } catch (err) {
      console.warn("Print dialog failed:", err);
      cleanup();
    }
    setTimeout(cleanup, 60000);
  });
  img.addEventListener("error", cleanup);
  img.src = blobUrl;
  doc.body.appendChild(img);
}

function executeIntents(intents: Frame["intents"]) {
  if (!intents || intents.length === 0) return;
  let printedThisTick = false;

  for (let i = 0; i < intents.length; i++) {
    const it = intents[i];
    if (it.kind === FE_INTENT_CLIPBOARD_SET) {
      if (!consumeGesture()) continue;
      if (
        navigator.clipboard &&
        typeof navigator.clipboard.writeText === "function"
      ) {
        navigator.clipboard.writeText(it.text ?? "").catch((err) => {
          console.warn("Clipboard write denied:", err);
          showTransientNotice("Clipboard write blocked by browser policy.");
        });
      }
    } else if (it.kind === FE_INTENT_ROUTE_SET) {
      if (
        typeof it.path !== "string" ||
        !/^\/(?:[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*)?$/.test(it.path)
      ) {
        continue;
      }
      const now = performance.now();
      while (routeTimestamps.length > 0 && now - routeTimestamps[0] > 1000) {
        routeTimestamps.shift();
      }
      if (routeTimestamps.length >= 10) continue;
      routeTimestamps.push(now);

      const cleanTitle = (it.title || "")
        .replace(/[^\x20-\x7e\x80-\uFFFF]/g, "")
        .slice(0, 128);
      if (cleanTitle) document.title = cleanTitle;

      const fullPath = basePath
        ? it.path === "/"
          ? basePath + "/"
          : basePath + it.path
        : it.path;
      if (fullPath !== location.pathname) {
        history.pushState({ path: it.path }, "", fullPath);
      }
    } else if (it.kind === FE_INTENT_OPEN_BOARD_PRESET) {
      if (!consumeGesture()) continue;
      if (
        typeof it.preset === "string" &&
        /^[a-z0-9_]{1,64}$/.test(it.preset)
      ) {
        window.open(
          "/board?preset=" + it.preset,
          "_blank",
          "noopener,noreferrer",
        );
      }
    } else if (it.kind === FE_INTENT_PRINT_FGS1) {
      if (printedThisTick || !it.svg || !consumeGesture()) continue;
      printedThisTick = true;
      executePrintSvg(it.svg);
    }
  }
}

/* --- WebGPU Presenter (Slug + RGBA8 + Indexed) --- */

async function initWebGpuDisplay() {
  if (!navigator.gpu) return null;
  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter) return null;
  const device = await requestGpuDevice(adapter, true);
  ({ gpuFeatures, storageBytes, textureEdge, deviceProfile } =
    gpuOffer(device));
  device.lost.then((info) => quarantine("WebGPU device lost: " + info.message));
  device.addEventListener("uncapturederror", (e) =>
    quarantine("WebGPU error: " + e.error.message),
  );

  const ctx = canvas.getContext("webgpu");
  if (!ctx) return null;
  const format = navigator.gpu.getPreferredCanvasFormat();
  try {
    ctx.configure({
      device,
      format,
      colorSpace: "display-p3",
      alphaMode: "opaque",
    });
    useP3 = true;
  } catch {
    ctx.configure({ device, format, colorSpace: "srgb", alphaMode: "opaque" });
    useP3 = false;
  }

  if (!new URL(location.href).searchParams.get("cart"))
    quality = viewerQuality(sessionCore(), device);
  return gpuDisplay(
    device,
    format,
    async (name) => {
      const response = await fetch(new URL(name, assetBase), {
        cache: "no-store",
      });
      if (!response.ok) throw new Error("Missing shader " + name);
      return response.text();
    },
    {
      ctx,
      quality,
      fitImage,
      presentRaw,
      viewport: () => ({ canvasW, canvasH, vpW, vpH, dpr }),
      forgetRaw: () => {
        rawFrame = null;
      },
    },
  );
}
function pixels(frame: Frame, palette: Bytes) {
  const indexed = frame.indexedUploads?.at(-1);
  if (!indexed) return frame.rgbaUploads?.at(-1) ?? frame.swFrame;
  const { w, h, indices } = indexed;
  if (indexed.palette?.byteLength === 768) palette.set(indexed.palette);
  const rgba = new Uint8Array(w * h * 4);
  for (let i = 0; i < indices.length; i++) {
    const p = indices[i] * 3;
    rgba[i * 4] = palette[p];
    rgba[i * 4 + 1] = palette[p + 1];
    rgba[i * 4 + 2] = palette[p + 2];
    rgba[i * 4 + 3] = 255;
  }
  return { w, h, rgba };
}

/* --- Bounded Canvas2D Fallback Presenter --- */

function initCanvas2dFallback() {
  softwareFallback = true;
  useP3 = false;
  updateCanvasSize(false);
  showBanner("SOFTWARE WINDING FALLBACK: WEBGPU UNAVAILABLE", false);

  const ctx2d = canvas.getContext("2d");
  if (!ctx2d) throw new Error("Canvas2D context unavailable");
  const scratch = document.createElement("canvas");
  scratch.width = 320;
  scratch.height = 240;
  const sctx = scratch.getContext("2d")!;
  const lastPalette = new Uint8Array(768);

  function blitRgba(rgba: Bytes, w: number, h: number) {
    if (scratch.width !== w || scratch.height !== h) {
      scratch.width = w;
      scratch.height = h;
    }
    const img = new ImageData(
      new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, rgba.byteLength),
      w,
      h,
    );
    sctx.putImageData(img, 0, 0);
  }

  function paintSoftware({ x, y, w, h }: Rect) {
    ctx2d!.fillStyle = "#0f0f0f";
    ctx2d!.fillRect(0, 0, canvasW, canvasH);
    ctx2d!.imageSmoothingEnabled = false;
    ctx2d!.drawImage(scratch, x, y, w, h);
  }

  return {
    prepare() {
      if (window.__fbFailNextPrepare) {
        window.__fbFailNextPrepare = false;
        return false;
      }
      return true;
    },
    drawPost(rgbaBuf: ArrayBuffer) {
      blitRgba(new Uint8Array(rgbaBuf), 320, 240);
      paintSoftware(fitImage(320, 240));
    },
    drawFrame(frame: Frame) {
      const image = pixels(frame, lastPalette);
      if (!image) return;
      blitRgba(image.rgba, image.w, image.h);
      if (image === frame.swFrame) {
        rawFrame = null;
        paintSoftware({ x: 0, y: 0, w: canvasW, h: canvasH });
      } else {
        presentRaw(image.w, image.h, paintSoftware);
      }
    },
    createChildTarget() {
      const palette = new Uint8Array(768);
      return {
        prepare: () => true,
        drawPost: (bytes: ArrayBuffer) => ({
          w: 320,
          h: 240,
          rgba: new Uint8Array(bytes),
        }),
        drawFrame: (frame: Frame) => pixels(frame, palette),
        destroy() {},
      };
    },
    bindImportedSurface: () => {},
    unbindImportedSurface: () => {},
  };
}

const FBN1_MAGIC = 0x314e4246;
const FNET_EVENT_ID = 0x464e4554;
const FBN1_MAX_RECORDS = 256;

const GLOBE_HUBS = [
  { code: "NYC", lat: 40.71, lon: -74.01 },
  { code: "YYZ", lat: 43.65, lon: -79.38 },
  { code: "YYT", lat: 47.56, lon: -52.71 },
  { code: "LON", lat: 51.51, lon: -0.13 },
  { code: "AMS", lat: 52.37, lon: 4.9 },
  { code: "FRA", lat: 50.11, lon: 8.68 },
  { code: "PAR", lat: 48.86, lon: 2.35 },
  { code: "STO", lat: 59.33, lon: 18.07 },
  { code: "TYO", lat: 35.68, lon: 139.65 },
  { code: "ICN", lat: 37.57, lon: 126.98 },
  { code: "TPE", lat: 25.03, lon: 121.57 },
  { code: "SIN", lat: 1.35, lon: 103.82 },
  { code: "SYD", lat: -33.87, lon: 151.21 },
  { code: "BOM", lat: 19.08, lon: 72.88 },
  { code: "SFO", lat: 37.77, lon: -122.42 },
  { code: "LAX", lat: 34.05, lon: -118.24 },
  { code: "GRU", lat: -23.55, lon: -46.63 },
  { code: "MEX", lat: 19.43, lon: -99.13 },
  { code: "LOS", lat: 6.52, lon: 3.38 },
  { code: "CPT", lat: -33.92, lon: 18.42 },
];

const WIKI_ORIGIN_BY_PREFIX: Record<string, number[]> = {
  en: [37.77, -122.42],
  de: [50.11, 8.68],
  fr: [48.86, 2.35],
  es: [40.42, -3.7],
  ja: [35.68, 139.65],
  zh: [25.03, 121.57],
  pt: [-23.55, -46.63],
  ru: [55.76, 37.62],
  it: [41.9, 12.5],
  ko: [37.57, 126.98],
  pl: [52.23, 21.01],
  nl: [52.37, 4.9],
  sv: [59.33, 18.07],
  ar: [30.04, 31.24],
  hi: [19.08, 72.88],
};

function clampQ7Lat(deg: number) {
  const v = Number.isFinite(deg) ? Math.round(deg * 128) : 0;
  return Math.max(-11520, Math.min(11520, v));
}

function clampQ7Lon(deg: number) {
  const v = Number.isFinite(deg) ? Math.round(deg * 128) : 0;
  return Math.max(-23040, Math.min(23040, v));
}

function encodeFbn1Snapshot(st: Snapshot) {
  const count = Math.min(FBN1_MAX_RECORDS, st.records.length);
  const buf = new ArrayBuffer(48 + count * 32);
  const u8 = new Uint8Array(buf);
  const dv = new DataView(buf);
  const unixSec = Math.max(0, Math.floor(st.updatedUnixS || Date.now() / 1000));
  dv.setUint32(0, FBN1_MAGIC, true);
  dv.setUint16(4, 1, true);
  dv.setUint16(6, st.feedId & 0xffff, true);
  dv.setUint32(8, st.provMask >>> 0, true);
  dv.setUint32(12, st.seq >>> 0, true);
  dv.setUint32(16, st.dropped >>> 0, true);
  dv.setUint16(20, count, true);
  dv.setUint16(22, st.flags & 0xffff, true);
  dv.setUint32(24, st.statusCode >>> 0, true);
  dv.setUint32(28, st.eventsPerMin >>> 0, true);
  dv.setUint32(32, (unixSec % 0x100000000) >>> 0, true);
  dv.setUint32(36, Math.floor(unixSec / 0x100000000) >>> 0, true);
  dv.setUint32(40, 0, true);
  dv.setUint32(44, 0, true);
  for (let i = 0; i < count; i++) {
    const r = st.records[i];
    const off = 48 + i * 32;
    dv.setUint32(off, r.timeMs >>> 0, true);
    dv.setInt16(off + 4, clampQ7Lat(r.lat0), true);
    dv.setInt16(off + 6, clampQ7Lon(r.lon0), true);
    dv.setInt16(off + 8, clampQ7Lat(r.lat1), true);
    dv.setInt16(off + 10, clampQ7Lon(r.lon1), true);
    u8[off + 12] = r.kind & 0xff;
    u8[off + 13] = r.flags & 0xff;
    dv.setUint16(off + 14, Math.max(0, Math.min(1000, r.mag | 0)), true);
    const tag = typeof r.tag === "string" ? r.tag : "";
    for (let j = 0; j < 16 && j < tag.length; j++) {
      const ch = tag.charCodeAt(j);
      u8[off + 16 + j] = ch >= 0x20 && ch <= 0x7e ? ch : 0x20;
    }
  }
  return u8;
}

function buildReplayRecords(feedId: number, tickSeed: number) {
  const out = [];
  const total = feedId === 3 ? 28 : 44;
  let s =
    ((tickSeed * 2654435761) ^ (feedId === 3 ? 0x9e3779b9 : 0x517cc1b7)) >>> 0;
  const nextU32 = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s;
  };
  const asns = [
    "AS13335",
    "AS15169",
    "AS3356",
    "AS174",
    "AS2914",
    "AS6939",
    "AS3257",
    "AS1299",
  ];
  for (let i = 0; i < total; i++) {
    const aIdx = nextU32() % GLOBE_HUBS.length;
    let bIdx = nextU32() % GLOBE_HUBS.length;
    if (bIdx === aIdx) bIdx = (bIdx + 3) % GLOBE_HUBS.length;
    const a = GLOBE_HUBS[aIdx];
    const b = GLOBE_HUBS[bIdx];
    const mag = 160 + (nextU32() % 820);
    const high = mag >= 720 ? 2 : 0;
    const timeMs = (tickSeed * 1500 + i * 240) >>> 0;
    if (feedId === 3) {
      const asnA = asns[aIdx % asns.length];
      const asnB = asns[bIdx % asns.length];
      out.push({
        timeMs,
        lat0: a.lat,
        lon0: a.lon,
        lat1: b.lat,
        lon1: b.lon,
        kind: 3,
        flags: 1 | high,
        mag,
        tag: (asnA + ">" + asnB).slice(0, 16),
      });
    } else {
      const dollars = 18 + (nextU32() % 480);
      out.push({
        timeMs,
        lat0: a.lat,
        lon0: a.lon,
        lat1: b.lat,
        lon1: b.lon,
        kind: 0,
        flags: 1 | high,
        mag,
        tag: (a.code + ">" + b.code + " $" + dollars).slice(0, 16),
      });
    }
  }
  return out;
}

/* Browser RequestServer shim (RFD 0025): feeds exact FBN1 bytes into /mnt/net/0/stream.fgs1. */
function createBrowserGlobeNet(onSnapshot: (bytes: Bytes) => void) {
  let closed = false;
  let feedId = 0;
  let paused = false;
  let seq = 0;
  let dropped = 0;
  let replayStep = 0;
  let provMask = 0x06;
  let flags = 1;
  let statusCode = 0;
  let eventsPerMin = 420;
  let updatedUnixS = Math.floor(Date.now() / 1000);
  let records = buildReplayRecords(0, 0);
  let timer = 0;
  let abortCtrl: AbortController | null = null;
  let eventSrc: EventSource | null = null;

  function emit() {
    if (closed) return;
    seq = (seq + 1) >>> 0;
    const f = (flags & ~16) | (paused ? 16 : 0);
    onSnapshot(
      encodeFbn1Snapshot({
        feedId,
        provMask,
        seq,
        dropped,
        flags: f,
        statusCode,
        eventsPerMin,
        updatedUnixS,
        records,
      }),
    );
  }

  function stopLive() {
    if (abortCtrl) {
      try {
        abortCtrl.abort();
      } catch {
        /* ignore */
      }
      abortCtrl = null;
    }
    if (eventSrc) {
      try {
        eventSrc.close();
      } catch {
        /* ignore */
      }
      eventSrc = null;
    }
  }

  async function fetchUsgs() {
    stopLive();
    const myFeed = 1;
    flags = 2; /* FETCHING */
    emit();
    const ctrl = new AbortController();
    abortCtrl = ctrl;
    const to = window.setTimeout(() => ctrl.abort(), 8000);
    try {
      const res = await fetch(
        "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_hour.geojson",
        {
          signal: ctrl.signal,
          credentials: "omit",
          cache: "no-store",
        },
      );
      clearTimeout(to);
      if (closed || feedId !== myFeed) return;
      statusCode = res.status >>> 0;
      if (!res.ok) throw new Error("USGS HTTP " + res.status);
      const raw = await res.text();
      if (raw.length > 512 * 1024) {
        dropped++;
        throw new Error("USGS body exceeds cap");
      }
      const doc = JSON.parse(raw);
      const feats = Array.isArray(doc?.features) ? doc.features : [];
      const nextRecs = [];
      const nowMs = Date.now() >>> 0;
      for (let i = 0; i < feats.length && nextRecs.length < 96; i++) {
        const f = feats[i];
        const coords = f?.geometry?.coordinates;
        if (!Array.isArray(coords) || coords.length < 2) continue;
        const lon = Number(coords[0]);
        const lat = Number(coords[1]);
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
        const mRaw = Number(f?.properties?.mag);
        const mVal = Number.isFinite(mRaw) ? Math.max(0, mRaw) : 1.0;
        const place = String(f?.properties?.place || "SEISMIC")
          .replace(/^.*of\s+/i, "")
          .slice(0, 10);
        nextRecs.push({
          timeMs: (nowMs - i * 400) >>> 0,
          lat0: lat,
          lon0: lon,
          lat1: lat,
          lon1: lon,
          kind: 1,
          flags: mVal >= 3.5 ? 2 : 0,
          mag: Math.min(1000, Math.round(mVal * 140)),
          tag: ("M" + mVal.toFixed(1) + " " + place).slice(0, 16),
        });
      }
      if (nextRecs.length === 0) {
        nextRecs.push({
          timeMs: nowMs,
          lat0: 35.68,
          lon0: 139.65,
          lat1: 35.68,
          lon1: 139.65,
          kind: 1,
          flags: 0,
          mag: 220,
          tag: "USGS QUIET 1H",
        });
      }
      records = nextRecs;
      provMask = 0x10;
      flags = 1;
      eventsPerMin = Math.max(1, nextRecs.length);
      updatedUnixS = Math.floor(Date.now() / 1000);
      emit();
    } catch {
      clearTimeout(to);
      if (closed || feedId !== myFeed) return;
      dropped++;
      provMask = 0x06;
      flags = 4; /* STALE_FALLBACK */
      if (records.length === 0) records = buildReplayRecords(0, replayStep);
      emit();
    }
  }

  function startWikiSse() {
    stopLive();
    const myFeed = 2;
    provMask = 0x10;
    flags = 2;
    statusCode = 0;
    records = [];
    emit();
    if (typeof EventSource !== "function") {
      provMask = 0x06;
      flags = 4;
      records = buildReplayRecords(0, replayStep);
      emit();
      return;
    }
    try {
      const es = new EventSource(
        "https://stream.wikimedia.org/v2/stream/recentchange",
      );
      eventSrc = es;
      let lastPush = 0;
      es.addEventListener("open", () => {
        if (closed || feedId !== myFeed) return;
        statusCode = 200;
        flags = 1;
        emit();
      });
      es.addEventListener("message", (ev) => {
        if (closed || feedId !== myFeed || paused) return;
        if (typeof ev.data !== "string" || ev.data.length > 65536) {
          dropped++;
          return;
        }
        try {
          const obj = JSON.parse(ev.data);
          const srv = String(obj?.server_name || "en.wikipedia.org");
          const pref = srv.split(".")[0].slice(0, 2).toLowerCase();
          const orig = WIKI_ORIGIN_BY_PREFIX[pref] || [51.51, -0.13];
          const title = String(obj?.title || "edit").slice(0, 11);
          const delta = Math.abs(
            (obj?.length?.new | 0) - (obj?.length?.old | 0) || 120,
          );
          records.unshift({
            timeMs: Date.now() >>> 0,
            lat0: orig[0],
            lon0: orig[1],
            lat1: 39.04,
            lon1: -77.49,
            kind: 2,
            flags: delta >= 500 ? 3 : 1,
            mag: Math.min(1000, 180 + Math.round(Math.min(delta, 4000) * 0.2)),
            tag: (pref + ":" + title).slice(0, 16),
          });
          if (records.length > 64) records.length = 64;
          statusCode = 200;
          provMask = 0x10;
          flags = 1;
          eventsPerMin = Math.min(9999, Math.max(12, records.length * 4));
          updatedUnixS = Math.floor(Date.now() / 1000);
          const now = performance.now();
          if (now - lastPush >= 250) {
            lastPush = now;
            emit();
          }
        } catch {
          dropped++;
        }
      });
      es.addEventListener("error", () => {
        if (closed || feedId !== myFeed) return;
        flags = 4;
        emit();
      });
    } catch {
      provMask = 0x06;
      flags = 4;
      emit();
    }
  }

  function selectFeed(nextFeed: number) {
    feedId = nextFeed & 3;
    stopLive();
    if (feedId === 0 || feedId === 3) {
      provMask = 0x06;
      flags = 1;
      statusCode = 0;
      eventsPerMin = feedId === 3 ? 210 : 420;
      updatedUnixS = Math.floor(Date.now() / 1000);
      records = buildReplayRecords(feedId, replayStep);
      emit();
    } else if (feedId === 1) {
      fetchUsgs();
    } else if (feedId === 2) {
      startWikiSse();
    }
  }

  timer = window.setInterval(() => {
    if (closed || paused) return;
    if (feedId === 0 || feedId === 3) {
      replayStep++;
      records = buildReplayRecords(feedId, replayStep);
      updatedUnixS = Math.floor(Date.now() / 1000);
      emit();
    }
  }, 1500);

  emit();

  return {
    handleWorldEvent(ev: Frame["worldEvents"][number]) {
      if (closed || !ev) return;
      if (ev.eventId >>> 0 !== FNET_EVENT_ID || ev.target >>> 0 !== 0) return;
      const bytes = ev.data;
      if (!(bytes instanceof Uint8Array) || bytes.byteLength !== 12) return;
      const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const op = dv.getUint32(0, true);
      const fid = dv.getUint32(4, true);
      const arg = dv.getUint32(8, true);
      if (fid > 3) return;
      if (op === 1) {
        selectFeed(fid);
      } else if (op === 2) {
        selectFeed(feedId);
      } else if (op === 3) {
        paused = (arg & 1) !== 0;
        emit();
      }
    },
    close() {
      if (closed) return;
      closed = true;
      clearInterval(timer);
      timer = 0;
      stopLive();
    },
  };
}

/* --- Main Loop & Stage B Multi-Slot Child Coordinator --- */

async function start() {
  updateCanvasSize(false);
  let gpu: Awaited<ReturnType<typeof gpuDisplay>> | null = null;
  try {
    gpu = await initWebGpuDisplay();
  } catch (err) {
    console.warn("WebGPU init failed, using bounded Canvas2D fallback:", err);
  }
  await desktop(gpu);
}

// One set of leases, wires, surfaces and app workers per compositor.
// Only the outer desktop owns browser input, local devices and storage.
// The host owns grants and the device namespace. No guest receives a
// parent's authority, profile, invitation or unscoped surface handles.
const desktopSession = { next: STITCH_MAX_PORTS, invite: "" };
let systemFiles: ReturnType<typeof loadLibrary> | undefined;
// Pinches can send Ctrl-wheel without any keyboard events. Preserve the
// gesture's modifiers across asynchronous parent and child ticks.
function tickModifiers(events: HostEvent[], held: number) {
  for (const event of events)
    if (event.type === "ptr" && event.kind === 3)
      return event.wheelMods ?? held;
  return held;
}

async function desktop(
  gpu: Awaited<ReturnType<typeof gpuDisplay>> | null,
  parentPane?: Slot,
  catalog: App[] = [],
  paneImports?: Map<number, Shared>,
  audible = (): boolean => true,
  resources?: import("./transport.ts").MediaPipe,
  inherited = new Map<string, string>(),
): Promise<Nested | undefined> {
  let rootFields: FieldPrograms | undefined;
  const display = gpu ?? initCanvas2dFallback();
  const imports = parentPane
    ? (paneImports ?? new Map<number, Shared>())
    : undefined;
  const emit = (ev: HostEvent) =>
    parentPane ? parentPane.pendingEvents.push(ev) : pushEvent(ev);
  const bind = (id: number, surface: Shared) =>
    imports
      ? imports.set(id, surface)
      : display.bindImportedSurface(id, surface);
  const params = new URL(location.href).searchParams;
  const cartParam = params.get("cart") || "";
  const invite =
    !parentPane &&
    !cartParam &&
    location.hostname === "127.0.0.1" &&
    location.hash.startsWith("#join=")
      ? location.hash.slice(6)
      : "";
  const roomDesktop = !!invite && params.get("desktop") === "1";
  if (roomDesktop) desktopSession.invite = invite;
  const hostedRoom =
    !parentPane && !cartParam && !invite && location.pathname === "/play/"
      ? params.get("room") || undefined
      : undefined;
  let localProfile: string | undefined;
  let projected:
    | ReturnType<Awaited<ReturnType<typeof gpuDisplay>>["createChildTarget"]>
    | undefined;
  // Screen and socket bindings follow the containing program’s own inputs.
  const screen = 1;
  function detachScreen() {
    if (!projected && !paneImports) return;
    for (const s of slots)
      if (s.worker || s.panel) closeSlot(s.port, false, false);
    if (imports) imports.clear();
    else gpu?.unbindImportedSurface(screen);
    attenuation = 0xffffffff;
    sockets = [];
    projected?.destroy();
    projected = undefined;
  }
  if (!parentPane)
    window.addEventListener("pagehide", detachScreen, { once: true });
  if (!parentPane && gpu) updateCanvasSize(false);

  let accMs = 0;
  let lastRaf = 0;
  let inFlight = false;
  let pendingFrameSeq = 0;
  let rootMods = 0;

  /* Stage B parent multi-cartridge state (active only when boot.json declares apps[]) */
  let fieldsChanged = false;
  let panelsChanged = false,
    cursorsChanged = false;
  let desktopFocused = false;
  let wall = false,
    attenuation = 0xffffffff;
  let sockets: ProjectedFrame["sockets"] = [];
  let stageBActive = false;
  const editing = new Map<string, symbol>();
  let dropGrant = 0;
  // A score is a document edit. Hosted rooms grant it independently
  // of the private media stream used by movie files.
  const canDropScore = () =>
    !wall || (desktopFocused && roomVoice?.editor === true);
  // The desktop owns file interpretation. Never forward a drop to a child or room.
  if (!parentPane)
    canvas.addEventListener("dragover", (event) => {
      if (stageBActive && event.dataTransfer?.types.includes("Files"))
        event.preventDefault();
    });
  if (!parentPane)
    canvas.addEventListener("drop", async (event) => {
      const file = event.dataTransfer?.files[0];
      if (wall && file?.name.toLowerCase().endsWith(".cjmv")) {
        event.preventDefault();
        if (!event.isTrusted || !desktopFocused || !room?.stats.online) return;
        try {
          await room.mountMovie(file);
        } catch (e) {
          console.warn("Cannot mount movie", e);
        }
        return;
      }
      if (
        file &&
        /\.(xm|fur|pat1|fsng|midi?)$/i.test(file.name) &&
        stageBActive
      ) {
        event.preventDefault();
        if (!event.isTrusted || !canDropScore()) return;
        try {
          const limit = 16 * 1024 * 1024;
          if (file.size > limit) throw Error("pattern file exceeds 16 MiB");
          let src = file.stream();
          if (
            /\.fur$/i.test(file.name) &&
            (await file.slice(0, 1).text()) !== "-"
          )
            src = src.pipeThrough(new DecompressionStream("deflate"));
          const reader = src.getReader();
          const chunks: Uint8Array[] = [];
          let size = 0;
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            size += value.length;
            if (size > limit) {
              await reader.cancel();
              throw Error("Inflated pattern file exceeds 16 MiB");
            }
            chunks.push(value);
          }
          if (
            stopped ||
            !canDropScore() ||
            pendingEvents.length + 2 > MAX_PENDING_EVENTS
          )
            return;
          const bytes = new Uint8Array(size);
          let offset = 0;
          for (const chunk of chunks) {
            bytes.set(chunk, offset);
            offset += chunk.length;
          }
          pushEvent({ type: "vfs_mount", path: "/mnt/pin/drop.bin", bytes });
          pushEvent({
            type: "intent",
            intent: FE_RX_INTENT_ROUTE_OPEN,
            text: "/canvas/drop",
          });
        } catch (error) {
          console.warn("Pattern drop failed", error);
        }
        return;
      }
      if (wall || !stageBActive) return;
      event.preventDefault();
      if (file?.name === "grant.json") return;
      if (file?.name.endsWith(".mesh.bento")) {
        const editor = slots.find((s) =>
          s.fields?.programs.some((p) => p.label.endsWith("/" + file.name)),
        )?.fields;
        if (!editor) return console.warn("Open the cart owning", file.name);
        const ticket = Symbol();
        editing.set(file.name, ticket);
        const item = event.dataTransfer?.items[0] as DataTransferItem & {
          getAsFileSystemHandle?: () => Promise<FileSystemFileHandle | null>;
        };
        const handle = await item?.getAsFileSystemHandle?.().catch(() => null);
        let last = -1;
        while (
          editing.get(file.name) === ticket &&
          slots.some((s) => s.fields === editor)
        ) {
          if (stopped) break;
          try {
            const source = handle ? await handle.getFile() : file;
            if (last !== source.lastModified) {
              last = source.lastModified;
              await editor.edit(
                file.name,
                new Uint8Array(await source.arrayBuffer()),
              );
            }
          } catch (e) {
            console.warn("Keeping last good shader", e);
          }
          if (!handle) break;
          await new Promise((resolve) => setTimeout(resolve, 250));
        }
        return;
      }
      if (!file || file.size > dropGrant) return;
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (
          stopped ||
          !stageBActive ||
          pendingEvents.length + 2 > MAX_PENDING_EVENTS
        )
          return;
        pushEvent({ type: "vfs_mount", path: "/mnt/pin/drop.bin", bytes });
        pushEvent({
          type: "intent",
          intent: FE_RX_INTENT_ROUTE_OPEN,
          text: "/canvas/drop",
        });
      } catch (error) {
        console.warn("Desktop drop failed", error);
      }
    });
  let appCatalog: App[] = [];
  let nextChildInstanceId = 1;
  let nextSlotEpoch = 1;
  let audioFocusPort = -1;
  let activeThemeBytes: Bytes | null = null;
  let rootGlobeNet: Globe | null = null;
  const pendingImportUpdates: Update[] = [];

  const slots: Slot[] = [];
  function allocateSlot() {
    const p = slots.length;
    slots.push({
      port: p,
      owner: 0,
      move: null,
      movable: false,
      gen: 1,
      epoch: 0,
      handle: 0,
      state: STITCH_PORT_EMPTY,
      appIdx: 0,
      app: null,
      w: 320,
      h: 240,
      texW: 0,
      texH: 0,
      flags: 0,
      worker: null,
      gpu: null,
      pixels: null,
      instanceId: 0,
      revSeq: 1,
      inFlight: false,
      pendingFrameSeq: 0,
      pendingEvents: [],
      heldMods: 0,
      watchdog: 0,
      accMs: 0,
      dtUnits: 5,
      paused: false,
      publishedLive: false,
      bootReady: false,
      globeNet: null,
    });
  }

  /* Single authoritative host-admitted connection table with resolved dstSocket (NEON.md #1/#2). */
  let wires: Wire[] = [];
  const gpuFeeds = new Map<number, Wire[]>();
  const dspFeeds: Wire[] = [];
  let patchMuted = false,
    installed = false,
    polling = false,
    nextPoll = 0;
  let previous: number[] = [];
  // The wall can boot its carts while replaying the room journal. Once the
  // rack reports its fields, let Stitch route the live values back through
  // one complete projection before publishing anything to the audio chip.
  let wallStart: "request" | "pending" | "ready" | undefined;
  // Compare the audio clock to elapsed wall time over many quanta. A
  // suspended context or a background tab must not be charged as overload.
  let lastSample = 0,
    lastAudio = 0,
    underruns = 0;
  function pressure(now: number) {
    const ctx = audioCtx as
      | (AudioContext & { playbackStats?: { underrunEvents: number } })
      | null;
    if (!ctx || ctx.state !== "running" || document.hidden) {
      lastSample = 0;
      return 0;
    }
    const elapsed = now - lastSample;
    if (elapsed < 500) return 0;
    const audio = ctx.currentTime * 1000;
    const count = ctx.playbackStats?.underrunEvents ?? 0;
    const measured = lastSample > 0 && elapsed < 1500;
    const late = count > underruns || audio - lastAudio < 0.9 * elapsed;
    lastSample = now;
    lastAudio = audio;
    underruns = count;
    return measured ? (late ? 1 : -1) : 0;
  }
  let lastAttenuation = -1,
    lastPort: MessagePort | undefined;
  const monitors = new Map<number, Slot>();
  function collect(mix: Mixer, muted: boolean) {
    const speaker = sockets.find((j) => j.pin === SPEAKER_PIN);
    for (const s of slots) {
      if (s.paused || (!s.worker && !s.panel)) continue;
      s.nested?.collect(mix, muted || patchMuted);
      if (!s.app || s.app.surface || !(s.app.flags & (AUDIO_OUT | AUDIO_SINK)))
        continue;
      if (s.state === STITCH_PORT_BOOTING || (s.processor && !s.controls))
        mix.loading = true;
      if (!s.processor || !s.controls || s.state !== STITCH_PORT_LIVE) continue;
      if (s.audioId === undefined) {
        if (desktopSession.next > 0xffffffff)
          throw Error("Exhausted audio port leases");
        s.audioId = parentPane ? desktopSession.next++ : s.port;
        s.cursorChanged = () => {
          cursorsChanged = true;
        };
      }
      s.sink = Number(
        !muted &&
          !patchMuted &&
          (!speaker || s.terminal === speaker.name) &&
          !!(s.app.flags & AUDIO_SINK),
      );
      s.loss = wall && parentPane ? attenuation : 0;
      if (!wall && s.app.flags & (1 << 21) && s.controls[0] & 256)
        mix.armed = true;
      s.scoreSource = undefined;
      s.cursorView = undefined;
      mix.live.push(s);
    }
    for (const w of dspFeeds) {
      const src = slots[w.srcPort],
        dst = slots[w.dstPort];
      if (
        src?.epoch === w.srcEpoch &&
        dst?.epoch === w.dstEpoch &&
        !src.paused &&
        !dst.paused &&
        src.state === STITCH_PORT_LIVE &&
        dst.state === STITCH_PORT_LIVE &&
        src.controls &&
        src.controls[0]! & 0x40000000
      ) {
        if (
          dst.controls &&
          dst.controls[0]! & 0x20000000 &&
          (dst.controls[0]! & 255) === (w.dstPin >>> 4) + 1
        ) {
          dst.scoreSource = src;
          dst.cursorView = src;
        }
        continue;
      }
      if (
        src?.epoch !== w.srcEpoch ||
        dst?.epoch !== w.dstEpoch ||
        src.paused ||
        dst.paused ||
        src.state !== STITCH_PORT_LIVE ||
        dst.state !== STITCH_PORT_LIVE ||
        src.audioId === undefined ||
        dst.audioId === undefined
      )
        continue;
      mix.links.push(src.audioId, w.srcPin >>> 4, dst.audioId, w.dstPin >>> 4);
    }
  }
  function syncPatch() {
    const mix: Mixer = { live: [], links: [], armed: false, loading: false };
    collect(mix, false);
    const { live, armed, links } = mix;
    live.sort((a, b) => a.audioId! - b.audioId!);
    monitors.clear();
    for (const s of live) monitors.set(s.audioId!, s);
    if (midiArmed && !armed) releaseKeys();
    midiArmed = armed;
    devices.setArmed(armed);
    patchRequested = live.length > 0;
    if (!patchRequested && !previous.length) return;
    if (!audioNode) {
      if (navigator.userActivation?.hasBeenActive && !audioInitStarted)
        void ensureAudio();
      return;
    }
    if (audioCtx) devices.attach(audioCtx);
    if (!installed) {
      const node = audioNode;
      chipPort = node.port;
      if (
        crossOriginIsolated &&
        "waitAsync" in Atomics &&
        navigator.hardwareConcurrency > 1
      ) {
        try {
          const sampleWorker = new Worker(
            new URL(
              import.meta.env.DEV ? "src/audio-worker.ts" : "audio-worker.js",
              assetBase,
            ),
            { type: "module", name: "Stitch mixer" },
          );
          const channel = new MessageChannel();
          const period = Math.ceil(
            (audioCtx?.baseLatency || 0) * node.context.sampleRate,
          );
          // Space for a 64 ms scheduling burst. The worker chooses the
          // live lead separately from the size of this backing store.
          const frames = Math.max(24, 5 * Math.ceil(period / 128)) * 128;
          const buffer = new SharedArrayBuffer(4 * (AUDIO_HEADER + 2 * frames));
          sampleWorker.postMessage(
            {
              port: channel.port2,
              buffer,
              width: navigator.hardwareConcurrency,
              period,
            },
            [channel.port2],
          );
          node.port.postMessage({ type: "ring", buffer });
          chipPort = channel.port1;
          const fallback = (why: string) => {
            if (chipPort !== channel.port1) return;
            console.warn("Parallel audio unavailable", why);
            channel.port1.close();
            sampleWorker.terminate();
            node.port.postMessage({ type: "ring" });
            chipPort = node.port;
            chipPort.onmessage = receive;
            polling = false;
            previous = [];
            if (program)
              chipPort.postMessage({ type: "chip", module: program });
          };
          sampleWorker.addEventListener("error", (e) => fallback(e.message));
          chipPort.addEventListener("message", ({ data }) => {
            if (data.type === "failed") fallback(data.error);
          });
        } catch (error) {
          console.warn("Parallel audio unavailable", error);
        }
      }
      installed = true;
      let program: WebAssembly.Module | undefined;
      const receive = ({ data }: MessageEvent) => {
        if (data.type === "done") {
          polling = false;
          return;
        }
        if (data.type === "rejected") {
          console.warn("Invalid chip graph", data.reason);
          return;
        }
        const slot = monitors.get(data.port);
        if (
          slot &&
          slot.epoch === data.epoch &&
          slot.state === STITCH_PORT_LIVE
        ) {
          slot.monitor = data.bytes;
          if (slot.cursorView) slot.cursorView.monitor = data.bytes;
          if (slot.monitor && slot.monitor.length >= 4) {
            const cursor = new DataView(
              slot.monitor.buffer,
              slot.monitor.byteOffset,
            ).getUint32(0, true);
            if (cursor !== slot.audioCursor) {
              slot.audioCursor = cursor;
              if (slot.cursorView) {
                slot.cursorView.audioCursor = cursor;
                cursorsChanged = true;
              }
              slot.cursorChanged?.();
            }
          }
        }
      };
      chipPort.onmessage = receive;
      void WebAssembly.compileStreaming(fetch(new URL("chip.wasm", assetBase)))
        .then((module) => {
          program = module;
          const port = chipPort!;
          port.postMessage({ type: "chip", module });
          chipReady = true;
          for (const e of waiting) port.postMessage(e);
          waiting.length = 0;
        })
        .catch((err) => console.error("Audio chip unavailable", err));
    }
    // During desktop restore, publish the first complete rack once. Partial
    // racks otherwise fill the Wasm address space with redundant replicas.
    if (!previous.length && mix.loading) return;
    // Publish the transport before the first playable wall patch. A local
    // desktop and an offline map have no authority clock to wait for.
    if (wall && (invite || hostedRoom)) {
      if (!chipReady || !roomOrigin) return;
      if (!previous.length) {
        wallStart ??= "request";
        if (wallStart !== "ready" || live.some((s) => s.restoringControls))
          return;
      }
    }
    const port = chipPort!;
    if (
      wall &&
      chipReady &&
      roomOrigin &&
      audioCtx &&
      performance.now() - lastClock > 100
    ) {
      lastClock = performance.now();
      const origin =
        roomOrigin -
        1000 * ((audioCtx.outputLatency || 0) + (audioCtx.baseLatency || 0));
      port.postMessage({
        type: "clock",
        origin,
        audioOrigin:
          origin -
          performance.timeOrigin -
          lastClock +
          1000 * audioCtx.currentTime,
      });
    }
    if (
      wall &&
      chipReady &&
      (lastAttenuation !== attenuation || lastPort !== port)
    ) {
      port.postMessage({ type: "locate", attenuation });
      lastAttenuation = attenuation;
      lastPort = port;
    }
    const nodes: number[] = [];
    for (const s of live) {
      let key = s.controls![0]! & 0x80000000 ? s.controls![2]! : s.port;
      if (s.controls![0]! & 0x20000000) {
        const data = s.scoreSource?.processorData;
        if (data !== s.lastDocument) {
          s.documentKey = ((s.documentKey ?? 0) + 1) >>> 0;
          s.lastDocument = data;
        }
        key = data ? s.documentKey! : 0;
      }
      nodes.push(s.audioId!, s.epoch, 0, key, s.sink!, ...s.controls!);
    }
    const signature = nodes.length ? [nodes.length, ...nodes, ...links] : [];
    if (
      signature.length !== previous.length ||
      signature.some((v, i) => v !== previous[i])
    ) {
      // Structured clone preserves identity within one message. Only DSP
      // modules with independent state exports can share a backing store.
      const processors = new Map<string, WebAssembly.Module>();
      port.postMessage({
        type: "patch",
        nodes: new Uint32Array(nodes),
        links: new Uint32Array(links),
        modules: live.map((s) => {
          const hash = s.app!.cart_sha256;
          if (!hash) return s.processor!;
          const module = processors.get(hash) ?? s.processor!;
          processors.set(hash, module);
          return module;
        }),
        assets: live.map((s) =>
          s.controls![0]! & 0x20000000
            ? (s.scoreSource?.processorData ?? new Uint8Array(1))
            : s.processorData,
        ),
      });
      previous = signature;
      for (const s of live) s.lastLoss = undefined;
    }
    for (const s of live) {
      if (!s.sink || s.loss === s.lastLoss || !chipReady) continue;
      port.postMessage({
        type: "locate",
        output: s.audioId,
        epoch: s.epoch,
        attenuation: s.loss,
      });
      s.lastLoss = s.loss;
    }
    if (nodes.length && !polling && performance.now() >= nextPoll) {
      nextPoll = performance.now() + 1000 / 30;
      polling = true;
      port.postMessage({
        type: "monitor",
        pressure: pressure(performance.now()),
      });
    }
  }

  const wireText = new TextEncoder();
  const system = await (systemFiles ??= loadLibrary(assetBase));
  const routing = sessionCore();
  for (const name of system.keys()) {
    if (!name.startsWith("lib/")) continue;
    const bytes = wireText.encode(name);
    const ptr = routing.wire_transfer(bytes.length);
    if (!ptr) throw Error("System directory allocation");
    new Uint8Array(routing.memory.buffer, ptr, bytes.length).set(bytes);
    if (!routing.wire_library()) throw Error("Invalid library name " + name);
  }
  for (const [alias, name] of inherited) {
    const bytes = wireText.encode(alias + name);
    const ptr = routing.wire_transfer(bytes.length);
    if (!ptr) throw Error("Inherited directory allocation");
    new Uint8Array(routing.memory.buffer, ptr, bytes.length).set(bytes);
    if (!routing.wire_inherit(wireText.encode(alias).length))
      throw Error("Invalid inherited resource " + alias);
  }
  function aliases() {
    const n = routing.wire_aliases();
    const result = new Map<string, string>();
    if (!n) return result;
    const ptr = routing.wire_transfer(n);
    const rows = new TextDecoder()
      .decode(new Uint8Array(routing.memory.buffer, ptr, n))
      .split("\0");
    for (let i = 0; i + 1 < rows.length; i += 2)
      result.set(rows[i], rows[i + 1]);
    return result;
  }
  function library(overrides: Map<string, string>) {
    const tree = new Map(system);
    for (const [alias, name] of overrides) {
      const data = system.get(name);
      if (data) tree.set(alias, data);
    }
    return tree;
  }
  let slotsDirty = true;
  let graphDirty = true;
  let room: ReturnType<typeof resourceRoom> | undefined;
  function mountResources(pipe?: import("./transport.ts").MediaPipe) {
    if (pipe && gpu && !room)
      room = resourceRoom(
        pipe,
        (w, h) => gpu.mediaPreview(w, h, imports),
        graphSlots(),
        () => {
          graphDirty = true;
          updateDebugSnapshot();
        },
        (port) => slots[port],
        () => slots,
        (port) => gpuFeeds.get(port)?.find((w) => w.dstSocket === 0)?.srcPort,
        () => gpu.createChildTarget(),
        () => audioNode,
        !parentPane,
        (mute) => {
          if (localMonitor && !parentPane)
            localMonitor.gain.value = mute ? 0 : 1;
        },
      );
  }
  mountResources(resources);

  function graphSlots() {
    const core = routing;
    if (!slotsDirty) return core;
    const names = slots.map(
      (s) =>
        [
          wireText.encode(s.app?.inputs ?? ""),
          wireText.encode(s.app?.id ?? ""),
        ] as const,
    );
    const base = core.wire_begin(
      slots.length,
      names.reduce((n, [inputs, id]) => n + inputs.length + id.length, 0),
    );
    if (!base) throw Error("Cannot allocate Stitch port descriptors");
    let offset = 0;
    for (const [i, s] of slots.entries()) {
      const [inputs, id] = names[i]!;
      const view = new Uint8Array(
        core.memory.buffer,
        base + offset,
        inputs.length + id.length,
      );
      view.set(inputs);
      view.set(id, inputs.length);
      core.wire_slot(
        i,
        s.epoch,
        s.state,
        s.app?.flags ?? 0,
        Number(s.app?.id === "slab"),
        Number(!!s.app?.surface),
        Number(!!s.owner),
        offset,
        inputs.length,
        id.length,
      );
      offset += view.length;
    }
    slotsDirty = false;
    return core;
  }

  function publishGraph() {
    if (!graphDirty && !slotsDirty) return;
    const core = graphSlots();
    if (room)
      core.wire_wall(slots.find((s) => s.terminal === "Room feed")?.port ?? -1);
    const count = core.wire_publish();
    if (count < 0) throw Error("Could not publish Stitch graph");
    room?.sync();
    const image = new Uint8Array(
      core.memory.buffer,
      core.wire_image(),
      16 + 20 * count,
    ).slice();
    const bytes = new DataView(image.buffer).getUint32(12, true);
    emit({
      type: "vfs_mount",
      path: "sys/namespace",
      bytes: new Uint8Array(
        core.memory.buffer,
        core.wire_index(),
        bytes,
      ).slice(),
    });
    emit({ type: "vfs_mount", path: "sys/graph", bytes: image });
    graphDirty = false;
    for (const s of slots) {
      if (!s.nested || s.app?.id !== "stitch") continue;
      const n = core.wire_exports(s.epoch);
      const ptr = core.wire_transfer(n);
      if (n && !ptr) throw Error("Cannot export namespace");
      s.nested.receive(new Uint8Array(core.memory.buffer, ptr, n));
    }
    const result = new Uint32Array(
      core.memory.buffer,
      core.wire_table(),
      count * 7,
    );
    wires = Array.from({ length: count }, (_, i) => {
      const at = 7 * i;
      return {
        srcPort: result[at]!,
        srcPin: result[at + 1]!,
        srcEpoch: result[at + 2]!,
        dstPort: result[at + 3]!,
        dstPin: result[at + 4]!,
        dstEpoch: result[at + 5]!,
        dstSocket: result[at + 6]!,
      };
    });
    dspFeeds.length = 0;
    gpuFeeds.clear();
    for (const [i, w] of wires.entries()) {
      if (core.wire_dsp(i)) dspFeeds.push(w);
      if (core.wire_gpu(i)) {
        const feeds = gpuFeeds.get(w.dstPort) ?? [];
        feeds.push(w);
        gpuFeeds.set(w.dstPort, feeds);
      }
    }
    updateDebugSnapshot();
  }

  function activeClearRgba8() {
    if (
      activeThemeBytes instanceof Uint8Array &&
      activeThemeBytes.byteLength >= 20
    ) {
      const dv = new DataView(
        activeThemeBytes.buffer,
        activeThemeBytes.byteOffset,
        activeThemeBytes.byteLength,
      );
      return dv.getUint32(16, true) >>> 0;
    }
    return 0xff0f0f0f >>> 0;
  }

  // The editor asks for the selected program via the existing pane VFS.
  // A lease change or click in the receiver can change it without rewiring.
  function followDocument(editor: Slot) {
    const wire = wires.find(
      (w) =>
        w.srcPort === editor.port &&
        w.srcEpoch === editor.epoch &&
        w.srcPin === BENTO_PIN,
    );
    const slot = wire && slots[wire.dstPort];
    const index = (slot?.activeProgram ?? 0) - 1;
    const source =
      slot && wire && slot.epoch === wire.dstEpoch && !slot.owner
        ? slot.sources?.[index]
        : undefined;
    const name = source && slot?.fields?.stock[index]?.label;
    if (editor.documentName === name) return;
    editor.documentName = name;
    editor.bento = undefined;
    editor.pendingEvents.push(
      {
        type: "vfs_mount",
        path: "/mnt/pin/name",
        bytes: name ? new TextEncoder().encode(name) : null,
      },
      { type: "vfs_mount", path: "/mnt/pin/source", bytes: source ?? null },
      {
        type: "vfs_mount",
        path: "/mnt/pin/edit",
        bytes: name ? new Uint8Array() : null,
      },
      { type: "vfs_mount", path: "/mnt/pin/bento", bytes: null },
    );
  }

  function patchBento(slot: Slot, fields: FieldPrograms) {
    if (!slot.sources) return;
    const cable = wires.find(
      (w) =>
        w.dstPort === slot.port &&
        w.dstEpoch === slot.epoch &&
        w.srcPin === BENTO_PIN,
    );
    const editor = cable && slots[cable.srcPort];
    const index = (slot.activeProgram ?? 0) - 1;
    const label = slot.sources[index] && fields.stock[index]?.label;
    const name = label?.slice(label.indexOf("/") + 1);
    const old = slot.patched;
    if (
      old &&
      (!editor ||
        old.index !== index ||
        old.editor !== editor ||
        old.epoch !== editor.epoch ||
        old.name !== name)
    ) {
      slot.patched = undefined;
      return fields.edit(old.name, null, old.index);
    }
    if (
      !cable ||
      !editor?.bento ||
      !name ||
      editor.epoch !== cable.srcEpoch ||
      editor.documentName !== label ||
      editor.bento.label !== label ||
      old?.source === editor.bento
    )
      return;
    const current = (slot.patched = {
      editor,
      epoch: editor.epoch,
      source: editor.bento,
      name,
      index,
    });
    function report(message: string) {
      if (
        slot.patched !== current ||
        current.editor.epoch !== current.epoch ||
        current.editor.documentName !== label
      )
        return;
      const bytes = new TextEncoder().encode(message).slice(0, 1024);
      current.editor.pendingEvents.push({
        type: "vfs_mount",
        path: "/mnt/pin/bento",
        bytes,
      });
    }
    return fields.edit(name, editor.bento.bytes, index).then(
      () => report("Live"),
      (e) => report(String(e).replace(/^(Error: )+/, "")),
    );
  }

  function slotBenchHandles(slot: Slot) {
    const out: Handles = Array<number>(layout(slot?.app).length).fill(0);
    if (!slot || !slot.app || !slot.epoch) return out;
    const image = wall && sockets.find((j) => j.name === slot.terminal)?.image;
    if (image && out.length) out[0] = { handle: 0, roomImage: image };
    const view = room?.sample(slot.port);
    if (view && view.socket < out.length)
      out[view.socket] = { handle: 0, sample: view.sample };
    for (const w of gpuFeeds.get(slot.port) ?? []) {
      if (w.dstEpoch !== slot.epoch) continue;
      if (w.dstSocket < 0 || w.dstSocket >= out.length) continue;
      const src = slots[w.srcPort];
      /* M-12: refuse wiring foreign/surface secret-bearing panes to DiegeticSurface. */
      if (
        !src ||
        !src.publishedLive ||
        !src.handle ||
        src.epoch !== w.srcEpoch ||
        (src.app && src.app.surface)
      )
        continue;
      out[w.dstSocket] =
        w.srcPin === MATERIAL_PIN
          ? { handle: src.handle, field: src.fields?.layout }
          : src.handle >>> 0;
    }
    if (imports) {
      return out.map((ref) => {
        if (typeof ref === "number") return sample(ref);
        if (ref.sample) return ref;
        if (ref.roomImage) {
          const source = parentPane?.gpu;
          const importedImage =
            source && "roomImage" in source
              ? source.roomImage(ref.roomImage)
              : undefined;
          return importedImage ? { handle: 0, sample: importedImage } : 0;
        }
        const payloadView = imports.get(ref.handle)?.payloadView;
        return payloadView ? { ...ref, sample: { view: payloadView } } : 0;
      });
    }
    return out;
  }

  function sample(handle: number): Handles[number] {
    if (!imports) return handle;
    const surface = imports.get(handle);
    return surface ? { handle, sample: surface } : 0;
  }

  function updateDebugSnapshot() {
    if (!parentPane) window.__fbStitchDebug = inspect();
  }
  function inspect() {
    let liveWorkers = 0;
    const summary = [];
    for (let i = 0; i < slots.length; i++) {
      const s = slots[i];
      if (s.worker) liveWorkers++;
      if (s.state !== STITCH_PORT_EMPTY) {
        summary.push({
          port: s.port,
          state: s.state,
          appId: s.app ? s.app.id : "",
          get workspace() {
            return s.nested?.inspect();
          },
          get audioCursor() {
            return s.audioCursor;
          },
          terminal: s.terminal,
          handle: s.handle,
          epoch: s.epoch,
          w: s.w,
          h: s.h,
          texW: s.texW,
          texH: s.texH,
          paused: s.paused,
          hasWorker: Boolean(s.worker),
          executor: s.owner
            ? s.remoteExecutor
              ? "remote-quic"
              : "local-quic"
            : null,
          moving: s.move !== null,
          lastMove: s.lastMove,
        });
      }
    }
    return {
      stageBActive,
      desktopFocused,
      catalogCount: appCatalog.length,
      media: room?.stats,
      study: room?.study,
      mountMovie: room?.mountMovie,
      shareSignal: room?.shareSignal,
      patch: room?.patch,
      select: room?.select,
      liveWorkers,
      audioFocusPort,
      slots: summary,
      wires: wires.map((w) => ({
        srcPort: w.srcPort,
        srcPin: w.srcPin,
        srcEpoch: w.srcEpoch,
        dstPort: w.dstPort,
        dstPin: w.dstPin,
        dstEpoch: w.dstEpoch,
        dstSocket: w.dstSocket,
      })),
    };
  }

  function findSlotByHandle(handle: number, epoch: number) {
    const idx = (handle & 0xffff) - STITCH_IMPORT_SLOT_BASE;
    if (idx < 0 || idx >= slots.length) return null;
    const s = slots[idx];
    if (s.handle !== handle >>> 0 || s.epoch !== epoch >>> 0) return null;
    return s;
  }

  function emitSlotState(s: Slot) {
    slotsDirty = true;
    emit({
      type: "surface_state",
      port: s.port,
      state: s.state,
      handle: s.handle,
      epoch: s.epoch,
      w: s.texW,
      h: s.texH,
      appIdx: s.appIdx,
      flags:
        s.flags |
        (s.owner << 8) |
        (s.move !== null ? 2048 | (s.move << 13) : 0) |
        (s.lastMove?.ok === false ? 4096 : 0),
    });
    updateDebugSnapshot();
  }

  function closeSlot(
    port: number,
    emitRevoked: boolean,
    faulted: boolean,
    guestExit = false,
  ) {
    const s = slots[port];
    if (!s) return;
    clearTimeout(s.watchdog);
    s.watchdog = 0;
    s.panel = undefined;
    const oldHandle = s.handle;
    s.fields = undefined;
    const oldEpoch = s.epoch;
    s.revSeq = (s.revSeq + 1) >>> 0;
    if (s.worker) {
      try {
        s.worker.onmessage = null;
        s.worker.onerror = null;
        s.worker.terminate();
      } catch {
        /* ignore */
      }
      s.worker = null;
    }
    s.pixels = null;
    if (oldHandle) {
      if (imports) imports.delete(oldHandle);
      else display.unbindImportedSurface(oldHandle);
    }
    s.nested?.close();
    s.nested = undefined;
    if (s.gpu) {
      s.gpu.destroy();
      s.gpu = null;
    }
    if (!parentPane && audioFocusPort === port) {
      focusedKeys = copyGrant = undefined;
      editorFocused = false;
      audioFocusPort = -1;
    }
    if (oldHandle && oldEpoch) {
      pendingImportUpdates.push({
        port,
        handle: oldHandle,
        epoch: oldEpoch,
        w: 0,
        h: 0,
        present: false,
      });
    }
    s.inFlight = false;
    s.pendingFrameSeq = 0;
    s.pendingEvents.length = 0;
    s.heldMods = 0;
    if (s.projectValues) fieldsChanged = true;
    s.projectValues = undefined;
    s.restoringControls = false;
    s.audioId = s.lastLoss = undefined;
    s.cursorChanged = undefined;
    s.controls = undefined;
    s.cursorView = s.scoreSource = s.lastDocument = undefined;
    s.processor = undefined;
    s.processorData = undefined;
    s.camera?.stop();
    s.camera = undefined;
    s.monitor = undefined;
    if (s.audioCursor !== undefined) {
      s.audioCursor = undefined;
      cursorsChanged = true;
    }
    s.paused = false;
    s.bootReady = false;
    s.visual = undefined;
    s.publishedLive = false;
    s.texW = 0;
    s.texH = 0;
    if (faulted) {
      s.state = STITCH_PORT_FAULTED;
      emitSlotState(s);
    } else if (emitRevoked) {
      s.state = STITCH_PORT_REVOKED;
      emitSlotState(s);
      // The old lease is queued. It must not survive in the saved layout.
      s.state = STITCH_PORT_EMPTY;
    } else {
      s.state = STITCH_PORT_EMPTY;
      if (guestExit) emitSlotState(s);
      else updateDebugSnapshot();
    }
    s.gen = s.gen >= 65535 ? 1 : s.gen + 1;
    s.handle = 0;
    s.epoch = 0;
    s.app = null;
    if (s.globeNet) {
      s.globeNet.close();
      s.globeNet = null;
    }
    slotsDirty = true;
    graphSlots().wire_remove(port);
    graphDirty = true;
    if (emitRevoked) updateDebugSnapshot();
  }

  function sendChild(s: Slot, msg: Request, timeoutMs: number) {
    if (!s.worker) return;
    clearTimeout(s.watchdog);
    const curInst = s.instanceId;
    const curRev = s.revSeq;
    s.watchdog = window.setTimeout(() => {
      if (s.instanceId === curInst && s.revSeq === curRev && s.worker) {
        console.warn("Stitch child slot", s.port, "watchdog expired");
        closeSlot(s.port, false, true);
      }
    }, timeoutMs);
    s.worker.postMessage({
      ...msg,
      session: sessionId,
      instanceId: curInst,
      revocationSeq: curRev,
    });
  }

  function scheduleChildTick(s: Slot) {
    if (!s.worker || !s.bootReady || s.paused || s.inFlight) return;
    s.inFlight = true;
    s.pendingFrameSeq = 0;
    if (s.move !== null && s.pendingEvents.length === 0) {
      sendChild(s, { move: { to: s.move, grant: s.grant } }, 30000);
      s.grant = undefined;
      return;
    }
    if (s.app && s.app.flags & BENTO_OUT) followDocument(s);
    const evs = s.pendingEvents.splice(0);
    s.tickMods = tickModifiers(evs, s.heldMods);
    const video = s.camera?.frame();
    if (video)
      evs.push({ type: "vfs_mount", path: "/mnt/pin/video", bytes: video });
    if (s.monitor) {
      evs.push({
        type: "vfs_mount",
        path: "/mnt/pin/monitor",
        bytes: s.monitor,
      });
      s.monitor = undefined;
    }
    sendChild(
      s,
      {
        importUpdates: s.nested?.updates(),
        tick: {
          buttons: 0,
          keyMods: s.tickMods,
          moveFwd: 0,
          moveRight: 0,
          lookYaw: 0,
          lookPitch: 0,
          events: evs,
          dropped: 0,
          dispW: s.w,
          dispH: s.h,
          dpr: dpr,
          softwareFallback,
        },
      },
      s.owner ? 6000 : TICK_WATCHDOG_MS,
    );
  }

  function spawnSlot(
    port: number,
    appIdx: number,
    initW: number,
    initH: number,
    panelState?: Bytes,
  ) {
    if (!stageBActive || port < 0 || port >= STITCH_MAX_PORTS) return;
    if (appIdx < 0 || appIdx >= appCatalog.length) return;
    const app = appCatalog[appIdx];
    while (slots.length <= port) allocateSlot();
    const s = slots[port];
    if (s.worker || s.state !== STITCH_PORT_EMPTY) {
      closeSlot(port, false, false);
    }
    const instId = nextChildInstanceId++;
    const epoch = nextSlotEpoch++;
    const handle = ((s.gen << 16) | (STITCH_IMPORT_SLOT_BASE + port)) >>> 0;

    s.instanceId = instId;
    s.epoch = epoch;
    s.handle = handle;
    s.terminal = undefined;
    s.appIdx = appIdx;
    s.app = app;
    s.checkpoint = undefined;
    s.bento = s.patched = undefined;
    s.sources = s.activeProgram = s.documentName = undefined;
    s.owner = 0;
    s.move = null;
    s.lastMove = null;
    s.grant = undefined;
    s.movable = !!(
      (wall || (!invite && !hostedRoom)) &&
      !cartParam &&
      routing.wire_movable(
        app.flags,
        Number(!!app.inputs),
        Number(!!app.surface || !!app.pack_path),
      )
    );
    s.w = Math.max(64, initW | 0);
    s.h = Math.max(64, initH | 0);
    s.density = undefined;
    s.texW = 0;
    s.texH = 0;
    s.flags = app.flags & 255; // Pin declarations live in the catalog, above the pane state bits.
    slotsDirty = true;
    s.state = STITCH_PORT_BOOTING;
    s.paused = false;
    s.bootReady = false;
    s.publishedLive = false;
    s.inFlight = false;
    s.pendingFrameSeq = 0;
    s.pendingEvents.length = 0;
    s.heldMods = 0;
    s.accMs = 0;
    s.dtUnits = 5;
    const compositor = app.id === "stitch" && app.cart_path === "stitch.wasm";
    const childAliases =
      app.id === "world" ? new Map<string, string>() : aliases();
    const childImports = compositor ? new Map<number, Shared>() : undefined;
    s.gpu =
      childImports && gpu
        ? gpu.createCompositorTarget(childImports)
        : display.createChildTarget();
    const launchPanel = () =>
      startChild(s, app, compositor, childAliases, childImports, panelState);
    if (
      wall &&
      app.flags & PARKABLE &&
      app.flags & PROJECT_FIELDS &&
      app.flags & (AUDIO_OUT | AUDIO_SINK) &&
      !app.surface &&
      !app.pack_path &&
      !compositor
    )
      s.panel = { start: launchPanel, visible: false };
    else launchPanel();
    pendingImportUpdates.push({
      port,
      handle,
      epoch,
      w: 0,
      h: 0,
      present: true,
    });
    emitSlotState(s);
  }

  function startChild(
    s: Slot,
    app: App,
    compositor: boolean,
    childAliases: Map<string, string>,
    childImports: Map<number, Shared> | undefined,
    panelState?: Bytes,
  ) {
    const { port, instanceId: instId } = s;
    const childWorker = (s.worker = new Worker(
      new URL(import.meta.env.DEV ? "src/worker.ts" : "worker.js", assetBase),
      {
        type: "module",
      },
    ));

    const curRev = s.revSeq;
    s.worker.onerror = (e) => {
      if (s.worker !== childWorker) return;
      if (s.instanceId !== instId || s.revSeq !== curRev) return;
      console.warn("Stitch child slot", port, "error:", e.message);
      closeSlot(port, false, true);
    };
    s.worker.onmessage = async ({ data }: MessageEvent<Response>) => {
      if (s.worker !== childWorker) return;
      if (stopped || !data || typeof data !== "object") return;
      if (
        data.session >>> 0 !== sessionId ||
        s.instanceId !== instId ||
        s.revSeq !== curRev ||
        data.instanceId >>> 0 !== instId ||
        data.revocationSeq >>> 0 !== curRev
      ) {
        return;
      }
      if (data.picked) {
        const bytes = new Uint8Array(16);
        const view = new DataView(bytes.buffer);
        data.picked.forEach((word, i) => view.setUint32(i * 4, word, true));
        emit({ type: "vfs_mount", path: "/mnt/pin/pick.bin", bytes });
        return;
      }
      if (data.recovered) {
        s.owner = 0;
        s.move = null;
        s.lastMove = { ok: true, owner: 0 };
        emitSlotState(s);
        return;
      }
      if (data.moved) {
        if (!s.inFlight || s.move === null || s.pendingFrameSeq) return;
        clearTimeout(s.watchdog);
        s.inFlight = false;
        s.lastMove = data.moved;
        if (data.moved.ok) {
          if (data.moved.owner !== s.move) {
            closeSlot(port, false, true);
            return;
          }
          s.owner = s.move;
        }
        s.move = null;
        emitSlotState(s);
        return;
      }
      if (data.post) {
        if (s.gpu && data.rgba) {
          const surf = s.gpu.drawPost(data.rgba);
          if (surf) {
            if ("rgba" in surf) s.pixels = surf.rgba;
            else bind(s.handle, surf);
            if (s.texW !== surf.w || s.texH !== surf.h) {
              s.texW = surf.w;
              s.texH = surf.h;
              pendingImportUpdates.push({
                port,
                handle: s.handle,
                epoch: s.epoch,
                w: surf.w,
                h: surf.h,
                present: true,
              });
              emitSlotState(s);
            }
          }
        }
        return;
      }
      if (data.error) {
        console.warn("Stitch child slot", port, "fault:", data.error);
        closeSlot(port, false, true);
        return;
      }
      if (data.ready) {
        if ((data.wall || compositor) && gpu) {
          const nested = await desktop(
            gpu,
            s,
            data.apps,
            childImports,
            () => audible() && !patchMuted && port === audioFocusPort,
            data.resources,
            childAliases,
          );
          if (s.instanceId !== instId || s.revSeq !== curRev) {
            nested?.close();
            return;
          }
          s.nested = nested;
        }
        s.processor ??= data.processor;
        s.processorData = data.processorData;
        // Control changes republish the graph. Share the immutable bank with
        // the isolated mixer and its helpers instead of cloning it per knob.
        if (crossOriginIsolated && s.processorData?.length) {
          const bytes = new Uint8Array(
            new SharedArrayBuffer(s.processorData.length),
          );
          bytes.set(s.processorData);
          s.processorData = bytes;
        }
        if (data.gpuPrograms?.length) {
          try {
            if (!s.gpu || !("installPrograms" in s.gpu))
              throw Error("GPU unavailable");
            await s.gpu.installPrograms(data.gpuPrograms);
            if (stopped || s.instanceId !== instId || s.revSeq !== curRev)
              return;
            s.sources = data.meshSources;
            s.fields = new FieldPrograms(
              s.gpu,
              data.gpuPrograms,
              s.app?.payload,
            );
          } catch (error) {
            if (s.instanceId !== instId || s.revSeq !== curRev) return;
            console.warn("Rejected cartridge program", error);
            closeSlot(port, false, true);
            return;
          }
          if (stopped || s.instanceId !== instId || s.revSeq !== curRev) return;
        }
        clearTimeout(s.watchdog);
        s.watchdog = 0;
        s.dtUnits = data.dtUnits || 5;
        s.bootReady = true;
        s.state = s.paused ? STITCH_PORT_PAUSED : STITCH_PORT_LIVE;
        s.pendingEvents.unshift({
          type: "viewport",
          w: s.w,
          h: s.h,
          dprX100: Math.round(dpr * 100),
        });
        if (
          activeThemeBytes instanceof Uint8Array &&
          (s.flags & APP_THEME) !== 0
        ) {
          s.pendingEvents.push({
            type: "intent",
            intent: FE_RX_INTENT_THEME_CHANGE,
            bytes: activeThemeBytes.slice(),
          });
        }
        if (s.app && s.app.id === "globe") {
          if (s.globeNet) s.globeNet.close();
          s.globeNet = createBrowserGlobeNet((bytes) => {
            const idx = s.pendingEvents.findIndex(
              (ev) =>
                ev &&
                ev.type === "vfs_mount" &&
                ev.path === "/mnt/net/0/stream.fgs1",
            );
            const ev: HostEvent = {
              type: "vfs_mount",
              path: "/mnt/net/0/stream.fgs1",
              bytes,
            };
            if (idx >= 0) s.pendingEvents[idx] = ev;
            else s.pendingEvents.push(ev);
          });
        }
        emitSlotState(s);
        scheduleChildTick(s);
        return;
      }
      if (data.prepare) {
        const p = data.prepare;
        if (!s.inFlight || s.pendingFrameSeq !== 0 || !p.frameSeq) return;
        s.pendingFrameSeq = p.frameSeq >>> 0;
        const accept = s.gpu ? s.gpu.prepare(p.creates || []) : true;
        sendChild(
          s,
          { ack: true, accept, frameSeq: s.pendingFrameSeq },
          TICK_WATCHDOG_MS,
        );
        return;
      }
      if (data.idle) {
        if (!s.inFlight || s.pendingFrameSeq !== 0) return;
        clearTimeout(s.watchdog);
        s.watchdog = 0;
        s.inFlight = false;
        return;
      }
      if (data.discarded) {
        if (!s.inFlight || data.frameSeq >>> 0 !== s.pendingFrameSeq) return;
        clearTimeout(s.watchdog);
        s.watchdog = 0;
        s.pendingFrameSeq = 0;
        s.inFlight = false;
        return;
      }
      if (data.frame) {
        if (!s.inFlight || data.frameSeq >>> 0 !== s.pendingFrameSeq) return;
        clearTimeout(s.watchdog);
        s.watchdog = 0;
        s.pendingFrameSeq = 0;
        if (
          !wall &&
          !parentPane &&
          data.camera &&
          s.app?.id === "camera" &&
          !s.owner &&
          !s.paused &&
          !invite &&
          !hostedRoom &&
          !cartParam &&
          !s.app.surface
        ) {
          if (!s.camera) {
            s.camera = new CameraInput();
            void s.camera.start();
          }
        } else if (s.camera) {
          s.camera.stop();
          s.camera = undefined;
          s.pendingEvents.push({
            type: "vfs_mount",
            path: "/mnt/pin/video",
            bytes: null,
          });
        }
        if (wall && data.fields && s.app && s.app.flags & PROJECT_FIELDS) {
          fieldsChanged = true;
          s.projectValues = data.fields;
        }
        if (data.controls) {
          if (data.controls[0]! & 0x80000000 && data.checkpoint)
            s.processorData = data.checkpoint;
          if (
            wall &&
            (!s.controls ||
              s.controls[0] !== data.controls[0] ||
              s.controls[1] !== data.controls[1] ||
              (data.controls[0]! & 0x80000000 &&
                (s.controls[2] !== data.controls[2] ||
                  s.controls[4] !== data.controls[4])))
          ) {
            panelsChanged = true;
          }
          s.controls = data.controls;
          if (
            s.restoringControls &&
            !s.pendingEvents.some(
              (e) =>
                e.type === "intent" && e.intent === FE_RX_INTENT_ROUTE_OPEN,
            )
          )
            s.restoringControls = false;
        }
        if (data.checkpoint) s.checkpoint = Array.from(data.checkpoint);
        s.activeProgram = data.programId;
        if (data.bento && s.documentName) {
          s.bento = { ...data.bento, label: s.documentName };
        }
        if (s.fields && !s.owner) {
          const pending = patchBento(s, s.fields);
          if (pending) {
            await pending;
            if (stopped || s.instanceId !== instId || s.revSeq !== curRev)
              return;
          }
        }
        const feeds = slotBenchHandles(s);
        if (s.nested && compositor) {
          s.nested.apply(data.frame);
        } else if (s.nested) {
          try {
            const outputs = await s.nested.draw(
              data.projected,
              data.frame.displayFocus,
            );
            if (s.instanceId !== instId || s.revSeq !== curRev) return;
            feeds.push(...outputs);
          } catch (err) {
            console.warn("Child workspace", err);
            if (s.instanceId === instId && s.revSeq === curRev)
              closeSlot(port, false, true);
            return;
          }
        }
        const linking = s.fields?.update(data.frame, feeds);
        if (linking) {
          await linking;
          if (stopped || s.instanceId !== instId || s.revSeq !== curRev) return;
        }
        s.inFlight = false;
        if (data.frame.closeRequested) {
          closeSlot(port, false, false, true);
          return;
        }
        if (data.frame.audioChunks?.length && !(s.flags & APP_AUDIO)) {
          s.flags |= APP_AUDIO;
          if (s.publishedLive) emitSlotState(s);
        }
        if (s.gpu) {
          if (room && (s.app?.id === "prism" || s.app?.id === "crt")) {
            const mesh = data.frame.meshUploads.length
              ? data.frame.meshUploads
              : s.visual?.mesh;
            if (mesh) s.visual = { mesh, frame: data.frame };
          }
          const vector =
            data.frame.slug &&
            !data.frame.composites?.length &&
            !data.frame.meshDraws?.length;
          const ratio = vector ? (s.density ?? dpr) : dpr;
          const surf = s.gpu.drawFrame(data.frame, s.w, s.h, ratio, {
            clearRgba8: activeClearRgba8(),
            onDownload: downloadTo(s.worker!, data),
            benchHandles: feeds,
            publishPayload: s.app?.payload,
          });
          if (surf) {
            if ("rgba" in surf) s.pixels = surf.rgba;
            else bind(s.handle, surf);
            if (!s.publishedLive || s.texW !== surf.w || s.texH !== surf.h) {
              s.publishedLive = true;
              s.texW = surf.w;
              s.texH = surf.h;
              pendingImportUpdates.push({
                port,
                handle: s.handle,
                epoch: s.epoch,
                w: surf.w,
                h: surf.h,
                present: true,
              });
              emitSlotState(s);
            }
          }
        }
        if (data.replaying) {
          scheduleChildTick(s);
          return;
        }
        if (
          audible() &&
          port === audioFocusPort &&
          !patchMuted &&
          !s.paused &&
          data.frame.audioChunks
        ) {
          pushAudioChunks(data.frame.audioChunks);
        }
        /* Capability-gated Web FNET action handler (RFD 0025): SystemGlobe only. */
        if (
          s.app &&
          s.app.id === "globe" &&
          s.globeNet &&
          Array.isArray(data.frame.worldEvents)
        ) {
          for (let wi = 0; wi < data.frame.worldEvents.length; wi++) {
            s.globeNet.handleWorldEvent(data.frame.worldEvents[wi]);
          }
        }
        // Clipboard grants belong to the focused local pane only.
        if (
          s === copyGrant &&
          focusedKeys === s &&
          !s.owner &&
          port === audioFocusPort
        ) {
          const copy = data.frame.intents?.find(
            (i) => i.kind === FE_INTENT_CLIPBOARD_SET,
          );
          if (copy) {
            copyGrant = undefined;
            executeIntents([copy]);
          }
        }
      }
    };

    const roomInvite =
      app.id === "world" && app.projection && app.cart_path === "game.wasm"
        ? desktopSession.invite
        : "";
    if (roomInvite) desktopSession.invite = "";
    const childManifest = {
      apps: compositor
        ? appCatalog.map(({ projection: _, ...entry }) => entry)
        : undefined,
      id: app.id,
      index_sha256: app.index_sha256,
      release_sha256: app.release_sha256,
      projection: app.projection,
      inputs: app.inputs,
      default_w: app.default_w,
      default_h: app.default_h,
      cart_path: app.cart_path,
      cart_bytes: app.cart_bytes,
      cart_sha256: app.cart_sha256,
      cart_crc32: app.cart_crc32,
      pack_path: app.pack_path || "",
      pack_bytes: app.pack_bytes || 0,
      pack_sha256: app.pack_sha256 || "",
      base_path: "",
    };
    /* Stage B child Workers have zero host-FS access; VFS is strictly own embedded fb_data (+ optional pack_path). */
    const childAuth =
      compositor || app.id === "slab" || app.id === "globe"
        ? 8 | 16 | 4
        : app.surface || (s.movable && !(wall && app.flags & PROJECT_FIELDS))
          ? 8
          : 8 | 16;
    sendChild(
      s,
      {
        power: true,
        assetBase,
        manifest: childManifest,
        library: library(childAliases),
        invite: roomInvite,
        localProfile,
        parkable: !!s.panel,
        panelState:
          s.panel && s.checkpoint ? Uint8Array.from(s.checkpoint) : panelState,
        bentoInput:
          !app.surface &&
          !s.owner &&
          layout(app).some((pin) => pin.startsWith("bento:")),
        bentoOutput: !!(app.flags & BENTO_OUT) && !app.surface && !s.owner,
        localPanel: !wall && localPanel(app),
        projectFields:
          wall && !!(app.flags & PROJECT_FIELDS) && !app.surface && !s.owner,
        dsp: !!(app.flags & (AUDIO_OUT | AUDIO_SINK)) && !app.surface,
        surface: app.surface,
        movable: s.movable,
        stageBParent: compositor,
        slowBoot: false,
        delayMs: 8,
        hasWebGpu: !softwareFallback,
        gpuFeatures,
        textureEdge,
        storageBytes,
        deviceProfile,
        useP3,
        dispW: s.w,
        dispH: s.h,
        grantedAuthority: childAuth,
        initialThemeBytes:
          activeThemeBytes instanceof Uint8Array
            ? activeThemeBytes.slice()
            : null,
      },
      BOOT_WATCHDOG_MS,
    );
  }

  // Each worker reserves independent Wasm address spaces for firmware and guest.
  // Keep the surface, DSP instance and lease alive when a panel yields its worker.
  const panelConcurrency = Math.min(
    16,
    Math.max(4, navigator.hardwareConcurrency || 4),
  );
  function schedulePanels() {
    const queuedPanels: Slot[] = [],
      idle: Slot[] = [];
    let free = panelConcurrency;
    for (const s of slots) {
      if (!s.panel) continue;
      if (!s.worker) {
        if (
          !s.paused &&
          (!s.publishedLive || s.pendingEvents.length || s.panel.visible)
        )
          queuedPanels.push(s);
        continue;
      }
      free--;
      if (
        s.bootReady &&
        s.publishedLive &&
        !s.inFlight &&
        !s.heldMods &&
        !s.pendingEvents.length &&
        s.checkpoint?.length &&
        s.controls &&
        s.move === null
      )
        idle.push(s);
    }
    if (!queuedPanels.length) return;
    const priority = (s: Slot) =>
      s.pendingEvents.length
        ? 3
        : !s.publishedLive
          ? 2
          : s.panel?.visible
            ? 1
            : 0;
    queuedPanels.sort((a, b) => priority(b) - priority(a));
    idle.sort((a, b) => priority(b) - priority(a));
    for (const s of queuedPanels) {
      if (!free) {
        const victim = idle.pop();
        if (!victim || priority(victim) >= priority(s)) break;
        victim.worker!.terminate();
        victim.worker = null;
        victim.bootReady = false;
        victim.accMs = 0;
        clearTimeout(victim.watchdog);
        victim.watchdog = 0;
      } else free--;
      s.panel!.start();
    }
  }

  function applyStageBOutputs(frame: Frame) {
    if (!stageBActive) return;
    if (frame.drawOps != null) {
      for (const s of slots) if (s.panel) s.panel.visible = false;
      for (const c of frame.composites ?? []) {
        const s = findSlotByHandle(c.handle, c.epoch);
        if (s?.panel && c.imported) s.panel.visible = true;
      }
    }
    for (const ev of frame.worldEvents) {
      if (ev.eventId !== RESTORE_ASSET || ev.data.byteLength <= 4) continue;
      const epoch = new DataView(ev.data.buffer, ev.data.byteOffset).getUint32(
        0,
        true,
      );
      const slot = findSlotByHandle(ev.target, epoch);
      if (
        !slot?.controls ||
        !(slot.controls[0]! & 0x80000000) ||
        slot.state !== STITCH_PORT_LIVE
      )
        continue;
      slot.pendingEvents.push(
        {
          type: "vfs_mount",
          path: "/mnt/pin/shared.fgs1",
          bytes: ev.data.slice(4),
        },
        {
          type: "intent",
          intent: FE_RX_INTENT_ROUTE_OPEN,
          text: "/panel/state",
        },
      );
    }
    if (frame.sbCtls && frame.sbCtls.length > 0) {
      for (let i = 0; i < frame.sbCtls.length; i++) {
        const c = frame.sbCtls[i];
        if (c.op === STITCH_CTL_SPAWN) {
          spawnSlot(c.port, c.arg0, c.arg1, c.arg2);
        } else if (c.op === STITCH_CTL_SOCKET && wall) {
          const s = findSlotByHandle(c.handle, c.arg0);
          const jack = sockets[c.arg1];
          if (!s?.app || s.owner || !jack || s.state !== STITCH_PORT_LIVE)
            continue;
          if (
            (jack.pin === IMAGE_PIN &&
              layout(s.app)[0]?.startsWith("image:")) ||
            (jack.pin === PROJECTOR_PIN && s.app.flags & IMAGE_OUT) ||
            (jack.pin === SPEAKER_PIN && s.app.flags & AUDIO_SINK)
          ) {
            s.terminal = jack.name;
            graphDirty = true;
          }
        } else if (c.op === STITCH_CTL_CLOSE) {
          const s = findSlotByHandle(c.handle, c.arg0);
          if (s) closeSlot(s.port, true, false);
        } else if (c.op === STITCH_CTL_PAUSE) {
          const s = findSlotByHandle(c.handle, c.arg0);
          if (s && !s.paused && s.move === null) {
            s.camera?.stop();
            s.camera = undefined;
            s.paused = true;
            s.state = STITCH_PORT_PAUSED;
            emitSlotState(s);
          }
        } else if (c.op === STITCH_CTL_RESUME) {
          const s = findSlotByHandle(c.handle, c.arg0);
          if (s && s.paused) {
            s.paused = false;
            s.state =
              s.bootReady || (s.panel && s.publishedLive)
                ? STITCH_PORT_LIVE
                : STITCH_PORT_BOOTING;
            emitSlotState(s);
          }
        } else if (c.op === STITCH_CTL_RESTART) {
          const s = findSlotByHandle(c.handle, c.arg0);
          if (s) {
            const appIdx = s.appIdx;
            const rw = c.arg1 >= 64 ? c.arg1 : s.w;
            const rh = c.arg2 >= 64 ? c.arg2 : s.h;
            spawnSlot(s.port, appIdx, rw, rh);
          }
        } else if (c.op === STITCH_CTL_MOVE) {
          const s = findSlotByHandle(c.handle, c.arg0);
          if (
            !s ||
            !s.movable ||
            !s.publishedLive ||
            s.paused ||
            s.move !== null ||
            !s.owner ||
            c.arg1 !== 0
          )
            continue;
          s.move = 0;
          s.lastMove = null;
          // Stop dispatch, let the current prepare/commit finish, then freeze.
          emitSlotState(s);
        } else if (c.op === STITCH_CTL_AUDIO_FOCUS) {
          if (c.arg2 !== 0) {
            if (wall || parentPane) continue;
            if (audioCtx) devices.attach(audioCtx);
            else if (navigator.userActivation?.hasBeenActive)
              void ensureAudio();
            devices.request(
              c.arg2 >>> 0,
              c.arg1 >>> 0,
              c.arg2 >>> 0 !== 0xffffffff && consumeGesture(),
            );
            emit({
              type: "vfs_mount",
              path: "sys/audio",
              bytes: devices.report(),
            });
            continue;
          }
          patchMuted = !!c.arg1;
          audioFocusPort = c.arg0 === STITCH_AUDIO_MUTE_ALL ? -1 : c.arg0 | 0;
          if (parentPane) continue;
          const focus = slots[audioFocusPort];
          if (focus !== focusedKeys) copyGrant = undefined;
          editorFocused = !!((focus?.app?.flags ?? 0) & 8);
          focusedKeys = editorFocused ? focus : undefined;
          updateDebugSnapshot();
        } else if (c.op === STITCH_CTL_SET_THEME) {
          if (routing.wire_theme(c.arg0)) graphDirty = true;
          if (
            c.themeBytes instanceof Uint8Array &&
            c.themeBytes.byteLength === 320
          ) {
            activeThemeBytes = c.themeBytes.slice();
            for (let p = 0; p < slots.length; p++) {
              const s = slots[p];
              if (!s || !s.worker || !s.bootReady || s.move !== null) continue;
              if ((s.flags & APP_THEME) === 0) continue;
              s.pendingEvents.push({
                type: "intent",
                intent: FE_RX_INTENT_THEME_CHANGE,
                bytes: activeThemeBytes.slice(),
              });
            }
          }
        } else if (
          (c.op === STITCH_CTL_WIRE_ADD || c.op === STITCH_CTL_WIRE_DEL) &&
          slots[c.port]?.handle === c.handle
        ) {
          graphDirty = true;
          graphSlots().wire_edit(
            Number(c.op === STITCH_CTL_WIRE_ADD),
            c.port,
            c.arg0,
            c.arg1,
            c.arg2,
          );
        }
      }
    }
    for (const ev of frame.worldEvents) {
      if (ev.eventId !== RESOURCE_REQUEST) continue;
      const core = graphSlots();
      const ptr = core.wire_command(ev.data.byteLength);
      if (!ptr) continue;
      new Uint8Array(core.memory.buffer, ptr, ev.data.byteLength).set(ev.data);
      const n = core.wire_submit(Number(wall || roomDesktop));
      emit({
        type: "vfs_mount",
        path: "sys/reply",
        bytes: new Uint8Array(core.memory.buffer, core.wire_reply(), n).slice(),
      });
      graphDirty = true;
    }
    publishGraph();
    if (frame.sbViewports && frame.sbViewports.length > 0) {
      for (let i = 0; i < frame.sbViewports.length; i++) {
        const vp = frame.sbViewports[i];
        const s = findSlotByHandle(vp.handle, vp.epoch);
        if (!s) continue;
        s.w = vp.w;
        s.h = vp.h;
        s.density = vp.dprX100
          ? Math.max(0.25, Math.min(8, vp.dprX100 / 100))
          : dpr;
        if (s.move !== null) continue;
        s.pendingEvents.push({
          type: "viewport",
          w: vp.w,
          h: vp.h,
          dprX100: vp.dprX100 || Math.round(dpr * 100),
        });
      }
    }
    if (frame.sbRoutes && frame.sbRoutes.length > 0) {
      for (let i = 0; i < frame.sbRoutes.length; i++) {
        const r = frame.sbRoutes[i];
        const s = findSlotByHandle(r.handle, r.epoch);
        if (!s || s.paused || s.move !== null) continue;
        if (r.kind === STITCH_ROUTE_EV_PICK) {
          if (s.worker && s.bootReady)
            s.worker.postMessage({
              session: sessionId,
              instanceId: s.instanceId,
              revocationSeq: s.revSeq,
              pick: [r.u[0], r.handle, r.epoch, r.u[1], r.u[2], r.u[3]],
            });
        } else if (r.kind === STITCH_ROUTE_EV_KEY) {
          s.heldMods = r.u[2] >>> 0;
          s.pendingEvents.push({
            type: "key",
            code: r.u[0] >>> 0,
            state: r.u[1] >>> 0,
            mods: r.u[2] >>> 0,
          });
        } else if (r.kind === STITCH_ROUTE_EV_TEXT) {
          if (r.text) {
            s.pendingEvents.push(
              /[^\x20-\x7e\x80-\uFFFF]/.test(r.text)
                ? {
                    type: "intent",
                    intent: FE_RX_INTENT_PASTE_UTF8,
                    text: r.text,
                  }
                : { type: "text", text: r.text },
            );
          }
        } else if (r.kind === STITCH_ROUTE_EV_PTR) {
          s.pendingEvents.push({
            type: "ptr",
            x: bitsToF32(r.u[0]),
            y: bitsToF32(r.u[1]),
            dx: 0,
            dy: 0,
            wx: bitsToF32(r.u[2]),
            wy: bitsToF32(r.u[3]),
            wheelMods: parentPane?.tickMods ?? rootMods,
            buttons: r.u[4] >>> 0,
            kind: r.u[5] >>> 0,
          });
        } else if (r.kind === STITCH_ROUTE_EV_CANCEL) {
          s.heldMods = 0;
          s.pendingEvents.push({
            type: "ptr",
            x: 0,
            y: 0,
            dx: 0,
            dy: 0,
            wx: 0,
            wy: 0,
            buttons: 0,
            kind: 4,
          });
        } else if (r.kind === STITCH_ROUTE_EV_ROUTE_OPEN) {
          if (wall && !previous.length) s.restoringControls = true;
          s.pendingEvents.push({
            type: "intent",
            intent: FE_RX_INTENT_ROUTE_OPEN,
            text: r.text || "/",
          });
        }
      }
    }
  }

  function scheduleTick() {
    if (stopped || inFlight) return;
    inFlight = true;
    pendingFrameSeq = 0;
    if (wallStart === "request") wallStart = "pending";
    const importUpdates = updates();
    rootTick(pendingEvents.splice(0), importUpdates);
  }
  function updates() {
    if (cursorsChanged) {
      const live = slots.filter(
        (s) => s.audioCursor !== undefined && s.state === STITCH_PORT_LIVE,
      );
      const words = new Uint32Array(live.length * 3);
      for (const [i, s] of live.entries()) {
        words[3 * i] = s.port;
        words[3 * i + 1] = s.epoch;
        words[3 * i + 2] = s.audioCursor!;
      }
      emit({
        type: "vfs_mount",
        path: "mnt/pin/cursors",
        bytes: new Uint8Array(words.buffer),
      });
      cursorsChanged = false;
    }
    if (wall && fieldsChanged) {
      const rows: number[] = [];
      for (const slot of slots) {
        if (!slot.epoch || !slot.projectValues) continue;
        for (let i = 0; i < slot.projectValues.length; i += 5) {
          rows.push(
            slot.port,
            slot.epoch,
            ...slot.projectValues.slice(i, i + 5),
          );
        }
      }
      const bytes = new Uint8Array(rows.length * 4);
      const view = new DataView(bytes.buffer);
      rows.forEach((v, i) => view.setUint32(i * 4, v, true));
      emit({ type: "vfs_mount", path: "mnt/pin/fields", bytes });
      fieldsChanged = false;
    }
    if (wall && panelsChanged) {
      // The mount replaces a file. Never lose earlier panels when several
      // workers publish between two projected desktop ticks.
      const live = slots.filter((s) => s.epoch && s.controls);
      const assetOf = (s: (typeof live)[number]) =>
        s.controls![0]! & 0x80000000 ? s.processorData : undefined;
      const bytes = new Uint8Array(
        live.reduce((n, s) => n + 24 + (assetOf(s)?.length ?? 0), 0),
      );
      const view = new DataView(bytes.buffer);
      let at = 0;
      for (const slot of live) {
        const asset = assetOf(slot);
        const c = slot.controls!;
        for (const field of [
          slot.port,
          slot.epoch,
          (c[0]! >>> 8) & 1,
          c[1]!,
          c[4]!,
          asset?.length ?? 0,
        ]) {
          view.setUint32(at, field, true);
          at += 4;
        }
        if (asset) {
          bytes.set(asset, at);
          at += asset.length;
        }
      }
      emit({ type: "vfs_mount", path: "mnt/pin/panels", bytes });
      panelsChanged = false;
    }
    return pendingImportUpdates.splice(0);
  }
  function rootTick(events: HostEvent[], importUpdates: Update[]) {
    rootMods = tickModifiers(events, heldMods);
    // Keep only the newest pixels per live slot. The parent validator already
    // composites imported RGBA in draw order, including clip and source rects.
    const transfers = [];
    if (softwareFallback) {
      for (const s of slots) {
        if (!s.pixels) continue;
        importUpdates.push({
          port: s.port,
          handle: s.handle,
          epoch: s.epoch,
          w: s.texW,
          h: s.texH,
          present: true,
          rgba: s.pixels,
        });
        transfers.push(s.pixels.buffer);
        s.pixels = null;
      }
    }
    const dropped = droppedEvents;
    droppedEvents = 0;
    tickStartPerf = performance.now();
    sendWorker(
      {
        importUpdates,
        tick: {
          buttons: 0,
          keyMods: rootMods,
          moveFwd: 0,
          moveRight: 0,
          lookYaw: 0,
          lookPitch: 0,
          events,
          dropped,
          dispW: vpW,
          dispH: vpH,
          dpr,
          softwareFallback,
        },
      },
      TICK_WATCHDOG_MS,
      transfers,
    );
  }

  function rafLoop(now: number) {
    if (stopped) return;
    if (!softwareFallback) {
      const curDpr = Math.min(8, Math.max(0.25, window.devicePixelRatio || 1));
      if (curDpr !== dpr) updateCanvasSize(true);
    }
    const stepMs = (dtUnits * 1000) / 300;
    if (lastRaf === 0) lastRaf = now;
    const delta = Math.max(0, now - lastRaf);
    lastRaf = now;
    accMs = Math.min(accMs + delta, stepMs * 4);

    advance(delta);
    if (
      !inFlight &&
      (accMs >= stepMs ||
        pendingEvents.length > 0 ||
        pendingImportUpdates.length > 0)
    ) {
      if (accMs >= stepMs) accMs -= stepMs;
      scheduleTick();
    }
    requestAnimationFrame(rafLoop);
  }

  function advance(delta: number) {
    if (stageBActive) {
      schedulePanels();
      if (!parentPane) syncPatch();
      for (let i = 0; i < slots.length; i++) {
        const s = slots[i];
        if (!s.worker || !s.bootReady || s.paused) continue;
        s.nested?.advance(delta);
        const cStep = (s.dtUnits * 1000) / 300;
        s.accMs = Math.min(s.accMs + delta, cStep * 4);
        // An early resize or pointer event must never synthesize an extra PCM packet.
        const inputReady = s.pendingEvents.length > 0 && !(s.flags & APP_AUDIO);
        if (!s.inFlight && (s.accMs >= cStep || inputReady)) {
          if (s.accMs >= cStep) s.accMs -= cStep;
          scheduleChildTick(s);
        }
      }
    }
  }

  let disposed = false;
  async function drawProjection(
    next: ProjectedFrame | null | undefined,
    focus: number | null = null,
  ): Promise<Handles> {
    if (focus !== null) desktopFocused = focus > 0;
    if (next === null) detachScreen();
    if (gpu && next) {
      const { frame, programs, w, h, dpr: pixelRatio } = next;
      if (programs) {
        detachScreen();
        projected = gpu.createCompositorTarget(imports);
        if (programs.length) await projected.installPrograms(programs);
        if (stopped || disposed) return [];
      }
      attenuation = next.attenuation;
      sockets = next.sockets;
      if (!projected || !projected.prepare(frame.surfaceCreates))
        throw Error("Cannot allocate projected Stitch display");
      const surface = projected.drawFrame(frame, w, h, pixelRatio);
      if (surface) bind(screen, surface);
      applyStageBOutputs(frame);
    }
    return projected
      ? [
          sample(screen),
          ...sockets
            .filter((j) => j.pin === PROJECTOR_PIN)
            .map((j) =>
              sample(
                slots.find((s) => s.terminal === j.name && s.publishedLive)
                  ?.handle ?? 0,
              ),
            ),
        ]
      : [];
  }
  if (parentPane) {
    stageBActive = true;
    wall = !paneImports;
    appCatalog = catalog;
    return {
      receive(data) {
        if (wall || disposed) return;
        const core = graphSlots();
        const ptr = core.wire_transfer(data.length);
        if (data.length && !ptr) throw Error("Cannot mount namespace");
        new Uint8Array(core.memory.buffer, ptr, data.length).set(data);
        if (core.wire_receive()) graphDirty = true;
      },
      inspect,
      apply: applyStageBOutputs,
      collect,
      advance,
      updates,
      draw: drawProjection,
      close() {
        disposed = true;
        detachScreen();
      },
    };
  }

  worker.onerror = (e) => {
    for (let i = 0; i < slots.length; i++) closeSlot(i, false, false);
    quarantine(e.message || "Worker runtime error");
  };
  worker.onmessage = async ({ data }: MessageEvent<Response>) => {
    if (stopped || !data || typeof data !== "object") return;
    if (
      data.session >>> 0 !== sessionId ||
      data.instanceId >>> 0 !== instanceId ||
      data.revocationSeq >>> 0 !== revocationSeq
    ) {
      return;
    }
    if (data.waiting) {
      // Media is paged synchronously inside tickPrepare. Bound total wait time
      // separately so repeated range requests cannot reset either deadline.
      if (!inFlight || pendingFrameSeq !== 0) return;
      const next = data.waiting !== "guest";
      if (next === ioWait) return;
      const elapsed = performance.now() - phaseStart;
      if (ioWait) ioRemaining -= elapsed;
      else guestRemaining -= elapsed;
      if (ioRemaining <= 0 || guestRemaining <= 0) {
        quarantine(
          ioWait
            ? "Room or media request timed out"
            : "Cartridge tick timed out",
        );
        return;
      }
      ioWait = next;
      armWatchdog(
        next ? ioRemaining : guestRemaining,
        next ? data.waiting : "cartridge tick",
      );
      return;
    }
    if (data.trip) {
      if (data.trip.room) {
        // Carry the one-use ticket across this tab's navigation only.
        if (data.trip.reservation)
          sessionStorage.setItem(
            "world.trip." + data.trip.room,
            data.trip.reservation,
          );
        devices.close();
        roomVoice?.stop();
        location.assign("/play/?room=" + encodeURIComponent(data.trip.room));
      } else {
        const status = document.createElement("output");
        status.role = "status";
        status.textContent = data.trip.error || "Room unavailable";
        document.querySelector("#fb-room")?.append(status);
        setTimeout(() => status.remove(), 5000);
      }
      return;
    }
    if (data.present) {
      roomVoice?.update(data.present, data.names);
      return;
    }
    if (data.post) {
      display.drawPost(data.rgba);
      return;
    }
    if (data.error) {
      for (let i = 0; i < slots.length; i++) closeSlot(i, false, false);
      quarantine(data.error);
      return;
    }

    if (data.ready) {
      if (data.earshot)
        roomVoice = earshot(data.earshot, assetBase, (nickname) => {
          worker.postMessage({
            nickname,
            session: sessionId,
            instanceId,
            revocationSeq,
          });
        });
      if (data.gpuPrograms?.length) {
        try {
          if (!gpu) throw Error("GPU unavailable");
          await gpu.installPrograms(data.gpuPrograms);
          if (stopped || data.revocationSeq >>> 0 !== revocationSeq) return;
          rootFields = new FieldPrograms(gpu, data.gpuPrograms);
        } catch (error) {
          quarantine(
            "Rejected cartridge program: " +
              (error instanceof Error ? error.message : String(error)),
          );
          return;
        }
        if (stopped || data.revocationSeq >>> 0 !== revocationSeq) return;
      }
      clearTimeout(watchdog);
      dtUnits = data.dtUnits || 5;
      dropGrant = data.maxFileBytes;
      basePath = data.basePath || "";
      wall = !!data.wall;
      if (wall) {
        roomOrigin = 0;
        wallStart = undefined;
        lastClock = -Infinity;
      }
      if (wall) mountResources(data.resources);
      stageBActive =
        (wall || data.stageBParent) &&
        Array.isArray(data.apps) &&
        data.apps.length > 0;
      appCatalog = stageBActive ? data.apps : [];
      console.info(
        "Computer ready:",
        data.steps,
        "BIOS steps,",
        data.reads,
        "DMA reads, dt_units_300 =",
        dtUnits,
        stageBActive ? ", Stage B apps =" : "",
        stageBActive ? appCatalog.length : "",
      );
      pushEvent({
        type: "viewport",
        w: vpW,
        h: vpH,
        dprX100: Math.round(dpr * 100),
      });
      if (stageBActive && savedRack) {
        for (const panel of savedRack.panels) {
          const i = appCatalog.findIndex((a) => a.id === panel.id);
          const app = appCatalog[i];
          spawnSlot(
            panel.port,
            i,
            app.default_w,
            app.default_h,
            Uint8Array.from(panel.state),
          );
        }
      }
      if (stageBActive) saveAfter = performance.now() + 1500;
      if (!savedRack)
        pushEvent({
          type: "intent",
          intent: FE_RX_INTENT_ROUTE_OPEN,
          text: resolveInitialRoute(),
        });
      if (!stageBActive && cartParam === "globe") {
        if (rootGlobeNet) rootGlobeNet.close();
        rootGlobeNet = createBrowserGlobeNet((bytes) => {
          if (stopped) {
            if (rootGlobeNet) rootGlobeNet.close();
            return;
          }
          pushEvent({
            type: "vfs_mount",
            path: "/mnt/net/0/stream.fgs1",
            bytes,
          });
        });
      }
      updateDebugSnapshot();
      requestAnimationFrame(rafLoop);
      return;
    }

    if (data.prepare) {
      const p = data.prepare;
      if (
        !inFlight ||
        pendingFrameSeq !== 0 ||
        p.session >>> 0 !== sessionId ||
        p.instanceId >>> 0 !== instanceId ||
        p.revocationSeq >>> 0 !== revocationSeq ||
        !p.frameSeq
      ) {
        return;
      }
      pendingFrameSeq = p.frameSeq >>> 0;
      const accept = display.prepare(p.creates || []);
      sendWorker(
        {
          ack: true,
          accept,
          frameSeq: pendingFrameSeq,
        },
        TICK_WATCHDOG_MS,
      );
      return;
    }

    if (data.idle) {
      if (!inFlight || pendingFrameSeq !== 0) return;
      clearTimeout(watchdog);
      inFlight = false;
      return;
    }

    if (data.discarded) {
      if (!inFlight || data.frameSeq >>> 0 !== pendingFrameSeq) return;
      clearTimeout(watchdog);
      pendingFrameSeq = 0;
      inFlight = false;
      return;
    }

    if (data.frame) {
      if (!inFlight || data.frameSeq >>> 0 !== pendingFrameSeq) return;
      clearTimeout(watchdog);
      pendingFrameSeq = 0;
      if (
        stageBActive &&
        localProfile &&
        data.checkpoint &&
        performance.now() > saveAfter
      ) {
        const open = slots.filter((s) => s.state !== STITCH_PORT_EMPTY);
        if (
          open.every(
            (s) => s.state === STITCH_PORT_LIVE && s.checkpoint && s.app,
          )
        ) {
          try {
            storeRack(
              localProfile,
              data.checkpoint,
              open.map((s) => ({
                port: s.port,
                id: s.app!.id,
                state: s.checkpoint!,
              })),
            );
          } catch (err) {
            console.warn("Could not store local patch", err);
            localProfile = undefined;
          }
        }
      }
      const linking = rootFields?.update(data.frame);
      if (linking) {
        await linking;
        if (stopped || data.revocationSeq >>> 0 !== revocationSeq) return;
      }
      if (data.frame.displayFocus !== null) {
        desktopFocused = data.frame.displayFocus > 0;
        roomVoice?.focusDesktop(desktopFocused);
      }
      let screenFeeds: Handles = [];
      if (wall) {
        try {
          if (!data.replaying) roomOrigin = data.roomOrigin ?? 0;
          screenFeeds = await drawProjection(data.projected);
          if (wallStart === "pending" && !data.replaying) wallStart = "ready";
        } catch (error) {
          quarantine(error);
          return;
        }
        if (stopped || data.revocationSeq >>> 0 !== revocationSeq) return;
      }
      inFlight = false;
      if (data.frame.closeRequested) {
        for (const s of slots) closeSlot(s.port, false, false);
        stopRoot();
        canvas.hidden = true;
        showBanner("Application closed", false);
        rebootBtn.hidden = false;
        return;
      }
      if (
        typeof data.frame.relativePointer === "boolean" &&
        relativePointer !== data.frame.relativePointer
      ) {
        relativePointer = data.frame.relativePointer;
        if (relativePointer) lockFromGesture();
        else if (document.pointerLockElement === canvas)
          document.exitPointerLock();
      }
      display.drawFrame(data.frame, {
        onDownload: downloadTo(worker, data),
        clearRgba8: activeClearRgba8(),
        benchHandles: screenFeeds,
      });
      publish?.();
      if (!wall) applyStageBOutputs(data.frame);

      if (rootGlobeNet && Array.isArray(data.frame.worldEvents)) {
        for (let wi = 0; wi < data.frame.worldEvents.length; wi++) {
          rootGlobeNet.handleWorldEvent(data.frame.worldEvents[wi]);
        }
      }
      // Still submit historical resource updates. Skip old sound and external
      // actions, and drain the journal without waiting for a display refresh.
      if (data.replaying) {
        scheduleTick();
        return;
      }
      pushAudioChunks(data.frame.audioChunks);
      executeIntents(data.frame.intents);
    }
  };

  const publish =
    params.get("display") === "share" && location.hostname === "127.0.0.1"
      ? shareDisplay(assetBase, canvas, (e) => {
          // A remote input never authorizes side effects on the presenting OS.
          gestureArmed = false;
          if (rawFrame && e.type === "ptr") {
            e.x *= vpW / Math.max(1, canvas.clientWidth);
            e.y *= vpH / Math.max(1, canvas.clientHeight);
          }
          pushEvent(e);
        })
      : null;
  const bootMode = params.get("boot");
  if (invite)
    history.replaceState(null, "", location.pathname + location.search);
  const key = "world.trip." + hostedRoom;
  const reservation = hostedRoom
    ? (sessionStorage.getItem(key) ?? undefined)
    : undefined;
  if (reservation) sessionStorage.removeItem(key);
  const slowBoot = bootMode === "slow";
  const profile = params.get("profile");
  localProfile =
    profile &&
    /^[a-z0-9_-]+$/i.test(profile) &&
    !cartParam &&
    !invite &&
    !hostedRoom
      ? "computer/rack/" + assetBase + profile
      : undefined;
  // Placement is a user action. Never accept grants from a cart or a room.
  if (!cartParam) {
    const accepting = () =>
      stageBActive &&
      !stopped &&
      (wall ? desktopFocused : !invite && !hostedRoom);
    const available = (s: Slot) =>
      s.movable &&
      !s.terminal &&
      s.publishedLive &&
      !s.paused &&
      !s.owner &&
      s.move === null &&
      s.state === STITCH_PORT_LIVE;
    if (!parentPane)
      canvas.addEventListener("drop", async (e) => {
        if (!e.isTrusted || !accepting()) return;
        const file = e.dataTransfer?.files[0];
        if (file?.name !== "grant.json") return;
        e.preventDefault();
        // A room edit may replace a pane while the file is being read.
        const leases = slots
          .filter(available)
          .map(({ app, instanceId: slotId, epoch, handle }) => ({
            app,
            instanceId: slotId,
            epoch,
            handle,
          }));
        try {
          const grant: ExecutorGrant = JSON.parse(await file.text());
          const matches = leases.filter((l) => l.app && approved(grant, l.app));
          if (!accepting() || matches.length !== 1)
            throw Error("Expected one live matching pane");
          const lease = matches[0]!;
          const s = findSlotByHandle(lease.handle, lease.epoch);
          if (
            !s ||
            !available(s) ||
            s.instanceId !== lease.instanceId ||
            s.app !== lease.app
          )
            throw Error("Stitch pane changed during grant");
          s.grant = grant;
          s.remoteExecutor = grant.host !== "127.0.0.1";
          s.move = 1;
          s.lastMove = null;
          pushEvent({
            type: "executor",
            id: 1,
            label: grant.host === "127.0.0.1" ? "Local executor" : grant.host,
            mask: 0,
          });
          emitSlotState(s);
        } catch (error) {
          console.warn("Stitch declined grant", error);
        }
      });
  }
  let savedRack: ReturnType<typeof readRack>;
  let saveAfter = Infinity;
  if (localProfile) {
    const manifest = await (
      await fetch(new URL("boot.json", assetBase))
    ).json();
    if (manifest.apps?.length && manifest.cart_path === "stitch.wasm")
      savedRack = readRack(localProfile, manifest.apps, STITCH_MAX_PORTS);
    else localProfile = undefined;
  }

  sendWorker(
    {
      power: true,
      invite: roomDesktop ? "" : invite,
      roomDesktop,
      library: library(inherited),
      hostedRoom,
      reservation,
      localProfile,
      panelState: savedRack ? Uint8Array.from(savedRack.layout) : undefined,
      assetBase,
      cartParam,
      watchPatch: !cartParam && !invite && params.get("patch") === "1",
      stageBParent: !cartParam,
      slowBoot,
      delayMs: slowBoot ? 45 : 0,
      hasWebGpu: !softwareFallback,
      gpuFeatures,
      textureEdge,
      storageBytes,
      deviceProfile,
      useP3,
      dispW: vpW,
      dispH: vpH,
    },
    BOOT_WATCHDOG_MS,
  );
  initAuxRadio();
}

/* Whisper-quiet opt-in CC0 Bench Radio (../audio/manifest.json, preload=none, media-src 'self'). */
function initAuxRadio() {
  // A mounted desktop has no surrounding publication or media directory.
  if (document.querySelector("base")) {
    return;
  }
  const bar = document.getElementById("fb-aux");
  const btn = document.getElementById("fb-aux-toggle");
  const lbl = document.getElementById("fb-aux-title");
  const prevBtn = document.getElementById("fb-aux-prev");
  const nextBtn = document.getElementById("fb-aux-next");
  if (!bar || !btn || !lbl || !prevBtn || !nextBtn) return;
  const audioBase = new URL("../audio/", assetBase);
  if (audioBase.origin !== location.origin) return;
  let tracks: Track[] = [];
  let idx = 0;
  const audio = new Audio();
  audio.preload = "none";

  function syncUi() {
    const playing = !audio.paused && !!audio.currentSrc;
    bar!.classList.toggle("playing", playing);
    btn!.setAttribute("aria-pressed", playing ? "true" : "false");
    const tr = tracks[idx];
    if (tr)
      lbl!.textContent =
        (tr.artist ? tr.artist + " - " : "") + (tr.title || tr.id || "Track");
  }
  function loadTrack(autoPlay: boolean) {
    const tr = tracks[idx];
    const rel = tr && (tr.filename || tr.file || tr.src);
    if (!rel) return;
    const url = new URL(rel, audioBase);
    if (url.origin !== location.origin) return;
    if (audio.src !== url.href) audio.src = url.href;
    if (autoPlay) audio.play().catch(() => {});
    syncUi();
  }
  for (const ev of ["pointerdown", "keydown"]) {
    bar.addEventListener(ev, (e) => e.stopPropagation());
  }
  btn.addEventListener("click", () => {
    if (!tracks.length) return;
    if (!audio.paused) {
      audio.pause();
      syncUi();
    } else {
      loadTrack(true);
    }
  });
  prevBtn.addEventListener("click", () => {
    if (!tracks.length) return;
    idx = (idx + tracks.length - 1) % tracks.length;
    loadTrack(!audio.paused);
  });
  nextBtn.addEventListener("click", () => {
    if (!tracks.length) return;
    idx = (idx + 1) % tracks.length;
    loadTrack(!audio.paused);
  });
  audio.addEventListener("ended", () => {
    if (!tracks.length) return;
    idx = (idx + 1) % tracks.length;
    loadTrack(true);
  });
  audio.addEventListener("play", syncUi);
  audio.addEventListener("pause", syncUi);

  fetch(new URL("manifest.json", audioBase), { credentials: "same-origin" })
    .then((r) => (r.ok ? r.json() : null))
    .then((doc) => {
      const list = Array.isArray(doc)
        ? doc
        : doc && Array.isArray(doc.tracks)
          ? doc.tracks
          : [];
      tracks = list.filter((t: Track) => t && (t.filename || t.file || t.src));
      if (!tracks.length) return;
      syncUi();
      bar.hidden = false;
    })
    .catch(() => {});
}

start().catch(quarantine);
