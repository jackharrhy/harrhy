/**
 * Environment and Climate Change Canada weather for the map: radar frames from
 * GeoMet WMS, weather warnings and station observations from the MSC API. Open
 * data under the ECCC Data Servers End-use Licence; credit ECCC wherever shown,
 * and never change an alert's wording.
 */

export const WEATHER_CREDIT = "Environment and Climate Change Canada";
const GEOMET = "https://geo.weather.gc.ca/geomet";
const MSC_API = "https://api.weather.gc.ca/collections";

/** The island of Newfoundland, as `[west, south, east, north]` degrees. */
export const RADAR_BOUNDS = [-59.6, 46.5, -52.4, 51.8] as const;
/**
 * Where the map asks GeoMet for tiles (radar, snowfall): the island with room
 * offshore, since weather comes in off the water and a hard edge looks wrong.
 */
export const WEATHER_TILE_BOUNDS = [-61, 45.5, -50, 53] as const;

/**
 * A 512 px tile at zoom 6 is about 0.8 km a pixel here, finer than the 1 km
 * radar, so past it the map scales tiles up. Every visitor then shares the same
 * handful of tiles per scan, at any zoom, which keeps GeoMet's slow renders cached.
 */
export const RADAR_TILE_MAX_ZOOM = 6;
const HALF_WORLD = 20037508.342789244;

/**
 * Our tile URL template for one radar product at one advertised time. Served by
 * the hub from GeoMet and cached for good, since a past scan never changes.
 */
export function radarTileTemplate(kind: RadarKind, at: number): string {
  return `/weather-tiles/${kind}/${at}/{z}/{x}/{y}.png`;
}

/** The GeoMet request behind one 512 px web-mercator tile, or null if the tile is out of range. */
export function radarTileSourceUrl(
  kind: string,
  at: number,
  z: number,
  x: number,
  y: number,
): string | null {
  const product = RADAR_KINDS.find((k) => k.key === kind);
  const n = 2 ** z;
  if (
    !product ||
    !Number.isInteger(at) ||
    at % 60_000 !== 0 ||
    !Number.isInteger(z) ||
    z < 0 ||
    z > RADAR_TILE_MAX_ZOOM ||
    !Number.isInteger(x) ||
    !Number.isInteger(y) ||
    x < 0 ||
    y < 0 ||
    x >= n ||
    y >= n
  )
    return null;
  const size = (2 * HALF_WORLD) / n;
  const bbox = [
    -HALF_WORLD + x * size,
    HALF_WORLD - (y + 1) * size,
    -HALF_WORLD + (x + 1) * size,
    HALF_WORLD - y * size,
  ];
  const q = new URLSearchParams({
    SERVICE: "WMS",
    VERSION: "1.3.0",
    REQUEST: "GetMap",
    LAYERS: product.layer,
    STYLES: "",
    CRS: "EPSG:3857",
    BBOX: bbox.map((v) => v.toFixed(2)).join(","),
    WIDTH: "512",
    HEIGHT: "512",
    FORMAT: "image/png",
    TRANSPARENT: "TRUE",
    TIME: new Date(at).toISOString().replace(".000Z", "Z"),
  });
  return `${GEOMET}?${q}`;
}

/** About ECCC's native 1 km at this latitude. */
const RADAR_WIDTH = 768;

/** Radar products kept per frame time. */
export const RADAR_KINDS = [
  { key: "rate", layer: "RADAR_1KM_RSNO", label: "Snow rate" },
  { key: "type", layer: "Radar_1km_SfcPrecipType", label: "Rain, snow or mix" },
] as const;
export type RadarKind = (typeof RADAR_KINDS)[number]["key"];

/** ECCC's colours for `Radar_1km_SfcPrecipType`, light to heavy, for the map key. */
export const PRECIP_KEY = [
  { label: "Snow", colors: ["#7fdfeb", "#47a4f0", "#0000e0"] },
  { label: "Rain and snow", colors: ["#e0bde6", "#c36dd2", "#9b27af"] },
  { label: "Rain", colors: ["#9afd9a", "#00cb00", "#008000"] },
  { label: "Freezing rain", colors: ["#fecbc8", "#fe1e0d"] },
] as const;

