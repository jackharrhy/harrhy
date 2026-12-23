/**
 * Where the Plow browser client: MapLibre map, live vehicles streamed from the
 * PlowOrb over Cap'n Web, coverage trails with time scrubbing and playback, and
 * the floating search, layers, alerts and menu controls.
 */
import maplibregl from "maplibre-gl";
import maplibreCss from "maplibre-gl/dist/maplibre-gl.css?inline";
import { connectOrb } from "@harrhy/orbit/client";
import type { PlowLiveVehicleRow } from "../orbs/plow-store.ts";
import type { PlowPublicSource } from "../views/plow.tsx";
import { depotAt, getPlowSource } from "../plow/sources.ts";
import { installCameras } from "./plow-cameras.tsx";
import { mountOverlays } from "./plow-overlays.tsx";
import { installPower } from "./plow-power.tsx";
import { installStorm } from "./plow-storm.tsx";
import { installTransit } from "./plow-transit.tsx";
import { installForecast } from "./plow-wind.tsx";
import { installRoads } from "./plow-roads.tsx";
import { installStreets } from "./plow-streets.tsx";
import { installWeather } from "./plow-weather.tsx";
import {
  extendTail,
  glide,
  trailLines,
  trimTail,
  type Coord,
} from "./plow-trail.ts";
import { wireAddressSearch } from "./plow-search.ts";

interface PointFeature {
  type: "Feature";
  geometry: { type: "Point"; coordinates: [number, number] };
  properties: Record<string, any>;
}

interface Collection<F> {
  type: "FeatureCollection";
  features: F[];
}

interface LineFeature {
  type: "Feature";
  geometry: { type: "LineString"; coordinates: [number, number][] };
  properties: Record<string, unknown>;
}

interface Boot {
  sources: PlowPublicSource[];
  live: Collection<PointFeature>;
  types: { key: TypeKey; label: string; color: string }[];
}

type TypeKey = "plow" | "loader" | "grader" | "other";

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

/** The basemap serves only its own fonts; MapLibre's default stack 404s. */
const LABEL_FONT = ["Noto Sans Regular"];

const POPUP_CSS = `
.plow-vehicle-tag .maplibregl-popup-tip { display: none; }
.plow-vehicle-tag .maplibregl-popup-content {
  background: rgb(255 255 255 / 0.94); color: #1f2933; border-radius: 0; padding: 4px 8px;
  border: 1px solid #d9dde1; box-shadow: 0 1px 2px rgb(0 0 0 / 0.12); font: 12px/1.35 system-ui, sans-serif;
  pointer-events: none;
}
.plow-vehicle { display: grid; gap: 1px; }
.plow-vehicle span { color: #5f6b76; font-size: 11px; white-space: nowrap; }
.maplibregl-ctrl-group, .maplibregl-ctrl-attrib, .maplibregl-ctrl-attrib-button { border-radius: 0 !important; }
.maplibregl-ctrl-group:not(:empty) { box-shadow: 0 1px 3px rgb(0 0 0 / 0.18); border: 1px solid #d9dde1; }
@media (max-width: 640px) {
  .maplibregl-ctrl-bottom-left, .maplibregl-ctrl-bottom-right { bottom: var(--plow-dock-height, 0px); }
}
`;

const style = document.createElement("style");
style.textContent = maplibreCss + POPUP_CSS;
document.head.appendChild(style);

const $ = <T extends HTMLElement>(id: string) =>
  document.getElementById(id) as T;
const boot = JSON.parse($("plow-boot").textContent ?? "{}") as Boot;
const colors = Object.fromEntries(
  boot.types.map((t) => [t.key, t.color]),
) as Record<TypeKey, string>;
const typeColor: maplibregl.ExpressionSpecification = [
  "match",
  ["get", "type_key"],
  "loader",
  colors.loader,
  "grader",
  colors.grader,
  "other",
  colors.other,
  colors.plow,
];
const EMPTY = { type: "FeatureCollection" as const, features: [] };

export function typeKey(vehicleType: string): TypeKey {
  const t = vehicleType.toUpperCase();
  if (t.includes("LOADER")) return "loader";
  if (t.includes("GRADER")) return "grader";
  if (t.includes("PLOW") || t.includes("TRUCK")) return "plow";
  return "other";
}

function relativeTime(ms: number): string {
  const mins = Math.round((Date.now() - ms) / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  return hours < 48 ? `${hours} h ago` : new Date(ms).toLocaleDateString();
}

function storage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function store(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private mode / blocked storage: preferences are optional.
  }
}

