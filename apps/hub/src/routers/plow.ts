import { IfNoneMatch } from "remix/headers/if-none-match";
import { redirect } from "remix/response/redirect";
import { createRouter } from "remix/router";
import {
  handleAuthBounceCallback,
  readSessionFromRequest,
  type PdsSession,
} from "@harrhy/atproto";
import { OrbAuthError, z } from "@harrhy/orbit";
import { formatUserErrorWithRef, warnCurrentLog } from "../logging.ts";
import {
  jsonResponse,
  redirectToAuthBounce,
  withCors,
} from "@harrhy/orbit/http";
import {
  createNativeHandler,
  defineTool,
  MCP_READ_ONLY_ANNOTATIONS,
  mcpIntentField,
  mcpJsonResult,
  Server,
} from "@harrhy/orbit/mcp";
import {
  buildSubdomainOrigin,
  getPlowCameraStub,
  getPlowOrbStub,
  getPlowSourceStub,
  getPlowClosuresStub,
  getPlowPowerStub,
  getPlowStreetsStub,
  getPlowTransitStub,
  getPlowWeatherStub,
  getSessionSecret,
  type HubEnv,
  PLOW_ORIGIN,
} from "../env.ts";
import type { PlowOperationName } from "../orbs/plow-ops.gen.ts";
import type {
  PlowArchiveRow,
  PlowSourceStateRow,
} from "../orbs/plow-source-store.ts";
import type {
  PlowCapabilities,
  PlowLiveVehicleRow,
  PlowManageSnapshot,
  PlowRequestContext,
} from "../orbs/plow-store.ts";
import {
  inBbox,
  parseBbox,
  trailsToFeatureCollection,
  type PlowBbox,
  type PlowTrail,
} from "../plow/coverage.ts";
import type { PlowOutboxMessage } from "../plow/nightmail.ts";
import {
  RADAR_KEY_PATTERN,
  radarTileSourceUrl,
  RADAR_KEY_PREFIX,
  type WeatherForecast,
} from "../plow/weather.ts";
import type { WeatherSnapshot } from "../orbs/plow-weather-store.ts";
import type { PowerHistory, PowerSnapshot } from "../orbs/plow-power-store.ts";
import type { ClosuresSnapshot } from "../orbs/plow-closures-store.ts";
import type {
  TransitLateness,
  TransitLive,
  TransitRoutes,
} from "../orbs/plow-transit-store.ts";
import type {
  SnowRemovalSnapshot,
  StreetPassesSnapshot,
  StreetsGeoJSON,
} from "../orbs/plow-streets-store.ts";
import {
  CAMERA_CREDIT,
  cameraCredit,
  PLOW_USER_AGENT,
} from "../plow/cameras.ts";
import {
  createRoadFeed,
  parseRoadEvents,
  parseWinterRoads,
  type RoadEventFeature,
  type RoadFeature,
  type RoadReport,
} from "../plow/roads.ts";
import {
  type FerryFeature,
  parseFerries,
  SCHOOLS_CREDIT,
} from "../plow/closures.ts";
import type {
  PlowCameraFrameRow,
  PlowCameraRow,
  PlowCameraSightingRow,
} from "../orbs/plow-camera-store.ts";
import {
  depotAt,
  getPlowSource,
  PLOW_SOURCES,
  type PlowFetch,
  type PlowSourceConfig,
} from "../plow/sources.ts";
import { plowRoutes } from "../plow/routes.ts";
import { renderHtml } from "../views/html.ts";
import {
  PLOW_API_GROUPS,
  PLOW_API_NOTICE,
  plowLlmsTxt,
} from "../plow/api-docs.ts";
import {
  renderPlowManagePage,
  renderPlowMapPage,
  renderPlowMessagePage,
  renderPlowApiPage,
  renderPlowReplayPage,
  renderPlowUnsubscribePage,
  type PlowPublicSource,
} from "../views/plow.tsx";

const MAX_HOURS = 24 * 7;
const LIVE_CACHE_CONTROL = "public, max-age=3";

interface PlowSourceStats {
  readonly sourceId: string;
  readonly state: PlowSourceStateRow;
  readonly archives: readonly PlowArchiveRow[];
}

