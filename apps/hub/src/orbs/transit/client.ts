/** Metrobus (St. John's transit): live bus positions from FleetView and route shapes from GTFS. */

export const TRANSIT_CREDIT = "Metrobus Transit";
const FLEETVIEW = "https://www.metrobus.com/fleetview.asp";
/** FleetView answers only requests that look like they came from its own page. */
export const FLEETVIEW_HEADERS = {
  Referer: "https://www.metrobus.com/FleetView/",
};
export const vehiclesUrl = () => `${FLEETVIEW}?type=vehiclelocations`;
export const routeStatusUrl = () => `${FLEETVIEW}?type=routestatus`;
export const GTFS_URL =
  "https://www.metrobustransit.ca/google/google_transit.zip";

const ZONE = "America/St_Johns";
const zoneParts = new Intl.DateTimeFormat("en-CA", {
  timeZone: ZONE,
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

/** How far St. John's wall-clock time is ahead of UTC at instant `t` (negative). */
function offsetAt(t: number): number {
  const p = Object.fromEntries(
    zoneParts.formatToParts(t).map((x) => [x.type, Number(x.value)]),
  );
  return (
    Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!) - t
  );
}

/** The instant a St. John's wall-clock time names. */
function stJohnsTime(
  y: number,
  mo: number,
  d: number,
  h: number,
  mi: number,
  s: number,
): number {
  const asUtc = Date.UTC(y, mo - 1, d, h, mi, s);
  // Read the guess back in St. John's time; the difference is the offset.
  const first = asUtc - offsetAt(asUtc);
  return asUtc - offsetAt(first);
}

/** "12/23/2026 1:17:59 PM", St. John's time. */
export function parseFleetTime(s: unknown): number | null {
  if (typeof s !== "string") return null;
  const m =
    /^(\d{1,2})\/(\d{1,2})\/(\d{4}) (\d{1,2}):(\d{2}):(\d{2}) ([AP]M)$/i.exec(
      s.trim(),
    );
  if (!m) return null;
  let h = Number(m[4]) % 12;
  if (m[7]!.toUpperCase() === "PM") h += 12;
  return stJohnsTime(
    Number(m[3]),
    Number(m[1]),
    Number(m[2]),
    h,
    Number(m[5]),
    Number(m[6]),
  );
}

type BusStatus = "on_time" | "late" | "early" | "unknown";

export interface Bus {
  id: string;
  route: string | null;
  lng: number;
  lat: number;
  heading: number | null;
  speed: number | null;
  at: number;
  next_stop: string | null;
  headsign: string | null;
  status: BusStatus;
  mins_off: number | null;
}

const num = (v: unknown) => {
  const n = typeof v === "string" && v.trim() === "" ? Number.NaN : Number(v);
  return Number.isFinite(n) ? n : null;
};
const str = (v: unknown) =>
  typeof v === "string" && v.trim() ? v.trim() : null;

/** FleetView's vehicles joined with its route status (headsign, how late). */
export function parseBuses(vehicles: unknown, status: unknown): Bus[] {
  const byVehicle = new Map<string, Record<string, unknown>>();
  if (Array.isArray(status))
    for (const s of status)
      if (s && typeof s === "object" && "vehicle" in s)
        byVehicle.set(
          String((s as Record<string, unknown>).vehicle),
          s as Record<string, unknown>,
        );
  if (!Array.isArray(vehicles)) return [];
  return vehicles.flatMap((raw): Bus[] => {
    if (!raw || typeof raw !== "object") return [];
    const v = raw as Record<string, unknown>;
    const lng = num(v.longitude);
    const lat = num(v.latitude);
    const at = parseFleetTime(v.positionTime);
    const id = str(String(v.vehicle ?? ""));
    if (lng === null || lat === null || at === null || !id) return [];
    const s = byVehicle.get(id);
    const op = str(s?.opStatus);
    return [
      {
        id,
        route:
          v.routeId === null || v.routeId === undefined
            ? null
            : String(v.routeId),
        lng,
        lat,
        heading: num(v.heading),
        speed: num(v.speed),
        at,
        next_stop: str(v.nextStopName),
        headsign: str(s?.headsign),
        status:
          op === "late" || op === "early" || op === "on_time" ? op : "unknown",
        mins_off: num(s?.minsOffSchedule),
      },
    ];
  });
}

/** Route-level notices (detours, storm suspensions) from FleetView's route status. */
export function parseExceptions(
  status: unknown,
): { route: string; text: string }[] {
  if (!Array.isArray(status)) return [];
  const out = new Map<string, string>();
  for (const s of status) {
    if (!s || typeof s !== "object") continue;
    const r = s as Record<string, unknown>;
    const text = str(r.exceptionDetails);
    if (r.hasException === true && text) out.set(String(r.routeId), text);
  }
  return [...out].map(([route, text]) => ({ route, text }));
}

// ── GTFS ────────────────────────────────────────────────────────────────

/** The files of a zip archive, by name, as text. Only stored and deflated entries. */
export async function unzipText(
  bytes: Uint8Array,
  wanted: readonly string[],
): Promise<Map<string, string>> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65_557); i--)
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  if (eocd < 0) throw new Error("Not a zip archive");
  const count = view.getUint16(eocd + 10, true);
  let p = view.getUint32(eocd + 16, true);
  const out = new Map<string, string>();
  const decoder = new TextDecoder();
  for (let n = 0; n < count; n++) {
    if (view.getUint32(p, true) !== 0x02014b50)
      throw new Error("Bad zip directory");
    const method = view.getUint16(p + 10, true);
    const size = view.getUint32(p + 20, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const local = view.getUint32(p + 42, true);
    const name = decoder.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    if (!wanted.includes(name)) continue;
    const start =
      local +
      30 +
      view.getUint16(local + 26, true) +
      view.getUint16(local + 28, true);
    const data = bytes.subarray(start, start + size);
    if (method === 0) out.set(name, decoder.decode(data));
    else if (method === 8) {
      const stream = new Blob([data.slice()])
        .stream()
        .pipeThrough(new DecompressionStream("deflate-raw"));
      out.set(name, await new Response(stream).text());
    } else throw new Error(`Unsupported zip method ${method}`);
  }
  return out;
}