/** Layer groups in the panel open and close as they were left. */
function rememberLayerGroups() {
  for (const d of document.querySelectorAll<HTMLDetailsElement>(
    "details[data-layer-group]",
  )) {
    const key = `plow:group:${d.dataset.layerGroup}`;
    d.open = storage(key, d.hasAttribute("data-default-open"));
    d.addEventListener("toggle", () => store(key, d.open));
    // How many of the group's layers are on, so a closed group still says so.
    const count = d.querySelector<HTMLElement>("[data-layer-count]");
    const toggles = [
      ...d.querySelectorAll<HTMLInputElement>(
        'input[type="checkbox"][id$="-toggle"]',
      ),
    ];
    if (!count || toggles.length === 0) continue;
    const update = () => {
      // Switches tucked inside a hidden part (e.g. snow removal while streets are off) don't count.
      const on = toggles.filter(
        (t) => t.checked && !t.closest("[hidden]"),
      ).length;
      count.textContent = on ? `${on} on` : "off";
    };
    d.addEventListener("change", update);
    // Layer modules set their saved state after this runs.
    requestAnimationFrame(update);
    window.setTimeout(update, 1500);
  }
}
rememberLayerGroups();

// ── Map ─────────────────────────────────────────────────────────────────

const savedView = storage<{ center: [number, number]; zoom: number } | null>(
  "plow:view",
  null,
);
const map = new maplibregl.Map({
  container: "plow-map",
  style: "https://tiles.openfreemap.org/styles/liberty",
  center: savedView?.center ?? [-52.71, 47.56],
  zoom: savedView?.zoom ?? 12,
  attributionControl: { compact: true },
});
const geojson = (id: string) => map.getSource<maplibregl.GeoJSONSource>(id);
map.addControl(
  new maplibregl.NavigationControl({ showCompass: false }),
  "bottom-left",
);
map.addControl(
  new maplibregl.GeolocateControl({
    positionOptions: { enableHighAccuracy: true },
    trackUserLocation: true,
  }),
  "bottom-left",
);
const overlays = mountOverlays(map);
function syncReplayLink() {
  const b = map.getBounds();
  const bbox = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]
    .map((n) => n.toFixed(5))
    .join(",");
  for (const link of document.querySelectorAll<HTMLAnchorElement>(
    ".plow-replay-link",
  )) {
    link.href = `/replay?bbox=${bbox}`;
  }
}
map.on("moveend", () => {
  const c = map.getCenter();
  store("plow:view", { center: [c.lng, c.lat], zoom: map.getZoom() });
  syncReplayLink();
});

// Address search. MapLibre's geolocate only leaves "follow me" on a non-zoom
// move, and flyTo zooms, so signal a user move first; otherwise the next GPS
// fix yanks the map back from the address you searched for (#18).
const searchMarker = new maplibregl.Marker({ color: "#60a5fa" });
wireAddressSearch("plow-search", (r) => {
  searchMarker.setLngLat([r.lng, r.lat]).addTo(map);
  closePopovers();
  map.fire("movestart", { originalEvent: new Event("search") });
  map.flyTo({ center: [r.lng, r.lat], zoom: 16 });
});

function arrowImage(color: string): ImageData {
  const size = 40;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  ctx.translate(size / 2, size / 2);
  ctx.beginPath();
  ctx.moveTo(0, -15);
  ctx.lineTo(11, 13);
  ctx.lineTo(0, 7);
  ctx.lineTo(-11, 13);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = "#0b1220";
  ctx.stroke();
  return ctx.getImageData(0, 0, size, size);
}

// ── Filters (sources × vehicle types) ───────────────────────────────────

const enabledSources = new Set(
  storage<string[] | null>("plow:sources", null) ??
    boot.sources.map((s) => s.id),
);
const enabledTypes = new Set<TypeKey>(["plow", "loader", "grader", "other"]);

function filterExpr(): maplibregl.FilterSpecification {
  return [
    "all",
    ["in", ["get", "source"], ["literal", [...enabledSources]]],
    ["in", ["get", "type_key"], ["literal", [...enabledTypes]]],
  ];
}

function applyFilters() {
  for (const layer of [
    "plow-live",
    "plow-live-labels",
    "plow-recent",
    "plow-coverage-lines",
    "plow-coverage-heat",
  ]) {
    if (map.getLayer(layer)) map.setFilter(layer, filterExpr());
  }
  store("plow:sources", [...enabledSources]);
}

for (const input of document.querySelectorAll<HTMLInputElement>(
  "input[data-source]",
)) {
  input.checked = enabledSources.has(input.dataset.source!);
  input.addEventListener("change", () => {
    if (input.checked) enabledSources.add(input.dataset.source!);
    else enabledSources.delete(input.dataset.source!);
    applyFilters();
  });
}
for (const input of document.querySelectorAll<HTMLInputElement>(
  "input[data-type]",
)) {
  input.addEventListener("change", () => {
    const key = input.dataset.type as TypeKey;
    if (input.checked) enabledTypes.add(key);
    else enabledTypes.delete(key);
    applyFilters();
  });
}
for (const btn of document.querySelectorAll<HTMLButtonElement>(
  "button[data-fly]",
)) {
  btn.addEventListener("click", (e) => {
    e.preventDefault();
    const src = boot.sources.find((s) => s.id === btn.dataset.fly);
    if (src) {
      closePopovers();
      map.flyTo({ center: src.center, zoom: src.zoom });
    }
  });
}

