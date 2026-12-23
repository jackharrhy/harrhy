/** ECCC radar loop, weather warning areas and St. John's conditions on the map. */
import maplibregl from "maplibre-gl";
import {
  ALERT_TYPES,
  RADAR_TILE_MAX_ZOOM,
  radarTileTemplate,
  WEATHER_TILE_BOUNDS,
} from "../plow/weather.ts";
import { ago } from "./plow-ago.ts";
import type { Overlays } from "./plow-overlays.tsx";
import {
  conditionsText,
  radarFrames,
  type Conditions,
  type RadarFrame,
} from "./plow-weather-now.ts";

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

/** Two hours of 6-minute scans. */
const RADAR_FRAMES = 20;
const FRAME_MS = 450;
const HOLD_LATEST_MS = 2000;
const RADAR_OPACITY = 0.65;
const REFRESH_MS = 2 * 60_000;

const WEATHER_CSS = `
.plow-radar-ctrl { display: flex; align-items: center; gap: 6px; padding: 3px 8px 3px 4px;
  background: rgb(255 255 255 / 0.94); font: 12px/1.3 system-ui, sans-serif; color: #1f2933; }
.maplibregl-ctrl-group.plow-radar-ctrl button { display: inline-block; width: auto; height: auto; border: 0; background: none; padding: 2px 6px; font: inherit; font-weight: 600; cursor: pointer; color: #1d4ed8; }
.plow-radar-ctrl[hidden] { display: none; }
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

const remember = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Not remembered; still applied.
  }
};
const recall = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};

const $ = <T,>(id: string) =>
  document.getElementById(id) as unknown as T | null;

export function installWeather(
  map: maplibregl.Map,
  hooks: { beforeOpen(): void; beforeId: string; overlays: Overlays },
): { close(): void; setVisible(on: boolean): void } {
  const radarToggle = $<HTMLInputElement>("plow-radar-toggle");
  const radarKind = $<HTMLSelectElement>("plow-radar-kind");
  const alertsToggle = $<HTMLInputElement>("plow-alerts-toggle");
  const nowLine = $<HTMLElement>("plow-weather-now");

  if (radarToggle) radarToggle.checked = recall("plow:radar") === "on";
  if (alertsToggle) alertsToggle.checked = recall("plow:alerts") !== "off";
  if (radarKind && recall("plow:radar-kind") === "type")
    radarKind.value = "type";

  const style = document.createElement("style");
  style.textContent = WEATHER_CSS;
  document.head.appendChild(style);

  let visible = true;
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

  // ── Radar: one GeoMet tile source per frame; animating only flips opacity, so every frame stays loaded ──
  let frames: { at: number; url: string; id: string }[] = [];
  let current = 0;
  let playing = true;
  let timer: number | undefined;

  const ctrl = document.createElement("div");
  ctrl.className = "maplibregl-ctrl maplibregl-ctrl-group plow-radar-ctrl";
  ctrl.hidden = true;
  const playButton = document.createElement("button");
  playButton.type = "button";
  const label = document.createElement("span");
  ctrl.appendChild(playButton);
  ctrl.appendChild(label);
  map.addControl(
    { onAdd: () => ctrl, onRemove: () => ctrl.remove() },
    "bottom-left",
  );
  playButton.addEventListener("click", () => {
    playing = !playing;
    if (!playing) showFrame(frames.length - 1);
    schedule();
  });

  const radarOn = () =>
    visible && (radarToggle?.checked ?? false) && frames.length > 0;

  function syncFrames() {
    if (!snapshot) return;
    const kind = radarKind?.value === "type" ? "type" : "rate";
    const want = radarFrames(snapshot.radar.frames, kind, RADAR_FRAMES);
    const { credit } = snapshot;
    const wanted = new Set(want.map((f) => f.url));
    for (const f of frames) {
      if (wanted.has(f.url)) continue;
      map.removeLayer(f.id);
      map.removeSource(f.id);
    }
    const have = new Map(frames.map((f) => [f.url, f]));
    frames = want.map((f, i) => {
      const old = have.get(f.url);
      if (old) return old;
      const id = `plow-radar-${f.at}-${kind}-${i}`;
      map.addSource(id, {
        type: "raster",
        tiles: [radarTileTemplate(kind, f.at)],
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
          paint: {
            "raster-opacity": 0,
            "raster-opacity-transition": { duration: 0 },
            "raster-fade-duration": 0,
          },
        },
        // Under the alerts, so warnings outline the precipitation.
        "plow-alerts-fill",
      );
      return { ...f, id };
    });
    showFrame(frames.length - 1);
  }

  function showFrame(i: number) {
    current = Math.max(0, i);
    const on = radarOn();
    const next = (current + 1) % frames.length;
    frames.forEach((f, j) => {
      // Only the frame on screen and the one after it fetch tiles; the rest wait their turn.
      const wanted = on && (j === current || (playing && j === next));
      map.setLayoutProperty(f.id, "visibility", wanted ? "visible" : "none");
      map.setPaintProperty(
        f.id,
        "raster-opacity",
        on && j === current ? RADAR_OPACITY : 0,
      );
    });
    ctrl.hidden = !on;
    const f = frames[current];
    const latest = current === frames.length - 1;
    label.textContent = f ? `Radar ${CLOCK.format(f.at)}` : "";
    label.style.fontWeight = latest ? "600" : "400";
    playButton.textContent = playing ? "Pause" : "Play";
  }

  function schedule() {
    window.clearTimeout(timer);
    if (!radarOn() || !playing || document.hidden) return;
    const latest = current === frames.length - 1;
    timer = window.setTimeout(advance, latest ? HOLD_LATEST_MS : FRAME_MS);
  }

  /** Steps the loop, but holds on this frame until the next one's tiles are in. */
  function advance() {
    if (!radarOn() || !playing) return;
    const next = frames[(current + 1) % frames.length];
    if (next && !map.isSourceLoaded(next.id)) {
      timer = window.setTimeout(advance, 150);
      return;
    }
    showFrame((current + 1) % frames.length);
    schedule();
  }
  document.addEventListener("visibilitychange", schedule);

  function applyAlerts() {
    const on = visible && (alertsToggle?.checked ?? true);
    for (const id of ["plow-alerts-fill", "plow-alerts-line"])
      map.setLayoutProperty(id, "visibility", on ? "visible" : "none");
    if (!on) close();
  }

  function apply() {
    if (radarKind) radarKind.hidden = !(radarToggle?.checked ?? false);
    applyAlerts();
    showFrame(radarOn() ? frames.length - 1 : current);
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
    // The legend lists only the kinds of warning in effect.
    const types = new Set(s.alerts.map((a) => a.type));
    for (const row of document.querySelectorAll<HTMLElement>(
      "[data-alert-type]",
    ))
      row.hidden = !types.has(row.dataset.alertType ?? "");
    const none = $<HTMLElement>("plow-alerts-none");
    if (none) none.hidden = types.size > 0;
    if (nowLine) {
      const text = s.conditions ? conditionsText(s.conditions) : "";
      nowLine.hidden = !text;
      nowLine.textContent = text
        ? `St. John's: ${text}. ${ago(s.conditions!.observed_at)}.`
        : "";
    }
    syncFrames();
    apply();
  }

  async function load() {
    try {
      const res = await fetch("/api/weather");
      if (res.ok) render((await res.json()) as Snapshot);
    } catch {
      // Weather is an extra; the map works without it.
    }
  }
  void load();
  window.setInterval(() => void load(), REFRESH_MS);

  radarToggle?.addEventListener("change", () => {
    remember("plow:radar", radarToggle.checked ? "on" : "off");
    playing = true;
    apply();
  });
  radarKind?.addEventListener("change", () => {
    remember("plow:radar-kind", radarKind.value);
    syncFrames();
    apply();
  });
  alertsToggle?.addEventListener("change", () => {
    remember("plow:alerts", alertsToggle.checked ? "on" : "off");
    applyAlerts();
  });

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
    setVisible(on) {
      visible = on;
      apply();
    },
  };
}
