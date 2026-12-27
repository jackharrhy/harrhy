/** A plow router over in-memory stores and a fake upstream, shared by router and e2e tests. */
import { DatabaseSync } from "node:sqlite";
import { createNodeSqlStorage } from "@harrhy/orbit";
import type { PdsSession } from "@harrhy/atproto";
import { createOutboxMailer } from "../src/plow/nightmail.ts";
import type { PlowTrail } from "../src/plow/coverage.ts";
import { createPlowStore } from "../src/orbs/plow/store.ts";
import { createCameraStore } from "../src/orbs/cameras/store.ts";
import { createWeatherStore } from "../src/orbs/weather/store.ts";
import { weatherUpstream } from "./plow-weather-fixture.ts";
import { createStreetsStore } from "../src/orbs/streets/store.ts";
import { streetsUpstream, waterStreetTrail } from "./plow-streets-fixture.ts";
import { createPowerStore } from "../src/orbs/power/store.ts";
import { powerUpstream } from "./plow-power-fixture.ts";
import { createClosuresStore } from "../src/orbs/closures/store.ts";
import { closuresUpstream } from "./plow-closures-fixture.ts";
import { parseFerries } from "../src/feeds/closures.ts";
import { createTransitStore } from "../src/orbs/transit/store.ts";
import { transitUpstream } from "./plow-transit-fixture.ts";
import { parseWinterRoads, ROADS_CREDIT } from "../src/plow/roads.ts";
import {
  createPlowRouter,
  type PlowClient,
  type PlowListsClient,
} from "../src/routers/plow.ts";

export const JACK = "did:plc:jack";
export const NOW = Date.UTC(2026, 11, 22, 12, 0, 0);
const WINTER_ROADS = [
  {
    Id: 108,
    LocationDescription: "Topsail to Holyrood",
    "Primary Condition": "Covered Snow",
    "Secondary Conditions": ["Icy Patches"],
    Visibility: "Good",
    AreaName: "Avalon-Foxtrap",
    RoadwayName: "HWY-60 Conception Bay Highway",
    EncodedPolyline: "_p~iF~ps|U_ulLnnqC_mqNvxq`@",
    LastUpdated: 1797897548,
  },
];

const cameraUpstream = async (url: string, init?: RequestInit) => {
  if (url.endsWith("/map/mapIcons/Cameras")) {
    return Response.json({
      item2: [{ itemId: "7", location: [47.5047, -52.9993] }],
    });
  }
  if (url.endsWith("/map/data/Cameras/7")) {
    return Response.json({
      id: 7,
      location: "Foxtrap Route 1",
      roadway: "Route 1",
      images: [{ id: 7, imageUrl: "/map/Cctv/7" }],
    });
  }
  if (url.startsWith("https://ntvplus.ca/")) {
    return Response.json({
      serverLoadedFeeds: [
        {
          feed: {
            entry: [
              {
                title: "St. John's - Downtown",
                link: { href: "https://ntv.example/feed" },
              },
            ],
          },
        },
      ],
    });
  }
  if (url === "https://ntv.example/feed") {
    return Response.json({
      entry: [
        {
          content: {
            src: "https://c.streamhoster.example/live/playlist.m3u8",
          },
        },
      ],
    });
  }
  if (url.includes("/map/Cctv/7")) {
    return new Response(
      init?.method === "HEAD" ? null : new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
      {
        headers: {
          "Content-Type": "image/jpeg",
          "Last-Modified": "Tue, 22 Dec 2026 11:55:00 GMT",
        },
      },
    );
  }
  return new Response("?", { status: 404 });
};

