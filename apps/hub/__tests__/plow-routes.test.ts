import assert from "node:assert/strict";
import test from "node:test";
import type { PdsSession } from "@harrhy/atproto";
import { PLOW_API_ENDPOINTS, PLOW_INTERNAL_API } from "../src/plow/api-docs.ts";
import { plowRoutes } from "../src/plow/routes.ts";
import { plowLegacyRedirect, resolveHostTarget } from "../src/env.ts";
import { ROADS_CREDIT } from "../src/plow/roads.ts";
import { frameKey } from "../src/plow/cameras.ts";
import { parseImportList, resolveCoverageWindow } from "../src/routers/plow.ts";
import { JACK, NOW, setup } from "./plow-fixture.ts";
import { property, type Rng } from "./random.ts";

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

  // Every /api route is either documented or deliberately internal.
  const documented = new Set(PLOW_API_ENDPOINTS.map((e) => e.path));
  for (const { pattern } of Object.values(plowRoutes)) {
    const path = pattern.source;
    if (path.startsWith("/api/") && !PLOW_INTERNAL_API.includes(path))
      assert.ok(documented.has(path), `${path} is missing from api-docs.ts`);
  }
  assert.doesNotMatch(html, /\/ws|\/api\/search/);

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
  // A signed-out form POST must come back to the manage page (a GET), not
  // to /manage/action, which has no GET route.
  const post = await anon.fetch("/manage/action", {
    method: "POST",
    body: new URLSearchParams({ intent: "import" }),
  });
  assert.equal(post.status, 303);
  const next = new URL(
    new URL(post.headers.get("Location")!).searchParams.get("next")!,
  );
  assert.equal(next.pathname, "/manage");
  assert.match(next.searchParams.get("error")!, /signed out/);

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

// ── Randomized requests ─────────────────────────────────────────────────

const SEGMENTS = [
  "nl511%3A7",
  "ntv%3Adowntown",
  "nope",
  "%",
  "%E0%A4%A",
  "%2F..%2F",
  "..",
  "a%00b",
  "%F0%9F%98%80",
];
const segment = (r: Rng) =>
  r.bool(0.7) ? r.pick(SEGMENTS) : encodeURIComponent(r.string());

function randomPath(r: Rng): string {
  return r.pick([
    () =>
      r
        .pick(Object.values(plowRoutes))
        .pattern.source.replace(/[:*]\w+/g, () => segment(r)),
    () => `/api/cameras/${segment(r)}${r.pick(["", "/stream", "/"])}`,
    () => `/cameras/${segment(r)}/live.jpg`,
    () =>
      `/camera-frames/${r.bool() ? frameKey(`nl511:${r.int(1, 9)}`, r.int(0, 4e12)) : `plow/cameras/${segment(r)}/${segment(r)}`}`,
    () => `/api/${segment(r)}`,
    () => `/${segment(r)}/${segment(r)}`,
  ])();
}

const QUERY_VALUES = [
  "",
  "0",
  "-1",
  "1",
  "24",
  "999",
  "1e400",
  "NaN",
  "Infinity",
  "2026-12-22T10:00:00Z",
  "1797897548000",
  "-52.72,47.55,-52.7,47.57",
  "1,2,3",
  "st_johns,cbs",
  "6819",
  "water street",
  "ab",
  "x".repeat(200),
  "%",
  "on",
  "check_email",
];
function randomQuery(r: Rng): string {
  const params = new URLSearchParams();
  const keys = [
    "hours",
    "since",
    "until",
    "bbox",
    "source",
    "vehicle",
    "limit",
    "q",
    "token",
    "signup",
    "notice",
    "error",
  ];
  for (let i = r.int(0, 4); i > 0; i--)
    params.append(
      r.pick(keys),
      r.bool(0.8) ? r.pick(QUERY_VALUES) : r.string(),
    );
  const q = params.toString();
  return q ? `?${q}` : r.pick(["", "?", "?&&", "?=", "?%"]);
}

/** Header values are bytes; HTTP clients can't send wider characters. */
const headerText = (r: Rng) => r.string(16, 'abcXYZ019 -_:/.,;="*W\\');

