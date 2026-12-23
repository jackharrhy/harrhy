/**
 * Forecast layers from ECCC's HRDPS model: wind drawn as moving particles on a
 * canvas over the map, and the next 24 hours of snowfall as WMS tiles. Both off by default.
 */
import type maplibregl from "maplibre-gl";
import {
  WEATHER_TILE_BOUNDS,
  WIND_BANDS,
  type WeatherForecast,
} from "../plow/weather.ts";
import { bandOf, sampleWind, type Field } from "./plow-wind-field.ts";

const REFRESH_MS = 30 * 60_000;
/** Screen pixels a particle moves per frame for each m/s of wind. */
const PX_PER_MS = 0.12;
/** How much of last frame's trails survive each frame. */
const FADE = 0.92;
const MAX_PARTICLES = 2500;
/** One particle per this many square CSS pixels. */
const AREA_PER_PARTICLE = 1100;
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

interface Particle {
  x: number;
  y: number;
  age: number;
  life: number;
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

  // ── Wind: particles on a canvas over the map ──
  const canvas = document.createElement("canvas");
  canvas.className = "plow-wind";
  Object.assign(canvas.style, {
    position: "absolute",
    inset: "0",
    pointerEvents: "none",
    display: "none",
  });
  map.getContainer().appendChild(canvas);
  const ctx = canvas.getContext("2d")!;
  let particles: Particle[] = [];
  let frame: number | null = null;
  let moving = false;

  function size() {
    const r = window.devicePixelRatio || 1;
    const { clientWidth: w, clientHeight: h } = map.getContainer();
    canvas.width = Math.round(w * r);
    canvas.height = Math.round(h * r);
    ctx.setTransform(r, 0, 0, r, 0, 0);
    return { w, h };
  }

  const field = (): Field | null => forecast?.wind ?? null;

  function wind(x: number, y: number) {
    const f = field();
    if (!f) return null;
    const ll = map.unproject([x, y]);
    return sampleWind(f, ll.lng, ll.lat);
  }

  function spawn(p: Particle, w: number, h: number) {
    p.x = Math.random() * w;
    p.y = Math.random() * h;
    p.age = 0;
    p.life = 50 + Math.random() * 90;
  }

  function seed() {
    const { w, h } = size();
    const n = Math.min(MAX_PARTICLES, Math.round((w * h) / AREA_PER_PARTICLE));
    particles = Array.from({ length: n }, () => {
      const p = { x: 0, y: 0, age: 0, life: 0 };
      spawn(p, w, h);
      p.age = Math.random() * p.life;
      return p;
    });
    ctx.clearRect(0, 0, w, h);
  }

  function step() {
    frame = null;
    if (!windOn() || moving || document.hidden) return;
    const { clientWidth: w, clientHeight: h } = map.getContainer();
    ctx.globalCompositeOperation = "destination-in";
    ctx.fillStyle = `rgba(0,0,0,${FADE})`;
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = "source-over";
    const paths = WIND_BANDS.map(() => new Path2D());
    for (const p of particles) {
      const uv = p.age++ < p.life ? wind(p.x, p.y) : null;
      if (!uv) {
        spawn(p, w, h);
        continue;
      }
      const nx = p.x + uv[0] * PX_PER_MS;
      const ny = p.y - uv[1] * PX_PER_MS;
      const path = paths[bandOf(WIND_BANDS, Math.hypot(uv[0], uv[1]))]!;
      path.moveTo(p.x, p.y);
      path.lineTo(nx, ny);
      p.x = nx;
      p.y = ny;
      if (nx < 0 || ny < 0 || nx > w || ny > h) spawn(p, w, h);
    }
    ctx.lineWidth = 1.5;
    ctx.lineCap = "round";
    paths.forEach((path, i) => {
      ctx.strokeStyle = WIND_BANDS[i]!.color;
      ctx.stroke(path);
    });
    frame = requestAnimationFrame(step);
  }

  /** For reduced motion: short still strokes on a grid, pointing downwind. */
  function arrows() {
    const { w, h } = size();
    ctx.clearRect(0, 0, w, h);
    ctx.lineWidth = 1.5;
    ctx.lineCap = "round";
    for (let y = ARROW_SPACING / 2; y < h; y += ARROW_SPACING)
      for (let x = ARROW_SPACING / 2; x < w; x += ARROW_SPACING) {
        const uv = wind(x, y);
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
    canvas.style.display = on ? "block" : "none";
    if (windKey) windKey.hidden = !(windToggle?.checked ?? false);
    if (windWhen) {
      windWhen.hidden = !(windToggle?.checked && forecast?.wind);
      windWhen.textContent = forecast?.wind
        ? `Wind forecast for ${WHEN.format(forecast.wind.at)}, from ECCC's ${WHEN.format(forecast.wind.run)} run.`
        : "";
    }
    if (!on) {
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
      return;
    }
    if (still.matches) arrows();
    else {
      seed();
      if (frame === null) frame = requestAnimationFrame(step);
    }
  }

  map.on("movestart", () => {
    moving = true;
    if (windOn()) ctx.clearRect(0, 0, canvas.width, canvas.height);
  });
  map.on("moveend", () => {
    moving = false;
    if (windOn()) syncWind();
  });
  map.on("resize", () => {
    if (windOn()) syncWind();
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && windOn() && !still.matches && frame === null)
      frame = requestAnimationFrame(step);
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
