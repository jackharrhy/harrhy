/**
 * Canonical REST API documentation for `api.harrhy.xyz`.
 *
 * Follows Microsoft REST API Guidelines:
 * - Plural resource collections under `/{domain}/{resource}`
 * - Filtering & time windows via query params (`?days=`, `?since=&until=`, `?area=`, `?source=`)
 * - Cursor pagination (`?limit=&cursor=`) with `{ value, count, total, nextLink }`
 *   (or `{ type: "FeatureCollection", features, count, total, nextLink }` for GeoJSON)
 * - Uniform error envelope: `{ error: { code, message, target? } }`
 */

interface PublicApiParam {
  readonly name: string;
  readonly type: string;
  readonly required?: boolean;
  readonly description: string;
}

interface PublicApiExample {
  readonly path: string;
  readonly query?: Readonly<Record<string, string>>;
  readonly name: string;
  readonly kind?: "json" | "image";
}

export type SnippetLanguage = "curl" | "javascript" | "python";

export interface PublicApiEndpoint {
  readonly id: string;
  readonly method: "GET" | "POST";
  readonly path: string;
  readonly title: string;
  readonly summary: string;
  readonly params?: readonly PublicApiParam[];
  readonly returns: string;
  readonly example?: PublicApiExample;
  readonly snippets?: Readonly<Record<SnippetLanguage, string>>;
  readonly response?: unknown;
}

export interface PublicApiGroup {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly sourcePath: string;
  readonly endpoints: readonly PublicApiEndpoint[];
}

const EXAMPLE_USER_AGENT = "my-app/1.0 (you@example.com)";

export const PUBLIC_API_NOTICE =
  "Endpoints and response shapes can change without notice as my services change. If you build on this, drop your email in that section so I can reach out before breaking things.";

export const PUBLIC_API_ERRORS: readonly {
  status: number;
  code: string;
  meaning: string;
}[] = [
  {
    status: 400,
    code: "InvalidParameter",
    meaning:
      "A query or path parameter is missing, malformed, or out of range.",
  },
  {
    status: 403,
    code: "UserAgentRequired",
    meaning:
      "Missing, generic, or browser User-Agent header. Send a descriptive custom User-Agent.",
  },
  {
    status: 404,
    code: "NotFound",
    meaning: "No matching camera, street, or archived frame.",
  },
  {
    status: 429,
    code: "RateLimited",
    meaning: "Too many requests from this client; back off and retry.",
  },
  {
    status: 502,
    code: "UpstreamUnavailable",
    meaning: "An upstream data feed failed. Try again shortly.",
  },
  {
    status: 503,
    code: "NotConfigured",
    meaning: "This server is not configured for that upstream source.",
  },
];

