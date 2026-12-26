type RenderPerfEngine =
  | "webgl"
  | "webgpu"
  | "maplibre"
  | "mediabunny"
  | "canvas";

export interface ClientErrorContext {
  component?: string;
  type?: string;
  source?: string;
  line?: number;
  col?: number;
}

export interface RenderPerfMetric {
  engine: RenderPerfEngine;
  component: string;
  fpsAvg: number;
  frameP95Ms: number;
  jankPct: number;
  initMs?: number;
  sampleS: number;
  gpu?: string;
}

export interface RenderPerfTrackerOptions {
  engine: RenderPerfEngine;
  component: string;
  canvas?: HTMLCanvasElement | null;
  gl?: WebGLRenderingContext | WebGL2RenderingContext | null;
  initMs?: number;
}

export interface RenderPerfTracker {
  /** Zero-allocation frame timestamp recorder for existing render loops. */
  recordFrame(nowMs?: number): void;
  /** Reset last-frame baseline across pauses so idle gaps are not counted as jank. */
  pause(): void;
  /** Start a self-managed rAF sampler when the engine owns an internal loop. */
  start(): void;
  /** Stop the self-managed rAF sampler without disposing listeners. */
  stop(): void;
  /** Record initialization latency once async assets/shaders finish loading. */
  setInitMs(ms: number): void;
  /** Flush collected sample once (no-op if already flushed or zero frame deltas). */
  flush(): void;
  /** Flush if sample exists, stop rAF sampler, and detach canvas/window listeners. */
  dispose(): void;
}

const ERROR_HOOK_KEY = "__harrhyReportError" as const;
const PERF_HOOK_KEY = "__harrhyReportPerf" as const;

type BeaconErrorHook = (err: unknown, ctx?: ClientErrorContext) => void;
type BeaconPerfHook = (metric: RenderPerfMetric) => void;

const RING_CAPACITY = 300;
const JANK_THRESHOLD_MS = 33.3;
const MAX_ACTIVE_FRAME_DELTA_MS = 500;
const TARGET_ACTIVE_SAMPLE_MS = 5_000;

let fallbackErrorCount = 0;
const fallbackErrorSeen = new Set<string>();
let fallbackPerfCount = 0;

function stripQueryAndHash(url: string): string {
  const q = url.indexOf("?");
  const noQuery = q >= 0 ? url.slice(0, q) : url;
  const h = noQuery.indexOf("#");
  return h >= 0 ? noQuery.slice(0, h) : noQuery;
}

function currentViewportBucket(): "mobile" | "tablet" | "desktop" | "wide" {
  const w = typeof window !== "undefined" ? window.innerWidth || 0 : 1024;
  return w < 640
    ? "mobile"
    : w < 1024
      ? "tablet"
      : w < 1440
        ? "desktop"
        : "wide";
}

function sendBeaconFallback(endpoint: string, payload: unknown): void {
  if (typeof window === "undefined" || !window.location?.pathname) return;
  if (typeof navigator !== "undefined" && navigator.doNotTrack === "1") return;
  const body = JSON.stringify(payload);
  try {
    if (
      typeof navigator !== "undefined" &&
      typeof navigator.sendBeacon === "function" &&
      typeof Blob !== "undefined" &&
      navigator.sendBeacon(
        endpoint,
        new Blob([body], { type: "application/json" }),
      )
    ) {
      return;
    }
    if (typeof fetch === "function") {
      void fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        keepalive: true,
      }).catch(() => {});
    }
  } catch {
    // Telemetry must never disrupt application execution.
  }
}

