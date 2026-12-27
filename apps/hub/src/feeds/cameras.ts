import { type FeedFetch } from "./fetch.ts";
/**
 * Highway cameras (511 NL / gov.nl.ca), City of St. John's road cameras and NTV webcams for Where the Plow.
 *
 * 511's developer API lists every provincial camera in one call when
 * `NL511_API_KEY` is set; without it we fall back to the public map endpoints.
 * Images are Government of NL copyright, usable by the public with credit
 * (gov.nl.ca/disclaimer), except contractor-run "AMEC" sites, which we show live
 * but never archive. NTV publishes HLS streams; we play them live and archive
 * periodic H.264 Annex B IDR keyframes extracted directly from the MPEG-TS stream.
 */

export const NL511_ORIGIN = "https://511nl.ca";
export const NTV_FEED_URL = "https://ntvplus.ca/webcams?_data=routes%2F%24";
export const CAMERA_CREDIT = "Government of Newfoundland and Labrador";

type CameraProvider = "gov_nl" | "ntv" | "city";

const CAMERA_CREDITS: Record<CameraProvider, string> = {
  gov_nl: CAMERA_CREDIT,
  ntv: "NTV",
  city: "City of St. John's",
};

export const cameraCredit = (provider: string): string =>
  CAMERA_CREDITS[provider as CameraProvider] ?? CAMERA_CREDIT;

export interface CameraRecord {
  readonly cameraId: string;
  readonly provider: CameraProvider;
  readonly name: string;
  readonly roadway: string | null;
  readonly viewNote: string | null;
  readonly lng: number;
  readonly lat: number;
  readonly imageUrl: string | null;
  readonly feedUrl: string | null;
  readonly archive: boolean;
}

/** gov.nl.ca sites run by a contractor (slug suffix `-amec`); live only. */
const CONTRACTOR_SITES = [
  "badger",
  "bay roberts",
  "birchy narrows",
  "cache river",
  "harbour breton",
  "lewisporte",
  "lumsden",
  "port au port",
  "port saunders",
  "ranger lake",
];

