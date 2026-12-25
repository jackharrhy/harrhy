/**
 * Provincial winter road conditions and road events from 511 NL's developer API
 * (needs `NL511_API_KEY`). Government of Newfoundland and Labrador data, credited
 * wherever it is shown.
 */

import { FEED_USER_AGENT, type FeedFetch } from "../feeds/fetch.ts";
import { nl511ApiUrl } from "../feeds/cameras.ts";

export const ROADS_CREDIT = "511 NL · Government of Newfoundland and Labrador";
/** 511 throttles keys; one upstream call per resource per this long is plenty. */
const ROADS_TTL_MS = 5 * 60_000;
/** After a failed refresh, wait this long before asking 511 again. */
const ROADS_RETRY_MS = 60_000;

/** Map colour buckets, mildest first. */
export type RoadLevel = "bare" | "partly" | "covered";

/** Legend and map colours: one purple ramp, lighter for less snow, so roads never read as a vehicle type. */
export const ROAD_LEVELS: readonly {
  key: RoadLevel;
  label: string;
  color: string;
}[] = [
  { key: "bare", label: "Bare", color: "#d8b4fe" },
  { key: "partly", label: "Partly snow covered", color: "#a855f7" },
  { key: "covered", label: "Snow covered", color: "#6b21a8" },
];

export function roadLevel(condition: string): RoadLevel {
  const c = condition.toLowerCase();
  if (c.startsWith("bare")) return "bare";
  if (c.startsWith("partly")) return "partly";
  return "covered";
}

