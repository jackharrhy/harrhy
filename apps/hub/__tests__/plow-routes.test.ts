import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { createNodeSqlStorage } from "@harrhy/orbit";
import type { PdsSession } from "@harrhy/atproto";
import { PLOW_API_ENDPOINTS } from "../src/plow/api-docs.ts";
import { plowRoutes } from "../src/plow/routes.ts";
import { plowLegacyRedirect, resolveHostTarget } from "../src/env.ts";
import { createOutboxMailer } from "../src/plow/nightmail.ts";
import type { PlowTrail } from "../src/plow/coverage.ts";
import { createPlowStore } from "../src/orbs/plow-store.ts";
import { createPlowCameraStore } from "../src/orbs/plow-camera-store.ts";
import { parseWinterRoads, ROADS_CREDIT } from "../src/plow/roads.ts";
import {
  createPlowRouter,
  parseImportList,
  resolveCoverageWindow,
  type PlowClient,
} from "../src/routers/plow.ts";

const JACK = "did:plc:jack";
const NOW = Date.UTC(2026, 11, 22, 12, 0, 0);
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

async function setup(
  session: PdsSession | null = null,
  fetchFn?: typeof fetch,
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
  const cameras = await createPlowCameraStore(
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
  const coverageCalls: string[] = [];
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
    recentSightings: async (limit) => cameras.recentSightings(limit),
    cameraStream: async (id) => {
      const feed = cameras.getCamera(id)?.feed_url;
      if (!feed) return null;
      const { resolveNtvStream } = await import("../src/plow/cameras.ts");
      return resolveNtvStream(feed, cameraUpstream);
    },
    readCameraFrame: async (key) => {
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
    },
  );
  const fetch = (path: string, init?: RequestInit) =>
    router.fetch(new Request(`https://plow.example${path}`, init));
  return { store, mailer, fetch, coverageCalls };
}

test("plow host routing covers the production and local hostnames", () => {
  for (const host of ["plow.harrhy.xyz", "plow.localhost"]) {
    assert.deepEqual(resolveHostTarget(new URL(`https://${host}/`)), {
      app: "plow",
    });
  }
});

test("the old plow.jackharrhy.dev host redirects to plow.harrhy.xyz", () => {
  const res = plowLegacyRedirect(
    new URL("https://plow.jackharrhy.dev/api/coverage?hours=6"),
  );
  assert.equal(res?.status, 308);
  assert.equal(
    res?.headers.get("location"),
    "https://plow.harrhy.xyz/api/coverage?hours=6",
  );
  assert.equal(plowLegacyRedirect(new URL("https://plow.harrhy.xyz/")), null);
});

test("GET /api serves docs to browsers, JSON to scripts, and documents every API route", async () => {
  const { fetch } = await setup();
  const page = await fetch("/api", { headers: { Accept: "text/html" } });
  assert.match(page.headers.get("content-type") ?? "", /text\/html/);
  const html = await page.text();
  assert.match(html, /No API contract/);
  const json = (await (await fetch("/api")).json()) as { notice: string };
  assert.match(json.notice, /change without notice/);

  // Every /api route must have an entry on the docs page.
  const documented = new Set(PLOW_API_ENDPOINTS.map((e) => e.path));
  for (const { pattern } of Object.values(plowRoutes)) {
    const path = pattern.source;
    if (path.startsWith("/api/"))
      assert.ok(documented.has(path), `${path} is missing from api-docs.ts`);
  }

  const llms = await (await fetch("/llms.txt")).text();
  assert.match(llms, /\/api\/cameras/);
  const docs = await fetch("/docs");
  assert.equal(docs.status, 301);
  assert.equal(docs.headers.get("Location"), "/api");
});

test("GET / renders the map shell with boot data and the client entry", async () => {
  const { fetch, store } = await setup();
  await store.ingestLive(
    "st_johns",
    [
      {
        vehicleId: "1",
        description: "Plow </script><script>alert(1)</script>",
        vehicleType: "SA PLOW TRUCK",
        lng: -52.7,
        lat: 47.5,
        bearing: 0,
        speed: null,
        observedAt: NOW,
      },
    ],
    NOW,
  );
  const res = await fetch("/");
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /id="plow-boot"/);
  assert.match(html, /\/assets\/plow-client\.js/);
  assert.doesNotMatch(
    html,
    /<\/script><script>alert/,
    "boot JSON escapes markup",
  );
  assert.match(html, /Corner Brook/);
});

