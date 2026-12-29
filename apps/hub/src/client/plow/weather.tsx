/** ECCC radar loop, weather warning areas and St. John's conditions on the map. */
import { ReactiveStore, useStore } from "@harrhy/orbit/remix";
import type * as maplibregl from "maplibre-gl";
import { createRoot, on, type Handle } from "remix/component";
import { getPlowRpc } from "../../plow/rpc.ts";
import {
  ALERT_TYPES,
  RADAR_TILE_MAX_ZOOM,
  radarTileTemplate,
  WEATHER_TILE_BOUNDS,
} from "../../shared/map-legends.ts";
import { ago } from "./ago.ts";
import type { Overlays } from "./overlays.tsx";
import {
  conditionsText,
  radarFrames,
  type Conditions,
  type RadarFrame,
} from "./weather-now.ts";

interface Snapshot {
  credit: string;
  radar: {
    bounds: [number, number, number, number];
    frames: RadarFrame[];
  };
  alerts: {
    id: string;
    type: string;
    name: string;
    area: string;
    text: string;
    geometry: unknown;
    issued_at: number;
    expires_at: number;
  }[];
  conditions: Conditions | null;
}

/** Two hours of scans, every other 6-minute one. */
const RADAR_FRAMES = 20;
const RADAR_STRIDE = 2;
const FRAME_MS = 400;
const RADAR_OPACITY = 0.75;
/** Rain, snow, mix or freezing rain, light to heavy: what the weather apps show. */
const RADAR_KIND = "type";
const REFRESH_MS = 2 * 60_000;

const WEATHER_CSS = `
.plow-radar-ctrl { display: flex; align-items: center; gap: 6px; height: 29px; padding: 0 8px 0 0;
  background: #fff; font: 11px/1 system-ui, sans-serif; color: #475569; }
.maplibregl-ctrl-group.plow-radar-ctrl button { display: grid; place-items: center; border: 0; background: none; padding: 0; cursor: pointer; }
.maplibregl-ctrl-group.plow-radar-ctrl .plow-radar-play { width: 29px; height: 29px; color: #1f2933; border-right: 1px solid #e2e8f0; }
.plow-radar-play svg { width: 11px; height: 11px; fill: currentColor; }
.plow-radar-steps { display: flex; align-items: center; gap: 2px; height: 100%; }
.maplibregl-ctrl-group.plow-radar-ctrl .plow-radar-steps button { width: 7px; height: 100%; border: 0; }
.plow-radar-steps button::after { content: ""; display: block; width: 3px; height: 8px; border-radius: 1px; background: #cbd5e1; }
.maplibregl-ctrl-group.plow-radar-ctrl .plow-radar-steps button:not(:focus-visible) { background: none; }
.plow-radar-steps button:hover::after { background: #94a3b8; }
.plow-radar-steps button[aria-current="true"]::after { height: 12px; background: #1f2933; }
.plow-radar-when { min-width: 5.2em; font-variant-numeric: tabular-nums; white-space: nowrap; }
.plow-alert-popup .maplibregl-popup-content {
  padding: 8px 10px; border-radius: 0; background: #fff; color: #1f2933;
  border: 1px solid #d9dde1; box-shadow: 0 1px 3px rgb(0 0 0 / 0.18);
  font: 13px/1.4 system-ui, sans-serif;
}
.plow-alert { display: grid; gap: 4px; padding-right: 12px; }
.plow-alert .tag { justify-self: start; font-size: 11px; font-weight: 600; color: #fff; padding: 1px 6px; text-transform: capitalize; }
.plow-alert p { margin: 0; white-space: pre-line; max-height: 12rem; overflow: auto; }
.plow-alert .muted { color: #5f6b76; font-size: 12px; }
`;

const CLOCK = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/St_Johns",
  hour: "numeric",
  minute: "2-digit",
});
const UNTIL = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/St_Johns",
  weekday: "short",
  hour: "numeric",
  minute: "2-digit",
});

