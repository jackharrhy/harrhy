import { z } from "@harrhy/orbit";
import { CORS_HEADERS, jsonResponse, withCors } from "@harrhy/orbit/http";
import { createRouter } from "remix/router";
import { get, post, route } from "remix/routes";
import { brandOrigin } from "../brand.ts";
import {
  API_ORIGIN,
  buildSubdomainOrigin,
  getListsOrbStub,
  getOperatorDid,
  resolvePublicRequestUrl,
  type HubEnv,
} from "../env.ts";
import { ListsError, type SubscribeInput } from "../orbs/lists/store.ts";
import {
  PLOW_API_GROUPS,
  PLOW_API_NOTICE,
  publicApiLlmsTxt,
  publicApiPath,
} from "../plow/api-docs.ts";
import { checkRateLimit, clientRateLimitKey } from "../rate-limit.ts";
import { renderHtml } from "../views/html.ts";
import { PlowApiPage } from "../views/plow/index.ts";
import { createApiActions } from "./plow/api.tsx";
import { createDurablePlowClient, type PlowClient } from "./plow/client.ts";
import { createPlowMcpHandler } from "./plow/mcp.ts";

/** RESTful public civic data API routes served at `api.harrhy.xyz`. */
const publicApiRoutes = route({
  home: get("/"),
  llmsTxt: get("/llms.txt"),
  notify: post("/notify"),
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

interface PublicApiListsClient {
  getList(listId: string): unknown;
  upsertList(
    actorDid: string,
    input: {
      listId: string;
      name: string;
      description?: string;
      fromEmail: string;
      fromName: string;
      publicSignup?: boolean;
    },
  ): unknown;
  subscribe(
    listId: string,
    input: SubscribeInput,
  ):
    | Promise<{
        status: "check_email" | "confirmed" | "skipped_unsubscribed";
      }>
    | {
        status: "check_email" | "confirmed" | "skipped_unsubscribed";
      };
}

export interface PublicApiRouterOptions {
  readonly now?: () => number;
  readonly fetchFn?: typeof fetch;
  readonly lists?: PublicApiListsClient;
  readonly listsOrigin?: string | ((url: URL) => string);
  readonly operatorDid?: string;
}

const PUBLIC_API_GROUPS = PLOW_API_GROUPS.map((g) => ({
  ...g,
  endpoints: g.endpoints.map((e) => ({
    ...e,
    path: publicApiPath(e.path, true),
  })),
}));

const VALID_DOMAINS = new Map(PLOW_API_GROUPS.map((g) => [g.id, g.title]));

const notifyEmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email().max(254));

const UA_EXEMPT_PATHS = new Set(["/", "/llms.txt", "/notify"]);

/** Browsers and uncustomized default HTTP client UAs that are blocked on data endpoints. */
const DISALLOWED_UA_PATTERNS: readonly RegExp[] = [
  /^mozilla\/[45]\.0\b/i,
  /\b(chrome|crios|firefox|fxios|safari|edg|edga|edgios|opr|opera|msie|trident)\//i,
  /^curl(?:\/|$|\s)/i,
  /^wget(?:\/|$|\s)/i,
  /^python-(?:requests|urllib|httpx|aiohttp)(?:\/|$|\s)/i,
  /^python\/\d/i,
  /^go-http-client(?:\/|$|\s)/i,
  /^(?:node|undici|axios|got|superagent|fetch|okhttp|java|libwww-perl|httpie|postmanruntime|insomnia|ruby|php|dart|swift|reqwest)(?:\/|$|\s)/i,
];

function validateApiUserAgent(request: Request): Response | null {
  const ua = (request.headers.get("User-Agent") ?? "").trim();
  const bad =
    ua.length < 3 || DISALLOWED_UA_PATTERNS.some((pattern) => pattern.test(ua));
  if (!bad) return null;
  return jsonResponse(
    {
      error: "Custom User-Agent header required",
      hint: "Set a descriptive User-Agent identifying your script or app, e.g. 'my-app/1.0 (you@example.com)'. Default browser and generic HTTP client User-Agents are not permitted on data endpoints.",
      docs: `${API_ORIGIN}/`,
    },
    403,
    "no-store",
  );
}

function resolveListsOrigin(
  listsOrigin: string | ((url: URL) => string) | undefined,
  url: URL,
): string {
  if (typeof listsOrigin === "function") {
    return listsOrigin(url).replace(/\/+$/, "");
  }
  if (typeof listsOrigin === "string" && listsOrigin.trim()) {
    return listsOrigin.trim().replace(/\/+$/, "");
  }
  return brandOrigin("hub:lists", url);
}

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
      async ({ request, url }, next) => {
        if (request.method === "OPTIONS") {
          return new Response(null, { status: 204, headers: CORS_HEADERS });
        }
        if (!UA_EXEMPT_PATHS.has(url.pathname)) {
          const blocked = validateApiUserAgent(request);
          if (blocked) return withCors(blocked);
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
          user_agent_policy:
            "Custom descriptive User-Agent required on all data endpoints (e.g. my-app/1.0 (you@example.com)). Default browser and generic HTTP client User-Agents are blocked.",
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

      async notify({ request, url }) {
        const limit = checkRateLimit(
          clientRateLimitKey(request, "api-notify"),
          10,
          10 * 60_000,
          now(),
        );
        if (!limit.allowed) {
          return jsonResponse(
            { error: "Too many requests — try again in a few minutes." },
            429,
            "no-store",
          );
        }

        let domain = "";
        let rawEmail = "";
        let project = "";
        const contentType = request.headers.get("Content-Type") ?? "";
        if (contentType.includes("application/json")) {
          const body = (await request.json().catch(() => null)) as {
            domain?: unknown;
            email?: unknown;
            project?: unknown;
          } | null;
          domain = String(body?.domain ?? "").trim();
          rawEmail = String(body?.email ?? "");
          project = String(body?.project ?? "")
            .trim()
            .slice(0, 200);
        } else {
          const form = await request.formData().catch(() => null);
          domain = String(form?.get("domain") ?? "").trim();
          rawEmail = String(form?.get("email") ?? "");
          project = String(form?.get("project") ?? "")
            .trim()
            .slice(0, 200);
        }

        const domainTitle = VALID_DOMAINS.get(domain);
        if (!domainTitle) {
          return jsonResponse(
            { error: "Unknown API domain." },
            400,
            "no-store",
          );
        }
        const parsedEmail = notifyEmailSchema.safeParse(rawEmail);
        if (!parsedEmail.success) {
          return jsonResponse(
            { error: "Enter a valid email address." },
            400,
            "no-store",
          );
        }
        if (!options.lists) {
          return jsonResponse(
            { error: "Notifications are not configured on this server." },
            503,
            "no-store",
          );
        }

        const listId = `api-${domain}`;
        try {
          const existing = await options.lists.getList(listId);
          if (!existing) {
            if (!options.operatorDid) {
              return jsonResponse(
                { error: "Notifications are not configured on this server." },
                503,
                "no-store",
              );
            }
            await options.lists.upsertList(options.operatorDid, {
              listId,
              name: `Harrhy API · ${domainTitle}`,
              description: `Breaking-change notices for api.harrhy.xyz ${domainTitle} endpoints.`,
              fromEmail: "lists@harrhy.xyz",
              fromName: "Harrhy API",
              publicSignup: true,
            });
          }
          const result = await options.lists.subscribe(listId, {
            email: parsedEmail.data,
            name: project || null,
            note: project ? `Project: ${project}` : null,
            metadata: { domain, ...(project ? { project } : {}) },
            consentSource: `api.harrhy.xyz (${domain})`,
            confirmBaseUrl: resolveListsOrigin(options.listsOrigin, url),
          });
          return jsonResponse(
            {
              ok: true,
              status: result.status,
              domain,
              list_id: listId,
            },
            200,
            "no-store",
          );
        } catch (err) {
          const status = err instanceof ListsError ? err.status : 500;
          const message =
            err instanceof Error ? err.message : "Could not save subscription.";
          return jsonResponse({ error: message }, status, "no-store");
        }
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
  return createPublicApiRouter(createDurablePlowClient(env), {
    lists: env.LISTS_ORBS ? getListsOrbStub(env) : undefined,
    listsOrigin: buildSubdomainOrigin(url, env, "lists"),
    operatorDid: getOperatorDid(env) ?? undefined,
  }).fetch(routedRequest);
}
