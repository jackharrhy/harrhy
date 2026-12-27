import { type FeedFetch } from "../feeds/fetch.ts";
/**
 * Upstream AVL feeds for Where the Plow and their pure parsers.
 *
 * Every parser maps one vendor payload to `PlowReading`s and skips malformed
 * records instead of failing the whole poll.
 */

type PlowParser =
  | "avl"
  | "aatracking"
  | "hitechmaps"
  | "geotab"
  | "plowtracker";

export interface PlowPublicSource {
  readonly id: string;
  readonly name: string;
  readonly center: [number, number];
  readonly zoom: number;
  readonly minCoverageZoom: number;
  readonly homepage: string | null;
  readonly health: string;
  readonly lastSuccessAt: number | null;
  readonly vehicleCount: number;
  readonly depots: readonly {
    name: string;
    lng: number;
    lat: number;
    radiusM: number;
  }[];
}

export interface PlowLiveVehicleWireRow {
  readonly source_id: string;
  readonly vehicle_id: string;
  readonly description: string;
  readonly vehicle_type: string;
  readonly lng: number;
  readonly lat: number;
  readonly bearing: number | null;
  readonly speed: number | null;
  readonly observed_at: number;
  readonly received_at: number;
}

export interface PlowSourceConfig {
  readonly id: string;
  readonly displayName: string;
  readonly parser: PlowParser;
  /** One URL, or several files merged into one snapshot (Geotab service groups). */
  readonly urls: readonly string[];
  readonly pollIntervalMs: number;
  readonly center: readonly [number, number];
  readonly zoom: number;
  readonly minCoverageZoom: number;
  readonly referer?: string;
  readonly homepage?: string;
  /** Yards where trucks park and usually stop reporting (see `PlowDepot`). */
  readonly depots?: readonly PlowDepot[];
}

/**
 * A yard inferred from the data: trucks drive in and go quiet there. Centres and
 * radii come from where each fleet's 30-minute-plus reporting gaps cluster in the
 * Feb-Dec 2026 history (radius ≈ 1.3× the 90th-percentile distance), e.g. 62% of
 * St. John's silences fall at Blackmarsh Road and 78% of Mount Pearl's at its depot.
 */
export interface PlowDepot {
  readonly id: string;
  readonly name: string;
  readonly lng: number;
  readonly lat: number;
  readonly radiusM: number;
}

export interface PlowReading {
  readonly vehicleId: string;
  readonly description: string;
  readonly vehicleType: string;
  readonly lng: number;
  readonly lat: number;
  readonly bearing: number | null;
  readonly speed: number | null;
  /** Epoch milliseconds (UTC). */
  readonly observedAt: number;
}

const GEOTAB = "https://citizeninsights.geotab.com/urlForFileFromBucket/Canada";
const AATRACKING = "https://gps5.aatracking.com/api/Public/FetchPublicVehicles";
const TORBAY_WS = "public-site-ws-697a2ba5d7cf39115c936fc7";

