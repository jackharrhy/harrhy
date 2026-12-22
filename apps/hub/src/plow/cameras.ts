/**
 * Highway cameras (511 NL / gov.nl.ca) and NTV webcams for Where the Plow.
 *
 * 511's developer API lists every provincial camera in one call when
 * `NL511_API_KEY` is set; without it we fall back to the public map endpoints. Images are Government of NL copyright, usable by the public with
 * credit (gov.nl.ca/disclaimer), except contractor-run "AMEC" sites, which we show
 * live but never archive. NTV publishes HLS streams only; they play live and are
 * not archived.
 */

import type { PlowFetch } from "./sources.ts";

export const NL511_ORIGIN = "https://511nl.ca";
export const NTV_FEED_URL = "https://ntvplus.ca/webcams?_data=routes%2F%24";
export const CAMERA_CREDIT = "Government of Newfoundland and Labrador";

type CameraProvider = "gov_nl" | "ntv";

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
  const items = (data as Nl511Icons)?.item2;
  if (!Array.isArray(items)) return [];
  return items.flatMap((it) => {
    const [lat, lng] = it.location ?? [];
    return it.itemId && Number.isFinite(lat) && Number.isFinite(lng)
      ? [{ siteId: it.itemId, lat: lat!, lng: lng! }]
      : [];
  });
}

/** One `CameraRecord` per enabled image at a 511 site. */
export function parse511Detail(
  data: unknown,
  at: { lat: number; lng: number },
): CameraRecord[] {
  const d = data as Nl511Detail;
  if (!d || typeof d.id !== "number" || !d.location) return [];
  const images = (d.images ?? []).filter(
    (img) => img.id && img.imageUrl && !img.disabled && !img.blocked,
  );
  return images.map((img) => ({
    cameraId: images.length === 1 ? `nl511:${d.id}` : `nl511:${d.id}:${img.id}`,
    provider: "gov_nl" as const,
    name: d.location!.trim(),
    roadway: d.roadway?.trim() || null,
    viewNote: img.description?.trim() || null,
    lng: at.lng,
    lat: at.lat,
    imageUrl: new URL(img.imageUrl!, NL511_ORIGIN).toString(),
    feedUrl: null,
    archive: !isContractorSite(d.location!),
  }));
}

/** 511's developer API (needs a key): `GET /api/v2/get/cameras`. */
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
  if (!Array.isArray(data)) return [];
  return (data as Nl511ApiCamera[]).flatMap((c) => {
    const name = c.Location?.replace(/\s+/g, " ").trim();
    if (
      typeof c.Id !== "number" ||
      !name ||
      !Number.isFinite(c.Latitude) ||
      !Number.isFinite(c.Longitude)
    )
      return [];
    const views = (c.Views ?? []).filter(
      (v) =>
        v.Id &&
        v.Status === "Enabled" &&
        URL.canParse(v.Url ?? "") &&
        new URL(v.Url!).origin === NL511_ORIGIN,
    );
    const facing =
      c.Direction && c.Direction !== "Unknown" ? `Facing ${c.Direction}` : null;
    return views.map((v) => ({
      cameraId: views.length === 1 ? `nl511:${c.Id}` : `nl511:${c.Id}:${v.Id}`,
      provider: "gov_nl" as const,
      name,
      roadway: c.Roadway?.trim() || null,
      viewNote: v.Description?.trim() || facing,
      lng: c.Longitude!,
      lat: c.Latitude!,
      imageUrl: v.Url!,
      feedUrl: null,
      archive: !isContractorSite(name),
    }));
  });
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
  const entries = feeds?.[0]?.feed?.entry;
  if (!Array.isArray(entries)) return [];
  return entries.flatMap((raw) => {
    const e = raw as { title?: string; link?: { href?: string } };
    const place = e.title ? NTV_PLACES[e.title] : undefined;
    const href = e.link?.href;
    if (!place || !href || !href.startsWith("https://")) return [];
    return [
      {
        cameraId: `ntv:${place.slug}`,
        provider: "ntv" as const,
        name: `NTV · ${e.title!}`,
        roadway: null,
        viewNote: place.approximate ? "Location approximate" : null,
        lng: place.lng,
        lat: place.lat,
        imageUrl: null,
        feedUrl: href,
        archive: false,
      },
    ];
  });
}

/** Resolves an NTV feed link to its live HLS playlist. */
export async function resolveNtvStream(
  feedUrl: string,
  fetchFn: PlowFetch,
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
/** Quiet cameras keep one frame per this interval; frames with plows are always kept. */
const ARCHIVE_INTERVAL_MS = 15 * 60_000;
/** Quiet frames older than this thin out to one per hour. */
const ARCHIVE_THIN_AFTER_MS = 7 * 86_400_000;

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

/** Store this frame? Always with a plow in view, otherwise at most every 15 minutes. */
export function shouldArchiveFrame(
  lastFrameAt: number | null,
  now: number,
  plowsInView: number,
): boolean {
  return (
    plowsInView > 0 ||
    lastFrameAt === null ||
    now - lastFrameAt >= ARCHIVE_INTERVAL_MS
  );
}

/** After a week, keep plow frames and the first frame of each hour; prune the rest. */
export function isPrunableFrame(
  frame: { captured_at: number; plow_count: number },
  now: number,
): boolean {
  return (
    frame.plow_count === 0 &&
    now - frame.captured_at > ARCHIVE_THIN_AFTER_MS &&
    frame.captured_at % 3_600_000 >= ARCHIVE_INTERVAL_MS
  );
}

export function frameKey(cameraId: string, capturedAt: number): string {
  const iso = new Date(capturedAt).toISOString();
  return `plow/cameras/${cameraId.replaceAll(":", "_")}/${iso.slice(0, 10)}/${iso.slice(11, 19).replaceAll(":", "")}.jpg`;
}