export function reportClientError(
  err: unknown,
  context?: ClientErrorContext,
): void {
  if (typeof window === "undefined") return;
  try {
    const hook: unknown = Reflect.get(window, ERROR_HOOK_KEY);
    if (typeof hook === "function") {
      (hook as BeaconErrorHook)(err, context);
      return;
    }
    if (fallbackErrorCount >= 5 || !window.location?.pathname) return;
    const isObj = typeof err === "object" && err !== null;
    const errObj = isObj
      ? (err as { name?: unknown; message?: unknown; stack?: unknown })
      : null;
    const type = (
      context?.type ||
      (typeof errObj?.name === "string" ? errObj.name : "") ||
      "Error"
    ).slice(0, 80);
    const message = String(
      typeof errObj?.message === "string" && errObj.message
        ? errObj.message
        : (err ?? "Unknown error"),
    ).slice(0, 300);
    const source = context?.source
      ? stripQueryAndHash(context.source).slice(0, 300)
      : "";
    const key = `${type}|${message}|${source}|${context?.line ?? ""}`;
    if (fallbackErrorSeen.has(key)) return;
    fallbackErrorSeen.add(key);
    fallbackErrorCount += 1;
    sendBeaconFallback("/_telemetry/error", {
      path: stripQueryAndHash(window.location.pathname) || "/",
      viewport: currentViewportBucket(),
      type,
      message,
      ...(source ? { source } : {}),
      ...(typeof context?.line === "number" ? { line: context.line } : {}),
      ...(typeof context?.col === "number" ? { col: context.col } : {}),
      ...(typeof errObj?.stack === "string"
        ? { stack: errObj.stack.slice(0, 1500) }
        : {}),
      ...(context?.component
        ? { component: context.component.slice(0, 64) }
        : {}),
    });
  } catch {
    // Telemetry must never throw into callers.
  }
}

function dispatchPerfMetric(metric: RenderPerfMetric): void {
  if (typeof window === "undefined") return;
  try {
    const hook: unknown = Reflect.get(window, PERF_HOOK_KEY);
    if (typeof hook === "function") {
      (hook as BeaconPerfHook)(metric);
      return;
    }
    if (fallbackPerfCount >= 3 || !window.location?.pathname) return;
    fallbackPerfCount += 1;
    sendBeaconFallback("/_telemetry/perf", {
      path: stripQueryAndHash(window.location.pathname) || "/",
      viewport: currentViewportBucket(),
      ...metric,
    });
  } catch {
    // Telemetry must never throw into callers.
  }
}

function readWebGlRendererString(
  canvas?: HTMLCanvasElement | null,
  glOverride?: WebGLRenderingContext | WebGL2RenderingContext | null,
): string | undefined {
  try {
    const gl =
      glOverride ??
      ((canvas?.getContext("webgl2") ?? canvas?.getContext("webgl")) as
        | WebGLRenderingContext
        | WebGL2RenderingContext
        | null);
    if (!gl || typeof gl.getParameter !== "function") return undefined;
    const dbg =
      typeof gl.getExtension === "function"
        ? gl.getExtension("WEBGL_debug_renderer_info")
        : null;
    const unmasked = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : null;
    const raw =
      typeof unmasked === "string" && unmasked.trim()
        ? unmasked
        : gl.getParameter(gl.RENDERER);
    if (typeof raw === "string" && raw.trim()) {
      return raw.trim().slice(0, 120);
    }
  } catch {
    // Ignore restricted or lost contexts.
  }
  return undefined;
}

