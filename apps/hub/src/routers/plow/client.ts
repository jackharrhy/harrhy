import { type FeedFetch } from "../../feeds/fetch.ts";
import type { PdsSession } from "@harrhy/atproto";
import type { Action, RequestContext } from "remix/router";
import {
  getCameraStub,
  getClosuresStub,
  getPlowOrbStub,
  getPowerStub,
  getPlowSourceStub,
  getStreetsStub,
  getTransitStub,
  getWeatherStub,
  type HubEnv,
} from "../../env.ts";
import type { ListWithCounts, SubscribeInput } from "../../orbs/lists/store.ts";
import type {
  CameraCoverageDetail,
  CameraFrameRow,
  CameraRow,
  CameraSightingRow,
  CameraSummaryRow,
} from "../../orbs/cameras/store.ts";
import type { ClosuresSnapshot } from "../../orbs/closures/store.ts";
import type { PowerHistory, PowerSnapshot } from "../../orbs/power/store.ts";
import type {
  PlowArchiveRow,
  PlowSourceStateRow,
} from "../../orbs/plow/source-store.ts";
import type {
  PlowCapabilities,
  PlowLiveVehicleRow,
  PlowManageSnapshot,
  PlowRequestContext,
} from "../../orbs/plow/store.ts";
import type {
  SnowRemovalSnapshot,
  StreetPassesSnapshot,
  StreetsGeoJSON,
} from "../../orbs/streets/store.ts";
import type {
  TransitLateness,
  TransitLive,
  TransitRoutes,
} from "../../orbs/transit/store.ts";
import type { WeatherSnapshot } from "../../orbs/weather/store.ts";
import { type FerryFeature, parseFerries } from "../../feeds/closures.ts";
import type { PlowBbox, PlowTrail } from "../../plow/coverage.ts";
import type { PlowOutboxMessage } from "../../plow/nightmail.ts";
import {
  createRoadFeed,
  parseRoadEvents,
  parseWinterRoads,
  type RoadEventFeature,
  type RoadFeature,
  type RoadReport,
} from "../../plow/roads.ts";
import { plowRoutes } from "../../plow/routes.ts";
import type { WeatherForecast } from "../../feeds/weather.ts";

export interface PlowSourceStats {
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
  listCameras(): Promise<CameraSummaryRow[]>;
  cameraDetail(
    cameraId: string,
    since: number,
  ): Promise<{
    camera: CameraRow;
    frames: CameraFrameRow[];
    sightings: CameraSightingRow[];
  } | null>;
  cameraCoverage(cameraId: string): Promise<CameraCoverageDetail | null>;
  cameraFramesInRange(
    cameraId: string,
    since: number,
    until: number,
    limit?: number,
  ): Promise<{
    camera: CameraRow;
    frames: CameraFrameRow[];
    sightings: CameraSightingRow[];
  } | null>;
  recentSightings(limit: number): Promise<
    (CameraSightingRow & {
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

type MaybePromise<T> = T | Promise<T>;

export interface PlowListsClient {
  getList(listId: string): MaybePromise<ListWithCounts | null>;
  subscribe(
    listId: string,
    input: SubscribeInput,
  ): MaybePromise<{ status: string }>;
  confirm(
    token: string,
  ): MaybePromise<{ status: "confirmed" | "invalid"; listName?: string }>;
  getUnsubscribePreview?(
    token: string,
  ): MaybePromise<{ listId: string; listName: string } | null>;
  unsubscribe(
    token: string,
  ): MaybePromise<{ status: "unsubscribed" | "invalid"; listName?: string }>;
}

export type PlowActions = {
  [K in keyof typeof plowRoutes]: Action<
    (typeof plowRoutes)[K],
    RequestContext<any, any>
  >;
};

// One upstream call per resource per isolate every few minutes, shared by every request.
const winterRoads = createRoadFeed("winterroads", parseWinterRoads);
const roadEventFeed = createRoadFeed("event", parseRoadEvents);
const ferryFeed = createRoadFeed("ferryterminals", parseFerries);
const upstream: FeedFetch = (input, init) => fetch(input, init);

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

export function createDurablePlowClient(env: HubEnv): PlowClient {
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
    listCameras: () => getCameraStub(env).listCameras(),
    cameraDetail: (id, since) => getCameraStub(env).cameraDetail(id, since),
    cameraCoverage: (id) => getCameraStub(env).cameraCoverage(id),
    cameraFramesInRange: (id, since, until, limit) =>
      getCameraStub(env).cameraFramesInRange(id, since, until, limit),
    recentSightings: (limit) => getCameraStub(env).recentSightings(limit),
    cameraStream: (id) => getCameraStub(env).streamUrl(id),
    readCameraFrame: async (key) =>
      (await env.PLOW_BUCKET?.get(key))?.body ?? null,
    roadConditions: async () =>
      nl511Key ? winterRoads(nl511Key, upstream) : null,
    roadEvents: async () =>
      nl511Key ? roadEventFeed(nl511Key, upstream) : null,
    weather: (frameBase) => getWeatherStub(env).snapshot(frameBase),
    weatherForecast: () => getWeatherStub(env).forecast(),
    readWeatherFrame: async (key) =>
      (await env.PLOW_BUCKET?.get(key))?.body ?? null,
    streets: () => streetsCache.read(() => getStreetsStub(env).streets()),
    streetPasses: () => getStreetsStub(env).passes(),
    streetHistory: (id) => getStreetsStub(env).segmentPasses(id),
    snowRemoval: () => getStreetsStub(env).snowRemoval(),
    power: () => getPowerStub(env).snapshot(),
    powerHistory: (days) => getPowerStub(env).history(days),
    powerArea: (key) => getPowerStub(env).areaHistory(key),
    closures: () => getClosuresStub(env).snapshot(),
    schoolHistory: (days) => getClosuresStub(env).schoolHistory(days),
    ferries: async () => (nl511Key ? ferryFeed(nl511Key, upstream) : null),
    transit: () => getTransitStub(env).live(),
    transitRoutes: () => getTransitStub(env).routes(),
    transitLateness: (days) => getTransitStub(env).lateness(days),
  };
}