// ── Live vehicles ───────────────────────────────────────────────────────

// Declared before the first setLive(), whose status line reads it.
type Mode = "live" | "coverage";
let mode: Mode = "live";

let liveFeatures: PointFeature[] = [];

function withTypeKeys(features: PointFeature[]) {
  return features.map((f) => ({
    ...f,
    properties: {
      ...f.properties,
      bearing: Number(f.properties?.bearing ?? 0),
      type_key: typeKey(String(f.properties?.vehicle_type ?? "")),
    },
  }));
}

function rowsToFeatures(rows: PlowLiveVehicleRow[]): PointFeature[] {
  return rows.map((v) => ({
    type: "Feature",
    geometry: { type: "Point", coordinates: [v.lng, v.lat] },
    properties: {
      source: v.source_id,
      vehicle_id: v.vehicle_id,
      description: v.description,
      vehicle_type: v.vehicle_type,
      bearing: v.bearing ?? 0,
      speed: v.speed,
      observed_at: v.observed_at,
      depot: depotAt(getPlowSource(v.source_id), v.lng, v.lat)?.name ?? null,
    },
  }));
}

const TWEEN_MS = 1200;
const vehicleKey = (p: Record<string, unknown>) =>
  `${String(p.source)}/${String(p.vehicle_id)}`;
let tweenFrame: number | null = null;

/** Glide vehicles from where they were drawn to their new position (#9). */
function setLive(features: PointFeature[]) {
  const from = new Map(
    liveFeatures.map((f) => [vehicleKey(f.properties), f.geometry.coordinates]),
  );
  liveFeatures = withTypeKeys(features);
  updateStatus();
  if (selectedKey) {
    const sel = liveFeatures.find(
      (f) => vehicleKey(f.properties) === selectedKey,
    );
    if (sel) extendTrail(sel.geometry.coordinates);
  }
  const src = geojson("plow-live");
  if (!src) return;
  if (tweenFrame !== null) cancelAnimationFrame(tweenFrame);
  const reduceMotion = window.matchMedia(
    "(prefers-reduced-motion: reduce)",
  ).matches;
  const started = performance.now();
  const frame = (now: number) => {
    const k = reduceMotion ? 1 : Math.min(1, (now - started) / TWEEN_MS);
    const tweened = liveFeatures.map((f) => {
      const at = glide(
        from.get(vehicleKey(f.properties)),
        f.geometry.coordinates,
        k,
      );
      return at === f.geometry.coordinates
        ? f
        : { ...f, geometry: { type: "Point" as const, coordinates: at } };
    });
    src.setData({ type: "FeatureCollection", features: tweened });
    if (selectedKey && vehiclePopup) {
      const f = tweened.find((t) => vehicleKey(t.properties) === selectedKey);
      if (f) {
        if (k === 1) trailGliding = false;
        vehiclePopup.setLngLat(f.geometry.coordinates);
        drawTrail(f.geometry.coordinates);
      }
    }
    tweenFrame = k < 1 ? requestAnimationFrame(frame) : null;
  };
  tweenFrame = requestAnimationFrame(frame);
}

let connected = false;
function updateStatus() {
  if (mode !== "live") return;
  const visible = liveFeatures.filter(
    (f) =>
      enabledSources.has(String(f.properties?.source)) &&
      enabledTypes.has(f.properties?.type_key),
  );
  const parked = visible.filter((f) => f.properties?.depot).length;
  $("plow-status").textContent =
    `${visible.length - parked} on the road${parked ? ` · ${parked} parked` : ""}${connected ? " · live" : ""}`;
}

setLive(boot.live.features);

const orb = connectOrb<{ live: PlowLiveVehicleRow[] }>(
  `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`,
);
orb.onConnection((c) => {
  connected = c;
  updateStatus();
});
orb.watchView("live", (rows) => setLive(rowsToFeatures(rows)));

// ── Vehicle detail ──────────────────────────────────────────────────────

let roadsLayer: ReturnType<typeof installRoads> | null = null;
let weatherLayer: ReturnType<typeof installWeather> | null = null;
let streetsLayer: ReturnType<typeof installStreets> | null = null;
let powerLayer: ReturnType<typeof installPower> | null = null;
let transitLayer: ReturnType<typeof installTransit> | null = null;
let forecastLayer: ReturnType<typeof installForecast> | null = null;