const mercX = (lng: number) => (lng * 20037508.34) / 180;
const mercY = (lat: number) =>
  Math.log(Math.tan(((90 + lat) * Math.PI) / 360)) * 6378137;

function radarSize() {
  const [w, s, e, n] = RADAR_BOUNDS;
  const ratio = (mercY(n) - mercY(s)) / (mercX(e) - mercX(w));
  return { width: RADAR_WIDTH, height: Math.round(RADAR_WIDTH * ratio) };
}

/** One frame of one product, exactly at a time GeoMet advertised. */
export function radarFrameUrl(layer: string, at: number): string {
  const [w, s, e, n] = RADAR_BOUNDS;
  const { width, height } = radarSize();
  const q = new URLSearchParams({
    SERVICE: "WMS",
    VERSION: "1.3.0",
    REQUEST: "GetMap",
    LAYERS: layer,
    STYLES: "",
    CRS: "EPSG:3857",
    BBOX: [mercX(w), mercY(s), mercX(e), mercY(n)]
      .map((v) => v.toFixed(0))
      .join(","),
    WIDTH: String(width),
    HEIGHT: String(height),
    FORMAT: "image/png",
    TRANSPARENT: "TRUE",
    TIME: new Date(at).toISOString().replace(".000Z", "Z"),
  });
  return `${GEOMET}?${q}`;
}

export function radarCapabilitiesUrl(layer: string): string {
  return `${GEOMET}?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetCapabilities&LAYER=${layer}`;
}

const ISO_PERIOD = /^PT(?:(\d+)H)?(?:(\d+)M)?$/;

/**
 * Frame times from a GetCapabilities `time` dimension: either `start/end/PT6M`
 * or a comma list. GeoMet has no nearest-value matching, so frames must be
 * requested at exactly these times.
 */
export function parseRadarTimes(xml: string): number[] {
  const dim = /<Dimension[^>]*name="time"[^>]*>([^<]+)<\/Dimension>/.exec(
    xml,
  )?.[1];
  if (!dim) return [];
  const times: number[] = [];
  for (const part of dim.trim().split(",")) {
    const [start, end, period] = part.split("/");
    const from = Date.parse(start ?? "");
    if (!Number.isFinite(from)) continue;
    if (!end || !period) {
      times.push(from);
      continue;
    }
    const to = Date.parse(end);
    const m = ISO_PERIOD.exec(period);
    const step = m ? (Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0)) * 60_000 : 0;
    if (!Number.isFinite(to) || step <= 0 || (to - from) / step > 1000)
      continue;
    for (let t = from; t <= to; t += step) times.push(t);
  }
  return [...new Set(times)].toSorted((a, b) => a - b);
}

export const RADAR_KEY_PREFIX = "plow/weather/radar/";

export function radarKey(kind: RadarKind, at: number): string {
  const iso = new Date(at).toISOString();
  return `${RADAR_KEY_PREFIX}${kind}/${iso.slice(0, 10)}/${iso.slice(11, 16).replace(":", "")}.png`;
}

export const RADAR_KEY_PATTERN =
  /^plow\/weather\/radar\/(rate|type)\/\d{4}-\d{2}-\d{2}\/\d{4}\.png$/;

// ── Warnings ────────────────────────────────────────────────────────────

export function alertsUrl(): string {
  return `${MSC_API}/weather-alerts/items?f=json&province=NL&lang=en&limit=500`;
}

/** ECCC's alert types, most serious first. */
export const ALERT_TYPES = [
  { key: "warning", label: "Warning", color: "#dc2626" },
  { key: "watch", label: "Watch", color: "#ea580c" },
  { key: "advisory", label: "Advisory", color: "#ca8a04" },
  { key: "statement", label: "Statement", color: "#64748b" },
] as const;

export interface WeatherAlert {
  readonly id: string;
  readonly type: string;
  readonly name: string;
  readonly area: string;
  readonly text: string;
  readonly colour: string | null;
  readonly geometry: unknown;
  readonly issuedAt: number;
  readonly expiresAt: number;
}

