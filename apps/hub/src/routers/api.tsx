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

/** RESTful public civic data API routes served at `api.harrhy.xyz`. */
const publicApiRoutes = route({
  home: get("/"),
  llmsTxt: get("/llms.txt"),
  mcp: "/mcp",
  plowVehicles: get("/plows/vehicles"),
  plowCoverage: get("/plows/coverage"),
  plowSources: get("/plows/sources"),
  cameras: get("/cameras"),
  cameraFrame: get("/cameras/frames/*key"),
  camera: get("/cameras/:id"),
  cameraCoverage: get("/cameras/:id/coverage"),
  cameraFrames: get("/cameras/:id/frames"),
  cameraStream: get("/cameras/:id/stream"),
  cameraLive: get("/cameras/:id/live.jpg"),
  roadConditions: get("/roads/conditions"),
  roadEvents: get("/roads/events"),
  streets: get("/streets"),
  streetPasses: get("/streets/passes"),
  streetHistory: get("/streets/:id/passes"),
  streetSnowRemoval: get("/streets/snow-removal"),
  weather: get("/weather"),
  weatherForecast: get("/weather/forecast"),
  powerOutages: get("/power/outages"),
  powerOutagesHistory: get("/power/outages/history"),
  powerAreaOutages: get("/power/areas/:key/outages"),
  transitBuses: get("/transit/buses"),
  transitRoutes: get("/transit/routes"),
  transitLateness: get("/transit/lateness"),
  closures: get("/closures"),
  closureSchools: get("/closures/schools"),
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
  const actions = createApiActions(client, {
    now,
    fetchFn,
    hrefs: {
      cameraLive: (id) => publicApiRoutes.cameraLive.href({ id }),
      cameraStream: (id) => publicApiRoutes.cameraStream.href({ id }),
      cameraFrame: (key) => publicApiRoutes.cameraFrame.href({ key }),
    },
  });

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
          domains: {
            plows: {
              vehicles: publicApiRoutes.plowVehicles.href(),
              coverage: publicApiRoutes.plowCoverage.href(),
              sources: publicApiRoutes.plowSources.href(),
            },
            cameras: {
              list: publicApiRoutes.cameras.href(),
              detail: "/cameras/:id",
              coverage: "/cameras/:id/coverage",
              frames: "/cameras/:id/frames",
              stream: "/cameras/:id/stream",
              live: "/cameras/:id/live.jpg",
              archive: "/cameras/frames/*key",
            },
            roads: {
              conditions: publicApiRoutes.roadConditions.href(),
              events: publicApiRoutes.roadEvents.href(),
            },
            streets: {
              list: publicApiRoutes.streets.href(),
              passes: publicApiRoutes.streetPasses.href(),
              history: "/streets/:id/passes",
              snow_removal: publicApiRoutes.streetSnowRemoval.href(),
            },
            weather: {
              current: publicApiRoutes.weather.href(),
              forecast: publicApiRoutes.weatherForecast.href(),
            },
            power: {
              outages: publicApiRoutes.powerOutages.href(),
              history: publicApiRoutes.powerOutagesHistory.href(),
              area: "/power/areas/:key/outages",
            },
            transit: {
              buses: publicApiRoutes.transitBuses.href(),
              routes: publicApiRoutes.transitRoutes.href(),
              lateness: publicApiRoutes.transitLateness.href(),
            },
            closures: {
              current: publicApiRoutes.closures.href(),
              schools: publicApiRoutes.closureSchools.href(),
            },
            ferries: {
              status: publicApiRoutes.ferries.href(),
            },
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

      plowVehicles: actions.apiVehicles,
      plowCoverage: actions.apiCoverage,
      plowSources: actions.apiSources,
      cameras: actions.apiCameras,
      cameraFrame: actions.cameraFrame,
      camera: actions.apiCamera,
      cameraCoverage: actions.apiCameraCoverage,
      cameraFrames: actions.apiCameraFrames,
      cameraStream: actions.apiCameraStream,
      cameraLive: actions.cameraLive,
      roadConditions: actions.apiRoads,
      roadEvents: actions.apiRoadEvents,
      streets: actions.apiStreets,
      streetPasses: actions.apiStreetPasses,
      streetHistory: actions.apiStreetHistory,
      streetSnowRemoval: actions.apiSnowRemoval,
      weather: actions.apiWeather,
      weatherForecast: actions.apiWeatherForecast,
      powerOutages: actions.apiPower,
      powerOutagesHistory: actions.apiPowerHistory,
      powerAreaOutages: actions.apiPowerArea,
      transitBuses: actions.apiTransit,
      transitRoutes: actions.apiTransitRoutes,
      transitLateness: actions.apiTransitLateness,
      closures: actions.apiClosures,
      closureSchools: actions.apiSchoolHistory,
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