test("GET /api/vehicles returns GeoJSON with ETag revalidation", async () => {
  const { fetch } = await setup();
  const first = await fetch("/api/vehicles");
  assert.equal(first.status, 200);
  assert.equal(first.headers.get("Access-Control-Allow-Origin"), "*");
  const body = (await first.json()) as { type: string };
  assert.equal(body.type, "FeatureCollection");
  const etag = first.headers.get("ETag")!;
  const again = await fetch("/api/vehicles", {
    headers: { "If-None-Match": etag },
  });
  assert.equal(again.status, 304);
});

test("GET /api/coverage validates windows, filters sources, and returns trails", async () => {
  const { fetch, coverageCalls } = await setup();
  assert.equal((await fetch("/api/coverage?hours=999")).status, 400);
  assert.equal((await fetch("/api/coverage?bbox=1,2,3")).status, 400);
  const res = await fetch("/api/coverage?hours=6&source=st_johns,cbs");
  assert.equal(res.status, 200);
  assert.deepEqual(coverageCalls.toSorted(), ["cbs", "st_johns"]);
  const fc = (await res.json()) as {
    features: { properties: { timestamps: number[] } }[];
  };
  assert.equal(fc.features.length, 1);
  assert.equal(fc.features[0]!.properties.timestamps.length, 2);
  assert.match(res.headers.get("Cache-Control")!, /max-age=60/);

  const window = resolveCoverageWindow(
    new URL("https://x/?since=1000&until=2000"),
    NOW,
  );
  assert.deepEqual(window, { since: 1000, until: 2000 });
});

const form = (fields: Record<string, string>) => ({
  method: "POST",
  headers: { Accept: "application/json" },
  body: new URLSearchParams(fields),
});

test("signup → confirm → unsubscribe works through public routes, honeypot drops bots", async () => {
  const { fetch, mailer } = await setup();
  const bot = await fetch(
    "/signup",
    form({ email: "bot@example.com", website: "spam.biz" }),
  );
  assert.deepEqual(await bot.json(), { status: "check_email" });
  assert.equal(mailer.messages.length, 0, "honeypot never sends mail");

  const res = await fetch(
    "/signup",
    form({ email: "fan@example.com", wants_projects: "on" }),
  );
  assert.deepEqual(await res.json(), { status: "check_email" });
  const doc = await fetch("/signup", {
    method: "POST",
    body: new URLSearchParams({ email: "doc@example.com" }),
  });
  assert.equal(doc.status, 303, "document submits redirect back to the map");
  assert.equal(doc.headers.get("Location"), "/?signup=check_email");
  const body = mailer.messages[0]!.body;
  const confirmUrl = /https:\/\/plow\.example\/confirm\?token=[\w-]+/.exec(
    body,
  )![0];
  const unsubscribeUrl =
    /https:\/\/plow\.example\/unsubscribe\?token=[\w-]+/.exec(body)![0];

  const confirmed = await fetch(
    new URL(confirmUrl).pathname + new URL(confirmUrl).search,
  );
  assert.equal(confirmed.status, 200);
  assert.match(await confirmed.text(), /on the list/);

  const page = await fetch(
    new URL(unsubscribeUrl).pathname + new URL(unsubscribeUrl).search,
  );
  assert.match(
    await page.text(),
    /method="post"/,
    "GET only shows a button (link scanners can't unsubscribe)",
  );
  const token = new URL(unsubscribeUrl).searchParams.get("token")!;
  const done = await fetch("/unsubscribe", {
    method: "POST",
    body: new URLSearchParams({ token }),
  });
  assert.match(await done.text(), /Unsubscribed/);
  assert.equal((await fetch("/confirm?token=short")).status, 400);
});

const flash = (res: Response, key: string) =>
  new URL(
    res.headers.get("Location")!,
    "https://plow.example",
  ).searchParams.get(key);