/** Everything the router needs from the Orbs (Durable Object stubs in prod, stores in tests). */
export interface PlowClient {
  readLive(): Promise<PlowLiveVehicleRow[]>;
  coverage(
    sourceId: string,
    params: { since: number; until: number; bbox?: PlowBbox },
  ): Promise<PlowTrail[]>;
  sourceStats(sourceId: string): Promise<PlowSourceStats | null>;
  subscribe(
    input: Record<string, unknown>,
    request: PlowRequestContext,
  ): Promise<{ status: string }>;
  confirm(
    token: string,
    request: PlowRequestContext,
  ): Promise<{ status: string }>;
  unsubscribe(
    token: string,
    request: PlowRequestContext,
  ): Promise<{ status: string }>;
  capabilities(did: string): Promise<PlowCapabilities>;
  manageSnapshot(did: string): Promise<PlowManageSnapshot>;
  mutate(
    did: string,
    op: string,
    input: Record<string, unknown>,
    request: PlowRequestContext,
  ): Promise<unknown>;
  devOutbox(): Promise<readonly PlowOutboxMessage[] | null>;
  ensurePollers(): Promise<void>;
  connectLive(request: Request): Promise<Response>;
  listCameras(): Promise<
    (PlowCameraRow & { last_sighting_at: number | null })[]
  >;
  cameraDetail(
    cameraId: string,
    since: number,
  ): Promise<{
    camera: PlowCameraRow;
    frames: PlowCameraFrameRow[];
    sightings: PlowCameraSightingRow[];
  } | null>;
  recentSightings(limit: number): Promise<
    (PlowCameraSightingRow & {
      camera_name: string;
      frame_key: string | null;
    })[]
  >;
  cameraStream(cameraId: string): Promise<string | null>;
  readCameraFrame(key: string): Promise<ReadableStream | null>;
  /** 511 winter road conditions; null when no 511 key is configured. */
  roadConditions(): Promise<RoadReport<RoadFeature> | null>;
  /** 511 incidents, roadwork and restrictions; null without a key. */
  roadEvents(): Promise<RoadReport<RoadEventFeature> | null>;
  /** ECCC radar frames (URLs under `frameBase`), warnings and conditions. */
  weather(frameBase: string): Promise<WeatherSnapshot>;
  /** HRDPS wind grid and snowfall tiles; null before the first fetch. */
  weatherForecast(): Promise<WeatherForecast | null>;
  /** A radar PNG by its R2 key. */
  readWeatherFrame(key: string): Promise<ReadableStream | null>;
  /** St. John's street segments with their clearing priority. */
  streets(): Promise<StreetsGeoJSON>;
  /** When a plow last passed each segment, over the past week. */
  streetPasses(): Promise<StreetPassesSnapshot>;
  /** Every pass along one segment over the past week, newest first. */
  streetHistory(segmentId: number): Promise<number[]>;
  /** Snow-removal ("move your car") notices in effect or coming up. */
  snowRemoval(): Promise<SnowRemovalSnapshot>;
  /** Newfoundland Power outages now, and areas restored in the past day. */
  power(): Promise<PowerSnapshot>;
  /** Customers out over time and the outages that started in the window. */
  powerHistory(days: number): Promise<PowerHistory>;
  /** Every time one outage area was out in the past year. */
  powerArea(
    key: string,
  ): Promise<{ started_at: number; ended_at: number | null }[]>;
  /** Schools listed as closed or delayed, and recent storm notices from town feeds. */
  closures(): Promise<ClosuresSnapshot>;
  /** School closures that started in the past `days`. */
  schoolHistory(days: number): Promise<ClosuresSnapshot["schools"]["list"]>;
  /** 511 ferry terminals and their service status; null without a 511 key. */
  ferries(): Promise<RoadReport<FerryFeature> | null>;
  /** Metrobus buses now. */
  transit(): Promise<TransitLive>;
  /** Metrobus route outlines from GTFS. */
  transitRoutes(): Promise<TransitRoutes>;
  /** Buses running and how late, about once a minute. */
  transitLateness(days: number): Promise<TransitLateness>;
}

export interface PlowAuthDeps {
  getSession(request: Request): Promise<PdsSession | null>;
  getSessionSecret(): string;
  getAuthOrigin(url: URL): string;
}

function publicSource(
  s: PlowSourceConfig,
  stats?: PlowSourceStats | null,
): PlowPublicSource {
  return {
    id: s.id,
    name: s.displayName,
    center: [s.center[0], s.center[1]],
    zoom: s.zoom,
    minCoverageZoom: s.minCoverageZoom,
    homepage: s.homepage ?? null,
    health: stats?.state.health_state ?? "pending",
    lastSuccessAt: stats?.state.last_success_at ?? null,
    vehicleCount: stats?.state.last_vehicle_count ?? 0,
    depots: (s.depots ?? []).map((d) => ({
      name: d.name,
      lng: d.lng,
      lat: d.lat,
      radiusM: d.radiusM,
    })),
  };
}

function liveFeatureCollection(rows: readonly PlowLiveVehicleRow[]) {
  return {
    type: "FeatureCollection" as const,
    features: rows.map((v) => ({
      type: "Feature" as const,
      geometry: { type: "Point" as const, coordinates: [v.lng, v.lat] },
      properties: {
        source: v.source_id,
        vehicle_id: v.vehicle_id,
        description: v.description,
        vehicle_type: v.vehicle_type,
        bearing: v.bearing,
        speed: v.speed,
        observed_at: v.observed_at,
        depot: depotAt(getPlowSource(v.source_id), v.lng, v.lat)?.name ?? null,
      },
    })),
  };
}

async function etagFor(body: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-1",
    new TextEncoder().encode(body),
  );
  return `"${[...new Uint8Array(digest)]
    .slice(0, 10)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")}"`;
}

/** JSON with an ETag so polling clients get cheap 304s. */
async function cachedJson(
  request: Request,
  payload: unknown,
  cacheControl: string,
): Promise<Response> {
  const body = JSON.stringify(payload);
  const etag = await etagFor(body);
  const headers = {
    ETag: etag,
    "Cache-Control": cacheControl,
    "Content-Type": "application/json; charset=utf-8",
  };
  if (IfNoneMatch.from(request.headers.get("If-None-Match")).matches(etag)) {
    return new Response(null, { status: 304, headers });
  }
  return new Response(body, { headers });
}

/** `cachedJson`, or a no-store 502 when the data can't be read. */
async function jsonOr502(
  request: Request,
  read: () => Promise<unknown>,
  cacheControl: string,
  error: string,
): Promise<Response> {
  try {
    return await cachedJson(request, await read(), cacheControl);
  } catch {
    return jsonResponse({ error }, 502, "no-store");
  }
}

/** Edge cache for anonymous GETs when the runtime provides one (Cloudflare `caches.default`). */
async function edgeCached(
  request: Request,
  build: () => Promise<Response>,
): Promise<Response> {
  const cache = (globalThis as { caches?: { default?: Cache } }).caches
    ?.default;
  if (!cache) return build();
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await build();
  if (res.status === 200) await cache.put(request, res.clone());
  return res;
}

function parseTime(raw: string | null): number | null {
  if (!raw) return null;
  const n = /^\d+$/.test(raw) ? Number(raw) : Date.parse(raw);
  return Number.isFinite(n) ? n : null;
}

export function resolveCoverageWindow(
  url: URL,
  now: number,
): { since: number; until: number } | { error: string } {
  const hours = url.searchParams.get("hours");
  const since = parseTime(url.searchParams.get("since"));
  const until = parseTime(url.searchParams.get("until")) ?? now;
  if (since !== null) {
    if (since >= until) return { error: "since must be before until" };
    if (until - since > MAX_HOURS * 3_600_000)
      return { error: `range is limited to ${MAX_HOURS} hours` };
    return { since, until };
  }
  const h = hours ? Number(hours) : 24;
  if (!Number.isFinite(h) || h <= 0 || h > MAX_HOURS) {
    return { error: `hours must be between 1 and ${MAX_HOURS}` };
  }
  return { since: until - h * 3_600_000, until };
}

