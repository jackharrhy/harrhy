/** A fake Metrobus: FleetView JSON and a GTFS zip built on the fly. */
import { deflateRawSync } from "node:zlib";

/** Same instant as plow-fixture's NOW (8:30 a.m. in St. John's); duplicated to avoid an import cycle. */
export const NOW = Date.UTC(2026, 11, 22, 12, 0, 0);

const pad = (n: number) => String(n).padStart(2, "0");

/** FleetView's St. John's wall-clock format for an instant. */
export function fleetTime(ms: number): string {
  const local = new Date(ms - 3.5 * 3_600_000); // NST, no daylight time in December
  const h = local.getUTCHours();
  return `${local.getUTCMonth() + 1}/${local.getUTCDate()}/${local.getUTCFullYear()} ${h % 12 || 12}:${pad(local.getUTCMinutes())}:${pad(local.getUTCSeconds())} ${h < 12 ? "AM" : "PM"}`;
}

export function vehicle(
  id: string,
  route: number,
  lng: number,
  lat: number,
  at: number,
) {
  return {
    vehicle: id,
    latitude: lat,
    longitude: lng,
    positionTime: fleetTime(at),
    speed: 30,
    heading: 90,
    block: `${route}-1`,
    routeId: route,
    nextStopName: "Village Shopping Centre",
  };
}

export function status(
  id: string,
  route: number,
  op: string,
  mins: number,
  exception = "",
) {
  return {
    routeId: route,
    vehicle: id,
    headsign: "MUN-CNA-MI",
    opStatus: op,
    minsOffSchedule: mins,
    hasException: exception !== "",
    exceptionDetails: exception,
  };
}

/** A zip with `files`; the first is stored, the rest deflated. */
function zip(files: Record<string, string>): Uint8Array {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  Object.entries(files).forEach(([name, text], i) => {
    const raw = Buffer.from(text);
    const method = i === 0 ? 0 : 8;
    const data = method === 0 ? raw : deflateRawSync(raw);
    const nameBuf = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0);
    dir.writeUInt16LE(method, 10);
    dir.writeUInt32LE(data.length, 20);
    dir.writeUInt32LE(raw.length, 24);
    dir.writeUInt16LE(nameBuf.length, 28);
    dir.writeUInt32LE(offset, 42);
    locals.push(local, nameBuf, data);
    central.push(dir, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  });
  const dirBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(dirBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, dirBuf, end]));
}

/** Six routes, each one short straight shape; route 1 has two trips on the same shape. */
export function gtfs(): Uint8Array {
  const ids = [1, 2, 3, 9, 10, 11];
  const routes = [
    "\uFEFFroute_id,agency_id,route_short_name,route_long_name,route_desc,route_type,route_url,route_color,route_text_color",
    ...ids.map(
      (id) =>
        `${id},MB,${id},"Route ${id}, the long way",,3,https://www.metrobus.com/schedules/route${id}/,003333,FFFFFF`,
    ),
  ].join("\r\n");
  const trips = [
    "route_id,service_id,trip_id,trip_headsign,trip_short_name,direction_id,block_id,shape_id",
    "1,5,1001,MUN,,0,01-1,s1",
    ...ids.map((id) => `${id},5,${id},X,,0,${id}-1,s${id}`),
  ].join("\n");
  const shapes = [
    "shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence,shape_dist_traveled",
    ...ids.flatMap((id) =>
      [3, 1, 2].map(
        (seq) => `s${id},${47.5 + seq * 0.001},${-52.7 - id * 0.01},${seq},0`,
      ),
    ),
  ].join("\n");
  return zip({
    "agency.txt": "agency_id\nMB\n",
    "routes.txt": routes,
    "trips.txt": trips,
    "shapes.txt": shapes,
  });
}

export function transitUpstream() {
  const state = {
    vehicles: [
      vehicle("2570", 1, -52.72925, 47.59021, NOW - 15_000),
    ] as unknown[],
    status: [status("2570", 1, "late", 6)] as unknown[],
    gtfs: gtfs(),
  };
  const fetchFn = async (
    url: string,
    init?: RequestInit,
  ): Promise<Response> => {
    if (url.includes("google_transit.zip"))
      return new Response(state.gtfs.slice());
    const referer = new Headers(init?.headers).get("Referer");
    if (!referer?.includes("FleetView"))
      return new Response("Forbidden", { status: 403 });
    if (url.includes("vehiclelocations")) return Response.json(state.vehicles);
    if (url.includes("routestatus")) return Response.json(state.status);
    return new Response("?", { status: 404 });
  };
  return { state, fetchFn };
}