export const PLOW_SOURCES: readonly PlowSourceConfig[] = [
  {
    id: "st_johns",
    displayName: "St. John's",
    parser: "avl",
    urls: [
      "https://map.stjohns.ca/mapsrv/rest/services/AVL/MapServer/0/query?f=json&outFields=*&outSR=4326&returnGeometry=true&where=1%3D1",
    ],
    pollIntervalMs: 6_000,
    center: [-52.71, 47.56],
    zoom: 12,
    minCoverageZoom: 10,
    referer: "https://map.stjohns.ca/avl/",
    homepage: "https://map.stjohns.ca/avl/",
    depots: [
      {
        id: "blackmarsh",
        name: "Blackmarsh Rd depot",
        lng: -52.73949,
        lat: 47.5473,
        radiusM: 150,
      },
      {
        id: "goulds",
        name: "Goulds depot",
        lng: -52.77179,
        lat: 47.45025,
        radiusM: 100,
      },
      {
        id: "robin_hood_bay",
        name: "Robin Hood Bay yard",
        lng: -52.66019,
        lat: 47.60468,
        radiusM: 90,
      },
    ],
  },
  {
    id: "mt_pearl",
    displayName: "Mount Pearl",
    parser: "aatracking",
    urls: [`${AATRACKING}?companyId=198&lookupMins=60`],
    pollIntervalMs: 30_000,
    center: [-52.81, 47.52],
    zoom: 13,
    minCoverageZoom: 10,
    homepage: "https://gps5.aatracking.com/MountPearl/wintermaintenance.html",
    depots: [
      {
        id: "mt_pearl",
        name: "Mount Pearl depot",
        lng: -52.83558,
        lat: 47.52259,
        radiusM: 110,
      },
    ],
  },
  {
    id: "provincial",
    displayName: "Provincial",
    parser: "aatracking",
    urls: [`${AATRACKING}?companyId=197&lookupMins=60`],
    pollIntervalMs: 30_000,
    center: [-53.5, 48.5],
    zoom: 7,
    minCoverageZoom: 0,
    homepage: "https://gps5.aatracking.com/newfoundland/wintermaintenance.html",
  },
  {
    id: "paradise",
    displayName: "Paradise",
    parser: "hitechmaps",
    urls: ["https://hitechmaps.com/townparadise/db.php"],
    pollIntervalMs: 10_000,
    center: [-52.87, 47.52],
    zoom: 13,
    minCoverageZoom: 10,
    depots: [
      {
        id: "paradise",
        name: "Paradise depot",
        lng: -52.87319,
        lat: 47.52457,
        radiusM: 100,
      },
    ],
  },
  {
    id: "cbs",
    displayName: "Conception Bay South",
    parser: "geotab",
    urls: [
      `${GEOTAB}/equipment-tracker-cbs-lp038h1u-b27A7-vehicle-locations.json`,
    ],
    pollIntervalMs: 15_000,
    center: [-52.98, 47.51],
    zoom: 12,
    minCoverageZoom: 10,
    depots: [
      {
        id: "cbs_west",
        name: "CBS yard (west)",
        lng: -53.01872,
        lat: 47.47665,
        radiusM: 130,
      },
      {
        id: "cbs_east",
        name: "CBS yard (east)",
        lng: -52.95645,
        lat: 47.5191,
        radiusM: 200,
      },
    ],
  },
  {
    id: "corner_brook",
    displayName: "Corner Brook",
    parser: "geotab",
    urls: [
      `${GEOTAB}/cornerbrook-lcp39xlh-b2795-vehicle-locations.json`,
      `${GEOTAB}/cornerbrook-lcp39xlh-b2794-vehicle-locations.json`,
    ],
    pollIntervalMs: 15_000,
    center: [-57.95, 48.95],
    zoom: 12,
    minCoverageZoom: 10,
  },
  {
    id: "torbay",
    displayName: "Torbay",
    parser: "plowtracker",
    urls: [
      `https://gs-ca-lb.connectanywhere.co/geoserver/${TORBAY_WS}/wms?service=WMS&version=1.1.1&request=GetMap&layers=${TORBAY_WS}:vehicle_positions&styles=&srs=EPSG:4326&bbox=-52.87,47.58,-52.62,47.74&width=512&height=512&format=application/vnd.google-earth.kml%2Bxml&format_options=kmscore:100`,
    ],
    pollIntervalMs: 60_000,
    center: [-52.735, 47.658],
    zoom: 13,
    minCoverageZoom: 10,
  },
];

/** Distance in metres (equirectangular; plenty accurate at yard scale). */
function metresBetween(
  lng1: number,
  lat1: number,
  lng2: number,
  lat2: number,
): number {
  const rad = Math.PI / 180;
  const x = (lng2 - lng1) * rad * Math.cos(((lat1 + lat2) / 2) * rad);
  const y = (lat2 - lat1) * rad;
  return Math.hypot(x, y) * 6_371_000;
}

