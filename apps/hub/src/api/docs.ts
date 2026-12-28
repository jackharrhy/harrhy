/** Public API docs for `api.harrhy.xyz`. */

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
    meaning:
      "Per-IP rate limit exceeded (120 req/min on data endpoints, 60 req/min on /mcp). Check Retry-After and RateLimit-* headers.",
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
    name: "call_endpoint",
    arguments: { path: "/weather", query: { days: 7 } },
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
      "511 nl highway cameras and city of st. john's road cameras with live stills and a rolling archive of frames stored every 30 minutes.",
    sourcePath: "apps/hub/src/orbs/cameras/client.ts",
    endpoints: [
      {
        id: "list-cameras",
        method: "GET",
        path: "/cameras",
        title: "List cameras",
        summary:
          "Every tracked 511 NL highway camera and City of St. John's road camera with coordinates, live image link, and archive summary.",
        params: [
          {
            name: "provider",
            type: "string",
            description: "Filter by provider (gov_nl, city).",
          },
          ...PAGINATION_PARAMS,
        ],
        returns: "Paginated collection of camera summaries.",
        example: { path: "/cameras", name: "cameras" },
        response: {
          credit: "511 NL · City of St. John's",
          count: 1,
          total: 64,
          nextLink: null,
          value: [
            {
              id: "nl511:6",
              provider: "gov_nl",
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
          path: "/cameras/nl511%3A6/frames",
          query: { hours: "24", limit: "50" },
          name: "frames",
        },
        response: {
          id: "nl511:6",
          since: 1798314600000,
          until: 1798401000000,
          count: 1,
          total: 48,
          nextLink: null,
          value: [
            {
              at: 1798401000000,
              url: "/cameras/frames/plow/cameras/nl511-6/2026-12-27/120000.jpg",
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
          "Immutable archived JPEG frame returned by /cameras/:id/frames.",
        returns: "image/jpeg bytes with long-lived Cache-Control.",
      },
    ],
  },
  {
    id: "roads",
    title: "Roads",
    description:
      "normalized 511 nl winter road conditions and road events as geojson.",
    sourcePath: "apps/hub/src/orbs/roads/client.ts",
    endpoints: [
      {
        id: "road-conditions",
        method: "GET",
        path: "/roads/conditions",
        title: "List winter road conditions (active or history)",
        summary:
          "Provincial highway winter surface and visibility conditions. Pass include=history or days/since/until for historical condition spans.",
        params: [
          {
            name: "include",
            type: "string",
            description: "Set to 'history' to include past condition spans.",
          },
          {
            name: "days",
            type: "integer",
            description:
              "Lookback window in days (1–365) for condition history.",
          },
          {
            name: "since",
            type: "ms | ISO 8601",
            description: "Window start for condition history.",
          },
          {
            name: "until",
            type: "ms | ISO 8601",
            description: "Window end for condition history.",
          },
          ...PAGINATION_PARAMS,
        ],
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
        title: "List road events (active or history)",
        summary:
          "Active 511 NL incidents, construction, and road closures. Pass include=history or days/since/until for past events.",
        params: [
          {
            name: "include",
            type: "string",
            description: "Set to 'history' to include past road events.",
          },
          {
            name: "days",
            type: "integer",
            description: "Lookback window in days (1–365) for event history.",
          },
          {
            name: "since",
            type: "ms | ISO 8601",
            description: "Window start for event history.",
          },
          {
            name: "until",
            type: "ms | ISO 8601",
            description: "Window end for event history.",
          },
          ...PAGINATION_PARAMS,
        ],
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
    sourcePath: "apps/hub/src/orbs/streets/client.ts",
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
    id: "weather",
    title: "Weather",
    description:
      "eccc conditions, active alert polygons, radar frame timestamps, and hourly forecast grids.",
    sourcePath: "apps/hub/src/orbs/weather/client.ts",
    endpoints: [
      {
        id: "weather",
        method: "GET",
        path: "/weather",
        title: "Get current weather & alerts (or historical observations)",
        summary:
          "Latest Environment and Climate Change Canada observations, active severe-weather alert polygons, and radar scan timestamps. Pass days or since/until (+ optional station) for historical observations and alerts.",
        params: [
          {
            name: "days",
            type: "integer",
            description:
              "Return historical station observations and alerts from the last N days (1–365).",
          },
          {
            name: "since",
            type: "ms | ISO 8601",
            description: "Window start for historical weather observations.",
          },
          {
            name: "until",
            type: "ms | ISO 8601",
            description: "Window end for historical weather observations.",
          },
          {
            name: "station",
            type: "string",
            description: "Optional ECCC station_id filter in history mode.",
          },
          ...PAGINATION_PARAMS,
        ],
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
    sourcePath: "apps/hub/src/orbs/transit/client.ts",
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
      {
        id: "transit-bulletins",
        method: "GET",
        path: "/transit/bulletins",
        title: "List Metrobus service bulletins & route detours",
        summary:
          "Active Metrobus service bulletins paired with FleetView route detour notices. Pass include=history or days/since/until to include expired bulletin spans.",
        params: [
          {
            name: "include",
            type: "string",
            description:
              "Set to 'history' to include past bulletins that have since been removed.",
          },
          {
            name: "days",
            type: "integer",
            description:
              "Lookback window in days (1–365) for bulletin history.",
          },
          {
            name: "since",
            type: "ms | ISO 8601",
            description: "Window start for bulletin history.",
          },
          {
            name: "until",
            type: "ms | ISO 8601",
            description: "Window end for bulletin history.",
          },
          ...PAGINATION_PARAMS,
        ],
        returns:
          "Paginated collection of bulletins ({ value, count, total, nextLink }) with active route_notices and span timestamps.",
        example: { path: "/transit/bulletins", name: "transit-bulletins" },
        response: {
          mode: "active",
          credit: "Metrobus Transit (St. John's)",
          fetched_at: "2026-12-28T02:00:00.000Z",
          url: "https://www.metrobusmobile.com/bulletins.asp",
          route_notices: [],
          count: 1,
          total: 4,
          nextLink: null,
          value: [
            {
              id: "tibbs-eve-free-rides-after-6-pm",
              title: "Tibb's Eve - Free Rides after 6 PM",
              updated_at: "12/18/2026 3:24:00 PM",
              body: "Metrobus and the NLC are partnering to provide free rides...",
              url: "https://www.metrobusmobile.com/bulletins.asp",
              active: true,
              first_seen_at: 1798400000000,
              last_seen_at: 1798425000000,
              gone_at: null,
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
      "nl school closures, storm notices, and historical school closure counts.",
    sourcePath: "apps/hub/src/orbs/closures/client.ts",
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
    sourcePath: "apps/hub/src/orbs/ferries/client.ts",
    endpoints: [
      {
        id: "ferries",
        method: "GET",
        path: "/ferries",
        title: "List ferry statuses (active or history)",
        summary:
          "Provincial ferry terminals from 511 NL with latest service status. Pass include=history or days/since/until for historical status spans.",
        params: [
          {
            name: "include",
            type: "string",
            description: "Set to 'history' to include past ferry status spans.",
          },
          {
            name: "days",
            type: "integer",
            description: "Lookback window in days (1–365) for status history.",
          },
          {
            name: "since",
            type: "ms | ISO 8601",
            description: "Window start for status history.",
          },
          {
            name: "until",
            type: "ms | ISO 8601",
            description: "Window end for status history.",
          },
          ...PAGINATION_PARAMS,
        ],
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
    id: "nl-events",
    title: "St. John's & NL events",
    description:
      "consolidated upcoming local events from silicon harbour and st. john's city council — with chunkable .ics calendar subscriptions.",
    sourcePath: "apps/hub/src/api/nl-events.ts",
    endpoints: [
      {
        id: "nl-events-list",
        method: "GET",
        path: "/nl/events",
        title: "List consolidated NL & St. John's events",
        summary:
          "Normalized upcoming local events filterable by source (siliconharbour, stjohns-council) or category (tech, council).",
        params: [
          {
            name: "source",
            type: "string",
            description:
              "Filter to one source: siliconharbour or stjohns-council.",
          },
          {
            name: "category",
            type: "string",
            description: "Filter to one category: tech or council.",
          },
          ...PAGINATION_PARAMS,
        ],
        returns:
          "Paginated event collection with coordinates and source metadata.",
        example: {
          path: "/nl/events",
          query: { limit: "20" },
          name: "events",
        },
      },
      {
        id: "nl-events-ics",
        method: "GET",
        path: "/nl/events.ics",
        title: "Subscribe to NL events as iCalendar (.ics)",
        summary:
          "RFC 5545 iCalendar feed filterable by source or category so you can subscribe to specific chunks in Apple Calendar or Google Calendar.",
        params: [
          {
            name: "source",
            type: "string",
            description: "Optional source filter.",
          },
          {
            name: "category",
            type: "string",
            description: "Optional category filter (tech, council).",
          },
        ],
        returns: "text/calendar (.ics) document.",
        example: {
          path: "/nl/events.ics",
          query: { category: "council" },
          name: "ics",
        },
      },
    ],
  },
  {
    id: "nl-tides",
    title: "NL harbour tides",
    description:
      "live water levels and 48-hour high/low tide predictions across all 6 operating canadian hydrographic service (chs) stations in newfoundland & labrador (informational only — not for navigation).",
    sourcePath: "apps/hub/src/orbs/marine/client.ts",
    endpoints: [
      {
        id: "nl-tides-list",
        method: "GET",
        path: "/nl/tides",
        title: "List NL tide stations & predictions (or history)",
        summary:
          "Live observed water levels and upcoming high/low tide extremes across operating NL CHS stations. Pass days or since/until for historical observed water-level readings.",
        params: [
          {
            name: "station",
            type: "string",
            description:
              "Optional CHS station code (e.g. 00905 for St. John's).",
          },
          {
            name: "days",
            type: "integer",
            description:
              "Return historical observed readings from the last N days (1–365).",
          },
          {
            name: "since",
            type: "ms | ISO 8601",
            description: "Window start for historical tide readings.",
          },
          {
            name: "until",
            type: "ms | ISO 8601",
            description: "Window end for historical tide readings.",
          },
          ...PAGINATION_PARAMS,
        ],
        returns:
          "Paginated collection ({ mode, value, count, total, nextLink }) of live stations or historical observations.",
        example: {
          path: "/nl/tides",
          query: { station: "00905" },
          name: "tides",
        },
      },
      {
        id: "nl-buoys-list",
        method: "GET",
        path: "/nl/buoys",
        title: "List SmartAtlantic NL ocean buoys (or history)",
        summary:
          "Live SmartAtlantic / CIOOS Atlantic ERDDAP buoys across NL with wave height, surface currents, wind, and sea temperature. Pass days or since/until for historical observations.",
        params: [
          {
            name: "buoy",
            type: "string",
            description:
              "Optional SmartAtlantic buoy dataset id (e.g. SMA_st_johns).",
          },
          {
            name: "days",
            type: "integer",
            description:
              "Return historical observations from the last N days (1–365).",
          },
          {
            name: "since",
            type: "ms | ISO 8601",
            description: "Window start for historical buoy observations.",
          },
          {
            name: "until",
            type: "ms | ISO 8601",
            description: "Window end for historical buoy observations.",
          },
          ...PAGINATION_PARAMS,
        ],
        returns:
          "Paginated collection ({ mode, value, count, total, nextLink }) of live buoys or historical observations.",
        example: { path: "/nl/buoys", name: "buoys" },
      },
    ],
  },
  {
    id: "nl-fuel",
    title: "NL fuel prices",
    description:
      "current regulated maximum petroleum prices (regular self-serve, diesel, furnace oil, propane) from the nl public utilities board.",
    sourcePath: "apps/hub/src/orbs/fuel/client.ts",
    endpoints: [
      {
        id: "nl-fuel-current",
        method: "GET",
        path: "/nl/fuel",
        title: "List NL PUB maximum fuel prices (current or history)",
        summary:
          "Latest Base Zone maximum prices in cents/litre plus effective date. Pass days or since/until for historical price adjustments stored in FuelOrb.",
        params: [
          {
            name: "product",
            type: "string",
            description: "Optional product id filter.",
          },
          {
            name: "days",
            type: "integer",
            description:
              "Return historical price entries over the last N days (1–3650).",
          },
          {
            name: "since",
            type: "ms | ISO 8601",
            description: "Window start for historical fuel prices.",
          },
          {
            name: "until",
            type: "ms | ISO 8601",
            description: "Window end for historical fuel prices.",
          },
          ...PAGINATION_PARAMS,
        ],
        returns:
          "Paginated collection ({ mode, value, count, total, nextLink }) of fuel products or historical price rows.",
        example: { path: "/nl/fuel", name: "fuel" },
      },
    ],
  },
  {
    id: "nl-council",
    title: "St. John's city council",
    description:
      "upcoming and recent st. john's regular council and committee of the whole meetings from escribe.",
    sourcePath: "apps/hub/src/orbs/council/client.ts",
    endpoints: [
      {
        id: "nl-council-meetings",
        method: "GET",
        path: "/nl/council",
        title: "List St. John's council meetings",
        summary:
          "Meetings with start/end times, location, agenda availability, span timestamps, and direct eSCRIBE links. Pass include=history or since/until for past or removed meetings.",
        params: [
          {
            name: "days",
            type: "integer",
            description: "Days ahead to look (7-180, default 60).",
          },
          {
            name: "since",
            type: "ms | ISO 8601",
            description: "Filter meetings starting on or after this timestamp.",
          },
          {
            name: "until",
            type: "ms | ISO 8601",
            description:
              "Filter meetings starting on or before this timestamp.",
          },
          {
            name: "include",
            type: "string",
            description:
              "Set to 'history' to include meetings no longer listed on the upstream calendar.",
          },
          ...PAGINATION_PARAMS,
        ],
        returns:
          "Paginated council meetings list ({ mode, value, count, total, nextLink }).",
        example: { path: "/nl/council", name: "council" },
      },
    ],
  },
  {
    id: "nl-food-inspections",
    title: "NL food inspections",
    description:
      "public food premises inspection directory from digital government and service nl, with direct links to inspection report pdfs.",
    sourcePath: "apps/hub/src/orbs/food/client.ts",
    endpoints: [
      {
        id: "nl-food-inspections-list",
        method: "GET",
        path: "/nl/food-inspections",
        title: "List NL food premises inspection reports",
        summary:
          "Paginated directory of NL food premises with address, region, coarse coordinates, and inspection report PDF URL.",
        params: [
          {
            name: "page",
            type: "integer",
            description: "Upstream directory page number (1-200, default 1).",
          },
          {
            name: "region",
            type: "string",
            description:
              "Filter by region (e.g. Avalon, Central, Western, Labrador).",
          },
          {
            name: "q",
            type: "string",
            description: "Substring filter on premise name or address.",
          },
        ],
        returns: "Collection of food premises inspection entries.",
        example: {
          path: "/nl/food-inspections",
          query: { region: "Avalon" },
          name: "inspections",
        },
      },
    ],
  },
  {
    id: "mcp",
    title: "MCP",
    description:
      "streamable http mcp server covering every public api domain via list_endpoints + call_endpoint, plus plow proximity helpers.",
    sourcePath: "apps/hub/src/api/mcp.ts",
    endpoints: [
      {
        id: "mcp",
        method: "POST",
        path: "/mcp",
        title: "MCP server",
        summary:
          "Model Context Protocol server over streamable HTTP (no session needed). Exposes list_endpoints and call_endpoint for all public GET resources, plus plows_near and street_plowed_recently.",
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