const alertColor = (type: string) =>
  ALERT_TYPES.find((t) => t.key === type)?.color ?? "#64748b";

/** Layers that win a click over a warning area underneath them. */
const ABOVE = [
  "plow-live",
  "plow-cameras",
  "plow-roads",
  "plow-road-events",
  "plow-streets-hit",
  "plow-removal",
  "plow-buses",
  "plow-power-points",
  "plow-power-fill",
];

const agoShort = (at: number) => {
  const mins = Math.max(1, Math.round((Date.now() - at) / 60_000));
  return mins < 60 ? `${mins} min ago` : `${Math.round(mins / 60)} hr ago`;
};

interface ActiveRadarFrame {
  at: number;
  url: string;
  id: string;
}

class RadarPlaybackState extends ReactiveStore {
  shown = false;
  playing = false;
  loading = false;
  frames: readonly ActiveRadarFrame[] = [];
  current = 0;
}

function RadarPlaybackBar(
  handle: Handle<{
    state: RadarPlaybackState;
    onTogglePlay(): void;
    onSelectStep(index: number): void;
  }>,
) {
  useStore(handle, handle.props.state);

  return () => {
    const { state, onTogglePlay, onSelectStep } = handle.props;
    if (!state.shown) return null;
    const frame = state.frames[state.current];
    const isLatest = state.current === state.frames.length - 1;
    const whenText = state.loading
      ? "Loading…"
      : !frame
        ? ""
        : isLatest
          ? agoShort(frame.at)
          : CLOCK.format(frame.at);

    return (
      <div class="maplibregl-ctrl-group plow-radar-ctrl">
        <button
          type="button"
          class="plow-radar-play"
          aria-label={
            state.playing ? "Pause radar" : "Play the past two hours of radar"
          }
          mix={on("click", onTogglePlay)}
        >
          {state.playing ? (
            <svg viewBox="0 0 10 10" aria-hidden="true">
              <path d="M1 0.5h3v9H1zM6 0.5h3v9H6z" />
            </svg>
          ) : (
            <svg viewBox="0 0 10 10" aria-hidden="true">
              <path d="M1.5 0.5v9l8-4.5z" />
            </svg>
          )}
        </button>
        <div
          class="plow-radar-steps"
          role="group"
          aria-label="Radar scans, past two hours"
        >
          {state.frames.map((f, index) => (
            <button
              key={f.at}
              type="button"
              aria-current={index === state.current ? "true" : "false"}
              aria-label={`Radar at ${CLOCK.format(f.at)}`}
              mix={on("click", () => onSelectStep(index))}
            />
          ))}
        </div>
        <span class="plow-radar-when">{whenText}</span>
      </div>
    );
  };
}

export interface WeatherHooks {
  beforeOpen(): void;
  beforeId: string;
  overlays: Overlays;
  radarEnabled: boolean;
  alertsEnabled: boolean;
  onWeatherUpdate(info: {
    nowText: string;
    alertTypes: ReadonlySet<string>;
  }): void;
}

export interface WeatherLayer {
  close(): void;
  setVisible(on: boolean): void;
  setRadarEnabled(on: boolean): void;
  setAlertsEnabled(on: boolean): void;
}

