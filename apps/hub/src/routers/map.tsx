import { jsonResponse, resolvePublicRequestUrl } from "@harrhy/orbit/http";
import { createRouter } from "remix/router";
import { get, route } from "remix/routes";
import { brandOrigin } from "../brand.ts";
import {
  getCameraStub,
  getHarbourOrbStub,
  getPlowOrbStub,
  getPowerStub,
  getTransitStub,
  getWeatherStub,
  isDevLocalPds,
  type HubEnv,
} from "../env.ts";
import {
  getCouncilStub,
  getFerriesStub,
  getFoodStub,
  getFuelStub,
  getMarineStub,
  getRoadsStub,
} from "../orb-bindings.gen.ts";
import { loadConsolidatedNlEvents, renderEventsIcs } from "../api/nl-events.ts";
import type { PowerSnapshot } from "../orbs/power/store.ts";
import type { WeatherSnapshot } from "../orbs/weather/store.ts";
import { renderHtml } from "../views/html.ts";
import { MapPage } from "../views/map.tsx";

const mapRoutes = route({
  home: get("/"),
  summary: get("/api/map/summary"),
  eventsIcs: get("/api/map/events.ics"),
  layer: get("/api/map/layer/:layer"),
});

const feedFetch = (input: RequestInfo | URL, init?: RequestInit) =>
  fetch(input, init);

const DEV_API_UA = "harrhy-map-dev/1.0 (https://map.harrhy.xyz)";

function plowTypeKey(
  vehicleType: string,
): "plow" | "loader" | "grader" | "other" {
  const t = vehicleType.toUpperCase();
  if (t.includes("LOADER")) return "loader";
  if (t.includes("GRADER")) return "grader";
  if (t.includes("PLOW") || t.includes("TRUCK")) return "plow";
  return "other";
}

function compassDir(deg: number): string {
  const dirs = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"] as const;
  return dirs[Math.round((((deg % 360) + 360) % 360) / 45) % 8]!;
}

/** Harmonious Metrobus transit-green palette so overlapping routes stay distinct. */
const METROBUS_GREENS = [
  "#15803d", // classic Metrobus green
  "#047857", // deep emerald
  "#166534", // forest pine
  "#0f766e", // sea teal-green
  "#3f6212", // moss olive
  "#059669", // bright jade
  "#14532d", // dark spruce
  "#4d7c0f", // meadow green
] as const;

function metrobusRouteColor(shortName: string, index: number): string {
  const n = Number.parseInt(shortName, 10);
  const slot = Number.isFinite(n) ? Math.abs(n) : index;
  return METROBUS_GREENS[slot % METROBUS_GREENS.length]!;
}