const PAGINATION_PARAMS: readonly PublicApiParam[] = [
  {
    name: "limit",
    type: "integer",
    description: "Max items to return in this page (default 100, max 1000).",
  },
  {
    name: "cursor",
    type: "string",
    description: "Opaque pagination cursor returned in nextLink.",
  },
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

export const PUBLIC_API_GROUPS: readonly PublicApiGroup[] = [
  {
    id: "plows",
    title: "Plows",
    description:
      "live avl positions and up to 7 days of cleaned vehicle trails across municipal and provincial snowplow feeds.",
    sourcePath: "apps/hub/src/plow/sources.ts",
    endpoints: [
      {
        id: "plow-vehicles",
        method: "GET",
        path: "/plows/vehicles",
        title: "List live vehicles",
        summary:
          "Every vehicle currently reporting across all sources. Supports ETag revalidation and pagination.",
        params: [
          {
            name: "source",
            type: "string",
            description: "Filter to one source id (e.g. st_johns, provincial).",
          },
          ...PAGINATION_PARAMS,
        ],
        returns:
          "GeoJSON FeatureCollection of Points with count, total, and nextLink.",
        example: { path: "/plows/vehicles", name: "vehicles" },
        response: {
          type: "FeatureCollection",
          count: 1,
          total: 42,
          nextLink: "https://api.harrhy.xyz/plows/vehicles?limit=1&cursor=MQ",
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
        id: "plow-trails",
        method: "GET",
        path: "/plows/trails",
        title: "List historical vehicle trails",
        summary:
          "Where vehicles have been over a window of up to 7 days, one LineString trail per vehicle.",
        params: [
          {
            name: "hours",
            type: "integer",
            description: "Look back this many hours (1–168). Default 24.",
          },
          {
            name: "since",
            type: "ms | ISO 8601",
            description: "Window start. Use with until instead of hours.",
          },
          {
            name: "until",
            type: "ms | ISO 8601",
            description: "Window end (max 7 days after since).",
          },
          {
            name: "source",
            type: "string",
            description: "Comma-separated source ids.",
          },
          {
            name: "vehicle",
            type: "string",
            description: "Filter to one vehicle_id.",
          },
          {
            name: "bbox",
            type: "west,south,east,north",
            description: "Only trails intersecting this bounding box.",
          },
          ...PAGINATION_PARAMS,
        ],
        returns:
          "GeoJSON FeatureCollection of LineStrings with count, total, and nextLink.",
        example: {
          path: "/plows/trails",
          query: { hours: "6", source: "st_johns" },
          name: "trails",
        },
        response: {
          type: "FeatureCollection",
          count: 1,
          total: 18,
          nextLink: null,
          features: [
            {
              type: "Feature",
              geometry: {
                type: "LineString",
                coordinates: [
                  [-52.7126, 47.5615],
                  [-52.7102, 47.5624],
                ],
              },
              properties: {
                source: "st_johns",
                vehicle_id: "10838",
                point_count: 2,
              },
            },
          ],
        },
      },
      {
        id: "plow-sources",
        method: "GET",
        path: "/plows/sources",
        title: "List AVL sources",
        summary:
          "Configured municipal and provincial AVL feeds with current poll health and vehicle counts.",
        params: PAGINATION_PARAMS,
        returns: "Paginated collection of source objects.",
        example: { path: "/plows/sources", name: "sources" },
        response: {
          count: 1,
          total: 7,
          nextLink: null,
          value: [
            {
              id: "st_johns",
              name: "St. John's",
              health: "ok",
              vehicleCount: 14,
              lastSuccessAt: 1797954589745,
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
        path: "/cameras",
        title: "List cameras",
        summary:
          "Every tracked 511 NL highway camera and NTV webcam with coordinates, live image link, and archive summary.",
        params: [
          {
            name: "provider",
            type: "string",
            description: "Filter by provider (e.g. nl511, ntv).",
          },
          ...PAGINATION_PARAMS,
        ],
        returns: "Paginated collection of camera summaries.",
        example: { path: "/cameras", name: "cameras" },
        response: {
          credit: "511 NL · NTV",
          count: 1,
          total: 64,
          nextLink: null,
          value: [
            {
              id: "nl511:6",
              provider: "nl511",
              name: "TCH @ Outer Ring Road",
              lng: -52.78,
              lat: 47.55,
              state: "active",
              live_image: "/cameras/nl511%3A6/live.jpg",
              archived: true,
              total_frames: 480,
            },
          ],
        },
      },
      {
        id: "get-camera",
        method: "GET",
        path: "/cameras/:id",
        title: "Get camera details & coverage",
        summary:
          "Metadata, resolved live HLS stream URL (if any), and daily archive frame coverage for one camera.",
        params: [
          {
            name: "id",
            type: "string",
            required: true,
            description: "URL-encoded camera id (e.g. nl511%3A6).",
          },
        ],
        returns:
          "Camera object with live_image, stream, and daily coverage breakdown.",
        example: { path: "/cameras/nl511%3A6", name: "camera" },
        response: {
          id: "nl511:6",
          name: "TCH @ Outer Ring Road",
          provider: "nl511",
          state: "active",
          live_image: "/cameras/nl511%3A6/live.jpg",
          stream: null,
          coverage: {
            timezone: "America/St_Johns",
            total_frames: 480,
            first_frame_at: 1797000000000,
            last_frame_at: 1798041000000,
            days: [
              {
                day_local: "2026-12-27",
                frame_count: 48,
                first_at: 1798342200000,
                last_at: 1798401000000,
              },
            ],
          },
        },
      },
      {
        id: "camera-frames",
        method: "GET",
        path: "/cameras/:id/frames",
        title: "List archived camera frames",
        summary:
          "Archived frames for one camera in a time window (up to 366 days), with direct frame URLs.",
        params: [
          {
            name: "id",
            type: "string",
            required: true,
            description: "URL-encoded camera id.",
          },
          {
            name: "hours",
            type: "integer",
            description: "Look back this many hours (default 24).",
          },
          {
            name: "since",
            type: "ms | ISO 8601",
            description: "Window start. Overrides hours.",
          },
          {
            name: "until",
            type: "ms | ISO 8601",
            description: "Window end (defaults to now).",
          },
          ...PAGINATION_PARAMS,
        ],
        returns: "Paginated collection of archived frame descriptors.",
        example: {
          path: "/cameras/ntv%3Aharbour/frames",
          query: { hours: "24", limit: "50" },
          name: "frames",
        },
        response: {
          id: "ntv:harbour",
          since: 1798314600000,
          until: 1798401000000,
          count: 1,
          total: 48,
          nextLink: null,
          value: [
            {
              at: 1798401000000,
              url: "/cameras/frames/ntv/harbour/2026-12-27/1798401000.jpg",
              content_type: "image/jpeg",
              bytes: 84210,
            },
          ],
        },
      },
      {
        id: "camera-live",
        method: "GET",
        path: "/cameras/:id/live.jpg",
        title: "Get live camera still",
        summary: "Proxied live JPEG still for a camera.",
        params: [
          {
            name: "id",
            type: "string",
            required: true,
            description: "URL-encoded camera id.",
          },
        ],
        returns: "image/jpeg bytes.",
        example: {
          path: "/cameras/nl511%3A6/live.jpg",
          name: "still",
          kind: "image",
        },
      },
      {
        id: "camera-frame-bytes",
        method: "GET",
        path: "/cameras/frames/*key",
        title: "Get archived frame bytes",
        summary:
          "Immutable archived JPEG or H.264 frame returned by /cameras/:id/frames.",
        returns: "Image or media bytes with long-lived Cache-Control.",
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
        path: "/roads/conditions",
        title: "List winter road conditions",
        summary: "Provincial highway winter surface and visibility conditions.",
        params: PAGINATION_PARAMS,
        returns:
          "GeoJSON FeatureCollection of highway segments with count, total, and nextLink.",
        example: { path: "/roads/conditions", name: "conditions" },
        response: {
          type: "FeatureCollection",
          credit: "511 NL",
          count: 1,
          total: 120,
          nextLink: null,
          features: [
            {
              type: "Feature",
              geometry: {
                type: "LineString",
                coordinates: [
                  [-52.8, 47.5],
                  [-52.7, 47.56],
                ],
              },
              properties: { id: 108, condition: "Partly Snow Covered" },
            },
          ],
        },
      },
      {
        id: "road-events",
        method: "GET",
        path: "/roads/events",
        title: "List road events",
        summary: "Active 511 NL incidents, construction, and road closures.",
        params: PAGINATION_PARAMS,
        returns:
          "GeoJSON FeatureCollection of road events with count, total, and nextLink.",
        example: { path: "/roads/events", name: "events" },
        response: {
          type: "FeatureCollection",
          credit: "511 NL",
          count: 1,
          total: 12,
          nextLink: null,
          features: [
            {
              type: "Feature",
              geometry: { type: "Point", coordinates: [-52.71, 47.56] },
              properties: { id: 985, severity: "Moderate" },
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
        id: "list-streets",
        method: "GET",
        path: "/streets",
        title: "List street segments with last plow pass",
        summary:
          "St. John's street segments with clearing priority and the most recent matched plow pass timestamp (last_passed_at).",
        params: [
          {
            name: "priority",
            type: "integer",
            description: "Filter by clearing priority (e.g. 1, 2, 3).",
          },
          ...PAGINATION_PARAMS,
        ],
        returns:
          "GeoJSON FeatureCollection of street LineStrings with count, total, and nextLink.",
        example: {
          path: "/streets",
          query: { limit: "25" },
          name: "streets",
        },
        response: {
          type: "FeatureCollection",
          credit: "City of St. John's",
          count: 1,
          total: 2150,
          nextLink: "https://api.harrhy.xyz/streets?limit=25&cursor=MjU",
          features: [
            {
              type: "Feature",
              id: 1,
              geometry: {
                type: "LineString",
                coordinates: [
                  [-52.71, 47.56],
                  [-52.7, 47.565],
                ],
              },
              properties: {
                id: 1,
                name: "Water Street",
                priority: 1,
                last_passed_at: 1798390000000,
              },
            },
          ],
        },
      },
      {
        id: "street-passes",
        method: "GET",
        path: "/streets/:id/passes",
        title: "List plow passes for one street",
        summary:
          "Every recorded plow pass along a specific St. John's street segment over the past week, newest first.",
        params: [
          {
            name: "id",
            type: "integer",
            required: true,
            description: "Street segment id from /streets.",
          },
          ...PAGINATION_PARAMS,
        ],
        returns: "Paginated array of epoch-ms pass timestamps.",
        example: { path: "/streets/1/passes", name: "passes" },
        response: {
          id: 1,
          count: 2,
          total: 2,
          nextLink: null,
          value: [1798390000000, 1798354000000],
        },
      },
      {
        id: "street-snow-removal",
        method: "GET",
        path: "/streets/snow-removal",
        title: "List snow-removal notices",
        summary:
          "Active and upcoming City of St. John's snow-removal parking ban notices.",
        params: PAGINATION_PARAMS,
        returns: "Paginated collection of snow-removal notice objects.",
        example: { path: "/streets/snow-removal", name: "notices" },
        response: {
          credit: "City of St. John's",
          count: 1,
          total: 1,
          nextLink: null,
          value: [
            {
              id: 186,
              starts_at: 1798416000000,
              ends_at: 1798444800000,
            },
          ],
        },
      },
    ],
  },
  {
    id: "power",
    title: "Power",
    description:
      "newfoundland power live outages plus historical outage logs by time window or area.",
    sourcePath: "apps/hub/src/feeds/power.ts",
    endpoints: [
      {
        id: "power-outages",
        method: "GET",
        path: "/power/outages",
        title: "List power outages (live, historical, or by area)",
        summary:
          "One collection for Newfoundland Power outages. Returns active outages by default; pass days or since/until for historical outages, or area to filter to one area key.",
        params: [
          {
            name: "days",
            type: "integer",
            description:
              "Return historical outages from the last N days (1–365). Omit for active outages.",
          },
          {
            name: "since",
            type: "ms | ISO 8601",
            description: "Window start for historical outages.",
          },
          {
            name: "until",
            type: "ms | ISO 8601",
            description: "Window end for historical outages.",
          },
          {
            name: "area",
            type: "string",
            description:
              "16-char lowercase hex area key to filter outages to one area.",
          },
          ...PAGINATION_PARAMS,
        ],
        returns:
          "Paginated collection of outage objects with mode (active | history | area), count, total, and nextLink.",
        example: {
          path: "/power/outages",
          query: { days: "7", limit: "25" },
          name: "outages",
        },
        response: {
          mode: "history",
          days: 7,
          count: 1,
          total: 14,
          nextLink: null,
          value: [
            {
              id: "outage-1",
              customers: 120,
              started_at: 1798380000000,
              ended_at: 1798387200000,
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
        path: "/weather",
        title: "Get current weather & alerts",
        summary:
          "Latest Environment and Climate Change Canada observations, active severe-weather alert polygons, and radar scan timestamps.",
        returns:
          "Object containing conditions, alerts, and radar scan timestamps.",
        example: { path: "/weather", name: "weather" },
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
        },
      },
      {
        id: "weather-forecast",
        method: "GET",
        path: "/weather/forecast",
        title: "Get short-range forecast",
        summary:
          "Hourly temperature, wind, and snow accumulation forecast grid from ECCC.",
        returns: "Forecast object with run timestamp and hourly steps.",
        example: { path: "/weather/forecast", name: "forecast" },
        response: {
          run_at: 1798034400000,
          hours: [],
        },
      },
    ],
  },
  {
    id: "transit",
    title: "Transit",
    description:
      "st. john's metrobus live positions joined with gtfs routes and optional schedule lateness history.",
    sourcePath: "apps/hub/src/feeds/transit.ts",
    endpoints: [
      {
        id: "transit-buses",
        method: "GET",
        path: "/transit/buses",
        title: "List live Metrobus vehicles",
        summary:
          "Current St. John's Metrobus positions, route assignments, schedule adherence, and service notices.",
        params: [
          {
            name: "route",
            type: "string",
            description: "Filter to one route number (e.g. 2, 10).",
          },
          ...PAGINATION_PARAMS,
        ],
        returns:
          "Paginated collection of live bus objects with polled_at, notices, count, total, and nextLink.",
        example: { path: "/transit/buses", name: "buses" },
        response: {
          polled_at: 1798041000000,
          count: 1,
          total: 24,
          nextLink: null,
          notices: [],
          value: [],
        },
      },
      {
        id: "transit-routes",
        method: "GET",
        path: "/transit/routes",
        title: "List Metrobus routes (with optional lateness history)",
        summary:
          "GTFS route metadata and MultiLineString geometries. Pass days=1..30 to include historical schedule lateness polls.",
        params: [
          {
            name: "days",
            type: "integer",
            description:
              "Optional lateness history window in days (1–30). Omit to return routes only.",
          },
          ...PAGINATION_PARAMS,
        ],
        returns:
          "GeoJSON FeatureCollection of routes with count, total, nextLink, and optional lateness summary.",
        example: {
          path: "/transit/routes",
          query: { days: "1" },
          name: "routes",
        },
        response: {
          type: "FeatureCollection",
          count: 1,
          total: 22,
          nextLink: null,
          features: [],
          lateness: { since: 1798314600000, polls: [] },
        },
      },
    ],
  },
  {
    id: "closures",
    title: "Closures",
    description:
      "nl school closures, storm notices, and historical school closure counts.",
    sourcePath: "apps/hub/src/feeds/closures.ts",
    endpoints: [
      {
        id: "closures",
        method: "GET",
        path: "/closures",
        title: "List closures (active or historical)",
        summary:
          "Active school closures and municipal/MUN storm notices by default. Pass days=1..365 (or since/until) for historical school closures.",
        params: [
          {
            name: "days",
            type: "integer",
            description:
              "Return historical school closures over the last N days (1–365). Omit for active closures.",
          },
          {
            name: "since",
            type: "ms | ISO 8601",
            description: "Window start for historical school closures.",
          },
          {
            name: "until",
            type: "ms | ISO 8601",
            description: "Window end for historical school closures.",
          },
          ...PAGINATION_PARAMS,
        ],
        returns:
          "Active schools & notices (mode: active), or paginated historical school closures (mode: history).",
        example: {
          path: "/closures",
          query: { days: "30" },
          name: "closures",
        },
        response: {
          mode: "history",
          days: 30,
          credit: "NL Schools",
          count: 1,
          total: 12,
          nextLink: null,
          value: [
            {
              name: "Immaculate Conception Primary",
              town: "Colliers",
              status: "Closed",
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
        path: "/ferries",
        title: "List ferry statuses",
        summary:
          "Provincial ferry terminals from 511 NL with latest service status.",
        params: PAGINATION_PARAMS,
        returns:
          "GeoJSON FeatureCollection of terminal points with count, total, and nextLink.",
        example: { path: "/ferries", name: "ferries" },
        response: {
          type: "FeatureCollection",
          credit: "511 NL",
          count: 1,
          total: 8,
          nextLink: null,
          features: [
            {
              type: "Feature",
              geometry: { type: "Point", coordinates: [-52.8949, 47.6268] },
              properties: {
                id: "601",
                port: "Portugal Cove",
                status: "In Service Off Schedule",
              },
            },
          ],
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
          "Model Context Protocol server over streamable HTTP (no session needed). Exposes plows_near and street_plowed_recently.",
        returns: "JSON-RPC 2.0 as a server-sent event with structuredContent.",
        snippets: {
          curl: [
            "curl -X POST __ORIGIN__/mcp \\",
            `  -H "User-Agent: ${EXAMPLE_USER_AGENT}" \\`,
            '  -H "Content-Type: application/json" \\',
            '  -H "Accept: application/json, text/event-stream" \\',
            `  -d '${JSON.stringify(MCP_CALL)}'`,
          ].join("\n"),
          javascript: [
            'const res = await fetch("__ORIGIN__/mcp", {',
            '  method: "POST",',
            "  headers: {",
            `    "User-Agent": "${EXAMPLE_USER_AGENT}",`,
            '    "Content-Type": "application/json",',
            '    Accept: "application/json, text/event-stream",',
            "  },",
            `  body: JSON.stringify(${JSON.stringify(MCP_CALL, null, 2).replaceAll("\n", "\n  ")}),`,
            "});",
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
            `    headers={"User-Agent": "${EXAMPLE_USER_AGENT}", "Accept": "application/json, text/event-stream"},`,
            `    json=${JSON.stringify(MCP_CALL, null, 4).replaceAll("\n", "\n    ")},`,
            ")",
            'reply = json.loads(res.text[res.text.index("{"):])',
            'print(reply["result"]["structuredContent"])',
          ].join("\n"),
        },
      },
    ],
  },
];

function pythonValue(v: string): string {
  return /^\d+$/.test(v) ? v : JSON.stringify(v);
}

export function publicRequestSnippets(
  e: PublicApiEndpoint,
  origin: string,
): Readonly<Record<SnippetLanguage, string>> | null {
  if (e.snippets) {
    return {
      curl: e.snippets.curl.replaceAll("__ORIGIN__", origin),
      javascript: e.snippets.javascript.replaceAll("__ORIGIN__", origin),
      python: e.snippets.python.replaceAll("__ORIGIN__", origin),
    };
  }
  const x = e.example;
  if (!x) return null;
  const query = Object.entries(x.query ?? {});
  const base = `${origin}${x.path}`;
  const url = query.length ? `${base}?${new URLSearchParams(x.query)}` : base;
  if (x.kind === "image") {
    return {
      curl: `curl -H "User-Agent: ${EXAMPLE_USER_AGENT}" -o camera.jpg "${url}"`,
      javascript: [
        `const res = await fetch("${url}", { headers: { "User-Agent": "${EXAMPLE_USER_AGENT}" } });`,
        "const buf = Buffer.from(await res.arrayBuffer());",
        'await writeFile("camera.jpg", buf);',
      ].join("\n"),
      python: [
        "import requests",
        "",
        `res = requests.get("${url}", headers={"User-Agent": "${EXAMPLE_USER_AGENT}"})`,
        'open("camera.jpg", "wb").write(res.content)',
      ].join("\n"),
    };
  }
  return {
    curl: `curl -H "User-Agent: ${EXAMPLE_USER_AGENT}" "${url}"`,
    javascript: [
      ...(query.length
        ? [
            `const params = new URLSearchParams(${JSON.stringify(x.query)});`,
            `const res = await fetch(\`${base}?\${params}\`, { headers: { "User-Agent": "${EXAMPLE_USER_AGENT}" } });`,
          ]
        : [
            `const res = await fetch("${url}", { headers: { "User-Agent": "${EXAMPLE_USER_AGENT}" } });`,
          ]),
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
            `    headers={"User-Agent": "${EXAMPLE_USER_AGENT}"},`,
            ")",
          ]
        : [
            `res = requests.get("${url}", headers={"User-Agent": "${EXAMPLE_USER_AGENT}"})`,
          ]),
      `${x.name} = res.json()`,
    ].join("\n"),
  };
}

export function publicApiLlmsTxt(origin: string): string {
  return [
    "# api.harrhy.xyz",
    "",
    "> REST APIs built from data my services already collect. Custom User-Agent required on data endpoints. Collections return { value, count, total, nextLink } (or GeoJSON FeatureCollection with count, total, nextLink) and errors return { error: { code, message, target? } }.",
    "",
    `Docs: ${origin}/. No API contract: ${PUBLIC_API_NOTICE}`,
    "",
    ...PUBLIC_API_GROUPS.flatMap((g) => [
      `## ${g.title}`,
      ...g.endpoints.map(
        (e) =>
          `- [${e.title}](${origin}/#${e.id}): ${e.method} ${e.path}. ${e.summary}`,
      ),
      "",
    ]),
  ].join("\n");
}