test("/manage requires a session and plow access, then runs audited actions", async () => {
  const anon = await setup(null);
  const redirect = await anon.fetch("/manage");
  assert.equal(redirect.status, 303);
  assert.match(redirect.headers.get("Location")!, /auth\.example\/bounce/);

  const stranger = await setup({
    did: "did:plc:x",
    handle: "x.test",
  } as PdsSession);
  assert.equal((await stranger.fetch("/manage")).status, 403);

  const { fetch, store } = await setup({
    did: JACK,
    handle: "jack.test",
  } as PdsSession);
  assert.equal((await fetch("/manage")).status, 200);
  const importRes = await fetch("/manage/action", {
    method: "POST",
    body: new URLSearchParams({
      intent: "import",
      source: "where-the-plow welcome form (2026)",
      list: "email,name,notify_projects\nlegacy@example.com,Legacy,1\n",
    }),
  });
  assert.equal(importRes.status, 303);
  assert.match(flash(importRes, "notice")!, /1 imported, 0 skipped/);

  const send = await fetch("/manage/action", {
    method: "POST",
    body: new URLSearchParams({ intent: "send", campaign_id: "missing" }),
  });
  assert.match(flash(send, "error")!, /Tick the box/);
  const snap = await store.manageSnapshot(JACK);
  assert.equal(snap.subscribers[0]!.subscriber_state, "confirmed");
});

test("parseImportList reads where-the-plow JSON exports and CSV", () => {
  assert.deepEqual(
    parseImportList(
      JSON.stringify([
        {
          email: "a@example.com",
          name: "A",
          notify_projects: true,
          created_at: "2026-02-22",
        },
      ]),
    ),
    [
      {
        email: "a@example.com",
        name: "A",
        wantsProjects: true,
        wantsSiliconharbour: false,
        note: null,
        signedUpAt: "2026-02-22",
      },
    ],
  );
  assert.throws(() => parseImportList("name\nbob"), /email column/);
  // `uv run python cli.py signups` CSV: quoted commas/newlines, Python booleans, `timestamp`.
  const csv = [
    "id,timestamp,name,email,notify_plow,notify_projects,notify_siliconharbour,note,ip,user_agent",
    '1,2026-02-22 10:00:00,"Doe, Jane",jane@example.com,True,True,False,"Plow my street,\nplease ""soon""",1.2.3.4,UA',
  ].join("\n");
  assert.deepEqual(parseImportList(csv), [
    {
      email: "jane@example.com",
      name: "Doe, Jane",
      wantsProjects: true,
      wantsSiliconharbour: false,
      note: 'Plow my street,\nplease "soon"',
      signedUpAt: "2026-02-22 10:00:00",
    },
  ]);
});

test("MCP exposes plows_near over the live board", async () => {
  const { fetch, store } = await setup();
  await store.ingestLive(
    "st_johns",
    [
      {
        vehicleId: "1",
        description: "Near",
        vehicleType: "SA PLOW TRUCK",
        lng: -52.71,
        lat: 47.56,
        bearing: 0,
        speed: null,
        observedAt: NOW,
      },
      {
        vehicleId: "2",
        description: "Far",
        vehicleType: "SA PLOW TRUCK",
        lng: -57.9,
        lat: 48.9,
        bearing: 0,
        speed: null,
        observedAt: NOW,
      },
    ],
    NOW,
  );
  const res = await fetch("/mcp", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name: "plows_near",
        arguments: { lat: 47.56, lng: -52.71, radius_km: 5 },
      },
    }),
  });
  const text = await res.text();
  assert.match(text, /Near/);
  assert.doesNotMatch(text, /Far/);
});

test("GET /replay serves the studio shell", async () => {
  const { fetch } = await setup();
  const res = await fetch("/replay?bbox=-52.72,47.55,-52.7,47.57");
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /Replay studio/);
  assert.match(html, /\/assets\/plow-replay-client\.js/);
  assert.match(html, /id="replay-canvas"/);
});

test("GET /api/coverage?vehicle= narrows to one vehicle's trail", async () => {
  const { fetch } = await setup();
  const one = (await (
    await fetch("/api/coverage?hours=2&source=st_johns&vehicle=6819")
  ).json()) as { features: unknown[] };
  assert.equal(one.features.length, 1);
  const none = (await (
    await fetch("/api/coverage?hours=2&source=st_johns&vehicle=nope")
  ).json()) as { features: unknown[] };
  assert.equal(none.features.length, 0);
});