// ── Address search (Nominatim, cached; Enter-to-search keeps us well under 1 req/s) ──

const NOMINATIM_URL = "https://nominatim.openstreetmap.org/search";
/** Newfoundland & Labrador. */
const SEARCH_VIEWBOX = "-67.9,60.5,-52.5,46.5";

export interface PlowSearchResult {
  readonly label: string;
  readonly lat: number;
  readonly lng: number;
}

async function searchAddress(
  q: string,
  fetchFn: typeof fetch,
): Promise<PlowSearchResult[]> {
  const url = new URL(NOMINATIM_URL);
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("q", q);
  url.searchParams.set("countrycodes", "ca");
  url.searchParams.set("viewbox", SEARCH_VIEWBOX);
  url.searchParams.set("bounded", "1");
  url.searchParams.set("limit", "6");
  const res = await fetchFn(url.toString(), {
    headers: {
      "User-Agent": PLOW_USER_AGENT,
      "Accept-Language": "en",
    },
    signal: AbortSignal.timeout(8_000),
  });
  if (!res.ok) throw new Error(`Nominatim responded ${res.status}`);
  const rows = (await res.json()) as {
    display_name?: string;
    lat?: string;
    lon?: string;
  }[];
  return rows
    .map((r) => ({
      label: (r.display_name ?? "").split(", ").slice(0, 3).join(", "),
      lat: Number(r.lat),
      lng: Number(r.lon),
    }))
    .filter((r) => r.label && Number.isFinite(r.lat) && Number.isFinite(r.lng));
}

function selectedSources(url: URL): PlowSourceConfig[] {
  const wanted = url.searchParams
    .get("source")
    ?.split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return wanted?.length
    ? PLOW_SOURCES.filter((s) => wanted.includes(s.id))
    : [...PLOW_SOURCES];
}

function requestContext(request: Request, url: URL): PlowRequestContext {
  return {
    origin: url.origin,
    ip:
      request.headers.get("CF-Connecting-IP") ??
      request.headers.get("X-Forwarded-For")?.split(",")[0]?.trim() ??
      null,
    userAgent: request.headers.get("User-Agent"),
  };
}

function wantsJson(request: Request): boolean {
  return (request.headers.get("Accept") ?? "").includes("application/json");
}

// ── CSV / JSON import parsing for the legacy where-the-plow signup list ───

export function parseImportList(raw: string): Array<Record<string, unknown>> {
  const text = raw.trim();
  if (!text) return [];
  if (text.startsWith("[")) {
    const parsed = JSON.parse(text) as unknown;
    if (!Array.isArray(parsed)) throw new Error("Expected a JSON array");
    return parsed.map((row) => {
      const r = row as Record<string, unknown>;
      return {
        email: r.email,
        name: r.name ?? null,
        wantsProjects: r.notify_projects === true || r.wantsProjects === true,
        wantsSiliconharbour:
          r.notify_siliconharbour === true || r.wantsSiliconharbour === true,
        note: r.note ?? null,
        signedUpAt: r.created_at ?? r.signedUpAt ?? null,
      };
    });
  }
  const [header, ...rows] = parseCsv(text);
  const cols = header!.map((c) => c.trim().toLowerCase());
  const at = (name: string) => cols.indexOf(name);
  if (at("email") < 0) throw new Error("CSV needs an email column");
  return rows
    .filter((cells) => cells.some((c) => c.trim()))
    .map((cells) => {
      const cell = (name: string) =>
        at(name) >= 0 ? cells[at(name)]?.trim() || null : null;
      const yes = (name: string) =>
        ["1", "true", "yes"].includes((cell(name) ?? "").toLowerCase());
      return {
        email: cell("email"),
        name: cell("name"),
        wantsProjects: yes("notify_projects"),
        wantsSiliconharbour: yes("notify_siliconharbour"),
        note: cell("note"),
        signedUpAt: cell("created_at") ?? cell("timestamp"),
      };
    });
}

