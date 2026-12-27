import { z } from "@harrhy/orbit";
import { CORS_HEADERS, jsonResponse, withCors } from "@harrhy/orbit/http";
import { createRouter } from "remix/router";
import { get, post, route } from "remix/routes";
import {
  PUBLIC_API_GROUPS,
  PUBLIC_API_NOTICE,
  publicApiLlmsTxt,
} from "../api/docs.ts";
import {
  apiError,
  paginateItems,
  parseHistoryDays,
  parseOptionalIntParam,
  parsePagination,
  parseTimestamp,
  validateApiUserAgent,
} from "../api/rest.ts";
import { brandOrigin } from "../brand.ts";
import {
  API_ORIGIN,
  buildSubdomainOrigin,
  createPlowColdBucket,
  getCameraStub,
  getClosuresStub,
  getListsOrbStub,
  getOperatorDid,
  getPlowOrbStub,
  getPlowSourceStub,
  getPowerStub,
  getStreetsStub,
  getTransitStub,
  getWeatherStub,
  resolvePublicRequestUrl,
  type HubEnv,
} from "../env.ts";
import {
  CAMERA_CREDIT,
  CAMERA_TIMEZONE,
  cameraCredit,
} from "../feeds/cameras.ts";
import {
  type FerryFeature,
  parseFerries,
  SCHOOLS_CREDIT,
} from "../feeds/closures.ts";
import { FEED_USER_AGENT, type FeedFetch } from "../feeds/fetch.ts";
import type { WeatherForecast } from "../feeds/weather.ts";
import type {
  CameraCoverageDetail,
  CameraFrameRow,
  CameraRow,
  CameraSummaryRow,
} from "../orbs/cameras/store.ts";
import type { ClosuresSnapshot } from "../orbs/closures/store.ts";
import { ListsError, type SubscribeInput } from "../orbs/lists/store.ts";
import type { PlowLiveVehicleRow } from "../orbs/plow/store.ts";
import type { PowerHistory, PowerSnapshot } from "../orbs/power/store.ts";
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
import type { WeatherSnapshot } from "../orbs/weather/store.ts";
import {
  parseBbox,
  type PlowBbox,
  type PlowTrail,
  trailsToFeatureCollection,
} from "../plow/coverage.ts";
import {
  createRoadFeed,
  parseRoadEvents,
  parseWinterRoads,
  type RoadEventFeature,
  type RoadFeature,
  type RoadReport,
  ROADS_CREDIT,
} from "../plow/roads.ts";
import { checkRateLimit, clientRateLimitKey } from "../rate-limit.ts";
import { renderHtml } from "../views/html.ts";
import { PlowApiPage } from "../views/plow/index.ts";
import type { PlowSourceStats } from "./plow/client.ts";
import {
  cachedJson,
  edgeCached,
  LIVE_CACHE_CONTROL,
  liveFeatureCollection,
  loadSources,
  resolveCoverageWindow,
  selectedSources,
} from "./plow/helpers.ts";
import { createPlowMcpHandler } from "./plow/mcp.ts";

/** Consolidated Microsoft-REST-style routes served at `api.harrhy.xyz`. */
const publicApiRoutes = route({
  home: get("/"),
  llmsTxt: get("/llms.txt"),
  notify: post("/notify"),
  mcp: "/mcp",
  plowVehicles: get("/plows/vehicles"),
  plowTrails: get("/plows/trails"),
  plowSources: get("/plows/sources"),
  cameras: get("/cameras"),
  cameraFrame: get("/cameras/frames/*key"),
  camera: get("/cameras/:id"),
  cameraFrames: get("/cameras/:id/frames"),
  cameraLive: get("/cameras/:id/live.jpg"),
  roadConditions: get("/roads/conditions"),
  roadEvents: get("/roads/events"),
  streets: get("/streets"),
  streetPasses: get("/streets/:id/passes"),
  streetSnowRemoval: get("/streets/snow-removal"),
  powerOutages: get("/power/outages"),
  weather: get("/weather"),
  weatherForecast: get("/weather/forecast"),
  transitBuses: get("/transit/buses"),
  transitRoutes: get("/transit/routes"),
  closures: get("/closures"),
  ferries: get("/ferries"),
});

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
  roadConditions(): Promise<RoadReport<RoadFeature> | null>;
  roadEvents(): Promise<RoadReport<RoadEventFeature> | null>;
  ferries(): Promise<RoadReport<FerryFeature> | null>;
}

interface StreetsDomainClient {
  streets(): Promise<StreetsGeoJSON>;
  streetPasses(): Promise<StreetPassesSnapshot>;
  streetHistory(segmentId: number): Promise<number[]>;
  snowRemoval(): Promise<SnowRemovalSnapshot>;
}

