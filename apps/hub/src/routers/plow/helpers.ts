import { jsonResponse } from "@harrhy/orbit/http";
import { cachedJson, edgeCached } from "../../api/http-cache.ts";
import { FEED_USER_AGENT } from "../../feeds/fetch.ts";
import type { PlowRequestContext } from "../../orbs/plow/store.ts";
import {
  LIVE_CACHE_CONTROL,
  liveFeatureCollection,
  loadSources,
  MAX_HOURS,
  resolveCoverageWindow,
  selectedSources,
} from "../../plow/query.ts";
import type { RoadReport } from "../../plow/roads.ts";
import { clientAddress } from "../../telemetry-enrichment.ts";

export {
  cachedJson,
  edgeCached,
  LIVE_CACHE_CONTROL,
  liveFeatureCollection,
  loadSources,
  MAX_HOURS,
  resolveCoverageWindow,
  selectedSources,
};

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