/** Closes the road, street and weather popups. */
function closeLayerPopups() {
  roadsLayer?.close();
  streetsLayer?.close();
  weatherLayer?.close();
  powerLayer?.close();
  transitLayer?.close();
}
let vehiclePopup: maplibregl.Popup | null = null;
let selectedKey: string | null = null;

function closeVehicle() {
  const p = vehiclePopup;
  vehiclePopup = null;
  selectedKey = null;
  p?.remove();
  clearTrail();
}

/** Vehicle details sit in a small tag beside the truck and follow it as it moves. */
function showDetail(p: Record<string, unknown>, at: [number, number]) {
  closeLayerPopups();
  closeVehicle();
  const source =
    boot.sources.find((s) => s.id === p.source)?.name ?? String(p.source);
  const name = String(p.description || p.vehicle_id);
  const type = String(p.vehicle_type ?? "");
  const meta = [
    type.toLowerCase() === name.toLowerCase() ? null : type,
    source,
    typeof p.speed === "number" ? `${p.speed} km/h` : null,
    p.depot ? `parked at ${String(p.depot)}` : null,
    `updated ${relativeTime(Number(p.observed_at))}`,
  ]
    .filter(Boolean)
    .join(" · ");
  vehiclePopup = overlays.popup(
    {
      className: "plow-vehicle-tag",
      anchor: "left",
      offset: [16, 0],
      closeButton: false,
      closeOnClick: false,
      focusAfterOpen: false,
      maxWidth: "none",
    },
    at,
    <div class="plow-vehicle">
      <strong>{name}</strong>
      <span>{meta}</span>
    </div>,
  );
  selectedKey = vehicleKey(p);
}
const RECENT_TRAIL_ZOOM = 13;
const RECENT_TRAIL_GRID = 0.01;
let recentKey = "";
let recentAt = 0;

/** Fetches the last hour of trails for the (grid-snapped, so cache-friendly) view. */
async function refreshRecentTrails() {
  const src = geojson("plow-recent");
  if (!src) return;
  if (mode !== "live" || map.getZoom() < RECENT_TRAIL_ZOOM) {
    if (recentKey) src.setData(EMPTY);
    recentKey = "";
    return;
  }
  const b = map.getBounds();
  const g = RECENT_TRAIL_GRID;
  const key = [
    Math.floor(b.getWest() / g) * g,
    Math.floor(b.getSouth() / g) * g,
    Math.ceil(b.getEast() / g) * g,
    Math.ceil(b.getNorth() / g) * g,
  ]
    .map((n) => n.toFixed(2))
    .join(",");
  if (key === recentKey && Date.now() - recentAt < 60_000) return;
  recentKey = key;
  recentAt = Date.now();
  try {
    const fc = (await (
      await fetch(`/api/coverage?hours=1&bbox=${key}`)
    ).json()) as Collection<LineFeature>;
    if (key !== recentKey) return;
    src.setData({
      type: "FeatureCollection",
      features: fc.features.map((f) => ({
        ...f,
        properties: {
          ...f.properties,
          type_key: typeKey(String(f.properties.vehicle_type ?? "")),
        },
      })),
    });
  } catch {
    recentKey = "";
  }
}
map.on("moveend", () => void refreshRecentTrails());
setInterval(() => void refreshRecentTrails(), 60_000);

let trailRequest = 0;
/**
 * The selected vehicle's trail: its recorded route from the server, extended
 * with each live position that arrives after, and drawn up to where the truck
 * is being animated so the line never lags behind it.
 */
let trail: LineFeature[] = [];
let trailTail: Coord[] = [];
let trailType: TypeKey = "plow";
let trailRefresh: number | null = null;
/** Re-read the recorded route now and then, so gaps in the live tail heal. */
const TRAIL_REFRESH_MS = 2 * 60_000;

/** True while the truck is still gliding to the newest tail point. */
let trailGliding = false;

function drawTrail(tip?: Coord) {
  const lines = trailLines(
    trail.map((f) => f.geometry.coordinates),
    trailTail,
    trailGliding,
    tip,
  );
  geojson("plow-trail")?.setData({
    type: "FeatureCollection",
    features: lines.map((coordinates, i) => ({
      type: "Feature",
      geometry: { type: "LineString", coordinates },
      properties: { ...trail[i]?.properties, type_key: trailType },
    })),
  });
}

/** A live position for the selected vehicle: keep it if the truck moved. */
function extendTrail(at: Coord) {
  const next = extendTail(
    trailTail,
    trail.at(-1)?.geometry.coordinates.at(-1),
    at,
  );
  if (next) {
    trailTail = next;
    trailGliding = true;
  }
}

