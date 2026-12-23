/**
 * Forecast layers from ECCC's HRDPS model: wind as deck.gl particles inside the
 * map (loaded on first use), and the next 24 hours of snowfall as WMS tiles. Both off by default.
 */
import type maplibregl from "maplibre-gl";
import {
  WEATHER_TILE_BOUNDS,
  WIND_BANDS,
  type WeatherForecast,
  type WindField,
} from "../plow/weather.ts";
import { bandOf, sampleWind } from "./plow-wind-field.ts";

const REFRESH_MS = 30 * 60_000;
/** Still arrows, for people who asked for less motion, every this many pixels. */
const ARROW_SPACING = 44;

const WHEN = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/St_Johns",
  weekday: "short",
  hour: "numeric",
  minute: "2-digit",
});

const $ = <T,>(id: string) =>
  document.getElementById(id) as unknown as T | null;

function recall(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function remember(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Not remembered; still applied.
  }
}

export function installForecast(
  map: maplibregl.Map,
  hooks: { beforeId: string },
): { setVisible(on: boolean): void } {
  const windToggle = $<HTMLInputElement>("plow-wind-toggle");
  const snowToggle = $<HTMLInputElement>("plow-snow-toggle");
  const windWhen = $<HTMLElement>("plow-wind-when");
  const snowWhen = $<HTMLElement>("plow-snow-when");
  const snowKey = $<HTMLImageElement>("plow-snow-key");
  const windKey = $<HTMLElement>("plow-wind-key");
  if (windToggle) windToggle.checked = recall("plow:wind") === "on";
  if (snowToggle) snowToggle.checked = recall("plow:snow") === "on";
  const still = window.matchMedia("(prefers-reduced-motion: reduce)");

  let visible = true;
  let forecast: WeatherForecast | null = null;
  let loadedAt = 0;

  // ── Snow: raster tiles straight from GeoMet ──
  let snowTiles: string | null = null;
  function syncSnow() {
    const on = visible && (snowToggle?.checked ?? false) && forecast?.snow;
    if (forecast?.snow && forecast.snow.tiles !== snowTiles) {
      snowTiles = forecast.snow.tiles;
      if (map.getLayer("plow-snow")) map.removeLayer("plow-snow");
      if (map.getSource("plow-snow")) map.removeSource("plow-snow");
      map.addSource("plow-snow", {
        type: "raster",
        tiles: [snowTiles],
        tileSize: 256,
        bounds: [...WEATHER_TILE_BOUNDS],
        attribution: "Environment and Climate Change Canada",
      });
      map.addLayer(
        {
          id: "plow-snow",
          type: "raster",
          source: "plow-snow",
          paint: { "raster-opacity": 0.55 },
        },
        hooks.beforeId,
      );
    }
    if (map.getLayer("plow-snow"))
      map.setLayoutProperty("plow-snow", "visibility", on ? "visible" : "none");
    if (snowWhen) {
      snowWhen.hidden = !(snowToggle?.checked && forecast?.snow);
      snowWhen.textContent = forecast?.snow
        ? `Snow expected by ${WHEN.format(forecast.snow.until)}, from ECCC's ${WHEN.format(forecast.snow.run)} forecast.`
        : "";
    }
    if (snowKey) {
      snowKey.hidden = !(snowToggle?.checked && forecast?.snow);
      if (forecast?.snow && snowKey.src !== forecast.snow.legend)
        snowKey.src = forecast.snow.legend;
    }
  }

  // ── Wind: deck.gl particles, fetched the first time wind is switched on ──
  type WindLayer = ReturnType<
    (typeof import("./plow-wind-deck.ts"))["createWindLayer"]
  >;
  let deck: Promise<WindLayer | null> | null = null;
  function windLayer(): Promise<WindLayer | null> {
    deck ??= import("./plow-wind-deck.ts")
      .then((m) => m.createWindLayer(map, hooks.beforeId))
      .catch(() => null);
    return deck;
  }

  // Still arrows (reduced motion) on a plain canvas; no deck.gl needed.
  const arrowCanvas = document.createElement("canvas");
  Object.assign(arrowCanvas.style, {
    position: "absolute",
    inset: "0",
    pointerEvents: "none",
    display: "none",
  });
  const mapCanvas = map.getCanvas();
  mapCanvas.parentNode!.insertBefore(arrowCanvas, mapCanvas.nextSibling);
  const ctx = arrowCanvas.getContext("2d")!;
  let frame: number | null = null;

  const field = (): WindField | null => forecast?.wind ?? null;

  /** For reduced motion: short still strokes on a grid, pointing downwind. */
  function arrows() {
    frame = null;
    const f = field();
    const r = window.devicePixelRatio || 1;
    const { clientWidth: w, clientHeight: h } = map.getContainer();
    arrowCanvas.width = Math.round(w * r);
    arrowCanvas.height = Math.round(h * r);
    ctx.setTransform(r, 0, 0, r, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (!f || !windOn()) return;
    ctx.lineWidth = 1.5;
    ctx.lineCap = "round";
    for (let y = ARROW_SPACING / 2; y < h; y += ARROW_SPACING)
      for (let x = ARROW_SPACING / 2; x < w; x += ARROW_SPACING) {
        const ll = map.unproject([x, y]);
        const uv = sampleWind(f, ll.lng, ll.lat);
        if (!uv) continue;
        const s = Math.hypot(uv[0], uv[1]);
        if (s < 0.5) continue;
        const len = Math.min(ARROW_SPACING * 0.8, 6 + s * 1.2);
        const ex = x + (uv[0] / s) * len;
        const ey = y - (uv[1] / s) * len;
        ctx.strokeStyle = WIND_BANDS[bandOf(WIND_BANDS, s)]!.color;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(ex, ey);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(ex, ey, 2, 0, Math.PI * 2);
        ctx.fillStyle = ctx.strokeStyle;
        ctx.fill();
      }
  }

  const windOn = () =>
    visible && (windToggle?.checked ?? false) && field() !== null;

  function syncWind() {
    const on = windOn();
    const f = field();
    if (windKey) windKey.hidden = !(windToggle?.checked ?? false);
    if (windWhen) {
      windWhen.hidden = !(windToggle?.checked && forecast?.wind);
      windWhen.textContent = forecast?.wind
        ? `Wind forecast for ${WHEN.format(forecast.wind.at)}, from ECCC's ${WHEN.format(forecast.wind.run)} run.`
        : "";
    }
    arrowCanvas.style.display = on && still.matches ? "block" : "none";
    if (on && still.matches && frame === null)
      frame = requestAnimationFrame(arrows);
    if (on && !still.matches && f)
      void windLayer().then((layer) => {
        // Still wanted once the code has arrived?
        if (windOn() && !still.matches) layer?.update(f, true);
      });
    else if (deck) void deck.then((layer) => layer?.hide());
  }

  map.on("move", () => {
    if (windOn() && still.matches && frame === null)
      frame = requestAnimationFrame(arrows);
  });

  async function load() {
    if (Date.now() - loadedAt < REFRESH_MS && forecast) return;
    try {
      const res = await fetch("/api/weather/forecast");
      if (!res.ok) return;
      forecast = (await res.json()) as WeatherForecast;
      loadedAt = Date.now();
    } catch {
      // Leave the last forecast up.
    }
  }

  async function apply() {
    if ((windToggle?.checked || snowToggle?.checked) && visible) await load();
    syncSnow();
    syncWind();
  }

  windToggle?.addEventListener("change", () => {
    remember("plow:wind", windToggle.checked ? "on" : "off");
    void apply();
  });
  snowToggle?.addEventListener("change", () => {
    remember("plow:snow", snowToggle.checked ? "on" : "off");
    void apply();
  });
  window.setInterval(() => {
    if (!document.hidden) void apply();
  }, REFRESH_MS);

  void apply();
  return {
    setVisible(on) {
      visible = on;
      void apply();
    },
  };
}
