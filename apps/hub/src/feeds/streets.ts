/**
 * City of St. John's streets: the snow-clearing priority of every street
 * segment, which segments the city's plows have driven along, and the nightly
 * "move your car" snow-removal lists. City of St. John's open data.
 */

export const STREETS_CREDIT = "City of St. John's";
const CITY_GIS = "https://map.stjohns.ca/mapsrv/rest/services/PublicWorks";

/** The city's clearing order: 1 first (arterials, bus routes), 4 last. */
export const STREET_PRIORITIES = [
  { key: 1, label: "Priority 1", detail: "Main roads and bus routes" },
  { key: 2, label: "Priority 2", detail: "Collector streets" },
  { key: 3, label: "Priority 3", detail: "Residential streets" },
  { key: 4, label: "Priority 4", detail: "Lanes and dead ends" },
] as const;

/** Teal for the clearing order, darkest first, so it never reads as a vehicle or a road condition. */
export const PRIORITY_COLORS = ["#134e4a", "#0d9488", "#5eead4", "#99f6e4"];

/**
 * Map buckets for "time since a plow passed", freshest first: green to orange,
 * then grey. No red: a street a day after the storm isn't an emergency.
 */
export const STREET_AGES = [
  { key: "1h", label: "Under 1 hour", maxH: 1, color: "#047857" },
  { key: "3h", label: "1 to 3 hours", maxH: 3, color: "#65a30d" },
  { key: "6h", label: "3 to 6 hours", maxH: 6, color: "#ca8a04" },
  { key: "12h", label: "6 to 12 hours", maxH: 12, color: "#f97316" },
  { key: "24h", label: "12 to 24 hours", maxH: 24, color: "#9a3412" },
  {
    key: "old",
    label: "Over a day, or not this week",
    maxH: Infinity,
    color: "#94a3b8",
  },
] as const;

/** Index into `STREET_AGES`; a street with no pass is the last bucket. */
export function streetAge(lastAt: number | undefined, now: number): number {
  if (lastAt === undefined) return STREET_AGES.length - 1;
  const h = (now - lastAt) / 3_600_000;
  return STREET_AGES.findIndex((a) => h < a.maxH);
}

/** The priority layer allows 2000 records a page. */
export const STREET_PAGE = 2000;

export function streetPageUrl(offset: number): string {
  const q = new URLSearchParams({
    where: "1=1",
    outFields: "OBJECTID,STREETNAME,FROMSTREET,TOSTREET,FINALPRIOR",
    outSR: "4326",
    geometryPrecision: "6",
    orderByFields: "OBJECTID",
    resultOffset: String(offset),
    resultRecordCount: String(STREET_PAGE),
    f: "geojson",
  });
  return `${CITY_GIS}/Street_Snow_Priority/MapServer/0/query?${q}`;
}

export interface StreetSegment {
  readonly id: number;
  readonly name: string;
  readonly from: string | null;
  readonly to: string | null;
  /** 1-4, or null for streets the city doesn't clear. */
  readonly priority: number | null;
  readonly coordinates: [number, number][];
}

const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const isPair = (p: unknown): p is [number, number] =>
  Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]);