async function showTrail(p: Record<string, unknown>) {
  const request = ++trailRequest;
  trailType = typeKey(String(p.vehicle_type ?? ""));
  const params = new URLSearchParams({
    hours: "2",
    source: String(p.source),
    vehicle: String(p.vehicle_id),
  });
  try {
    const fc = (await (
      await fetch(`/api/coverage?${params}`, { cache: "no-store" })
    ).json()) as Collection<LineFeature>;
    if (request !== trailRequest) return;
    trail = fc.features;
    // The server now has everything up to its last poll; keep only newer live points.
    trailTail = trimTail(trailTail, trail.at(-1)?.geometry.coordinates.at(-1));
    drawTrail();
  } catch {
    // The detail tag still works without a trail.
  }
  if (trailRefresh === null && request === trailRequest)
    trailRefresh = window.setInterval(
      () => void showTrail(p),
      TRAIL_REFRESH_MS,
    );
}

function clearTrail() {
  trailRequest++;
  trail = [];
  trailTail = [];
  trailGliding = false;
  if (trailRefresh !== null) window.clearInterval(trailRefresh);
  trailRefresh = null;
  geojson("plow-trail")?.setData(EMPTY);
}

// ── Coverage ────────────────────────────────────────────────────────────

let coverage: CoverageFeature[] = [];
let windowStart = 0;
let windowEnd = 0;
let coverageStyle: "lines" | "heatmap" = "lines";
let hours = 24;
/** A picked window, or null for "the last `hours` hours". */
let customRange: { since: number; until: number } | null = null;
const MAX_RANGE_MS = 7 * 86_400_000;
const WHEN = new Intl.DateTimeFormat([], {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});
let playing: number | null = null;

function cutoffFromSlider(): number {
  const v = Number(($("plow-time") as HTMLInputElement).value) / 1000;
  return windowStart + (windowEnd - windowStart) * v;
}

/** Coverage trails clipped to `[windowStart, cutoff]`, typed for the layers. */
function clippedCoverage(cutoff: number): Collection<LineFeature> {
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
  geojson("plow-coverage")?.setData(clippedCoverage(cutoff));
  const label = $("plow-time-label");
  label.textContent =
    Number(($("plow-time") as HTMLInputElement).value) >= 1000
      ? customRange
        ? `${WHEN.format(customRange.since)} – ${WHEN.format(customRange.until)}`
        : `Last ${hours} hours`
      : `Up to ${WHEN.format(cutoff)}`;
}

let renderQueued = false;
function queueRender() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => {
    renderQueued = false;
    renderCoverage();
  });
}

async function loadCoverage() {
  stopPlayback();
  $("plow-coverage-status").textContent = "Loading coverage…";
  windowEnd = customRange?.until ?? Date.now();
  windowStart = customRange?.since ?? windowEnd - hours * 3_600_000;
  const query = customRange
    ? `since=${customRange.since}&until=${customRange.until}`
    : `hours=${hours}`;
  try {
    const res = await fetch(`/api/coverage?${query}`);
    const data = (await res.json()) as { features: CoverageFeature[] };
    coverage = data.features;
    $("plow-coverage-status").textContent = `${coverage.length} trails`;
  } catch {
    coverage = [];
    $("plow-coverage-status").textContent =
      "Couldn't load coverage. Try again in a moment.";
  }
  renderCoverage();
}

function stopPlayback() {
  if (playing !== null) cancelAnimationFrame(playing);
  playing = null;
  $("plow-play").textContent = "Play";
}

$("plow-play").addEventListener("click", () => {
  if (playing !== null) return stopPlayback();
  const slider = $("plow-time") as HTMLInputElement;
  if (Number(slider.value) >= 1000) slider.value = "0";
  const duration = Number(
    (document.getElementById("plow-speed") as HTMLSelectElement | null)
      ?.value ?? 15_000,
  );
  const started = performance.now() - (Number(slider.value) / 1000) * duration;
  $("plow-play").textContent = "Pause";
  const tick = (t: number) => {
    const v = Math.min(1000, ((t - started) / duration) * 1000);
    slider.value = String(v);
    renderCoverage();
    playing = v >= 1000 ? null : requestAnimationFrame(tick);
    if (playing === null) $("plow-play").textContent = "Play";
  };
  playing = requestAnimationFrame(tick);
});
$("plow-time").addEventListener("input", () => {
  stopPlayback();
  queueRender();
});

function pressGroup(groupId: string, attr: string, value: string) {
  for (const b of $(groupId).querySelectorAll<HTMLButtonElement>(
    `button[${attr}]`,
  )) {
    b.setAttribute("aria-pressed", String(b.getAttribute(attr) === value));
  }
}

$("plow-hours").addEventListener("click", (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLButtonElement>(
    "button[data-hours]",
  );
  if (!btn) return;
  pressGroup("plow-hours", "data-hours", btn.dataset.hours!);
  ($("plow-time") as HTMLInputElement).value = "1000";
  const custom = btn.dataset.hours === "custom";
  $("plow-range").hidden = !custom;
  if (custom) {
    // Start from whatever window is showing, so "Custom" is a tweak, not a reset.
    setRangeInputs(
      windowStart || Date.now() - hours * 3_600_000,
      windowEnd || Date.now(),
    );
    applyCustomRange();
    return;
  }
  customRange = null;
  hours = Number(btn.dataset.hours);
  void loadCoverage();
});

