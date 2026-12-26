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
} from "../../feeds/weather.ts";
import { bandOf, sampleWind } from "./wind-field.ts";

const REFRESH_MS = 30 * 60_000;
/** Still arrows, for people who asked for less motion, every this many pixels. */
const ARROW_SPACING = 44;

const WHEN = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/St_Johns",
  weekday: "short",
  hour: "numeric",
  minute: "2-digit",
});

export interface ForecastHooks {
  beforeId: string;
  windEnabled: boolean;
  snowEnabled: boolean;
  onForecastUpdate(info: {
    windWhen: string;
    snowWhen: string;
    snowLegendUrl: string | null;
  }): void;
}

export interface ForecastLayer {
  setVisible(on: boolean): void;
  setWindEnabled(on: boolean): void;
  setSnowEnabled(on: boolean): void;
}

export function installForecast(
  map: maplibregl.Map,
  hooks: ForecastHooks,
): ForecastLayer {
  const still = window.matchMedia("(prefers-reduced-motion: reduce)");

  let visible = true;
  let windEnabled = hooks.windEnabled;
  let snowEnabled = hooks.snowEnabled;
  let forecast: WeatherForecast | null = null;
  let loadedAt = 0;

  // ── Snow: raster tiles straight from GeoMet ──
  let snowTiles: string | null = null;
  function syncSnow() {
    const on = visible && snowEnabled && Boolean(forecast?.snow);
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
  }

  // ── Wind: deck.gl particles, fetched the first time wind is switched on ──
  type WindLayer = ReturnType<
    (typeof import("./wind-deck.ts"))["createWindLayer"]
  >;
  let deck: Promise<WindLayer | null> | null = null;
  function windLayer(): Promise<WindLayer | null> {
    deck ??= import("./wind-deck.ts")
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

  const windOn = () => visible && windEnabled && field() !== null;

  function syncWind() {
    const on = windOn();
    const f = field();
    arrowCanvas.style.display = on && still.matches ? "block" : "none";
    if (on && still.matches && frame === null)
      frame = requestAnimationFrame(arrows);
    if (on && !still.matches && f)
      void windLayer().then((layer) => {
        if (windOn() && !still.matches) layer?.update(f, true);
      });
    else if (deck) void deck.then((layer) => layer?.hide());
  }

  function reportForecast() {
    hooks.onForecastUpdate({
      windWhen: forecast?.wind
        ? `Wind forecast for ${WHEN.format(forecast.wind.at)}, from ECCC's ${WHEN.format(forecast.wind.run)} run.`
        : "",
      snowWhen: forecast?.snow
        ? `Snow expected by ${WHEN.format(forecast.snow.until)}, from ECCC's ${WHEN.format(forecast.snow.run)} forecast.`
        : "",
      snowLegendUrl: forecast?.snow?.legend ?? null,
    });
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
      reportForecast();
    } catch {
      // Leave the last forecast up.
    }
  }

  async function apply() {
    if ((windEnabled || snowEnabled) && visible) await load();
    syncSnow();
    syncWind();
  }

  window.setInterval(() => {
    if (!document.hidden) void apply();
  }, REFRESH_MS);

  void apply();
  return {
    setVisible(on) {
      visible = on;
      void apply();
    },
    setWindEnabled(on) {
      windEnabled = on;
      void apply();
    },
    setSnowEnabled(on) {
      snowEnabled = on;
      void apply();
    },
  };
}