export function installWeather(
  map: maplibregl.Map,
  hooks: WeatherHooks,
): WeatherLayer {
  const style = document.createElement("style");
  style.textContent = WEATHER_CSS;
  document.head.appendChild(style);

  let visible = true;
  let radarEnabled = hooks.radarEnabled;
  let alertsEnabled = hooks.alertsEnabled;
  let snapshot: Snapshot | null = null;
  let popup: maplibregl.Popup | null = null;

  // ── Warnings ──
  map.addSource("plow-alerts", {
    type: "geojson",
    data: { type: "FeatureCollection", features: [] },
  });
  const color = [
    "match",
    ["get", "type"],
    ...ALERT_TYPES.flatMap((t) => [t.key, t.color]),
    "#64748b",
  ] as unknown as maplibregl.ExpressionSpecification;
  map.addLayer(
    {
      id: "plow-alerts-fill",
      type: "fill",
      source: "plow-alerts",
      paint: { "fill-color": color, "fill-opacity": 0.1 },
    },
    hooks.beforeId,
  );
  map.addLayer(
    {
      id: "plow-alerts-line",
      type: "line",
      source: "plow-alerts",
      paint: { "line-color": color, "line-width": 1.5, "line-opacity": 0.7 },
    },
    hooks.beforeId,
  );

  // ── Radar playback control (Remix 3 component mounted into MapLibre IControl) ──
  let frames: ActiveRadarFrame[] = [];
  let current = 0;
  let playing = false;
  let timer: number | undefined;
  const playbackState = new RadarPlaybackState();

  const ctrlHost = document.createElement("div");
  ctrlHost.className = "maplibregl-ctrl";
  const ctrlRoot = createRoot(ctrlHost);
  ctrlRoot.render(
    <RadarPlaybackBar
      state={playbackState}
      onTogglePlay={() => {
        if (playing) {
          playing = false;
        } else {
          playing = true;
          if (current === frames.length - 1) current = 0;
        }
        showFrame(current);
        schedule();
      }}
      onSelectStep={(index) => {
        playing = false;
        window.clearTimeout(timer);
        showFrame(index);
      }}
    />,
  );
  ctrlRoot.flush();
  map.addControl(
    {
      onAdd: () => ctrlHost,
      onRemove: () => {
        ctrlRoot.dispose();
        ctrlHost.remove();
      },
    },
    "bottom-left",
  );

  const radarOn = () => visible && radarEnabled && frames.length > 0;

  function syncPlaybackUi(loading = false) {
    playbackState.shown = radarOn();
    playbackState.playing = playing;
    playbackState.loading = loading;
    playbackState.frames = frames;
    playbackState.current = current;
    playbackState.notify();
  }

  function syncFrames() {
    if (!snapshot) return;
    const atLatest = current >= frames.length - 1;
    const want = radarFrames(
      snapshot.radar.frames,
      RADAR_KIND,
      RADAR_FRAMES,
    ).filter((_, i, all) => (all.length - 1 - i) % RADAR_STRIDE === 0);
    const { credit } = snapshot;
    const wanted = new Set(want.map((f) => f.url));
    for (const f of frames) {
      if (wanted.has(f.url)) continue;
      map.removeLayer(f.id);
      map.removeSource(f.id);
    }
    const have = new Map(frames.map((f) => [f.url, f]));
    frames = want.map((f) => {
      const old = have.get(f.url);
      if (old) return old;
      const id = `plow-radar-${f.at}`;
      map.addSource(id, {
        type: "raster",
        tiles: [radarTileTemplate(RADAR_KIND, f.at)],
        tileSize: 512,
        bounds: [...WEATHER_TILE_BOUNDS],
        maxzoom: RADAR_TILE_MAX_ZOOM,
        attribution: credit,
      });
      map.addLayer(
        {
          id,
          type: "raster",
          source: id,
          layout: { visibility: "none" },
          paint: {
            "raster-opacity": 0,
            "raster-opacity-transition": { duration: 0 },
            "raster-fade-duration": 0,
          },
        },
        "plow-alerts-fill",
      );
      return { ...f, id };
    });
    showFrame(
      atLatest && !playing
        ? frames.length - 1
        : Math.min(current, frames.length - 1),
    );
  }

  function showFrame(i: number) {
    current = Math.max(0, i);
    const enabled = radarOn();
    frames.forEach((f, j) => {
      const wanted = enabled && (j === current || playing);
      map.setLayoutProperty(f.id, "visibility", wanted ? "visible" : "none");
      map.setPaintProperty(
        f.id,
        "raster-opacity",
        enabled && j === current ? RADAR_OPACITY : 0,
      );
    });
    syncPlaybackUi(false);
  }

  function schedule() {
    window.clearTimeout(timer);
    if (!radarOn() || !playing || document.hidden) return;
    timer = window.setTimeout(advance, FRAME_MS);
  }

  function advance() {
    if (!radarOn() || !playing) return;
    const next = frames[current + 1];
    if (!next) {
      playing = false;
      showFrame(frames.length - 1);
      return;
    }
    if (!map.isSourceLoaded(next.id)) {
      syncPlaybackUi(true);
      timer = window.setTimeout(advance, 150);
      return;
    }
    showFrame(current + 1);
    if (current === frames.length - 1) {
      playing = false;
      showFrame(current);
      return;
    }
    schedule();
  }
  document.addEventListener("visibilitychange", schedule);

  function applyAlerts() {
    const enabled = visible && alertsEnabled;
    for (const id of ["plow-alerts-fill", "plow-alerts-line"])
      map.setLayoutProperty(id, "visibility", enabled ? "visible" : "none");
    if (!enabled) close();
  }

  function apply() {
    applyAlerts();
    showFrame(current);
    schedule();
  }

  function render(s: Snapshot) {
    snapshot = s;
    (map.getSource("plow-alerts") as maplibregl.GeoJSONSource).setData({
      type: "FeatureCollection",
      features: s.alerts.map((a) => ({
        type: "Feature",
        geometry: a.geometry,
        properties: {
          id: a.id,
          type: a.type,
          name: a.name,
          area: a.area,
          text: a.text,
          issued_at: a.issued_at,
          expires_at: a.expires_at,
        },
      })),
    } as unknown as Parameters<maplibregl.GeoJSONSource["setData"]>[0]);
    const types = new Set(s.alerts.map((a) => a.type));
    const condText = s.conditions ? conditionsText(s.conditions) : "";
    hooks.onWeatherUpdate({
      nowText: condText
        ? `St. John's: ${condText}. ${ago(s.conditions!.observed_at)}.`
        : "",
      alertTypes: types,
    });
    syncFrames();
    apply();
  }

  async function load() {
    try {
      render(await getPlowRpc().weather<Snapshot>());
    } catch {
      // Weather is an extra; the map works without it.
    }
  }
  void load();
  window.setInterval(() => void load(), REFRESH_MS);

  function close() {
    const p = popup;
    popup = null;
    p?.remove();
  }

  // Warning areas are huge; only open one when nothing else is under the tap.
  map.on("click", "plow-alerts-fill", (e) => {
    const p = e.features?.[0]?.properties;
    const covered =
      map.queryRenderedFeatures(e.point, {
        layers: ABOVE.filter((id) => map.getLayer(id)),
      }).length > 0;
    if (!p || covered) return;
    hooks.beforeOpen();
    close();
    popup = hooks.overlays.popup(
      {
        className: "plow-alert-popup",
        maxWidth: "22rem",
        offset: 8,
        focusAfterOpen: false,
      },
      e.lngLat,
      <div class="plow-alert">
        <span class="tag" style={{ background: alertColor(String(p.type)) }}>
          {String(p.name)}
        </span>
        <strong>{String(p.area)}</strong>
        <p>{String(p.text)}</p>
        <span class="muted">
          Issued {ago(Number(p.issued_at))}, in effect until{" "}
          {UNTIL.format(Number(p.expires_at))}
        </span>
        <span class="muted">Source: Environment and Climate Change Canada</span>
      </div>,
    );
  });

  return {
    close,
    setVisible(enabled) {
      visible = enabled;
      apply();
    },
    setRadarEnabled(enabled) {
      radarEnabled = enabled;
      playing = false;
      current = Math.max(0, frames.length - 1);
      apply();
    },
    setAlertsEnabled(enabled) {
      alertsEnabled = enabled;
      applyAlerts();
    },
  };
}