const rangeFrom = $("plow-range-from") as HTMLInputElement;
const rangeTo = $("plow-range-to") as HTMLInputElement;

/** `datetime-local` wants local wall-clock time without a zone. */
function toLocalInput(ms: number): string {
  const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60_000);
  return d.toISOString().slice(0, 16);
}

function setRangeInputs(since: number, until: number) {
  rangeFrom.value = toLocalInput(since);
  rangeTo.value = toLocalInput(until);
  rangeTo.max = toLocalInput(Date.now());
}

function applyCustomRange() {
  const since = new Date(rangeFrom.value).getTime();
  const until = Math.min(new Date(rangeTo.value).getTime(), Date.now());
  const status = $("plow-coverage-status");
  if (!Number.isFinite(since) || !Number.isFinite(until)) return;
  if (since >= until) {
    status.textContent = "Start must be before end.";
    return;
  }
  if (until - since > MAX_RANGE_MS) {
    status.textContent = "Pick 7 days or less.";
    return;
  }
  customRange = { since, until };
  ($("plow-time") as HTMLInputElement).value = "1000";
  void loadCoverage();
}
rangeFrom.addEventListener("change", applyCustomRange);
rangeTo.addEventListener("change", applyCustomRange);
$("plow-style").addEventListener("click", (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLButtonElement>(
    "button[data-style]",
  );
  if (!btn) return;
  coverageStyle = btn.dataset.style as "lines" | "heatmap";
  pressGroup("plow-style", "data-style", coverageStyle);
  applyLayerVisibility();
});

const vis = (on: boolean) => (on ? "visible" : "none");
const LIVE_LAYERS = [
  "plow-live",
  "plow-live-labels",
  "plow-trail",
  "plow-trail-casing",
  "plow-recent",
];

function applyLayerVisibility() {
  if (!map.getLayer("plow-live")) return;
  for (const id of LIVE_LAYERS)
    map.setLayoutProperty(id, "visibility", vis(mode === "live"));
  map.setLayoutProperty(
    "plow-coverage-lines",
    "visibility",
    vis(mode === "coverage" && coverageStyle === "lines"),
  );
  map.setLayoutProperty(
    "plow-coverage-heat",
    "visibility",
    vis(mode === "coverage" && coverageStyle === "heatmap"),
  );
  // 511 reports are "right now", so they'd mislead over an old coverage window.
  roadsLayer?.setVisible(mode === "live");
  weatherLayer?.setVisible(mode === "live");
  streetsLayer?.setVisible(mode === "live");
  powerLayer?.setVisible(mode === "live");
  transitLayer?.setVisible(mode === "live");
  forecastLayer?.setVisible(mode === "live");
}

function setMode(next: Mode) {
  mode = next;
  $("plow-mode-live").setAttribute("aria-pressed", String(mode === "live"));
  $("plow-mode-coverage").setAttribute(
    "aria-pressed",
    String(mode === "coverage"),
  );
  $("plow-coverage").hidden = mode !== "coverage";
  dockToggle.hidden = mode !== "coverage";
  closeVehicle();
  applyLayerVisibility();
  if (mode === "coverage") {
    $("plow-status").textContent = "Where plows have been";
    void loadCoverage();
  } else {
    stopPlayback();
    updateStatus();
    void refreshRecentTrails();
  }
}
$("plow-mode-live").addEventListener("click", () => setMode("live"));
$("plow-mode-coverage").addEventListener("click", () => setMode("coverage"));

// ── Floating controls ───────────────────────────────────────────────────

const dock = $("plow-dock");
const dockToggle = $("plow-dock-toggle");
function setDockCollapsed(collapsed: boolean) {
  dock.dataset.collapsed = String(collapsed);
  dockToggle.setAttribute("aria-expanded", String(!collapsed));
  const label = collapsed ? "Show time controls" : "Hide time controls";
  dockToggle.setAttribute("aria-label", label);
  dockToggle.title = label;
}
dockToggle.addEventListener("click", () =>
  setDockCollapsed(dock.dataset.collapsed !== "true"),
);

const mcpUrl = $("plow-mcp-url") as HTMLInputElement;
mcpUrl.value = new URL("/mcp", location.origin).toString();
mcpUrl.addEventListener("focus", () => mcpUrl.select());
$("plow-mcp-copy").addEventListener("click", async () => {
  const btn = $("plow-mcp-copy");
  try {
    await navigator.clipboard.writeText(mcpUrl.value);
    btn.textContent = "Copied";
  } catch {
    mcpUrl.select();
    btn.textContent = "Press Ctrl+C";
  }
  setTimeout(() => (btn.textContent = "Copy"), 2000);
});