/** RFC 4180 CSV: quoted fields may contain commas, quotes ("") and newlines. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        quoted = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

// ── MCP ─────────────────────────────────────────────────────────────────

const PLOW_MCP_TOOL_DEFS = [
  defineTool({
    name: "plows_near",
    description:
      "List snowplows and other winter-maintenance vehicles currently reporting near a point in Newfoundland (St. John's, Mount Pearl, Paradise, CBS, Torbay, Corner Brook, and Provincial routes).",
    annotations: MCP_READ_ONLY_ANNOTATIONS,
    input: z.object({
      lat: z.number().min(-90).max(90).describe("Latitude"),
      lng: z.number().min(-180).max(180).describe("Longitude"),
      radius_km: z
        .number()
        .min(0.1)
        .max(50)
        .optional()
        .describe("Search radius in km (default 2)"),
      intent: mcpIntentField,
    }),
  }),
  defineTool({
    name: "street_plowed_recently",
    description:
      "Answer 'has a plow been down my street?': returns which vehicles passed within ~60 m of a point in the last N hours, and when they were last there.",
    annotations: MCP_READ_ONLY_ANNOTATIONS,
    input: z.object({
      lat: z.number().min(-90).max(90).describe("Latitude"),
      lng: z.number().min(-180).max(180).describe("Longitude"),
      hours: z
        .number()
        .min(1)
        .max(MAX_HOURS)
        .optional()
        .describe("Look-back window in hours (default 12)"),
      intent: mcpIntentField,
    }),
  }),
] as const;

function haversineKm(
  aLat: number,
  aLng: number,
  bLat: number,
  bLng: number,
): number {
  const rad = Math.PI / 180;
  const dLat = (bLat - aLat) * rad;
  const dLng = (bLng - aLng) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

async function plowsNear(
  client: PlowClient,
  lat: number,
  lng: number,
  radiusKm: number,
) {
  const live = await client.readLive();
  return live
    .map((v) => ({ v, km: haversineKm(lat, lng, v.lat, v.lng) }))
    .filter((x) => x.km <= radiusKm)
    .toSorted((a, b) => a.km - b.km)
    .slice(0, 50)
    .map(({ v, km }) => ({
      source: v.source_id,
      vehicle: v.description,
      type: v.vehicle_type,
      at_depot: depotAt(getPlowSource(v.source_id), v.lng, v.lat)?.name ?? null,
      distance_km: Math.round(km * 100) / 100,
      last_report: new Date(v.observed_at).toISOString(),
    }));
}

async function streetPlowedRecently(
  client: PlowClient,
  lat: number,
  lng: number,
  hours: number,
  now: number,
) {
  const pad = 0.0006; // ~60 m
  const bbox = {
    west: lng - pad * 1.5,
    south: lat - pad,
    east: lng + pad * 1.5,
    north: lat + pad,
  };
  const since = now - hours * 3_600_000;
  const trails = (
    await Promise.all(
      PLOW_SOURCES.map((s) =>
        client.coverage(s.id, { since, until: now, bbox }),
      ),
    )
  ).flat();
  const passes = trails
    .map((t) => {
      let last = 0;
      t.coordinates.forEach(([x, y], i) => {
        if (inBbox({ lng: x, lat: y }, bbox))
          last = Math.max(last, t.timestamps[i]!);
      });
      return {
        source: t.sourceId,
        vehicle: t.description,
        type: t.vehicleType,
        last,
      };
    })
    .filter((p) => p.last > 0)
    .toSorted((a, b) => b.last - a.last);
  return {
    plowed: passes.length > 0,
    window_hours: hours,
    last_pass: passes[0] ? new Date(passes[0].last).toISOString() : null,
    passes: passes
      .slice(0, 20)
      .map((p) => ({ ...p, last: new Date(p.last).toISOString() })),
  };
}

function createPlowMcpHandler(client: PlowClient, now: () => number) {
  return createNativeHandler(
    () => {
      const server = new Server(
        { name: "where-the-plow", version: "1.0.0" },
        { capabilities: { tools: {} } },
      );
      server.setRequestHandler("tools/list", () => ({
        tools: PLOW_MCP_TOOL_DEFS.map((d) => d.descriptor),
      }));
      server.setRequestHandler("tools/call", async (message) => {
        const args = (message.params.arguments ?? {}) as Record<
          string,
          unknown
        >;
        const lat = Number(args.lat);
        const lng = Number(args.lng);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
          return mcpJsonResult(
            { error: "lat and lng are required numbers" },
            true,
          );
        }
        if (message.params.name === "plows_near") {
          const radius = Math.min(
            Math.max(Number(args.radius_km ?? 2), 0.1),
            50,
          );
          return mcpJsonResult({
            vehicles: await plowsNear(client, lat, lng, radius),
          });
        }
        if (message.params.name === "street_plowed_recently") {
          const hours = Math.min(
            Math.max(Number(args.hours ?? 12), 1),
            MAX_HOURS,
          );
          return mcpJsonResult(
            await streetPlowedRecently(client, lat, lng, hours, now()),
          );
        }
        return mcpJsonResult(
          { error: `Unknown tool ${message.params.name}` },
          true,
        );
      });
      return server;
    },
    { maxRequestBytes: 64 * 1024 },
  );
}

// ── Router ──────────────────────────────────────────────────────────────

const MANAGE_NOTICES: Record<string, string> = {
  draft: "Draft saved",
  send: "Campaign sent",
  import: "Import finished",
  delete_subscriber: "Subscriber deleted",
  grant: "Access granted",
  revoke: "Access revoked",
};

const MANAGE_INTENTS: Record<string, PlowOperationName> = {
  draft: "draftCampaign",
  send: "sendCampaign",
  import: "importSubscribers",
  delete_subscriber: "deleteSubscriber",
  grant: "grantPlowRole",
  revoke: "revokePlowRole",
};

/** POST-redirect-GET back to the workbench with a notice or error banner. */
function backToManage(key: "notice" | "error", message: string): Response {
  return redirect(
    plowRoutes.manage.href(undefined, { searchParams: { [key]: message } }),
    303,
  );
}

/** The JSON API and camera images are open to any origin. */
function isPublicApiPath(pathname: string): boolean {
  return (
    pathname === "/api" ||
    pathname.startsWith("/api/") ||
    pathname.startsWith("/cameras/") ||
    pathname.startsWith("/camera-frames/")
  );
}

