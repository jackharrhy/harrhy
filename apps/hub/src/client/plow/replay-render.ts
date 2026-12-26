/** Canvas frame renderer, basemap snapshot capture, and geometry helpers for Replay Studio. */
import type maplibregl from "maplibre-gl";
import type { PlowBbox } from "../../plow/coverage.ts";
import {
  buildReplayTimeline,
  findVisits,
  formatDuration,
  realTimeAt,
  replayFrameSize,
  type ReplaySpan,
  type ReplayState,
  type ReplayTrail,
  type ReplayVisit,
} from "../../plow/replay.ts";

export const FPS = 30;

export const NL_TIME = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/St_Johns",
  weekday: "short",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

const TYPE_COLORS: Record<string, string> = {
  plow: "#3b82f6",
  loader: "#f97316",
  grader: "#22c55e",
  other: "#9ca3af",
};

function typeKey(vehicleType: string): string {
  const t = vehicleType.toUpperCase();
  if (t.includes("LOADER")) return "loader";
  if (t.includes("GRADER")) return "grader";
  if (t.includes("PLOW") || t.includes("TRUCK")) return "plow";
  return "other";
}

interface ProjectedTrail {
  readonly color: string;
  readonly description: string;
  readonly pts: { x: number; y: number; t: number }[];
}

export interface LoadedReplay {
  readonly state: ReplayState;
  readonly basemap: HTMLCanvasElement;
  readonly trails: ProjectedTrail[];
  readonly visits: ReplayVisit[];
  readonly timeline: ReplaySpan[];
  readonly area: { x: number; y: number; w: number; h: number };
}

export function bboxPolygon(b: PlowBbox) {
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

export function boxFrom(a: maplibregl.LngLat, b: maplibregl.LngLat): PlowBbox {
  return {
    west: Math.min(a.lng, b.lng),
    south: Math.min(a.lat, b.lat),
    east: Math.max(a.lng, b.lng),
    north: Math.max(a.lat, b.lat),
  };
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

export function describeReplayArea(bbox: PlowBbox | null): string {
  if (!bbox) {
    return "Drag on the map to draw a box. Tap once for the few streets around a spot.";
  }
  const widthM = (
    haversineKm(bbox.south, bbox.west, bbox.south, bbox.east) * 1000
  ).toFixed(0);
  const heightM = (
    haversineKm(bbox.south, bbox.west, bbox.north, bbox.west) * 1000
  ).toFixed(0);
  return `Area: ${widthM} m × ${heightM} m. Drag again to redraw.`;
}

function waitForIdle(map: maplibregl.Map): Promise<void> {
  return new Promise((resolve) => {
    map.once("idle", () => resolve());
    map.triggerRepaint();
  });
}

export async function captureAndLoadReplay(
  map: maplibregl.Map,
  mapEl: HTMLElement,
  loading: ReplayState,
): Promise<LoadedReplay> {
  const bbox = loading.bbox!;
  const size = replayFrameSize(loading.aspect);

  map.fitBounds([bbox.west, bbox.south, bbox.east, bbox.north], {
    padding: 40,
    duration: 0,
  });
  map.setLayoutProperty("area-fill", "visibility", "none");
  map.setLayoutProperty("area-line", "visibility", "none");
  await waitForIdle(map);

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
  const res = await fetch(
    `/api/coverage?since=${loading.since}&until=${loading.until}&bbox=${encodeURIComponent(view)}`,
  );
  if (!res.ok) {
    throw new Error(
      ((await res.json()) as { error?: string }).error ?? `HTTP ${res.status}`,
    );
  }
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
  const trails: ReplayTrail[] = fc.features.map((f) => ({
    sourceId: f.properties.source,
    vehicleId: f.properties.vehicle_id,
    description: f.properties.description,
    vehicleType: f.properties.vehicle_type,
    coordinates: f.geometry.coordinates,
    timestamps: f.properties.timestamps,
  }));

  const sx = size.width / mapEl.clientWidth;
  const sy = size.mapHeight / mapEl.clientHeight;
  const project = (lng: number, lat: number) => {
    const p = map.project([lng, lat]);
    return { x: p.x * sx, y: p.y * sy };
  };
  const nw = project(bbox.west, bbox.north);
  const se = project(bbox.east, bbox.south);
  const visits = findVisits(trails, bbox);

  return {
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
}

/** Draws one frame at video time `vt` (used for preview and MP4 export alike). */
export function drawReplayFrame(
  ctx: CanvasRenderingContext2D,
  r: LoadedReplay,
  vt: number,
): void {
  const size = replayFrameSize(r.state.aspect);
  const T = realTimeAt(r.timeline, vt);
  const unit = size.width / 1280;

  ctx.drawImage(r.basemap, 0, 0);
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
): void {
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
