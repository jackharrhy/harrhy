/**
 * Where the Plow replay studio: draw an area, pick a window, preview a paced
 * replay of plow visits, export it as MP4 (Mediabunny + WebCodecs), or share a
 * link that rebuilds the same replay.
 */
import maplibregl from "maplibre-gl";
import maplibreCss from "maplibre-gl/dist/maplibre-gl.css?inline";
import {
  BufferTarget,
  CanvasSource,
  getFirstEncodableVideoCodec,
  Mp4OutputFormat,
  Output,
  QUALITY_HIGH,
} from "mediabunny";
import type { PlowBbox } from "../../plow/coverage.ts";
import {
  buildReplayTimeline,
  findVisits,
  formatDuration,
  parseReplayState,
  realTimeAt,
  replayFrameSize,
  serializeReplayState,
  videoTimeAt,
  type ReplayAspect,
  type ReplayPacing,
  type ReplaySpan,
  type ReplayState,
  type ReplayTrail,
  type ReplayVisit,
} from "../../plow/replay.ts";
import { wireAddressSearch } from "./search.ts";

const style = document.createElement("style");
style.textContent = maplibreCss;
document.head.appendChild(style);

const $ = <T extends HTMLElement>(id: string) =>
  document.getElementById(id) as T;
const TYPE_COLORS: Record<string, string> = {
  plow: "#3b82f6",
  loader: "#f97316",
  grader: "#22c55e",
  other: "#9ca3af",
};
const NL_TIME = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/St_Johns",
  weekday: "short",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});
const FPS = 30;

function typeKey(vehicleType: string): string {
  const t = vehicleType.toUpperCase();
  if (t.includes("LOADER")) return "loader";
  if (t.includes("GRADER")) return "grader";
  if (t.includes("PLOW") || t.includes("TRUCK")) return "plow";
  return "other";
}

// ── State ───────────────────────────────────────────────────────────────

let state: ReplayState = parseReplayState(
  new URLSearchParams(location.search),
  Date.now(),
);

function toLocalInput(ms: number): string {
  const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60_000);
  return d.toISOString().slice(0, 16);
}

function syncInputs() {
  ($("replay-since") as HTMLInputElement).value = toLocalInput(state.since);
  ($("replay-until") as HTMLInputElement).value = toLocalInput(state.until);
  press("replay-length", "data-len", String(state.lengthSec));
  press("replay-aspect", "data-aspect", state.aspect);
  press("replay-pacing", "data-pace", state.pacing);
  const hours = Math.round((state.until - state.since) / 3_600_000);
  press("replay-presets", "data-hours", String(hours));
}

function press(groupId: string, attr: string, value: string) {
  for (const b of $(groupId).querySelectorAll<HTMLButtonElement>(
    `button[${attr}]`,
  )) {
    b.setAttribute("aria-pressed", String(b.getAttribute(attr) === value));
  }
}

function onGroup(
  groupId: string,
  attr: string,
  apply: (value: string) => void,
) {
  $(groupId).addEventListener("click", (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>(
      `button[${attr}]`,
    );
    if (!btn) return;
    apply(btn.getAttribute(attr)!);
    syncInputs();
    invalidateReplay();
  });
}

onGroup("replay-presets", "data-hours", (h) => {
  state = {
    ...state,
    until: Date.now(),
    since: Date.now() - Number(h) * 3_600_000,
  };
});
onGroup(
  "replay-length",
  "data-len",
  (v) => (state = { ...state, lengthSec: Number(v) }),
);
onGroup(
  "replay-pacing",
  "data-pace",
  (v) => (state = { ...state, pacing: v as ReplayPacing }),
);
onGroup("replay-aspect", "data-aspect", (v) => {
  state = { ...state, aspect: v as ReplayAspect };
  layoutFrame();
});
for (const id of ["replay-since", "replay-until"]) {
  $(id).addEventListener("change", () => {
    const since = Date.parse(($("replay-since") as HTMLInputElement).value);
    const until = Date.parse(($("replay-until") as HTMLInputElement).value);
    if (Number.isFinite(since) && Number.isFinite(until) && since < until) {
      state = { ...state, since, until: Math.min(until, Date.now()) };
      press("replay-presets", "data-hours", "");
      invalidateReplay();
    }
  });
}

// ── Stage / map ─────────────────────────────────────────────────────────

const frameEl = $("replay-frame");
const mapEl = $("replay-map");
const footerEl = $("replay-frame-footer");