interface PowerDomainClient {
  power(): Promise<PowerSnapshot>;
  powerHistory(days: number): Promise<PowerHistory>;
  powerArea(key: string): Promise<unknown[]>;
}

interface WeatherDomainClient {
  weather(frameBase: string): Promise<WeatherSnapshot>;
  weatherForecast(): Promise<WeatherForecast | null>;
}

interface TransitDomainClient {
  transit(): Promise<TransitLive>;
  transitRoutes(): Promise<TransitRoutes>;
  transitLateness(days: number): Promise<TransitLateness>;
}

interface ClosuresDomainClient {
  closures(): Promise<ClosuresSnapshot>;
  schoolHistory(days: number): Promise<unknown[]>;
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

/** Each Orb / feed owns its own domain client contract — no god-object client. */
export interface PublicApiDeps {
  readonly plows: PlowDomainClient;
  readonly cameras: CamerasDomainClient;
  readonly roads: RoadsDomainClient;
  readonly streets: StreetsDomainClient;
  readonly power: PowerDomainClient;
  readonly weather: WeatherDomainClient;
  readonly transit: TransitDomainClient;
  readonly closures: ClosuresDomainClient;
  readonly lists?: ListsDomainClient;
  readonly listsOrigin?: string | ((url: URL) => string);
  readonly operatorDid?: string;
  readonly now?: () => number;
  readonly fetchFn?: typeof fetch;
}

const VALID_DOMAINS = new Map(PUBLIC_API_GROUPS.map((g) => [g.id, g.title]));

const notifyEmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email().max(254));

const UA_EXEMPT_PATHS = new Set(["/", "/llms.txt", "/notify"]);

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

