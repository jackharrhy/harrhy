/**
 * The public Where the Plow API, as shown on /api and in /llms.txt: our own
 * data, nothing that only exists to drive the map.
 *
 * Keep this in step with `plow/routes.ts`: the routes test fails when an
 * `/api/*` route is neither documented here nor in `PLOW_INTERNAL_API`. There is no API contract, so
 * when an endpoint changes, change its entry (and its sample response).
 */

interface ApiParam {
  readonly name: string;
  readonly type: string;
  readonly required?: boolean;
  readonly description: string;
}

/** A request the page turns into cURL, JavaScript and Python. */
interface ApiExample {
  readonly path: string;
  readonly query?: Readonly<Record<string, string>>;
  /** Variable name for the parsed result in the JS/Python snippets. */
  readonly name: string;
  readonly kind?: "json" | "image";
}

type SnippetLanguage = "curl" | "javascript" | "python";

export interface ApiEndpoint {
  readonly id: string;
  readonly method: "GET" | "POST" | "WS";
  readonly path: string;
  readonly title: string;
  readonly summary: string;
  readonly params?: readonly ApiParam[];
  readonly returns: string;
  readonly example?: ApiExample;
  /** Hand-written request snippets, for endpoints that aren't a simple GET. */
  readonly snippets?: Readonly<Record<SnippetLanguage, string>>;
  /** A trimmed real response. */
  readonly response?: unknown;
}

interface ApiGroup {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly sourcePath: string;
  readonly endpoints: readonly ApiEndpoint[];
}

export const SNIPPET_LANGUAGES: readonly {
  id: SnippetLanguage;
  label: string;
  highlight: string;
}[] = [
  { id: "curl", label: "cURL", highlight: "bash" },
  { id: "javascript", label: "JavaScript", highlight: "javascript" },
  { id: "python", label: "Python", highlight: "python" },
];

const MCP_CALL = {
  jsonrpc: "2.0",
  id: 1,
  method: "tools/call",
  params: {
    name: "street_plowed_recently",
    arguments: { lat: 47.5615, lng: -52.7126, hours: 12 },
  },
};

