import type {
  PlowArchiveRow,
  PlowSourceStateRow,
} from "../orbs/plow/source-store.ts";
import type { PlowLiveVehicleRow } from "../orbs/plow/store.ts";
import type { PlowBbox, PlowTrail } from "./coverage.ts";
import {
  depotAt,
  getPlowSource,
  PLOW_SOURCES,
  type PlowPublicSource,
  type PlowSourceConfig,
} from "./sources.ts";

export interface PlowSourceStats {
  readonly sourceId: string;
  readonly state: PlowSourceStateRow;
  readonly archives: readonly PlowArchiveRow[];
}

export interface PlowReadClient {
  readLive(): Promise<PlowLiveVehicleRow[]>;
  coverage(
    sourceId: string,
    params: { since: number; until: number; bbox?: PlowBbox },
  ): Promise<PlowTrail[]>;
  sourceStats(sourceId: string): Promise<PlowSourceStats | null>;
}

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
  client: Pick<PlowReadClient, "sourceStats">,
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
      geometry: {
        type: "Point" as const,
        coordinates: [v.lng, v.lat] as [number, number],
      },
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

/** Safe upper bound for epoch ms (well inside both `Number.MAX_SAFE_INTEGER` and JS `Date`). */
const MAX_EPOCH_MS = 8_600_000_000_000_000;

function parseTime(raw: string | null): number | null {
  if (!raw) return null;
  const n = /^\d+$/.test(raw) ? Number(raw) : Date.parse(raw);
  return Number.isFinite(n) && n >= 0 && n <= MAX_EPOCH_MS ? n : null;
}

export function resolveCoverageWindow(
  url: URL,
  now: number,
): { since: number; until: number } | { error: string } {
  const hours = url.searchParams.get("hours");
  const rawSince = url.searchParams.get("since");
  const rawUntil = url.searchParams.get("until");
  const hasSince = rawSince !== null && rawSince.trim() !== "";
  const hasUntil = rawUntil !== null && rawUntil.trim() !== "";
  const since = hasSince ? parseTime(rawSince) : null;
  if (hasSince && since === null) {
    return { error: "since must be an ISO 8601 timestamp or epoch ms" };
  }
  const parsedUntil = hasUntil ? parseTime(rawUntil) : null;
  if (hasUntil && parsedUntil === null) {
    return { error: "until must be an ISO 8601 timestamp or epoch ms" };
  }
  const until = parsedUntil ?? now;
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