export function createPlowRouter(
  client: PlowClient,
  auth?: PlowAuthDeps,
  options: { now?: () => number; fetchFn?: typeof fetch } = {},
) {
  const now = options.now ?? Date.now;
  const fetchFn = options.fetchFn ?? ((input, init) => fetch(input, init));
  const mcpHandler = createPlowMcpHandler(client, now);
  const router = createRouter({
    middleware: [
      async ({ url }, next) => {
        const response = await next();
        return isPublicApiPath(url.pathname) ? withCors(response) : response;
      },
    ],
  });

  async function loadSources(): Promise<PlowPublicSource[]> {
    const stats = await Promise.all(
      PLOW_SOURCES.map((s) => client.sourceStats(s.id).catch(() => null)),
    );
    return PLOW_SOURCES.map((s, i) => publicSource(s, stats[i]));
  }

  async function requireManager(request: Request, url: URL) {
    if (!auth)
      return {
        response: new Response("Manage not configured", { status: 404 }),
      };
    const session = await auth.getSession(request);
    if (!session) {
      // After signing in the browser comes back with a GET, so a form POST
      // (/manage/action) has to return to the manage page, not to itself.
      const next =
        request.method === "GET"
          ? url
          : new URL(
              plowRoutes.manage.href(undefined, {
                searchParams: {
                  error:
                    "You were signed out, so that didn't run. Try it again.",
                },
              }),
              url,
            );
      return {
        response: redirectToAuthBounce(
          auth.getAuthOrigin(url),
          next.toString(),
        ),
      };
    }
    const caps = await client.capabilities(session.did);
    if (!caps.manageSubscribers && !caps.sendCampaigns) {
      return {
        response: await renderHtml(
          renderPlowMessagePage({
            title: "No access",
            body: `Signed in as ${session.handle}, which can't manage Where the Plow.`,
          }),
          403,
        ),
      };
    }
    return { session };
  }

  router.map(plowRoutes, {
    actions: {
      authCallback({ url }) {
        if (!auth) return new Response("Auth not configured", { status: 404 });
        return handleAuthBounceCallback(url, auth.getSessionSecret());
      },

      async home({ url }) {
        void client.ensurePollers().catch(() => undefined);
        const [sources, live] = await Promise.all([
          loadSources(),
          client.readLive(),
        ]);
        return renderHtml(
          renderPlowMapPage({
            sources,
            live: liveFeatureCollection(live),
            signup: url.searchParams.get("signup"),
          }),
        );
      },

      replay() {
        return renderHtml(renderPlowReplayPage());
      },

      async apiCameras({ request }) {
        const cameras = await client.listCameras();
        return cachedJson(
          request,
          {
            credit: CAMERA_CREDIT,
            cameras: cameras.map((c) => ({
              id: c.camera_id,
              provider: c.provider,
              name: c.camera_name,
              roadway: c.roadway,
              view: c.view_note,
              lng: c.lng,
              lat: c.lat,
              state: c.camera_state,
              live_image: c.image_url
                ? plowRoutes.cameraLive.href({ id: c.camera_id })
                : null,
              stream: c.feed_url
                ? plowRoutes.apiCameraStream.href({ id: c.camera_id })
                : null,
              archived: c.archive_enabled === 1,
              last_frame_at: c.last_frame_at,
              last_sighting_at: c.last_sighting_at,
            })),
          },
          "public, max-age=60",
        );
      },

      async apiCamera({ request, params, url }) {
        const hours = Math.min(
          Math.max(Number(url.searchParams.get("hours") ?? 24) || 24, 1),
          MAX_HOURS,
        );
        const detail = await client.cameraDetail(
          params.id,
          now() - hours * 3_600_000,
        );
        if (!detail) return jsonResponse({ error: "Unknown camera" }, 404);
        return cachedJson(
          request,
          {
            id: detail.camera.camera_id,
            name: detail.camera.camera_name,
            state: detail.camera.camera_state,
            credit: cameraCredit(detail.camera.provider),
            frames: detail.frames.map((f) => ({
              at: f.captured_at,
              url: plowRoutes.cameraFrame.href({ key: f.r2_key }),
              plows: f.plow_count,
            })),
            sightings: detail.sightings.map((s) => ({
              at: s.captured_at,
              source: s.source_id,
              vehicle_id: s.vehicle_id,
              vehicle: s.description,
              type: s.vehicle_type,
              distance_m: s.distance_m,
            })),
          },
          "public, max-age=60",
        );
      },

      async apiCameraStream({ params }) {
        try {
          const hls = await client.cameraStream(params.id);
          if (!hls)
            return jsonResponse(
              { error: "No live stream for this camera" },
              404,
            );
          return jsonResponse({ hls }, 200, "public, max-age=300");
        } catch {
          return jsonResponse(
            { error: "Stream unavailable right now" },
            502,
            "no-store",
          );
        }
      },

      async apiSightings({ request, url }) {
        const limit = Number(url.searchParams.get("limit") ?? 30) || 30;
        const rows = await client.recentSightings(limit);
        return cachedJson(
          request,
          {
            sightings: rows.map((s) => ({
              at: s.captured_at,
              camera_id: s.camera_id,
              camera: s.camera_name,
              source: s.source_id,
              vehicle: s.description,
              type: s.vehicle_type,
              distance_m: s.distance_m,
              frame: s.frame_key
                ? plowRoutes.cameraFrame.href({ key: s.frame_key })
                : null,
            })),
          },
          "public, max-age=60",
        );
      },

      async apiRoads({ request }) {
        return roadResponse(request, () => client.roadConditions());
      },

      async apiRoadEvents({ request }) {
        return roadResponse(request, () => client.roadEvents());
      },

      async cameraLive({ request, params }) {
        return edgeCached(request, async () => {
          const detail = await client.cameraDetail(params.id, now());
          const src = detail?.camera.image_url;
          if (!src) return new Response("Not found", { status: 404 });
          const upstream = await fetchFn(src, {
            headers: { "User-Agent": PLOW_USER_AGENT },
            signal: AbortSignal.timeout(10_000),
          }).catch(() => null);
          if (!upstream?.ok)
            return new Response("Camera unavailable", { status: 502 });
          const headers = new Headers({
            "Content-Type": "image/jpeg",
            "Cache-Control": "public, max-age=60",
          });
          const lastModified = upstream.headers.get("Last-Modified");
          if (lastModified) headers.set("Last-Modified", lastModified);
          return new Response(upstream.body, { headers });
        });
      },

      async apiWeather({ request }) {
        return jsonOr502(
          request,
          () => client.weather(plowRoutes.weatherFrame.href({ key: "" })),
          "public, max-age=60",
          "Weather unavailable right now",
        );
      },

      async weatherFrame({ params }) {
        const key = `${RADAR_KEY_PREFIX}${params.key}`;
        if (!RADAR_KEY_PATTERN.test(key))
          return new Response("Not found", { status: 404 });
        const body = await client.readWeatherFrame(key);
        if (!body) return new Response("Not found", { status: 404 });
        return new Response(body, {
          headers: {
            "Content-Type": "image/png",
            "Cache-Control": "public, max-age=31536000, immutable",
          },
        });
      },

      async weatherTile({ request, params }) {
        // kind/at/z/x/y.png
        const m = /^([a-z]+)\/(\d+)\/(\d+)\/(\d+)\/(\d+)\.png$/.exec(
          params.path,
        );
        const at = Number(m?.[2]);
        const source = m
          ? radarTileSourceUrl(
              m[1]!,
              at,
              Number(m[3]),
              Number(m[4]),
              Number(m[5]),
            )
          : null;
        if (!source || at > now() + 10 * 60_000)
          return new Response("Not found", { status: 404 });
        return edgeCached(request, async () => {
          const res = await fetchFn(source).catch(() => null);
          const type = res?.headers.get("Content-Type") ?? "";
          if (res?.ok && type.startsWith("image/png"))
            return new Response(res.body, {
              headers: {
                "Content-Type": "image/png",
                "Cache-Control": "public, max-age=31536000, immutable",
              },
            });
          // GeoMet answers XML when the scan is outside its window: gone, not broken.
          if (res?.ok)
            return new Response("Not found", {
              status: 404,
              headers: { "Cache-Control": "public, max-age=300" },
            });
          return new Response("Radar unavailable right now", {
            status: 502,
            headers: { "Cache-Control": "no-store" },
          });
        });
      },

      async apiStreets({ request }) {
        return jsonOr502(
          request,
          () => client.streets(),
          "public, max-age=3600",
          "Streets unavailable right now",
        );
      },

      async apiStreetPasses({ request }) {
        return jsonOr502(
          request,
          () => client.streetPasses(),
          "public, max-age=60",
          "Street passes unavailable right now",
        );
      },

      async apiStreetHistory({ request, params }) {
        const id = Number(params.id);
        if (!Number.isInteger(id) || id < 0)
          return jsonResponse({ error: "Unknown street" }, 404, "no-store");
        return jsonOr502(
          request,
          async () => ({ id, passes: await client.streetHistory(id) }),
          "public, max-age=60",
          "Street passes unavailable right now",
        );
      },

      async apiSnowRemoval({ request }) {
        return jsonOr502(
          request,
          () => client.snowRemoval(),
          "public, max-age=300",
          "Snow removal unavailable right now",
        );
      },

      async apiPower({ request }) {
        return jsonOr502(
          request,
          () => client.power(),
          "public, max-age=60",
          "Power outages unavailable right now",
        );
      },

      async apiPowerHistory({ request, url }) {
        const days = Number(url.searchParams.get("days") ?? 7) || 7;
        return jsonOr502(
          request,
          () => client.powerHistory(days),
          "public, max-age=120",
          "Power history unavailable right now",
        );
      },

      async apiPowerArea({ request, params }) {
        if (!/^[0-9a-f]{16}$/.test(params.key))
          return jsonResponse({ error: "Unknown area" }, 404, "no-store");
        return jsonOr502(
          request,
          async () => ({
            key: params.key,
            outages: await client.powerArea(params.key),
          }),
          "public, max-age=120",
          "Power history unavailable right now",
        );
      },

      async apiClosures({ request }) {
        return jsonOr502(
          request,
          () => client.closures(),
          "public, max-age=60",
          "Closures unavailable right now",
        );
      },

      async apiSchoolHistory({ request, url }) {
        const days = Number(url.searchParams.get("days") ?? 30) || 30;
        return jsonOr502(
          request,
          async () => ({
            credit: SCHOOLS_CREDIT,
            schools: await client.schoolHistory(days),
          }),
          "public, max-age=300",
          "School history unavailable right now",
        );
      },

      async apiWeatherForecast({ request }) {
        return jsonOr502(
          request,
          async () => {
            const f = await client.weatherForecast();
            if (!f) throw new Error("No forecast yet");
            return f;
          },
          "public, max-age=600",
          "Forecast unavailable right now",
        );
      },

      async apiTransit({ request }) {
        return jsonOr502(
          request,
          () => client.transit(),
          "public, max-age=10",
          "Buses unavailable right now",
        );
      },

      async apiTransitRoutes({ request }) {
        return jsonOr502(
          request,
          () => client.transitRoutes(),
          "public, max-age=3600",
          "Bus routes unavailable right now",
        );
      },

      async apiTransitLateness({ request, url }) {
        const days = Number(url.searchParams.get("days") ?? 1) || 1;
        return jsonOr502(
          request,
          () => client.transitLateness(days),
          "public, max-age=60",
          "Bus history unavailable right now",
        );
      },

      async apiFerries({ request }) {
        return roadResponse(request, () => client.ferries());
      },

      async cameraFrame({ params }) {
        const { key } = params;
        if (
          !/^plow\/cameras\/[\w-]+\/\d{4}-\d{2}-\d{2}\/\d{6}\.jpg$/.test(key)
        ) {
          return new Response("Not found", { status: 404 });
        }
        const body = await client.readCameraFrame(key);
        if (!body) return new Response("Not found", { status: 404 });
        return new Response(body, {
          headers: {
            "Content-Type": "image/jpeg",
            "Cache-Control": "public, max-age=31536000, immutable",
          },
        });
      },

      async apiSearch({ request, url }) {
        const q = (url.searchParams.get("q") ?? "").trim().replace(/\s+/g, " ");
        if (q.length < 3 || q.length > 120) {
          return jsonResponse({ error: "q must be 3-120 characters" }, 400);
        }
        const key = new Request(
          `https://plow-search.internal/?q=${encodeURIComponent(q.toLowerCase())}`,
        );
        return edgeCached(key, async () => {
          try {
            const results = await searchAddress(q, fetchFn);
            return cachedJson(request, { results }, "public, max-age=86400");
          } catch {
            return jsonResponse(
              { error: "Search is unavailable right now" },
              502,
              "no-store",
            );
          }
        });
      },

      live({ request }) {
        if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
          return new Response("Expected WebSocket", { status: 426 });
        }
        return client.connectLive(request);
      },

      async signup({ request, url }) {
        const form = await request.formData().catch(() => null);
        // Documents go back to the map (POST-redirect-GET), which opens the alerts notice.
        const respond = (status: string, httpStatus = 200) => {
          if (wantsJson(request)) return jsonResponse({ status }, httpStatus);
          if (httpStatus === 200)
            return redirect(
              plowRoutes.home.href(undefined, {
                searchParams: { signup: status },
              }),
              303,
            );
          return renderHtml(
            renderPlowMessagePage({
              title: "That didn't work",
              body: "Double-check your email address and try again.",
            }),
            httpStatus,
          );
        };
        if (!form) return respond("invalid", 400);
        // Honeypot: real people never fill the hidden "website" field.
        if (String(form.get("website") ?? "").trim())
          return respond("check_email");
        try {
          const result = await client.subscribe(
            {
              email: String(form.get("email") ?? ""),
              name: String(form.get("name") ?? "").trim() || null,
              wantsProjects: form.get("wants_projects") === "on",
              wantsSiliconharbour: form.get("wants_siliconharbour") === "on",
              note: String(form.get("note") ?? "").trim() || null,
            },
            requestContext(request, url),
          );
          return respond(result.status);
        } catch {
          return respond("invalid", 400);
        }
      },

      async confirm({ request, url }) {
        const token = url.searchParams.get("token") ?? "";
        const result =
          token.length >= 16
            ? await client.confirm(token, requestContext(request, url))
            : { status: "invalid" };
        return renderHtml(
          renderPlowMessagePage(
            result.status === "confirmed"
              ? {
                  title: "You're on the list",
                  body: "Thanks for confirming! You'll hear from Where the Plow when street alerts and new features are ready.",
                }
              : {
                  title: "Link expired",
                  body: "That confirmation link isn't valid anymore. Sign up again from the map to get a fresh one.",
                },
          ),
          result.status === "confirmed" ? 200 : 400,
        );
      },

      unsubscribe({ url }) {
        return renderHtml(
          renderPlowUnsubscribePage({
            token: url.searchParams.get("token") ?? "",
          }),
        );
      },

      async unsubscribeAction({ request, url }) {
        const form = await request.formData().catch(() => null);
        const token = String(
          form?.get("token") ?? url.searchParams.get("token") ?? "",
        );
        const result =
          token.length >= 16
            ? await client.unsubscribe(token, requestContext(request, url))
            : { status: "invalid" };
        return renderHtml(
          renderPlowMessagePage(
            result.status === "unsubscribed"
              ? {
                  title: "Unsubscribed",
                  body: "You won't get any more email from Where the Plow.",
                }
              : {
                  title: "Link expired",
                  body: "That unsubscribe link isn't valid. Reply to any email and we'll remove you by hand.",
                },
          ),
          result.status === "unsubscribed" ? 200 : 400,
        );
      },

      async manage({ request, url }) {
        const gate = await requireManager(request, url);
        if (gate.response) return gate.response;
        const [snapshot, sources, outbox] = await Promise.all([
          client.manageSnapshot(gate.session.did),
          loadSources(),
          client.devOutbox(),
        ]);
        return renderHtml(
          renderPlowManagePage({
            actor: gate.session.handle,
            snapshot,
            sources,
            outbox,
            notice: url.searchParams.get("notice"),
            error: url.searchParams.get("error"),
          }),
        );
      },

      async manageAction({ request, url }) {
        const gate = await requireManager(request, url);
        if (gate.response) return gate.response;
        const form = await request.formData().catch(() => null);
        if (!form) return backToManage("error", "That form couldn't be read");
        const intent = String(form.get("intent") ?? "");
        const op = MANAGE_INTENTS[intent];
        if (!op) return backToManage("error", `Unknown action ${intent}`);

        let input: Record<string, unknown>;
        try {
          switch (intent) {
            case "draft":
              input = {
                ...(form.get("campaign_id")
                  ? { campaign_id: String(form.get("campaign_id")) }
                  : {}),
                campaign_subject: String(form.get("subject") ?? "").trim(),
                campaign_body: String(form.get("body") ?? ""),
              };
              break;
            case "send":
              if (form.get("confirm_send") !== "on")
                return backToManage("error", "Tick the box to confirm sending");
              input = {
                campaignId: String(form.get("campaign_id") ?? ""),
                consentSource:
                  String(form.get("consent_source") ?? "").trim() || null,
              };
              break;
            case "import":
              input = {
                source: String(form.get("source") ?? "").trim(),
                subscribers: parseImportList(String(form.get("list") ?? "")),
              };
              break;
            case "delete_subscriber":
              input = {
                subscriber_id: String(form.get("subscriber_id") ?? ""),
              };
              break;
            default:
              input = {
                did: String(form.get("did") ?? "").trim(),
                relation: String(form.get("relation") ?? ""),
              };
          }
          const result = await client.mutate(
            gate.session.did,
            op,
            input,
            requestContext(request, url),
          );
          const outcome = (result ?? {}) as {
            imported?: number;
            skipped?: number;
            state?: string;
            error?: string;
          };
          if (intent === "send" && outcome.state === "failed") {
            return backToManage(
              "error",
              `Send failed: ${outcome.error ?? "unknown error"}`,
            );
          }
          const detail =
            intent === "import"
              ? `: ${outcome.imported ?? 0} imported, ${outcome.skipped ?? 0} skipped`
              : "";
          return backToManage("notice", `${MANAGE_NOTICES[intent]}${detail}`);
        } catch (err) {
          warnCurrentLog("plow.manage_failed", err);
          const message =
            err instanceof OrbAuthError
              ? "You don't have permission for that"
              : formatUserErrorWithRef("Action failed. Please try again.");
          return backToManage("error", message.slice(0, 300));
        }
      },

      llmsTxt() {
        return new Response(plowLlmsTxt(PLOW_ORIGIN), {
          headers: {
            "Content-Type": "text/plain; charset=utf-8",
            "Cache-Control": "public, max-age=3600",
          },
        });
      },

      docs() {
        return redirect(plowRoutes.apiIndex.href(), 301);
      },

      mcp({ request }) {
        return mcpHandler.fetch(request);
      },

      apiIndex({ request }) {
        // Browsers get the docs page; scripts asking for JSON keep the index.
        const accept = request.headers.get("Accept") ?? "";
        if (accept.includes("text/html"))
          return renderHtml(renderPlowApiPage({ origin: PLOW_ORIGIN }));
        return jsonResponse({
          name: "Where the Plow",
          endpoints: {
            vehicles: plowRoutes.apiVehicles.href(),
            coverage: plowRoutes.apiCoverage.href(),
            sources: plowRoutes.apiSources.href(),
            live_websocket: plowRoutes.live.href(),
            mcp: plowRoutes.mcp.href(),
          },
          docs: new URL(plowRoutes.apiIndex.href(), PLOW_ORIGIN).href,
          notice: PLOW_API_NOTICE,
          groups: PLOW_API_GROUPS,
        });
      },

      async apiVehicles({ request }) {
        return cachedJson(
          request,
          liveFeatureCollection(await client.readLive()),
          LIVE_CACHE_CONTROL,
        );
      },

      async apiSources({ request }) {
        return cachedJson(
          request,
          { sources: await loadSources() },
          "public, max-age=30",
        );
      },

      async apiCoverage({ request, url }) {
        const window = resolveCoverageWindow(url, now());
        if ("error" in window)
          return jsonResponse({ error: window.error }, 400);
        const rawBbox = url.searchParams.get("bbox");
        const bbox = parseBbox(rawBbox);
        if (rawBbox && !bbox)
          return jsonResponse(
            { error: "bbox must be west,south,east,north" },
            400,
          );
        const recent = now() - window.until < 3_600_000;
        return edgeCached(request, async () => {
          const vehicle = url.searchParams.get("vehicle");
          const trails = (
            await Promise.all(
              selectedSources(url).map((s) =>
                client
                  .coverage(s.id, { ...window, ...(bbox ? { bbox } : {}) })
                  .catch(() => []),
              ),
            )
          )
            .flat()
            .filter((t) => !vehicle || t.vehicleId === vehicle);
          return cachedJson(
            request,
            trailsToFeatureCollection(trails),
            recent ? "public, max-age=60" : "public, max-age=86400",
          );
        });
      },
    },
  });

  return router;
}