export function isContractorSite(name: string): boolean {
  const n = name.toLowerCase().replace(/['.-]/g, " ").replace(/\s+/g, " ");
  return CONTRACTOR_SITES.some((site) => n.startsWith(site));
}

// ── 511 NL ──────────────────────────────────────────────────────────────

// Upstream JSON is untrusted: non-object rows are dropped, non-text fields read as empty.
const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const rows = <T>(data: unknown): T[] =>
  Array.isArray(data)
    ? data.filter((row): row is T => typeof row === "object" && row !== null)
    : [];

const isId = (v: unknown): v is number =>
  Number.isSafeInteger(v) && Number(v) > 0;

/** An image URL on 511's own origin, resolving relative paths; null for anything else. */
function nl511Url(raw: unknown): string | null {
  if (typeof raw !== "string" || !URL.canParse(raw, NL511_ORIGIN)) return null;
  const url = new URL(raw, NL511_ORIGIN);
  return url.origin === NL511_ORIGIN ? url.toString() : null;
}

interface Nl511Icons {
  item2?: { itemId?: string; location?: [number, number] }[];
}

interface Nl511Detail {
  id?: number;
  location?: string;
  roadway?: string;
  source?: string;
  images?: {
    id?: number;
    description?: string;
    imageUrl?: string;
    disabled?: boolean;
    blocked?: boolean;
  }[];
}

export function parse511Icons(
  data: unknown,
): { siteId: string; lat: number; lng: number }[] {
  const items = rows<NonNullable<Nl511Icons["item2"]>[number]>(
    (data as Nl511Icons | null)?.item2,
  );
  return items.flatMap((it) => {
    const [lat, lng] = Array.isArray(it.location) ? it.location : [];
    return typeof it.itemId === "string" &&
      it.itemId &&
      Number.isFinite(lat) &&
      Number.isFinite(lng)
      ? [{ siteId: it.itemId, lat: lat!, lng: lng! }]
      : [];
  });
}

/** One `CameraRecord` per enabled image at a 511 site. */
export function parse511Detail(
  data: unknown,
  at: { lat: number; lng: number },
): CameraRecord[] {
  const d = data as Nl511Detail | null;
  const name = text(d?.location);
  if (!d || !isId(d.id) || !name) return [];
  const images = rows<NonNullable<Nl511Detail["images"]>[number]>(
    d.images,
  ).flatMap((img) => {
    const imageUrl = nl511Url(img.imageUrl);
    return isId(img.id) && imageUrl && !img.disabled && !img.blocked
      ? [{ id: img.id!, imageUrl, note: text(img.description) || null }]
      : [];
  });
  return images.map((img) => ({
    cameraId: images.length === 1 ? `nl511:${d.id}` : `nl511:${d.id}:${img.id}`,
    provider: "gov_nl" as const,
    name,
    roadway: text(d.roadway) || null,
    viewNote: img.note,
    lng: at.lng,
    lat: at.lat,
    imageUrl: img.imageUrl,
    feedUrl: null,
    archive: !isContractorSite(name),
  }));
}

/** 511's developer API (needs a key), e.g. `GET /api/v2/get/cameras`. The URL carries the key: never log it. */
export function nl511ApiUrl(resource: string, key: string): string {
  const url = new URL(`/api/v2/get/${resource}`, NL511_ORIGIN);
  url.searchParams.set("key", key);
  url.searchParams.set("format", "json");
  return url.toString();
}

interface Nl511ApiCamera {
  Id?: number;
  Location?: string;
  Roadway?: string;
  Direction?: string;
  Latitude?: number;
  Longitude?: number;
  Views?: {
    Id?: number;
    Url?: string;
    Status?: string;
    Description?: string;
  }[];
}

/**
 * Every camera from the developer API in one call. Ids match the public map's
 * (`nl511:{site}`), so archived frames carry over. The API has no per-view
 * notes, so `viewNote` is only set when it says which way the camera faces.
 */
export function parse511ApiCameras(data: unknown): CameraRecord[] {
  return rows<Nl511ApiCamera>(data).flatMap((c) => {
    const name = text(c.Location).replace(/\s+/g, " ");
    if (
      !isId(c.Id) ||
      !name ||
      !Number.isFinite(c.Latitude) ||
      !Number.isFinite(c.Longitude)
    )
      return [];
    const views = rows<NonNullable<Nl511ApiCamera["Views"]>[number]>(
      c.Views,
    ).flatMap((v) => {
      // The API lists absolute URLs; anything relative or off 511 is dropped.
      const url = URL.canParse(v.Url ?? "") ? nl511Url(v.Url) : null;
      return isId(v.Id) && v.Status === "Enabled" && url
        ? [{ id: v.Id!, url, note: text(v.Description) }]
        : [];
    });
    const direction = text(c.Direction);
    const facing =
      direction && direction !== "Unknown" ? `Facing ${direction}` : null;
    return views.map((v) => ({
      cameraId: views.length === 1 ? `nl511:${c.Id}` : `nl511:${c.Id}:${v.id}`,
      provider: "gov_nl" as const,
      name,
      roadway: text(c.Roadway) || null,
      viewNote: v.note || facing,
      lng: c.Longitude!,
      lat: c.Latitude!,
      imageUrl: v.url,
      feedUrl: null,
      archive: !isContractorSite(name),
    }));
  });
}

// ── City of St. John's ──────────────────────────────────────────────────

const NIMBUS = "https://nimbus-clients-public-stj.s3.amazonaws.com/images";

/**
 * The city's road cameras (apps.stjohns.ca/accessstjohns/WebCameras.aspx). The
 * page gives only names; each place was worked out from the view.
 */
const CITY_CAMERAS: readonly (Omit<
  CameraRecord,
  "provider" | "feedUrl" | "archive" | "viewNote"
> & { approximate?: true; archive?: false })[] = [
  // From the Harbour Arterial, looking east along New Gower to City Hall and downtown.
  {
    cameraId: "city:new-gower",
    name: "New Gower St",
    roadway: "New Gower St",
    lng: -52.7175,
    lat: 47.5584,
    imageUrl: "https://apps.stjohns.ca/Camera/images/NewGower/NewGower.jpg",
    approximate: true,
  },
  // The landfill gate, where trucks queue. A 4K frame of a yard: live only.
  {
    cameraId: "city:robin-hood-bay",
    name: "Robin Hood Bay",
    roadway: "Robin Hood Bay Rd",
    lng: -52.6615,
    lat: 47.6047,
    imageUrl: "https://apps.stjohns.ca/Camera/images/RHB/RHB_RDO.jpg",
    approximate: true,
    archive: false,
  },
  {
    cameraId: "city:shea-heights",
    name: "Shea Heights",
    roadway: "Blackhead Rd",
    lng: -52.7065,
    lat: 47.5468,
    imageUrl: `${NIMBUS}/RNLSH.jpg`,
    approximate: true,
  },
  {
    cameraId: "city:middle-pond",
    name: "Middle Pond",
    roadway: null,
    lng: -52.7705,
    lat: 47.5825,
    imageUrl: `${NIMBUS}/RNLMP1.jpg`,
    approximate: true,
  },
  // Four divided lanes beside the lake: the Outer Ring Road.
  {
    cameraId: "city:windsor-lake",
    name: "Windsor Lake",
    roadway: "Outer Ring Rd",
    lng: -52.7955,
    lat: 47.5888,
    imageUrl: `${NIMBUS}/RNLWL4.jpg`,
    approximate: true,
  },
  {
    cameraId: "city:thorburn-road",
    name: "Thorburn Rd",
    roadway: "Thorburn Rd",
    lng: -52.8116,
    lat: 47.5668,
    imageUrl: `${NIMBUS}/RNLTH.jpg`,
    approximate: true,
  },
  {
    cameraId: "city:kenmount-road",
    name: "Kenmount Rd",
    roadway: "Kenmount Rd",
    lng: -52.795,
    lat: 47.5357,
    imageUrl: `${NIMBUS}/RNLKM1.jpg`,
    approximate: true,
  },
];

export function cityCameras(): CameraRecord[] {
  return CITY_CAMERAS.map(({ approximate, archive, ...c }) => ({
    ...c,
    provider: "city" as const,
    viewNote: approximate ? "Location approximate" : null,
    feedUrl: null,
    archive: archive ?? true,
  }));
}

// ── NTV ─────────────────────────────────────────────────────────────────

/**
 * NTV doesn't publish where its cameras are. Each place below was worked out
 * from the view itself; `approximate` marks the ones still only roughly placed.
 */
interface NtvPlace {
  readonly slug: string;
  readonly lng: number;
  readonly lat: number;
  readonly approximate?: true;
}

const NTV_PLACES: Record<string, NtvPlace> = {
  // On the old Battery Hotel (now MUN's Signal Hill Campus), looking over the harbour.
  "St. John's - Harbour": { slug: "harbour", lng: -52.6942, lat: 47.5716 },
  "St. John's - Admiral's Green": {
    slug: "admirals-green",
    lng: -52.7404,
    lat: 47.5893,
    approximate: true,
  },
  "St. John's - Downtown": {
    slug: "downtown",
    lng: -52.7106,
    lat: 47.5638,
    approximate: true,
  },
  "St. John's - George Street": {
    slug: "george-street",
    lng: -52.7071,
    lat: 47.5652,
    approximate: true,
  },
  // North shore, looking south across the lake to the regatta boathouse and timing
  // tower (Cabot Tower is on the skyline to the left).
  "St. John's - Quidi Vidi Lake": {
    slug: "quidi-vidi",
    lng: -52.6984,
    lat: 47.5801,
  },
  // NTV's own studio, 446 Logy Bay Road.
  "St. John's - Logy Bay Road": {
    slug: "logy-bay-road",
    lng: -52.6888,
    lat: 47.6079,
  },
  // Above the Confederation Drive Ultramar, looking west over the city to the
  // hospital and the mill.
  "Corner Brook": { slug: "corner-brook", lng: -57.9165, lat: 48.9444 },
  // High Street, facing BMO and the town hall's cupola.
  "Grand Falls-Windsor": {
    slug: "grand-falls-windsor",
    lng: -55.66,
    lat: 48.9278,
  },
  "Port de Grave": {
    slug: "port-de-grave",
    lng: -53.2151,
    lat: 47.5903,
    approximate: true,
  },
  // By the Bell Island ferry terminal.
  "Portugal Cove-St. Philips": {
    slug: "portugal-cove",
    lng: -52.8564,
    lat: 47.6266,
    approximate: true,
  },
};

export function parseNtvFeed(data: unknown): CameraRecord[] {
  const feeds = (
    data as { serverLoadedFeeds?: { feed?: { entry?: unknown[] } }[] }
  )?.serverLoadedFeeds;
  const feed = Array.isArray(feeds) ? feeds[0] : undefined;
  return rows<{ title?: unknown; link?: { href?: unknown } | null }>(
    feed?.feed?.entry,
  ).flatMap((e) => {
    const title = text(e.title);
    const place = Object.hasOwn(NTV_PLACES, title) ? NTV_PLACES[title] : null;
    const href = e.link?.href;
    if (!place || typeof href !== "string" || !href.startsWith("https://"))
      return [];
    return [
      {
        cameraId: `ntv:${place.slug}`,
        provider: "ntv" as const,
        name: `NTV · ${title}`,
        roadway: null,
        viewNote: place.approximate ? "Location approximate" : null,
        lng: place.lng,
        lat: place.lat,
        imageUrl: null,
        feedUrl: href,
        archive: true,
      },
    ];
  });
}

/** Resolves an NTV feed link to its live HLS playlist. */
export async function resolveNtvStream(
  feedUrl: string,
  fetchFn: FeedFetch,
): Promise<string> {
  const res = await fetchFn(feedUrl, { signal: AbortSignal.timeout(8_000) });
  if (!res.ok) throw new Error(`NTV feed responded ${res.status}`);
  const src = (
    (await res.json()) as { entry?: { content?: { src?: string } }[] }
  ).entry?.[0]?.content?.src;
  if (!src || !src.startsWith("https://") || !src.includes(".m3u8"))
    throw new Error("NTV feed has no HLS stream");
  return src;
}

// ── Sightings & retention ───────────────────────────────────────────────

/** A plow this close to a camera is probably in (or about to be in) the shot. */
const SIGHTING_RADIUS_M = 300;
/** Ignore live positions older than this when deciding who is near a camera. */
const SIGHTING_MAX_AGE_MS = 10 * 60_000;
/** Quiet cameras (511 NL, City, and NTV) keep one frame every 5 min; frames with plows are always kept. */
export const ARCHIVE_INTERVAL_MS = 5 * 60_000;
/** Quiet frames older than this thin out to one per `ARCHIVE_THIN_INTERVAL_MS` (30 min). */
export const ARCHIVE_THIN_AFTER_MS = 7 * 86_400_000;
/** Long-term thinned cadence for quiet frames older than 7 days (48 frames/day). */
export const ARCHIVE_THIN_INTERVAL_MS = 30 * 60_000;
/** Local Newfoundland timezone for daily coverage calendars and timestamps. */
export const CAMERA_TIMEZONE = "America/St_Johns";

const LOCAL_DAY_FMT = new Intl.DateTimeFormat("en-CA", {
  timeZone: CAMERA_TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** Returns the local `YYYY-MM-DD` calendar day in `America/St_Johns`. */
export function cameraLocalDay(epochMs: number): string {
  return LOCAL_DAY_FMT.format(new Date(epochMs));
}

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

export interface LiveVehicleLike {
  readonly source_id: string;
  readonly vehicle_id: string;
  readonly description: string;
  readonly vehicle_type: string;
  readonly lng: number;
  readonly lat: number;
  readonly observed_at: number;
  readonly depot?: string | null;
}

export interface CameraSighting {
  readonly sourceId: string;
  readonly vehicleId: string;
  readonly description: string;
  readonly vehicleType: string;
  readonly distanceM: number;
}

/** Fresh, on-the-road vehicles within `SIGHTING_RADIUS_M` of a camera, nearest first. */
export function plowsNearCamera(
  camera: { lng: number; lat: number },
  live: readonly LiveVehicleLike[],
  now: number,
): CameraSighting[] {
  return live
    .filter((v) => !v.depot && now - v.observed_at <= SIGHTING_MAX_AGE_MS)
    .map((v) => ({ v, d: metresBetween(camera.lng, camera.lat, v.lng, v.lat) }))
    .filter((x) => x.d <= SIGHTING_RADIUS_M)
    .toSorted((a, b) => a.d - b.d)
    .map(({ v, d }) => ({
      sourceId: v.source_id,
      vehicleId: v.vehicle_id,
      description: v.description,
      vehicleType: v.vehicle_type,
      distanceM: Math.round(d),
    }));
}

/** Store this frame? Always with a plow in view, otherwise at most once per `intervalMs`. */
export function shouldArchiveFrame(
  lastFrameAt: number | null,
  now: number,
  plowsInView: number,
  intervalMs = ARCHIVE_INTERVAL_MS,
): boolean {
  return (
    plowsInView > 0 || lastFrameAt === null || now - lastFrameAt >= intervalMs
  );
}

export function frameKey(
  cameraId: string,
  capturedAt: number,
  ext: "jpg" | "h264" = "jpg",
): string {
  const iso = new Date(capturedAt).toISOString();
  return `plow/cameras/${cameraId.replaceAll(":", "_")}/${iso.slice(0, 10)}/${iso.slice(11, 19).replaceAll(":", "")}.${ext}`;
}
