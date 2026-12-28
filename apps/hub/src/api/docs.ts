/** Public API docs for `api.harrhy.xyz`, anchored to `publicApiRoutes`. */
import { publicApiRoutePath } from "./routes.ts";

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
  readonly kind?: "json" | "image" | "text";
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
  /** Example JSON response payload. */
  readonly response?: unknown;
  /** Non-JSON example response (e.g. ICS, HTTP headers, SSE). */
  readonly responseText?: {
    readonly language: string;
    readonly highlight: string;
    readonly body: string;
  };
  /** TypeScript source describing the response shape. */
  readonly responseType: string;
}

export interface PublicApiGroup {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly sourcePath: string;
  readonly endpoints: readonly PublicApiEndpoint[];
}

const EXAMPLE_USER_AGENT = "my-app/1.0 (you@example.com)";
const REPO_URL = "https://github.com/jackharrhy/harrhy";
const REPO_BLOB_BASE = `${REPO_URL}/blob/main/`;

export const PUBLIC_API_NOTICE =
  "Endpoints and response shapes can change without notice. If you build on this, drop your email in that section so I can reach out before breaking things.";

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
    description: "Max items per page (default 100, max 1000).",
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
      "Live AVL positions and up to 7 days of vehicle trails across municipal and provincial snowplow feeds.",
    sourcePath: "apps/hub/src/plow/sources.ts",
    endpoints: [
      {
        id: "plow-vehicles",
        method: "GET",
        path: publicApiRoutePath("plowVehicles"),
        title: "List live vehicles",
        summary:
          "Vehicles currently reporting across all sources. Supports ETag revalidation and pagination.",
        params: [
          {
            name: "source",
            type: "string",
            description: "Filter to one source id (e.g. st_johns, provincial).",
          },
          {
            name: "lat",
            type: "number",
            description:
              "Optional latitude for proximity filtering (-90 to 90).",
          },
          {
            name: "lng",
            type: "number",
            description:
              "Optional longitude for proximity filtering (-180 to 180).",
          },
          {
            name: "radius_km",
            type: "number",
            description:
              "Search radius in km when lat/lng are set (0.1-50, default 2). Sorts nearest first and adds distance_km.",
          },
          ...PAGINATION_PARAMS,
        ],
        returns:
          "GeoJSON FeatureCollection of Points with count, total, and nextLink.",
        example: {
          path: publicApiRoutePath("plowVehicles"),
          name: "vehicles",
        },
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
        responseType: `interface PlowVehiclesResponse {
  type: "FeatureCollection";
  count: number;
  total: number;
  nextLink: string | null;
  features: Array<{
    type: "Feature";
    geometry: { type: "Point"; coordinates: [number, number] };
    properties: {
      source: string;
      vehicle_id: string;
      description: string | null;
      vehicle_type: string | null;
      bearing: number | null;
      speed: number | null;
      observed_at: number;
      depot: string | null;
      distance_km?: number;
    };
  }>;
}`,
      },
      {
        id: "plow-trails",
        method: "GET",
        path: publicApiRoutePath("plowTrails"),
        title: "List historical vehicle trails",
        summary:
          "Vehicle trails over a window of up to 7 days, one LineString per vehicle.",
        params: [
          {
            name: "hours",
            type: "integer",
            description: "Lookback window in hours (1-168, default 24).",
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
          {
            name: "lat",
            type: "number",
            description:
              "Optional latitude to find plows that passed near a point (-90 to 90).",
          },
          {
            name: "lng",
            type: "number",
            description:
              "Optional longitude to find plows that passed near a point (-180 to 180).",
          },
          {
            name: "radius_m",
            type: "number",
            description:
              "Search radius in meters when lat/lng are set (10-5000, default 60). Sorts newest pass first and adds last_passed_at.",
          },
          ...PAGINATION_PARAMS,
        ],
        returns:
          "GeoJSON FeatureCollection of LineStrings with count, total, and nextLink.",
        example: {
          path: publicApiRoutePath("plowTrails"),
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
        responseType: `interface PlowTrailsResponse {
  type: "FeatureCollection";
  count: number;
  total: number;
  nextLink: string | null;
  features: Array<{
    type: "Feature";
    geometry: { type: "LineString"; coordinates: Array<[number, number]> };
    properties: {
      source: string;
      vehicle_id: string;
      vehicle_type?: string | null;
      description?: string | null;
      point_count?: number;
      timestamps?: number[];
      last_passed_at?: number;
    };
  }>;
}`,
      },
      {
        id: "plow-sources",
        method: "GET",
        path: publicApiRoutePath("plowSources"),
        title: "List AVL sources",
        summary:
          "Configured municipal and provincial AVL feeds with poll health and vehicle counts.",
        params: PAGINATION_PARAMS,
        returns: "Paginated collection of source objects.",
        example: { path: publicApiRoutePath("plowSources"), name: "sources" },
        response: {
          count: 1,
          total: 7,
          nextLink: null,
          value: [
            {
              id: "st_johns",
              name: "St. John's",
              health: "healthy",
              vehicleCount: 14,
              lastSuccessAt: 1797954589745,
            },
          ],
        },
        responseType: `interface PlowSourcesResponse {
  count: number;
  total: number;
  nextLink: string | null;
  value: Array<{
    id: string;
    name: string;
    health: "healthy" | "degraded" | "down" | "pending";
    vehicleCount: number;
    lastSuccessAt: number | null;
  }>;
}`,
      },
    ],
  },
  {
    id: "cameras",
    title: "Cameras",
    description:
      "511 NL highway cameras and City of St. John's road cameras with live stills and archived frames every 30 minutes.",
    sourcePath: "apps/hub/src/orbs/cameras/client.ts",
    endpoints: [
      {
        id: "list-cameras",
        method: "GET",
        path: publicApiRoutePath("cameras"),
        title: "List cameras",
        summary:
          "511 NL highway cameras and City of St. John's road cameras with coordinates, live image URL, and archive totals.",
        params: [
          {
            name: "provider",
            type: "string",
            description: "Filter by provider (gov_nl, city).",
          },
          ...PAGINATION_PARAMS,
        ],
        returns: "Paginated collection of camera summaries.",
        example: { path: publicApiRoutePath("cameras"), name: "cameras" },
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
              state: "live",
              live_image: "/cameras/nl511%3A6/live.jpg",
              archived: true,
              total_frames: 480,
            },
          ],
        },
        responseType: `interface CamerasListResponse {
  credit: string;
  count: number;
  total: number;
  nextLink: string | null;
  value: Array<{
    id: string;
    provider: "gov_nl" | "city";
    name: string;
    roadway?: string | null;
    view?: string | null;
    lng: number;
    lat: number;
    state: "pending" | "live" | "stale" | "offline";
    live_image: string | null;
    archived: boolean;
    total_frames: number;
  }>;
}`,
      },
      {
        id: "get-camera",
        method: "GET",
        path: publicApiRoutePath("camera"),
        title: "Get camera details & coverage",
        summary: "Metadata and daily archive frame coverage for one camera.",
        params: [
          {
            name: "id",
            type: "string",
            required: true,
            description: "URL-encoded camera id (e.g. nl511%3A6).",
          },
        ],
        returns: "Camera object with live_image and daily coverage breakdown.",
        example: { path: "/cameras/nl511%3A6", name: "camera" },
        response: {
          id: "nl511:6",
          name: "TCH @ Outer Ring Road",
          provider: "gov_nl",
          state: "live",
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
        responseType: `interface CameraDetailResponse {
  id: string;
  name: string;
  provider: "gov_nl" | "city";
  state: "pending" | "live" | "stale" | "offline";
  live_image: string | null;
  stream: string | null;
  coverage: {
    timezone: string;
    total_frames: number;
    first_frame_at: number | null;
    last_frame_at: number | null;
    days: Array<{
      day_local: string;
      frame_count: number;
      first_at: number;
      last_at: number;
    }>;
  };
}`,
      },
      {
        id: "camera-frames",
        method: "GET",
        path: publicApiRoutePath("cameraFrames"),
        title: "List archived camera frames",
        summary:
          "Archived frames for one camera in a time window (up to 366 days), with frame URLs.",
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
            description: "Lookback window in hours (default 24).",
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
        responseType: `interface CameraFramesResponse {
  id: string;
  since: number;
  until: number;
  count: number;
  total: number;
  nextLink: string | null;
  value: Array<{
    at: number;
    url: string;
    content_type: "image/jpeg" | "video/h264";
    bytes: number;
  }>;
}`,
      },
      {
        id: "camera-live",
        method: "GET",
        path: publicApiRoutePath("cameraLive"),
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
        responseText: {
          language: "200 · image/jpeg",
          highlight: "http",
          body: [
            "HTTP/1.1 200 OK",
            "Content-Type: image/jpeg",
            "Cache-Control: public, max-age=60",
            "",
            "<binary JPEG bytes>",
          ].join("\n"),
        },
        responseType: `// Binary image/jpeg response
type CameraLiveResponse = ArrayBuffer;`,
      },
      {
        id: "camera-frame-bytes",
        method: "GET",
        path: publicApiRoutePath("cameraFrame"),
        title: "Get archived frame bytes",
        summary:
          "Immutable archived frame at a url returned by /cameras/:id/frames.",
        returns: "image/jpeg bytes with long-lived Cache-Control.",
        example: {
          path: "/cameras/frames/plow/cameras/nl511-6/2026-12-27/120000.jpg",
          name: "frame",
          kind: "image",
        },
        responseText: {
          language: "200 · image/jpeg",
          highlight: "http",
          body: [
            "HTTP/1.1 200 OK",
            "Content-Type: image/jpeg",
            "Cache-Control: public, max-age=31536000, immutable",
            "",
            "<binary JPEG bytes>",
          ].join("\n"),
        },
        responseType: `// Immutable binary image/jpeg or video/h264 frame
type CameraFrameBytesResponse = ArrayBuffer;`,
      },
    ],
  },
  {
    id: "roads",
    title: "Roads",
    description: "511 NL winter road conditions and road events as GeoJSON.",
    sourcePath: "apps/hub/src/orbs/roads/client.ts",
    endpoints: [
      {
        id: "road-conditions",
        method: "GET",
        path: publicApiRoutePath("roadConditions"),
        title: "List winter road conditions (active or history)",
        summary:
          "Highway winter surface and visibility conditions. Pass include=history or days/since/until for historical condition spans.",
        params: [
          {
            name: "include",
            type: "string",
            description: "Set to 'history' to include past condition spans.",
          },
          {
            name: "days",
            type: "integer",
            description: "Lookback window in days (1-365) for history.",
          },
          {
            name: "since",
            type: "ms | ISO 8601",
            description: "Window start for history.",
          },
          {
            name: "until",
            type: "ms | ISO 8601",
            description: "Window end for history.",
          },
          ...PAGINATION_PARAMS,
        ],
        returns:
          "GeoJSON FeatureCollection of highway segments with count, total, and nextLink.",
        example: {
          path: publicApiRoutePath("roadConditions"),
          name: "conditions",
        },
        response: {
          type: "FeatureCollection",
          mode: "active",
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
              properties: {
                id: 108,
                roadway: "HWY-60 Conception Bay Highway",
                condition: "Partly Snow Covered",
                level: "partly",
                visibility: "Good",
                updated_at: 1797897548000,
              },
            },
          ],
        },
        responseType: `interface RoadConditionsResponse {
  type: "FeatureCollection";
  mode: "active" | "history";
  credit: string;
  fetched_at: number;
  count: number;
  total: number;
  nextLink: string | null;
  features: Array<{
    type: "Feature";
    geometry: { type: "LineString"; coordinates: Array<[number, number]> };
    properties: {
      id: number;
      roadway: string;
      location?: string;
      area?: string;
      condition: string;
      level: "bare" | "partly" | "covered";
      secondary?: string[];
      visibility?: string;
      updated_at: number;
    };
  }>;
}`,
      },
      {
        id: "road-events",
        method: "GET",
        path: publicApiRoutePath("roadEvents"),
        title: "List road events (active or history)",
        summary:
          "Active 511 NL incidents, roadwork, and closures. Pass include=history or days/since/until for past events.",
        params: [
          {
            name: "include",
            type: "string",
            description: "Set to 'history' to include past road events.",
          },
          {
            name: "days",
            type: "integer",
            description: "Lookback window in days (1-365) for history.",
          },
          {
            name: "since",
            type: "ms | ISO 8601",
            description: "Window start for history.",
          },
          {
            name: "until",
            type: "ms | ISO 8601",
            description: "Window end for history.",
          },
          ...PAGINATION_PARAMS,
        ],
        returns:
          "GeoJSON FeatureCollection of road events with count, total, and nextLink.",
        example: { path: publicApiRoutePath("roadEvents"), name: "events" },
        response: {
          type: "FeatureCollection",
          mode: "active",
          credit: "511 NL",
          count: 1,
          total: 12,
          nextLink: null,
          features: [
            {
              type: "Feature",
              geometry: { type: "Point", coordinates: [-52.71, 47.56] },
              properties: {
                id: 985,
                kind: "incident",
                severity: "Moderate",
                closure: false,
              },
            },
          ],
        },
        responseType: `interface RoadEventsResponse {
  type: "FeatureCollection";
  mode: "active" | "history";
  credit: string;
  fetched_at: number;
  count: number;
  total: number;
  nextLink: string | null;
  features: Array<{
    type: "Feature";
    geometry: { type: "Point"; coordinates: [number, number] };
    properties: {
      id: number;
      kind: "incident" | "roadwork" | "restriction";
      severity?: string;
      closure: boolean;
      description?: string;
      starts_at?: number | null;
      ends_at?: number | null;
    };
  }>;
}`,
      },
    ],
  },
  {
    id: "streets",
    title: "St. John's streets",
    description:
      "St. John's street segments matched against plow trails for last-plowed timestamps, plus snow-removal notices.",
    sourcePath: "apps/hub/src/orbs/streets/client.ts",
    endpoints: [
      {
        id: "list-streets",
        method: "GET",
        path: publicApiRoutePath("streets"),
        title: "List street segments with last plow pass",
        summary:
          "St. John's street segments with clearing priority and most recent matched plow pass timestamp (last_passed_at).",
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
          path: publicApiRoutePath("streets"),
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
        responseType: `interface StreetsResponse {
  type: "FeatureCollection";
  credit: string;
  count: number;
  total: number;
  nextLink: string | null;
  features: Array<{
    type: "Feature";
    id: number;
    geometry: { type: "LineString"; coordinates: Array<[number, number]> };
    properties: {
      id: number;
      name: string;
      priority: number;
      last_passed_at: number | null;
    };
  }>;
}`,
      },
      {
        id: "street-passes",
        method: "GET",
        path: publicApiRoutePath("streetPasses"),
        title: "List plow passes for one street",
        summary:
          "Recorded plow passes along one St. John's street segment over the past week, newest first.",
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
        responseType: `interface StreetPassesResponse {
  id: number;
  count: number;
  total: number;
  nextLink: string | null;
  value: number[]; // epoch ms timestamps, newest first
}`,
      },
      {
        id: "street-snow-removal",
        method: "GET",
        path: publicApiRoutePath("streetSnowRemoval"),
        title: "List snow-removal notices",
        summary:
          "Active and upcoming City of St. John's snow-removal parking ban notices.",
        params: PAGINATION_PARAMS,
        returns: "Paginated collection of snow-removal notice objects.",
        example: {
          path: publicApiRoutePath("streetSnowRemoval"),
          name: "notices",
        },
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
        responseType: `interface SnowRemovalResponse {
  credit: string;
  count: number;
  total: number;
  nextLink: string | null;
  value: Array<{
    id: number;
    starts_at: number;
    ends_at: number;
    streets?: string[];
  }>;
}`,
      },
    ],
  },
  {
    id: "weather",
    title: "Weather",
    description:
      "ECCC conditions, active alert polygons, radar frame timestamps, and hourly forecast grids.",
    sourcePath: "apps/hub/src/orbs/weather/client.ts",
    endpoints: [
      {
        id: "weather",
        method: "GET",
        path: publicApiRoutePath("weather"),
        title: "Get current weather & alerts (or history)",
        summary:
          "Latest ECCC observations, active alert polygons, and radar scan timestamps. Pass days or since/until (+ optional station) for historical observations and alerts.",
        params: [
          {
            name: "days",
            type: "integer",
            description: "Historical lookback in days (1-365).",
          },
          {
            name: "since",
            type: "ms | ISO 8601",
            description: "Window start for history.",
          },
          {
            name: "until",
            type: "ms | ISO 8601",
            description: "Window end for history.",
          },
          {
            name: "station",
            type: "string",
            description: "Optional ECCC station_id filter in history mode.",
          },
          ...PAGINATION_PARAMS,
        ],
        returns:
          "Conditions, alerts, and radar scan timestamps (or paginated history rows).",
        example: { path: publicApiRoutePath("weather"), name: "weather" },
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
        responseType: `interface WeatherResponse {
  observed_at: number;
  conditions: {
    station: string;
    temp_c: number | null;
    wind_kmh: number | null;
    gust_kmh: number | null;
    wind_dir: string | null;
  } | null;
  alerts: Array<{
    id: string;
    headline: string;
    severity: string;
    expires_at: number | null;
  }>;
}`,
      },
      {
        id: "weather-forecast",
        method: "GET",
        path: publicApiRoutePath("weatherForecast"),
        title: "Get short-range forecast",
        summary:
          "Hourly temperature, wind, and snow accumulation forecast grid from ECCC.",
        returns: "Forecast object with run timestamp and hourly steps.",
        example: {
          path: publicApiRoutePath("weatherForecast"),
          name: "forecast",
        },
        response: {
          run_at: 1798034400000,
          hours: [
            {
              at: 1798038000000,
              temp_c: -2.1,
              wind_kmh: 32,
              snow_cm: 0.4,
            },
          ],
        },
        responseType: `interface WeatherForecastResponse {
  run_at: number;
  hours: Array<{
    at: number;
    temp_c: number | null;
    wind_kmh: number | null;
    snow_cm: number | null;
  }>;
}`,
      },
    ],
  },
  {
    id: "transit",
    title: "Transit",
    description:
      "St. John's Metrobus live positions, GTFS routes, schedule lateness history, and service bulletins.",
    sourcePath: "apps/hub/src/orbs/transit/client.ts",
    endpoints: [
      {
        id: "transit-buses",
        method: "GET",
        path: publicApiRoutePath("transitBuses"),
        title: "List live Metrobus vehicles",
        summary:
          "Current Metrobus positions, route assignments, schedule adherence, and service notices.",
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
        example: { path: publicApiRoutePath("transitBuses"), name: "buses" },
        response: {
          polled_at: 1798041000000,
          count: 1,
          total: 24,
          nextLink: null,
          notices: [],
          value: [
            {
              vehicle_id: "1402",
              route: "2",
              lat: 47.5615,
              lng: -52.7126,
              heading: 90,
              deviation_min: -3,
            },
          ],
        },
        responseType: `interface TransitBusesResponse {
  polled_at: number;
  count: number;
  total: number;
  nextLink: string | null;
  notices: Array<{ route: string; message: string }>;
  value: Array<{
    vehicle_id: string;
    route: string;
    lat: number;
    lng: number;
    heading: number | null;
    deviation_min: number | null;
  }>;
}`,
      },
      {
        id: "transit-routes",
        method: "GET",
        path: publicApiRoutePath("transitRoutes"),
        title: "List Metrobus routes (with optional lateness)",
        summary:
          "GTFS route metadata and MultiLineString geometries. Pass days=1..30 to include historical schedule lateness polls.",
        params: [
          {
            name: "days",
            type: "integer",
            description:
              "Optional lateness history window in days (1-30). Omit for routes only.",
          },
          ...PAGINATION_PARAMS,
        ],
        returns:
          "GeoJSON FeatureCollection of routes with count, total, nextLink, and optional lateness summary.",
        example: {
          path: publicApiRoutePath("transitRoutes"),
          query: { days: "1" },
          name: "routes",
        },
        response: {
          type: "FeatureCollection",
          count: 1,
          total: 22,
          nextLink: null,
          features: [
            {
              type: "Feature",
              geometry: {
                type: "MultiLineString",
                coordinates: [
                  [
                    [-52.7126, 47.5615],
                    [-52.725, 47.569],
                  ],
                ],
              },
              properties: {
                route_id: "2",
                short_name: "2",
                long_name: "Route 2",
              },
            },
          ],
          lateness: { since: 1798314600000, polls: [] },
        },
        responseType: `interface TransitRoutesResponse {
  type: "FeatureCollection";
  count: number;
  total: number;
  nextLink: string | null;
  features: Array<{
    type: "Feature";
    geometry: {
      type: "MultiLineString";
      coordinates: Array<Array<[number, number]>>;
    };
    properties: {
      route_id: string;
      short_name: string;
      long_name: string;
    };
  }>;
  lateness?: {
    since: number;
    polls: Array<{ polled_at: number; late_pct: number }>;
  };
}`,
      },
      {
        id: "transit-bulletins",
        method: "GET",
        path: publicApiRoutePath("transitBulletins"),
        title: "List Metrobus service bulletins & detours",
        summary:
          "Active Metrobus service bulletins paired with FleetView detour notices. Pass include=history or days/since/until for expired bulletins.",
        params: [
          {
            name: "include",
            type: "string",
            description: "Set to 'history' to include expired bulletins.",
          },
          {
            name: "days",
            type: "integer",
            description: "Lookback window in days (1-365) for history.",
          },
          {
            name: "since",
            type: "ms | ISO 8601",
            description: "Window start for history.",
          },
          {
            name: "until",
            type: "ms | ISO 8601",
            description: "Window end for history.",
          },
          ...PAGINATION_PARAMS,
        ],
        returns:
          "Paginated collection of bulletins with active route_notices and span timestamps.",
        example: {
          path: publicApiRoutePath("transitBulletins"),
          name: "bulletins",
        },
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
        responseType: `interface TransitBulletinsResponse {
  mode: "active" | "history";
  credit: string;
  fetched_at: string;
  url: string;
  route_notices: Array<{ route: string; message: string }>;
  count: number;
  total: number;
  nextLink: string | null;
  value: Array<{
    id: string;
    title: string;
    updated_at: string;
    body: string;
    url: string;
    active: boolean;
    first_seen_at: number;
    last_seen_at: number;
    gone_at: number | null;
  }>;
}`,
      },
    ],
  },
  {
    id: "closures",
    title: "Closures",
    description:
      "NL school closures, storm notices, and historical school closure records.",
    sourcePath: "apps/hub/src/orbs/closures/client.ts",
    endpoints: [
      {
        id: "closures",
        method: "GET",
        path: publicApiRoutePath("closures"),
        title: "List closures (active or historical)",
        summary:
          "Active school closures and municipal/MUN storm notices by default. Pass days=1..365 (or since/until) for historical school closures.",
        params: [
          {
            name: "days",
            type: "integer",
            description:
              "Historical lookback in days (1-365). Omit for active closures.",
          },
          {
            name: "since",
            type: "ms | ISO 8601",
            description: "Window start for history.",
          },
          {
            name: "until",
            type: "ms | ISO 8601",
            description: "Window end for history.",
          },
          ...PAGINATION_PARAMS,
        ],
        returns:
          "Active schools & notices (mode: active), or paginated historical closures (mode: history).",
        example: {
          path: publicApiRoutePath("closures"),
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
        responseType: `interface ClosuresResponse {
  mode: "active" | "history";
  days?: number;
  credit: string;
  count: number;
  total: number;
  nextLink: string | null;
  value: Array<{
    name: string;
    town: string;
    status: string;
    observed_at?: number;
  }>;
}`,
      },
    ],
  },
  {
    id: "ferries",
    title: "Ferries",
    description: "Provincial ferry terminal statuses from 511 NL as GeoJSON.",
    sourcePath: "apps/hub/src/orbs/ferries/client.ts",
    endpoints: [
      {
        id: "ferries",
        method: "GET",
        path: publicApiRoutePath("ferries"),
        title: "List ferry statuses (active or history)",
        summary:
          "Provincial ferry terminals from 511 NL with latest service status. Pass include=history or days/since/until for historical spans.",
        params: [
          {
            name: "include",
            type: "string",
            description: "Set to 'history' to include past status spans.",
          },
          {
            name: "days",
            type: "integer",
            description: "Lookback window in days (1-365) for history.",
          },
          {
            name: "since",
            type: "ms | ISO 8601",
            description: "Window start for history.",
          },
          {
            name: "until",
            type: "ms | ISO 8601",
            description: "Window end for history.",
          },
          ...PAGINATION_PARAMS,
        ],
        returns:
          "GeoJSON FeatureCollection of terminal points with count, total, and nextLink.",
        example: { path: publicApiRoutePath("ferries"), name: "ferries" },
        response: {
          type: "FeatureCollection",
          mode: "active",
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
        responseType: `interface FerriesResponse {
  type: "FeatureCollection";
  mode: "active" | "history";
  credit: string;
  fetched_at: number;
  count: number;
  total: number;
  nextLink: string | null;
  features: Array<{
    type: "Feature";
    geometry: { type: "Point"; coordinates: [number, number] };
    properties: {
      id: string;
      port: string;
      status: string;
      route?: string;
    };
  }>;
}`,
      },
    ],
  },
  {
    id: "nl-events",
    title: "St. John's & NL events",
    description:
      "Upcoming local events from Silicon Harbour and St. John's City Council, with filterable .ics calendar feeds.",
    sourcePath: "apps/hub/src/api/nl-events.ts",
    endpoints: [
      {
        id: "nl-events-list",
        method: "GET",
        path: publicApiRoutePath("nlEvents"),
        title: "List consolidated NL & St. John's events",
        summary:
          "Upcoming local events filterable by source (siliconharbour, stjohns-council) or category (tech, council).",
        params: [
          {
            name: "source",
            type: "string",
            description: "Filter by source: siliconharbour or stjohns-council.",
          },
          {
            name: "category",
            type: "string",
            description: "Filter by category: tech or council.",
          },
          ...PAGINATION_PARAMS,
        ],
        returns:
          "Paginated event collection with coordinates and source metadata.",
        example: {
          path: publicApiRoutePath("nlEvents"),
          query: { limit: "20" },
          name: "events",
        },
        response: {
          fetched_at: "2026-12-28T02:00:00.000Z",
          sources: ["siliconharbour", "stjohns-council"],
          count: 1,
          total: 14,
          nextLink: null,
          value: [
            {
              id: "stjohns-council:abc123",
              title: "Regular Council Meeting",
              start: "2027-01-05T15:00:00-03:30",
              end: "2027-01-05T17:00:00-03:30",
              location: "Council Chambers, City Hall",
              description: null,
              url: "https://pub-stjohns.escribemeetings.com/Meeting.aspx?Id=abc123",
              source: "stjohns-council",
              category: "council",
              lat: 47.5605,
              lon: -52.7128,
            },
          ],
        },
        responseType: `interface NlEventsResponse {
  fetched_at: string;
  sources: string[];
  count: number;
  total: number;
  nextLink: string | null;
  value: Array<{
    id: string;
    title: string;
    start: string;
    end: string | null;
    location: string | null;
    description: string | null;
    url: string | null;
    source: "siliconharbour" | "stjohns-council";
    category: "tech" | "council";
    lat: number | null;
    lon: number | null;
  }>;
}`,
      },
      {
        id: "nl-events-ics",
        method: "GET",
        path: publicApiRoutePath("nlEventsIcs"),
        title: "Subscribe to NL events as iCalendar (.ics)",
        summary:
          "RFC 5545 iCalendar feed filterable by source or category for Apple Calendar, Google Calendar, or other clients.",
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
          path: publicApiRoutePath("nlEventsIcs"),
          query: { category: "council" },
          name: "ics",
          kind: "text",
        },
        responseText: {
          language: "200 · text/calendar",
          highlight: "text",
          body: [
            "BEGIN:VCALENDAR",
            "VERSION:2.0",
            "PRODID:-//harrhy.xyz//NL Events//EN",
            "X-WR-CALNAME:St. John's & NL Events (council)",
            "BEGIN:VEVENT",
            "UID:stjohns-council:abc123@harrhy.xyz",
            "DTSTART:20270105T183000Z",
            "SUMMARY:Regular Council Meeting",
            "LOCATION:Council Chambers, City Hall",
            "END:VEVENT",
            "END:VCALENDAR",
          ].join("\n"),
        },
        responseType: `// RFC 5545 text/calendar document
type NlEventsIcsResponse = string;`,
      },
    ],
  },
  {
    id: "nl-tides",
    title: "NL harbour tides & buoys",
    description:
      "Live water levels, 48-hour high/low tide predictions from CHS stations, and SmartAtlantic ocean buoys across NL.",
    sourcePath: "apps/hub/src/orbs/marine/client.ts",
    endpoints: [
      {
        id: "nl-tides-list",
        method: "GET",
        path: publicApiRoutePath("nlTides"),
        title: "List NL tide stations & predictions (or history)",
        summary:
          "Observed water levels and 48-hour high/low tide extremes across operating NL CHS stations. Pass days or since/until for historical readings.",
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
            description: "Historical lookback in days (1-365).",
          },
          {
            name: "since",
            type: "ms | ISO 8601",
            description: "Window start for historical readings.",
          },
          {
            name: "until",
            type: "ms | ISO 8601",
            description: "Window end for historical readings.",
          },
          ...PAGINATION_PARAMS,
        ],
        returns:
          "Paginated collection of live stations or historical observations.",
        example: {
          path: publicApiRoutePath("nlTides"),
          query: { station: "00905" },
          name: "tides",
        },
        response: {
          mode: "live",
          credit: "Canadian Hydrographic Service (CHS) IWLS",
          fetched_at: "2026-12-28T02:00:00.000Z",
          count: 1,
          total: 1,
          nextLink: null,
          value: [
            {
              id: "5cebf1df3d0f4a073c4bbb56",
              code: "00905",
              name: "St. John's",
              lat: 47.5667,
              lon: -52.7167,
              latest_meters: 0.92,
              latest_at: "2026-12-28T01:54:00Z",
              trend: "rising",
              extremes: [
                { at: "2026-12-28T05:12:00Z", meters: 1.34, type: "high" },
                { at: "2026-12-28T11:25:00Z", meters: 0.28, type: "low" },
              ],
            },
          ],
        },
        responseType: `interface NlTidesResponse {
  mode: "live" | "history";
  credit: string;
  fetched_at?: string;
  since?: number;
  until?: number;
  count: number;
  total: number;
  nextLink: string | null;
  value: Array<{
    id: string;
    code: string;
    name: string;
    lat: number;
    lon: number;
    latest_meters: number | null;
    latest_at: string | null;
    trend: "rising" | "falling" | "steady";
    extremes: Array<{
      at: string;
      meters: number;
      type: "high" | "low";
    }>;
  }>;
}`,
      },
      {
        id: "nl-buoys-list",
        method: "GET",
        path: publicApiRoutePath("nlBuoys"),
        title: "List SmartAtlantic NL ocean buoys (or history)",
        summary:
          "Live SmartAtlantic ERDDAP buoys across NL with wave height, surface currents, wind, and sea temperature. Pass days or since/until for history.",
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
            description: "Historical lookback in days (1-365).",
          },
          {
            name: "since",
            type: "ms | ISO 8601",
            description: "Window start for history.",
          },
          {
            name: "until",
            type: "ms | ISO 8601",
            description: "Window end for history.",
          },
          ...PAGINATION_PARAMS,
        ],
        returns:
          "Paginated collection of live buoys or historical observations.",
        example: { path: publicApiRoutePath("nlBuoys"), name: "buoys" },
        response: {
          mode: "live",
          credit:
            "SmartAtlantic Alliance / Fisheries and Marine Institute (MUN) via ERDDAP",
          fetched_at: "2026-12-28T02:00:00.000Z",
          count: 1,
          total: 5,
          nextLink: null,
          value: [
            {
              id: "SMA_st_johns",
              name: "St. John's",
              lat: 47.552,
              lon: -52.668,
              observed_at: "2026-12-28T01:30:00Z",
              wave_ht_sig_m: 1.8,
              wave_ht_max_m: 3.1,
              wave_dir_deg: 65,
              curr_spd_ms: 0.22,
              curr_dir_deg: 190,
              wind_spd_ms: 9.4,
              wind_dir_deg: 55,
              surface_temp_c: 2.3,
              air_temp_c: -1.5,
              url: "https://www.smartatlantic.ca/erddap/tabledap/SMA_st_johns.html",
            },
          ],
        },
        responseType: `interface NlBuoysResponse {
  mode: "live" | "history";
  credit: string;
  fetched_at?: string;
  since?: number;
  until?: number;
  count: number;
  total: number;
  nextLink: string | null;
  value: Array<{
    id: string;
    name: string;
    lat: number;
    lon: number;
    observed_at: string;
    wave_ht_sig_m: number | null;
    wave_ht_max_m: number | null;
    wave_dir_deg: number | null;
    curr_spd_ms: number | null;
    curr_dir_deg: number | null;
    wind_spd_ms: number | null;
    wind_dir_deg: number | null;
    surface_temp_c: number | null;
    air_temp_c: number | null;
    url: string;
  }>;
}`,
      },
    ],
  },
  {
    id: "nl-fuel",
    title: "NL fuel prices",
    description:
      "Regulated maximum petroleum prices (regular, diesel, furnace oil, propane) from the NL Public Utilities Board.",
    sourcePath: "apps/hub/src/orbs/fuel/client.ts",
    endpoints: [
      {
        id: "nl-fuel-current",
        method: "GET",
        path: publicApiRoutePath("nlFuel"),
        title: "List NL PUB maximum fuel prices (current or history)",
        summary:
          "Base Zone maximum prices in cents/litre plus effective date. Pass days or since/until for historical price adjustments.",
        params: [
          {
            name: "product",
            type: "string",
            description: "Optional product id filter.",
          },
          {
            name: "days",
            type: "integer",
            description: "Historical lookback in days (1-3650).",
          },
          {
            name: "since",
            type: "ms | ISO 8601",
            description: "Window start for history.",
          },
          {
            name: "until",
            type: "ms | ISO 8601",
            description: "Window end for history.",
          },
          ...PAGINATION_PARAMS,
        ],
        returns:
          "Paginated collection of fuel products or historical price rows.",
        example: { path: publicApiRoutePath("nlFuel"), name: "fuel" },
        response: {
          mode: "current",
          credit:
            "Newfoundland and Labrador Board of Commissioners of Public Utilities (PUB)",
          fetched_at: "2026-12-28T02:00:00.000Z",
          effective_date: "December 24, 2026",
          notice: null,
          media_release_url: "http://www.pub.nl.ca/PP/Orders/press/sample.pdf",
          count: 1,
          total: 6,
          nextLink: null,
          value: [
            {
              id: "regular-self-serve",
              label: "Regular Self-Serve",
              zone: "Avalon",
              cents_per_litre: 162.4,
              excludes_taxes: false,
              pdf_url: "http://www.pub.nl.ca/PP/Pricing/Gasoline.pdf",
            },
          ],
        },
        responseType: `interface NlFuelResponse {
  mode: "current" | "history";
  credit: string;
  fetched_at?: string;
  effective_date?: string | null;
  notice?: string | null;
  media_release_url?: string | null;
  since?: number;
  until?: number;
  count: number;
  total: number;
  nextLink: string | null;
  value: Array<{
    id: string;
    label: string;
    zone: string;
    cents_per_litre: number;
    excludes_taxes: boolean;
    pdf_url: string | null;
  }>;
}`,
      },
    ],
  },
  {
    id: "nl-council",
    title: "St. John's city council",
    description:
      "Upcoming and recent St. John's Regular Council and Committee of the Whole meetings from eSCRIBE.",
    sourcePath: "apps/hub/src/orbs/council/client.ts",
    endpoints: [
      {
        id: "nl-council-meetings",
        method: "GET",
        path: publicApiRoutePath("nlCouncil"),
        title: "List St. John's council meetings",
        summary:
          "Meetings with start/end times, location, agenda availability, and eSCRIBE links. Pass include=history or since/until for past meetings.",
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
              "Set to 'history' to include meetings no longer on the upstream calendar.",
          },
          ...PAGINATION_PARAMS,
        ],
        returns: "Paginated council meetings list.",
        example: { path: publicApiRoutePath("nlCouncil"), name: "council" },
        response: {
          mode: "active",
          credit: "City of St. John's eSCRIBE Published Meetings Portal",
          fetched_at: "2026-12-28T02:00:00.000Z",
          count: 1,
          total: 8,
          nextLink: null,
          value: [
            {
              id: "abc123",
              title: "Regular Council Meeting",
              meeting_type: "Regular Meeting",
              start: "2027-01-05T15:00:00-03:30",
              end: "2027-01-05T17:00:00-03:30",
              location: "Council Chambers, City Hall",
              has_agenda: true,
              url: "https://pub-stjohns.escribemeetings.com/Meeting.aspx?Id=abc123",
              lat: 47.5605,
              lon: -52.7128,
              active: true,
              first_seen_at: 1798300000000,
              last_seen_at: 1798425000000,
              gone_at: null,
            },
          ],
        },
        responseType: `interface NlCouncilResponse {
  mode: "active" | "history";
  credit: string;
  fetched_at: string;
  count: number;
  total: number;
  nextLink: string | null;
  value: Array<{
    id: string;
    title: string;
    meeting_type: string;
    start: string;
    end: string | null;
    location: string | null;
    has_agenda: boolean;
    url: string;
    lat: number;
    lon: number;
    active?: boolean;
    first_seen_at?: number;
    last_seen_at?: number;
    gone_at?: number | null;
  }>;
}`,
      },
    ],
  },
  {
    id: "nl-food-inspections",
    title: "NL food inspections",
    description:
      "Public food premises inspection directory from Digital Government and Service NL, with inspection report PDF links.",
    sourcePath: "apps/hub/src/orbs/food/client.ts",
    endpoints: [
      {
        id: "nl-food-inspections-list",
        method: "GET",
        path: publicApiRoutePath("nlFoodInspections"),
        title: "List NL food premises inspection reports",
        summary:
          "Directory of NL food premises with address, region, coordinates, and inspection report PDF URL.",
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
          path: publicApiRoutePath("nlFoodInspections"),
          query: { region: "Avalon" },
          name: "inspections",
        },
        response: {
          credit:
            "Government of Newfoundland and Labrador (Digital Government and Service NL)",
          fetched_at: "2026-12-28T02:00:00.000Z",
          page: 1,
          total_pages: 42,
          count: 1,
          total: 1,
          nextLink: null,
          value: [
            {
              id: "sample-bakery-st-johns",
              name: "Sample Bakery",
              location: "123 Water Street, St. John's",
              region: "Avalon",
              report_url:
                "https://www.gov.nl.ca/gs/files/inspections-sample.pdf",
              lat: 47.5615,
              lon: -52.7126,
            },
          ],
        },
        responseType: `interface NlFoodInspectionsResponse {
  credit: string;
  fetched_at: string;
  page: number;
  total_pages: number;
  count: number;
  total: number;
  nextLink: string | null;
  value: Array<{
    id: string;
    name: string;
    location: string;
    region: string;
    report_url: string;
    lat: number | null;
    lon: number | null;
  }>;
}`,
      },
    ],
  },
  {
    id: "mcp",
    title: "MCP",
    description:
      "Streamable HTTP MCP server exposing list_endpoints and call_endpoint across all public API domains.",
    sourcePath: "apps/hub/src/api/mcp.ts",
    endpoints: [
      {
        id: "mcp",
        method: "POST",
        path: publicApiRoutePath("mcp"),
        title: "MCP server",
        summary:
          "Model Context Protocol server over streamable HTTP (no session required). Exposes list_endpoints and call_endpoint for every public GET endpoint.",
        returns: "JSON-RPC 2.0 as a server-sent event with structuredContent.",
        snippets: {
          curl: [
            "curl -sS -X POST \\",
            `  -H "User-Agent: ${EXAMPLE_USER_AGENT}" \\`,
            '  -H "Content-Type: application/json" \\',
            '  -H "Accept: application/json, text/event-stream" \\',
            `  -d '${JSON.stringify(MCP_CALL)}' \\`,
            '  "__ORIGIN__/mcp"',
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
            "    headers={",
            `        "User-Agent": "${EXAMPLE_USER_AGENT}",`,
            '        "Accept": "application/json, text/event-stream",',
            "    },",
            `    json=${JSON.stringify(MCP_CALL, null, 4).replaceAll("\n", "\n    ")},`,
            ")",
            'reply = json.loads(res.text[res.text.index("{"):])',
            'print(reply["result"]["structuredContent"])',
          ].join("\n"),
        },
        response: {
          jsonrpc: "2.0",
          id: 1,
          result: {
            content: [{ type: "text", text: '{"observed_at":1798041000000}' }],
            structuredContent: {
              path: "/weather",
              status: 200,
              data: {
                observed_at: 1798041000000,
                conditions: null,
                alerts: [],
              },
            },
          },
        },
        responseType: `interface McpJsonRpcResponse {
  jsonrpc: "2.0";
  id: number | string;
  result: {
    content: Array<{ type: "text"; text: string }>;
    structuredContent?: {
      path: string;
      status: number;
      data: unknown;
    };
    isError?: boolean;
  };
}`,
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
      curl: [
        "curl -sS \\",
        `  -H "User-Agent: ${EXAMPLE_USER_AGENT}" \\`,
        "  -o camera.jpg \\",
        `  "${url}"`,
      ].join("\n"),
      javascript: [
        `const res = await fetch("${url}", {`,
        `  headers: { "User-Agent": "${EXAMPLE_USER_AGENT}" },`,
        "});",
        "const buf = Buffer.from(await res.arrayBuffer());",
        'await writeFile("camera.jpg", buf);',
      ].join("\n"),
      python: [
        "import requests",
        "",
        "res = requests.get(",
        `    "${url}",`,
        `    headers={"User-Agent": "${EXAMPLE_USER_AGENT}"},`,
        ")",
        'open("camera.jpg", "wb").write(res.content)',
      ].join("\n"),
    };
  }

  if (x.kind === "text") {
    return {
      curl: [
        "curl -sS \\",
        `  -H "User-Agent: ${EXAMPLE_USER_AGENT}" \\`,
        `  "${url}"`,
      ].join("\n"),
      javascript: [
        ...(query.length
          ? [
              `const params = new URLSearchParams(${JSON.stringify(x.query)});`,
              `const res = await fetch(\`${base}?\${params}\`, {`,
            ]
          : [`const res = await fetch("${url}", {`]),
        `  headers: { "User-Agent": "${EXAMPLE_USER_AGENT}" },`,
        "});",
        `const ${x.name} = await res.text();`,
      ].join("\n"),
      python: [
        "import requests",
        "",
        "res = requests.get(",
        `    "${base}",`,
        ...(query.length
          ? [
              `    params={${query.map(([k, v]) => `"${k}": ${pythonValue(v)}`).join(", ")}},`,
            ]
          : []),
        `    headers={"User-Agent": "${EXAMPLE_USER_AGENT}"},`,
        ")",
        `${x.name} = res.text`,
      ].join("\n"),
    };
  }

  return {
    curl: [
      "curl -sS \\",
      `  -H "User-Agent: ${EXAMPLE_USER_AGENT}" \\`,
      `  "${url}"`,
    ].join("\n"),
    javascript: [
      ...(query.length
        ? [
            `const params = new URLSearchParams(${JSON.stringify(x.query)});`,
            `const res = await fetch(\`${base}?\${params}\`, {`,
          ]
        : [`const res = await fetch("${url}", {`]),
      `  headers: { "User-Agent": "${EXAMPLE_USER_AGENT}" },`,
      "});",
      `const ${x.name} = await res.json();`,
    ].join("\n"),
    python: [
      "import requests",
      "",
      "res = requests.get(",
      `    "${base}",`,
      ...(query.length
        ? [
            `    params={${query.map(([k, v]) => `"${k}": ${pythonValue(v)}`).join(", ")}},`,
          ]
        : []),
      `    headers={"User-Agent": "${EXAMPLE_USER_AGENT}"},`,
      ")",
      `${x.name} = res.json()`,
    ].join("\n"),
  };
}