export async function setup(
  session: PdsSession | null = null,
  fetchFn?: typeof fetch,
  listsOptions?: {
    lists?: PlowListsClient;
    listsOrigin?: string;
  },
) {
  const mailer = createOutboxMailer(() => NOW);
  const store = await createPlowStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    {
      bootstrapSuperadminDids: [JACK],
    },
  );
  const env = (origin: string) => ({ mailer, origin, now: () => NOW });
  const frames = new Map<string, Uint8Array>();
  const cameras = await createCameraStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    {
      fetchFn: cameraUpstream,
      now: () => NOW,
      bucket: {
        async put(key, body) {
          frames.set(key, body);
        },
        async delete() {},
      },
    },
  );
  await cameras.syncRegistry();
  await cameras.pollFrames();
  const radar = new Map<string, Uint8Array>();
  const weather = await createWeatherStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    {
      fetchFn: weatherUpstream,
      now: () => NOW,
      bucket: {
        async put(key, body) {
          radar.set(key, body);
        },
        async delete() {},
      },
    },
  );
  await Promise.all([
    weather.pollRadar(),
    weather.pollAlerts(),
    weather.pollObservations(),
  ]);
  const streets = await createStreetsStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    {
      fetchFn: streetsUpstream(),
      now: () => NOW,
      readTrails: async () => [waterStreetTrail(NOW - 10 * 60_000)],
    },
  );
  await streets.syncStreets();
  await streets.matchPasses(null);
  await streets.pollSnowRemoval();
  const power = await createPowerStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    { fetchFn: powerUpstream().fetchFn, now: () => NOW },
  );
  await power.poll();
  const closures = await createClosuresStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    { fetchFn: closuresUpstream().fetchFn, now: () => NOW },
  );
  await closures.pollSchools();
  await closures.pollNotices();
  const transit = await createTransitStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    { fetchFn: transitUpstream().fetchFn, now: () => NOW },
  );
  await transit.poll();
  await transit.syncRoutes();
  const coverageCalls: string[] = [];
  const frameReads: string[] = [];
  const trail: PlowTrail = {
    sourceId: "st_johns",
    vehicleId: "6819",
    description: "SA PLOW TRUCK",
    vehicleType: "SA PLOW TRUCK",
    coordinates: [
      [-52.71, 47.56],
      [-52.7, 47.57],
    ],
    timestamps: [NOW - 60_000, NOW - 30_000],
  };
  const client: PlowClient = {
    readLive: () => store.readLive(),
    coverage: async (sourceId) => {
      coverageCalls.push(sourceId);
      return sourceId === "st_johns" ? [trail] : [];
    },
    sourceStats: async () => null,
    subscribe: (input, ctx) => store.subscribe(input, { ...env(ctx.origin) }),
    confirm: (token, ctx) => store.confirm(token, env(ctx.origin)),
    unsubscribe: (token, ctx) => store.unsubscribe(token, env(ctx.origin)),
    capabilities: async (did) => store.capabilities(did),
    manageSnapshot: (did) => store.manageSnapshot(did),
    mutate: (did, op, input, ctx) =>
      store.mutate(did, op, input, env(ctx.origin)),
    devOutbox: async () => mailer.messages,
    ensurePollers: async () => undefined,
    connectLive: async () => new Response("ws", { status: 200 }),
    listCameras: async () => cameras.listCameras(),
    cameraDetail: async (id, since) => cameras.cameraDetail(id, since),
    cameraCoverage: async (id) => cameras.cameraCoverage(id),
    cameraFramesInRange: async (id, since, until, limit) =>
      cameras.cameraFramesInRange(id, since, until, limit),
    recentSightings: async (limit) => cameras.recentSightings(limit),
    cameraStream: async (id) => {
      const feed = cameras.getCamera(id)?.feed_url;
      if (!feed) return null;
      const { resolveNtvStream } = await import("../src/feeds/cameras.ts");
      return resolveNtvStream(feed, cameraUpstream);
    },
    readCameraFrame: async (key) => {
      frameReads.push(key);
      const b = frames.get(key);
      return b ? new Blob([new Uint8Array(b)]).stream() : null;
    },
    roadConditions: async () => ({
      credit: ROADS_CREDIT,
      fetched_at: NOW,
      type: "FeatureCollection",
      features: parseWinterRoads(WINTER_ROADS),
    }),
    roadEvents: async () => null,
    weather: async (base) => weather.snapshot(base),
    weatherForecast: async () => weather.pollForecast(),
    readWeatherFrame: async (key) => {
      const b = radar.get(key);
      return b ? new Blob([new Uint8Array(b)]).stream() : null;
    },
    streets: async () => streets.streets(),
    streetPasses: async () => streets.passes(),
    streetHistory: async (id) => streets.segmentPasses(id),
    snowRemoval: async () => streets.snowRemoval(),
    power: async () => power.snapshot(),
    powerHistory: async (days) => power.history(days),
    powerArea: async (key) => power.areaHistory(key),
    closures: async () => closures.snapshot({ schools: NOW, notices: NOW }),
    schoolHistory: async (days) => closures.schoolHistory(days),
    transit: async () => transit.live(),
    transitRoutes: async () => transit.routes(),
    transitLateness: async (days) => transit.lateness(days),
    ferries: async () => ({
      credit: ROADS_CREDIT,
      fetched_at: NOW,
      type: "FeatureCollection",
      features: parseFerries([
        {
          Id: "601",
          PortName: "Portugal Cove",
          ServiceName: "Bell Island - Portugal Cove",
          Status: "In Service Off Schedule",
          Latitude: 47.6268,
          Longitude: -52.8949,
          LastUpdated: 1798041000,
        },
      ]),
    }),
  };
  const router = createPlowRouter(
    client,
    {
      getSession: async () => session,
      getSessionSecret: () => "secret",
      getAuthOrigin: () => "https://auth.example",
    },
    {
      now: () => NOW,
      fetchFn: (fetchFn ?? cameraUpstream) as typeof globalThis.fetch,
      lists: listsOptions?.lists,
      listsOrigin: listsOptions?.listsOrigin,
    },
  );
  const fetch = (path: string, init?: RequestInit) =>
    router.fetch(new Request(`https://plow.example${path}`, init));
  return { router, store, mailer, fetch, coverageCalls, frameReads };
}
