import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { createNodeSqlStorage } from "@harrhy/orbit";
import {
  frameKey,
  isContractorSite,
  nl511ApiUrl,
  parse511ApiCameras,
  parse511Detail,
  parse511Icons,
  parseNtvFeed,
  plowsNearCamera,
  shouldArchiveFrame,
  cameraCredit,
  cityCameras,
} from "../src/feeds/cameras.ts";
import {
  createCameraStore,
  type CameraBucket,
} from "../src/orbs/cameras/store.ts";
import { cameraFrames } from "../src/orbs/camera-schema.gen.ts";

const NOW = Date.UTC(2026, 11, 22, 12, 0, 0);
// Foxtrap camera on Route 1.
const FOXTRAP = { lat: 47.5047, lng: -52.9993 };

const ICONS = {
  item1: {},
  item2: [
    { itemId: "7", location: [FOXTRAP.lat, FOXTRAP.lng], icon: {}, title: "" },
    { itemId: "9", location: [48.95, -55.6], icon: {}, title: "" },
  ],
};
const DETAILS: Record<string, unknown> = {
  "7": {
    id: 7,
    location: "Foxtrap Route 1",
    roadway: "Route 1",
    source: "GovNL",
    images: [
      {
        id: 7,
        description: "",
        imageUrl: "/map/Cctv/7",
        disabled: false,
        blocked: false,
      },
    ],
  },
  "9": {
    id: 9,
    location: "Badger Route 1",
    roadway: "Route 1",
    source: "GovNL",
    images: [
      {
        id: 9,
        description: "",
        imageUrl: "/map/Cctv/9",
        disabled: false,
        blocked: false,
      },
    ],
  },
};
const NTV = {
  serverLoadedFeeds: [
    {
      feed: {
        entry: [
          {
            title: "St. John's - Downtown",
            link: {
              href: "https://zapp.example/beacon/video-preload/1/streams/2",
            },
          },
          { title: "Somewhere New", link: { href: "https://zapp.example/x" } },
        ],
      },
    },
  ],
};

test("511 icons and details become camera records; contractor sites are live-only", () => {
  const sites = parse511Icons(ICONS);
  assert.deepEqual(sites[0], {
    siteId: "7",
    lat: FOXTRAP.lat,
    lng: FOXTRAP.lng,
  });
  const [fox] = parse511Detail(DETAILS["7"], sites[0]!);
  assert.equal(fox!.cameraId, "nl511:7");
  assert.equal(fox!.imageUrl, "https://511nl.ca/map/Cctv/7");
  assert.equal(fox!.archive, true);
  assert.equal(
    parse511Detail(DETAILS["9"], sites[1]!)[0]!.archive,
    false,
    "Badger is an AMEC site",
  );
  assert.equal(isContractorSite("Port au Port Route 460"), true);
  assert.equal(isContractorSite("Port aux Basques Route 1"), false);
  assert.deepEqual(
    parse511Detail(
      {
        id: 1,
        location: "x",
        images: [{ id: 1, imageUrl: "/a", disabled: true }],
      },
      sites[0]!,
    ),
    [],
  );
});

test("NTV cameras get hand-placed locations and are archived as H.264 keyframes", () => {
  const cams = parseNtvFeed(NTV);
  assert.equal(cams.length, 1, "unknown titles are skipped");
  assert.equal(cams[0]!.cameraId, "ntv:downtown");
  assert.equal(cams[0]!.archive, true);
  assert.equal(
    cams[0]!.feedUrl,
    "https://zapp.example/beacon/video-preload/1/streams/2",
  );
});

test("sightings take fresh on-road plows within 300 m, nearest first", () => {
  const base = {
    source_id: "provincial",
    vehicle_type: "SA PLOW TRUCK",
    observed_at: NOW - 60_000,
    depot: null,
  };
  const near = plowsNearCamera(
    FOXTRAP,
    [
      {
        ...base,
        vehicle_id: "far",
        description: "Far",
        lng: FOXTRAP.lng + 0.01,
        lat: FOXTRAP.lat,
      },
      {
        ...base,
        vehicle_id: "b",
        description: "B",
        lng: FOXTRAP.lng + 0.002,
        lat: FOXTRAP.lat,
      },
      {
        ...base,
        vehicle_id: "a",
        description: "A",
        lng: FOXTRAP.lng + 0.0005,
        lat: FOXTRAP.lat,
      },
      {
        ...base,
        vehicle_id: "stale",
        description: "Stale",
        lng: FOXTRAP.lng,
        lat: FOXTRAP.lat,
        observed_at: NOW - 3_600_000,
      },
      {
        ...base,
        vehicle_id: "parked",
        description: "Parked",
        lng: FOXTRAP.lng,
        lat: FOXTRAP.lat,
        depot: "Yard",
      },
    ],
    NOW,
  );
  assert.deepEqual(
    near.map((s) => s.vehicleId),
    ["a", "b"],
  );
  assert.ok(near[0]!.distanceM < near[1]!.distanceM);
});