export const PLOW_API_GROUPS: readonly ApiGroup[] = [
  {
    id: "plows",
    title: "Plows",
    description:
      "live avl positions and up to 7 days of cleaned vehicle trails across municipal and provincial snowplow feeds.",
    sourcePath: "apps/hub/src/plow/sources.ts",
    endpoints: [
      {
        id: "list-vehicles",
        method: "GET",
        path: "/api/vehicles",
        title: "List live vehicles",
        summary:
          "Every vehicle currently reporting, across all sources. Updated every few seconds. Send If-None-Match with the last ETag to get a 304 when nothing changed.",
        returns:
          "A GeoJSON FeatureCollection of Points. speed is km/h or null; observed_at is epoch ms; depot names the yard a parked vehicle is in, otherwise null.",
        example: { path: "/api/vehicles", name: "vehicles" },
        response: {
          type: "FeatureCollection",
          features: [
            {
              type: "Feature",
              geometry: { type: "Point", coordinates: [-52.7126, 47.5615] },
              properties: {
                source: "st_johns",
                vehicle_id: "10838",
                description: "TA PLOW TRUCK",
                vehicle_type: "TA PLOW TRUCK",
                bearing: 135,
                speed: 24,
                observed_at: 1797954589745,
                depot: null,
              },
            },
          ],
        },
      },
      {
        id: "coverage",
        method: "GET",
        path: "/api/coverage",
        title: "Get coverage trails",
        summary:
          "Where vehicles have been over a window of up to 7 days, as one trail per vehicle.",
        params: [
          {
            name: "hours",
            type: "integer",
            description: "Look back this many hours, 1–168. Default 24.",
          },
          {
            name: "since",
            type: "ms | ISO 8601",
            description: "Window start. Use with until instead of hours.",
          },
          {
            name: "until",
            type: "ms | ISO 8601",
            description: "Window end. Default now. At most 7 days after since.",
          },
          {
            name: "source",
            type: "string",
            description:
              "Comma-separated source ids from /api/sources. Default all.",
          },
          {
            name: "bbox",
            type: "string",
            description: "west,south,east,north in degrees.",
          },
          {
            name: "vehicle",
            type: "string",
            description: "Only this vehicle_id.",
          },
        ],
        returns:
          "A GeoJSON FeatureCollection of LineStrings. timestamps has one epoch-ms entry per coordinate.",
        example: {
          path: "/api/coverage",
          query: { hours: "6", source: "st_johns" },
          name: "trails",
        },
        response: {
          type: "FeatureCollection",
          features: [
            {
              type: "Feature",
              geometry: {
                type: "LineString",
                coordinates: [
                  [-52.766415, 47.502936],
                  [-52.766562, 47.500898],
                ],
              },
              properties: {
                source: "st_johns",
                vehicle_id: "10838",
                vehicle_type: "TA PLOW TRUCK",
                description: "TA PLOW TRUCK",
                timestamps: [1797951005000, 1797951033000],
              },
            },
          ],
        },
      },
      {
        id: "sources",
        method: "GET",
        path: "/api/sources",
        title: "List sources",
        summary:
          "The towns and fleets being tracked, with feed health and depot yards.",
        returns:
          "health is healthy, degraded, down or pending. lastSuccessAt is epoch ms.",
        example: { path: "/api/sources", name: "sources" },
        response: {
          sources: [
            {
              id: "st_johns",
              name: "St. John's",
              center: [-52.71, 47.56],
              zoom: 12,
              minCoverageZoom: 10,
              homepage: "https://map.stjohns.ca/avl/",
              health: "healthy",
              lastSuccessAt: 1797954598397,
              vehicleCount: 30,
              depots: [
                {
                  name: "Blackmarsh Rd depot",
                  lng: -52.73949,
                  lat: 47.5473,
                  radiusM: 150,
                },
              ],
            },
          ],
        },
      },
    ],
  },
  {
    id: "cameras",
    title: "Cameras",
    description:
      "511 nl highway cameras and ntv webcams with live stills, hls streams, and a rolling archive of frames stored every 30 minutes.",
    sourcePath: "apps/hub/src/feeds/cameras.ts",
    endpoints: [
      {
        id: "list-cameras",
        method: "GET",
        path: "/api/cameras",
        title: "List cameras",
        summary:
          "Provincial highway cameras (511 NL) and NTV webcams, with when a plow was last seen on each.",
        returns:
          "provider is gov_nl (511 NL), city (City of St. John's) or ntv. live_image is set for provincial and city cameras, stream for NTV. state is pending, live, stale or offline.",
        example: { path: "/api/cameras", name: "cameras" },
        response: {
          credit: "Government of Newfoundland and Labrador",
          cameras: [
            {
              id: "nl511:6",
              provider: "gov_nl",
              name: "Whitbourne Route 1",
              roadway: "Route 1",
              view: "Route 1 facing Eastbound",
              lng: -53.5266,
              lat: 47.4163,
              state: "live",
              live_image: "/cameras/nl511%3A6/live.jpg",
              stream: null,
              archived: true,
              last_frame_at: 1797947997712,
            },
          ],
        },
      },
      {
        id: "get-camera",
        method: "GET",
        path: "/api/cameras/:id",
        title: "Get a camera",
        summary:
          "One camera's archived frames. URL-encode the id (nl511:6 becomes nl511%3A6).",
        params: [
          {
            name: "id",
            type: "string",
            required: true,
            description: "Camera id from /api/cameras (in the path).",
          },
          {
            name: "hours",
            type: "integer",
            description: "Look back this many hours, 1–168. Default 24.",
          },
        ],
        returns: "frames[].url is an archived JPEG or H.264 IDR keyframe.",
        example: {
          path: "/api/cameras/nl511%3A6",
          query: { hours: "24" },
          name: "camera",
        },
        response: {
          id: "nl511:6",
          name: "Whitbourne Route 1",
          state: "live",
          credit: "Government of Newfoundland and Labrador",
          frames: [
            {
              at: 1797947997712,
              url: "/camera-frames/plow/cameras/nl511_6/2026-12-22/135957.jpg",
              content_type: "image/jpeg",
              bytes: 34210,
            },
          ],
        },
      },
      {
        id: "camera-coverage",
        method: "GET",
        path: "/api/cameras/:id/coverage",
        title: "Get camera daily coverage",
        summary:
          "Daily archive frame counts for one camera in America/St_Johns local time.",
        params: [
          {
            name: "id",
            type: "string",
            required: true,
            description: "Camera id from /api/cameras (in the path).",
          },
        ],
        returns:
          "Summary totals plus days[] sorted oldest first with day_local (YYYY-MM-DD), frame_count, first_at, and last_at.",
        example: {
          path: "/api/cameras/ntv%3Aharbour/coverage",
          name: "coverage",
        },
        response: {
          id: "ntv:harbour",
          name: "NTV · St. John's - Harbour",
          provider: "ntv",
          state: "live",
          credit: "NTV",
          timezone: "America/St_Johns",
          total_frames: 288,
          first_frame_at: 1797934181719,
          last_frame_at: 1798020581719,
          days: [
            {
              day_local: "2026-12-22",
              frame_count: 288,
              first_at: 1797934181719,
              last_at: 1798020581719,
            },
          ],
        },
      },
      {
        id: "camera-frames",
        method: "GET",
        path: "/api/cameras/:id/frames",
        title: "Get archived camera frames in a window",
        summary:
          "Archived JPEG or H.264 Annex B IDR keyframe metadata for one camera between since and until.",
        params: [
          {
            name: "id",
            type: "string",
            required: true,
            description: "Camera id from /api/cameras (in the path).",
          },
          {
            name: "since",
            type: "integer",
            description: "Window start in epoch ms (default 24h before until).",
          },
          {
            name: "until",
            type: "integer",
            description: "Window end in epoch ms (default now, max 366d span).",
          },
          {
            name: "limit",
            type: "integer",
            description: "Max frames to return, 1–2000. Default 1500.",
          },
        ],
        returns:
          "frames[] oldest first with at, url, content_type (image/jpeg or video/h264), and bytes.",
        example: {
          path: "/api/cameras/ntv%3Aharbour/frames",
          name: "frames",
        },
        response: {
          id: "ntv:harbour",
          name: "NTV · St. John's - Harbour",
          provider: "ntv",
          credit: "NTV",
          since: 1797934181719,
          until: 1798020581719,
          frames: [
            {
              at: 1797934181719,
              url: "/camera-frames/plow/cameras/ntv_harbour/2026-12-22/135957.h264",
              content_type: "video/h264",
              bytes: 129228,
            },
          ],
        },
      },
      {
        id: "camera-stream",
        method: "GET",
        path: "/api/cameras/:id/stream",
        title: "Get a camera stream",
        summary:
          "The live HLS playlist for an NTV webcam. Returns 404 for cameras without a stream.",
        params: [
          {
            name: "id",
            type: "string",
            required: true,
            description: "An ntv: camera id (in the path).",
          },
        ],
        returns: "hls is an .m3u8 URL you can hand to a video player.",
        example: {
          path: "/api/cameras/ntv%3Adowntown/stream",
          name: "stream",
        },
        response: {
          hls: "https://c.streamhoster.com/link/hls/…/playlist.m3u8",
        },
      },
      {
        id: "live-image",
        method: "GET",
        path: "/cameras/:id/live.jpg",
        title: "Get a live camera image",
        summary:
          "The current image from a provincial camera, cached for a minute. © Government of Newfoundland and Labrador; credit them if you show it.",
        returns: "image/jpeg",
        example: {
          path: "/cameras/nl511%3A6/live.jpg",
          name: "image",
          kind: "image",
        },
      },
      {
        id: "archived-frame",
        method: "GET",
        path: "/camera-frames/*",
        title: "Get an archived frame",
        summary:
          "An archived camera frame, at a url from /api/cameras/:id or /api/sightings. Cached forever.",
        returns: "image/jpeg",
      },
    ],
  },
  {
    id: "roads",
    title: "Roads",
    description:
      "normalized 511 nl winter road conditions and road events as geojson.",
    sourcePath: "apps/hub/src/plow/roads.ts",
    endpoints: [
      {
        id: "road-conditions",
        method: "GET",
        path: "/api/roads",
        title: "List winter road conditions",
        summary:
          "Provincial highway winter conditions from 511 NL, one line per reported segment. Refreshed from 511 every five minutes. © Government of Newfoundland and Labrador; credit them if you show it.",
        returns:
          "A GeoJSON FeatureCollection of LineStrings. condition is 511's wording; level groups it as bare, partly or covered. updated_at is when 511 last changed the report. Responds 503 when the server has no 511 key.",
        example: { path: "/api/roads", name: "roads" },
        response: {
          credit: "511 NL · Government of Newfoundland and Labrador",
          fetched_at: 1797959253749,
          type: "FeatureCollection",
          features: [
            {
              type: "Feature",
              geometry: {
                type: "LineString",
                coordinates: [
                  [-52.90916, 47.53177],
                  [-52.90931, 47.53183],
                ],
              },
              properties: {
                id: 108,
                roadway: "HWY-60 Conception Bay Highway",
                location: "Topsail to Holyrood",
                area: "Avalon-Foxtrap",
                condition: "Covered Snow",
                level: "covered",
                secondary: ["Icy Patches"],
                visibility: "Good",
                updated_at: 1797897548000,
              },
            },
          ],
        },
      },
      {
        id: "road-events",
        method: "GET",
        path: "/api/road-events",
        title: "List road events",
        summary:
          "Collisions and incidents, roadwork, and restrictions such as bridge weight limits, from 511 NL. Refreshed every five minutes.",
        returns:
          "A GeoJSON FeatureCollection of Points. kind is incident, roadwork or restriction; closure is true for a full closure. Times are milliseconds; ends_at is null when 511 has no planned end. Responds 503 when the server has no 511 key.",
        example: { path: "/api/road-events", name: "events" },
        response: {
          credit: "511 NL · Government of Newfoundland and Labrador",
          fetched_at: 1797959253749,
          type: "FeatureCollection",
          features: [
            {
              type: "Feature",
              geometry: {
                type: "Point",
                coordinates: [-54.79461898707, 47.6870742726742],
              },
              properties: {
                id: 985,
                kind: "incident",
                subtype: "Washout",
                roadway: "HWY-211",
                description:
                  "Washout on HWY-211 Both Directions at Grip Hill Rd. Expect Delays: Under 15 minutes",
                comment:
                  "Road is now open to two lanes. Expect minor delays, reduce speed and exercise caution.",
                severity: null,
                closure: false,
                starts_at: 1797443820000,
                ends_at: null,
                updated_at: 1797529909000,
              },
            },
          ],
        },
      },
    ],
  },
  {
    id: "streets",
    title: "St. John's streets",
    description:
      "city of st. john's street segments matched against plow trails so you can query when a street was last plowed, plus snow-removal notices.",
    sourcePath: "apps/hub/src/feeds/streets.ts",
    endpoints: [
      {
        id: "street-passes",
        method: "GET",
        path: "/api/streets/passes",
        title: "When plows last passed each street",
        summary:
          "For every St. John's street segment a city plow, loader or grader drove along in the past week, when it last did. Worked out from the city's plow GPS every two minutes: a vehicle that covers at least half a segment, heading along it, has passed it. Blade down or not isn't known.",
        returns:
          "last maps a segment id from /api/streets to a time in milliseconds. Segments with no pass in the window are left out.",
        example: { path: "/api/streets/passes", name: "passes" },
        response: {
          credit: "City of St. John's",
          at: 1798027500000,
          since: 1797422700000,
          last: { "1": 1798020742000, "2": 1798016131000 },
        },
      },
      {
        id: "street-history",
        method: "GET",
        path: "/api/streets/:id/passes",
        title: "Every pass along one street",
        summary:
          "Each time a plow passed one segment in the past week. Touches less than 30 minutes apart are one pass.",
        params: [
          {
            name: "id",
            type: "integer",
            required: true,
            description: "A segment id from /api/streets.",
          },
        ],
        returns: "passes lists times in milliseconds, newest first.",
        example: { path: "/api/streets/1/passes", name: "history" },
        response: { id: 1, passes: [1798020742000, 1797991201000] },
      },
      {
        id: "streets",
        method: "GET",
        path: "/api/streets",
        title: "List street segments",
        summary:
          "Every street segment in the City of St. John's snow-clearing plan, with its priority: 1 is cleared first (main roads and bus routes), 4 last. Copied from the city's GIS daily. About 1.5 MB; cache it.",
        returns:
          "A GeoJSON FeatureCollection of LineStrings. priority is 1 to 4, or null for streets the city doesn't clear.",
        example: { path: "/api/streets", name: "streets" },
        response: {
          credit: "City of St. John's",
          type: "FeatureCollection",
          features: [
            {
              type: "Feature",
              id: 1,
              geometry: {
                type: "LineString",
                coordinates: [
                  [-52.72788, 47.61344],
                  [-52.72732, 47.61272],
                ],
              },
              properties: {
                id: 1,
                name: "Ann-Jeannette Pl",
                from: null,
                to: null,
                priority: 3,
              },
            },
          ],
        },
      },
      {
        id: "snow-removal",
        method: "GET",
        path: "/api/snow-removal",
        title: "List snow-removal notices",
        summary:
          "The city's overnight snow-removal operations that are under way or coming up, with the streets cars must be moved off. Checked every 15 minutes.",
        returns:
          "notices, soonest first. Times are milliseconds; streets is a GeoJSON FeatureCollection of the affected stretches. Empty when nothing is scheduled.",
        example: { path: "/api/snow-removal", name: "removal" },
        response: {
          credit: "City of St. John's",
          notices: [
            {
              id: 186,
              starts_at: 1798066800000,
              ends_at: 1798092000000,
              posted_at: 1798020000000,
              streets: {
                type: "FeatureCollection",
                features: [
                  {
                    type: "Feature",
                    geometry: {
                      type: "LineString",
                      coordinates: [
                        [-52.7095, 47.5635],
                        [-52.709, 47.563],
                      ],
                    },
                    properties: {
                      name: "Cathedral St",
                      from: "Gower St",
                      to: "Masonic Terr",
                    },
                  },
                ],
              },
            },
          ],
        },
      },
    ],
  },
  {
    id: "closures",
    title: "Closures",
    description:
      "nl school closures, storm notices, and historical closure counts over time.",
    sourcePath: "apps/hub/src/feeds/closures.ts",
    endpoints: [
      {
        id: "closures",
        method: "GET",
        path: "/api/closures",
        title: "School closures and storm notices",
        summary:
          "Schools NL Schools lists as closed, delayed or otherwise not running normally, checked every five minutes, and storm-related notices (closures, cancellations, warming centres, boil-water orders) from the St. John's, Paradise, Torbay, Conception Bay South, Corner Brook and Memorial University news feeds in the past three days, checked every 15 minutes.",
        returns:
          "schools.list is every school listed right now; holiday closures are included, so filter on status if you only want weather. notices.list is newest first, at most 12. Times are milliseconds.",
        example: { path: "/api/closures", name: "closures" },
        response: {
          schools: {
            credit: "NL Schools",
            url: "https://www.nlschools.ca/schools/school-status/",
            checked_at: 1798042086085,
            list: [
              {
                name: "Immaculate Conception Primary",
                town: "Colliers",
                status: "Closed for holiday",
                notes: "School closed for holiday.",
                region: "Avalon",
                started_at: 1798042086085,
                ended_at: null,
              },
            ],
          },
          notices: {
            checked_at: 1798042086085,
            list: [
              {
                source: "Town of Conception Bay South",
                title: "Winter Storm Closures & Cancellations",
                url: "https://www.conceptionbaysouth.ca/winter-storm-closures-cancellations/",
                published_at: 1797868800000,
              },
            ],
          },
        },
      },
      {
        id: "school-history",
        method: "GET",
        path: "/api/closures/schools",
        title: "Past school closures",
        summary:
          "Every school closure, delay or status change recorded since we started watching, so you can see which schools closed on a given day. NL Schools' own page only shows today.",
        params: [
          {
            name: "days",
            type: "integer",
            description: "How far back to look, 1 to 400. Default 30.",
          },
        ],
        returns:
          "schools, newest first. ended_at is null while the school is still listed.",
        example: {
          path: "/api/closures/schools",
          query: { days: "30" },
          name: "history",
        },
        response: {
          credit: "NL Schools",
          schools: [
            {
              name: "Immaculate Conception Primary",
              town: "Colliers",
              status: "Closed for holiday",
              notes: "School closed for holiday.",
              region: "Avalon",
              started_at: 1798042086085,
              ended_at: null,
            },
          ],
        },
      },
    ],
  },
  {
    id: "ferries",
    title: "Ferries",
    description:
      "provincial ferry terminal statuses pulled from 511 nl as geojson.",
    sourcePath: "apps/hub/src/plow/roads.ts",
    endpoints: [
      {
        id: "ferries",
        method: "GET",
        path: "/api/ferries",
        title: "Ferry status",
        summary:
          "Every provincial ferry terminal 511 NL lists, with its service's latest status. Refreshed from 511 every few minutes.",
        returns:
          "A GeoJSON FeatureCollection of terminal points. level is on, alert, off or unknown; updated_at is milliseconds.",
        example: { path: "/api/ferries", name: "ferries" },
        response: {
          credit: "511 NL · Government of Newfoundland and Labrador",
          fetched_at: 1798042086085,
          type: "FeatureCollection",
          features: [
            {
              type: "Feature",
              geometry: { type: "Point", coordinates: [-52.8949, 47.6268] },
              properties: {
                id: "601",
                port: "Portugal Cove",
                service: "Bell Island - Portugal Cove (MV Legionnaire)",
                status: "In Service Off Schedule",
                level: "off",
                details: "On load and go as traffic warrants.",
                updated_at: 1798041000000,
                schedule_url: null,
              },
            },
          ],
        },
      },
    ],
  },
  {
    id: "weather",
    title: "Weather",
    description:
      "eccc conditions, active alert polygons, radar frame timestamps, and hourly forecast grids.",
    sourcePath: "apps/hub/src/feeds/weather.ts",
    endpoints: [
      {
        id: "weather",
        method: "GET",
        path: "/api/weather",
        title: "Current weather, alerts, and radar",
        summary:
          "Latest Environment and Climate Change Canada conditions, active severe-weather alert polygons, and available radar scan timestamps.",
        returns:
          "An object with conditions, alerts, radar frame timestamps, and attribution metadata.",
        example: { path: "/api/weather", name: "weather" },
        response: {
          observed_at: 1798041000000,
          conditions: {
            station: "St. John's Intl",
            temp_c: -2.4,
            wind_kmh: 34,
            gust_kmh: 52,
            wind_dir: "NE",
          },
          alerts: [],
          radar: { frames: [] },
        },
      },
      {
        id: "weather-forecast",
        method: "GET",
        path: "/api/weather/forecast",
        title: "Short-range forecast",
        summary:
          "Hourly temperature, wind, and snow accumulation forecast grid from ECCC.",
        returns:
          "A forecast object with run timestamp, hourly steps, and spatial grids.",
        example: { path: "/api/weather/forecast", name: "forecast" },
        response: {
          run_at: 1798034400000,
          hours: [],
        },
      },
    ],
  },
  {
    id: "power",
    title: "Power",
    description:
      "newfoundland power live outages plus historical outage logs by area.",
    sourcePath: "apps/hub/src/feeds/power.ts",
    endpoints: [
      {
        id: "power",
        method: "GET",
        path: "/api/power",
        title: "Current power outages",
        summary:
          "Live Newfoundland Power outage polygons and customer counts across the province.",
        returns:
          "An object with current outages, affected customer totals, and last-updated timestamp.",
        example: { path: "/api/power", name: "power" },
        response: {
          updated_at: 1798041000000,
          customers_out: 412,
          outages: [],
        },
      },
      {
        id: "power-history",
        method: "GET",
        path: "/api/power/history",
        title: "Power outage history",
        summary:
          "Recent outage events and recurring areas over the last N days.",
        params: [
          {
            name: "days",
            type: "integer",
            description: "Look back this many days, 1–365. Default 7.",
          },
        ],
        returns: "Outage history summary and area records for the window.",
        example: {
          path: "/api/power/history",
          query: { days: "7" },
          name: "powerHistory",
        },
        response: {
          days: 7,
          outages: [],
        },
      },
      {
        id: "power-area",
        method: "GET",
        path: "/api/power/areas/:key",
        title: "Outage history for one area",
        summary:
          "Every recorded outage for a specific 16-hex-character Newfoundland Power area key.",
        params: [
          {
            name: "key",
            type: "string",
            required: true,
            description:
              "16-character lowercase hex area key from /power/history.",
          },
        ],
        returns: "An object with the area key and its recorded outages.",
        example: {
          path: "/api/power/areas/0123456789abcdef",
          name: "areaOutages",
        },
        response: {
          key: "0123456789abcdef",
          outages: [],
        },
      },
    ],
  },
  {
    id: "transit",
    title: "Transit",
    description:
      "st. john's metrobus live positions joined with gtfs routes and historical schedule lateness.",
    sourcePath: "apps/hub/src/feeds/transit.ts",
    endpoints: [
      {
        id: "transit",
        method: "GET",
        path: "/api/transit",
        title: "Live Metrobus vehicles",
        summary:
          "Current St. John's Metrobus positions, route assignments, and schedule adherence.",
        returns:
          "An object with live bus positions, route numbers, and lateness in seconds.",
        example: { path: "/api/transit", name: "transit" },
        response: {
          updated_at: 1798041000000,
          buses: [],
        },
      },
      {
        id: "transit-routes",
        method: "GET",
        path: "/api/transit/routes",
        title: "Metrobus routes",
        summary: "GTFS route metadata and line geometries for Metrobus.",
        returns: "An object listing routes and their polyline shapes.",
        example: { path: "/api/transit/routes", name: "routes" },
        response: {
          routes: [],
        },
      },
      {
        id: "transit-lateness",
        method: "GET",
        path: "/api/transit/lateness",
        title: "Metrobus lateness history",
        summary: "Historical schedule adherence summary over the last N days.",
        params: [
          {
            name: "days",
            type: "integer",
            description: "Look back this many days, 1–30. Default 1.",
          },
        ],
        returns:
          "Aggregated lateness buckets and route averages for the window.",
        example: {
          path: "/api/transit/lateness",
          query: { days: "1" },
          name: "lateness",
        },
        response: {
          days: 1,
          routes: [],
        },
      },
    ],
  },
  {
    id: "mcp",
    title: "MCP",
    description:
      "streamable http mcp server exposing plow proximity and recent street-pass tools.",
    sourcePath: "apps/hub/src/routers/plow/mcp.ts",
    endpoints: [
      {
        id: "mcp",
        method: "POST",
        path: "/mcp",
        title: "MCP server",
        summary:
          "A Model Context Protocol server over streamable HTTP, no session needed. plows_near (lat, lng, radius_km) lists vehicles near a point now; street_plowed_recently (lat, lng, hours) says whether a plow passed within about 60 m. Point any MCP client at the URL, or call it directly.",
        returns:
          "JSON-RPC 2.0, sent as one server-sent event. structuredContent holds the tool's result.",
        snippets: {
          curl: [
            "curl -X POST __ORIGIN__/mcp \\",
            '  -H "Content-Type: application/json" \\',
            '  -H "Accept: application/json, text/event-stream" \\',
            `  -d '${JSON.stringify(MCP_CALL)}'`,
          ].join("\n"),
          javascript: [
            'const res = await fetch("__ORIGIN__/mcp", {',
            '  method: "POST",',
            "  headers: {",
            '    "Content-Type": "application/json",',
            '    Accept: "application/json, text/event-stream",',
            "  },",
            `  body: JSON.stringify(${JSON.stringify(MCP_CALL, null, 2).replaceAll("\n", "\n  ")}),`,
            "});",
            "// The reply is one server-sent event: `data: {...}`.",
            "const text = await res.text();",
            'const reply = JSON.parse(text.slice(text.indexOf("{")));',
            "console.log(reply.result.structuredContent);",
          ].join("\n"),
          python: [
            "import json",
            "import requests",
            "",
            "res = requests.post(",
            '    "__ORIGIN__/mcp",',
            '    headers={"Accept": "application/json, text/event-stream"},',
            `    json=${JSON.stringify(MCP_CALL, null, 4).replaceAll("\n", "\n    ")},`,
            ")",
            "# The reply is one server-sent event: `data: {...}`.",
            'reply = json.loads(res.text[res.text.index("{"):])',
            'print(reply["result"]["structuredContent"])',
          ].join("\n"),
        },
        response: {
          jsonrpc: "2.0",
          id: 1,
          result: {
            structuredContent: {
              plowed: true,
              window_hours: 12,
              last_pass: "2026-12-22T12:32:42.000Z",
              passes: [
                {
                  source: "st_johns",
                  vehicle: "PICKUP",
                  type: "PICKUP",
                  last: "2026-12-22T12:32:42.000Z",
                },
              ],
            },
          },
        },
      },
    ],
  },
];

