import { CORS_HEADERS, jsonResponse, withCors } from "@harrhy/orbit/http";
import { createRouter } from "remix/router";
import { get, route } from "remix/routes";
import { brandOrigin } from "../brand.ts";
import { API_ORIGIN, resolvePublicRequestUrl, type HubEnv } from "../env.ts";
import {
  PLOW_API_GROUPS,
  PLOW_API_NOTICE,
  publicApiLlmsTxt,
  publicApiPath,
} from "../plow/api-docs.ts";
import { renderHtml } from "../views/html.ts";
import { PlowApiPage } from "../views/plow/index.ts";
import { createApiActions } from "./plow/api.tsx";
import { createDurablePlowClient, type PlowClient } from "./plow/client.ts";
import { createPlowMcpHandler } from "./plow/mcp.ts";

/** Public civic data API routes served at `api.harrhy.xyz`. */
const publicApiRoutes = route({
  home: get("/"),
  llmsTxt: get("/llms.txt"),
  mcp: "/mcp",
  vehicles: get("/vehicles"),
  coverage: get("/coverage"),
  sources: get("/sources"),
  cameras: get("/cameras"),
  camera: get("/cameras/:id"),
  cameraCoverage: get("/cameras/:id/coverage"),
  cameraFrames: get("/cameras/:id/frames"),
  cameraStream: get("/cameras/:id/stream"),
  cameraLive: get("/cameras/:id/live.jpg"),
  cameraFrame: get("/camera-frames/*key"),
  roads: get("/roads"),
  roadEvents: get("/road-events"),
  streets: get("/streets"),
  streetPasses: get("/streets/passes"),
  streetHistory: get("/streets/:id/passes"),
  snowRemoval: get("/snow-removal"),
  weather: get("/weather"),
  weatherForecast: get("/weather/forecast"),
  power: get("/power"),
  powerHistory: get("/power/history"),
  powerArea: get("/power/areas/:key"),
  transit: get("/transit"),
  transitRoutes: get("/transit/routes"),
  transitLateness: get("/transit/lateness"),
  closures: get("/closures"),
  schoolHistory: get("/closures/schools"),
  ferries: get("/ferries"),
});

export interface PublicApiRouterOptions {
  readonly now?: () => number;
  readonly fetchFn?: typeof fetch;
}

const PUBLIC_API_GROUPS = PLOW_API_GROUPS.map((g) => ({
  ...g,
  endpoints: g.endpoints.map((e) => ({
    ...e,
    path: publicApiPath(e.path, true),
  })),
}));

export function createPublicApiRouter(
  client: PlowClient,
  options: PublicApiRouterOptions = {},
) {
  const now = options.now ?? Date.now;
  const fetchFn = options.fetchFn ?? ((input, init) => fetch(input, init));
  const mcpHandler = createPlowMcpHandler(client, now);
  const actions = createApiActions(client, { now, fetchFn });

  const router = createRouter({
    middleware: [
      async ({ request }, next) => {
        if (request.method === "OPTIONS") {
          return new Response(null, { status: 204, headers: CORS_HEADERS });
        }
        return withCors(await next());
      },
    ],
  });

  router.map(publicApiRoutes, {
    actions: {
      home({ request, url }) {
        const origin = url.origin || API_ORIGIN;
        const plowOrigin = `${brandOrigin("hub:plow", url)}/`;
        const accept = request.headers.get("Accept") ?? "";
        if (accept.includes("text/html")) {
          return renderHtml(
            <PlowApiPage origin={origin} mode="api" plowOrigin={plowOrigin} />,
          );
        }
        return jsonResponse({
          name: "Harrhy API",
          docs: `${origin}/`,
          llms: `${origin}/llms.txt`,
          mcp: `${origin}/mcp`,
          endpoints: {
            vehicles: publicApiRoutes.vehicles.href(),
            coverage: publicApiRoutes.coverage.href(),
            sources: publicApiRoutes.sources.href(),
            cameras: publicApiRoutes.cameras.href(),
            roads: publicApiRoutes.roads.href(),
            streets: publicApiRoutes.streets.href(),
            weather: publicApiRoutes.weather.href(),
            power: publicApiRoutes.power.href(),
            transit: publicApiRoutes.transit.href(),
            closures: publicApiRoutes.closures.href(),
            ferries: publicApiRoutes.ferries.href(),
          },
          notice: PLOW_API_NOTICE,
          groups: PUBLIC_API_GROUPS,
        });
      },

      llmsTxt({ url }) {
        return new Response(publicApiLlmsTxt(url.origin || API_ORIGIN), {
          headers: {
            "Content-Type": "text/plain; charset=utf-8",
            "Cache-Control": "public, max-age=3600",
          },
        });
      },

      mcp({ request }) {
        return mcpHandler.fetch(request);
      },

      vehicles: actions.apiVehicles,
      coverage: actions.apiCoverage,
      sources: actions.apiSources,
      cameras: actions.apiCameras,
      camera: actions.apiCamera,
      cameraCoverage: actions.apiCameraCoverage,
      cameraFrames: actions.apiCameraFrames,
      cameraStream: actions.apiCameraStream,
      cameraLive: actions.cameraLive,
      cameraFrame: actions.cameraFrame,
      roads: actions.apiRoads,
      roadEvents: actions.apiRoadEvents,
      streets: actions.apiStreets,
      streetPasses: actions.apiStreetPasses,
      streetHistory: actions.apiStreetHistory,
      snowRemoval: actions.apiSnowRemoval,
      weather: actions.apiWeather,
      weatherForecast: actions.apiWeatherForecast,
      power: actions.apiPower,
      powerHistory: actions.apiPowerHistory,
      powerArea: actions.apiPowerArea,
      transit: actions.apiTransit,
      transitRoutes: actions.apiTransitRoutes,
      transitLateness: actions.apiTransitLateness,
      closures: actions.apiClosures,
      schoolHistory: actions.apiSchoolHistory,
      ferries: actions.apiFerries,
    },
  });

  return router;
}

export function handleApiRequest(
  request: Request,
  env: HubEnv,
): Promise<Response> {
  const url = resolvePublicRequestUrl(request);
  const routedRequest =
    url.href !== request.url ? new Request(url.href, request) : request;
  return createPublicApiRouter(createDurablePlowClient(env)).fetch(
    routedRequest,
  );
}
