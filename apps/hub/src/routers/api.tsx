import { unsealSession } from "@harrhy/atproto";
import { z } from "@harrhy/orbit";
import type { OrbEvalTarget } from "@harrhy/orbit/eval";
import {
  CORS_HEADERS,
  jsonResponse,
  resolvePublicRequestUrl,
  withCors,
} from "@harrhy/orbit/http";
import {
  createRouter,
  type Controller,
  type RequestContext,
} from "remix/router";
import {
  PUBLIC_API_GROUPS,
  PUBLIC_API_NOTICE,
  publicApiLlmsTxt,
} from "../api/docs.ts";
import { publicApiRoutes } from "../api/routes.ts";
import {
  apiError,
  paginateItems,
  parseHistoryDays,
  parseOptionalIntParam,
  parsePagination,
  parseTimeRange,
  parseTimestamp,
  validateApiUserAgent,
} from "../api/rest.ts";
import { API_ORIGIN, brandOrigin } from "../brand.ts";
import {
  createPlowColdBucket,
  getCameraStub,
  getClosuresStub,
  getHarbourOrbStub,
  getListsOrbStub,
  getOperatorDid,
  getPlowOrbStub,
  getPlowSourceStub,
  getSessionSecret,
  getStreetsStub,
  getTransitStub,
  getWeatherStub,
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
import {
  loadConsolidatedNlEvents,
  renderEventsIcs,
  type LoadNlEventsOptions,
  type NlEventsSnapshot,
} from "../api/nl-events.ts";
import { buildSubdomainOrigin } from "../host-routing.ts";
import {
  CAMERA_CREDIT,
  CAMERA_TIMEZONE,
  cameraCredit,
  type PublicCameraProvider,
} from "../orbs/cameras/client.ts";
import { SCHOOLS_CREDIT } from "../orbs/closures/client.ts";
import type { StJohnsCouncilSnapshot } from "../orbs/council/client.ts";
import { FERRIES_CREDIT } from "../orbs/ferries/client.ts";
import type { NlFoodInspectionsSnapshot } from "../orbs/food/client.ts";
import type { NlFuelSnapshot } from "../orbs/fuel/client.ts";
import type {
  NlOceanBuoysSnapshot,
  NlTidesSnapshot,
} from "../orbs/marine/client.ts";
import {
  ROADS_CREDIT,
  type RoadEventFeature,
  type RoadFeature,
  type RoadReport,
} from "../orbs/roads/client.ts";
import type { MetrobusBulletinsSnapshot } from "../orbs/transit/client.ts";
import { WEATHER_CREDIT } from "../orbs/weather/client.ts";
import { FEED_USER_AGENT, type FeedFetch } from "../shared/feed-fetch.ts";
import type { FerryFeature, WeatherForecast } from "../shared/map-legends.ts";
import type {
  CameraCoverageDetail,
  CameraFrameRow,
  CameraRow,
  CameraSummaryRow,
} from "../orbs/cameras/store.ts";
import type { ClosuresSnapshot, SchoolView } from "../orbs/closures/store.ts";
import { ListsError, type SubscribeInput } from "../orbs/lists/store.ts";
import type { PlowLiveVehicleRow } from "../orbs/plow/store.ts";
import type {
  SnowRemovalSnapshot,
  StreetPassesSnapshot,
  StreetsGeoJSON,
} from "../orbs/streets/store.ts";
import type {
  TransitLateness,
  TransitLive,
  TransitRoutes,
} from "../orbs/transit/store.ts";
import type {
  WeatherAlertHistoryRow,
  WeatherObsHistoryRow,
  WeatherSnapshot,
} from "../orbs/weather/store.ts";
import {
  inBbox,
  parseBbox,
  type PlowBbox,
  type PlowTrail,
  trailsToFeatureCollection,
} from "../plow/coverage.ts";
import {
  checkRateLimit,
  clientRateLimitKey,
  rateLimitHeaders,
  type RateLimitResult,
} from "../shared/rate-limit.ts";
import { PlowApiPage } from "../views/api-docs.tsx";
import { renderHtml } from "../views/html.ts";
import {
  binaryResponse,
  cachedJson,
  edgeCached,
  textResponse,
} from "../api/http-cache.ts";
import { createPublicApiMcpHandler, type McpAuthContext } from "../api/mcp.ts";
import type {
  EnrichedHarbourEntity,
  EnrichedHarbourEvent,
  EnrichedHarbourJob,
  EnrichedHarbourNews,
  HarbourEntityQuery,
  HarbourEventQuery,
  HarbourJobQuery,
  HarbourNewsQuery,
} from "../orbs/harbour/store/index.ts";
import { buildSingletonOrbEvalTarget } from "../shared/codemode-mcp.ts";
import { unsealMcpAccessToken } from "../shared/oauth-as.ts";
import { createHubContext } from "../context.ts";
import { buildHubOrbEvalTargets } from "./orbs-rpc.ts";
import {
  LIVE_CACHE_CONTROL,
  liveFeatureCollection,
  loadSources,
  type PlowSourceStats,
  resolveCoverageWindow,
  selectedSources,
} from "../plow/query.ts";

// ── Per-Orb Domain Client Contracts ─────────────────────────────────────────

interface PlowDomainClient {
  readLive(): Promise<PlowLiveVehicleRow[]>;
  coverage(
    sourceId: string,
    params: { since: number; until: number; bbox?: PlowBbox },
  ): Promise<PlowTrail[]>;
  sourceStats(sourceId: string): Promise<PlowSourceStats | null>;
}

interface CamerasDomainClient {
  listCameras(): Promise<CameraSummaryRow[]>;
  cameraCoverage(cameraId: string): Promise<CameraCoverageDetail | null>;
  cameraDetail(
    cameraId: string,
    since: number,
  ): Promise<{ camera: CameraRow; frames: CameraFrameRow[] } | null>;
  cameraFramesInRange(
    cameraId: string,
    since: number,
    until: number,
    limit?: number,
  ): Promise<{ camera: CameraRow; frames: CameraFrameRow[] } | null>;
  cameraStream(cameraId: string): Promise<string | null>;
  readCameraFrame(key: string): Promise<ReadableStream | null>;
}

interface RoadsDomainClient {
  roadConditions(opts?: {
    includeHistory?: boolean;
    sinceMs?: number;
    untilMs?: number;
  }): Promise<RoadReport<RoadFeature> | null>;
  roadEvents(opts?: {
    includeHistory?: boolean;
    sinceMs?: number;
    untilMs?: number;
  }): Promise<RoadReport<RoadEventFeature> | null>;
  ferries(opts?: {
    includeHistory?: boolean;
    sinceMs?: number;
    untilMs?: number;
  }): Promise<RoadReport<FerryFeature> | null>;
}

interface StreetsDomainClient {
  streets(): Promise<StreetsGeoJSON>;
  streetPasses(): Promise<StreetPassesSnapshot>;
  streetHistory(segmentId: number): Promise<number[]>;
  snowRemoval(): Promise<SnowRemovalSnapshot>;
}

interface WeatherDomainClient {
  weather(frameBase: string): Promise<WeatherSnapshot>;
  weatherForecast(): Promise<WeatherForecast | null>;
  weatherObsHistory?(opts: {
    sinceMs: number;
    untilMs: number;
    station?: string | null;
  }): Promise<WeatherObsHistoryRow[]>;
  weatherAlertHistory?(opts: {
    sinceMs: number;
    untilMs: number;
  }): Promise<WeatherAlertHistoryRow[]>;
}

interface TransitDomainClient {
  transit(): Promise<TransitLive>;
  transitRoutes(): Promise<TransitRoutes>;
  transitLateness(days: number): Promise<TransitLateness>;
  transitBulletins?(opts?: {
    includeHistory?: boolean;
    sinceMs?: number;
    untilMs?: number;
  }): Promise<MetrobusBulletinsSnapshot>;
}

interface ClosuresDomainClient {
  closures(): Promise<ClosuresSnapshot>;
  schoolHistory(days: number): Promise<SchoolView[]>;
}

interface NlCivicDomainClient {
  events(
    opts: Omit<LoadNlEventsOptions, "fetchFn" | "loadHarbourEvents">,
  ): Promise<NlEventsSnapshot>;
  tides(station?: string | null): Promise<NlTidesSnapshot>;
  tideHistory?(opts: {
    station?: string | null;
    sinceMs: number;
    untilMs: number;
  }): Promise<
    Array<{
      station_code: string;
      observed_at: string;
      meters: number;
    }>
  >;
  buoys?(): Promise<NlOceanBuoysSnapshot>;
  buoyHistory?(opts: {
    buoy?: string | null;
    sinceMs: number;
    untilMs: number;
  }): Promise<
    Array<{
      buoy_id: string;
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
    }>
  >;
  fuel(): Promise<NlFuelSnapshot>;
  fuelHistory?(opts?: {
    sinceMs?: number;
    untilMs?: number;
    product?: string | null;
  }): Promise<
    Array<{
      effective_date: string;
      observed_at: number;
      id: string;
      label: string;
      zone: string;
      cents_per_litre: number;
      excludes_taxes: boolean;
      pdf_url: string | null;
    }>
  >;
  council(
    daysOrOpts?:
      | number
      | {
          days?: number;
          sinceIso?: string;
          untilIso?: string;
          includeHistory?: boolean;
        },
  ): Promise<StJohnsCouncilSnapshot>;
  foodInspections(opts: {
    page?: number;
    region?: string;
    q?: string;
  }): Promise<NlFoodInspectionsSnapshot>;
}

interface ListsDomainClient {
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

interface HarbourDomainClient {
  queryJobs(
    filters?: HarbourJobQuery,
  ): Promise<EnrichedHarbourJob[]> | EnrichedHarbourJob[];
  queryEntities(
    filters?: HarbourEntityQuery,
  ): Promise<EnrichedHarbourEntity[]> | EnrichedHarbourEntity[];
  queryEvents(
    filters?: HarbourEventQuery,
  ): Promise<EnrichedHarbourEvent[]> | EnrichedHarbourEvent[];
  queryNews(
    filters?: HarbourNewsQuery,
  ): Promise<EnrichedHarbourNews[]> | EnrichedHarbourNews[];
}

/** Each Orb / feed owns its own domain client contract — no god-object client. */
export interface PublicApiDeps {
  readonly plows: PlowDomainClient;
  readonly cameras: CamerasDomainClient;
  readonly roads: RoadsDomainClient;
  readonly streets: StreetsDomainClient;
  readonly weather: WeatherDomainClient;
  readonly transit: TransitDomainClient;
  readonly closures: ClosuresDomainClient;
  readonly harbour?: HarbourDomainClient;
  readonly nlCivic?: NlCivicDomainClient;
  readonly lists?: ListsDomainClient;
  readonly listsOrigin?: string | ((url: URL) => string);
  readonly operatorDid?: string;
  readonly isOperator?: (request: Request) => Promise<boolean>;
  readonly resolveMcpAuth?: (request: Request) => Promise<McpAuthContext>;
  readonly loadOrbTargets?: (
    auth: McpAuthContext,
    filterOrbs?: string[],
  ) => Promise<readonly OrbEvalTarget[]>;
  readonly now?: () => number;
  readonly fetchFn?: typeof fetch;
}

const VALID_DOMAINS = new Map(PUBLIC_API_GROUPS.map((g) => [g.id, g.title]));

const notifyEmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email().max(254));

const UA_EXEMPT_PATHS = new Set([
  "/",
  "/llms.txt",
  "/mcp",
  "/.well-known/oauth-protected-resource",
  "/notify",
  "/nl/events.ics",
]);

const RATE_LIMIT_EXEMPT_PATHS = new Set([
  "/",
  "/llms.txt",
  "/.well-known/oauth-protected-resource",
  "/notify",
]);

function withRateLimitHeaders(
  response: Response,
  limit: RateLimitResult,
): Response {
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries(rateLimitHeaders(limit))) {
    headers.set(k, v);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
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

function createPublicApiController(
  deps: PublicApiDeps,
  mcpHandler: ReturnType<typeof createPublicApiMcpHandler>,
) {
  const now = deps.now ?? Date.now;
  const fetchFn = deps.fetchFn ?? ((input, init) => fetch(input, init));

  return {
    actions: {
      async home({ request, url }) {
        const origin = url.origin || API_ORIGIN;
        const plowOrigin = `${brandOrigin("hub:plow", url)}/`;
        const accept = request.headers.get("Accept") ?? "";
        const isOperator =
          accept.includes("text/html") && deps.isOperator
            ? await deps.isOperator(request)
            : false;
        const response = accept.includes("text/html")
          ? await renderHtml(
              <PlowApiPage
                origin={origin}
                mode="api"
                plowOrigin={plowOrigin}
                isOperator={isOperator}
                requestUrl={url.href}
              />,
            )
          : jsonResponse({
              name: "api.harrhy.xyz",
              docs: `${origin}/`,
              llms: `${origin}/llms.txt`,
              mcp: `${origin}/mcp`,
              user_agent_policy:
                "Custom descriptive User-Agent required on all data endpoints (e.g. my-app/1.0 (you@example.com)). Default browser and generic HTTP client User-Agents are blocked.",
              domains: Object.fromEntries(
                PUBLIC_API_GROUPS.map((g) => [
                  g.id,
                  Object.fromEntries(g.endpoints.map((e) => [e.id, e.path])),
                ]),
              ),
              notice: PUBLIC_API_NOTICE,
              groups: PUBLIC_API_GROUPS,
            });
        const headers = new Headers(response.headers);
        headers.set("Vary", "Accept");
        return new Response(response.body, {
          status: response.status,
          statusText: response.statusText,
          headers,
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

      oauthProtectedResource({ url }) {
        const origin = url.origin || API_ORIGIN;
        const authOrigin = brandOrigin("app:auth", url);
        return jsonResponse(
          {
            resource: `${origin}/mcp`,
            authorization_servers: [authOrigin],
            bearer_methods_supported: ["header"],
            resource_documentation: `${origin}/#mcp`,
          },
          200,
          "public, max-age=3600",
        );
      },

      async notify({ request, url }) {
        const limit = checkRateLimit(
          clientRateLimitKey(request, "api-notify"),
          10,
          10 * 60_000,
          now(),
        );
        if (!limit.allowed) {
          return withRateLimitHeaders(
            apiError(
              "RateLimited",
              "Too many requests — try again in a few minutes.",
              429,
            ),
            limit,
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
          return apiError(
            "InvalidParameter",
            "Unknown API domain.",
            400,
            "domain",
          );
        }
        const parsedEmail = notifyEmailSchema.safeParse(rawEmail);
        if (!parsedEmail.success) {
          return apiError(
            "InvalidParameter",
            "Enter a valid email address.",
            400,
            "email",
          );
        }
        if (!deps.lists) {
          return apiError(
            "NotConfigured",
            "Notifications are not configured on this server.",
            503,
          );
        }

        const listId = `api-${domain}`;
        try {
          const existing = await deps.lists.getList(listId);
          if (!existing) {
            if (!deps.operatorDid) {
              return apiError(
                "NotConfigured",
                "Notifications are not configured on this server.",
                503,
              );
            }
            await deps.lists.upsertList(deps.operatorDid, {
              listId,
              name: `Harrhy API - ${domainTitle}`,
              description: `Breaking-change notices for api.harrhy.xyz ${domainTitle} endpoints.`,
              fromEmail: "lists@harrhy.xyz",
              fromName: "Harrhy API",
              publicSignup: true,
            });
          }
          const result = await deps.lists.subscribe(listId, {
            email: parsedEmail.data,
            name: project || null,
            note: project ? `Project: ${project}` : null,
            metadata: { domain, ...(project ? { project } : {}) },
            consentSource: `api.harrhy.xyz (${domain})`,
            confirmBaseUrl: resolveListsOrigin(deps.listsOrigin, url),
          });
          return jsonResponse(
            { ok: true, status: result.status, domain, list_id: listId },
            200,
            "no-store",
          );
        } catch (err) {
          const status = err instanceof ListsError ? err.status : 500;
          const message =
            err instanceof Error ? err.message : "Could not save subscription.";
          return apiError("SubscriptionFailed", message, status);
        }
      },

      mcp({ request }) {
        return mcpHandler.fetch(request);
      },

      // ── Plows ─────────────────────────────────────────────────────────────
      async plowVehicles({ request, url }) {
        const page = parsePagination(url);
        if (page instanceof Response) return page;
        const sourceFilter = url.searchParams.get("source")?.trim() || null;
        const rawLat = url.searchParams.get("lat");
        const rawLng = url.searchParams.get("lng");
        const rawRadiusKm = url.searchParams.get("radius_km");
        let near: { lat: number; lng: number; radiusKm: number } | null = null;
        if (rawLat !== null || rawLng !== null || rawRadiusKm !== null) {
          if (rawLat === null || rawLat.trim() === "") {
            return apiError(
              "InvalidParameter",
              "lat must be a number between -90 and 90",
              400,
              "lat",
            );
          }
          if (rawLng === null || rawLng.trim() === "") {
            return apiError(
              "InvalidParameter",
              "lng must be a number between -180 and 180",
              400,
              "lng",
            );
          }
          if (rawRadiusKm !== null && rawRadiusKm.trim() === "") {
            return apiError(
              "InvalidParameter",
              "radius_km must be between 0.1 and 50",
              400,
              "radius_km",
            );
          }
          const lat = Number(rawLat);
          const lng = Number(rawLng);
          const radiusKm = rawRadiusKm === null ? 2 : Number(rawRadiusKm);
          if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
            return apiError(
              "InvalidParameter",
              "lat must be a number between -90 and 90",
              400,
              "lat",
            );
          }
          if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
            return apiError(
              "InvalidParameter",
              "lng must be a number between -180 and 180",
              400,
              "lng",
            );
          }
          if (!Number.isFinite(radiusKm) || radiusKm < 0.1 || radiusKm > 50) {
            return apiError(
              "InvalidParameter",
              "radius_km must be between 0.1 and 50",
              400,
              "radius_km",
            );
          }
          near = { lat, lng, radiusKm };
        }

        const fc = liveFeatureCollection(await deps.plows.readLive());
        const baseFeatures = sourceFilter
          ? fc.features.filter((f) => f.properties.source === sourceFilter)
          : fc.features;
        type PlowVehicleFeature = Omit<
          (typeof baseFeatures)[number],
          "properties"
        > & {
          properties: (typeof baseFeatures)[number]["properties"] & {
            distance_km?: number;
          };
        };
        let features: PlowVehicleFeature[] = baseFeatures;

        if (near) {
          const { lat, lng, radiusKm } = near;
          features = features
            .map((f) => {
              const [fLng, fLat] = f.geometry.coordinates;
              const dLat = ((fLat - lat) * Math.PI) / 180;
              const dLng = ((fLng - lng) * Math.PI) / 180;
              const h =
                Math.sin(dLat / 2) ** 2 +
                Math.cos((lat * Math.PI) / 180) *
                  Math.cos((fLat * Math.PI) / 180) *
                  Math.sin(dLng / 2) ** 2;
              const km = 2 * 6371 * Math.asin(Math.sqrt(h));
              return { f, km };
            })
            .filter((x) => x.km <= radiusKm)
            .toSorted((a, b) => a.km - b.km)
            .map(({ f, km }) => ({
              ...f,
              properties: {
                ...f.properties,
                distance_km: Math.round(km * 100) / 100,
              },
            }));
        }

        const paged = paginateItems(features, url, page);
        return cachedJson(
          request,
          {
            type: "FeatureCollection",
            count: paged.count,
            total: paged.total,
            nextLink: paged.nextLink,
            features: paged.slice,
          },
          LIVE_CACHE_CONTROL,
        );
      },

      async plowTrails({ request, url }) {
        const page = parsePagination(url);
        if (page instanceof Response) return page;
        const window = resolveCoverageWindow(url, now());
        if ("error" in window) {
          return apiError("InvalidParameter", window.error, 400, "hours");
        }
        const rawBbox = url.searchParams.get("bbox");
        let bbox = parseBbox(rawBbox);
        if (rawBbox && !bbox) {
          return apiError(
            "InvalidParameter",
            "bbox must be west,south,east,north",
            400,
            "bbox",
          );
        }
        const rawLat = url.searchParams.get("lat");
        const rawLng = url.searchParams.get("lng");
        const rawRadiusM = url.searchParams.get("radius_m");
        let nearBbox: PlowBbox | null = null;
        if (rawLat !== null || rawLng !== null || rawRadiusM !== null) {
          if (rawLat === null || rawLat.trim() === "") {
            return apiError(
              "InvalidParameter",
              "lat must be a number between -90 and 90",
              400,
              "lat",
            );
          }
          if (rawLng === null || rawLng.trim() === "") {
            return apiError(
              "InvalidParameter",
              "lng must be a number between -180 and 180",
              400,
              "lng",
            );
          }
          if (rawRadiusM !== null && rawRadiusM.trim() === "") {
            return apiError(
              "InvalidParameter",
              "radius_m must be between 10 and 5000",
              400,
              "radius_m",
            );
          }
          const lat = Number(rawLat);
          const lng = Number(rawLng);
          const radiusM = rawRadiusM === null ? 60 : Number(rawRadiusM);
          if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
            return apiError(
              "InvalidParameter",
              "lat must be a number between -90 and 90",
              400,
              "lat",
            );
          }
          if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
            return apiError(
              "InvalidParameter",
              "lng must be a number between -180 and 180",
              400,
              "lng",
            );
          }
          if (!Number.isFinite(radiusM) || radiusM < 10 || radiusM > 5000) {
            return apiError(
              "InvalidParameter",
              "radius_m must be between 10 and 5000",
              400,
              "radius_m",
            );
          }
          const latPad = radiusM / 111_320;
          const lngPad =
            radiusM /
            (111_320 * Math.max(0.2, Math.cos((lat * Math.PI) / 180)));
          nearBbox = {
            west: lng - lngPad,
            south: lat - latPad,
            east: lng + lngPad,
            north: lat + latPad,
          };
          if (!bbox) bbox = nearBbox;
        }
        const vehicle = url.searchParams.get("vehicle");
        const trails = (
          await Promise.all(
            selectedSources(url).map((s) =>
              deps.plows
                .coverage(s.id, { ...window, ...(bbox ? { bbox } : {}) })
                .catch(() => []),
            ),
          )
        )
          .flat()
          .filter((t) => !vehicle || t.vehicleId === vehicle);
        const fc = trailsToFeatureCollection(trails);
        type PlowTrailFeature = Omit<
          (typeof fc.features)[number],
          "properties"
        > & {
          properties: (typeof fc.features)[number]["properties"] & {
            last_passed_at?: number;
          };
        };
        let features: PlowTrailFeature[] = fc.features;
        if (nearBbox) {
          const box = nearBbox;
          features = features
            .map((f, idx) => {
              const t = trails[idx]!;
              let last = 0;
              t.coordinates.forEach(([x, y], i) => {
                if (inBbox({ lng: x, lat: y }, box)) {
                  last = Math.max(last, t.timestamps[i] ?? 0);
                }
              });
              return { f, last };
            })
            .filter((x) => x.last > 0)
            .toSorted((a, b) => b.last - a.last)
            .map(({ f, last }) => ({
              ...f,
              properties: {
                ...f.properties,
                last_passed_at: last,
              },
            }));
        }
        const paged = paginateItems(features, url, page);
        const recent = now() - window.until < 3_600_000;
        return cachedJson(
          request,
          {
            type: "FeatureCollection",
            count: paged.count,
            total: paged.total,
            nextLink: paged.nextLink,
            features: paged.slice,
          },
          recent ? "public, max-age=60" : "public, max-age=3600",
        );
      },

      async plowSources({ request, url }) {
        const page = parsePagination(url);
        if (page instanceof Response) return page;
        const sources = await loadSources(
          deps.plows as Parameters<typeof loadSources>[0],
        );
        const paged = paginateItems(sources, url, page);
        return cachedJson(
          request,
          {
            count: paged.count,
            total: paged.total,
            nextLink: paged.nextLink,
            value: paged.slice,
          },
          "public, max-age=30",
        );
      },

      // ── Cameras (public gov_nl + city only; NTV webcams stay internal to plow/map) ──
      async cameras({ request, url }) {
        const page = parsePagination(url);
        if (page instanceof Response) return page;
        const providerFilter = url.searchParams.get("provider")?.trim() || null;
        const all = (await deps.cameras.listCameras()).filter(
          (c) => c.provider !== "ntv",
        );
        const filtered = providerFilter
          ? all.filter((c) => c.provider === providerFilter)
          : all;
        const mapped = filtered.map((c) => ({
          id: c.camera_id,
          provider: c.provider as PublicCameraProvider,
          name: c.camera_name,
          roadway: c.roadway,
          view: c.view_note,
          lng: c.lng,
          lat: c.lat,
          state: c.camera_state,
          live_image: c.image_url
            ? publicApiRoutes.cameraLive.href({ id: c.camera_id })
            : null,
          archived: c.archive_enabled === 1,
          first_frame_at: c.first_frame_at,
          last_frame_at: c.last_frame_at,
          total_frames: c.total_frames,
          coverage_days: c.coverage_days,
        }));
        const paged = paginateItems(mapped, url, page);
        return cachedJson(
          request,
          {
            credit: CAMERA_CREDIT,
            count: paged.count,
            total: paged.total,
            nextLink: paged.nextLink,
            value: paged.slice,
          },
          "public, max-age=60",
        );
      },

      async camera({ request, params }) {
        const cov = await deps.cameras.cameraCoverage(params.id);
        if (!cov || cov.camera.provider === "ntv") {
          return apiError(
            "NotFound",
            `Unknown camera: ${params.id}`,
            404,
            "id",
          );
        }
        const stream = cov.camera.feed_url
          ? await deps.cameras.cameraStream(params.id).catch(() => null)
          : null;
        return cachedJson(
          request,
          {
            id: cov.camera.camera_id,
            name: cov.camera.camera_name,
            provider: cov.camera.provider as PublicCameraProvider,
            roadway: cov.camera.roadway,
            view: cov.camera.view_note,
            lng: cov.camera.lng,
            lat: cov.camera.lat,
            state: cov.camera.camera_state,
            credit: cameraCredit(cov.camera.provider),
            live_image: cov.camera.image_url
              ? publicApiRoutes.cameraLive.href({ id: cov.camera.camera_id })
              : null,
            stream,
            coverage: {
              timezone: CAMERA_TIMEZONE,
              total_frames: cov.total_frames,
              first_frame_at: cov.first_frame_at,
              last_frame_at: cov.last_frame_at,
              days: cov.days.map((d) => ({
                day_local: d.day_local,
                frame_count: d.frame_count,
                first_at: d.first_at,
                last_at: d.last_at,
              })),
            },
          },
          "public, max-age=60",
        );
      },

      async cameraFrames({ request, params, url }) {
        const page = parsePagination(url, 100, 1000);
        if (page instanceof Response) return page;
        const current = now();
        const rawSince = url.searchParams.get("since");
        const rawUntil = url.searchParams.get("until");
        const hours = parseOptionalIntParam(url, "hours", 1, 366 * 24);
        if (hours instanceof Response) return hours;

        const until =
          rawUntil !== null && rawUntil.trim() !== ""
            ? parseTimestamp(rawUntil)
            : current;
        if (until === null) {
          return apiError(
            "InvalidParameter",
            "until must be an ISO 8601 timestamp or epoch ms",
            400,
            "until",
          );
        }
        const since =
          rawSince !== null && rawSince.trim() !== ""
            ? parseTimestamp(rawSince)
            : until - (hours ?? 24) * 3_600_000;
        if (
          since === null ||
          since > until ||
          until - since > 366 * 86_400_000
        ) {
          return apiError(
            "InvalidParameter",
            "Invalid since/until range (max 366 days)",
            400,
            "since",
          );
        }

        const detail = await deps.cameras.cameraFramesInRange(
          params.id,
          since,
          until,
          2000,
        );
        if (!detail || detail.camera.provider === "ntv") {
          return apiError(
            "NotFound",
            `Unknown camera: ${params.id}`,
            404,
            "id",
          );
        }
        const frames = detail.frames.map((f) => ({
          at: f.captured_at,
          url: publicApiRoutes.cameraFrame.href({ key: f.r2_key }),
          content_type: f.content_type as "image/jpeg" | "video/h264",
          bytes: f.byte_size,
        }));
        const paged = paginateItems(frames, url, page);
        return cachedJson(
          request,
          {
            id: detail.camera.camera_id,
            name: detail.camera.camera_name,
            provider: detail.camera.provider as PublicCameraProvider,
            credit: cameraCredit(detail.camera.provider),
            since,
            until,
            count: paged.count,
            total: paged.total,
            nextLink: paged.nextLink,
            value: paged.slice,
          },
          current - until > 3_600_000
            ? "public, max-age=3600"
            : "public, max-age=60",
        );
      },

      async cameraLive({ request, params }) {
        return edgeCached(request, async () => {
          const detail = await deps.cameras.cameraDetail(params.id, now());
          const src =
            detail?.camera.provider === "ntv" ? null : detail?.camera.image_url;
          if (!src) {
            return apiError(
              "NotFound",
              `Unknown camera: ${params.id}`,
              404,
              "id",
            );
          }
          const upstream = await fetchFn(src, {
            headers: { "User-Agent": FEED_USER_AGENT },
            signal: AbortSignal.timeout(10_000),
          }).catch(() => null);
          if (!upstream?.ok) {
            return apiError(
              "UpstreamUnavailable",
              "Camera image unavailable right now",
              502,
            );
          }
          return binaryResponse(upstream.body, {
            headers: {
              "Content-Type":
                upstream.headers.get("Content-Type") || "image/jpeg",
              "Cache-Control": "public, max-age=30",
            },
          });
        });
      },

      async cameraFrame({ params }) {
        if (
          !/^plow\/cameras\/[\w-]+\/\d{4}-\d{2}-\d{2}\/\d{6}\.jpg$/.test(
            params.key,
          ) ||
          params.key.startsWith("plow/cameras/ntv-")
        ) {
          return apiError("NotFound", "Frame not found", 404, "key");
        }
        const body = await deps.cameras.readCameraFrame(params.key);
        if (!body) {
          return apiError("NotFound", "Frame not found", 404, "key");
        }
        return binaryResponse(body, {
          headers: {
            "Content-Type": "image/jpeg",
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "public, max-age=31536000, immutable",
          },
        });
      },

      // ── Roads ─────────────────────────────────────────────────────────────
      async roadConditions({ request, url }) {
        const page = parsePagination(url);
        if (page instanceof Response) return page;
        const includeHistory = url.searchParams.get("include") === "history";
        const range = parseTimeRange(url, now(), 365);
        if (range instanceof Response) return range;
        const historyMode = includeHistory || range !== null;
        const report = await deps.roads
          .roadConditions({
            includeHistory: historyMode,
            ...(range
              ? { sinceMs: range.sinceMs, untilMs: range.untilMs }
              : {}),
          })
          .catch(() => undefined);
        if (report === undefined) {
          return apiError("UpstreamUnavailable", "511 NL unavailable", 502);
        }
        if (!report) {
          return apiError("NotConfigured", "511 NL key not configured", 503);
        }
        const paged = paginateItems(report.features, url, page);
        return cachedJson(
          request,
          {
            type: "FeatureCollection",
            mode: historyMode ? "history" : "active",
            credit: ROADS_CREDIT,
            fetched_at: report.fetched_at,
            count: paged.count,
            total: paged.total,
            nextLink: paged.nextLink,
            features: paged.slice,
          },
          "public, max-age=300",
        );
      },

      async roadEvents({ request, url }) {
        const page = parsePagination(url);
        if (page instanceof Response) return page;
        const includeHistory = url.searchParams.get("include") === "history";
        const range = parseTimeRange(url, now(), 365);
        if (range instanceof Response) return range;
        const historyMode = includeHistory || range !== null;
        const report = await deps.roads
          .roadEvents({
            includeHistory: historyMode,
            ...(range
              ? { sinceMs: range.sinceMs, untilMs: range.untilMs }
              : {}),
          })
          .catch(() => undefined);
        if (report === undefined) {
          return apiError("UpstreamUnavailable", "511 NL unavailable", 502);
        }
        if (!report) {
          return apiError("NotConfigured", "511 NL key not configured", 503);
        }
        const paged = paginateItems(report.features, url, page);
        return cachedJson(
          request,
          {
            type: "FeatureCollection",
            mode: historyMode ? "history" : "active",
            credit: ROADS_CREDIT,
            fetched_at: report.fetched_at,
            count: paged.count,
            total: paged.total,
            nextLink: paged.nextLink,
            features: paged.slice,
          },
          "public, max-age=300",
        );
      },

      // ── Streets ───────────────────────────────────────────────────────────
      async streets({ request, url }) {
        const page = parsePagination(url);
        if (page instanceof Response) return page;
        const priority = parseOptionalIntParam(url, "priority", 1, 10);
        if (priority instanceof Response) return priority;
        try {
          const [geo, passes] = await Promise.all([
            deps.streets.streets(),
            deps.streets.streetPasses(),
          ]);
          const enriched = geo.features
            .filter(
              (f) => priority === null || f.properties.priority === priority,
            )
            .map((f) => ({
              ...f,
              properties: {
                ...f.properties,
                last_passed_at:
                  (passes.last[String(f.properties.id)] as
                    | number
                    | undefined) ?? null,
              },
            }));
          const paged = paginateItems(enriched, url, page);
          return cachedJson(
            request,
            {
              type: "FeatureCollection",
              credit: geo.credit,
              passes_at: passes.at,
              count: paged.count,
              total: paged.total,
              nextLink: paged.nextLink,
              features: paged.slice,
            },
            "public, max-age=60",
          );
        } catch {
          return apiError(
            "UpstreamUnavailable",
            "Streets unavailable right now",
            502,
          );
        }
      },

      async streetPasses({ request, params, url }) {
        const page = parsePagination(url);
        if (page instanceof Response) return page;
        const id = Number(params.id);
        if (!Number.isInteger(id) || id < 0) {
          return apiError(
            "NotFound",
            `Unknown street: ${params.id}`,
            404,
            "id",
          );
        }
        try {
          const passes = await deps.streets.streetHistory(id);
          const paged = paginateItems(passes, url, page);
          return cachedJson(
            request,
            {
              id,
              count: paged.count,
              total: paged.total,
              nextLink: paged.nextLink,
              value: paged.slice,
            },
            "public, max-age=60",
          );
        } catch {
          return apiError(
            "UpstreamUnavailable",
            "Street passes unavailable right now",
            502,
          );
        }
      },

      async streetSnowRemoval({ request, url }) {
        const page = parsePagination(url);
        if (page instanceof Response) return page;
        try {
          const snap = await deps.streets.snowRemoval();
          const paged = paginateItems(snap.notices, url, page);
          return cachedJson(
            request,
            {
              credit: snap.credit,
              count: paged.count,
              total: paged.total,
              nextLink: paged.nextLink,
              value: paged.slice,
            },
            "public, max-age=300",
          );
        } catch {
          return apiError(
            "UpstreamUnavailable",
            "Snow removal unavailable right now",
            502,
          );
        }
      },

      // ── Weather ───────────────────────────────────────────────────────────
      async weather({ request, url }) {
        const range = parseTimeRange(url, now(), 365);
        if (range instanceof Response) return range;
        if (range && deps.weather.weatherObsHistory) {
          const page = parsePagination(url);
          if (page instanceof Response) return page;
          const station = url.searchParams.get("station")?.trim() || null;
          try {
            const [obs, alerts] = await Promise.all([
              deps.weather.weatherObsHistory({
                sinceMs: range.sinceMs,
                untilMs: range.untilMs,
                station,
              }),
              deps.weather.weatherAlertHistory
                ? deps.weather.weatherAlertHistory({
                    sinceMs: range.sinceMs,
                    untilMs: range.untilMs,
                  })
                : Promise.resolve([]),
            ]);
            const paged = paginateItems(obs, url, page);
            return cachedJson(
              request,
              {
                mode: "history",
                credit: WEATHER_CREDIT,
                since: range.sinceMs,
                until: range.untilMs,
                alerts,
                count: paged.count,
                total: paged.total,
                nextLink: paged.nextLink,
                value: paged.slice,
              },
              "public, max-age=300",
            );
          } catch {
            return apiError(
              "UpstreamUnavailable",
              "Weather history unavailable right now",
              502,
            );
          }
        }
        try {
          const snap = await deps.weather.weather("/weather-frames");
          return cachedJson(
            request,
            { mode: "live", ...snap },
            "public, max-age=60",
          );
        } catch {
          return apiError(
            "UpstreamUnavailable",
            "Weather unavailable right now",
            502,
          );
        }
      },

      async weatherForecast({ request }) {
        try {
          const f = await deps.weather.weatherForecast();
          if (!f) {
            return apiError(
              "UpstreamUnavailable",
              "Forecast unavailable right now",
              502,
            );
          }
          return cachedJson(request, f, "public, max-age=600");
        } catch {
          return apiError(
            "UpstreamUnavailable",
            "Forecast unavailable right now",
            502,
          );
        }
      },

      // ── Transit ───────────────────────────────────────────────────────────
      async transitBuses({ request, url }) {
        const page = parsePagination(url);
        if (page instanceof Response) return page;
        const routeFilter = url.searchParams.get("route")?.trim() || null;
        try {
          const snap = await deps.transit.transit();
          const filtered = routeFilter
            ? snap.buses.filter((b) => b.route === routeFilter)
            : snap.buses;
          const paged = paginateItems(filtered, url, page);
          return cachedJson(
            request,
            {
              credit: snap.credit,
              polled_at: snap.polled_at,
              notices: snap.notices,
              count: paged.count,
              total: paged.total,
              nextLink: paged.nextLink,
              value: paged.slice,
            },
            "public, max-age=10",
          );
        } catch {
          return apiError(
            "UpstreamUnavailable",
            "Buses unavailable right now",
            502,
          );
        }
      },

      async transitRoutes({ request, url }) {
        const page = parsePagination(url);
        if (page instanceof Response) return page;
        const days = parseOptionalIntParam(url, "days", 1, 30);
        if (days instanceof Response) return days;
        try {
          const [routes, lateness] = await Promise.all([
            deps.transit.transitRoutes(),
            days !== null
              ? deps.transit.transitLateness(days)
              : Promise.resolve(null),
          ]);
          const paged = paginateItems(routes.features, url, page);
          return cachedJson(
            request,
            {
              type: "FeatureCollection",
              credit: routes.credit,
              count: paged.count,
              total: paged.total,
              nextLink: paged.nextLink,
              features: paged.slice,
              ...(lateness
                ? { lateness: { since: lateness.since, polls: lateness.polls } }
                : {}),
            },
            days !== null ? "public, max-age=60" : "public, max-age=3600",
          );
        } catch {
          return apiError(
            "UpstreamUnavailable",
            "Bus routes unavailable right now",
            502,
          );
        }
      },

      async transitBulletins({ request, url }) {
        if (!deps.transit.transitBulletins) {
          return apiError(
            "NotConfigured",
            "Metrobus bulletins feed is not configured on this server.",
            503,
          );
        }
        const page = parsePagination(url);
        if (page instanceof Response) return page;
        const includeHistory = url.searchParams.get("include") === "history";
        const range = parseTimeRange(url, now(), 365);
        if (range instanceof Response) return range;
        const historyMode = includeHistory || range !== null;
        try {
          const [snap, live] = await Promise.all([
            deps.transit.transitBulletins({
              includeHistory: historyMode,
              ...(range
                ? { sinceMs: range.sinceMs, untilMs: range.untilMs }
                : {}),
            }),
            deps.transit.transit().catch(() => null),
          ]);
          const paged = paginateItems(snap.bulletins, url, page);
          return cachedJson(
            request,
            {
              mode: historyMode ? "history" : "active",
              credit: snap.credit,
              fetched_at: snap.fetched_at,
              url: snap.url,
              route_notices: live?.notices ?? [],
              count: paged.count,
              total: paged.total,
              nextLink: paged.nextLink,
              value: paged.slice,
            },
            "public, max-age=300",
          );
        } catch {
          return apiError(
            "UpstreamUnavailable",
            "Metrobus bulletins unavailable right now",
            502,
          );
        }
      },

      // ── Closures (unified active / history collection) ────────────────────
      async closures({ request, url }) {
        const page = parsePagination(url);
        if (page instanceof Response) return page;
        const days = parseHistoryDays(url, now(), 365);
        if (days instanceof Response) return days;
        if (days !== null) {
          try {
            const schools = await deps.closures.schoolHistory(days);
            const paged = paginateItems(schools, url, page);
            return cachedJson(
              request,
              {
                mode: "history",
                credit: SCHOOLS_CREDIT,
                days,
                count: paged.count,
                total: paged.total,
                nextLink: paged.nextLink,
                value: paged.slice,
              },
              "public, max-age=300",
            );
          } catch {
            return apiError(
              "UpstreamUnavailable",
              "School history unavailable right now",
              502,
            );
          }
        }
        try {
          const snap = await deps.closures.closures();
          return cachedJson(
            request,
            {
              mode: "active",
              schools: snap.schools,
              notices: snap.notices,
            },
            "public, max-age=60",
          );
        } catch {
          return apiError(
            "UpstreamUnavailable",
            "Closures unavailable right now",
            502,
          );
        }
      },

      // ── NL Civic Feeds (/nl/*) ────────────────────────────────────────────
      async nlEvents({ request, url }) {
        if (!deps.nlCivic) {
          return apiError("UpstreamUnavailable", "NL events unavailable", 502);
        }
        const page = parsePagination(url);
        if (page instanceof Response) return page;
        const source = url.searchParams.get("source");
        const category = url.searchParams.get("category");
        try {
          const snap = await deps.nlCivic.events({
            source,
            category,
          });
          const paged = paginateItems(snap.events, url, page);
          return cachedJson(
            request,
            {
              fetched_at: snap.fetched_at,
              sources: snap.sources,
              count: paged.count,
              total: paged.total,
              nextLink: paged.nextLink,
              value: paged.slice,
            },
            "public, max-age=300",
          );
        } catch {
          return apiError(
            "UpstreamUnavailable",
            "NL events unavailable right now",
            502,
          );
        }
      },

      async nlEventsIcs({ url }) {
        if (!deps.nlCivic) {
          return apiError("UpstreamUnavailable", "NL events unavailable", 502);
        }
        const source = url.searchParams.get("source");
        const category = url.searchParams.get("category");
        try {
          const snap = await deps.nlCivic.events({
            source,
            category,
          });
          const label = category
            ? `St. John's & NL Events (${category})`
            : source
              ? `St. John's & NL Events (${source})`
              : "St. John's & NL Events (harrhy.xyz)";
          const ics = renderEventsIcs(snap.events, label);
          return textResponse(ics, {
            status: 200,
            headers: {
              "Content-Type": "text/calendar; charset=utf-8",
              "Content-Disposition": 'inline; filename="nl-events.ics"',
              "Cache-Control": "public, max-age=300",
              ...CORS_HEADERS,
            },
          });
        } catch {
          return apiError(
            "UpstreamUnavailable",
            "NL events ICS unavailable right now",
            502,
          );
        }
      },

      async nlTides({ request, url }) {
        if (!deps.nlCivic) {
          return apiError("UpstreamUnavailable", "NL tides unavailable", 502);
        }
        const page = parsePagination(url);
        if (page instanceof Response) return page;
        const station = url.searchParams.get("station");
        const range = parseTimeRange(url, now(), 365);
        if (range instanceof Response) return range;
        if (range && deps.nlCivic.tideHistory) {
          try {
            const rows = await deps.nlCivic.tideHistory({
              station,
              sinceMs: range.sinceMs,
              untilMs: range.untilMs,
            });
            const paged = paginateItems(rows, url, page);
            return cachedJson(
              request,
              {
                mode: "history",
                credit: "Canadian Hydrographic Service (IWLS)",
                since: range.sinceMs,
                until: range.untilMs,
                count: paged.count,
                total: paged.total,
                nextLink: paged.nextLink,
                value: paged.slice,
              },
              "public, max-age=300",
            );
          } catch {
            return apiError(
              "UpstreamUnavailable",
              "NL tide history unavailable right now",
              502,
            );
          }
        }
        try {
          const snap = await deps.nlCivic.tides(station);
          const paged = paginateItems(snap.stations, url, page);
          return cachedJson(
            request,
            {
              mode: "live",
              credit: snap.credit,
              fetched_at: snap.fetched_at,
              count: paged.count,
              total: paged.total,
              nextLink: paged.nextLink,
              value: paged.slice,
            },
            "public, max-age=300",
          );
        } catch {
          return apiError(
            "UpstreamUnavailable",
            "NL tides unavailable right now",
            502,
          );
        }
      },

      async nlBuoys({ request, url }) {
        if (!deps.nlCivic?.buoys) {
          return apiError("UpstreamUnavailable", "NL buoys unavailable", 502);
        }
        const page = parsePagination(url);
        if (page instanceof Response) return page;
        const buoy = url.searchParams.get("buoy")?.trim() || null;
        const range = parseTimeRange(url, now(), 365);
        if (range instanceof Response) return range;
        if (range && deps.nlCivic.buoyHistory) {
          try {
            const rows = await deps.nlCivic.buoyHistory({
              buoy,
              sinceMs: range.sinceMs,
              untilMs: range.untilMs,
            });
            const paged = paginateItems(rows, url, page);
            return cachedJson(
              request,
              {
                mode: "history",
                credit:
                  "SmartAtlantic Alliance / Fisheries and Marine Institute (MUN) via ERDDAP",
                since: range.sinceMs,
                until: range.untilMs,
                count: paged.count,
                total: paged.total,
                nextLink: paged.nextLink,
                value: paged.slice,
              },
              "public, max-age=300",
            );
          } catch {
            return apiError(
              "UpstreamUnavailable",
              "SmartAtlantic buoy history unavailable right now",
              502,
            );
          }
        }
        try {
          const snap = await deps.nlCivic.buoys();
          const filtered = buoy
            ? snap.buoys.filter((b) => b.id === buoy)
            : snap.buoys;
          const paged = paginateItems(filtered, url, page);
          return cachedJson(
            request,
            {
              mode: "live",
              credit: snap.credit,
              fetched_at: snap.fetched_at,
              count: paged.count,
              total: paged.total,
              nextLink: paged.nextLink,
              value: paged.slice,
            },
            "public, max-age=300",
          );
        } catch {
          return apiError(
            "UpstreamUnavailable",
            "SmartAtlantic buoys unavailable right now",
            502,
          );
        }
      },

      async nlFuel({ request, url }) {
        if (!deps.nlCivic) {
          return apiError("UpstreamUnavailable", "NL fuel unavailable", 502);
        }
        const page = parsePagination(url);
        if (page instanceof Response) return page;
        const product = url.searchParams.get("product")?.trim() || null;
        const range = parseTimeRange(url, now(), 3650);
        if (range instanceof Response) return range;
        if (range && deps.nlCivic.fuelHistory) {
          try {
            const rows = await deps.nlCivic.fuelHistory({
              sinceMs: range.sinceMs,
              untilMs: range.untilMs,
              product,
            });
            const paged = paginateItems(rows, url, page);
            return cachedJson(
              request,
              {
                mode: "history",
                credit:
                  "Newfoundland and Labrador Board of Commissioners of Public Utilities (PUB)",
                since: range.sinceMs,
                until: range.untilMs,
                count: paged.count,
                total: paged.total,
                nextLink: paged.nextLink,
                value: paged.slice,
              },
              "public, max-age=900",
            );
          } catch {
            return apiError(
              "UpstreamUnavailable",
              "NL fuel price history unavailable right now",
              502,
            );
          }
        }
        try {
          const snap = await deps.nlCivic.fuel();
          const filtered = product
            ? snap.products.filter((p) => p.id === product)
            : snap.products;
          const paged = paginateItems(filtered, url, page);
          return cachedJson(
            request,
            {
              mode: "current",
              credit: snap.credit,
              fetched_at: snap.fetched_at,
              effective_date: snap.effective_date,
              notice: snap.notice,
              media_release_url: snap.media_release_url,
              count: paged.count,
              total: paged.total,
              nextLink: paged.nextLink,
              value: paged.slice,
            },
            "public, max-age=900",
          );
        } catch {
          return apiError(
            "UpstreamUnavailable",
            "NL fuel prices unavailable right now",
            502,
          );
        }
      },

      async nlCouncil({ request, url }) {
        if (!deps.nlCivic) {
          return apiError(
            "UpstreamUnavailable",
            "St. John's council feed unavailable",
            502,
          );
        }
        const page = parsePagination(url);
        if (page instanceof Response) return page;
        const includeHistory = url.searchParams.get("include") === "history";
        const rawSince = url.searchParams.get("since")?.trim() || null;
        const rawUntil = url.searchParams.get("until")?.trim() || null;
        const days = parseOptionalIntParam(url, "days", 7, 180) ?? 60;
        if (days instanceof Response) return days;
        let sinceIso: string | undefined;
        let untilIso: string | undefined;
        let sinceMs: number | undefined;
        let untilMs: number | undefined;
        if (rawSince) {
          const ms = parseTimestamp(rawSince);
          if (ms === null) {
            return apiError(
              "InvalidParameter",
              "since must be an ISO 8601 timestamp or epoch ms",
              400,
              "since",
            );
          }
          sinceMs = ms;
          sinceIso = new Date(ms).toISOString();
        }
        if (rawUntil) {
          const ms = parseTimestamp(rawUntil);
          if (ms === null) {
            return apiError(
              "InvalidParameter",
              "until must be an ISO 8601 timestamp or epoch ms",
              400,
              "until",
            );
          }
          untilMs = ms;
          untilIso = new Date(ms).toISOString();
        }
        if (
          sinceMs !== undefined &&
          untilMs !== undefined &&
          sinceMs > untilMs
        ) {
          return apiError(
            "InvalidParameter",
            "until must be a valid timestamp >= since",
            400,
            "until",
          );
        }
        try {
          const snap = await deps.nlCivic.council({
            days,
            sinceIso,
            untilIso,
            includeHistory,
          });
          const paged = paginateItems(snap.meetings, url, page);
          return cachedJson(
            request,
            {
              mode: includeHistory ? "history" : "active",
              credit: snap.credit,
              fetched_at: snap.fetched_at,
              count: paged.count,
              total: paged.total,
              nextLink: paged.nextLink,
              value: paged.slice,
            },
            "public, max-age=600",
          );
        } catch {
          return apiError(
            "UpstreamUnavailable",
            "St. John's council feed unavailable right now",
            502,
          );
        }
      },

      async nlFoodInspections({ request, url }) {
        if (!deps.nlCivic) {
          return apiError(
            "UpstreamUnavailable",
            "NL food inspections unavailable",
            502,
          );
        }
        const pageNum = parseOptionalIntParam(url, "page", 1, 200) ?? 1;
        if (pageNum instanceof Response) return pageNum;
        const region =
          url.searchParams.get("region")?.trim().slice(0, 120) || undefined;
        const q = url.searchParams.get("q")?.trim().slice(0, 120) || undefined;
        try {
          const snap = await deps.nlCivic.foodInspections({
            page: pageNum,
            region,
            q,
          });
          return cachedJson(
            request,
            {
              credit: snap.credit,
              fetched_at: snap.fetched_at,
              page: snap.page,
              total_pages: snap.total_pages,
              count: snap.items.length,
              total: snap.items.length,
              nextLink: null,
              value: snap.items,
            },
            "public, max-age=1800",
          );
        } catch {
          return apiError(
            "UpstreamUnavailable",
            "NL food inspections unavailable right now",
            502,
          );
        }
      },

      // ── Ferries ───────────────────────────────────────────────────────────
      async ferries({ request, url }) {
        const page = parsePagination(url);
        if (page instanceof Response) return page;
        const includeHistory = url.searchParams.get("include") === "history";
        const range = parseTimeRange(url, now(), 365);
        if (range instanceof Response) return range;
        const historyMode = includeHistory || range !== null;
        const report = await deps.roads
          .ferries({
            includeHistory: historyMode,
            ...(range
              ? { sinceMs: range.sinceMs, untilMs: range.untilMs }
              : {}),
          })
          .catch(() => undefined);
        if (report === undefined) {
          return apiError("UpstreamUnavailable", "511 NL unavailable", 502);
        }
        if (!report) {
          return apiError("NotConfigured", "511 NL key not configured", 503);
        }
        const paged = paginateItems(report.features, url, page);
        return cachedJson(
          request,
          {
            type: "FeatureCollection",
            mode: historyMode ? "history" : "active",
            credit: FERRIES_CREDIT,
            fetched_at: report.fetched_at,
            count: paged.count,
            total: paged.total,
            nextLink: paged.nextLink,
            features: paged.slice,
          },
          "public, max-age=300",
        );
      },

      // ── Silicon Harbour ───────────────────────────────────────────────────
      async harbourJobs({ request, url }) {
        if (!deps.harbour) {
          return apiError("NotConfigured", "Silicon Harbour unavailable", 503);
        }
        const page = parsePagination(url);
        if (page instanceof Response) return page;
        const rows = await deps.harbour.queryJobs({
          status: "published",
          entitySlug: url.searchParams.get("entity")?.trim() || undefined,
          affiliation: url.searchParams.get("affiliation")?.trim() || undefined,
          tag: url.searchParams.get("tag")?.trim() || undefined,
          q: url.searchParams.get("q")?.trim().slice(0, 120) || undefined,
          limit: 500,
        });
        const paged = paginateItems(rows, url, page);
        return cachedJson(
          request,
          {
            credit: "Silicon Harbour (siliconharbour.dev)",
            count: paged.count,
            total: paged.total,
            nextLink: paged.nextLink,
            value: paged.slice,
          },
          "public, max-age=300",
        );
      },

      async harbourEntities({ request, url }) {
        if (!deps.harbour) {
          return apiError("NotConfigured", "Silicon Harbour unavailable", 503);
        }
        const page = parsePagination(url);
        if (page instanceof Response) return page;
        const rows = await deps.harbour.queryEntities({
          kind: url.searchParams.get("kind")?.trim() || undefined,
          affiliation: url.searchParams.get("affiliation")?.trim() || undefined,
          tag: url.searchParams.get("tag")?.trim() || undefined,
          q: url.searchParams.get("q")?.trim().slice(0, 120) || undefined,
          limit: 500,
        });
        const paged = paginateItems(rows, url, page);
        return cachedJson(
          request,
          {
            credit: "Silicon Harbour (siliconharbour.dev)",
            count: paged.count,
            total: paged.total,
            nextLink: paged.nextLink,
            value: paged.slice,
          },
          "public, max-age=300",
        );
      },

      async harbourEvents({ request, url }) {
        if (!deps.harbour) {
          return apiError("NotConfigured", "Silicon Harbour unavailable", 503);
        }
        const page = parsePagination(url);
        if (page instanceof Response) return page;
        const upcomingParam = url.searchParams.get("upcoming");
        const rows = await deps.harbour.queryEvents({
          entitySlug: url.searchParams.get("entity")?.trim() || undefined,
          affiliation: url.searchParams.get("affiliation")?.trim() || undefined,
          tag: url.searchParams.get("tag")?.trim() || undefined,
          upcomingOnly: upcomingParam === "true" || upcomingParam === "1",
          limit: 500,
        });
        const paged = paginateItems(rows, url, page);
        return cachedJson(
          request,
          {
            credit: "Silicon Harbour (siliconharbour.dev)",
            count: paged.count,
            total: paged.total,
            nextLink: paged.nextLink,
            value: paged.slice,
          },
          "public, max-age=300",
        );
      },

      async harbourNews({ request, url }) {
        if (!deps.harbour) {
          return apiError("NotConfigured", "Silicon Harbour unavailable", 503);
        }
        const page = parsePagination(url);
        if (page instanceof Response) return page;
        const rows = await deps.harbour.queryNews({
          entitySlug: url.searchParams.get("entity")?.trim() || undefined,
          affiliation: url.searchParams.get("affiliation")?.trim() || undefined,
          kind: url.searchParams.get("kind")?.trim() || undefined,
          tag: url.searchParams.get("tag")?.trim() || undefined,
          limit: 500,
        });
        const paged = paginateItems(rows, url, page);
        return cachedJson(
          request,
          {
            credit: "Silicon Harbour (siliconharbour.dev)",
            count: paged.count,
            total: paged.total,
            nextLink: paged.nextLink,
            value: paged.slice,
          },
          "public, max-age=300",
        );
      },
    },
  } satisfies Controller<typeof publicApiRoutes, RequestContext<any, any>>;
}

export type PublicApiActions = ReturnType<
  typeof createPublicApiController
>["actions"];

export function createPublicApiRouter(deps: PublicApiDeps) {
  const now = deps.now ?? Date.now;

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
        if (!RATE_LIMIT_EXEMPT_PATHS.has(url.pathname)) {
          const isMcp = url.pathname === "/mcp";
          const limit = checkRateLimit(
            clientRateLimitKey(request, isMcp ? "api-mcp" : "api-data"),
            isMcp ? 60 : 120,
            60_000,
            now(),
          );
          if (!limit.allowed) {
            return withCors(
              withRateLimitHeaders(
                apiError(
                  "RateLimited",
                  `Rate limit exceeded (${limit.limit} requests/min). Retry after ${limit.retryAfterSec}s.`,
                  429,
                ),
                limit,
              ),
            );
          }
          if (isMcp && deps.resolveMcpAuth) {
            const rawAuth = request.headers.get("Authorization");
            if (rawAuth !== null && /^Bearer(?:\s|$)/i.test(rawAuth)) {
              const resolved = await deps
                .resolveMcpAuth(request)
                .catch(() => ({ mode: "public" as const }));
              if (resolved.mode === "public") {
                const origin = url.origin || API_ORIGIN;
                const res = jsonResponse(
                  {
                    error: "invalid_token",
                    error_description:
                      "Bearer token is invalid, expired, or has wrong audience.",
                  },
                  401,
                  "no-store",
                );
                const headers = new Headers(res.headers);
                headers.set(
                  "WWW-Authenticate",
                  `Bearer error="invalid_token", resource_metadata="${origin}/.well-known/oauth-protected-resource"`,
                );
                return withCors(
                  withRateLimitHeaders(
                    new Response(res.body, { status: 401, headers }),
                    limit,
                  ),
                );
              }
            }
          }
          return withCors(withRateLimitHeaders(await next(), limit));
        }
        return withCors(await next());
      },
    ],
    defaultHandler: () =>
      withCors(apiError("NotFound", "Endpoint not found", 404)),
  });

  const mcpHandler = createPublicApiMcpHandler({
    dispatchGet: (req) => router.fetch(req),
    resolveAuth: deps.resolveMcpAuth,
    loadOrbTargets: deps.loadOrbTargets,
  });

  router.map(publicApiRoutes, createPublicApiController(deps, mcpHandler));

  return router;
}