/** Map plumbing under /api that isn't offered publicly. */
export const PLOW_INTERNAL_API: readonly string[] = [
  // A Nominatim proxy for the search box; use Nominatim directly.
  "/api/search",
];

export const PLOW_API_ENDPOINTS: readonly ApiEndpoint[] =
  PLOW_API_GROUPS.flatMap((g) => g.endpoints);

export const PLOW_API_NOTICE =
  "Endpoints and response shapes can change without notice as the site changes. If you build on this, check back here, and update your code when something moves.";

export const PLOW_API_ERRORS: readonly { status: number; meaning: string }[] = [
  { status: 400, meaning: "A parameter is missing or out of range." },
  {
    status: 403,
    meaning:
      "Missing, generic, or browser User-Agent. Set a descriptive custom User-Agent (e.g. my-app/1.0 (you@example.com)).",
  },
  { status: 404, meaning: "No such camera, stream or frame." },
  {
    status: 502,
    meaning:
      "An upstream service (a feed, 511 or NTV) failed. Try again shortly.",
  },
  {
    status: 503,
    meaning: "This server isn't set up for that data (no 511 key).",
  },
];

function pythonValue(v: string): string {
  return /^\d+$/.test(v) ? v : JSON.stringify(v);
}

/** Map Plow's legacy `/api/*` paths to the RESTful `/{domain}/{resource}` paths on `api.harrhy.xyz`. */
const PUBLIC_API_PATH_REWRITES: readonly (readonly [RegExp, string])[] = [
  [/^\/api\/vehicles$/, "/plows/vehicles"],
  [/^\/api\/coverage$/, "/plows/coverage"],
  [/^\/api\/sources$/, "/plows/sources"],
  [/^\/camera-frames\//, "/cameras/frames/"],
  [/^\/api\/roads$/, "/roads/conditions"],
  [/^\/api\/road-events$/, "/roads/events"],
  [/^\/api\/snow-removal$/, "/streets/snow-removal"],
  [/^\/api\/power$/, "/power/outages"],
  [/^\/api\/power\/history$/, "/power/outages/history"],
  [/^\/api\/power\/areas\/([^/]+)$/, "/power/areas/$1/outages"],
  [/^\/api\/transit$/, "/transit/buses"],
];

/** Rewrite a Plow endpoint or example path for the RESTful `api.harrhy.xyz` host. */
export function publicApiPath(path: string, useApiHost = false): string {
  if (!useApiHost) return path;
  for (const [pattern, replacement] of PUBLIC_API_PATH_REWRITES) {
    if (pattern.test(path)) return path.replace(pattern, replacement);
  }
  return path.startsWith("/api/") ? path.slice(4) : path;
}

const EXAMPLE_USER_AGENT = "my-app/1.0 (you@example.com)";

/** Request snippets for one endpoint, in every language, against `origin`. */
export function requestSnippets(
  e: ApiEndpoint,
  origin: string,
  options?: { stripApiPrefix?: boolean },
): Readonly<Record<SnippetLanguage, string>> | null {
  const requireUa = Boolean(options?.stripApiPrefix);
  if (e.snippets) {
    if (!requireUa) {
      return {
        curl: e.snippets.curl.replaceAll("__ORIGIN__", origin),
        javascript: e.snippets.javascript.replaceAll("__ORIGIN__", origin),
        python: e.snippets.python.replaceAll("__ORIGIN__", origin),
      };
    }
    return {
      curl: e.snippets.curl
        .replaceAll("__ORIGIN__", origin)
        .replace(
          '  -H "Content-Type: application/json" \\',
          `  -H "User-Agent: ${EXAMPLE_USER_AGENT}" \\\n  -H "Content-Type: application/json" \\`,
        ),
      javascript: e.snippets.javascript
        .replaceAll("__ORIGIN__", origin)
        .replace(
          '    "Content-Type": "application/json",',
          `    "User-Agent": "${EXAMPLE_USER_AGENT}",\n    "Content-Type": "application/json",`,
        ),
      python: e.snippets.python
        .replaceAll("__ORIGIN__", origin)
        .replace(
          '    headers={"Accept": "application/json, text/event-stream"},',
          `    headers={"User-Agent": "${EXAMPLE_USER_AGENT}", "Accept": "application/json, text/event-stream"},`,
        ),
    };
  }
  const x = e.example;
  if (!x) return null;
  const query = Object.entries(x.query ?? {});
  const base = `${origin}${publicApiPath(x.path, options?.stripApiPrefix)}`;
  const url = query.length ? `${base}?${new URLSearchParams(x.query)}` : base;
  const uaCurl = requireUa ? `-H "User-Agent: ${EXAMPLE_USER_AGENT}" ` : "";
  const uaJsArg = requireUa
    ? `, { headers: { "User-Agent": "${EXAMPLE_USER_AGENT}" } }`
    : "";
  const uaPyArg = requireUa
    ? `, headers={"User-Agent": "${EXAMPLE_USER_AGENT}"}`
    : "";
  if (x.kind === "image") {
    return {
      curl: `curl ${uaCurl}-o camera.jpg "${url}"`,
      javascript: [
        `const res = await fetch("${url}"${uaJsArg});`,
        "const buf = Buffer.from(await res.arrayBuffer());",
        'await writeFile("camera.jpg", buf);',
      ].join("\n"),
      python: [
        "import requests",
        "",
        `res = requests.get("${url}"${uaPyArg})`,
        'open("camera.jpg", "wb").write(res.content)',
      ].join("\n"),
    };
  }
  return {
    curl: `curl ${uaCurl}"${url}"`,
    javascript: [
      ...(query.length
        ? [
            `const params = new URLSearchParams(${JSON.stringify(x.query)});`,
            `const res = await fetch(\`${base}?\${params}\`${uaJsArg});`,
          ]
        : [`const res = await fetch("${url}"${uaJsArg});`]),
      `const ${x.name} = await res.json();`,
    ].join("\n"),
    python: [
      "import requests",
      "",
      ...(query.length
        ? [
            "res = requests.get(",
            `    "${base}",`,
            `    params={${query.map(([k, v]) => `"${k}": ${pythonValue(v)}`).join(", ")}},`,
            ...(requireUa
              ? [`    headers={"User-Agent": "${EXAMPLE_USER_AGENT}"},`]
              : []),
            ")",
          ]
        : [`res = requests.get("${url}"${uaPyArg})`]),
      `${x.name} = res.json()`,
    ].join("\n"),
  };
}

/** The /llms.txt body for api.harrhy.xyz, generated from the same docs. */
export function publicApiLlmsTxt(origin: string): string {
  return [
    "# api.harrhy.xyz",
    "",
    "> APIs built from data my services already collect, cleaned up and archived in case anyone finds them useful. Custom User-Agent header required on data endpoints.",
    "",
    `Docs: ${origin}/. No API contract: ${PLOW_API_NOTICE}`,
    "",
    ...PLOW_API_GROUPS.flatMap((g) => [
      `## ${g.title}`,
      ...g.endpoints.map(
        (e) =>
          `- [${e.title}](${origin}/#${e.id}): ${e.method} ${publicApiPath(e.path, true)}. ${e.summary}`,
      ),
      "",
    ]),
  ].join("\n");
}

/** The /llms.txt body, generated from the same docs. */
export function plowLlmsTxt(origin: string): string {
  return [
    "# Where the Plow",
    "",
    "> Real-time and historical snowplow tracking for Newfoundland: St. John's, Mount Pearl, Paradise, Conception Bay South, Torbay, Corner Brook, and Provincial routes.",
    "",
    `Docs: ${origin}/api. No API contract: ${PLOW_API_NOTICE}`,
    "",
    ...PLOW_API_GROUPS.flatMap((g) => [
      `## ${g.title}`,
      ...g.endpoints.map(
        (e) =>
          `- [${e.title}](${origin}/api#${e.id}): ${e.method} ${e.path}. ${e.summary}`,
      ),
      "",
    ]),
  ].join("\n");
}