function randomInit(r: Rng): RequestInit {
  const method = r.pick([
    "GET",
    "GET",
    "GET",
    "HEAD",
    "POST",
    "POST",
    "OPTIONS",
    "PUT",
    "DELETE",
  ]);
  const headers = new Headers();
  if (r.bool())
    headers.set(
      "Accept",
      r.pick([
        "text/html",
        "application/json",
        "*/*",
        "application/json, text/event-stream",
        headerText(r),
      ]),
    );
  if (r.bool(0.3))
    headers.set(
      "If-None-Match",
      r.pick(["*", '"abc"', 'W/"abc"', headerText(r)]),
    );
  if (r.bool(0.1)) headers.set("Upgrade", "websocket");
  if (r.bool(0.2))
    headers.set("X-Forwarded-For", r.pick(["1.2.3.4", headerText(r)]));
  let body: BodyInit | undefined;
  if (method !== "GET" && method !== "HEAD" && r.bool(0.8)) {
    const type = r.pick([
      "application/x-www-form-urlencoded",
      "multipart/form-data; boundary=x",
      "application/json",
      "text/plain",
      null,
    ]);
    if (type) headers.set("Content-Type", type);
    body = r.pick([
      () =>
        new URLSearchParams({
          email: r.pick(["fan@example.com", r.string()]),
          website: r.pick(["", "spam"]),
          intent: r.pick(["send", "import", "grant", r.string()]),
          list: r.string(),
          token: r.string(20),
        }).toString(),
      () =>
        JSON.stringify(
          r.junk(["jsonrpc", "id", "method", "params", "name", "arguments"]),
        ),
      () => r.string(60),
    ])();
  }
  return { method, headers, body };
}

const isPublicApi = (pathname: string) =>
  /^\/api(\/|$)|^\/cameras\/|^\/camera-frames\//.test(pathname);

test("hundreds of random requests never 500, keep CORS on the API, and serve parseable JSON", async () => {
  const anon = await setup();
  const manager = await setup({ did: JACK, handle: "jack.test" } as PdsSession);
  await property(600, async (r) => {
    const { fetch } = r.bool(0.8) ? anon : manager;
    const path = randomPath(r) + randomQuery(r);
    const init = randomInit(r);
    const res = await fetch(path, init).catch((err: Error) => {
      throw new Error(`${init.method} ${path} threw: ${err.message}`);
    });
    // Judge by the path the server sees, after `..` segments are resolved.
    const { pathname } = new URL(`https://plow.example${path}`);
    const what = `${init.method} ${path} -> ${res.status}`;
    assert.ok(res.status < 500 || [502, 503].includes(res.status), what);
    if (isPublicApi(pathname))
      assert.equal(res.headers.get("Access-Control-Allow-Origin"), "*", what);
    const type = res.headers.get("Content-Type") ?? "";
    if (
      init.method === "GET" &&
      res.status === 200 &&
      pathname.startsWith("/api/")
    )
      assert.match(type, /application\/json/, what);
    if (/json/.test(type) && init.method !== "HEAD" && res.status !== 304)
      JSON.parse(await res.text());
  });
  for (const key of [...anon.frameReads, ...manager.frameReads])
    assert.match(
      key,
      /^plow\/cameras\/[\w-]+\/\d{4}-\d{2}-\d{2}\/\d{6}\.jpg$/,
      "only well-formed archive keys reach R2",
    );
});

test("every ETag revalidates to 304, strong or weak, alone or in a list", async () => {
  const { fetch } = await setup();
  const paths = [
    "/api/vehicles",
    "/api/sources",
    "/api/cameras",
    "/api/cameras/nl511%3A7",
    "/api/sightings",
    "/api/roads",
    "/api/coverage?hours=6",
  ];
  await property(150, async (r) => {
    const path = r.pick(paths);
    const first = await fetch(path);
    assert.equal(first.status, 200, path);
    const etag = first.headers.get("ETag");
    assert.match(etag ?? "", /^"[0-9a-f]+"$/, path);
    const matching = r.pick([
      etag!,
      `W/${etag}`,
      `"stale", ${etag}`,
      `W/"x", W/${etag}`,
      "*",
    ]);
    const again = await fetch(path, { headers: { "If-None-Match": matching } });
    assert.equal(again.status, 304, `${path} If-None-Match: ${matching}`);
    assert.equal(again.headers.get("ETag"), etag);
    assert.equal(again.headers.get("Access-Control-Allow-Origin"), "*");
    assert.equal(await again.text(), "");
    const other = await fetch(path, {
      headers: { "If-None-Match": `"${r.string(8, "0123456789abcdef")}"` },
    });
    assert.equal(other.status, 200, "a different tag gets the body");
  });
});