/** 511 road data: 503 without a key, 502 when 511 is down and nothing is cached. */
async function roadResponse(
  request: Request,
  read: () => Promise<RoadReport<unknown> | null>,
): Promise<Response> {
  let report: RoadReport<unknown> | null;
  try {
    report = await read();
  } catch {
    return jsonResponse({ error: "511 NL is not responding" }, 502, "no-store");
  }
  if (!report)
    return jsonResponse({ error: "Road conditions are not configured" }, 503);
  return cachedJson(request, report, "public, max-age=300");
}

// One upstream call per resource per isolate every few minutes, shared by every request.
const winterRoads = createRoadFeed("winterroads", parseWinterRoads);
const roadEventFeed = createRoadFeed("event", parseRoadEvents);
const ferryFeed = createRoadFeed("ferryterminals", parseFerries);
const upstream: PlowFetch = (input, init) => fetch(input, init);

/** The street layer changes once a day at most; one copy per isolate saves 1.5 MB of RPC a request. */
const STREETS_CACHE_MS = 60 * 60_000;
const streetsCache = (() => {
  let cached: { at: number; value: Promise<StreetsGeoJSON> } | null = null;
  return {
    read(load: () => Promise<StreetsGeoJSON>): Promise<StreetsGeoJSON> {
      if (!cached || Date.now() - cached.at > STREETS_CACHE_MS) {
        const value = load();
        cached = { at: Date.now(), value };
        // A failed or empty load isn't kept.
        value.then(
          (v) => {
            if (v.features.length === 0) cached = null;
          },
          () => (cached = null),
        );
      }
      return cached.value;
    },
  };
})();