const changelog = $("plow-changelog") as HTMLDialogElement;
function openChangelog() {
  if (!changelog.open) changelog.showModal();
}
$("plow-open-changelog").addEventListener("click", openChangelog);
changelog.addEventListener("click", (e) => {
  if (e.target === changelog) changelog.close();
});
changelog.addEventListener("close", () => {
  if (location.hash === "#changelog")
    history.replaceState(null, "", location.pathname + location.search);
});
if (location.hash === "#changelog") openChangelog();

const panel = $("plow-panel");
const menuToggle = $("plow-menu-toggle");
const phone = window.matchMedia("(max-width: 640px)");

function setMenu(open: boolean) {
  panel.dataset.collapsed = String(!open);
  menuToggle.setAttribute("aria-expanded", String(open));
  menuToggle.textContent = open ? "Close" : "Menu";
}
menuToggle.addEventListener("click", () =>
  setMenu(panel.dataset.collapsed === "true"),
);
installStorm({
  reveal: () => setMenu(true),
  showPower: () => {
    if (phone.matches) setMenu(false);
    powerLayer?.show();
  },
});
if (new URLSearchParams(location.search).has("signup")) setMenu(true);

/** On phones the panel folds away whenever the map is used; on desktop it stays put. */
function closePopovers() {
  if (phone.matches) setMenu(false);
}
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  closePopovers();
  closeVehicle();
  closeLayerPopups();
});

// MapLibre opens the compact attribution on narrow screens; start it folded.
map.once("idle", () => {
  if (!phone.matches) return;
  for (const el of document.querySelectorAll(
    ".maplibregl-ctrl-attrib.maplibregl-compact-show",
  )) {
    el.classList.remove("maplibregl-compact-show");
    el.removeAttribute("open");
  }
});

// Keep MapLibre's bottom controls above the dock on phones.
new ResizeObserver(([entry]) => {
  document.documentElement.style.setProperty(
    "--plow-dock-height",
    `${Math.ceil(entry!.borderBoxSize[0]?.blockSize ?? 0)}px`,
  );
}).observe(dock);

// ── Layers ──────────────────────────────────────────────────────────────

