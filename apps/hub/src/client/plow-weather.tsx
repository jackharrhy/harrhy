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
.plow-radar-ctrl[hidden] { display: none; }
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

const PLAY_ICON = `<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M1.5 0.5v9l8-4.5z"/></svg>`;
const PAUSE_ICON = `<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M1 0.5h3v9H1zM6 0.5h3v9H6z"/></svg>`;

const agoShort = (at: number) => {
  const mins = Math.max(1, Math.round((Date.now() - at) / 60_000));
  return mins < 60 ? `${mins} min ago` : `${Math.round(mins / 60)} hr ago`;
};

const $ = <T,>(id: string) =>
  document.getElementById(id) as unknown as T | null;

export function installWeather(
  map: maplibregl.Map,
  hooks: { beforeOpen(): void; beforeId: string; overlays: Overlays },
): { close(): void; setVisible(on: boolean): void } {
  const radarToggle = $<HTMLInputElement>("plow-radar-toggle");
  const key = $<HTMLElement>("plow-radar-key");
  const alertsToggle = $<HTMLInputElement>("plow-alerts-toggle");
  const nowLine = $<HTMLElement>("plow-weather-now");

  if (radarToggle) radarToggle.checked = recall("plow:radar") === "on";
  if (alertsToggle) alertsToggle.checked = recall("plow:alerts") !== "off";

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

  // ── Radar: the latest scan, still, like a weather app. Play steps through the
  // past two hours once and stops on now; the slider picks any scan. ──
  let frames: { at: number; url: string; id: string }[] = [];
  let current = 0;
  let playing = false;
  let timer: number | undefined;

  const ctrl = document.createElement("div");
  ctrl.className = "maplibregl-ctrl maplibregl-ctrl-group plow-radar-ctrl";
  ctrl.hidden = true;
  const playButton = document.createElement("button");
  playButton.type = "button";
  playButton.className = "plow-radar-play";
  const steps = document.createElement("div");
  steps.className = "plow-radar-steps";
  steps.setAttribute("role", "group");
  steps.setAttribute("aria-label", "Radar scans, past two hours");
  const label = document.createElement("span");
  label.className = "plow-radar-when";
  ctrl.appendChild(playButton);
  ctrl.appendChild(steps);
  ctrl.appendChild(label);
  map.addControl(
    { onAdd: () => ctrl, onRemove: () => ctrl.remove() },
    "bottom-left",
  );
  playButton.addEventListener("click", () => {
    if (playing) {
      playing = false;
    } else {
      playing = true;
      // From the start, unless already part way back in time.
      if (current === frames.length - 1) current = 0;
    }
    showFrame(current);
    schedule();
  });
  steps.addEventListener("click", (e) => {
    const i = (e.target as HTMLElement).closest("button")?.dataset.step;
    if (i === undefined) return;
    playing = false;
    window.clearTimeout(timer);
    showFrame(Number(i));
  });

  const radarOn = () =>
    visible && (radarToggle?.checked ?? false) && frames.length > 0;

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
        // Under the alerts, so warnings outline the precipitation.
        "plow-alerts-fill",
      );
      return { ...f, id };
    });
    steps.replaceChildren(
      ...frames.map((f, i) => {
        const b = document.createElement("button");
        b.type = "button";
        b.dataset.step = String(i);
        b.setAttribute("aria-label", `Radar at ${CLOCK.format(f.at)}`);
        return b;
      }),
    );
    // A new scan arriving moves the view to it, unless someone is looking back.
    showFrame(
      atLatest && !playing
        ? frames.length - 1
        : Math.min(current, frames.length - 1),
    );
  }

  function showFrame(i: number) {
    current = Math.max(0, i);
    const on = radarOn();
    frames.forEach((f, j) => {
      // Still, only the scan on screen fetches tiles; playing fetches every scan at once.
      const wanted = on && (j === current || playing);
      map.setLayoutProperty(f.id, "visibility", wanted ? "visible" : "none");
      map.setPaintProperty(
        f.id,
        "raster-opacity",
        on && j === current ? RADAR_OPACITY : 0,
      );
    });
    ctrl.hidden = !on;
    if (key) key.hidden = !(radarToggle?.checked ?? false);
    const f = frames[current];
    const latest = current === frames.length - 1;
    steps
      .querySelectorAll("button")
      .forEach((b, j) => b.setAttribute("aria-current", String(j === current)));
    label.textContent = !f ? "" : latest ? agoShort(f.at) : CLOCK.format(f.at);
    playButton.innerHTML = playing ? PAUSE_ICON : PLAY_ICON;
    playButton.setAttribute(
      "aria-label",
      playing ? "Pause radar" : "Play the past two hours of radar",
    );
  }

  function schedule() {
    window.clearTimeout(timer);
    if (!radarOn() || !playing || document.hidden) return;
    timer = window.setTimeout(advance, FRAME_MS);
  }

  /** Steps forward once the next scan's tiles are in; stops on the latest. */
  function advance() {
    if (!radarOn() || !playing) return;
    const next = frames[current + 1];
    if (!next) {
      playing = false;
      showFrame(frames.length - 1);
      return;
    }
    if (!map.isSourceLoaded(next.id)) {
      label.textContent = "Loading…";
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
    const on = visible && (alertsToggle?.checked ?? true);
    for (const id of ["plow-alerts-fill", "plow-alerts-line"])
      map.setLayoutProperty(id, "visibility", on ? "visible" : "none");
    if (!on) close();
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
    playing = false;
    current = frames.length - 1;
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
