import createGlobe, { type Arc, type Marker } from "cobe";
import type { TelemetryGeoPulse, VisitorPlace } from "../store.ts";
import { pulseRgb } from "./topology-layout.ts";

export interface GlobeSceneInput {
  edge: [number, number] | null;
  places: readonly VisitorPlace[];
  pulses: readonly TelemetryGeoPulse[];
}

export function buildGlobeData(input: GlobeSceneInput): {
  markers: Marker[];
  arcs: Arc[];
} {
  const { edge, places, pulses } = input;
  const busiest = Math.max(1, ...places.map((p) => p.requests));
  const markers: Marker[] = places.map((p) => ({
    location: [p.lat, p.lng],
    size: 0.025 + 0.075 * (Math.log1p(p.requests) / Math.log1p(busiest)),
    color: p.bots > p.requests / 2 ? [0.55, 0.58, 0.64] : [0.35, 0.78, 0.66],
  }));

  if (edge) {
    markers.push({ location: edge, size: 0.07, color: [0.95, 0.96, 0.99] });
  }

  const arcs: Arc[] = [];
  for (const p of pulses.slice(0, 32)) {
    const from: [number, number] = [p.from[0] ?? 0, p.from[1] ?? 0];
    const to: [number, number] = [p.to[0] ?? 0, p.to[1] ?? 0];
    const rgb = pulseRgb(p);
    markers.push({ location: from, size: 0.045, color: rgb });
    if (Math.hypot(from[0] - to[0], from[1] - to[1]) > 0.25) {
      arcs.push({ from, to, color: rgb });
    }
  }
  return { markers, arcs };
}

export interface GlobeCameraRef {
  phi: number;
  theta: number;
  dragging: boolean;
}

export function mountCobeGlobe(
  canvas: HTMLCanvasElement,
  signal: AbortSignal,
  camera: GlobeCameraRef,
  readScene: () => GlobeSceneInput,
): { resize: () => void } {
  let globe: ReturnType<typeof createGlobe> | null = null;
  let currentSize = 0;
  let rafId = 0;

  function mount(force = false): void {
    const rect = canvas.getBoundingClientRect();
    const size = Math.max(260, Math.round(rect.width || 420));
    if (!force && globe && Math.abs(size - currentSize) < 6) return;
    currentSize = size;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);
    globe?.destroy();
    globe = null;
    try {
      const initial = buildGlobeData(readScene());
      globe = createGlobe(canvas, {
        devicePixelRatio: dpr,
        width: Math.round(size * dpr),
        height: Math.round(size * dpr),
        phi: camera.phi,
        theta: camera.theta,
        dark: 1,
        diffuse: 1.5,
        mapSamples: 16000,
        mapBrightness: 9,
        mapBaseBrightness: 0.14,
        baseColor: [0.24, 0.3, 0.44],
        markerColor: [0.06, 0.72, 0.51],
        glowColor: [0.16, 0.24, 0.42],
        arcColor: [0.28, 0.58, 0.98],
        arcWidth: 0.9,
        arcHeight: 0.34,
        markerElevation: 0.03,
        markers: initial.markers,
        arcs: initial.arcs,
      });
    } catch {
      // WebGL unavailable in headless/software environments - keep callouts functional
    }
  }

  mount(true);

  const ro =
    typeof ResizeObserver !== "undefined"
      ? new ResizeObserver(() => mount(false))
      : null;
  if (ro && canvas.parentElement) {
    ro.observe(canvas.parentElement);
  }

  function tick(): void {
    if (!camera.dragging) camera.phi += 0.0032;
    if (globe) {
      const data = buildGlobeData(readScene());
      globe.update({
        phi: camera.phi,
        theta: camera.theta,
        markers: data.markers,
        arcs: data.arcs,
      });
    }
    rafId = requestAnimationFrame(tick);
  }
  rafId = requestAnimationFrame(tick);

  signal.addEventListener(
    "abort",
    () => {
      cancelAnimationFrame(rafId);
      ro?.disconnect();
      globe?.destroy();
    },
    { once: true },
  );

  return {
    resize: () => mount(true),
  };
}
