import { jsonResponse } from "@harrhy/orbit/http";
import { IfNoneMatch } from "remix/headers/if-none-match";
import type {
  PlowLiveVehicleRow,
  PlowRequestContext,
} from "../../orbs/plow/store.ts";
import { PLOW_USER_AGENT } from "../../plow/cameras.ts";
import type { RoadReport } from "../../plow/roads.ts";
import {
  depotAt,
  getPlowSource,
  PLOW_SOURCES,
  type PlowSourceConfig,
} from "../../plow/sources.ts";
import type { PlowPublicSource } from "../../views/plow/index.ts";
import type { PlowClient, PlowSourceStats } from "./client.ts";

export const MAX_HOURS = 24 * 7;
export const LIVE_CACHE_CONTROL = "public, max-age=3";

export function publicSource(
  s: PlowSourceConfig,
  stats?: PlowSourceStats | null,
): PlowPublicSource {
  return {
    id: s.id,
    name: s.displayName,
    center: [s.center[0], s.center[1]],
    zoom: s.zoom,
    minCoverageZoom: s.minCoverageZoom,
    homepage: s.homepage ?? null,
    health: stats?.state.health_state ?? "pending",
    lastSuccessAt: stats?.state.last_success_at ?? null,
    vehicleCount: stats?.state.last_vehicle_count ?? 0,
    depots: (s.depots ?? []).map((d) => ({
      name: d.name,
      lng: d.lng,
      lat: d.lat,
      radiusM: d.radiusM,
    })),
  };
}

export async function loadSources(
  client: PlowClient,
): Promise<PlowPublicSource[]> {
  const stats = await Promise.all(
    PLOW_SOURCES.map((s) => client.sourceStats(s.id).catch(() => null)),
  );
  return PLOW_SOURCES.map((s, i) => publicSource(s, stats[i]));
}

export function liveFeatureCollection(rows: readonly PlowLiveVehicleRow[]) {
  return {
    type: "FeatureCollection" as const,
    features: rows.map((v) => ({
      type: "Feature" as const,
      geometry: { type: "Point" as const, coordinates: [v.lng, v.lat] },
      properties: {
        source: v.source_id,
        vehicle_id: v.vehicle_id,
        description: v.description,
        vehicle_type: v.vehicle_type,
        bearing: v.bearing,
        speed: v.speed,
        observed_at: v.observed_at,
        depot: depotAt(getPlowSource(v.source_id), v.lng, v.lat)?.name ?? null,
      },
    })),
  };
}

async function etagFor(body: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-1",
    new TextEncoder().encode(body),
  );
  return `"${[...new Uint8Array(digest)]
    .slice(0, 10)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")}"`;
}

/** JSON with an ETag so polling clients get cheap 304s. */
export async function cachedJson(
  request: Request,
  payload: unknown,
  cacheControl: string,
): Promise<Response> {
  const body = JSON.stringify(payload);
  const etag = await etagFor(body);
  const headers = {
    ETag: etag,
    "Cache-Control": cacheControl,
    "Content-Type": "application/json; charset=utf-8",
  };
  if (IfNoneMatch.from(request.headers.get("If-None-Match")).matches(etag)) {
    return new Response(null, { status: 304, headers });
  }
  return new Response(body, { headers });
}

/** `cachedJson`, or a no-store 502 when the data can't be read. */
export async function jsonOr502(
  request: Request,
  read: () => Promise<unknown>,
  cacheControl: string,
  error: string,
): Promise<Response> {
  try {
    return await cachedJson(request, await read(), cacheControl);
  } catch {
    return jsonResponse({ error }, 502, "no-store");
  }
}

/** Edge cache for anonymous GETs when the runtime provides one (Cloudflare `caches.default`). */
export async function edgeCached(
  request: Request,
  build: () => Promise<Response>,
): Promise<Response> {
  const cache = (globalThis as { caches?: { default?: Cache } }).caches
    ?.default;
  if (!cache) return build();
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await build();
  if (res.status === 200) await cache.put(request, res.clone());
  return res;
}