const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const time = (v: unknown): number | null => {
  const t = typeof v === "string" ? Date.parse(v) : Number.NaN;
  return Number.isFinite(t) ? t : null;
};
const isPolygonal = (g: unknown): boolean => {
  const type = (g as { type?: unknown } | null)?.type;
  return (
    (type === "Polygon" || type === "MultiPolygon") &&
    Array.isArray((g as { coordinates?: unknown }).coordinates)
  );
};

const features = (data: unknown): Record<string, unknown>[] => {
  const list = (data as { features?: unknown } | null)?.features;
  return Array.isArray(list)
    ? list.filter(
        (f): f is Record<string, unknown> =>
          typeof f === "object" && f !== null,
      )
    : [];
};

export function parseAlerts(data: unknown): WeatherAlert[] {
  return features(data).flatMap((f) => {
    const p = (f.properties ?? {}) as Record<string, unknown>;
    const id = text(f.id);
    const issuedAt = time(p.publication_datetime);
    const expiresAt = time(p.expiration_datetime);
    if (!id || !issuedAt || !expiresAt || !isPolygonal(f.geometry)) return [];
    if (text(p.status_en) === "ended") return [];
    return [
      {
        id,
        type: text(p.alert_type) || "statement",
        name: text(p.alert_name_en) || "weather alert",
        area: text(p.feature_name_en),
        text: text(p.alert_text_en),
        colour: text(p.risk_colour_en) || null,
        geometry: f.geometry,
        issuedAt,
        expiresAt,
      },
    ];
  });
}

// ── Observations ────────────────────────────────────────────────────────

/** St. John's: the airport and the city's west-end climate station. */
const OBS_BBOX = "-53.0,47.4,-52.6,47.7";

export function observationsUrl(since: number): string {
  const from = new Date(since).toISOString().replace(/\.\d+Z$/, "Z");
  return `${MSC_API}/swob-realtime/items?f=json&bbox=${OBS_BBOX}&datetime=${from}/..&sortby=-date_tm-value&limit=100`;
}

export interface WeatherObservation {
  readonly stationId: string;
  readonly stationName: string;
  readonly lng: number;
  readonly lat: number;
  readonly observedAt: number;
  readonly tempC: number | null;
  readonly windKmh: number | null;
  readonly windDir: number | null;
  readonly gustKmh: number | null;
  readonly visibilityKm: number | null;
  readonly snowDepthCm: number | null;
  readonly precip1hMm: number | null;
  readonly precip24hMm: number | null;
}

const num = (...vs: unknown[]): number | null => {
  for (const v of vs) if (typeof v === "number" && Number.isFinite(v)) return v;
  return null;
};

/** One row per SWOB report. Reports vary in what they carry; nulls are normal. */
export function parseObservations(data: unknown): WeatherObservation[] {
  return features(data).flatMap((f) => {
    const p = (f.properties ?? {}) as Record<string, unknown>;
    const coords = (f.geometry as { coordinates?: unknown } | null)
      ?.coordinates;
    const stationId = text(p["msc_id-value"]);
    const observedAt = time(p["date_tm-value"]);
    if (
      !stationId ||
      !observedAt ||
      !Array.isArray(coords) ||
      !Number.isFinite(coords[0]) ||
      !Number.isFinite(coords[1])
    )
      return [];
    return [
      {
        stationId,
        stationName: text(p["stn_nam-value"]) || stationId,
        lng: Number(coords[0]),
        lat: Number(coords[1]),
        observedAt,
        tempC: num(p.air_temp),
        windKmh: num(p.avg_wnd_spd_10m_pst10mts, p.avg_wnd_spd_10m_pst2mts),
        windDir: num(p.avg_wnd_dir_10m_pst10mts, p.avg_wnd_dir_10m_pst2mts),
        gustKmh: num(
          p.max_wnd_gst_spd_10m_pst10mts,
          p.max_wnd_spd_10m_pst10mts,
        ),
        visibilityKm: num(p.vis),
        snowDepthCm: num(p.avg_snw_dpth_pst5mts, p.snw_dpth),
        precip1hMm: num(p.pcpn_amt_pst1hr),
        precip24hMm: num(p.pcpn_amt_pst24hrs),
      },
    ];
  });
}