test("GET /api/search proxies Nominatim within NL and validates input", async () => {
  const calls: string[] = [];
  const fakeFetch = (async (url: string | URL | Request) => {
    calls.push(String(url));
    return Response.json([
      {
        display_name:
          "Water Street, Downtown, St. John's, Newfoundland and Labrador, Canada",
        lat: "47.56",
        lon: "-52.71",
      },
      { display_name: "bad", lat: "x", lon: "y" },
    ]);
  }) as typeof fetch;
  const { fetch: get } = await setup(null, fakeFetch);
  assert.equal((await get("/api/search?q=ab")).status, 400);
  const res = await get("/api/search?q=water%20street");
  assert.equal(res.status, 200);
  const body = (await res.json()) as {
    results: { label: string; lat: number; lng: number }[];
  };
  assert.deepEqual(body.results, [
    { label: "Water Street, Downtown, St. John's", lat: 47.56, lng: -52.71 },
  ]);
  const upstream = new URL(calls[0]!);
  assert.equal(upstream.hostname, "nominatim.openstreetmap.org");
  assert.equal(upstream.searchParams.get("countrycodes"), "ca");
  assert.equal(upstream.searchParams.get("bounded"), "1");
});

test("live vehicles parked in a depot are tagged, and sources list their depots", async () => {
  const { fetch, store } = await setup();
  await store.ingestLive(
    "st_johns",
    [
      {
        vehicleId: "parked",
        description: "Parked",
        vehicleType: "SA PLOW TRUCK",
        lng: -52.7395,
        lat: 47.5473,
        bearing: 0,
        speed: null,
        observedAt: NOW,
      },
      {
        vehicleId: "out",
        description: "Out",
        vehicleType: "SA PLOW TRUCK",
        lng: -52.71,
        lat: 47.56,
        bearing: 0,
        speed: null,
        observedAt: NOW,
      },
    ],
    NOW,
  );
  const fc = (await (await fetch("/api/vehicles")).json()) as {
    features: { properties: { vehicle_id: string; depot: string | null } }[];
  };
  const byId = Object.fromEntries(
    fc.features.map((f) => [f.properties.vehicle_id, f.properties.depot]),
  );
  assert.deepEqual(byId, { out: null, parked: "Blackmarsh Rd depot" });
  const sources = (await (await fetch("/api/sources")).json()) as {
    sources: { id: string; depots: unknown[] }[];
  };
  assert.equal(
    sources.sources.find((s) => s.id === "st_johns")!.depots.length,
    3,
  );
});

test("camera API lists cameras, serves archived frames, and proxies live images", async () => {
  const { fetch } = await setup();
  const list = (await (await fetch("/api/cameras")).json()) as {
    credit: string;
    cameras: {
      id: string;
      live_image: string | null;
      stream: string | null;
      archived: boolean;
    }[];
  };
  assert.equal(list.credit, "Government of Newfoundland and Labrador");
  const fox = list.cameras.find((c) => c.id === "nl511:7")!;
  assert.equal(fox.live_image, "/cameras/nl511%3A7/live.jpg");
  assert.equal(fox.archived, true);
  assert.equal(
    list.cameras.find((c) => c.id === "ntv:downtown")!.stream,
    "/api/cameras/ntv%3Adowntown/stream",
  );

  const detail = (await (await fetch("/api/cameras/nl511%3A7")).json()) as {
    frames: { url: string }[];
  };
  assert.equal(detail.frames.length, 1);
  const frame = await fetch(detail.frames[0]!.url);
  assert.equal(frame.status, 200);
  assert.match(frame.headers.get("Cache-Control")!, /immutable/);
  assert.equal(frame.headers.get("Access-Control-Allow-Origin"), "*");
  assert.equal(
    (await fetch("/camera-frames/plow/cameras/../../secrets.jpg")).status,
    404,
  );

  const live = await fetch("/cameras/nl511%3A7/live.jpg");
  assert.equal(live.status, 200);
  assert.equal(live.headers.get("Content-Type"), "image/jpeg");
  assert.equal((await fetch("/cameras/nope/live.jpg")).status, 404);

  const stream = (await (
    await fetch("/api/cameras/ntv%3Adowntown/stream")
  ).json()) as { hls: string };
  assert.equal(stream.hls, "https://c.streamhoster.example/live/playlist.m3u8");
  assert.equal((await fetch("/api/cameras/missing")).status, 404);
});

test("GET /api/roads serves 511 winter conditions as GeoJSON", async () => {
  const { fetch } = await setup();
  const res = await fetch("/api/roads");
  assert.equal(res.status, 200);
  const body = (await res.json()) as {
    credit: string;
    features: { properties: { level: string; secondary: string[] } }[];
  };
  assert.equal(body.credit, ROADS_CREDIT);
  assert.equal(body.features[0]!.properties.level, "covered");
  assert.deepEqual(body.features[0]!.properties.secondary, ["Icy Patches"]);
  assert.equal(
    (await fetch("/api/road-events")).status,
    503,
    "no key, no events",
  );
});