/** 511 road data: 503 without a key, 502 when 511 is down and nothing is cached. */
export async function roadResponse(
  request: Request,
  read: () => Promise<RoadReport<unknown> | null>,
): Promise<Response> {
  let report: RoadReport<unknown> | null;
  try {
    report = await read();
  } catch {
    return jsonResponse({ error: "511 NL is not responding" }, 502, "no-store");
  }
  if (!report)
    return jsonResponse({ error: "Road conditions are not configured" }, 503);
  return cachedJson(request, report, "public, max-age=300");
}

function parseTime(raw: string | null): number | null {
  if (!raw) return null;
  const n = /^\d+$/.test(raw) ? Number(raw) : Date.parse(raw);
  return Number.isFinite(n) ? n : null;
}

export function resolveCoverageWindow(
  url: URL,
  now: number,
): { since: number; until: number } | { error: string } {
  const hours = url.searchParams.get("hours");
  const since = parseTime(url.searchParams.get("since"));
  const until = parseTime(url.searchParams.get("until")) ?? now;
  if (since !== null) {
    if (since >= until) return { error: "since must be before until" };
    if (until - since > MAX_HOURS * 3_600_000)
      return { error: `range is limited to ${MAX_HOURS} hours` };
    return { since, until };
  }
  const h = hours ? Number(hours) : 24;
  if (!Number.isFinite(h) || h <= 0 || h > MAX_HOURS) {
    return { error: `hours must be between 1 and ${MAX_HOURS}` };
  }
  return { since: until - h * 3_600_000, until };
}

// ── Address search (Nominatim, cached; Enter-to-search keeps us well under 1 req/s) ──

const NOMINATIM_URL = "https://nominatim.openstreetmap.org/search";
/** Newfoundland & Labrador. */
const SEARCH_VIEWBOX = "-67.9,60.5,-52.5,46.5";

export interface PlowSearchResult {
  readonly label: string;
  readonly lat: number;
  readonly lng: number;
}

export async function searchAddress(
  q: string,
  fetchFn: typeof fetch,
): Promise<PlowSearchResult[]> {
  const url = new URL(NOMINATIM_URL);
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("q", q);
  url.searchParams.set("countrycodes", "ca");
  url.searchParams.set("viewbox", SEARCH_VIEWBOX);
  url.searchParams.set("bounded", "1");
  url.searchParams.set("limit", "6");
  const res = await fetchFn(url.toString(), {
    headers: {
      "User-Agent": PLOW_USER_AGENT,
      "Accept-Language": "en",
    },
    signal: AbortSignal.timeout(8_000),
  });
  if (!res.ok) throw new Error(`Nominatim responded ${res.status}`);
  const rows = (await res.json()) as {
    display_name?: string;
    lat?: string;
    lon?: string;
  }[];
  return rows
    .map((r) => ({
      label: (r.display_name ?? "").split(", ").slice(0, 3).join(", "),
      lat: Number(r.lat),
      lng: Number(r.lon),
    }))
    .filter((r) => r.label && Number.isFinite(r.lat) && Number.isFinite(r.lng));
}

export function selectedSources(url: URL): PlowSourceConfig[] {
  const wanted = url.searchParams
    .get("source")
    ?.split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return wanted?.length
    ? PLOW_SOURCES.filter((s) => wanted.includes(s.id))
    : [...PLOW_SOURCES];
}

export function requestContext(request: Request, url: URL): PlowRequestContext {
  return {
    origin: url.origin,
    ip:
      request.headers.get("CF-Connecting-IP") ??
      request.headers.get("X-Forwarded-For")?.split(",")[0]?.trim() ??
      null,
    userAgent: request.headers.get("User-Agent"),
  };
}

export function wantsJson(request: Request): boolean {
  return (request.headers.get("Accept") ?? "").includes("application/json");
}

/** The JSON API and camera images are open to any origin. */
export function isPublicApiPath(pathname: string): boolean {
  return (
    pathname === "/api" ||
    pathname.startsWith("/api/") ||
    pathname.startsWith("/cameras/") ||
    pathname.startsWith("/camera-frames/")
  );
}
