import { FEED_USER_AGENT } from "../../feeds/fetch.ts";
import { jsonResponse } from "@harrhy/orbit/http";
import { IfNoneMatch } from "remix/headers/if-none-match";
import { clientAddress } from "../../telemetry-enrichment.ts";
import type {
  PlowLiveVehicleRow,
  PlowRequestContext,
} from "../../orbs/plow/store.ts";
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

function publicSource(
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

function matchesIfNoneMatch(request: Request, etag: string | null): boolean {
  if (!etag) return false;
  return IfNoneMatch.from(request.headers.get("If-None-Match")).matches(etag);
}

function notModifiedResponse(headersSource: Headers): Response {
  const headers = new Headers();
  for (const name of [
    "ETag",
    "Cache-Control",
    "Content-Type",
    "Last-Modified",
  ]) {
    const value = headersSource.get(name);
    if (value !== null) headers.set(name, value);
  }
  return new Response(null, { status: 304, headers });
}

/** JSON with an ETag so polling clients get cheap 304s. */
export async function cachedJson(
  request: Request,
  payload: unknown,
  cacheControl: string,
): Promise<Response> {
  const body = JSON.stringify(payload);
  const etag = await etagFor(body);
  const headers = new Headers({
    ETag: etag,
    "Cache-Control": cacheControl,
    "Content-Type": "application/json; charset=utf-8",
  });
  if (matchesIfNoneMatch(request, etag)) {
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
  cacheKeyRequest: Request,
  build: () => Promise<Response>,
  clientRequest: Request = cacheKeyRequest,
): Promise<Response> {
  const cache = (globalThis as { caches?: { default?: Cache } }).caches
    ?.default;
  if (!cache) {
    const res = await build();
    if (
      res.status === 200 &&
      matchesIfNoneMatch(clientRequest, res.headers.get("ETag"))
    ) {
      return notModifiedResponse(res.headers);
    }
    return res;
  }
  const lookupKey = new Request(cacheKeyRequest.url, { method: "GET" });
  const hit = await cache.match(lookupKey);
  if (hit) {
    if (matchesIfNoneMatch(clientRequest, hit.headers.get("ETag"))) {
      return notModifiedResponse(hit.headers);
    }
    return new Response(hit.body, {
      status: hit.status,
      statusText: hit.statusText,
      headers: new Headers(hit.headers),
    });
  }
  const res = await build();
  if (res.status === 200) {
    await cache.put(lookupKey, res.clone());
    if (matchesIfNoneMatch(clientRequest, res.headers.get("ETag"))) {
      return notModifiedResponse(res.headers);
    }
  }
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
    return jsonResponse(
      { error: "Road conditions are not configured" },
      503,
      "no-store",
    );
  return cachedJson(request, report, "public, max-age=300");
}

/** Safe upper bound for epoch ms (well inside both `Number.MAX_SAFE_INTEGER` and JS `Date`). */
const MAX_EPOCH_MS = 8_600_000_000_000_000;

function parseTime(raw: string | null): number | null {
  if (!raw) return null;
  const n = /^\d+$/.test(raw) ? Number(raw) : Date.parse(raw);
  return Number.isFinite(n) && n >= 0 && n <= MAX_EPOCH_MS ? n : null;
}

/** Parses an integer query param, falling back to `fallback` for missing/NaN/0 and clamping to `[min, max]`. */
export function clampIntParam(
  raw: string | null,
  fallback: number,
  min: number,
  max: number,
): number {
  if (raw === null || raw.trim() === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) {
    if (n === Infinity) return max;
    if (n === -Infinity) return min;
    return fallback;
  }
  const truncated = Math.trunc(n);
  if (truncated === 0) return fallback;
  return Math.min(Math.max(truncated, min), max);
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
      "User-Agent": FEED_USER_AGENT,
      "Accept-Language": "en",
    },
    signal: AbortSignal.timeout(8_000),
  });
  if (!res.ok) throw new Error(`Nominatim responded ${res.status}`);
  const rows: unknown = await res.json();
  if (!Array.isArray(rows)) {
    throw new Error("Unexpected Nominatim response");
  }
  return rows.flatMap((raw) => {
    if (!raw || typeof raw !== "object") return [];
    const r = raw as {
      display_name?: unknown;
      lat?: unknown;
      lon?: unknown;
    };
    const displayName =
      typeof r.display_name === "string" ? r.display_name : "";
    const rawLat = typeof r.lat === "string" ? r.lat.trim() : "";
    const rawLon = typeof r.lon === "string" ? r.lon.trim() : "";
    if (!rawLat || !rawLon) return [];
    const label = displayName.split(", ").slice(0, 3).join(", ").trim();
    const lat = Number(rawLat);
    const lng = Number(rawLon);
    if (
      !label ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      Math.abs(lat) > 90 ||
      Math.abs(lng) > 180 ||
      (lat === 0 && lng === 0)
    ) {
      return [];
    }
    return [{ label, lat, lng }];
  });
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
    ip: clientAddress(request) || null,
    userAgent: request.headers.get("User-Agent"),
  };
}

export function wantsJson(request: Request): boolean {
  return (request.headers.get("Accept") ?? "").includes("application/json");
}

/** The JSON API, MCP server, and camera images are open to any origin. */
export function isPublicApiPath(pathname: string): boolean {
  return (
    pathname === "/api" ||
    pathname.startsWith("/api/") ||
    pathname === "/mcp" ||
    pathname.startsWith("/cameras/") ||
    pathname.startsWith("/camera-frames/")
  );
}