async function fetchProdApiFallback<T>(path: string): Promise<T | null> {
  try {
    const res = await fetch(`https://api.harrhy.xyz${path}`, {
      headers: { "User-Agent": DEV_API_UA, Accept: "application/json" },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export function handleMapRequest(
  request: Request,
  env: HubEnv,
): Promise<Response> {
  const url = resolvePublicRequestUrl(request);
  const devFallback = isDevLocalPds(env);
  const router = createRouter();

  router.map(mapRoutes, {
    actions: {
      home() {
        return renderHtml(
          <MapPage
            apiOrigin={brandOrigin("app:api", url)}
            plowOrigin={brandOrigin("hub:plow", url)}
          />,
        );
      },

      async summary() {
        const [fuel, bulletinsSnap] = await Promise.all([
          getFuelStub(env)
            .snapshot()
            .catch(() => null),
          getTransitStub(env)
            .bulletins()
            .catch(() => null),
        ]);
        let weather: { alerts: unknown[] } | null = null;
        try {
          const w = await (getWeatherStub(env).snapshot(
            "",
          ) as Promise<WeatherSnapshot>);
          weather = { alerts: w.alerts ?? [] };
        } catch {
          weather = null;
        }
        let routeNotices: Array<{ route: string; text: string }> = [];
        if (env.TRANSIT_ORBS) {
          const live = await getTransitStub(env)
            .live()
            .catch(() => null);
          routeNotices = live?.notices ?? [];
        }
        if (routeNotices.length === 0 && devFallback) {
          const prod = await fetchProdApiFallback<{
            notices?: Array<{ route: string; text: string }>;
          }>("/transit/buses?limit=1");
          routeNotices = prod?.notices ?? [];
        }
        return jsonResponse(
          {
            fetched_at: new Date().toISOString(),
            fuel,
            weather,
            transit_bulletins: {
              url:
                bulletinsSnap?.url ??
                "https://www.metrobusmobile.com/bulletins.asp",
              route_notices: routeNotices,
              bulletins: bulletinsSnap?.bulletins ?? [],
            },
          },
          200,
          "public, max-age=180",
        );
      },

      async eventsIcs({ url: reqUrl }) {
        const source = reqUrl.searchParams.get("source");
        const category = reqUrl.searchParams.get("category");
        const snap = await loadConsolidatedNlEvents({
          fetchFn: feedFetch,
          loadHarbourEvents: env.HARBOUR_ORBS
            ? () => getHarbourOrbStub(env).queryEvents({})
            : undefined,
          loadCouncil: () => getCouncilStub(env).meetings(90),
          source,
          category,
        });
        const label = category
          ? `St. John's & NL Events (${category})`
          : source
            ? `St. John's & NL Events (${source})`
            : "St. John's & NL Events (map.harrhy.xyz)";
        return new Response(renderEventsIcs(snap.events, label), {
          status: 200,
          headers: {
            "Content-Type": "text/calendar; charset=utf-8",
            "Content-Disposition": 'inline; filename="nl-events.ics"',
            "Cache-Control": "public, max-age=300",
          },
        });
      },

      async layer({ params, url: reqUrl }) {
        const layer = params.layer;
        try {
          if (layer === "tides") {
            const snap = await getMarineStub(env).tides();
            return jsonResponse(
              {
                layer,
                geometry: "point",
                credit: snap.credit,
                fetched_at: snap.fetched_at,
                items: snap.stations,
                geojson: {
                  type: "FeatureCollection",
                  features: snap.stations.map((s) => {
                    const arrow =
                      s.trend === "rising"
                        ? "↗ "
                        : s.trend === "falling"
                          ? "↘ "
                          : "";
                    return {
                      type: "Feature",
                      geometry: { type: "Point", coordinates: [s.lon, s.lat] },
                      properties: {
                        id: s.code,
                        trend: s.trend,
                        label:
                          s.latest_meters !== null
                            ? `${arrow}${s.latest_meters.toFixed(1)}m · ${s.name}`
                            : s.name,
                        title: `${s.name} (${s.code})`,
                        subtitle:
                          s.latest_meters !== null
                            ? `Water level: ${s.latest_meters} m (${s.trend})`
                            : `Predicted tide station (${s.trend})`,
                        detail: s.extremes
                          .slice(0, 4)
                          .map(
                            (e) =>
                              `${e.type === "high" ? "High" : "Low"} ${e.meters}m @ ${new Date(e.at).toLocaleTimeString("en-CA", { hour: "2-digit", minute: "2-digit", timeZone: "America/St_Johns" })}`,
                          )
                          .join(" · "),
                        meta: s.latest_at ? `Updated ${s.latest_at}` : "",
                        url: `https://tides.gc.ca/en/stations/${s.code}`,
                      },
                    };
                  }),
                },
              },
              200,
              "public, max-age=300",
            );
          }

          if (layer === "buoys") {
            const snap = await getMarineStub(env).buoys();
            return jsonResponse(
              {
                layer,
                geometry: "point",
                credit: snap.credit,
                fetched_at: snap.fetched_at,
                items: snap.buoys,
                geojson: {
                  type: "FeatureCollection",
                  features: snap.buoys.map((b) => {
                    const heading =
                      b.curr_dir_deg ?? b.wave_dir_deg ?? b.wind_dir_deg ?? 0;
                    const hasHeading =
                      b.curr_dir_deg !== null || b.wave_dir_deg !== null;
                    const labelParts: string[] = [];
                    if (b.wave_ht_sig_m !== null) {
                      labelParts.push(`${b.wave_ht_sig_m.toFixed(1)}m`);
                    }
                    if (b.surface_temp_c !== null) {
                      labelParts.push(`${b.surface_temp_c.toFixed(1)}°C`);
                    }
                    const detailParts: string[] = [];
                    if (b.wave_ht_sig_m !== null) {
                      detailParts.push(
                        `Waves ${b.wave_ht_sig_m.toFixed(1)}m${b.wave_ht_max_m !== null ? ` (max ${b.wave_ht_max_m.toFixed(1)}m)` : ""}`,
                      );
                    }
                    if (b.curr_spd_ms !== null) {
                      detailParts.push(
                        `Current ${(b.curr_spd_ms * 100).toFixed(0)} cm/s${b.curr_dir_deg !== null ? ` @ ${Math.round(b.curr_dir_deg)}° (${compassDir(b.curr_dir_deg)})` : ""}`,
                      );
                    }
                    if (b.wind_spd_ms !== null) {
                      detailParts.push(
                        `Wind ${(b.wind_spd_ms * 3.6).toFixed(0)} km/h${b.wind_dir_deg !== null ? ` (${compassDir(b.wind_dir_deg)})` : ""}`,
                      );
                    }
                    if (b.surface_temp_c !== null) {
                      detailParts.push(
                        `Water ${b.surface_temp_c.toFixed(1)}°C`,
                      );
                    } else if (b.air_temp_c !== null) {
                      detailParts.push(`Air ${b.air_temp_c.toFixed(1)}°C`);
                    }
                    return {
                      type: "Feature",
                      geometry: { type: "Point", coordinates: [b.lon, b.lat] },
                      properties: {
                        id: b.id,
                        heading,
                        has_heading: hasHeading ? 1 : 0,
                        label:
                          labelParts.length > 0
                            ? `${labelParts.join(" · ")} · ${b.name}`
                            : b.name,
                        title: b.name,
                        subtitle:
                          detailParts.slice(0, 2).join(" · ") ||
                          "SmartAtlantic station",
                        detail: detailParts.slice(2).join(" · "),
                        meta: b.observed_at,
                        url: b.url,
                      },
                    };
                  }),
                },
              },
              200,
              "public, max-age=300",
            );
          }

          if (layer === "events") {
            const category = reqUrl.searchParams.get("category");
            const source = reqUrl.searchParams.get("source");
            const snap = await loadConsolidatedNlEvents({
              fetchFn: feedFetch,
              loadHarbourEvents: env.HARBOUR_ORBS
                ? () => getHarbourOrbStub(env).queryEvents({})
                : undefined,
              loadCouncil: () => getCouncilStub(env).meetings(90),
              source,
              category,
            });
            return jsonResponse(
              {
                layer,
                geometry: "point",
                fetched_at: snap.fetched_at,
                sources: snap.sources,
                items: snap.events,
                geojson: {
                  type: "FeatureCollection",
                  features: snap.events
                    .filter((e) => e.lat !== null && e.lon !== null)
                    .map((e) => ({
                      type: "Feature",
                      geometry: {
                        type: "Point",
                        coordinates: [e.lon!, e.lat!],
                      },
                      properties: {
                        id: e.id,
                        label: e.title,
                        title: e.title,
                        subtitle: `${e.category.toUpperCase()} · ${e.start.slice(0, 16).replace("T", " ")}`,
                        detail: e.location || e.description || "",
                        url: e.url || "",
                        meta: e.source,
                      },
                    })),
                },
              },
              200,
              "public, max-age=300",
            );
          }

          if (layer === "council") {
            const snap = await getCouncilStub(env).meetings(90);
            return jsonResponse(
              {
                layer,
                geometry: "point",
                credit: snap.credit,
                fetched_at: snap.fetched_at,
                items: snap.meetings,
                geojson: {
                  type: "FeatureCollection",
                  features: snap.meetings.map((m) => ({
                    type: "Feature",
                    geometry: { type: "Point", coordinates: [m.lon, m.lat] },
                    properties: {
                      id: m.id,
                      label: m.title,
                      title: m.title,
                      subtitle: `${m.start.slice(0, 16).replace("T", " ")} · ${m.location ?? "City Hall"}`,
                      detail: m.has_agenda
                        ? "Agenda published on eSCRIBE"
                        : "Agenda pending",
                      url: m.url,
                      meta: m.meeting_type,
                    },
                  })),
                },
              },
              200,
              "public, max-age=600",
            );
          }

          if (layer === "food-inspections") {
            const page = Math.max(
              1,
              Math.min(200, Number(reqUrl.searchParams.get("page") ?? 1) || 1),
            );
            const region = reqUrl.searchParams.get("region") ?? undefined;
            const q = reqUrl.searchParams.get("q") ?? undefined;
            const snap = await getFoodStub(env).list({
              page,
              region,
              q,
            });
            return jsonResponse(
              {
                layer,
                geometry: "point",
                credit: snap.credit,
                fetched_at: snap.fetched_at,
                page: snap.page,
                total_pages: snap.total_pages,
                items: snap.items,
                geojson: {
                  type: "FeatureCollection",
                  features: snap.items
                    .filter((i) => i.lat !== null && i.lon !== null)
                    .map((i) => ({
                      type: "Feature",
                      geometry: {
                        type: "Point",
                        coordinates: [i.lon!, i.lat!],
                      },
                      properties: {
                        id: i.id,
                        label: i.name,
                        title: i.name,
                        subtitle: `${i.region} · ${i.location}`,
                        detail: "Service NL Public Inspection Report (PDF)",
                        url: i.report_url,
                        meta: `Report #${i.id}`,
                      },
                    })),
                },
              },
              200,
              "public, max-age=1800",
            );
          }

          if (layer === "plows") {
            let features: Array<{
              type: "Feature";
              geometry: { type: "Point"; coordinates: [number, number] };
              properties: Record<string, string | number>;
            }> = [];
            const rows = env.PLOW_ORBS
              ? await getPlowOrbStub(env)
                  .readLive()
                  .catch(() => [])
              : [];
            if (rows.length > 0) {
              features = rows.map((r) => {
                const tk = plowTypeKey(r.vehicle_type || "plow");
                const hasHeading =
                  typeof r.bearing === "number" && Number.isFinite(r.bearing);
                const heading = hasHeading ? r.bearing! : 0;
                const detailParts: string[] = [];
                if (r.speed != null) detailParts.push(`${r.speed} km/h`);
                if (hasHeading) {
                  detailParts.push(
                    `Heading ${Math.round(heading)}° (${compassDir(heading)})`,
                  );
                }
                return {
                  type: "Feature",
                  geometry: { type: "Point", coordinates: [r.lng, r.lat] },
                  properties: {
                    id: `${r.source_id}:${r.vehicle_id}`,
                    type_key: tk,
                    heading,
                    has_heading: hasHeading ? 1 : 0,
                    parked: 0,
                    label: r.vehicle_id,
                    title: r.description || r.vehicle_id,
                    subtitle: `${r.source_id} · ${r.vehicle_type || "plow"}`,
                    detail:
                      detailParts.length > 0
                        ? detailParts.join(" · ")
                        : "Live AVL",
                    meta: r.observed_at
                      ? new Date(r.observed_at).toISOString()
                      : "",
                  },
                };
              });
            } else if (devFallback) {
              const prod = await fetchProdApiFallback<{
                features?: Array<{
                  geometry: { type: "Point"; coordinates: [number, number] };
                  properties: Record<string, unknown>;
                }>;
              }>("/plows/vehicles?limit=500");
              features = (prod?.features ?? []).map((f) => {
                const vtype = String(f.properties.vehicle_type ?? "plow");
                const tk = plowTypeKey(vtype);
                const rawBearing = f.properties.bearing;
                const hasHeading =
                  typeof rawBearing === "number" && Number.isFinite(rawBearing);
                const heading = hasHeading ? rawBearing : 0;
                const parked = f.properties.depot ? 1 : 0;
                const detailParts: string[] = [];
                if (f.properties.speed != null) {
                  detailParts.push(`${String(f.properties.speed)} km/h`);
                }
                if (hasHeading) {
                  detailParts.push(
                    `Heading ${Math.round(heading)}° (${compassDir(heading)})`,
                  );
                }
                if (f.properties.depot) {
                  detailParts.push(`Parked at ${String(f.properties.depot)}`);
                }
                return {
                  type: "Feature",
                  geometry: f.geometry,
                  properties: {
                    id: String(
                      f.properties.id ??
                        `${String(f.properties.source ?? "nl")}:${String(f.properties.vehicle_id ?? "")}`,
                    ),
                    type_key: tk,
                    heading,
                    has_heading: hasHeading ? 1 : 0,
                    parked,
                    label: String(
                      f.properties.vehicle_id ?? f.properties.id ?? "",
                    ),
                    title: String(
                      f.properties.description ??
                        f.properties.vehicle_id ??
                        "Snowplow",
                    ),
                    subtitle: `${String(f.properties.source ?? f.properties.source_id ?? "nl")} · ${vtype}`,
                    detail:
                      detailParts.length > 0
                        ? detailParts.join(" · ")
                        : "Live AVL",
                    meta: String(f.properties.observed_at ?? ""),
                  },
                };
              });
            }
            return jsonResponse(
              {
                layer,
                geometry: "point",
                fetched_at: new Date().toISOString(),
                items: features.map((f) => f.properties),
                geojson: { type: "FeatureCollection", features },
              },
              200,
              "public, max-age=30",
            );
          }

          if (layer === "transit") {
            let features: Array<{
              type: "Feature";
              geometry: { type: "Point"; coordinates: [number, number] };
              properties: Record<string, string | number>;
            }> = [];
            const live = env.TRANSIT_ORBS
              ? await getTransitStub(env)
                  .live()
                  .catch(() => null)
              : null;
            const buses = live?.buses ?? [];
            if (buses.length > 0) {
              features = buses.map((b, idx) => {
                const busRoute = b.route || "";
                const hasHeading =
                  typeof b.heading === "number" && Number.isFinite(b.heading);
                const heading = hasHeading ? b.heading! : 0;
                const late =
                  b.status === "late" && (b.mins_off ?? 0) >= 5 ? 1 : 0;
                const detailParts: string[] = [];
                if (b.mins_off != null) {
                  detailParts.push(`${b.status} (${b.mins_off} min)`);
                } else if (b.status) {
                  detailParts.push(b.status);
                }
                if (hasHeading) {
                  detailParts.push(
                    `Heading ${Math.round(heading)}° (${compassDir(heading)})`,
                  );
                }
                return {
                  type: "Feature",
                  geometry: { type: "Point", coordinates: [b.lng, b.lat] },
                  properties: {
                    id: b.id,
                    route: busRoute,
                    heading,
                    has_heading: hasHeading ? 1 : 0,
                    late,
                    color: metrobusRouteColor(busRoute, idx),
                    badge: busRoute || "?",
                    label: `Rt ${busRoute || "?"}`,
                    title: `Route ${busRoute || "?"} · Bus ${b.id}`,
                    subtitle: b.headsign || b.status || "Metrobus",
                    detail: detailParts.join(" · "),
                    meta: b.at ? new Date(b.at).toISOString() : "",
                  },
                };
              });
            } else if (devFallback) {
              const prod = await fetchProdApiFallback<{
                value?: Array<{
                  id: string;
                  route?: string;
                  headsign?: string;
                  status?: string;
                  mins_off?: number | null;
                  heading?: number | null;
                  lat: number;
                  lng: number;
                  at?: number;
                }>;
              }>("/transit/buses?limit=200");
              features = (prod?.value ?? []).map((b, idx) => {
                const busRoute = b.route || "";
                const hasHeading =
                  typeof b.heading === "number" && Number.isFinite(b.heading);
                const heading = hasHeading ? b.heading! : 0;
                const late =
                  b.status === "late" && (b.mins_off ?? 0) >= 5 ? 1 : 0;
                const detailParts: string[] = [];
                if (b.mins_off != null) {
                  detailParts.push(`${b.status ?? ""} (${b.mins_off} min)`);
                } else if (b.status) {
                  detailParts.push(b.status);
                }
                if (hasHeading) {
                  detailParts.push(
                    `Heading ${Math.round(heading)}° (${compassDir(heading)})`,
                  );
                }
                return {
                  type: "Feature",
                  geometry: { type: "Point", coordinates: [b.lng, b.lat] },
                  properties: {
                    id: b.id,
                    route: busRoute,
                    heading,
                    has_heading: hasHeading ? 1 : 0,
                    late,
                    color: metrobusRouteColor(busRoute, idx),
                    badge: busRoute || "?",
                    label: `Rt ${busRoute || "?"}`,
                    title: `Route ${busRoute || "?"} · Bus ${b.id}`,
                    subtitle: b.headsign || b.status || "Metrobus",
                    detail: detailParts.join(" · "),
                    meta: b.at ? new Date(b.at).toISOString() : "",
                  },
                };
              });
            }
            return jsonResponse(
              {
                layer,
                geometry: "point",
                fetched_at: new Date().toISOString(),
                items: features.map((f) => f.properties),
                geojson: { type: "FeatureCollection", features },
              },
              200,
              "public, max-age=30",
            );
          }

          if (layer === "transit-routes") {
            let features: Array<{
              type: "Feature";
              geometry: unknown;
              properties: Record<string, string>;
            }> = [];
            const routes = env.TRANSIT_ORBS
              ? await getTransitStub(env)
                  .routes()
                  .catch(() => null)
              : null;
            if (routes && routes.features.length > 0) {
              features = routes.features.map((f, idx) => ({
                type: "Feature",
                geometry: f.geometry,
                properties: {
                  id: f.properties.id,
                  short_name: f.properties.short_name,
                  title: `Route ${f.properties.short_name} — ${f.properties.long_name}`,
                  subtitle: "Metrobus St. John's",
                  color: metrobusRouteColor(f.properties.short_name, idx),
                  url: f.properties.url || "",
                },
              }));
            } else if (devFallback) {
              const prod = await fetchProdApiFallback<{
                features?: Array<{
                  geometry: unknown;
                  properties: {
                    id?: string;
                    short_name?: string;
                    long_name?: string;
                    color?: string | null;
                    url?: string | null;
                  };
                }>;
              }>("/transit/routes?limit=100");
              features = (prod?.features ?? []).map((f, idx) => {
                const sn = f.properties.short_name ?? f.properties.id ?? "";
                return {
                  type: "Feature",
                  geometry: f.geometry,
                  properties: {
                    id: f.properties.id ?? "",
                    short_name: sn,
                    title: `Route ${sn} — ${f.properties.long_name ?? ""}`,
                    subtitle: "Metrobus St. John's",
                    color: metrobusRouteColor(sn, idx),
                    url: f.properties.url || "",
                  },
                };
              });
            }
            return jsonResponse(
              {
                layer,
                geometry: "line",
                fetched_at: new Date().toISOString(),
                items: features.map((f) => f.properties),
                geojson: { type: "FeatureCollection", features },
              },
              200,
              "public, max-age=300",
            );
          }

          if (layer === "cameras") {
            let features: Array<{
              type: "Feature";
              geometry: { type: "Point"; coordinates: [number, number] };
              properties: Record<string, string>;
            }> = [];
            const cams = await getCameraStub(env)
              .listCameras()
              .catch(() => []);
            if (cams.length > 0) {
              features = cams.map((c) => ({
                type: "Feature",
                geometry: { type: "Point", coordinates: [c.lng, c.lat] },
                properties: {
                  id: c.camera_id,
                  label: c.camera_name,
                  title: c.camera_name,
                  subtitle: `${c.camera_state} camera`,
                  detail: c.last_frame_at
                    ? `Last frame ${new Date(c.last_frame_at).toISOString()}`
                    : "Live camera",
                  image: `https://api.harrhy.xyz/cameras/${encodeURIComponent(c.camera_id)}/live.jpg`,
                  meta: c.camera_id,
                },
              }));
            } else if (devFallback) {
              const prod = await fetchProdApiFallback<{
                value?: Array<{
                  id: string;
                  name: string;
                  state?: string;
                  lat: number;
                  lng: number;
                  last_frame_at?: number | null;
                }>;
              }>("/cameras?limit=250");
              features = (prod?.value ?? []).map((c) => ({
                type: "Feature",
                geometry: { type: "Point", coordinates: [c.lng, c.lat] },
                properties: {
                  id: c.id,
                  label: c.name,
                  title: c.name,
                  subtitle: `${c.state ?? "live"} traffic camera`,
                  detail: c.last_frame_at
                    ? `Last frame ${new Date(c.last_frame_at).toISOString()}`
                    : "511 NL / St. John's Camera",
                  meta: c.id,
                },
              }));
            }
            return jsonResponse(
              {
                layer,
                geometry: "point",
                fetched_at: new Date().toISOString(),
                items: features.map((f) => f.properties),
                geojson: { type: "FeatureCollection", features },
              },
              200,
              "public, max-age=120",
            );
          }

          if (layer === "power") {
            let outages: PowerSnapshot["outages"] = [];
            try {
              const snap = await (getPowerStub(
                env,
              ).snapshot() as Promise<PowerSnapshot>);
              outages = snap.outages ?? [];
            } catch {
              outages = [];
            }
            if (outages.length === 0 && devFallback) {
              const prod = await fetchProdApiFallback<{
                outages?: PowerSnapshot["outages"];
              }>("/power/outages");
              outages = prod?.outages ?? [];
            }
            return jsonResponse(
              {
                layer,
                geometry: "point",
                fetched_at: new Date().toISOString(),
                items: outages,
                geojson: {
                  type: "FeatureCollection",
                  features: outages
                    .filter(
                      (o) => Number.isFinite(o.lat) && Number.isFinite(o.lng),
                    )
                    .map((o) => ({
                      type: "Feature",
                      geometry: {
                        type: "Point",
                        coordinates: [o.lng, o.lat],
                      },
                      properties: {
                        id: String(o.id),
                        customers: o.customers,
                        label: `${o.customers} out`,
                        title: o.areas || o.region || "Power Outage",
                        subtitle: `${o.customers} customers affected`,
                        detail: o.cause || o.kind || "",
                        meta: o.restore_at
                          ? `ETR: ${new Date(o.restore_at).toISOString()}`
                          : "",
                      },
                    })),
                },
              },
              200,
              "public, max-age=60",
            );
          }

          if (layer === "road-conditions") {
            const report = await getRoadsStub(env)
              .conditions()
              .catch(() => null);
            let features = (report?.features ?? []).map((f) => ({
              type: "Feature" as const,
              geometry: f.geometry,
              properties: {
                id: String(f.properties.id),
                title:
                  f.properties.location ||
                  f.properties.roadway ||
                  "Highway Segment",
                subtitle: f.properties.condition,
                detail: f.properties.visibility
                  ? `Visibility: ${f.properties.visibility}`
                  : "",
                condition: f.properties.condition,
              },
            }));
            if (features.length === 0 && devFallback) {
              const prod = await fetchProdApiFallback<{
                features?: Array<{
                  geometry: unknown;
                  properties: Record<string, unknown>;
                }>;
              }>("/roads/conditions?limit=500");
              features = (prod?.features ?? []).map((f) => ({
                type: "Feature" as const,
                geometry: f.geometry as (typeof features)[number]["geometry"],
                properties: {
                  id: String(f.properties.id ?? ""),
                  title: String(
                    f.properties.location ??
                      f.properties.road ??
                      "Highway Segment",
                  ),
                  subtitle: String(f.properties.condition ?? ""),
                  detail: f.properties.visibility
                    ? `Visibility: ${String(f.properties.visibility)}`
                    : "",
                  condition: String(f.properties.condition ?? ""),
                },
              }));
            }
            return jsonResponse(
              {
                layer,
                geometry: "line",
                credit: "511 NL",
                fetched_at: new Date().toISOString(),
                items: features.map((f) => f.properties),
                geojson: { type: "FeatureCollection", features },
              },
              200,
              "public, max-age=300",
            );
          }

          if (layer === "road-events") {
            const report = await getRoadsStub(env)
              .events()
              .catch(() => null);
            let features = (report?.features ?? []).map((f) => ({
              type: "Feature" as const,
              geometry: f.geometry,
              properties: {
                id: String(f.properties.id),
                label: f.properties.roadway || f.properties.kind,
                title:
                  f.properties.roadway || f.properties.kind || "Road Event",
                subtitle: `${f.properties.severity} · ${f.properties.kind}`,
                detail: f.properties.description || "",
              },
            }));
            if (features.length === 0 && devFallback) {
              const prod = await fetchProdApiFallback<{
                features?: Array<{
                  geometry: unknown;
                  properties: Record<string, unknown>;
                }>;
              }>("/roads/events?limit=250");
              features = (prod?.features ?? []).map((f) => ({
                type: "Feature" as const,
                geometry: f.geometry as (typeof features)[number]["geometry"],
                properties: {
                  id: String(f.properties.id ?? ""),
                  label: String(f.properties.road ?? f.properties.type ?? ""),
                  title: String(
                    f.properties.road ?? f.properties.type ?? "Road Event",
                  ),
                  subtitle: `${String(f.properties.severity ?? "")} · ${String(f.properties.type ?? "")}`,
                  detail: String(f.properties.description ?? ""),
                },
              }));
            }
            return jsonResponse(
              {
                layer,
                geometry: "point",
                credit: "511 NL",
                fetched_at: new Date().toISOString(),
                items: features.map((f) => f.properties),
                geojson: { type: "FeatureCollection", features },
              },
              200,
              "public, max-age=180",
            );
          }

          if (layer === "ferries") {
            const report = await getFerriesStub(env)
              .list()
              .catch(() => null);
            let features = (report?.features ?? []).map((f) => ({
              type: "Feature" as const,
              geometry: f.geometry,
              properties: {
                id: f.properties.id,
                label: f.properties.service || f.properties.port,
                title: f.properties.service || f.properties.port,
                subtitle: f.properties.status || "Provincial Ferry",
                detail: f.properties.details || "",
              },
            }));
            if (features.length === 0 && devFallback) {
              const prod = await fetchProdApiFallback<{
                features?: Array<{
                  geometry: unknown;
                  properties: Record<string, unknown>;
                }>;
              }>("/ferries?limit=100");
              features = (prod?.features ?? []).map((f) => ({
                type: "Feature" as const,
                geometry: f.geometry as (typeof features)[number]["geometry"],
                properties: {
                  id: String(f.properties.id ?? ""),
                  label: String(f.properties.name ?? ""),
                  title: String(f.properties.name ?? "Ferry"),
                  subtitle: String(f.properties.status ?? "Provincial Ferry"),
                  detail: String(f.properties.detail ?? ""),
                },
              }));
            }
            return jsonResponse(
              {
                layer,
                geometry: "point",
                credit: "511 NL",
                fetched_at: new Date().toISOString(),
                items: features.map((f) => f.properties),
                geojson: { type: "FeatureCollection", features },
              },
              200,
              "public, max-age=300",
            );
          }

          return jsonResponse({ error: `Unknown layer: ${layer}` }, 404);
        } catch (err) {
          return jsonResponse(
            {
              error: err instanceof Error ? err.message : "Layer fetch failed",
            },
            502,
          );
        }
      },
    },
  });

  const routed =
    url.href !== request.url ? new Request(url.href, request) : request;
  return router.fetch(routed);
}
