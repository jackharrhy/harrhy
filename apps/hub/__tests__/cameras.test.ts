import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { createNodeSqlStorage } from "@harrhy/orbit";
import {
  frameKey,
  isContractorSite,
  parse511ApiCameras,
  parse511Detail,
  parse511Icons,
  parseNtvFeed,
  shouldArchiveFrame,
  cameraCredit,
  cityCameras,
} from "../src/orbs/cameras/client.ts";
import { nl511ApiUrl } from "../src/shared/feed-fetch.ts";
import {
  createCameraStore,
  type CameraBucket,
} from "../src/orbs/cameras/store.ts";
import { unsafeStorageDbValue } from "@harrhy/orbit/storage";
import { cameraFrames, cameras } from "../src/orbs/camera-schema.gen.ts";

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

test("archive cadence: every 5 minutes", () => {
  assert.equal(shouldArchiveFrame(null, NOW), true);
  assert.equal(shouldArchiveFrame(NOW - 2 * 60_000, NOW), false);
  assert.equal(shouldArchiveFrame(NOW - 6 * 60_000, NOW), true);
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

test("CameraOrb syncs the registry and archives changed frames", async () => {
  let now = NOW;
  const up = fakeUpstream();
  const bucket = memoryBucket();
  const store = await createCameraStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    {
      cityCameras: [],
      fetchFn: up.fetchFn,
      now: () => now,
      bucket,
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
    { checked: 3, stored: 1 },
    "Badger is live-only, Foxtrap archives, NTV is also checked",
  );
  assert.equal(bucket.objects.size, 1);
  const detail = store.cameraDetail("nl511:7", NOW - 1)!;
  assert.equal(detail.camera.camera_state, "live");
  assert.equal(detail.frames.length, 1);

  // Unchanged image 2 minutes later: HEAD only, no download.
  now += 2 * 60_000;
  const gets = up.calls.filter((c) =>
    c.startsWith("GET https://511nl.ca/map/Cctv/"),
  ).length;
  assert.deepEqual(await store.pollFrames(), {
    checked: 3,
    stored: 0,
  });
  assert.equal(
    up.calls.filter((c) => c.startsWith("GET https://511nl.ca/map/Cctv/"))
      .length,
    gets,
  );

  // A new image within 5 minutes: not archived.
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
  // Offline cameras back off for 30 minutes before re-probing.
  now += 30 * 60_000;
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

test("pruning thins month-old frames to one per 30 minutes and resumes from its cursor", async () => {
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
  const hour = Math.floor((NOW - 35 * 86_400_000) / 3_600_000) * 3_600_000;
  const frames = [
    { at: hour + 60_000 }, // first of :00 slot: kept
    { at: hour + 20 * 60_000 }, // mid-slot: pruned
    { at: hour + 31 * 60_000 }, // first of :30 slot: kept
    { at: hour + 45 * 60_000 }, // mid-slot: pruned
    { at: NOW - 10 * 86_400_000 }, // under 30 days old: kept
  ];
  store.runtime.db
    .insert(cameras)
    .values({
      camera_id: "nl511:7",
      provider: "nl511",
      camera_name: "Test Cam 7",
      lat: 47.56,
      lng: -52.71,
      image_url: "https://example.test/7.jpg",
      camera_state: "live",
      updated_at: NOW,
    })
    .run();
  for (const f of frames) {
    const key = `plow/cameras/nl511_7/${f.at}.jpg`;
    bucket.objects.set(key, new Uint8Array([1]));
    store.runtime.db
      .insert(cameraFrames)
      .values({
        camera_id: "nl511:7",
        captured_at: f.at,
        r2_key: unsafeStorageDbValue<"plow-cameras">(key),
        byte_size: 1,
      })
      .run();
  }
  const first = await store.pruneFrames(0);
  assert.equal(first.pruned, 2);
  assert.equal(first.through, NOW - 30 * 86_400_000);
  assert.deepEqual(
    [...bucket.objects.keys()],
    [hour + 60_000, hour + 31 * 60_000, NOW - 10 * 86_400_000].map(
      (at) => `plow/cameras/nl511_7/${at}.jpg`,
    ),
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
