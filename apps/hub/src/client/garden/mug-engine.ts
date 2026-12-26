import { createRenderPerfTracker } from "../client-telemetry.ts";
import type PicoCADViewer from "../mug/pico-cad-viewer.js";

type PicoViewerConstructor = typeof PicoCADViewer;
type PicoViewer = InstanceType<PicoViewerConstructor> & {
  draw?: () => void;
};

interface MugEngineConfig {
  Viewer: PicoViewerConstructor;
  model: string;
}

interface MugRuntime {
  canvas: HTMLCanvasElement;
  viewer: PicoViewer;
  startLoop(): void;
  stopLoop(): void;
  renderNow(): void;
}

let engineConfig: MugEngineConfig | undefined;
let mugRuntime: MugRuntime | undefined;
let activeSlot: HTMLElement | null = null;
let lifecycleListenersBound = false;

function mugDimensions(home: boolean): {
  width: number;
  height: number;
} {
  return home ? { width: 250, height: 180 } : { width: 100, height: 50 };
}

export function configureMugEngine(config: MugEngineConfig): void {
  engineConfig = config;
}

function getOrCreateMugRuntime(
  width: number,
  height: number,
): MugRuntime | null {
  if (mugRuntime) return mugRuntime;
  if (!engineConfig || typeof document === "undefined") return null;

  const initStart = performance.now();
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-label", "Spinning tea mug");

  const viewer = new engineConfig.Viewer({
    canvas,
    fov: 15,
    resolution: { width, height },
  }) as PicoViewer;
  viewer.backgroundColor = [0, 0, 0, 0];
  viewer.load(engineConfig.model);

  const perfTracker = createRenderPerfTracker({
    engine: "webgl",
    component: "garden-mug",
    canvas,
    initMs: performance.now() - initStart,
  });

  let spin = 0;
  let loopRunning = false;

  const updateCamera = (dt: number) => {
    spin += dt;
    viewer.setTurntableCamera(8, spin, 0.07, { x: 0, y: 0.6, z: 0 });
    viewer.setLightDirectionFromCamera();
  };

  const runtime: MugRuntime = {
    canvas,
    viewer,
    startLoop() {
      if (loopRunning) return;
      loopRunning = true;
      viewer.startDrawLoop(updateCamera, () => {
        perfTracker.recordFrame();
      });
    },
    stopLoop() {
      if (!loopRunning) return;
      loopRunning = false;
      viewer.stopDrawLoop();
      perfTracker.pause();
    },
    renderNow() {
      updateCamera(0);
      viewer.draw?.();
    },
  };

  mugRuntime = runtime;

  if (!lifecycleListenersBound && typeof window !== "undefined") {
    lifecycleListenersBound = true;
    window.addEventListener("pagehide", () => {
      mugRuntime?.stopLoop();
    });
    window.addEventListener("pageshow", (event) => {
      if (event.persisted && activeSlot) {
        mugRuntime?.startLoop();
      }
    });
  }

  return runtime;
}

export function syncMugInSlot(slot: HTMLElement, home: boolean): void {
  const { width, height } = mugDimensions(home);
  const runtime = getOrCreateMugRuntime(width, height);
  if (!runtime) return;

  runtime.viewer.setResolution(width, height);
  if (runtime.canvas.parentElement !== slot) {
    slot.replaceChildren(runtime.canvas);
  }
  runtime.renderNow();
  runtime.startLoop();
}

export function attachMugToSlot(
  slot: HTMLElement,
  home: boolean,
  signal: AbortSignal,
): void {
  activeSlot = slot;
  syncMugInSlot(slot, home);

  signal.addEventListener(
    "abort",
    () => {
      if (activeSlot === slot) {
        activeSlot = null;
        mugRuntime?.stopLoop();
      }
    },
    { once: true },
  );
}
