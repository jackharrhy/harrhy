/**
 * Newfoundland Power's public outage map (an ArcGIS feature service): current
 * unplanned and planned outages, and the service areas they affect. Their site
 * shows only what's out now; we keep the history.
 */

export const POWER_CREDIT = "Newfoundland Power";
/** Dark for "no power", away from every vehicle, road and weather colour. */
export const POWER_OUT = "#1e293b";
export const POWER_BACK = "#64748b";
const NP_OUTAGES =
  "https://services1.arcgis.com/X4jBywOcHsB7HKqU/arcgis/rest/services/Public_Outage_Map_Prod/FeatureServer";

export type OutageKind = "unplanned" | "planned";

const OUTAGE_LAYERS: Record<OutageKind, number> = { unplanned: 0, planned: 1 };
const AREAS_LAYER = 2;

export function outagesUrl(kind: OutageKind): string {
  const q = new URLSearchParams({
    where: "1=1",
    outFields: "*",
    outSR: "4326",
    resultRecordCount: "1000",
    f: "json",
  });
  return `${NP_OUTAGES}/${OUTAGE_LAYERS[kind]}/query?${q}`;
}

/** Every service area's shape, simplified to ~30 m. */
export function areasUrl(): string {
  const q = new URLSearchParams({
    where: "1=1",
    outFields: "OBJECTID",
    outSR: "4326",
    geometryPrecision: "5",
    maxAllowableOffset: "0.0003",
    resultRecordCount: "2000",
    f: "geojson",
  });
  return `${NP_OUTAGES}/${AREAS_LAYER}/query?${q}`;
}

/** Object ids of the areas that are out right now. */
export function affectedAreasUrl(): string {
  const q = new URLSearchParams({
    where: "STATUS=1",
    returnIdsOnly: "true",
    f: "json",
  });
  return `${NP_OUTAGES}/${AREAS_LAYER}/query?${q}`;
}

export interface PowerOutage {
  readonly id: number;
  readonly kind: OutageKind;
  readonly startedAt: number;
  readonly customers: number;
  readonly cause: string | null;
  /** Newfoundland Power's names for the affected areas, e.g. "Rabbittown (Parade St-Linscott St)". */
  readonly areas: string | null;
  readonly region: string | null;
  readonly lng: number;
  readonly lat: number;
  /** Their estimate for unplanned outages, the scheduled end for planned ones. */
  readonly restoreAt: number | null;
  readonly crew: string | null;
  readonly remarks: string | null;
}

const text = (v: unknown): string | null => {
  const t = typeof v === "string" ? v.trim() : "";
  return t || null;
};
const ms = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null;

export function parseOutages(data: unknown, kind: OutageKind): PowerOutage[] {
  const list = (data as { features?: unknown } | null)?.features;
  if (!Array.isArray(list)) return [];
  return list.flatMap((f: unknown) => {
    const feature = f as {
      attributes?: Record<string, unknown> | null;
      geometry?: { x?: unknown; y?: unknown } | null;
    } | null;
    const a = feature?.attributes ?? {};
    const id = Number(a.ID);
    const lng = Number(feature?.geometry?.x);
    const lat = Number(feature?.geometry?.y);
    const startedAt = ms(kind === "planned" ? a.TIME_BEGIN : a.TIME_OUTAGE);
    if (
      !Number.isInteger(id) ||
      !startedAt ||
      !Number.isFinite(lng) ||
      !Number.isFinite(lat)
    )
      return [];
    return [
      {
        id,
        kind,
        startedAt,
        customers: Math.max(0, Math.round(Number(a.CUSTOMER_COUNT) || 0)),
        cause: text(a.CAUSE),
        areas: text(a.POLYGONS_AFFECTED),
        region: text(a.REGIONNAME),
        lng,
        lat,
        restoreAt: ms(kind === "planned" ? a.TIME_END : a.TIME_RESTORED_EST),
        crew: text(a.CREW_STATUS),
        remarks: text(kind === "planned" ? a.REMARKS : a.NLP_ALERT_REMARKS),
      },
    ];
  });
}

export interface PowerArea {
  /** Newfoundland Power's object id, which can change when they republish. */
  readonly objectId: number;
  /** Ours: a hash of the shape, so history survives a renumbering. */
  readonly key: string;
  readonly geometry: { type: "Polygon" | "MultiPolygon"; coordinates: unknown };
}

/** FNV-1a, 64 bits as two 32-bit halves; plenty to tell 727 shapes apart. */
function shapeKey(s: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x811c9dc5) >>> 0;
  }
  return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
}

export function parseAreas(data: unknown): PowerArea[] {
  const list = (data as { features?: unknown } | null)?.features;
  if (!Array.isArray(list)) return [];
  return list.flatMap((f: unknown) => {
    const feature = f as {
      id?: unknown;
      properties?: Record<string, unknown> | null;
      geometry?: { type?: unknown; coordinates?: unknown } | null;
    } | null;
    const objectId = Number(feature?.properties?.OBJECTID ?? feature?.id);
    const g = feature?.geometry;
    if (
      !Number.isInteger(objectId) ||
      (g?.type !== "Polygon" && g?.type !== "MultiPolygon") ||
      !Array.isArray(g.coordinates)
    )
      return [];
    const geometry: PowerArea["geometry"] = {
      type: g.type,
      coordinates: g.coordinates,
    };
    return [{ objectId, key: shapeKey(JSON.stringify(geometry)), geometry }];
  });
}

export function parseObjectIds(data: unknown): number[] {
  const ids = (data as { objectIds?: unknown } | null)?.objectIds;
  return Array.isArray(ids) ? ids.filter((id) => Number.isInteger(id)) : [];
}