/** The depot a point sits in for this source, if any. */
export function depotAt(
  source: PlowSourceConfig | undefined,
  lng: number,
  lat: number,
): PlowDepot | null {
  for (const d of source?.depots ?? []) {
    if (metresBetween(lng, lat, d.lng, d.lat) <= d.radiusM) return d;
  }
  return null;
}

export function getPlowSource(id: string): PlowSourceConfig | undefined {
  return PLOW_SOURCES.find((s) => s.id === id);
}

// ── Shared helpers ─────────────────────────────────────────────────────

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function toNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

function toText(value: unknown): string {
  return typeof value === "string"
    ? value
    : value === null || value === undefined
      ? ""
      : String(value);
}

/** Feed type names mapped to ours; own keys only, so "constructor" stays a string. */
function vehicleTypeFor(types: Record<string, string>, raw: string): string {
  return Object.hasOwn(types, raw) ? types[raw]! : raw || "Unknown";
}

function validCoord(lng: number | null, lat: number | null): boolean {
  return (
    lng !== null &&
    lat !== null &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180 &&
    !(lng === 0 && lat === 0)
  );
}

// ── St. John's (ArcGIS AVL) ────────────────────────────────────────────

/** The AVL feed encodes Newfoundland Standard Time (UTC-3:30) as if it were UTC. */
const NST_CORRECTION_MS = (3 * 60 + 30) * 60 * 1000;

export function parseAvl(data: unknown): PlowReading[] {
  const features = asRecord(data)?.features;
  if (!Array.isArray(features)) return [];
  const out: PlowReading[] = [];
  for (const raw of features) {
    const feature = asRecord(raw);
    const attrs = asRecord(feature?.attributes);
    const geom = asRecord(feature?.geometry);
    const id = toNumber(attrs?.OBJECTID);
    const ts = toNumber(attrs?.LocationDateTime);
    const lng = toNumber(geom?.x);
    const lat = toNumber(geom?.y);
    if (id === null || ts === null || !validCoord(lng, lat)) continue;
    const type = toText(attrs?.VehicleType);
    out.push({
      vehicleId: String(id),
      description: type,
      vehicleType: type,
      lng: lng!,
      lat: lat!,
      bearing: toNumber(attrs?.Bearing) ?? 0,
      speed: null,
      observedAt: ts + NST_CORRECTION_MS,
    });
  }
  return out;
}

// ── Mount Pearl / Provincial (AATracking) ──────────────────────────────

const AATRACKING_TYPES: Record<string, string> = {
  HEAVY_TYPE: "LOADER",
  TRUCK_TYPE: "SA PLOW TRUCK",
};

/** Accepts both the legacy UPPER_SNAKE and the Dec 2026 camelCase payloads. */
function pick(item: Record<string, unknown>, legacy: string, current: string) {
  return item[current] ?? item[legacy];
}

function parseIsoMs(value: unknown): number | null {
  if (typeof value !== "string" || !value) return null;
  const hasZone = /(?:Z|[+-]\d\d:?\d\d)$/.test(value);
  const ms = Date.parse(hasZone ? value : `${value}Z`);
  return Number.isFinite(ms) ? ms : null;
}