export interface WeatherConditions {
  readonly observed_at: number;
  readonly temp_c: number | null;
  readonly wind_kmh: number | null;
  readonly wind_dir: number | null;
  readonly gust_kmh: number | null;
  readonly visibility_km: number | null;
  readonly snow_depth_cm: number | null;
  readonly precip_1h_mm: number | null;
  readonly precip_24h_mm: number | null;
}

type ObsRow = {
  observed_at: number;
  temp_c: number | null;
  wind_kmh: number | null;
  wind_dir: number | null;
  gust_kmh: number | null;
  visibility_km: number | null;
  snow_depth_cm: number | null;
  precip_1h_mm: number | null;
  precip_24h_mm: number | null;
};

const CONDITION_FIELDS = [
  "temp_c",
  "wind_kmh",
  "wind_dir",
  "gust_kmh",
  "visibility_km",
  "snow_depth_cm",
  "precip_1h_mm",
  "precip_24h_mm",
] as const;

/**
 * "Right now in St. John's": each field from the newest report that has it, so
 * the airport's visibility and the climate station's snow depth both show.
 */
export function mergeConditions(
  rows: readonly ObsRow[],
): WeatherConditions | null {
  const newest = rows.toSorted((a, b) => b.observed_at - a.observed_at);
  const head = newest[0];
  if (!head) return null;
  const out: Record<string, number | null> = { observed_at: head.observed_at };
  for (const k of CONDITION_FIELDS)
    out[k] = newest.find((r) => r[k] !== null)?.[k] ?? null;
  return out as unknown as WeatherConditions;
}

// ── Forecast: HRDPS wind and snowfall ───────────────────────────────────

/** The model whose wind and snow we draw: ECCC's 2.5 km High Resolution Deterministic Prediction System. */
export const WIND_SPEED_LAYER = "HRDPS.CONTINENTAL_WSPD";
const WIND_DIR_LAYER = "HRDPS.CONTINENTAL_WD";
export const SNOW_LAYER = "HRDPS.CONTINENTAL.DIAG_SN_PT24H";
const SNOW_STYLE = "Snow-Accum_0to100cm_BlueRed";
/** Coarser than the model, but plenty for particles: about 89 by 65 cells over the island. */
const WIND_RESOLUTION = 0.08;

/** The model's 10 m wind speed (m/s) or direction (degrees, blowing from) over the island, as an ASCII grid. */
export function windGridUrl(kind: "speed" | "direction"): string {
  const [w, s, e, n] = WEATHER_TILE_BOUNDS;
  const q = new URLSearchParams({
    service: "WCS",
    version: "2.0.1",
    request: "GetCoverage",
    coverageId: kind === "speed" ? WIND_SPEED_LAYER : WIND_DIR_LAYER,
    format: "image/x-aaigrid",
    subsettingcrs: "EPSG:4326",
    outputcrs: "EPSG:4326",
  });
  q.append("subset", `Lat(${s},${n})`);
  q.append("subset", `Long(${w},${e})`);
  q.append("resolution", `Lat(${WIND_RESOLUTION})`);
  q.append("resolution", `Long(${WIND_RESOLUTION})`);
  return `${GEOMET}?${q}`;
}

export interface Grid {
  cols: number;
  rows: number;
  west: number;
  south: number;
  dx: number;
  dy: number;
  /** Row by row from the north edge, as the ASCII grid lists them; NaN where there's no data. */
  values: number[];
}

