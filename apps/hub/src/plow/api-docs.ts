/**
 * The public Where the Plow API, as shown on /api and in /llms.txt.
 *
 * Keep this in step with the routes in `routers/plow.ts`: the routes test fails
 * when an `/api/*` route isn't documented here. There is no API contract, so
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

export type SnippetLanguage = "curl" | "javascript" | "python";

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
    id: "vehicles",
    title: "Vehicles",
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
      {
        id: "live-stream",
        method: "WS",
        path: "/ws",
        title: "Live board stream",
        summary:
          "The WebSocket the map uses to receive vehicle updates as they arrive, over Cap'n Web. It's shaped for the map, not for general use; poll /api/vehicles instead.",
        returns: "A Cap'n Web session exposing the live board view.",
      },
    ],
  },
  {
    id: "cameras",
    title: "Cameras",
    endpoints: [
      {
        id: "list-cameras",
        method: "GET",
        path: "/api/cameras",
        title: "List cameras",
        summary:
          "Provincial highway cameras (511 NL) and NTV webcams, with when a plow was last seen on each.",
        returns:
          "provider is gov_nl or ntv. live_image is set for provincial cameras, stream for NTV. state is pending, live, stale or offline.",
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
              last_sighting_at: 1797934181719,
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
          "One camera's archived frames and the plows spotted near it. URL-encode the id (nl511:6 becomes nl511%3A6).",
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
        returns:
          "frames[].url is an archived JPEG; plows counts vehicles within 300 m when it was taken. distance_m is from the camera.",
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
              plows: 0,
            },
          ],
          sightings: [
            {
              at: 1797934181719,
              source: "provincial",
              vehicle_id: "3624",
              vehicle: "4797 F (Large Plow Full Plow Side Yellow)",
              type: "SA PLOW TRUCK",
              distance_m: 289,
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
        id: "sightings",
        method: "GET",
        path: "/api/sightings",
        title: "List recent sightings",
        summary: "Plows spotted near any camera, newest first.",
        params: [
          {
            name: "limit",
            type: "integer",
            description: "How many to return. Default 30.",
          },
        ],
        returns:
          "frame is the archived JPEG taken at that moment, or null when the camera isn't archived.",
        example: {
          path: "/api/sightings",
          query: { limit: "10" },
          name: "sightings",
        },
        response: {
          sightings: [
            {
              at: 1797954590374,
              camera_id: "nl511:6",
              camera: "Whitbourne Route 1",
              source: "provincial",
              vehicle: "4797 F (Large Plow Full Plow Side Yellow)",
              type: "SA PLOW TRUCK",
              distance_m: 289,
              frame:
                "/camera-frames/plow/cameras/nl511_6/2026-12-22/100941.jpg",
            },
          ],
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
    id: "search",
    title: "Search",
    endpoints: [
      {
        id: "search",
        method: "GET",
        path: "/api/search",
        title: "Search addresses",
        summary:
          "Find a street or place in Newfoundland and Labrador. Backed by Nominatim (© OpenStreetMap contributors): search when someone presses Enter, not on every keystroke.",
        params: [
          {
            name: "q",
            type: "string",
            required: true,
            description: "3–120 characters.",
          },
        ],
        returns: "A handful of matches, best first.",
        example: {
          path: "/api/search",
          query: { q: "Water Street" },
          name: "results",
        },
        response: {
          results: [
            {
              label: "Water Street, St. John's, Newfoundland",
              lat: 47.5535,
              lng: -52.71467,
            },
          ],
        },
      },
    ],
  },
  {
    id: "mcp",
    title: "MCP",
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
            "curl -X POST https://plow.harrhy.xyz/mcp \\",
            '  -H "Content-Type: application/json" \\',
            '  -H "Accept: application/json, text/event-stream" \\',
            `  -d '${JSON.stringify(MCP_CALL)}'`,
          ].join("\n"),
          javascript: [
            'const res = await fetch("https://plow.harrhy.xyz/mcp", {',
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
            '    "https://plow.harrhy.xyz/mcp",',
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

export const PLOW_API_ENDPOINTS: readonly ApiEndpoint[] =
  PLOW_API_GROUPS.flatMap((g) => g.endpoints);

export const PLOW_API_NOTICE =
  "Endpoints and response shapes can change without notice as the site changes. If you build on this, check back here, and update your code when something moves.";

export const PLOW_API_ERRORS: readonly { status: number; meaning: string }[] = [
  { status: 400, meaning: "A parameter is missing or out of range." },
  { status: 404, meaning: "No such camera, stream or frame." },
  {
    status: 502,
    meaning:
      "An upstream service (a feed, 511, NTV or Nominatim) failed. Try again shortly.",
  },
  {
    status: 503,
    meaning: "This server isn't set up for that data (no 511 key).",
  },
];

function pythonValue(v: string): string {
  return /^\d+$/.test(v) ? v : JSON.stringify(v);
}

/** Request snippets for one endpoint, in every language, against `origin`. */
export function requestSnippets(
  e: ApiEndpoint,
  origin: string,
): Record<SnippetLanguage, string> | null {
  if (e.snippets) return { ...e.snippets };
  const x = e.example;
  if (!x) return null;
  const query = Object.entries(x.query ?? {});
  const qs = new URLSearchParams(x.query ?? {}).toString();
  const url = `${origin}${x.path}${qs ? `?${qs}` : ""}`;
  if (x.kind === "image") {
    return {
      curl: `curl -o camera.jpg "${url}"`,
      javascript: [
        `const res = await fetch("${url}");`,
        "const blob = await res.blob();",
        "img.src = URL.createObjectURL(blob);",
      ].join("\n"),
      python: [
        "import requests",
        "",
        `res = requests.get("${url}")`,
        'open("camera.jpg", "wb").write(res.content)',
      ].join("\n"),
    };
  }
  return {
    curl: `curl "${url}"`,
    javascript: query.length
      ? [
          `const params = new URLSearchParams(${JSON.stringify(x.query)});`,
          `const res = await fetch(\`${origin}${x.path}?\${params}\`);`,
          `const ${x.name} = await res.json();`,
        ].join("\n")
      : [
          `const res = await fetch("${url}");`,
          `const ${x.name} = await res.json();`,
        ].join("\n"),
    python: [
      "import requests",
      "",
      query.length
        ? [
            "res = requests.get(",
            `    "${origin}${x.path}",`,
            `    params={${query.map(([k, v]) => `"${k}": ${pythonValue(v)}`).join(", ")}},`,
            ")",
          ].join("\n")
        : `res = requests.get("${url}")`,
      `${x.name} = res.json()`,
    ].join("\n"),
  };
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