const feedFetch: FeedFetch = (input, init) => fetch(input, init);

/** Construct per-Orb domain clients directly from HubEnv stubs (no PlowClient god-object). */
function createHubApiDeps(env: HubEnv, url: URL): PublicApiDeps {
  const coldBucket = createPlowColdBucket(env);

  return {
    plows: {
      readLive: () => getPlowOrbStub(env).readLive(),
      coverage: async (sourceId, params) =>
        (await getPlowSourceStub(env, sourceId).coverage(
          sourceId,
          params,
        )) as unknown as PlowTrail[],
      sourceStats: async (sourceId) => {
        try {
          return await getPlowSourceStub(env, sourceId).stats(sourceId);
        } catch {
          return null;
        }
      },
    },
    cameras: {
      listCameras: () => getCameraStub(env).listCameras(),
      cameraCoverage: (id) => getCameraStub(env).cameraCoverage(id),
      cameraDetail: (id, since) => getCameraStub(env).cameraDetail(id, since),
      cameraFramesInRange: (id, since, until, limit) =>
        getCameraStub(env).cameraFramesInRange(id, since, until, limit),
      cameraStream: (id) => getCameraStub(env).streamUrl(id),
      async readCameraFrame(frameKey) {
        const warm = await env.PLOW_BUCKET?.get(frameKey);
        if (warm?.body) return warm.body;
        const cold = await coldBucket?.get(frameKey);
        return cold?.body ?? null;
      },
    },
    roads: {
      roadConditions: (opts) => getRoadsStub(env).conditions(opts),
      roadEvents: (opts) => getRoadsStub(env).events(opts),
      ferries: (opts) => getFerriesStub(env).list(opts),
    },
    streets: {
      streets: () => getStreetsStub(env).streets(),
      streetPasses: () => getStreetsStub(env).passes(),
      streetHistory: (id) => getStreetsStub(env).segmentPasses(id),
      snowRemoval: () => getStreetsStub(env).snowRemoval(),
    },
    weather: {
      weather: (frameBase) => getWeatherStub(env).snapshot(frameBase),
      weatherForecast: () => getWeatherStub(env).forecast(),
      weatherObsHistory: (opts) => getWeatherStub(env).obsHistory(opts),
      weatherAlertHistory: (opts) => getWeatherStub(env).alertHistory(opts),
    },
    transit: {
      transit: () => getTransitStub(env).live(),
      transitRoutes: () => getTransitStub(env).routes(),
      transitLateness: (days) => getTransitStub(env).lateness(days),
      transitBulletins: (opts) => getTransitStub(env).bulletins(opts),
    },
    closures: {
      closures: () => getClosuresStub(env).snapshot(),
      schoolHistory: (days) => getClosuresStub(env).schoolHistory(days),
    },
    harbour: env.HARBOUR_ORBS ? getHarbourOrbStub(env) : undefined,
    nlCivic: {
      events: (opts) =>
        loadConsolidatedNlEvents({
          fetchFn: feedFetch,
          loadHarbourEvents: env.HARBOUR_ORBS
            ? () => getHarbourOrbStub(env).queryEvents({})
            : undefined,
          loadCouncil: () => getCouncilStub(env).meetings(90),
          ...opts,
        }),
      tides: (station) => getMarineStub(env).tides(station),
      tideHistory: (opts) => getMarineStub(env).tideHistory(opts),
      buoys: () => getMarineStub(env).buoys(),
      buoyHistory: (opts) => getMarineStub(env).buoyHistory(opts),
      fuel: () => getFuelStub(env).snapshot(),
      fuelHistory: (opts) => getFuelStub(env).history(opts),
      council: (opts) => getCouncilStub(env).meetings(opts),
      foodInspections: (opts) => getFoodStub(env).list(opts),
    },
    lists: env.LISTS_ORBS ? getListsOrbStub(env) : undefined,
    listsOrigin: buildSubdomainOrigin(url, env, "lists"),
    operatorDid: getOperatorDid(env) ?? undefined,
    resolveMcpAuth: async (request) => {
      const rawAuth = request.headers.get("Authorization") ?? "";
      if (!/^Bearer\s+/i.test(rawAuth)) return { mode: "public" };
      const token = rawAuth.replace(/^Bearer\s+/i, "").trim();
      if (!token) return { mode: "public" };
      let secret: string;
      try {
        secret = getSessionSecret(env);
      } catch {
        return { mode: "public" };
      }
      if (!secret) return { mode: "public" };
      try {
        const mcpToken = await unsealMcpAccessToken(
          token,
          secret,
          `${API_ORIGIN}/mcp`,
        );
        if (mcpToken?.sub) {
          return {
            mode: "user",
            did: mcpToken.sub,
            handle: mcpToken.handle,
          };
        }
        const session = await unsealSession(token, secret);
        if (!session?.did) return { mode: "public" };
        const operatorDid = getOperatorDid(env);
        if (operatorDid && session.did === operatorDid) {
          return {
            mode: "operator",
            did: session.did,
            handle: session.handle,
          };
        }
        return {
          mode: "user",
          did: session.did,
          handle: session.handle,
        };
      } catch {
        return { mode: "public" };
      }
    },
    isOperator: async (request) => {
      try {
        const hub = createHubContext(env);
        const session = await hub.auth.readSession(request);
        return Boolean(
          hub.config.operatorDid && session?.did === hub.config.operatorDid,
        );
      } catch {
        return false;
      }
    },
    loadOrbTargets: async (auth, filterOrbs) => {
      if (auth.mode === "operator") {
        return buildHubOrbEvalTargets(
          createHubContext(env),
          { did: auth.did, handle: auth.handle, channel: "mcp" },
          filterOrbs,
        );
      }
      if (auth.mode === "user" && env.HARBOUR_ORBS) {
        if (
          filterOrbs &&
          filterOrbs.length > 0 &&
          !filterOrbs.includes("harbour")
        ) {
          return [];
        }
        const target = await buildSingletonOrbEvalTarget(
          {
            key: "harbour",
            nodeId: "do:HarbourOrbObject",
            label: "Silicon Harbour",
          },
          getHarbourOrbStub(env),
          auth,
        );
        return target ? [target] : [];
      }
      return [];
    },
  };
}

export function handleApiRequest(
  request: Request,
  env: HubEnv,
): Promise<Response> {
  const url = resolvePublicRequestUrl(request);
  const routedRequest =
    url.href !== request.url ? new Request(url.href, request) : request;
  return createPublicApiRouter(createHubApiDeps(env, url)).fetch(routedRequest);
}
