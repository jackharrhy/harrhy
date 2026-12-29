/** Coverage trails loading, time-window clipping, and playback controller. */
import type * as maplibregl from "maplibre-gl";
import { getPlowRpc } from "../../plow/rpc.ts";
import type { CoveragePreset, PlowStore, PlowTypeKey } from "./store.ts";

interface CoverageFeature {
  geometry: { coordinates: [number, number][] };
  properties: {
    source: string;
    vehicle_id: string;
    vehicle_type: string;
    description: string;
    timestamps: number[];
  };
}

interface LineFeature {
  type: "Feature";
  geometry: { type: "LineString"; coordinates: [number, number][] };
  properties: Record<string, unknown>;
}

const MAX_RANGE_MS = 7 * 86_400_000;
const WHEN = new Intl.DateTimeFormat([], {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

/** `datetime-local` wants local wall-clock time without a zone. */
function toLocalInput(ms: number): string {
  const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60_000);
  return d.toISOString().slice(0, 16);
}

export interface CoverageController {
  load(): Promise<void>;
  stopPlayback(): void;
  selectPreset(preset: CoveragePreset): void;
  applyCustomInputs(from: string, to: string): void;
  togglePlay(): void;
  scrub(sliderValue: number): void;
}

export function createCoverageController(
  map: maplibregl.Map,
  store: PlowStore,
  typeKey: (vehicleType: string) => PlowTypeKey,
): CoverageController {
  let coverage: CoverageFeature[] = [];
  let windowStart = 0;
  let windowEnd = 0;
  let customRange: { since: number; until: number } | null = null;
  let playingFrame: number | null = null;
  let renderQueued = false;

  const geojson = () =>
    map.getSource<maplibregl.GeoJSONSource>("plow-coverage");

  function cutoffFromSlider(): number {
    return windowStart + (windowEnd - windowStart) * (store.sliderValue / 1000);
  }

  function clippedCoverage(cutoff: number): {
    type: "FeatureCollection";
    features: LineFeature[];
  } {
    const features: LineFeature[] = [];
    for (const f of coverage) {
      const ts = f.properties.timestamps;
      let n = 0;
      while (n < ts.length && ts[n]! <= cutoff) n += 1;
      if (n < 2) continue;
      features.push({
        type: "Feature",
        geometry: {
          type: "LineString",
          coordinates: f.geometry.coordinates.slice(0, n),
        },
        properties: {
          source: f.properties.source,
          type_key: typeKey(f.properties.vehicle_type),
          last: ts[n - 1],
        },
      });
    }
    return { type: "FeatureCollection", features };
  }

  function renderCoverage() {
    const cutoff = cutoffFromSlider();
    geojson()?.setData(clippedCoverage(cutoff));
    store.coverageTimeLabel =
      store.sliderValue >= 1000
        ? customRange
          ? `${WHEN.format(customRange.since)} – ${WHEN.format(customRange.until)}`
          : `Last ${store.coverageHours} hours`
        : `Up to ${WHEN.format(cutoff)}`;
    store.notify();
  }

  function queueRender() {
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(() => {
      renderQueued = false;
      renderCoverage();
    });
  }

  function stopPlayback() {
    if (playingFrame !== null) cancelAnimationFrame(playingFrame);
    playingFrame = null;
    if (store.isPlayingCoverage) {
      store.isPlayingCoverage = false;
      store.notify();
    }
  }

  async function load() {
    stopPlayback();
    store.coverageStatusText = "Loading coverage…";
    store.notify();
    windowEnd = customRange?.until ?? Date.now();
    windowStart =
      customRange?.since ?? windowEnd - store.coverageHours * 3_600_000;
    try {
      const data = await getPlowRpc().coverage<{ features: CoverageFeature[] }>(
        customRange
          ? { since: customRange.since, until: customRange.until }
          : { hours: store.coverageHours },
      );
      coverage = data.features;
      store.coverageStatusText = `${coverage.length} trails`;
    } catch {
      coverage = [];
      store.coverageStatusText =
        "Couldn't load coverage. Try again in a moment.";
    }
    renderCoverage();
  }

  function applyCustomInputs(from: string, to: string) {
    store.customMaxInput = toLocalInput(Date.now());
    const since = new Date(from).getTime();
    const until = Math.min(new Date(to).getTime(), Date.now());
    if (!Number.isFinite(since) || !Number.isFinite(until)) return;
    if (since >= until) {
      store.coverageStatusText = "Start must be before end.";
      store.notify();
      return;
    }
    if (until - since > MAX_RANGE_MS) {
      store.coverageStatusText = "Pick 7 days or less.";
      store.notify();
      return;
    }
    customRange = { since, until };
    store.sliderValue = 1000;
    void load();
  }

  function selectPreset(preset: CoveragePreset) {
    store.sliderValue = 1000;
    if (preset === "custom") {
      const since = windowStart || Date.now() - store.coverageHours * 3_600_000;
      const until = windowEnd || Date.now();
      store.customFromInput = toLocalInput(since);
      store.customToInput = toLocalInput(until);
      store.customMaxInput = toLocalInput(Date.now());
      applyCustomInputs(store.customFromInput, store.customToInput);
      return;
    }
    customRange = null;
    store.coverageHours = Number(preset);
    void load();
  }

  function togglePlay() {
    if (playingFrame !== null) {
      stopPlayback();
      return;
    }
    if (store.sliderValue >= 1000) store.sliderValue = 0;
    const duration = store.playbackSpeedMs;
    const started = performance.now() - (store.sliderValue / 1000) * duration;
    store.isPlayingCoverage = true;
    store.notify();
    const tick = (t: number) => {
      const v = Math.min(1000, ((t - started) / duration) * 1000);
      store.sliderValue = v;
      if (v >= 1000) {
        playingFrame = null;
        store.isPlayingCoverage = false;
      } else {
        playingFrame = requestAnimationFrame(tick);
      }
      renderCoverage();
    };
    playingFrame = requestAnimationFrame(tick);
  }

  function scrub(sliderValue: number) {
    stopPlayback();
    store.sliderValue = sliderValue;
    queueRender();
  }

  return {
    load,
    stopPlayback,
    selectPreset,
    applyCustomInputs,
    togglePlay,
    scrub,
  };
}