/** Google encoded polyline (precision 5) to `[lng, lat]` pairs. */
export function decodePolyline(encoded: string): [number, number][] {
  const out: [number, number][] = [];
  let i = 0;
  let lat = 0;
  let lng = 0;
  const next = () => {
    let shift = 0;
    let result = 0;
    let b: number;
    do {
      if (i >= encoded.length) throw new Error("truncated polyline");
      b = encoded.charCodeAt(i++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (i < encoded.length) {
    lat += next();
    lng += next();
    out.push([lng / 1e5, lat / 1e5]);
  }
  return out;
}

interface WinterRoad {
  Id?: number;
  LocationDescription?: string;
  "Primary Condition"?: string;
  "Secondary Conditions"?: string[];
  Visibility?: string;
  AreaName?: string;
  RoadwayName?: string;
  EncodedPolyline?: string;
  LastUpdated?: number;
}

export interface RoadFeature {
  readonly type: "Feature";
  readonly geometry: { type: "LineString"; coordinates: [number, number][] };
  readonly properties: {
    readonly id: number;
    readonly roadway: string;
    readonly location: string;
    readonly area: string | null;
    readonly condition: string;
    readonly level: RoadLevel;
    readonly secondary: string[];
    readonly visibility: string | null;
    readonly updated_at: number | null;
  };
}

/** 511 is untrusted: a field that should be text but isn't reads as empty. */
const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/** 511 times are epoch seconds. */
const epochMs = (v: unknown) =>
  typeof v === "number" && v > 0 && Number.isFinite(v * 1000) ? v * 1000 : null;

const rows = <T>(data: unknown): T[] =>
  Array.isArray(data)
    ? data.filter((row): row is T => typeof row === "object" && row !== null)
    : [];

export function parseWinterRoads(data: unknown): RoadFeature[] {
  return rows<WinterRoad>(data).flatMap((r) => {
    const condition = text(r["Primary Condition"]);
    if (typeof r.Id !== "number" || !condition || !r.EncodedPolyline) return [];
    let coordinates: [number, number][];
    try {
      coordinates = decodePolyline(r.EncodedPolyline);
    } catch {
      return [];
    }
    if (coordinates.length < 2) return [];
    return [
      {
        type: "Feature" as const,
        geometry: { type: "LineString" as const, coordinates },
        properties: {
          id: r.Id,
          roadway: text(r.RoadwayName),
          location: text(r.LocationDescription),
          area: text(r.AreaName) || null,
          condition,
          level: roadLevel(condition),
          secondary: Array.isArray(r["Secondary Conditions"])
            ? r["Secondary Conditions"].filter(
                (s) => typeof s === "string" && s.trim(),
              )
            : [],
          visibility: text(r.Visibility) || null,
          updated_at: epochMs(r.LastUpdated),
        },
      },
    ];
  });
}

interface RoadEventRow {
  ID?: number;
  RoadwayName?: string;
  Description?: string;
  Comment?: string;
  EventType?: string;
  EventSubType?: string;
  Severity?: string;
  IsFullClosure?: boolean;
  Latitude?: number;
  Longitude?: number;
  LastUpdated?: number;
  StartDate?: number;
  PlannedEndDate?: number | null;
}

/** 511's three event families, as map categories. */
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

function eventKind(type: string | undefined): RoadEventKind {
  if (type === "roadwork") return "roadwork";
  if (type === "accidentsAndIncidents") return "incident";
  return "restriction";
}

export interface RoadEventFeature {
  readonly type: "Feature";
  readonly geometry: { type: "Point"; coordinates: [number, number] };
  readonly properties: {
    readonly id: number;
    readonly kind: RoadEventKind;
    readonly subtype: string | null;
    readonly roadway: string;
    readonly description: string;
    readonly comment: string | null;
    readonly severity: string | null;
    readonly closure: boolean;
    readonly starts_at: number | null;
    readonly ends_at: number | null;
    readonly updated_at: number | null;
  };
}

/** 511 marks "unknown" with the literal "No Data"/"None"; drop those. */
const known = (v: unknown) => {
  const t = text(v);
  return t && !/^(none|no data|unknown)$/i.test(t) ? t : null;
};

export function parseRoadEvents(data: unknown): RoadEventFeature[] {
  return rows<RoadEventRow>(data).flatMap((e) => {
    if (
      typeof e.ID !== "number" ||
      !Number.isFinite(e.Latitude) ||
      !Number.isFinite(e.Longitude)
    )
      return [];
    return [
      {
        type: "Feature" as const,
        geometry: {
          type: "Point" as const,
          coordinates: [e.Longitude!, e.Latitude!] as [number, number],
        },
        properties: {
          id: e.ID,
          kind: eventKind(e.EventType),
          subtype: known(e.EventSubType),
          roadway: text(e.RoadwayName),
          description: text(e.Description),
          comment: known(e.Comment),
          severity: known(e.Severity),
          closure: e.IsFullClosure === true,
          starts_at: epochMs(e.StartDate),
          ends_at: epochMs(e.PlannedEndDate),
          updated_at: epochMs(e.LastUpdated),
        },
      },
    ];
  });
}

export interface RoadReport<F> {
  readonly credit: string;
  readonly fetched_at: number;
  readonly type: "FeatureCollection";
  readonly features: F[];
}

/**
 * Fetches a 511 resource at most once per `ROADS_TTL_MS` per isolate, sharing
 * in-flight requests. A failed refresh keeps serving the last good copy and
 * isn't retried for `ROADS_RETRY_MS`, so an outage or a throttled key doesn't
 * make every request wait on 511.
 */
export function createRoadFeed<F>(
  resource: string,
  parse: (data: unknown) => F[],
) {
  let cached: RoadReport<F> | null = null;
  let failure: { at: number; error: unknown } | null = null;
  let inflight: Promise<RoadReport<F>> | null = null;

  async function refresh(key: string, fetchFn: FeedFetch, now: number) {
    const res = await fetchFn(nl511ApiUrl(resource, key), {
      headers: { "User-Agent": FEED_USER_AGENT },
      signal: AbortSignal.timeout(15_000),
    });
    // Never echo the URL: it carries the key.
    if (!res.ok) throw new Error(`511nl.ca responded ${res.status}`);
    return {
      credit: ROADS_CREDIT,
      fetched_at: now,
      type: "FeatureCollection" as const,
      features: parse(await res.json()),
    };
  }

  return async function read(
    key: string,
    fetchFn: FeedFetch,
    now = Date.now(),
  ): Promise<RoadReport<F>> {
    if (cached && now - cached.fetched_at < ROADS_TTL_MS) return cached;
    if (failure && now - failure.at < ROADS_RETRY_MS) {
      if (cached) return cached;
      throw failure.error;
    }
    inflight ??= refresh(key, fetchFn, now)
      .then(
        (report) => {
          failure = null;
          return (cached = report);
        },
        (error: unknown) => {
          failure = { at: now, error };
          throw error;
        },
      )
      .finally(() => (inflight = null));
    try {
      return await inflight;
    } catch (err) {
      if (cached) return cached;
      throw err;
    }
  };
}