function createDurablePlowClient(env: HubEnv): PlowClient {
  const nl511Key = env.NL511_API_KEY?.trim();
  const plow = () => getPlowOrbStub(env);
  return {
    readLive: () => plow().readLive(),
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
    subscribe: (input, ctx) => plow().subscribe(input, ctx),
    confirm: (token, ctx) => plow().confirm(token, ctx),
    unsubscribe: (token, ctx) => plow().unsubscribe(token, ctx),
    capabilities: (did) => plow().capabilities(did),
    manageSnapshot: (did) => plow().manageSnapshot(did),
    mutate: (did, op, input, ctx) => plow().mutate(did, op, input, ctx),
    devOutbox: () => plow().devOutbox(),
    ensurePollers: () => plow().ensurePollers(),
    connectLive: (request) =>
      plow().fetch(new Request(new URL("/ws", request.url), request)),
    listCameras: () => getPlowCameraStub(env).listCameras(),
    cameraDetail: (id, since) => getPlowCameraStub(env).cameraDetail(id, since),
    recentSightings: (limit) => getPlowCameraStub(env).recentSightings(limit),
    cameraStream: (id) => getPlowCameraStub(env).streamUrl(id),
    readCameraFrame: async (key) =>
      (await env.PLOW_BUCKET?.get(key))?.body ?? null,
    roadConditions: async () =>
      nl511Key ? winterRoads(nl511Key, upstream) : null,
    roadEvents: async () =>
      nl511Key ? roadEventFeed(nl511Key, upstream) : null,
    weather: (frameBase) => getPlowWeatherStub(env).snapshot(frameBase),
    weatherForecast: () => getPlowWeatherStub(env).forecast(),
    readWeatherFrame: async (key) =>
      (await env.PLOW_BUCKET?.get(key))?.body ?? null,
    streets: () => streetsCache.read(() => getPlowStreetsStub(env).streets()),
    streetPasses: () => getPlowStreetsStub(env).passes(),
    streetHistory: (id) => getPlowStreetsStub(env).segmentPasses(id),
    snowRemoval: () => getPlowStreetsStub(env).snowRemoval(),
    power: () => getPlowPowerStub(env).snapshot(),
    powerHistory: (days) => getPlowPowerStub(env).history(days),
    powerArea: (key) => getPlowPowerStub(env).areaHistory(key),
    closures: () => getPlowClosuresStub(env).snapshot(),
    schoolHistory: (days) => getPlowClosuresStub(env).schoolHistory(days),
    ferries: async () => (nl511Key ? ferryFeed(nl511Key, upstream) : null),
    transit: () => getPlowTransitStub(env).live(),
    transitRoutes: () => getPlowTransitStub(env).routes(),
    transitLateness: (days) => getPlowTransitStub(env).lateness(days),
  };
}

export function handlePlowRequest(
  request: Request,
  env: HubEnv,
  getSession?: (req: Request) => Promise<PdsSession | null>,
): Promise<Response> {
  return createPlowRouter(createDurablePlowClient(env), {
    getSession:
      getSession ??
      ((req) => readSessionFromRequest(req, getSessionSecret(env))),
    getSessionSecret: () => getSessionSecret(env),
    getAuthOrigin: (url) => buildSubdomainOrigin(url, env, "auth"),
  }).fetch(request);
}