/** An Esri ASCII grid, alone or wrapped in GeoMet's multipart response. */
export function parseAaigrid(body: string): Grid {
  const start = body.search(/^ncols\b/im);
  if (start < 0) throw new Error("No grid in response");
  const lines = body.slice(start).split(/\r?\n/);
  const head: Record<string, number> = {};
  let i = 0;
  for (; i < lines.length; i++) {
    const m = /^([a-z_]+)\s+(-?[\d.eE+-]+)\s*$/i.exec(lines[i]!.trim());
    if (!m) break;
    head[m[1]!.toLowerCase()] = Number(m[2]);
  }
  const cols = head.ncols ?? 0;
  const rows = head.nrows ?? 0;
  const dx = head.dx ?? head.cellsize ?? 0;
  const dy = head.dy ?? head.cellsize ?? 0;
  const west = head.xllcorner ?? head.xllcenter ?? Number.NaN;
  const south = head.yllcorner ?? head.yllcenter ?? Number.NaN;
  const nodata = head.nodata_value;
  if (
    !(cols > 0 && rows > 0 && dx > 0 && dy > 0) ||
    !Number.isFinite(west + south)
  )
    throw new Error("Bad grid header");
  const values: number[] = [];
  for (; i < lines.length && values.length < cols * rows; i++)
    for (const tok of lines[i]!.trim().split(/\s+/)) {
      if (!tok) continue;
      const v = Number(tok);
      values.push(!Number.isFinite(v) || v === nodata ? Number.NaN : v);
    }
  if (values.length < cols * rows) throw new Error("Grid is short of values");
  return {
    cols,
    rows,
    west,
    south,
    dx,
    dy,
    values: values.slice(0, cols * rows),
  };
}

export interface WindField {
  /** The hour this wind is forecast for, from the run in `run`. */
  at: number;
  run: number;
  west: number;
  south: number;
  dx: number;
  dy: number;
  cols: number;
  rows: number;
  /** Eastward and northward wind in m/s, row by row from the north edge, to 0.1; null where unknown. */
  u: (number | null)[];
  v: (number | null)[];
}

const tenth = (n: number) => Math.round(n * 10) / 10;

/** Speed and the direction wind blows from, turned into east and north components. */
export function windField(
  speed: Grid,
  direction: Grid,
  times: { at: number; run: number },
): WindField {
  if (speed.cols !== direction.cols || speed.rows !== direction.rows)
    throw new Error("Wind speed and direction grids differ");
  const u: (number | null)[] = [];
  const v: (number | null)[] = [];
  speed.values.forEach((s, i) => {
    const d = direction.values[i]!;
    if (!Number.isFinite(s) || !Number.isFinite(d)) {
      u.push(null);
      v.push(null);
      return;
    }
    const rad = (d * Math.PI) / 180;
    u.push(tenth(-s * Math.sin(rad)) || 0);
    v.push(tenth(-s * Math.cos(rad)) || 0);
  });
  return {
    ...times,
    west: speed.west,
    south: speed.south,
    dx: speed.dx,
    dy: speed.dy,
    cols: speed.cols,
    rows: speed.rows,
    u,
    v,
  };
}

/** The default `time` and `reference_time` of a GeoMet WMS layer: the hour shown and the run it's from. */
export function parseLayerTimes(
  xml: string,
): { at: number; run: number } | null {
  const dim = (name: string) =>
    Date.parse(
      new RegExp(`<Dimension[^>]*name="${name}"[^>]*default="([^"]+)"`).exec(
        xml,
      )?.[1] ?? "",
    );
  const at = dim("time");
  const run = dim("reference_time");
  return Number.isFinite(at) && Number.isFinite(run) ? { at, run } : null;
}

/** MapLibre raster tile template for the 24-hour snowfall forecast ending at `until`. */
export function snowTileUrl(until: number): string {
  const q = new URLSearchParams({
    service: "WMS",
    version: "1.3.0",
    request: "GetMap",
    layers: SNOW_LAYER,
    styles: SNOW_STYLE,
    crs: "EPSG:3857",
    width: "256",
    height: "256",
    format: "image/png",
    transparent: "true",
    time: new Date(until).toISOString().replace(".000Z", "Z"),
  });
  return `${GEOMET}?${q}&bbox={bbox-epsg-3857}`;
}

export function snowLegendUrl(): string {
  return `${GEOMET}?${new URLSearchParams({
    service: "WMS",
    version: "1.3.0",
    request: "GetLegendGraphic",
    layer: SNOW_LAYER,
    style: SNOW_STYLE,
    format: "image/png",
    sld_version: "1.1.0",
  })}`;
}

export interface WeatherForecast {
  readonly credit: string;
  readonly wind: WindField | null;
  /** Tiles for the 24 hours of snowfall the latest run forecasts, ending at `until`. */
  readonly snow: {
    run: number;
    until: number;
    tiles: string;
    legend: string;
  } | null;
}

/** Wind particle colours by speed, km/h. */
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