function layoutFrame() {
  const size = replayFrameSize(state.aspect);
  frameEl.style.aspectRatio = `${size.width} / ${size.height}`;
  // Fit inside the stage in both directions.
  const stage = frameEl.parentElement!.getBoundingClientRect();
  const scale = Math.min(
    (stage.width - 16) / size.width,
    (stage.height - 16) / size.height,
  );
  frameEl.style.width = `${Math.max(240, Math.floor(size.width * scale))}px`;
  mapEl.style.height = `${(size.mapHeight / size.height) * 100}%`;
  footerEl.style.height = `${(size.footer / size.height) * 100}%`;
  requestAnimationFrame(() => map.resize());
}

const map = new maplibregl.Map({
  container: mapEl,
  style: "https://tiles.openfreemap.org/styles/liberty",
  center: [-52.71, 47.56],
  zoom: 12,
  attributionControl: { compact: true },
  canvasContextAttributes: { preserveDrawingBuffer: true },
});
map.addControl(
  new maplibregl.NavigationControl({ showCompass: false }),
  "top-left",
);
window.addEventListener("resize", layoutFrame);
layoutFrame();

function bboxPolygon(b: PlowBbox) {
  return {
    type: "Feature" as const,
    properties: {},
    geometry: {
      type: "Polygon" as const,
      coordinates: [
        [
          [b.west, b.south],
          [b.east, b.south],
          [b.east, b.north],
          [b.west, b.north],
          [b.west, b.south],
        ],
      ],
    },
  };
}

function showArea() {
  const src = map.getSource("area") as maplibregl.GeoJSONSource | undefined;
  src?.setData({
    type: "FeatureCollection",
    features: state.bbox ? [bboxPolygon(state.bbox)] : [],
  });
  const b = state.bbox;
  $("replay-area").textContent = b
    ? `Area: ${(haversineKm(b.south, b.west, b.south, b.east) * 1000).toFixed(0)} m × ${(haversineKm(b.south, b.west, b.north, b.west) * 1000).toFixed(0)} m. Drag again to redraw.`
    : "Drag on the map to draw a box. Tap once for the few streets around a spot.";
}