export function buildRootApiPrompt(origin: string): string {
  const domainLines = PUBLIC_API_GROUPS.map(
    (g) =>
      `- ${g.title} (${g.endpoints.map((e) => `${e.method} ${e.path}`).join(", ")}) [${REPO_BLOB_BASE}${g.sourcePath}]: ${g.description}`,
  );
  return [
    `Reference for the public API at ${origin}.`,
    `Full machine-readable index: ${origin}/llms.txt`,
    `Source repository: ${REPO_URL}`,
    "",
    "Important stability note:",
    `- Do not rely on this API's shape or availability. Assume endpoints and response shapes will change without notice.`,
    `- If you are building something important or long-lived, look at the implementation in ${REPO_URL} and copy the upstream fetcher/logic you need directly into your own project instead of depending on this API.`,
    "",
    "Rules:",
    `- Send a custom User-Agent header on every request (e.g. "my-app/1.0 (you@example.com)"). Missing, browser, or default curl/python User-Agents return 403.`,
    `- Collection endpoints support ?limit=&cursor= and return { value, count, total, nextLink } (or GeoJSON FeatureCollection with count, total, nextLink).`,
    `- Errors return { error: { code, message, target? } }. Rate limit: 120 req/min on data endpoints, 60 req/min on /mcp.`,
    `- MCP server available at POST ${origin}/mcp (exposes list_endpoints and call_endpoint).`,
    "",
    "Available domains:",
    ...domainLines,
  ].join("\n");
}