/** CSV rows as records keyed by the header; handles quoted fields and a BOM. */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const s = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      if (row.some((f) => f !== "")) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f !== "")) rows.push(row);
  const [head, ...body] = rows;
  if (!head) return [];
  return body.map((r) =>
    Object.fromEntries(head.map((h, i) => [h.trim(), r[i] ?? ""])),
  );
}

export interface BusRoute {
  id: string;
  shortName: string;
  longName: string;
  color: string | null;
  url: string | null;
  /** MultiLineString coordinates: one line per distinct trip shape. */
  lines: number[][][];
}

/** Drops points within `metres` of the last one kept; the ends always stay. */
function thin(line: number[][], metres: number): number[][] {
  if (line.length <= 2) return line;
  const out = [line[0]!];
  const k = 111_320;
  for (let i = 1; i < line.length - 1; i++) {
    const [x0, y0] = out[out.length - 1]!;
    const [x, y] = line[i]!;
    const dx = (x! - x0!) * k * Math.cos((y! * Math.PI) / 180);
    const dy = (y! - y0!) * k;
    if (Math.hypot(dx, dy) >= metres) out.push([x!, y!]);
  }
  out.push(line[line.length - 1]!);
  return out;
}

const round5 = (n: number) => Math.round(n * 1e5) / 1e5;

