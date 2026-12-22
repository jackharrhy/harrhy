/**
 * The public Where the Plow API, as shown on /api and in /llms.txt.
 *
 * Keep this in step with the routes in `routers/plow.ts`: the routes test fails
 * when an `/api/*` route isn't documented here. There is no API contract, so
 * when an endpoint changes, change its entry and say so on the page.
 */

interface ApiParam {
  readonly name: string;
  readonly description: string;
}

export interface ApiEndpoint {
  readonly method: "GET" | "POST" | "WS";
  readonly path: string;
  readonly title: string;
  readonly summary: string;
  readonly params?: readonly ApiParam[];
  /** A request people can click or paste, relative to the site origin. */
  readonly example?: string;
  readonly returns: string;
}

export interface ApiGroup {
  readonly id: string;
  readonly title: string;
  readonly endpoints: readonly ApiEndpoint[];
}

export const PLOW_API_GROUPS: readonly ApiGroup[] = [
  {
    id: "vehicles",
    title: "Vehicles",
    endpoints: [
      {
        method: "GET",
        path: "/api/vehicles",
        title: "Live vehicles",
        summary:
          "Every vehicle currently reporting, across all sources. Refreshed every few seconds; supports ETag revalidation.",
        example: "/api/vehicles",
        returns:
          "GeoJSON FeatureCollection of Points. Properties: source, vehicle_id, description, vehicle_type, bearing, speed (km/h or null), observed_at (ms), depot (name when parked at a depot, else null).",
      },
      {
        method: "GET",
        path: "/api/coverage",
        title: "Coverage trails",
        summary:
          "Where vehicles have been: one trail per vehicle over a time window, up to 7 days.",
        params: [
          {
            name: "hours",
            description: "Look back this many hours, 1 to 168. Default 24.",
          },
          {
            name: "since, until",
            description:
              "An explicit window instead of hours, as epoch ms or ISO 8601. until defaults to now; at most 7 days.",
          },
          {
            name: "source",
            description:
              "Comma-separated source ids (see /api/sources). Default all.",
          },
          {
            name: "bbox",
            description: "west,south,east,north in degrees.",
          },
          { name: "vehicle", description: "One vehicle_id." },
        ],
        example: "/api/coverage?hours=6&source=st_johns",
        returns:
          "GeoJSON FeatureCollection of LineStrings. Properties: source, vehicle_id, vehicle_type, description, timestamps (ms, one per coordinate).",
      },
      {
        method: "GET",
        path: "/api/sources",
        title: "Sources",
        summary: "The towns and fleets being tracked, with feed health.",
        example: "/api/sources",
        returns:
          "{ sources: [{ id, name, center, zoom, minCoverageZoom, homepage, health, lastSuccessAt, vehicleCount, depots }] }",
      },
      {
        method: "WS",
        path: "/ws",
        title: "Live board stream",
        summary:
          "The WebSocket the map uses to receive vehicle updates as they arrive (Cap'n Web). Poll /api/vehicles unless you need push.",
        returns: "Cap'n Web session exposing the live board view.",
      },
    ],
  },
  {
    id: "cameras",
    title: "Cameras",
    endpoints: [
      {
        method: "GET",
        path: "/api/cameras",
        title: "Cameras",
        summary:
          "Provincial highway cameras (511 NL) and NTV webcams, with when a plow was last seen on each.",
        example: "/api/cameras",
        returns:
          "{ credit, cameras: [{ id, provider, name, roadway, view, lng, lat, state, live_image, stream, archived, last_frame_at, last_sighting_at }] }",
      },
      {
        method: "GET",
        path: "/api/cameras/:id",
        title: "One camera",
        summary: "A camera's archived frames and the plows spotted near it.",
        params: [
          {
            name: "hours",
            description: "Look back this many hours, 1 to 168. Default 24.",
          },
        ],
        example: "/api/cameras/nl511:6?hours=24",
        returns:
          "{ id, name, state, credit, frames: [{ at, url, plows }], sightings: [{ at, source, vehicle_id, vehicle, type, distance_m }] }",
      },
      {
        method: "GET",
        path: "/api/cameras/:id/stream",
        title: "Camera stream",
        summary: "The live HLS playlist for an NTV webcam.",
        example: "/api/cameras/ntv:downtown/stream",
        returns: "{ hls } (404 when the camera has no stream).",
      },
      {
        method: "GET",
        path: "/api/sightings",
        title: "Recent sightings",
        summary: "Plows spotted near any camera, newest first.",
        params: [{ name: "limit", description: "How many. Default 30." }],
        example: "/api/sightings?limit=10",
        returns:
          "{ sightings: [{ at, camera_id, camera, source, vehicle, type, distance_m, frame }] }",
      },
      {
        method: "GET",
        path: "/cameras/:id/live.jpg",
        title: "Live camera image",
        summary:
          "The current image from a provincial camera, cached for a minute. © Government of Newfoundland and Labrador.",
        example: "/cameras/nl511:6/live.jpg",
        returns: "image/jpeg",
      },
      {
        method: "GET",
        path: "/camera-frames/*",
        title: "Archived frame",
        summary:
          "An archived camera frame, at the url given by /api/cameras/:id or /api/sightings. Immutable.",
        returns: "image/jpeg",
      },
    ],
  },
  {
    id: "search",
    title: "Search",
    endpoints: [
      {
        method: "GET",
        path: "/api/search",
        title: "Address search",
        summary:
          "Find a street or place in Newfoundland and Labrador. Backed by Nominatim (© OpenStreetMap contributors); please search on Enter, not on every keystroke.",
        params: [{ name: "q", description: "3 to 120 characters." }],
        example: "/api/search?q=Water%20Street",
        returns: "{ results: [{ label, lat, lng }] }",
      },
    ],
  },
  {
    id: "mcp",
    title: "MCP",
    endpoints: [
      {
        method: "POST",
        path: "/mcp",
        title: "MCP server",
        summary:
          "A Model Context Protocol server (streamable HTTP). Tools: plows_near (vehicles near a point now) and street_plowed_recently (has a plow been down this street in the last N hours).",
        returns: "MCP JSON-RPC.",
      },
    ],
  },
];

export const PLOW_API_ENDPOINTS: readonly ApiEndpoint[] =
  PLOW_API_GROUPS.flatMap((g) => g.endpoints);

export const PLOW_API_NOTICE =
  "Endpoints and response shapes can change without notice as the site changes. If you build on this, check back here, and update your code when something moves.";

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
          `- [${e.title}](${origin}${e.example ?? e.path}): ${e.method} ${e.path}. ${e.summary}`,
      ),
      "",
    ]),
  ].join("\n");
}