function haversineKm(aLat: number, aLng: number, bLat: number, bLng: number) {
  const r = Math.PI / 180;
  const h =
    Math.sin(((bLat - aLat) * r) / 2) ** 2 +
    Math.cos(aLat * r) *
      Math.cos(bLat * r) *
      Math.sin(((bLng - aLng) * r) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

function setBbox(b: PlowBbox | null, fit = true) {
  state = { ...state, bbox: b };
  showArea();
  invalidateReplay();
  if (b && fit)
    map.fitBounds([b.west, b.south, b.east, b.north], {
      padding: 32,
      duration: 600,
    });
}

// Drawing: drag for a box, tap for ~300 m around a point.
let drawMode = false;
let dragStart: { lngLat: maplibregl.LngLat; point: maplibregl.Point } | null =
  null;

function setDrawMode(on: boolean) {
  drawMode = on;
  $("replay-draw").setAttribute("aria-pressed", String(on));
  if (on) {
    showPreview(false);
    map.dragPan.disable();
    map.getCanvas().style.cursor = "crosshair";
  } else {
    map.dragPan.enable();
    map.getCanvas().style.cursor = "";
  }
}

function boxFrom(a: maplibregl.LngLat, b: maplibregl.LngLat): PlowBbox {
  return {
    west: Math.min(a.lng, b.lng),
    south: Math.min(a.lat, b.lat),
    east: Math.max(a.lng, b.lng),
    north: Math.max(a.lat, b.lat),
  };
}

function startDrag(e: maplibregl.MapMouseEvent | maplibregl.MapTouchEvent) {
  if (!drawMode) return;
  e.preventDefault();
  dragStart = { lngLat: e.lngLat, point: e.point };
}
function moveDrag(e: maplibregl.MapMouseEvent | maplibregl.MapTouchEvent) {
  if (!drawMode || !dragStart) return;
  const b = boxFrom(dragStart.lngLat, e.lngLat);
  (map.getSource("area") as maplibregl.GeoJSONSource).setData({
    type: "FeatureCollection",
    features: [bboxPolygon(b)],
  });
}
function endDrag(e: maplibregl.MapMouseEvent | maplibregl.MapTouchEvent) {
  if (!drawMode || !dragStart) return;
  const moved = Math.hypot(
    e.point.x - dragStart.point.x,
    e.point.y - dragStart.point.y,
  );
  const b =
    moved < 8
      ? {
          west: e.lngLat.lng - 0.002,
          south: e.lngLat.lat - 0.00135,
          east: e.lngLat.lng + 0.002,
          north: e.lngLat.lat + 0.00135,
        }
      : boxFrom(dragStart.lngLat, e.lngLat);
  dragStart = null;
  setDrawMode(false);
  setBbox(b, moved < 8);
}
map.on("mousedown", startDrag);
map.on("touchstart", startDrag);
map.on("mousemove", moveDrag);
map.on("touchmove", moveDrag);
map.on("mouseup", endDrag);
map.on("touchend", endDrag);

$("replay-draw").addEventListener("click", () => setDrawMode(!drawMode));
$("replay-use-view").addEventListener("click", () => {
  const b = map.getBounds();
  setBbox(
    {
      west: b.getWest(),
      south: b.getSouth(),
      east: b.getEast(),
      north: b.getNorth(),
    },
    false,
  );
});
wireAddressSearch("replay-search", (r) => {
  showPreview(false);
  map.flyTo({ center: [r.lng, r.lat], zoom: 16 });
  setDrawMode(true);
  $("replay-area").textContent =
    `Found ${r.label}. Drag to draw the area, or tap once.`;
});

map.on("load", () => {
  map.addSource("area", {
    type: "geojson",
    data: { type: "FeatureCollection", features: [] },
  });
  map.addLayer({
    id: "area-fill",
    type: "fill",
    source: "area",
    paint: { "fill-color": "#60a5fa", "fill-opacity": 0.12 },
  });
  map.addLayer({
    id: "area-line",
    type: "line",
    source: "area",
    paint: {
      "line-color": "#60a5fa",
      "line-width": 2,
      "line-dasharray": [2, 1],
    },
  });
  showArea();
  if (state.bbox) {
    map.fitBounds(
      [state.bbox.west, state.bbox.south, state.bbox.east, state.bbox.north],
      {
        padding: 32,
        duration: 0,
      },
    );
    void loadReplay(true);
  }
});
syncInputs();

// ── Replay data + rendering ─────────────────────────────────────────────

interface ProjectedTrail {
  color: string;
  description: string;
  pts: { x: number; y: number; t: number }[];
}

interface LoadedReplay {
  state: ReplayState;
  basemap: HTMLCanvasElement;
  trails: ProjectedTrail[];
  visits: ReplayVisit[];
  timeline: ReplaySpan[];
  area: { x: number; y: number; w: number; h: number };
}

let replay: LoadedReplay | null = null;
let videoTime = 0;
let playing: number | null = null;
const canvas = $("replay-canvas") as HTMLCanvasElement;

function invalidateReplay() {
  stop();
  if (replay) {
    replay = null;
    showPreview(false);
    $("replay-status").textContent = "Settings changed. Load the replay again.";
  }
  ($("replay-play") as HTMLButtonElement).disabled = true;
  ($("replay-scrub") as HTMLInputElement).disabled = true;
  $("replay-export-section").hidden = true;
}

function showPreview(on: boolean) {
  canvas.hidden = !on;
  if (!on) stop();
}

function waitForIdle(): Promise<void> {
  return new Promise((resolve) => {
    if (map.loaded() && !map.isMoving()) map.once("idle", () => resolve());
    else map.once("idle", () => resolve());
    map.triggerRepaint();
  });
}

async function loadReplay(autoplay = false) {
  if (!state.bbox) {
    $("replay-status").textContent = "Draw an area first.";
    return;
  }
  const loading = { ...state };
  const size = replayFrameSize(loading.aspect);
  $("replay-status").textContent = "Loading plow trails…";
  showPreview(false);
  map.fitBounds(
    [
      loading.bbox!.west,
      loading.bbox!.south,
      loading.bbox!.east,
      loading.bbox!.north,
    ],
    {
      padding: 40,
      duration: 0,
    },
  );
  map.setLayoutProperty("area-fill", "visibility", "none");
  map.setLayoutProperty("area-line", "visibility", "none");
  await waitForIdle();

  // Snapshot the basemap at video resolution (the map element matches the video's map area).
  const basemap = document.createElement("canvas");
  basemap.width = size.width;
  basemap.height = size.mapHeight;
  basemap
    .getContext("2d")!
    .drawImage(map.getCanvas(), 0, 0, size.width, size.mapHeight);
  map.setLayoutProperty("area-fill", "visibility", "visible");
  map.setLayoutProperty("area-line", "visibility", "visible");

  const bounds = map.getBounds();
  const view = `${bounds.getWest()},${bounds.getSouth()},${bounds.getEast()},${bounds.getNorth()}`;
  let trails: ReplayTrail[];
  try {
    const res = await fetch(
      `/api/coverage?since=${loading.since}&until=${loading.until}&bbox=${encodeURIComponent(view)}`,
    );
    if (!res.ok)
      throw new Error(
        ((await res.json()) as { error?: string }).error ??
          `HTTP ${res.status}`,
      );
    const fc = (await res.json()) as {
      features: {
        geometry: { coordinates: [number, number][] };
        properties: {
          source: string;
          vehicle_id: string;
          description: string;
          vehicle_type: string;
          timestamps: number[];
        };
      }[];
    };
    trails = fc.features.map((f) => ({
      sourceId: f.properties.source,
      vehicleId: f.properties.vehicle_id,
      description: f.properties.description,
      vehicleType: f.properties.vehicle_type,
      coordinates: f.geometry.coordinates,
      timestamps: f.properties.timestamps,
    }));
  } catch (err) {
    $("replay-status").textContent =
      `Couldn't load trails: ${(err as Error).message}`;
    return;
  }

  const sx = size.width / mapEl.clientWidth;
  const sy = size.mapHeight / mapEl.clientHeight;
  const project = (lng: number, lat: number) => {
    const p = map.project([lng, lat]);
    return { x: p.x * sx, y: p.y * sy };
  };
  const nw = project(loading.bbox!.west, loading.bbox!.north);
  const se = project(loading.bbox!.east, loading.bbox!.south);
  const visits = findVisits(trails, loading.bbox);
  replay = {
    state: loading,
    basemap,
    trails: trails.map((t) => ({
      color: TYPE_COLORS[typeKey(t.vehicleType)]!,
      description: t.description,
      pts: t.coordinates.map(([lng, lat], i) => ({
        ...project(lng, lat),
        t: t.timestamps[i]!,
      })),
    })),
    visits,
    timeline: buildReplayTimeline(
      loading.since,
      loading.until,
      visits,
      loading.lengthSec,
      loading.pacing,
    ),
    area: { x: nw.x, y: nw.y, w: se.x - nw.x, h: se.y - nw.y },
  };

  canvas.width = size.width;
  canvas.height = size.height;
  showPreview(true);
  renderVisits(visits);
  ($("replay-play") as HTMLButtonElement).disabled = false;
  ($("replay-scrub") as HTMLInputElement).disabled = false;
  $("replay-export-section").hidden = false;
  history.replaceState(null, "", `/replay?${serializeReplayState(loading)}`);
  $("replay-status").textContent = visits.length
    ? `${visits.length} plow ${visits.length === 1 ? "visit" : "visits"} in this area.`
    : "No plows passed through this area in that window. Try a longer range or a bigger area.";
  seek(autoplay ? 0 : loading.lengthSec);
  if (autoplay) play();
}

function renderVisits(visits: ReplayVisit[]) {
  $("replay-visits-section").hidden = visits.length === 0;
  $("replay-visits-title").textContent = `Plow visits (${visits.length})`;
  $("replay-visits").replaceChildren(
    ...visits
      .toReversed()
      .slice(0, 50)
      .map((v) => {
        const li = document.createElement("li");
        const btn = document.createElement("button");
        btn.type = "button";
        btn.textContent = `${NL_TIME.format(v.start)} · ${formatDuration(Math.max(60_000, v.end - v.start))}`;
        const small = document.createElement("small");
        small.textContent =
          v.vehicles.slice(0, 4).join(", ") +
          (v.vehicles.length > 4 ? ` +${v.vehicles.length - 4}` : "");
        btn.appendChild(small);
        btn.addEventListener("click", () => {
          if (!replay) return;
          stop();
          seek(Math.max(0, videoTimeAt(replay.timeline, v.start) - 0.5));
        });
        li.appendChild(btn);
        return li;
      }),
  );
}

/** Draws one frame at video time `vt` (used for preview and export alike). */
function drawFrame(ctx: CanvasRenderingContext2D, r: LoadedReplay, vt: number) {
  const size = replayFrameSize(r.state.aspect);
  const T = realTimeAt(r.timeline, vt);
  const unit = size.width / 1280;

  ctx.drawImage(r.basemap, 0, 0);
  // A light wash quiets the basemap so the trails read first.
  ctx.fillStyle = "rgba(255, 255, 255, 0.25)";
  ctx.fillRect(0, 0, size.width, size.mapHeight);

  ctx.setLineDash([8 * unit, 6 * unit]);
  ctx.strokeStyle = "rgba(31, 41, 51, 0.7)";
  ctx.lineWidth = 2 * unit;
  ctx.strokeRect(r.area.x, r.area.y, r.area.w, r.area.h);
  ctx.setLineDash([]);

  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  const recent = 20 * 60_000;
  for (const trail of r.trails) {
    let n = 0;
    while (n < trail.pts.length && trail.pts[n]!.t <= T) n++;
    if (n < 1) continue;
    const head = trail.pts[n - 1]!;
    if (n >= 2) {
      ctx.strokeStyle = trail.color;
      ctx.globalAlpha = 0.5;
      ctx.lineWidth = 3 * unit;
      ctx.beginPath();
      ctx.moveTo(trail.pts[0]!.x, trail.pts[0]!.y);
      for (let i = 1; i < n; i++) ctx.lineTo(trail.pts[i]!.x, trail.pts[i]!.y);
      ctx.stroke();
      // Brighter recent tail.
      let s = n - 1;
      while (s > 0 && T - trail.pts[s - 1]!.t < recent) s--;
      if (s < n - 1) {
        ctx.globalAlpha = 1;
        ctx.lineWidth = 5 * unit;
        ctx.beginPath();
        ctx.moveTo(trail.pts[s]!.x, trail.pts[s]!.y);
        for (let i = s + 1; i < n; i++)
          ctx.lineTo(trail.pts[i]!.x, trail.pts[i]!.y);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
    if (T - head.t < 10 * 60_000) {
      ctx.fillStyle = trail.color;
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 2 * unit;
      ctx.beginPath();
      ctx.arc(head.x, head.y, 7 * unit, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;

  // Basemap attribution travels with the video.
  ctx.font = `500 ${Math.round(11 * unit)}px Inter, system-ui, sans-serif`;
  ctx.textAlign = "right";
  ctx.textBaseline = "bottom";
  ctx.fillStyle = "rgba(31, 41, 51, 0.75)";
  ctx.fillText(
    "© OpenMapTiles © OpenStreetMap contributors",
    size.width - 8 * unit,
    size.mapHeight - 6 * unit,
  );

  drawFooter(ctx, r, T, size, unit);
}

function drawFooter(
  ctx: CanvasRenderingContext2D,
  r: LoadedReplay,
  T: number,
  size: ReturnType<typeof replayFrameSize>,
  unit: number,
) {
  const y0 = size.mapHeight;
  const pad = 20 * unit;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, y0, size.width, size.footer);
  ctx.fillStyle = "#d9dde1";
  ctx.fillRect(0, y0, size.width, Math.max(1, unit));

  const active = r.visits.find(
    (v) => T >= v.start - 60_000 && T <= v.end + 60_000,
  );
  const previous = r.visits.filter((v) => v.end < T).at(-1);
  const status = active
    ? `● Plow in the area${active.vehicles.length > 1 ? ` (${active.vehicles.length})` : ""}`
    : previous
      ? `No plows · ${formatDuration(T - previous.end)} since the last one`
      : "No plows yet";

  const text = (
    s: string,
    x: number,
    align: CanvasTextAlign,
    color: string,
    weight = 600,
  ) => {
    ctx.font = `${weight} ${Math.round(17 * unit)}px Inter, system-ui, sans-serif`;
    ctx.textAlign = align;
    ctx.textBaseline = "middle";
    ctx.fillStyle = color;
    ctx.fillText(s, x, y0 + size.footer * 0.33);
  };
  text(NL_TIME.format(T), pad, "left", "#1f2933", 700);
  text(status, size.width / 2, "center", active ? "#15803d" : "#5f6b76");
  text("plow.harrhy.xyz", size.width - pad, "right", "#1d4ed8");

  // Timeline: real-time axis, visits in green, playhead in white.
  const barY = y0 + size.footer * 0.68;
  const barH = Math.max(6, 8 * unit);
  const barW = size.width - pad * 2;
  const span = r.state.until - r.state.since || 1;
  const xAt = (t: number) => pad + ((t - r.state.since) / span) * barW;
  ctx.fillStyle = "#e5e7eb";
  ctx.fillRect(pad, barY, barW, barH);
  ctx.fillStyle = "#16a34a";
  for (const v of r.visits) {
    const x = xAt(v.start);
    ctx.fillRect(x, barY, Math.max(2, xAt(v.end) - x), barH);
  }
  ctx.fillStyle = "#1f2933";
  ctx.fillRect(xAt(T) - unit * 1.5, barY - 4 * unit, 3 * unit, barH + 8 * unit);
}

function seek(vt: number) {
  if (!replay) return;
  videoTime = Math.min(Math.max(vt, 0), replay.state.lengthSec);
  drawFrame(canvas.getContext("2d")!, replay, videoTime);
  ($("replay-scrub") as HTMLInputElement).value = String(
    Math.round((videoTime / replay.state.lengthSec) * 1000),
  );
  $("replay-time").textContent =
    `${NL_TIME.format(realTimeAt(replay.timeline, videoTime))} · ${videoTime.toFixed(1)}s / ${replay.state.lengthSec}s`;
}

function stop() {
  if (playing !== null) cancelAnimationFrame(playing);
  playing = null;
  $("replay-play").textContent = "Play";
}

function play() {
  if (!replay) return;
  if (videoTime >= replay.state.lengthSec - 0.01) videoTime = 0;
  showPreview(true);
  const startedAt = performance.now() - videoTime * 1000;
  $("replay-play").textContent = "Pause";
  const tick = (now: number) => {
    if (!replay) return stop();
    seek((now - startedAt) / 1000);
    if (videoTime >= replay.state.lengthSec) return stop();
    playing = requestAnimationFrame(tick);
  };
  playing = requestAnimationFrame(tick);
}

$("replay-play").addEventListener("click", () =>
  playing === null ? play() : stop(),
);
$("replay-scrub").addEventListener("input", (e) => {
  if (!replay) return;
  stop();
  showPreview(true);
  seek(
    (Number((e.target as HTMLInputElement).value) / 1000) *
      replay.state.lengthSec,
  );
});
$("replay-load").addEventListener("click", () => {
  setDrawMode(false);
  void loadReplay(true);
});

// ── Export & share ──────────────────────────────────────────────────────

let exporting = false;
$("replay-export").addEventListener("click", async () => {
  if (!replay || exporting) return;
  const r = replay;
  const status = $("replay-export-status");
  const progress = $("replay-progress") as HTMLProgressElement;
  const size = replayFrameSize(r.state.aspect);
  if (typeof VideoEncoder === "undefined") {
    status.textContent =
      "This browser can't encode video. Try Chrome, Edge, or Safari 16.4+, or share the link instead.";
    return;
  }
  const codec = await getFirstEncodableVideoCodec(["avc", "vp9", "av1"], {
    width: size.width,
    height: size.height,
  });
  if (!codec) {
    status.textContent =
      "No supported video encoder found. Share the link instead.";
    return;
  }

  exporting = true;
  stop();
  progress.hidden = false;
  progress.value = 0;
  status.textContent = "Rendering…";
  const target = new BufferTarget();
  const output = new Output({
    format: new Mp4OutputFormat({ fastStart: "in-memory" }),
    target,
  });
  const offscreen = document.createElement("canvas");
  offscreen.width = size.width;
  offscreen.height = size.height;
  const ctx = offscreen.getContext("2d")!;
  const source = new CanvasSource(offscreen, { codec, bitrate: QUALITY_HIGH });
  output.addVideoTrack(source, { frameRate: FPS });
  try {
    await output.start();
    const frames = r.state.lengthSec * FPS;
    for (let i = 0; i <= frames; i++) {
      drawFrame(ctx, r, i / FPS);
      await source.add(i / FPS, 1 / FPS);
      if (i % 15 === 0) {
        progress.value = i / frames;
        seek(i / FPS);
      }
    }
    source.close();
    await output.finalize();
    const blob = new Blob([target.buffer!], { type: "video/mp4" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `where-the-plow-${new Date(r.state.until).toISOString().slice(0, 10)}.mp4`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
    status.textContent = `Saved ${(blob.size / 1_048_576).toFixed(1)} MB (${codec.toUpperCase()}).`;
  } catch (err) {
    await output.cancel().catch(() => undefined);
    status.textContent = `Export failed: ${(err as Error).message}`;
  } finally {
    exporting = false;
    progress.hidden = true;
  }
});

$("replay-copy").addEventListener("click", async () => {
  if (!replay) return;
  const url = `${location.origin}/replay?${serializeReplayState(replay.state)}`;
  try {
    await navigator.clipboard.writeText(url);
    $("replay-export-status").textContent =
      "Link copied. It rebuilds this replay for anyone.";
  } catch {
    $("replay-export-status").textContent = url;
  }
});
