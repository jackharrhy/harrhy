/**
 * Browser-safe map legends, colour palettes, and shared GeoJSON/forecast types
 * used across `client/`, `views/`, and server Data Orb clients.
 */

// ── Roads & Events ──────────────────────────────────────────────────────────

export type RoadLevel = "bare" | "partly" | "covered";

export const ROAD_LEVELS: readonly {
  key: RoadLevel;
  label: string;
  color: string;
}[] = [
  { key: "bare", label: "Bare", color: "#d8b4fe" },
  { key: "partly", label: "Partly snow covered", color: "#a855f7" },
  { key: "covered", label: "Snow covered", color: "#6b21a8" },
];

export type RoadEventKind = "incident" | "roadwork" | "restriction";

export const ROAD_EVENT_KINDS: readonly {
  key: RoadEventKind;
  label: string;
  color: string;
}[] = [
  { key: "incident", label: "Incident or closure", color: "#dc2626" },
  { key: "roadwork", label: "Roadwork", color: "#ca8a04" },
  { key: "restriction", label: "Restriction", color: "#475569" },
];

// ── Ferries ─────────────────────────────────────────────────────────────────

export type FerryLevel = "on" | "alert" | "off" | "unknown";

export const FERRY_LEVELS: readonly {
  level: FerryLevel;
  label: string;
  color: string;
}[] = [
  { level: "on", label: "On schedule", color: "#0f766e" },
  { level: "alert", label: "Service alert", color: "#ca8a04" },
  { level: "off", label: "Off schedule", color: "#c2410c" },
  { level: "unknown", label: "No information", color: "#94a3b8" },
];

export function ferryLevel(status: string): FerryLevel {
  if (/alert/i.test(status)) return "alert";
  if (/off schedule|not in service|cancel/i.test(status)) return "off";
  if (/on schedule/i.test(status)) return "on";
  return "unknown";
}

export interface FerryFeature {
  type: "Feature";
  geometry: { type: "Point"; coordinates: number[] };
  properties: {
    id: string;
    port: string;
    service: string;
    status: string;
    level: FerryLevel;
    details: string | null;
    updated_at: number | null;
    schedule_url: string | null;
    active?: boolean;
    first_seen_at?: number;
    last_seen_at?: number;
    gone_at?: number | null;
  };
}

// ── Power ───────────────────────────────────────────────────────────────────

export const POWER_OUT = "#1e293b";
export const POWER_BACK = "#64748b";

// ── Transit ─────────────────────────────────────────────────────────────────

export const BUS_LATE = "#ea580c";

// ── Streets ─────────────────────────────────────────────────────────────────

export const STREET_PRIORITIES = [
  { key: 1, label: "Priority 1", detail: "Main roads and bus routes" },
  { key: 2, label: "Priority 2", detail: "Collector streets" },
  { key: 3, label: "Priority 3", detail: "Residential streets" },
  { key: 4, label: "Priority 4", detail: "Lanes and dead ends" },
] as const;

export const PRIORITY_COLORS = ["#134e4a", "#0d9488", "#5eead4", "#99f6e4"];

export const STREET_AGES = [
  { key: "1h", label: "Under 1 hour", maxH: 1, color: "#047857" },
  { key: "3h", label: "1 to 3 hours", maxH: 3, color: "#65a30d" },
  { key: "6h", label: "3 to 6 hours", maxH: 6, color: "#ca8a04" },
  { key: "12h", label: "6 to 12 hours", maxH: 12, color: "#f97316" },
  { key: "24h", label: "12 to 24 hours", maxH: 24, color: "#9a3412" },
  {
    key: "old",
    label: "Over a day, or not this week",
    maxH: Infinity,
    color: "#94a3b8",
  },
] as const;

export function streetAge(lastAt: number | undefined, now: number): number {
  if (lastAt === undefined) return STREET_AGES.length - 1;
  const h = (now - lastAt) / 3_600_000;
  return STREET_AGES.findIndex((a) => h < a.maxH);
}

// ── Weather & Radar ─────────────────────────────────────────────────────────

export const WEATHER_TILE_BOUNDS = [-61, 45.5, -50, 53] as const;
export const RADAR_TILE_MAX_ZOOM = 6;

export type RadarKind = "rate" | "type";

export function radarTileTemplate(kind: RadarKind, at: number): string {
  return `/weather-tiles/${kind}/${at}/{z}/{x}/{y}.png`;
}

export const PRECIP_KEY = [
  { label: "Snow", colors: ["#7fdfeb", "#47a4f0", "#0000e0"] },
  { label: "Rain and snow", colors: ["#e0bde6", "#c36dd2", "#9b27af"] },
  { label: "Rain", colors: ["#9afd9a", "#00cb00", "#008000"] },
  { label: "Freezing rain", colors: ["#fecbc8", "#fe1e0d"] },
] as const;

export const ALERT_TYPES = [
  { key: "warning", label: "Warning", color: "#dc2626" },
  { key: "watch", label: "Watch", color: "#ea580c" },
  { key: "advisory", label: "Advisory", color: "#ca8a04" },
  { key: "statement", label: "Statement", color: "#64748b" },
] as const;

export interface WindField {
  at: number;
  run: number;
  west: number;
  south: number;
  dx: number;
  dy: number;
  cols: number;
  rows: number;
  u: (number | null)[];
  v: (number | null)[];
}

export interface WeatherForecast {
  readonly credit: string;
  readonly wind: WindField | null;
  readonly snow: {
    run: number;
    until: number;
    tiles: string;
    legend: string;
  } | null;
}

export const WIND_BANDS: readonly {
  from: number;
  label: string;
  color: string;
}[] = [
  { from: 0, label: "Under 20 km/h", color: "#64748b" },
  { from: 20, label: "20 to 40 km/h", color: "#3730a3" },
  { from: 40, label: "40 to 60 km/h", color: "#ca8a04" },
  { from: 60, label: "60 to 80 km/h", color: "#ea580c" },
  { from: 80, label: "80 km/h and up", color: "#b91c1c" },
];