export function createPublicApiRouter(deps: PublicApiDeps) {
  const now = deps.now ?? Date.now;
  const fetchFn = deps.fetchFn ?? ((input, init) => fetch(input, init));
  const mcpHandler = createPlowMcpHandler(
    {
      readLive: () => deps.plows.readLive(),
      coverage: (s, p) => deps.plows.coverage(s, p),
      sourceStats: (s) => deps.plows.sourceStats(s),
    } as Parameters<typeof createPlowMcpHandler>[0],
    now,
  );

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
          return apiError(
            "RateLimited",
            "Too many requests — try again in a few minutes.",
            429,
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
              name: `Harrhy API · ${domainTitle}`,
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
        const fc = liveFeatureCollection(await deps.plows.readLive());
        const filtered = sourceFilter
          ? fc.features.filter((f) => f.properties.source === sourceFilter)
          : fc.features;
        const paged = paginateItems(filtered, url, page);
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
        const bbox = parseBbox(rawBbox);
        if (rawBbox && !bbox) {
          return apiError(
            "InvalidParameter",
            "bbox must be west,south,east,north",
            400,
            "bbox",
          );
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
        const paged = paginateItems(fc.features, url, page);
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

      // ── Cameras ───────────────────────────────────────────────────────────
      async cameras({ request, url }) {
        const page = parsePagination(url);
        if (page instanceof Response) return page;
        const providerFilter = url.searchParams.get("provider")?.trim() || null;
        const all = await deps.cameras.listCameras();
        const filtered = providerFilter
          ? all.filter((c) => c.provider === providerFilter)
          : all;
        const mapped = filtered.map((c) => ({
          id: c.camera_id,
          provider: c.provider,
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
        if (!cov) {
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
            provider: cov.camera.provider,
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
        if (!detail) {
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
          content_type: f.content_type,
          bytes: f.byte_size,
        }));
        const paged = paginateItems(frames, url, page);
        return cachedJson(
          request,
          {
            id: detail.camera.camera_id,
            name: detail.camera.camera_name,
            provider: detail.camera.provider,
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
          const src = detail?.camera.image_url;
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
          return new Response(upstream.body, {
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
          !/^plow\/cameras\/[\w-]+\/\d{4}-\d{2}-\d{2}\/\d{6}\.(jpg|h264)$/.test(
            params.key,
          )
        ) {
          return apiError("NotFound", "Frame not found", 404, "key");
        }
        const body = await deps.cameras.readCameraFrame(params.key);
        if (!body) {
          return apiError("NotFound", "Frame not found", 404, "key");
        }
        const contentType = params.key.endsWith(".h264")
          ? "video/H264"
          : "image/jpeg";
        return new Response(body, {
          headers: {
            "Content-Type": contentType,
            "Cache-Control": "public, max-age=31536000, immutable",
          },
        });
      },

      // ── Roads ─────────────────────────────────────────────────────────────
      async roadConditions({ request, url }) {
        const page = parsePagination(url);
        if (page instanceof Response) return page;
        const report = await deps.roads.roadConditions().catch(() => undefined);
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
        const report = await deps.roads.roadEvents().catch(() => undefined);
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
                last_passed_at: passes.last[String(f.properties.id)] ?? null,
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

      // ── Power (unified active / history / area collection) ────────────────
      async powerOutages({ request, url }) {
        const page = parsePagination(url);
        if (page instanceof Response) return page;
        const area = url.searchParams.get("area")?.trim() || null;
        if (area !== null) {
          if (!/^[0-9a-f]{16}$/.test(area)) {
            return apiError(
              "InvalidParameter",
              "area must be a 16-character lowercase hex key",
              400,
              "area",
            );
          }
          try {
            const outages = await deps.power.powerArea(area);
            const paged = paginateItems(outages, url, page);
            return cachedJson(
              request,
              {
                mode: "area",
                area,
                count: paged.count,
                total: paged.total,
                nextLink: paged.nextLink,
                value: paged.slice,
              },
              "public, max-age=120",
            );
          } catch {
            return apiError(
              "UpstreamUnavailable",
              "Power history unavailable right now",
              502,
            );
          }
        }

        const days = parseHistoryDays(url, now(), 365);
        if (days instanceof Response) return days;
        if (days !== null) {
          try {
            const hist = await deps.power.powerHistory(days);
            const paged = paginateItems(hist.outages, url, page);
            return cachedJson(
              request,
              {
                mode: "history",
                credit: hist.credit,
                since: hist.since,
                days,
                count: paged.count,
                total: paged.total,
                nextLink: paged.nextLink,
                value: paged.slice,
              },
              "public, max-age=120",
            );
          } catch {
            return apiError(
              "UpstreamUnavailable",
              "Power history unavailable right now",
              502,
            );
          }
        }

        try {
          const snap = await deps.power.power();
          const paged = paginateItems(snap.outages, url, page);
          return cachedJson(
            request,
            {
              mode: "active",
              credit: snap.credit,
              checked_at: snap.checked_at,
              customers_out: snap.customers_out,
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
            "Power outages unavailable right now",
            502,
          );
        }
      },

      // ── Weather ───────────────────────────────────────────────────────────
      async weather({ request }) {
        try {
          const snap = await deps.weather.weather("/weather-frames");
          return cachedJson(request, snap, "public, max-age=60");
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

      // ── Ferries ───────────────────────────────────────────────────────────
      async ferries({ request, url }) {
        const page = parsePagination(url);
        if (page instanceof Response) return page;
        const report = await deps.roads.ferries().catch(() => undefined);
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
    },
  });

  return router;
}

const roadConditionsFeed = createRoadFeed("winterroads", parseWinterRoads);
const roadEventsFeed = createRoadFeed("event", parseRoadEvents);
const ferriesFeed = createRoadFeed("ferryterminals", parseFerries);
const feedFetch: FeedFetch = (input, init) => fetch(input, init);

/** Construct per-Orb domain clients directly from HubEnv stubs (no PlowClient god-object). */
function createHubApiDeps(env: HubEnv, url: URL): PublicApiDeps {
  const key = env.NL511_API_KEY?.trim();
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
      roadConditions: () =>
        key ? roadConditionsFeed(key, feedFetch) : Promise.resolve(null),
      roadEvents: () =>
        key ? roadEventsFeed(key, feedFetch) : Promise.resolve(null),
      ferries: () =>
        key ? ferriesFeed(key, feedFetch) : Promise.resolve(null),
    },
    streets: {
      streets: () => getStreetsStub(env).streets(),
      streetPasses: () => getStreetsStub(env).passes(),
      streetHistory: (id) => getStreetsStub(env).segmentPasses(id),
      snowRemoval: () => getStreetsStub(env).snowRemoval(),
    },
    power: {
      power: () => getPowerStub(env).snapshot(),
      powerHistory: (days) => getPowerStub(env).history(days),
      powerArea: (areaKey) => getPowerStub(env).areaHistory(areaKey),
    },
    weather: {
      weather: (frameBase) => getWeatherStub(env).snapshot(frameBase),
      weatherForecast: () => getWeatherStub(env).forecast(),
    },
    transit: {
      transit: () => getTransitStub(env).live(),
      transitRoutes: () => getTransitStub(env).routes(),
      transitLateness: (days) => getTransitStub(env).lateness(days),
    },
    closures: {
      closures: () => getClosuresStub(env).snapshot(),
      schoolHistory: (days) => getClosuresStub(env).schoolHistory(days),
    },
    lists: env.LISTS_ORBS ? getListsOrbStub(env) : undefined,
    listsOrigin: buildSubdomainOrigin(url, env, "lists"),
    operatorDid: getOperatorDid(env) ?? undefined,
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