export function createRenderPerfTracker(
  opts: RenderPerfTrackerOptions,
): RenderPerfTracker {
  const ring = new Float32Array(RING_CAPACITY);
  let writeIdx = 0;
  let sampleCount = 0;
  let lastFrameMs: number | null = null;
  let activeMs = 0;
  let initMs =
    typeof opts.initMs === "number" &&
    Number.isFinite(opts.initMs) &&
    opts.initMs >= 0
      ? opts.initMs
      : undefined;
  let gpuCache: string | undefined = opts.gl
    ? readWebGlRendererString(null, opts.gl)
    : undefined;
  let gpuProbed = Boolean(opts.gl);
  let rafId: number | null = null;
  let flushed = false;
  let disposed = false;

  function flush(): void {
    if (flushed || sampleCount === 0) return;
    flushed = true;
    stop();

    if (
      !gpuProbed &&
      opts.canvas &&
      (opts.engine === "webgl" || opts.engine === "maplibre")
    ) {
      gpuProbed = true;
      gpuCache = readWebGlRendererString(opts.canvas, opts.gl);
    }

    let sumMs = 0;
    let jankFrames = 0;
    const sorted = new Float32Array(sampleCount);
    for (let i = 0; i < sampleCount; i++) {
      const d = ring[i]!;
      sumMs += d;
      if (d > JANK_THRESHOLD_MS) jankFrames += 1;
      sorted[i] = d;
    }
    sorted.sort();

    const p95Idx = Math.min(
      sampleCount - 1,
      Math.max(0, Math.ceil(sampleCount * 0.95) - 1),
    );
    const fpsAvg =
      sumMs > 0 ? Math.round(((sampleCount * 1000) / sumMs) * 10) / 10 : 0;
    const frameP95Ms = Math.round(sorted[p95Idx]! * 10) / 10;
    const jankPct = Math.round((jankFrames / sampleCount) * 1000) / 10;
    const sampleS = Math.round((activeMs / 1000) * 100) / 100;

    dispatchPerfMetric({
      engine: opts.engine,
      component: opts.component,
      fpsAvg,
      frameP95Ms,
      jankPct,
      ...(initMs !== undefined ? { initMs: Math.round(initMs * 10) / 10 } : {}),
      sampleS,
      ...(gpuCache ? { gpu: gpuCache } : {}),
    });
  }

  function recordFrame(nowMs?: number): void {
    if (flushed || disposed) return;
    const now =
      typeof nowMs === "number" && Number.isFinite(nowMs)
        ? nowMs
        : typeof performance !== "undefined"
          ? performance.now()
          : Date.now();
    if (lastFrameMs === null) {
      lastFrameMs = now;
      return;
    }
    const delta = now - lastFrameMs;
    lastFrameMs = now;
    if (delta <= 0 || delta > MAX_ACTIVE_FRAME_DELTA_MS) {
      return;
    }
    ring[writeIdx] = delta;
    writeIdx = (writeIdx + 1) % RING_CAPACITY;
    if (sampleCount < RING_CAPACITY) sampleCount += 1;
    activeMs += delta;
    if (activeMs >= TARGET_ACTIVE_SAMPLE_MS) {
      flush();
    }
  }

  function pause(): void {
    lastFrameMs = null;
  }

  const rafTick = (now: number) => {
    if (flushed || disposed || rafId === null) return;
    recordFrame(now);
    if (!flushed && !disposed && rafId !== null) {
      rafId = requestAnimationFrame(rafTick);
    }
  };

  function start(): void {
    if (
      flushed ||
      disposed ||
      rafId !== null ||
      typeof requestAnimationFrame !== "function"
    ) {
      return;
    }
    lastFrameMs = null;
    rafId = requestAnimationFrame(rafTick);
  }

  function stop(): void {
    if (rafId !== null) {
      if (typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(rafId);
      }
      rafId = null;
    }
    lastFrameMs = null;
  }

  const onContextLost = () => {
    reportClientError(new Error("WebGL context lost"), {
      component: opts.component,
      type: "WebGLContextLost",
    });
  };

  const onPageHide = () => {
    flush();
  };

  const onVisibilityChange = () => {
    if (
      typeof document !== "undefined" &&
      document.visibilityState === "hidden"
    ) {
      lastFrameMs = null;
      if (activeMs >= 1_000) flush();
    }
  };

  const canvas = opts.canvas;
  if (canvas && typeof canvas.addEventListener === "function") {
    canvas.addEventListener("webglcontextlost", onContextLost);
  }
  if (
    typeof window !== "undefined" &&
    typeof window.addEventListener === "function"
  ) {
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("visibilitychange", onVisibilityChange);
  }

  return {
    recordFrame,
    pause,
    start,
    stop,
    setInitMs(ms: number) {
      if (Number.isFinite(ms) && ms >= 0) {
        initMs = ms;
      }
    },
    flush,
    dispose() {
      if (disposed) return;
      flush();
      disposed = true;
      stop();
      if (canvas && typeof canvas.removeEventListener === "function") {
        canvas.removeEventListener("webglcontextlost", onContextLost);
      }
      if (
        typeof window !== "undefined" &&
        typeof window.removeEventListener === "function"
      ) {
        window.removeEventListener("pagehide", onPageHide);
        window.removeEventListener("visibilitychange", onVisibilityChange);
      }
    },
  };
}
