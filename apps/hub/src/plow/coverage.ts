/**
 * Coverage trails: per-vehicle LineStrings over a time window, split where a
 * vehicle goes quiet for more than two minutes and thinned to ~1 point / 30s.
 */

export interface PlowPositionPoint {
  readonly vehicleId: string;
  readonly observedAt: number;
  readonly lng: number;
  readonly lat: number;
}

export interface PlowVehicleMeta {
  readonly description: string;
  readonly vehicleType: string;
}

export interface PlowTrail {
  readonly sourceId: string;
  readonly vehicleId: string;
  readonly description: string;
  readonly vehicleType: string;
  readonly coordinates: [number, number][];
  /** Epoch milliseconds, one per coordinate. */
  readonly timestamps: number[];
}

export interface PlowBbox {
  readonly west: number;
  readonly south: number;
  readonly east: number;
  readonly north: number;
}

const TRAIL_GAP_MS = 120_000;
const TRAIL_BUCKET_MS = 30_000;

export function inBbox(
  p: { lng: number; lat: number },
  bbox?: PlowBbox,
): boolean {
  return (
    !bbox ||
    (p.lng >= bbox.west &&
      p.lng <= bbox.east &&
      p.lat >= bbox.south &&
      p.lat <= bbox.north)
  );
}

/** Parses `west,south,east,north`; returns null for malformed or inverted boxes. */
export function parseBbox(raw: string | null | undefined): PlowBbox | null {
  if (!raw) return null;
  const parts = raw.split(",").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return null;
  const [west, south, east, north] = parts as [number, number, number, number];
  if (west >= east || south >= north) return null;
  if (Math.abs(south) > 90 || Math.abs(north) > 90) return null;
  return { west, south, east, north };
}

/** Builds trails from points of one source; input order does not matter. */
export function buildTrails(
  sourceId: string,
  points: readonly PlowPositionPoint[],
  vehicles: ReadonlyMap<string, PlowVehicleMeta>,
): PlowTrail[] {
  const byVehicle = new Map<string, PlowPositionPoint[]>();
  for (const p of points) {
    const list = byVehicle.get(p.vehicleId);
    if (list) list.push(p);
    else byVehicle.set(p.vehicleId, [p]);
  }

  const trails: PlowTrail[] = [];
  for (const [vehicleId, list] of byVehicle) {
    list.sort((a, b) => a.observedAt - b.observedAt);
    const meta = vehicles.get(vehicleId) ?? {
      description: vehicleId,
      vehicleType: "Unknown",
    };
    let coordinates: [number, number][] = [];
    let timestamps: number[] = [];
    let lastTs: number | null = null;
    let lastBucket: number | null = null;

    const flush = () => {
      if (coordinates.length >= 2) {
        trails.push({
          sourceId,
          vehicleId,
          description: meta.description,
          vehicleType: meta.vehicleType,
          coordinates,
          timestamps,
        });
      }
      coordinates = [];
      timestamps = [];
      lastBucket = null;
    };

    for (const p of list) {
      if (lastTs !== null && p.observedAt - lastTs > TRAIL_GAP_MS) flush();
      lastTs = p.observedAt;
      const bucket = Math.floor(p.observedAt / TRAIL_BUCKET_MS);
      if (bucket === lastBucket) continue;
      lastBucket = bucket;
      coordinates.push([p.lng, p.lat]);
      timestamps.push(p.observedAt);
    }
    flush();
  }
  return trails;
}

export function trailsToFeatureCollection(trails: readonly PlowTrail[]) {
  return {
    type: "FeatureCollection" as const,
    features: trails.map((t) => ({
      type: "Feature" as const,
      geometry: { type: "LineString" as const, coordinates: t.coordinates },
      properties: {
        source: t.sourceId,
        vehicle_id: t.vehicleId,
        vehicle_type: t.vehicleType,
        description: t.description,
        timestamps: t.timestamps,
      },
    })),
  };
}

// ── Archive format (one gzipped NDJSON file per source per UTC day) ─────

export interface PlowArchiveLine {
  /** vehicle id */
  readonly v: string;
  /** observed_at epoch ms */
  readonly t: number;
  readonly x: number;
  readonly y: number;
  readonly b: number | null;
  readonly s: number | null;
  /** Vehicle description and type, so archived days render without the live registry. */
  readonly d?: string | null;
  readonly k?: string | null;
}

export function utcDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function utcDayBounds(day: string): { start: number; end: number } {
  const start = Date.parse(`${day}T00:00:00Z`);
  return { start, end: start + 86_400_000 };
}

export function archiveKey(sourceId: string, day: string): string {
  return `plow/positions/${sourceId}/${day}.ndjson.gz`;
}

export async function gzipNdjson(
  lines: readonly PlowArchiveLine[],
): Promise<Uint8Array> {
  const text = lines.map((l) => JSON.stringify(l)).join("\n");
  const stream = new Blob([text])
    .stream()
    .pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function gunzipNdjson(
  body: ReadableStream<Uint8Array> | ArrayBuffer | Uint8Array,
): Promise<PlowArchiveLine[]> {
  const bytes =
    body instanceof ReadableStream
      ? new Uint8Array(await new Response(body).arrayBuffer())
      : new Uint8Array(body);
  const text = await new Response(
    new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip")),
  ).text();
  const out: PlowArchiveLine[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line) as PlowArchiveLine);
    } catch {
      // A corrupt line never sinks the whole archived day.
    }
  }
  return out;
}

/** UTC days overlapping [since, until). */
export function daysInRange(since: number, until: number): string[] {
  const days: string[] = [];
  for (
    let d = Date.parse(`${utcDay(since)}T00:00:00Z`);
    d < until;
    d += 86_400_000
  ) {
    days.push(utcDay(d));
  }
  return days;
}