test("archive cadence: every 5 minutes when quiet, every frame with a plow", () => {
  assert.equal(shouldArchiveFrame(null, NOW, 0), true);
  assert.equal(shouldArchiveFrame(NOW - 2 * 60_000, NOW, 0), false);
  assert.equal(shouldArchiveFrame(NOW - 2 * 60_000, NOW, 1), true);
  assert.equal(shouldArchiveFrame(NOW - 6 * 60_000, NOW, 0), true);
  assert.equal(
    frameKey("nl511:7", NOW),
    "plow/cameras/nl511_7/2026-12-22/120000.jpg",
  );
});

function fakeUpstream() {
  let lastModified = "Tue, 22 Dec 2026 11:55:00 GMT";
  let failing = false;
  const calls: string[] = [];
  const fetchFn = async (url: string, init?: RequestInit) => {
    calls.push(`${init?.method ?? "GET"} ${url}`);
    if (url.endsWith("/map/mapIcons/Cameras")) return Response.json(ICONS);
    const detail = /\/map\/data\/Cameras\/(\d+)$/.exec(url);
    if (detail) return Response.json(DETAILS[detail[1]!]);
    if (url.startsWith("https://ntvplus.ca/")) return Response.json(NTV);
    if (url.includes("/map/Cctv/")) {
      if (failing) return new Response("down", { status: 503 });
      return new Response(
        init?.method === "HEAD"
          ? null
          : new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
        {
          headers: {
            "Content-Type": "image/jpeg",
            "Last-Modified": lastModified,
          },
        },
      );
    }
    return new Response("?", { status: 404 });
  };
  return {
    fetchFn,
    calls,
    setLastModified: (v: string) => (lastModified = v),
    setFailing: (v: boolean) => (failing = v),
  };
}

function memoryBucket(): CameraBucket & {
  objects: Map<string, Uint8Array>;
} {
  const objects = new Map<string, Uint8Array>();
  return {
    objects,
    async put(key, body) {
      objects.set(key, body);
    },
    async delete(keys) {
      for (const k of [keys].flat()) objects.delete(k);
    },
  };
}