export function parseAatracking(
  data: unknown,
  collectedAt: number,
): PlowReading[] {
  if (!Array.isArray(data)) return [];
  const out: PlowReading[] = [];
  for (const raw of data) {
    const item = asRecord(raw);
    if (!item) continue;
    const id = toNumber(pick(item, "VEH_ID", "vehId"));
    const lat = toNumber(pick(item, "VEH_EVENT_LATITUDE", "vehEventLatitude"));
    const lng = toNumber(
      pick(item, "VEH_EVENT_LONGITUDE", "vehEventLongitude"),
    );
    if (id === null || !validCoord(lng, lat)) continue;
    const name = toText(pick(item, "VEH_NAME", "vehName"));
    const looType = toText(pick(item, "LOO_TYPE", "looType"));
    const looDescription = toText(
      pick(item, "LOO_DESCRIPTION", "looDescription"),
    );
    const heading = toNumber(
      pick(item, "VEH_EVENT_HEADING", "vehEventHeading"),
    );
    out.push({
      vehicleId: String(id),
      description: looDescription ? `${name} (${looDescription})` : name,
      vehicleType: vehicleTypeFor(AATRACKING_TYPES, looType),
      lng: lng!,
      lat: lat!,
      bearing: heading === null ? 0 : Math.trunc(heading),
      speed: null,
      observedAt:
        parseIsoMs(pick(item, "VEH_EVENT_DATETIME", "vehEventDateTime")) ??
        collectedAt,
    });
  }
  return out;
}

// ── Paradise (HitechMaps) ──────────────────────────────────────────────

const HITECHMAPS_TYPES: Record<string, string> = {
  Plows: "SA PLOW TRUCK",
  Loaders: "LOADER",
};

/** `YYYY-MM-DD HH:MM:SS`, reported in UTC (verified against wall clock, Dec 2026). */
function parseHitechmapsTime(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(value);
  if (!m) return null;
  const [, y, mo, d, h, mi, s] = m.map(Number);
  return Date.UTC(y!, mo! - 1, d!, h!, mi!, s!);
}

export function parseHitechmaps(
  data: unknown,
  collectedAt: number,
): PlowReading[] {
  if (!Array.isArray(data)) return [];
  const out: PlowReading[] = [];
  for (const raw of data) {
    const item = asRecord(raw);
    const vid = item ? toText(item.VID) : "";
    if (!item || !vid) continue;
    const lat = toNumber(item.Latitude);
    const lng = toNumber(item.longitude);
    if (!validCoord(lng, lat)) continue;
    const bearing = toNumber(item.Bearing);
    const truckType = toText(item.TruckType);
    out.push({
      vehicleId: vid,
      description: toText(item.DeviceName),
      vehicleType: vehicleTypeFor(HITECHMAPS_TYPES, truckType),
      lng: lng!,
      lat: lat!,
      bearing: bearing !== null && bearing >= 0 ? Math.trunc(bearing) : 0,
      speed: toNumber(item.Speed) ?? 0,
      observedAt: parseHitechmapsTime(item.DateTime) ?? collectedAt,
    });
  }
  return out;
}

// ── CBS / Corner Brook (Geotab Citizen Insights) ───────────────────────

/** `{ vehicleId: [lng, lat] }` with no names, times, speed, or heading. */
export function parseGeotab(data: unknown, collectedAt: number): PlowReading[] {
  const record = asRecord(data);
  if (!record) return [];
  const out: PlowReading[] = [];
  for (const [vehicleId, coords] of Object.entries(record)) {
    if (!Array.isArray(coords) || coords.length < 2) continue;
    const lng = toNumber(coords[0]);
    const lat = toNumber(coords[1]);
    if (!validCoord(lng, lat)) continue;
    out.push({
      vehicleId,
      description: vehicleId,
      vehicleType: "SA PLOW TRUCK",
      lng: lng!,
      lat: lat!,
      bearing: 0,
      speed: null,
      observedAt: collectedAt,
    });
  }
  return out;
}

// ── Torbay (Skyhawk PlowTracker GeoServer KML) ─────────────────────────

const PLACEMARK_RE = /<Placemark\b[^>]*>([\s\S]*?)<\/Placemark>/g;
const DESCRIPTION_RE = /<description>([\s\S]*?)<\/description>/;
const COORDINATES_RE = /<coordinates>([\s\S]*?)<\/coordinates>/;
const KML_ATTR_RE =
  /atr-name">([^<]+)<\/span>:<\/strong>\s*<span class="atr-value">([^<]*)<\/span>/g;