map.on("load", () => {
  for (const t of boot.types)
    map.addImage(`arrow-${t.key}`, arrowImage(t.color), { pixelRatio: 2 });

  map.addSource("plow-coverage", {
    type: "geojson",
    data: EMPTY,
  });
  map.addLayer({
    id: "plow-coverage-lines",
    type: "line",
    source: "plow-coverage",
    layout: { "line-cap": "round", "line-join": "round", visibility: "none" },
    paint: {
      "line-color": typeColor,
      "line-width": ["interpolate", ["linear"], ["zoom"], 10, 1.5, 16, 5],
      "line-opacity": 0.75,
    },
  });
  map.addLayer({
    id: "plow-coverage-heat",
    type: "heatmap",
    source: "plow-coverage",
    layout: { visibility: "none" },
    paint: {
      "heatmap-radius": ["interpolate", ["linear"], ["zoom"], 8, 4, 15, 18],
      "heatmap-opacity": 0.8,
    },
  });

  // Depots (#38): a ring and a name once you're close enough to care.
  map.addSource("plow-depots", {
    type: "geojson",
    data: {
      type: "FeatureCollection",
      features: boot.sources.flatMap((s) =>
        s.depots.map((d) => ({
          type: "Feature" as const,
          geometry: { type: "Point" as const, coordinates: [d.lng, d.lat] },
          properties: { name: d.name, r: d.radiusM },
        })),
      ),
    },
  });
  map.addLayer({
    id: "plow-depots",
    type: "circle",
    source: "plow-depots",
    minzoom: 10,
    paint: {
      // Metres → pixels at Newfoundland's latitude (z10 ≈ 103 m/px, z20 ≈ 0.1 m/px).
      "circle-radius": [
        "interpolate",
        ["exponential", 2],
        ["zoom"],
        10,
        ["/", ["get", "r"], 103],
        20,
        ["/", ["get", "r"], 0.1006],
      ],
      "circle-color": "#60a5fa",
      "circle-opacity": ["interpolate", ["linear"], ["zoom"], 10, 0, 12, 0.08],
      "circle-stroke-color": "#60a5fa",
      "circle-stroke-width": 1.5,
      "circle-stroke-opacity": [
        "interpolate",
        ["linear"],
        ["zoom"],
        10,
        0,
        12,
        0.6,
      ],
    },
  });
  map.addLayer({
    id: "plow-depot-labels",
    type: "symbol",
    source: "plow-depots",
    minzoom: 12,
    layout: {
      "text-field": ["get", "name"],
      "text-font": LABEL_FONT,
      "text-size": 11,
      "text-anchor": "top",
      "text-offset": [0, 0.6],
    },
    paint: {
      "text-color": "#1e3a8a",
      "text-halo-color": "#ffffff",
      "text-halo-width": 1.5,
      "text-opacity": ["interpolate", ["linear"], ["zoom"], 12, 0, 13.5, 1],
    },
  });

  // Recent trails for everything in view once you're at street level (#21).
  map.addSource("plow-recent", {
    type: "geojson",
    data: EMPTY,
  });
  map.addLayer({
    id: "plow-recent",
    type: "line",
    source: "plow-recent",
    minzoom: 13,
    layout: { "line-cap": "round", "line-join": "round" },
    paint: {
      "line-color": typeColor,
      "line-width": ["interpolate", ["linear"], ["zoom"], 13, 1.5, 16, 3.5],
      "line-opacity": ["interpolate", ["linear"], ["zoom"], 13, 0, 14.5, 0.45],
    },
  });

  map.addSource("plow-trail", {
    type: "geojson",
    data: EMPTY,
  });
  map.addLayer({
    id: "plow-trail-casing",
    type: "line",
    source: "plow-trail",
    layout: { "line-cap": "round", "line-join": "round" },
    paint: {
      "line-color": "#ffffff",
      "line-width": ["interpolate", ["linear"], ["zoom"], 10, 5, 16, 9],
      "line-opacity": 0.9,
    },
  });
  map.addLayer({
    id: "plow-trail",
    type: "line",
    source: "plow-trail",
    layout: { "line-cap": "round", "line-join": "round" },
    paint: {
      "line-color": typeColor,
      "line-width": ["interpolate", ["linear"], ["zoom"], 10, 3, 16, 5],
    },
  });

  map.addSource("plow-live", {
    type: "geojson",
    data: { type: "FeatureCollection", features: liveFeatures },
  });
  map.addLayer({
    id: "plow-live",
    type: "symbol",
    source: "plow-live",
    layout: {
      "icon-image": ["concat", "arrow-", ["get", "type_key"]],
      "icon-rotate": ["get", "bearing"],
      "icon-rotation-alignment": "map",
      "icon-allow-overlap": true,
      "icon-size": ["interpolate", ["linear"], ["zoom"], 8, 0.8, 15, 1.5],
    },
    // Parked at a depot: still shown, but clearly not out plowing (#38).
    paint: {
      "icon-opacity": ["case", ["to-boolean", ["get", "depot"]], 0.35, 1],
    },
  });
  // Names once you're zoomed in enough to tell trucks apart (#19).
  map.addLayer({
    id: "plow-live-labels",
    type: "symbol",
    source: "plow-live",
    minzoom: 13,
    layout: {
      "text-field": ["get", "description"],
      "text-font": LABEL_FONT,
      "text-size": 12,
      "text-offset": [0, 1.6],
      "text-anchor": "top",
      "text-optional": true,
    },
    paint: {
      "text-color": "#0b1220",
      "text-halo-color": "#ffffff",
      "text-halo-width": 1.5,
      "text-opacity": [
        "interpolate",
        ["linear"],
        ["zoom"],
        13,
        0,
        14.5,
        ["case", ["to-boolean", ["get", "depot"]], 0, 1],
      ],
    },
  });
  // Installed bottom to top: radar and warnings, power outages, city streets, highways.
  const layerHooks = {
    beforeId: "plow-coverage-lines",
    overlays,
    beforeOpen() {
      closeVehicle();
      closePopovers();
      closeLayerPopups();
    },
  };
  weatherLayer = installWeather(map, layerHooks);
  forecastLayer = installForecast(map, layerHooks);
  powerLayer = installPower(map, layerHooks);
  transitLayer = installTransit(map, layerHooks);
  streetsLayer = installStreets(map, layerHooks);
  roadsLayer = installRoads(map, layerHooks);
  // Camera windows stay open alongside everything else; only the phone menu folds.
  installCameras(map, { beforeOpen: closePopovers, overlays });
  syncReplayLink();
  void refreshRecentTrails();

  applyFilters();
  applyLayerVisibility();

  map.on("click", "plow-live", (e) => {
    const f = e.features?.[0];
    if (!f) return;
    showDetail(
      f.properties as Record<string, unknown>,
      (f.geometry as unknown as { coordinates: [number, number] }).coordinates,
    );
    void showTrail(f.properties as Record<string, unknown>);
    closePopovers();
  });
  map.on(
    "mouseenter",
    "plow-live",
    () => (map.getCanvas().style.cursor = "pointer"),
  );
  map.on("mouseleave", "plow-live", () => (map.getCanvas().style.cursor = ""));
  map.on("click", (e) => {
    closePopovers();
    if (
      vehiclePopup &&
      map.queryRenderedFeatures(e.point, { layers: ["plow-live"] }).length === 0
    )
      closeVehicle();
  });
});