test("CameraOrb syncs the registry, archives changed frames, and records plow sightings", async () => {
  let now = NOW;
  const up = fakeUpstream();
  const bucket = memoryBucket();
  let live = [
    {
      source_id: "provincial",
      vehicle_id: "7452",
      description: "7452 F (Large Plow)",
      vehicle_type: "SA PLOW TRUCK",
      lng: FOXTRAP.lng + 0.001,
      lat: FOXTRAP.lat,
      observed_at: NOW - 30_000,
      depot: null,
    },
  ];
  const store = await createCameraStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    {
      cityCameras: [],
      fetchFn: up.fetchFn,
      now: () => now,
      bucket,
      readLive: async () => live,
    },
  );

  const reg = await store.syncRegistry();
  assert.deepEqual(
    { added: reg.added, pending: reg.pending, errors: reg.errors },
    { added: 3, pending: 0, errors: [] },
  );
  assert.equal(store.cameraCount(), 3);

  const first = await store.pollFrames();
  assert.deepEqual(
    first,
    { checked: 3, stored: 1, sightings: 1 },
    "Badger is live-only, Foxtrap archives, NTV is also checked",
  );
  assert.equal(bucket.objects.size, 1);
  const detail = store.cameraDetail("nl511:7", NOW - 1)!;
  assert.equal(detail.camera.camera_state, "live");
  assert.equal(detail.frames[0]!.plow_count, 1);
  assert.equal(detail.sightings[0]!.description, "7452 F (Large Plow)");
  assert.equal(
    store.recentSightings(5)[0]!.frame_key,
    detail.frames[0]!.r2_key,
  );

  // Same image (Last-Modified unchanged) is a cheap HEAD and stores nothing.
  // Unchanged image 2 minutes later: HEAD only, no download.
  now += 2 * 60_000;
  live = [];
  const gets = up.calls.filter((c) =>
    c.startsWith("GET https://511nl.ca/map/Cctv/"),
  ).length;
  assert.deepEqual(await store.pollFrames(), {
    checked: 3,
    stored: 0,
    sightings: 0,
  });
  assert.equal(
    up.calls.filter((c) => c.startsWith("GET https://511nl.ca/map/Cctv/"))
      .length,
    gets,
  );

  // A new image within 5 minutes and no plows: not archived.
  up.setLastModified("Tue, 22 Dec 2026 12:04:00 GMT");
  now += 2 * 60_000;
  assert.equal((await store.pollFrames()).stored, 0);

  // The feed breaks: stale, then offline after six failures; a new frame brings it back.
  up.setFailing(true);
  for (let i = 0; i < 6; i++) {
    now += 5 * 60_000;
    await store.pollFrames();
  }
  assert.equal(
    store.cameraDetail("nl511:7", 0)!.camera.camera_state,
    "offline",
  );
  up.setFailing(false);
  up.setLastModified("Tue, 22 Dec 2026 13:00:00 GMT");
  now += 5 * 60_000;
  await store.pollFrames();
  assert.equal(store.cameraDetail("nl511:7", 0)!.camera.camera_state, "live");
});

test("511 developer API cameras keep the public map's ids and skip disabled or off-site views", () => {
  const cams = parse511ApiCameras([
    {
      Id: 7,
      Location: "Foxtrap  Route 1",
      Roadway: "Route 1",
      Direction: "Eastbound",
      Latitude: FOXTRAP.lat,
      Longitude: FOXTRAP.lng,
      Views: [{ Id: 7, Url: "https://511nl.ca/map/Cctv/7", Status: "Enabled" }],
    },
    {
      Id: 51,
      Location: "Ranger Lake",
      Latitude: 48,
      Longitude: -57,
      Views: [
        { Id: 51, Url: "https://511nl.ca/map/Cctv/51", Status: "Enabled" },
      ],
    },
    {
      Id: 39,
      Location: "test location",
      Latitude: 47,
      Longitude: -53,
      Views: [
        { Id: 39, Url: "https://511nl.ca/map/Cctv/39", Status: "Disabled" },
      ],
    },
    {
      Id: 40,
      Location: "Elsewhere",
      Latitude: 47,
      Longitude: -53,
      Views: [{ Id: 40, Url: "https://evil.example/x.jpg", Status: "Enabled" }],
    },
  ]);
  assert.deepEqual(
    cams.map((c) => [c.cameraId, c.name, c.viewNote, c.archive]),
    [
      ["nl511:7", "Foxtrap Route 1", "Facing Eastbound", true],
      ["nl511:51", "Ranger Lake", null, false],
    ],
  );
  assert.equal(
    nl511ApiUrl("cameras", "k"),
    "https://511nl.ca/api/v2/get/cameras?key=k&format=json",
  );
});

test("with a 511 key the registry loads every camera from the API in one call", async () => {
  const calls: string[] = [];
  const store = await createCameraStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    {
      cityCameras: [],
      nl511Key: "k",
      now: () => NOW,
      fetchFn: async (url) => {
        calls.push(url);
        if (url.includes("/api/v2/get/cameras"))
          return Response.json([
            {
              Id: 7,
              Location: "Foxtrap Route 1",
              Latitude: FOXTRAP.lat,
              Longitude: FOXTRAP.lng,
              Views: [
                {
                  Id: 7,
                  Url: "https://511nl.ca/map/Cctv/7",
                  Status: "Enabled",
                },
              ],
            },
          ]);
        return new Response("?", { status: 404 });
      },
    },
  );
  const reg = await store.syncRegistry();
  assert.equal(reg.added, 1);
  assert.equal(reg.pending, 0);
  assert.ok(!calls.some((c) => c.includes("/map/")), "no map scraping");
  assert.ok(
    reg.errors.every((e) => !e.includes("key=")),
    "errors never carry the key",
  );
});