/** City street names are upper case; "TOPSAIL RD" reads better as "Topsail Rd". */
export function streetCase(name: string): string {
  return name
    .toLowerCase()
    .replace(/(^|[\s\-/(.'])([a-z])/g, (_, pre: string, c: string) =>
      pre === "'" ? pre + c : pre + c.toUpperCase(),
    )
    .replace(/\bMc([a-z])/g, (_, c: string) => `Mc${c.toUpperCase()}`);
}

/** One segment per feature; multi-part lines keep their longest part. */
export function parseStreets(data: unknown): StreetSegment[] {
  const list = (data as { features?: unknown } | null)?.features;
  if (!Array.isArray(list)) return [];
  return list.flatMap((f: unknown) => {
    const feature = f as {
      id?: unknown;
      properties?: Record<string, unknown> | null;
      geometry?: { type?: unknown; coordinates?: unknown } | null;
    } | null;
    const p = feature?.properties ?? {};
    const id = Number(p.OBJECTID ?? feature?.id);
    const g = feature?.geometry;
    const parts: unknown[] =
      g?.type === "LineString"
        ? [g.coordinates]
        : g?.type === "MultiLineString" && Array.isArray(g.coordinates)
          ? g.coordinates
          : [];
    const line = parts
      .filter(Array.isArray)
      .map((part) => (part as unknown[]).filter(isPair))
      .toSorted((a, b) => b.length - a.length)[0];
    const name = text(p.STREETNAME);
    if (!Number.isInteger(id) || !name || !line || line.length < 2) return [];
    const prior = Number(p.FINALPRIOR);
    return [
      {
        id,
        name: streetCase(name),
        from: text(p.FROMSTREET) ? streetCase(text(p.FROMSTREET)) : null,
        to: text(p.TOSTREET) ? streetCase(text(p.TOSTREET)) : null,
        priority: prior >= 1 && prior <= 4 ? prior : null,
        coordinates: line.map(([x, y]) => [x, y] as [number, number]),
      },
    ];
  });
}

// ── Matching plow paths to street segments ──────────────────────────────

/** Metres per degree at St. John's; equirectangular is plenty at city scale. */
const M_PER_DEG_LAT = 111_195;
const M_PER_DEG_LNG = M_PER_DEG_LAT * Math.cos((47.55 * Math.PI) / 180);

/** A path sample this close to a segment, heading the same way, covers it. */
const MATCH_M = 18;
const MAX_HEADING_DEG = 30;
/** Path samples and segment bins are this far apart. */
const STEP_M = 10;
/** A plow has cleared a segment once it has covered this share of it. */
const MIN_COVERED = 0.5;
/** Pings further apart than this aren't joined into a path. */
const MAX_GAP_MS = 2 * 60_000;
/** Faster than this between pings is a GPS jump, not driving. */
const MAX_SPEED_MS = 35;
const CELL_M = 50;
/** A vehicle back on a segment after this long is making a new pass. */
const PASS_GAP_MS = 10 * 60_000;

/** City vehicles that clear streets; pickups, flatbeds and dump trucks don't. */
export function clearsStreets(vehicleType: string): boolean {
  return /plow|loader|grader/i.test(vehicleType);
}

interface Piece {
  readonly segment: number;
  readonly ax: number;
  readonly ay: number;
  readonly dx: number;
  readonly dy: number;
  readonly len: number;
  /** Distance along the segment where this piece starts. */
  readonly at: number;
  /** Direction in degrees, 0-180 (a street runs both ways). */
  readonly heading: number;
}

export interface StreetIndex {
  readonly bins: ReadonlyMap<number, number>;
  near(x: number, y: number): readonly Piece[];
}

const toXY = (lng: number, lat: number) =>
  [lng * M_PER_DEG_LNG, lat * M_PER_DEG_LAT] as const;
const axis = (dx: number, dy: number) =>
  ((((Math.atan2(dy, dx) * 180) / Math.PI) % 180) + 180) % 180;
const cellKey = (cx: number, cy: number) => `${cx},${cy}`;

/** A uniform grid of segment pieces; each piece sits in every cell it might touch. */
export function indexStreets(segments: readonly StreetSegment[]): StreetIndex {
  const cells = new Map<string, Piece[]>();
  const bins = new Map<number, number>();
  for (const s of segments) {
    let at = 0;
    for (let i = 1; i < s.coordinates.length; i++) {
      const [ax, ay] = toXY(...s.coordinates[i - 1]!);
      const [bx, by] = toXY(...s.coordinates[i]!);
      const dx = bx - ax;
      const dy = by - ay;
      const len = Math.hypot(dx, dy);
      if (len === 0) continue;
      const piece = {
        segment: s.id,
        ax,
        ay,
        dx,
        dy,
        len,
        at,
        heading: axis(dx, dy),
      };
      at += len;
      const x0 = Math.floor((Math.min(ax, bx) - MATCH_M) / CELL_M);
      const x1 = Math.floor((Math.max(ax, bx) + MATCH_M) / CELL_M);
      const y0 = Math.floor((Math.min(ay, by) - MATCH_M) / CELL_M);
      const y1 = Math.floor((Math.max(ay, by) + MATCH_M) / CELL_M);
      for (let cx = x0; cx <= x1; cx++)
        for (let cy = y0; cy <= y1; cy++) {
          const k = cellKey(cx, cy);
          const list = cells.get(k);
          if (list) list.push(piece);
          else cells.set(k, [piece]);
        }
    }
    bins.set(s.id, Math.max(1, Math.ceil(at / STEP_M)));
  }
  return {
    bins,
    near: (x, y) =>
      cells.get(cellKey(Math.floor(x / CELL_M), Math.floor(y / CELL_M))) ?? [],
  };
}

export interface PlowPing {
  readonly vehicleId: string;
  readonly observedAt: number;
  readonly lng: number;
  readonly lat: number;
}

export interface StreetPass {
  readonly segmentId: number;
  readonly vehicleId: string;
  /** When the plow last touched the segment on this pass. */
  readonly plowedAt: number;
}

/**
 * Segments each vehicle drove along. Consecutive pings make a path, sampled
 * every 10 m; a sample within 18 m of a segment and heading within 30° of it
 * marks that 10 m bin of the segment. A vehicle that marks at least half of a
 * segment's bins has plowed it. A vehicle that comes back after a break
 * makes a new pass.
 */
export function matchStreets(
  index: StreetIndex,
  pings: readonly PlowPing[],
): StreetPass[] {
  const byVehicle = new Map<string, PlowPing[]>();
  for (const p of pings) {
    const list = byVehicle.get(p.vehicleId);
    if (list) list.push(p);
    else byVehicle.set(p.vehicleId, [p]);
  }
  const passes: StreetPass[] = [];
  for (const [vehicleId, list] of byVehicle) {
    list.sort((a, b) => a.observedAt - b.observedAt);
    const hits = new Map<number, { bins: Set<number>; last: number }[]>();
    for (let i = 1; i < list.length; i++) {
      const a = list[i - 1]!;
      const b = list[i]!;
      const dt = b.observedAt - a.observedAt;
      if (dt <= 0 || dt > MAX_GAP_MS) continue;
      const [ax, ay] = toXY(a.lng, a.lat);
      const [bx, by] = toXY(b.lng, b.lat);
      const dx = bx - ax;
      const dy = by - ay;
      const len = Math.hypot(dx, dy);
      // Parked or creeping: no heading to trust.
      if (len < STEP_M / 2 || len / (dt / 1000) > MAX_SPEED_MS) continue;
      const heading = axis(dx, dy);
      const steps = Math.ceil(len / STEP_M);
      for (let k = 0; k <= steps; k++) {
        const x = ax + (dx * k) / steps;
        const y = ay + (dy * k) / steps;
        for (const piece of index.near(x, y)) {
          const turn = Math.abs(piece.heading - heading);
          if (Math.min(turn, 180 - turn) > MAX_HEADING_DEG) continue;
          const t = Math.max(
            0,
            Math.min(
              1,
              ((x - piece.ax) * piece.dx + (y - piece.ay) * piece.dy) /
                (piece.len * piece.len),
            ),
          );
          const px = piece.ax + piece.dx * t;
          const py = piece.ay + piece.dy * t;
          if (Math.hypot(x - px, y - py) > MATCH_M) continue;
          const bin = Math.floor((piece.at + piece.len * t) / STEP_M);
          const at = a.observedAt + (dt * k) / steps;
          const runs = hits.get(piece.segment) ?? [];
          const run = runs.at(-1);
          if (run && at - run.last <= PASS_GAP_MS) {
            run.bins.add(bin);
            run.last = Math.max(run.last, at);
          } else {
            runs.push({ bins: new Set([bin]), last: at });
            hits.set(piece.segment, runs);
          }
        }
      }
    }
    for (const [segmentId, runs] of hits) {
      const total = index.bins.get(segmentId) ?? 1;
      for (const run of runs)
        if (run.bins.size / total >= MIN_COVERED)
          passes.push({ segmentId, vehicleId, plowedAt: Math.round(run.last) });
    }
  }
  return passes;
}

// ── Move your car: nightly snow removal ─────────────────────────────────

/** The service wants local-looking times without a zone. */
const wcfTime = (t: number) => new Date(t).toISOString().slice(0, 19);

/** The city's notices of nightly snow-removal operations. */
export function snowRemovalNoticesUrl(since: number, until: number): string {
  return `https://map.stjohns.ca/snow/SnowRemovalWS/SnowRemovalWS.asmx/GetSubmissions?mode=Production&strStartDateTime=${wcfTime(since)}&strEndDateTime=${wcfTime(until)}`;
}

export function snowRemovalStreetsUrl(noticeId: number): string {
  const q = new URLSearchParams({
    where: `SubmitID=${noticeId}`,
    outFields: "STREETNAME,FROMSTREET,TOSTREET",
    outSR: "4326",
    geometryPrecision: "6",
    f: "geojson",
  });
  return `${CITY_GIS}/SnowRemoval/MapServer/0/query?${q}`;
}

export interface SnowRemovalNotice {
  readonly id: number;
  readonly startsAt: number;
  readonly endsAt: number;
  readonly postedAt: number;
}

const msDate = (v: unknown): number | null => {
  const m = /\/Date\((\d+)\)\//.exec(text(v));
  return m ? Number(m[1]) : null;
};

/**
 * The service wraps a JSON array in an XML `<string>`. Only the id and times
 * are kept: the wording is boilerplate, and `SubmittedBy` names city staff.
 */
export function parseSnowRemovalNotices(xml: string): SnowRemovalNotice[] {
  const body = /<string[^>]*>([\s\S]*)<\/string>/.exec(xml)?.[1];
  if (!body) return [];
  let rows: unknown;
  try {
    rows = JSON.parse(
      body.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&"),
    );
  } catch {
    return [];
  }
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((r: unknown) => {
    const row = (r ?? {}) as Record<string, unknown>;
    const id = Number(row.OBJECTID);
    const startsAt = msDate(row.StartDateTime);
    const endsAt = msDate(row.EndDateTime);
    const postedAt = msDate(row.SubmittedDate);
    if (!Number.isInteger(id) || !startsAt || !endsAt || !postedAt) return [];
    return [{ id, startsAt, endsAt, postedAt }];
  });
}

export interface SnowRemovalStreet {
  readonly name: string;
  readonly from: string | null;
  readonly to: string | null;
  readonly coordinates: [number, number][];
}

export function parseSnowRemovalStreets(data: unknown): SnowRemovalStreet[] {
  return parseStreets({
    features: ((data as { features?: unknown[] } | null)?.features ?? []).map(
      (f, i) => {
        const feature = f as { properties?: Record<string, unknown> } | null;
        return {
          ...feature,
          properties: { ...feature?.properties, OBJECTID: i },
        };
      },
    ),
  }).map(({ name, from, to, coordinates }) => ({
    name,
    from,
    to,
    coordinates,
  }));
}