/** Every route with the outlines of its trips. */
export function parseGtfsRoutes(files: Map<string, string>): BusRoute[] {
  const routes = parseCsv(files.get("routes.txt") ?? "");
  const trips = parseCsv(files.get("trips.txt") ?? "");
  const shapes = new Map<string, [number, number, number][]>();
  for (const p of parseCsv(files.get("shapes.txt") ?? "")) {
    const lat = Number(p.shape_pt_lat);
    const lng = Number(p.shape_pt_lon);
    const seq = Number(p.shape_pt_sequence);
    if (!p.shape_id || ![lat, lng, seq].every(Number.isFinite)) continue;
    let pts = shapes.get(p.shape_id);
    if (!pts) shapes.set(p.shape_id, (pts = []));
    pts.push([seq, lng, lat]);
  }
  const shapesOf = new Map<string, Set<string>>();
  for (const t of trips) {
    if (!t.route_id || !t.shape_id) continue;
    let set = shapesOf.get(t.route_id);
    if (!set) shapesOf.set(t.route_id, (set = new Set()));
    set.add(t.shape_id);
  }
  return routes.flatMap((r): BusRoute[] => {
    if (!r.route_id) return [];
    const seen = new Set<string>();
    const lines: number[][][] = [];
    for (const id of shapesOf.get(r.route_id) ?? []) {
      const pts = shapes.get(id);
      if (!pts || pts.length < 2) continue;
      const line = thin(
        pts
          .toSorted((a, b) => a[0] - b[0])
          .map(([, x, y]) => [round5(x), round5(y)]),
        25,
      );
      // Many trips share one outline; keep each once.
      const key = JSON.stringify(line);
      if (seen.has(key)) continue;
      seen.add(key);
      lines.push(line);
    }
    const color = /^[0-9a-f]{6}$/i.test(r.route_color ?? "")
      ? `#${r.route_color!.toLowerCase()}`
      : null;
    return [
      {
        id: r.route_id,
        shortName: r.route_short_name || r.route_id,
        longName: r.route_long_name ?? "",
        color,
        url: /^https?:\/\//.test(r.route_url ?? "") ? r.route_url! : null,
        lines,
      },
    ];
  });
}

// ── Metrobus Service Bulletins (metrobusmobile.com/bulletins.asp) ───────────

import {
  decodeHtmlEntities,
  fetchFeed,
  type FeedFetch,
} from "../../shared/feed-fetch.ts";

const METROBUS_BULLETINS_URL = "https://www.metrobusmobile.com/bulletins.asp";
const METROBUS_BULLETINS_CREDIT = "Metrobus Transit (St. John's)";

interface MetrobusBulletin {
  readonly id: string;
  readonly title: string;
  readonly updated_at: string | null;
  readonly body: string;
  readonly url: string;
  readonly active?: boolean;
  readonly first_seen_at?: number;
  readonly last_seen_at?: number;
  readonly gone_at?: number | null;
}

export interface MetrobusBulletinsSnapshot {
  readonly credit: string;
  readonly fetched_at: string;
  readonly url: string;
  readonly bulletins: MetrobusBulletin[];
}

export async function fetchMetrobusBulletins(
  fetchFn: FeedFetch,
): Promise<MetrobusBulletinsSnapshot> {
  const res = await fetchFeed(fetchFn, METROBUS_BULLETINS_URL, {
    timeoutMs: 10_000,
    label: "Metrobus bulletins",
  });
  const html = await res.text();

  const bulletins: MetrobusBulletin[] = [];
  const seenIds = new Set<string>();
  for (const m of html.matchAll(
    /<article\s+class="feed-entry"[^>]*>([\s\S]*?)<\/article>/gi,
  )) {
    const chunk = m[1]!;
    const titleMatch = /<h3[^>]*>([\s\S]*?)<\/h3>/i.exec(chunk);
    const dateMatch = /<div\s+class="feed-date"[^>]*>([\s\S]*?)<\/div>/i.exec(
      chunk,
    );
    const descMatch =
      /<div\s+class="feed-description"[^>]*>([\s\S]*?)<\/div>/i.exec(chunk);
    const title = decodeHtmlEntities(
      (titleMatch?.[1] ?? "").replace(/<[^>]+>/g, "").trim(),
    );
    if (!title) continue;
    const rawDate = decodeHtmlEntities(
      (dateMatch?.[1] ?? "")
        .replace(/<[^>]+>/g, "")
        .replace(/^Last updated:\s*/i, "")
        .trim(),
    );
    const body = decodeHtmlEntities(
      (descMatch?.[1] ?? "")
        .replace(/<br\s*\/?>/gi, "\n")
        .replace(/<\/p>/gi, "\n\n")
        .replace(/<[^>]+>/g, "")
        .replace(/\r/g, "")
        .replace(/[ \t]+\n/g, "\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim(),
    );
    const slug = title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 64);
    if (!slug || seenIds.has(slug)) continue;
    seenIds.add(slug);
    bulletins.push({
      id: slug,
      title,
      updated_at: rawDate || null,
      body,
      url: METROBUS_BULLETINS_URL,
    });
  }

  return {
    credit: METROBUS_BULLETINS_CREDIT,
    fetched_at: new Date().toISOString(),
    url: METROBUS_BULLETINS_URL,
    bulletins,
  };
}