test("pruning thins quiet week-old frames to one per 30 minutes and resumes from its cursor", async () => {
  const bucket = memoryBucket();
  const store = await createCameraStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    {
      cityCameras: [],
      fetchFn: async () => new Response("?", { status: 404 }),
      now: () => NOW,
      bucket,
    },
  );
  const hour = Math.floor((NOW - 8 * 86_400_000) / 3_600_000) * 3_600_000;
  const frames = [
    { at: hour + 60_000, plows: 0 }, // first of :00 slot: kept
    { at: hour + 20 * 60_000, plows: 0 }, // quiet mid-slot: pruned
    { at: hour + 31 * 60_000, plows: 0 }, // first of :30 slot: kept
    { at: hour + 45 * 60_000, plows: 2 }, // plows in view: kept
    { at: NOW - 20 * 60_000, plows: 0 }, // under a week old: kept
  ];
  for (const f of frames) {
    const key = `plow/cameras/nl511_7/${f.at}.jpg`;
    bucket.objects.set(key, new Uint8Array([1]));
    store.runtime.db
      .insert(cameraFrames)
      .values({
        camera_id: "nl511:7",
        captured_at: f.at,
        r2_key: key,
        byte_size: 1,
        plow_count: f.plows,
      })
      .run();
  }
  const first = await store.pruneFrames(0);
  assert.equal(first.pruned, 1);
  assert.equal(first.through, NOW - 7 * 86_400_000);
  assert.deepEqual(
    [...bucket.objects.keys()],
    [
      hour + 60_000,
      hour + 31 * 60_000,
      hour + 45 * 60_000,
      NOW - 20 * 60_000,
    ].map((at) => `plow/cameras/nl511_7/${at}.jpg`),
  );
  assert.equal((await store.pruneFrames(first.through)).pruned, 0);
});

test("a frame whose download fails is retried on the next poll", async () => {
  let getsFail = true;
  const bucket = memoryBucket();
  const store = await createCameraStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    {
      cityCameras: [],
      nl511Key: "k",
      now: () => NOW,
      bucket,
      fetchFn: async (url, init) => {
        if (url.includes("/api/v2/get/cameras"))
          return Response.json([
            {
              Id: 7,
              Location: "Foxtrap Route 1",
              Latitude: FOXTRAP.lat,
              Longitude: FOXTRAP.lng,
              Views: [
                {
                  Id: 7,
                  Url: "https://511nl.ca/map/Cctv/7",
                  Status: "Enabled",
                },
              ],
            },
          ]);
        if (url.includes("/map/Cctv/7")) {
          if (init?.method !== "HEAD" && getsFail)
            return new Response("down", { status: 503 });
          return new Response(
            init?.method === "HEAD" ? null : new Uint8Array([0xff, 0xd8]),
            { headers: { "Last-Modified": "Tue, 22 Dec 2026 11:55:00 GMT" } },
          );
        }
        return new Response("?", { status: 404 });
      },
    },
  );
  await store.syncRegistry();
  assert.equal((await store.pollFrames()).stored, 0);
  getsFail = false;
  assert.equal((await store.pollFrames()).stored, 1);
  assert.equal(bucket.objects.size, 1);
});

test("the city's road cameras are registered, polled and archived, except the landfill yard", async () => {
  const bucket = memoryBucket();
  const cams = cityCameras();
  assert.ok(cams.every((c) => c.provider === "city" && c.imageUrl));
  assert.equal(cameraCredit("city"), "City of St. John's");
  const store = await createCameraStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    {
      now: () => NOW,
      bucket,
      fetchFn: async (url, init) => {
        if (cams.some((c) => c.imageUrl === url))
          return new Response(
            init?.method === "HEAD" ? null : new Uint8Array([0xff, 0xd8]),
            { headers: { "Last-Modified": "Tue, 22 Dec 2026 11:55:00 GMT" } },
          );
        return new Response("?", { status: 404 });
      },
    },
  );
  const reg = await store.syncRegistry();
  assert.equal(reg.added, cams.length);
  const polled = await store.pollFrames();
  assert.equal(polled.checked, cams.length);
  assert.equal(polled.stored, cams.length - 1);
  assert.ok(
    ![...bucket.objects.keys()].some((k) => k.includes("robin-hood-bay")),
  );
  assert.equal(store.getCamera("city:new-gower")?.camera_state, "live");
});