function decodeXmlText(value: string): string {
  const cdata = /^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/.exec(value);
  if (cdata) return cdata[1]!;
  return value
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&amp;", "&");
}

/** Each Placemark's description is an HTML attribute list (`asset_id`, `heading`, ...). */
export function parsePlowtrackerKml(
  kml: string,
  collectedAt: number,
): PlowReading[] {
  const out: PlowReading[] = [];
  for (const match of kml.matchAll(PLACEMARK_RE)) {
    const body = match[1]!;
    const description = decodeXmlText(DESCRIPTION_RE.exec(body)?.[1] ?? "");
    const attrs = new Map<string, string>();
    for (const [, key, value] of description.matchAll(KML_ATTR_RE)) {
      attrs.set(key!.trim(), value!.trim());
    }
    const vehicleId = attrs.get("asset_id");
    const coords = COORDINATES_RE.exec(body)?.[1]?.trim().split(",");
    if (!vehicleId || !coords) continue;
    const lng = toNumber(coords[0]);
    const lat = toNumber(coords[1]);
    if (!validCoord(lng, lat)) continue;
    const heading = toNumber(attrs.get("heading"));
    out.push({
      vehicleId,
      description: `Torbay ${vehicleId.slice(-4)}`,
      vehicleType: "SA PLOW TRUCK",
      lng: lng!,
      lat: lat!,
      bearing: heading === null ? 0 : ((Math.trunc(heading) % 360) + 360) % 360,
      speed: null,
      observedAt: collectedAt,
    });
  }
  return out;
}

// ── Fetching ───────────────────────────────────────────────────────────

const GEOTAB_SIGNED_HOST = "storage.googleapis.com";
const USER_AGENT = "where-the-plow (+https://plow.harrhy.xyz)";

async function getOk(
  fetchFn: FeedFetch,
  url: string,
  headers: HeadersInit,
  timeoutMs: number,
) {
  const res = await fetchFn(url, {
    headers,
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    throw new Error(`${new URL(url).host} responded ${res.status}`);
  }
  return res;
}

/** Fetches and parses one poll's worth of readings for a source. */
export async function fetchPlowReadings(
  source: PlowSourceConfig,
  fetchFn: FeedFetch,
  collectedAt: number,
): Promise<PlowReading[]> {
  const headers: Record<string, string> = { "User-Agent": USER_AGENT };
  if (source.referer) headers.Referer = source.referer;

  switch (source.parser) {
    case "geotab": {
      const merged: Record<string, unknown> = {};
      for (const url of source.urls) {
        const pointer = (await (
          await getOk(fetchFn, url, headers, 10_000)
        ).json()) as {
          url?: unknown;
        };
        const signed =
          typeof pointer.url === "string" ? new URL(pointer.url) : null;
        if (
          !signed ||
          signed.protocol !== "https:" ||
          signed.hostname !== GEOTAB_SIGNED_HOST
        ) {
          throw new Error("Geotab returned an unexpected signed URL");
        }
        Object.assign(
          merged,
          await (await getOk(fetchFn, signed.href, headers, 10_000)).json(),
        );
      }
      return parseGeotab(merged, collectedAt);
    }
    case "plowtracker": {
      const res = await getOk(fetchFn, source.urls[0]!, headers, 20_000);
      return parsePlowtrackerKml(await res.text(), collectedAt);
    }
    case "avl":
      return parseAvl(
        await (await getOk(fetchFn, source.urls[0]!, headers, 10_000)).json(),
      );
    case "aatracking":
      return parseAatracking(
        await (await getOk(fetchFn, source.urls[0]!, headers, 10_000)).json(),
        collectedAt,
      );
    case "hitechmaps":
      return parseHitechmaps(
        await (await getOk(fetchFn, source.urls[0]!, headers, 10_000)).json(),
        collectedAt,
      );
  }
}