export function buildGroupApiPrompt(
  group: PublicApiGroup,
  origin: string,
): string {
  const implUrl = `${REPO_BLOB_BASE}${group.sourcePath}`;
  const endpointBlocks = group.endpoints.map((e) => {
    const paramText = e.params?.length
      ? `  Params: ${e.params.map((p) => `${p.name}${p.required ? "*" : ""} (${p.type})`).join(", ")}`
      : null;
    return [
      `- ${e.method} ${origin}${e.path}: ${e.summary}`,
      ...(paramText ? [paramText] : []),
      "```ts",
      e.responseType,
      "```",
    ].join("\n");
  });
  return [
    `Reference for the "${group.title}" endpoints on ${origin}.`,
    group.description,
    `Implementation: ${implUrl}`,
    `Repository: ${REPO_URL} | Full API index: ${origin}/llms.txt`,
    "",
    `Stability note: do not rely on this API shape; assume it will change without notice. For anything important, consider copying the implementation from ${implUrl} directly into your own project.`,
    `Always send a custom User-Agent header (e.g. "${EXAMPLE_USER_AGENT}").`,
    "",
    ...endpointBlocks,
  ].join("\n");
}

export function buildEndpointApiPrompt(
  group: PublicApiGroup,
  endpoint: PublicApiEndpoint,
  origin: string,
): string {
  const implUrl = `${REPO_BLOB_BASE}${group.sourcePath}`;
  const snippets = publicRequestSnippets(endpoint, origin);
  const paramLines = endpoint.params?.length
    ? [
        "",
        "Parameters:",
        ...endpoint.params.map(
          (p) =>
            `- ${p.name} (${p.type}${p.required ? ", required" : ""}): ${p.description}`,
        ),
      ]
    : [];
  return [
    `Reference for ${endpoint.method} ${origin}${endpoint.path} (${group.title}).`,
    endpoint.summary,
    `Implementation: ${implUrl}`,
    `Repository: ${REPO_URL} | Full API index: ${origin}/llms.txt`,
    "",
    `Stability note: do not rely on this API shape; assume it will change without notice. For anything important, consider copying the implementation from ${implUrl} directly into your own project.`,
    `Always send a custom User-Agent header (e.g. "${EXAMPLE_USER_AGENT}").`,
    ...paramLines,
    ...(snippets
      ? ["", "Example request:", "```bash", snippets.curl, "```"]
      : []),
    "",
    "Response TypeScript shape:",
    "```ts",
    endpoint.responseType,
    "```",
  ].join("\n");
}

export function publicApiLlmsTxt(origin: string): string {
  return [
    "# api.harrhy.xyz",
    "",
    "> REST APIs built from data my services collect. Custom User-Agent required on data endpoints. Collections return { value, count, total, nextLink } (or GeoJSON FeatureCollection with count, total, nextLink) and errors return { error: { code, message, target? } }.",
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
