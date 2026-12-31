import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import test from "node:test";
import type { PdsSession } from "@harrhy/atproto";
import { createNodeSqlStorage } from "@harrhy/orbit";
import { createListsOutboxMailer } from "../src/shared/nightmail.ts";
import { resetRateLimits } from "../src/shared/rate-limit.ts";
import { createFoodStore } from "../src/orbs/food/store.ts";
import { createListsStore } from "../src/orbs/lists/store.ts";
import { PLOW_API_ENDPOINTS, PLOW_INTERNAL_API } from "../src/plow/api-docs.ts";
import { plowRoutes } from "../src/plow/routes.ts";
import type { HubEnv } from "../src/env.ts";
import { plowLegacyRedirect, resolveHostTarget } from "../src/host-routing.ts";
import { ROADS_CREDIT } from "../src/orbs/roads/client.ts";
import { frameKey } from "../src/orbs/cameras/client.ts";
import { createPublicApiRouter } from "../src/routers/api.tsx";
import {
  handlePlowRequest,
  resolveCoverageWindow,
} from "../src/routers/plow/index.ts";
import { JACK, NOW, setup } from "./plow-fixture.ts";
import { property, type Rng } from "./random.ts";

test("plow host routing covers the production and local hostnames", () => {
  for (const host of ["plow.harrhy.xyz", "plow.localhost"]) {
    assert.deepEqual(resolveHostTarget(new URL(`https://${host}/`)), {
      app: "plow",
    });
  }
  for (const host of ["api.harrhy.xyz", "api.localhost"]) {
    assert.deepEqual(resolveHostTarget(new URL(`https://${host}/`)), {
      app: "api",
    });
  }
});

test("api.harrhy.xyz serves consolidated REST resources with pagination, uniform errors, custom UA enforcement, and per-domain /notify", async () => {
  const { client } = await setup();
  const listsStore = await createListsStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    {
      operatorDid: JACK,
      mailer: createListsOutboxMailer(),
    },
  );
  const apiRouter = createPublicApiRouter({
    plows: client,
    cameras: client,
    roads: client,
    streets: client,
    weather: client,
    transit: client,
    closures: client,
    lists: listsStore,
    listsOrigin: "https://lists.harrhy.xyz",
    operatorDid: JACK,
    now: () => NOW,
  });
  const BROWSER_UA =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
  const CUSTOM_UA = "nl-civic-bot/1.0 (dev@example.com)";
  const apiFetch = (path: string, init?: RequestInit) =>
    apiRouter.fetch(new Request(new URL(path, "https://api.harrhy.xyz"), init));

  // Browsers can read HTML docs
  const htmlRes = await apiFetch("/", {
    headers: { Accept: "text/html", "User-Agent": BROWSER_UA },
  });
  assert.equal(htmlRes.status, 200);
  const html = await htmlRes.text();
  assert.match(html, /api\.harrhy\.xyz/);
  assert.match(html, /data-nav-domain="cameras"/);
  assert.match(html, /data-domain-section="cameras"/);
  assert.match(html, /data-notify-domain="cameras"/);
  assert.match(html, /apps\/hub\/src\/orbs\/cameras\/client\.ts/);
  assert.match(html, /id="api-notify-dialog"/);
  assert.match(html, /scripts only:/);
  assert.match(html, /<code>\/plows\/trails<\/code>/);
  assert.doesNotMatch(html, /<code>\/power\/outages<\/code>/);
  assert.doesNotMatch(html, /\/power\/outages\/history/);

  // Scripts get JSON catalog grouped by domain
  const catalog = (await (await apiFetch("/")).json()) as {
    name: string;
    domains: Record<string, Record<string, string>>;
  };
  assert.equal(catalog.name, "api.harrhy.xyz");
  assert.equal(catalog.domains.plows["plow-trails"], "/plows/trails");
  assert.equal(catalog.domains.power, undefined);

  // /llms.txt is readable by browsers
  const llms = await (
    await apiFetch("/llms.txt", { headers: { "User-Agent": BROWSER_UA } })
  ).text();
  assert.match(llms, /# api\.harrhy\.xyz/);
  assert.match(llms, /GET \/plows\/trails\./);

  // Missing, generic, and browser UAs return 403 with uniform error envelope
  for (const badUa of [
    null,
    "",
    "curl/8.7.1",
    "python-requests/2.32.0",
    BROWSER_UA,
  ]) {
    const headers: Record<string, string> =
      badUa === null ? {} : { "User-Agent": badUa };
    const res = await apiFetch("/cameras", { headers });
    assert.equal(res.status, 403, `UA=${String(badUa)} should be blocked`);
    const body = (await res.json()) as {
      error: { code: string; message: string; target?: string };
    };
    assert.equal(body.error.code, "UserAgentRequired");
    assert.equal(body.error.target, "User-Agent");
  }

  // Cursor pagination works across collections (e.g. /plows/sources?limit=2)
  const page1Res = await apiFetch("/plows/sources?limit=2", {
    headers: { "User-Agent": CUSTOM_UA },
  });
  assert.equal(page1Res.status, 200);
  const page1 = (await page1Res.json()) as {
    count: number;
    total: number;
    nextLink: string | null;
    value: Array<{ id: string }>;
  };
  assert.equal(page1.count, 2);
  assert.ok(page1.total > 2);
  assert.ok(page1.nextLink);
  const page2Res = await apiFetch(page1.nextLink!, {
    headers: { "User-Agent": CUSTOM_UA },
  });
  assert.equal(page2Res.status, 200);
  const page2 = (await page2Res.json()) as {
    count: number;
    value: Array<{ id: string }>;
  };
  assert.ok(page2.count > 0);
  assert.notEqual(page1.value[0]!.id, page2.value[0]!.id);

  // Bad pagination parameters return 400 InvalidParameter with target
  const badLimit = await apiFetch("/plows/sources?limit=0", {
    headers: { "User-Agent": CUSTOM_UA },
  });
  assert.equal(badLimit.status, 400);
  assert.equal(
    ((await badLimit.json()) as { error: { code: string; target: string } })
      .error.target,
    "limit",
  );

  // Power outages and NTV cameras are intentionally excluded from public api.harrhy.xyz
  const powerRes = await apiFetch("/power/outages", {
    headers: { "User-Agent": CUSTOM_UA },
  });
  assert.equal(powerRes.status, 404);

  const camsRes = (await (
    await apiFetch("/cameras", { headers: { "User-Agent": CUSTOM_UA } })
  ).json()) as { value: Array<{ provider: string }> };
  assert.ok(camsRes.value.every((c) => c.provider !== "ntv"));

  // Consolidated /closures supports active and ?days=30 history
  const closuresActive = (await (
    await apiFetch("/closures", { headers: { "User-Agent": CUSTOM_UA } })
  ).json()) as { mode: string };
  assert.equal(closuresActive.mode, "active");
  const closuresHist = (await (
    await apiFetch("/closures?days=30", {
      headers: { "User-Agent": CUSTOM_UA },
    })
  ).json()) as { mode: string; days: number; value: unknown[] };
  assert.equal(closuresHist.mode, "history");
  assert.equal(closuresHist.days, 30);

  // Consolidated /streets enriches each feature with last_passed_at
  const streetsBody = (await (
    await apiFetch("/streets?limit=5", { headers: { "User-Agent": CUSTOM_UA } })
  ).json()) as {
    type: string;
    features: Array<{ properties: { last_passed_at: number | null } }>;
  };
  assert.equal(streetsBody.type, "FeatureCollection");
  assert.ok(streetsBody.features.length > 0);
  assert.ok("last_passed_at" in streetsBody.features[0]!.properties);

  // Consolidated /transit/routes?days=1 includes lateness
  const transitRoutes = (await (
    await apiFetch("/transit/routes?days=1", {
      headers: { "User-Agent": CUSTOM_UA },
    })
  ).json()) as { type: string; lateness?: { polls: unknown[] } };
  assert.equal(transitRoutes.type, "FeatureCollection");
  assert.ok(transitRoutes.lateness);

  // Cameras: /cameras/:id returns metadata + coverage, /cameras/:id/frames returns paginated frames
  const camsBody = (await (
    await apiFetch("/cameras", { headers: { "User-Agent": CUSTOM_UA } })
  ).json()) as { value: Array<{ id: string }> };
  assert.ok(camsBody.value.length > 0);
  const firstCamId = camsBody.value[0]!.id;
  const camDetail = (await (
    await apiFetch(`/cameras/${encodeURIComponent(firstCamId)}`, {
      headers: { "User-Agent": CUSTOM_UA },
    })
  ).json()) as { id: string; coverage: { total_frames: number } };
  assert.equal(camDetail.id, firstCamId);
  assert.ok(camDetail.coverage.total_frames >= 0);

  const framesBody = (await (
    await apiFetch(`/cameras/${encodeURIComponent(firstCamId)}/frames`, {
      headers: { "User-Agent": CUSTOM_UA },
    })
  ).json()) as { value: Array<{ url: string }> };
  assert.ok(framesBody.value.length > 0);
  assert.match(framesBody.value[0]!.url, /^\/cameras\/frames\//);
  assert.equal(
    (
      await apiFetch(framesBody.value[0]!.url, {
        headers: { "User-Agent": CUSTOM_UA },
      })
    ).status,
    200,
  );

  // Removed sub-routes return 404
  for (const gone of [
    "/power/outages/history",
    "/closures/schools",
    "/transit/lateness",
    "/streets/passes",
    "/search?q=water",
  ]) {
    assert.equal(
      (await apiFetch(gone, { headers: { "User-Agent": CUSTOM_UA } })).status,
      404,
      `${gone} should be 404`,
    );
  }

  // POST /notify lazily creates a per-domain list in ListsOrb
  const notifyRes = await apiFetch("/notify", {
    method: "POST",
    headers: { "Content-Type": "application/json", "User-Agent": BROWSER_UA },
    body: JSON.stringify({
      domain: "cameras",
      email: "cam-user@example.com",
      project: "NL webcam bot",
    }),
  });
  assert.equal(notifyRes.status, 200);
  assert.ok(listsStore.getList("api-cameras"));
  assert.equal(listsStore.getList("api-roads"), null);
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

test("/manage requires a session and plow access, renders studio workbench, and runs audited actions", async () => {
  const anon = await setup(null);
  const redirect = await anon.fetch("/manage");
  assert.equal(redirect.status, 303);
  assert.match(redirect.headers.get("Location")!, /auth\.example\/bounce/);
  // A signed-out form POST must come back to the manage page (a GET), not
  // to /manage/action, which has no GET route.
  const post = await anon.fetch("/manage/action", {
    method: "POST",
    body: new URLSearchParams({ intent: "grant" }),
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
  const managePage = await fetch("/manage");
  assert.equal(managePage.status, 200);
  const manageHtml = await managePage.text();
  assert.match(manageHtml, /\/assets\/harbour-client\.js/);
  assert.match(manageHtml, /Where the Plow/);
  assert.match(manageHtml, /View Map ↗/);
  assert.match(manageHtml, /jack\.test/);
  assert.match(manageHtml, /https:\/\/lists\.harrhy\.xyz\/manage\?list=plow/);
  assert.doesNotMatch(manageHtml, /Import the legacy where-the-plow/);

  const helperDid = "did:plc:helper123";
  const grantRes = await fetch("/manage/action", {
    method: "POST",
    body: new URLSearchParams({
      intent: "grant",
      did: helperDid,
      relation: "manage_subscribers",
    }),
  });
  assert.equal(grantRes.status, 303);
  assert.equal(flash(grantRes, "notice"), "Access granted");
  assert.equal(store.capabilities(helperDid).manageSubscribers, true);

  const accessHtml = await (await fetch("/manage?tab=access")).text();
  assert.match(accessHtml, /did:plc:helper123/);
  assert.match(accessHtml, /Manage subscribers/);

  const revokeRes = await fetch("/manage/action", {
    method: "POST",
    body: new URLSearchParams({
      intent: "revoke",
      did: helperDid,
      relation: "manage_subscribers",
    }),
  });
  assert.equal(revokeRes.status, 303);
  assert.equal(flash(revokeRes, "notice"), "Access revoked");
  assert.equal(store.capabilities(helperDid).manageSubscribers, false);

  const auditHtml = await (await fetch("/manage?tab=audit")).text();
  assert.match(auditHtml, /Granted access role/);
  assert.match(auditHtml, /Revoked access role/);
});

test("ListsOrb delegation: /signup fans out selected lists, /confirm and /unsubscribe support ListsOrb and legacy PlowOrb fallback, and /manage shows live counts", async () => {
  const listsOutbox = createListsOutboxMailer(() => NOW);
  const lists = await createListsStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    {
      operatorDid: JACK,
      mailer: listsOutbox,
      now: () => NOW,
    },
  );
  const listsOrigin = "https://lists.example";

  const {
    fetch,
    store,
    mailer: legacyMailer,
  } = await setup({ did: JACK, handle: "jack.test" } as PdsSession, undefined, {
    lists,
    listsOrigin,
  });

  // Bot honeypot drops without touching ListsOrb
  const bot = await fetch(
    "/signup",
    form({ email: "bot@example.com", website: "spam.biz" }),
  );
  assert.deepEqual(await bot.json(), { status: "check_email" });
  assert.equal(listsOutbox.messages.length, 0);

  // Invalid email returns 400
  assert.equal(
    (await fetch("/signup", form({ email: "not-an-email" }))).status,
    400,
  );

  // Valid signup with wants_projects + wants_siliconharbour subscribes to plow, projects, siliconharbour
  const signupRes = await fetch(
    "/signup",
    form({
      email: "  Snow.Watcher@Example.com ",
      name: "Snow Watcher",
      wants_projects: "on",
      wants_siliconharbour: "on",
      note: "Signal Hill please",
    }),
  );
  assert.equal(signupRes.status, 200);
  assert.deepEqual(await signupRes.json(), { status: "check_email" });
  assert.equal(listsOutbox.messages.length, 3);
  assert.equal(
    legacyMailer.messages.length,
    0,
    "legacy PlowOrb is not used for new signups",
  );

  const plowMail = listsOutbox.messages[0]!;
  assert.match(plowMail.body, /https:\/\/lists\.example\/confirm\?token=/);
  const listsConfirmToken =
    /https:\/\/lists\.example\/confirm\?token=([\w-]+)/.exec(
      plowMail.body,
    )![1]!;
  const listsUnsubToken =
    /https:\/\/lists\.example\/unsubscribe\?token=([\w-]+)/.exec(
      plowMail.body,
    )![1]!;

  assert.equal(lists.getList("plow")!.counts.pending, 1);
  assert.equal(lists.getList("projects")!.counts.pending, 1);
  assert.equal(lists.getList("siliconharbour")!.counts.pending, 1);
  const snapBefore = lists.manageSnapshot(JACK, "plow");
  assert.equal(
    snapBefore.subscriptions[0]!.consent_source,
    "Double opt-in signup on plow.harrhy.xyz",
  );
  assert.equal(snapBefore.subscriptions[0]!.note, "Signal Hill please");

  // Confirming via Plow's GET /confirm delegates to ListsOrb
  const confirmRes = await fetch(`/confirm?token=${listsConfirmToken}`);
  assert.equal(confirmRes.status, 200);
  assert.match(await confirmRes.text(), /on the list/);
  assert.equal(lists.getList("plow")!.counts.confirmed, 1);

  // /manage shows live ListsOrb confirmed count and link to listsOrigin/manage?list=plow
  const manageHtml = await (await fetch("/manage?tab=mailing-list")).text();
  assert.match(manageHtml, /https:\/\/lists\.example\/manage\?list=plow/);
  assert.match(manageHtml, /1 confirmed/);

  // GET /unsubscribe shows button without unsubscribing yet; POST /unsubscribe delegates to ListsOrb
  const unsubGet = await fetch(`/unsubscribe?token=${listsUnsubToken}`);
  assert.equal(unsubGet.status, 200);
  assert.match(await unsubGet.text(), /Where the Plow/);
  assert.equal(lists.getList("plow")!.counts.confirmed, 1);

  const unsubPost = await fetch("/unsubscribe", {
    method: "POST",
    body: new URLSearchParams({ token: listsUnsubToken }),
  });
  assert.equal(unsubPost.status, 200);
  assert.match(await unsubPost.text(), /Unsubscribed/);
  assert.equal(lists.getList("plow")!.counts.confirmed, 0);
  assert.equal(lists.getList("plow")!.counts.unsubscribed, 1);

  // Pre-cutover legacy PlowOrb tokens still confirm and unsubscribe cleanly via fallback
  await store.subscribe(
    { email: "legacy-token@example.com" },
    { mailer: legacyMailer, origin: "https://plow.example", now: () => NOW },
  );
  const legacyBody = legacyMailer.messages.at(-1)!.body;
  const legacyConfirmToken =
    /https:\/\/plow\.example\/confirm\?token=([\w-]+)/.exec(legacyBody)![1]!;
  const legacyUnsubToken =
    /https:\/\/plow\.example\/unsubscribe\?token=([\w-]+)/.exec(
      legacyBody,
    )![1]!;

  const legacyConfirmRes = await fetch(`/confirm?token=${legacyConfirmToken}`);
  assert.equal(legacyConfirmRes.status, 200);
  assert.match(await legacyConfirmRes.text(), /on the list/);

  const legacyUnsubRes = await fetch("/unsubscribe", {
    method: "POST",
    body: new URLSearchParams({ token: legacyUnsubToken }),
  });
  assert.equal(legacyUnsubRes.status, 200);
  assert.match(await legacyUnsubRes.text(), /Unsubscribed/);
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
  "1.5",
  "-3.7",
  "24",
  "999",
  "1e400",
  "67553994410557440000",
  "99999999999999999999",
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
  /^\/api(\/|$)|^\/mcp$|^\/cameras\/|^\/camera-frames\//.test(pathname);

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
    "/api/cameras/nl511%3A7/coverage",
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

test("handlePlowRequest validates WebSocket Origin against resolved public HTTPS URL behind reverse proxy", async () => {
  let liveUpgrades = 0;
  const stub = {
    fetch: async () => {
      liveUpgrades += 1;
      return new Response("ws-accepted", { status: 200 });
    },
  };
  const env = {
    ORBIT_SESSION_SECRET: "plow-ws-csrf-secret-key-32bytes!",
    PLOW_ORBS: {
      idFromName: () => "singleton",
      get: () => stub,
      getByName: () => stub,
    },
  } as unknown as HubEnv;

  // Same-origin signed-in WebSocket upgrade behind Caddy (`http://` internal URL + `X-Forwarded-Proto: https`) succeeds
  const sameOriginWs = await handlePlowRequest(
    new Request("http://plow.harrhy.xyz/ws", {
      method: "GET",
      headers: {
        Upgrade: "websocket",
        "X-Forwarded-Proto": "https",
        Origin: "https://plow.harrhy.xyz",
        Cookie: "__Host-harrhy_session=valid.token",
      },
    }),
    env,
  );
  assert.equal(sameOriginWs.status, 200);
  assert.equal(liveUpgrades, 1);

  // Cross-origin or sibling-subdomain WebSocket upgrade with session cookie is blocked (403)
  const crossOriginWs = await handlePlowRequest(
    new Request("http://plow.harrhy.xyz/ws", {
      method: "GET",
      headers: {
        Upgrade: "websocket",
        "X-Forwarded-Proto": "https",
        Origin: "https://4orm.harrhy.xyz",
        Cookie: "__Host-harrhy_session=valid.token",
      },
    }),
    env,
  );
  assert.equal(crossOriginWs.status, 403);
  assert.equal(liveUpgrades, 1);
});

test("api.harrhy.xyz POST /mcp allows public Code Mode calls and rejects invalid bearer tokens", async () => {
  const { client } = await setup();
  const apiRouter = createPublicApiRouter({
    plows: client,
    cameras: client,
    roads: client,
    streets: client,
    weather: client,
    transit: client,
    closures: client,
    resolveMcpAuth: async (req) => {
      if (req.headers.get("Authorization") === "Bearer bad-token") {
        throw new Error("simulated invalid token");
      }
      return { mode: "public" };
    },
  });

  const postMcp = async (
    payload: unknown,
    extraHeaders?: Record<string, string>,
  ) => {
    const res = await apiRouter.fetch(
      new Request("https://api.harrhy.xyz/mcp", {
        method: "POST",
        headers: {
          "User-Agent": "test-mcp-client/1.0 (+https://example.com)",
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          ...extraHeaders,
        },
        body: JSON.stringify(payload),
      }),
    );
    assert.equal(res.status, 200);
    const text = await res.text();
    const jsonLine = text.slice(text.indexOf("{"));
    return JSON.parse(jsonLine) as {
      result: { isError?: boolean; structuredContent: Record<string, unknown> };
    };
  };

  // OAuth protected resource discovery works without custom UA
  const oauthMetaRes = await apiRouter.fetch(
    new Request("https://api.harrhy.xyz/.well-known/oauth-protected-resource"),
  );
  assert.equal(oauthMetaRes.status, 200);
  const oauthMeta = (await oauthMetaRes.json()) as {
    resource: string;
    authorization_servers: string[];
  };
  assert.equal(oauthMeta.resource, "https://api.harrhy.xyz/mcp");
  assert.ok(oauthMeta.authorization_servers.length > 0);

  const listed = await postMcp({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/list",
    params: {},
  });
  const toolNames = (
    (listed.result as unknown as { tools: Array<{ name: string }> }).tools ?? []
  ).map((t) => t.name);
  assert.deepEqual(toolNames, ["search", "execute"]);

  const searchCall = {
    jsonrpc: "2.0",
    id: 2,
    method: "tools/call",
    params: { name: "search", arguments: { domain: "weather" } },
  };
  const rejected = await apiRouter.fetch(
    new Request("https://api.harrhy.xyz/mcp", {
      method: "POST",
      headers: {
        "User-Agent": "test-mcp-client/1.0 (+https://example.com)",
        "Content-Type": "application/json",
        Authorization: "Bearer bad-token",
      },
      body: JSON.stringify(searchCall),
    }),
  );
  assert.equal(rejected.status, 401);
  assert.match(rejected.headers.get("WWW-Authenticate") ?? "", /invalid_token/);
  const searchRes = await postMcp(searchCall);
  assert.equal(searchRes.result.isError, undefined);
  assert.equal(searchRes.result.structuredContent.auth_mode, "public");
  const weatherEndpoints = searchRes.result.structuredContent
    .endpoints as Array<{ path: string; domain: string }>;
  assert.equal(weatherEndpoints.length, 2);
  assert.equal(weatherEndpoints[0]?.path, "/weather");
  assert.match(
    String(searchRes.result.structuredContent.types),
    /interface WeatherForecastResponse/,
  );

  // Code Mode execute runs sandboxed JS calling api.get() and computing results
  const execRes = await postMcp({
    jsonrpc: "2.0",
    id: 3,
    method: "tools/call",
    params: {
      name: "execute",
      arguments: {
        code: `
          const sources = await api.get("/plows/sources");
          return { total: sources.total, first: sources.value[0]?.id ?? null };
        `,
      },
    },
  });
  assert.equal(execRes.result.isError, undefined);
  assert.equal(execRes.result.structuredContent.ok, true);
  const val = execRes.result.structuredContent.value as {
    total: number;
    first: string | null;
  };
  assert.ok(val.total > 0);
  assert.ok(typeof val.first === "string");

  // Disallowed paths are blocked inside execute
  const blockedRes = await postMcp({
    jsonrpc: "2.0",
    id: 4,
    method: "tools/call",
    params: {
      name: "execute",
      arguments: { code: 'return await api.get("/mcp");' },
    },
  });
  assert.equal(blockedRes.result.isError, true);

  const encodedBlockedRes = await postMcp({
    jsonrpc: "2.0",
    id: 5,
    method: "tools/call",
    params: {
      name: "execute",
      arguments: { code: 'return await api.get("/%6dcp");' },
    },
  });
  assert.equal(encodedBlockedRes.result.isError, true);

  const camEndpointsRes = await postMcp({
    jsonrpc: "2.0",
    id: 6,
    method: "tools/call",
    params: { name: "search", arguments: { domain: "cameras" } },
  });
  const camEndpoints = camEndpointsRes.result.structuredContent
    .endpoints as Array<{ id: string; binary: boolean }>;
  assert.equal(
    camEndpoints.find((e) => e.id === "camera-frame-bytes")?.binary,
    true,
  );
});

test("api.harrhy.xyz REST validation, LIKE escaping, 404 JSON envelope, and MCP per-IP rate-limit isolation", async () => {
  resetRateLimits();
  const { client } = await setup();
  const foodDb = new DatabaseSync(":memory:");
  const foodStore = await createFoodStore(createNodeSqlStorage(foodDb), {
    fetchFn: (async () =>
      new Response("<html><body></body></html>", {
        status: 200,
        headers: { "Content-Type": "text/html" },
      })) as typeof fetch,
    now: () => NOW,
  });

  try {
    const apiRouter = createPublicApiRouter({
      plows: client,
      cameras: client,
      roads: client,
      streets: client,
      weather: client,
      transit: client,
      closures: client,
      nlCivic: {
        events: async () => ({
          fetched_at: new Date(NOW).toISOString(),
          sources: [],
          events: [],
        }),
        tides: async () => ({
          credit: "CHS",
          fetched_at: new Date(NOW).toISOString(),
          stations: [],
        }),
        fuel: async () => ({
          credit: "PUB",
          fetched_at: new Date(NOW).toISOString(),
          effective_date: null,
          notice: null,
          media_release_url: null,
          products: [],
        }),
        council: async () => ({
          credit: "City of St. John's",
          fetched_at: new Date(NOW).toISOString(),
          meetings: [],
        }),
        foodInspections: (opts) => foodStore.list(opts),
      },
      now: () => NOW,
    });

    const CUSTOM_UA = "rest-audit-test/1.0 (+https://example.com)";
    const apiFetch = (path: string, extraHeaders?: Record<string, string>) =>
      apiRouter.fetch(
        new Request(new URL(path, "https://api.harrhy.xyz"), {
          headers: {
            "User-Agent": CUSTOM_UA,
            "CF-Connecting-IP": "198.51.100.5",
            ...extraHeaders,
          },
        }),
      );

    // 1. GET / sets Vary: Accept for both HTML and JSON
    const homeJson = await apiFetch("/");
    assert.equal(homeJson.headers.get("Vary"), "Accept");
    const homeHtml = await apiFetch("/", { Accept: "text/html" });
    assert.equal(homeHtml.headers.get("Vary"), "Accept");

    // 2. 400 InvalidParameter on partial/empty proximity params, bad trail timestamp, overflow & reversed council timestamps
    const badQueries = [
      "/plows/vehicles?lat=47.56",
      "/plows/vehicles?radius_km=5",
      "/plows/vehicles?lat=&lng=",
      "/plows/trails?since=bad",
      "/nl/council?since=9000000000000000",
      "/nl/council?since=2027-02-01T00:00:00Z&until=2027-01-01T00:00:00Z",
    ];
    for (const path of badQueries) {
      const res = await apiFetch(path);
      assert.equal(res.status, 400, `Expected 400 for ${path}`);
      const body = (await res.json()) as { error: { code: string } };
      assert.equal(
        body.error.code,
        "InvalidParameter",
        `Expected InvalidParameter for ${path}`,
      );
    }

    // 3. /nl/food-inspections with repeated %_ wildcards does not 502 (SQLite LIKE pattern too complex)
    const wildcardQ = encodeURIComponent("%_".repeat(100));
    const foodRes = await apiFetch(`/nl/food-inspections?q=${wildcardQ}`);
    assert.equal(foodRes.status, 200);
    const foodBody = (await foodRes.json()) as { value: unknown[] };
    assert.ok(Array.isArray(foodBody.value));

    // 4. Unknown route returns 404 JSON { error: { code: "NotFound" } }
    const notFoundRes = await apiFetch("/nope");
    assert.equal(notFoundRes.status, 404);
    assert.match(
      notFoundRes.headers.get("Content-Type") ?? "",
      /application\/json/,
    );
    const notFoundBody = (await notFoundRes.json()) as {
      error: { code: string };
    };
    assert.equal(notFoundBody.error.code, "NotFound");

    // 5. Per-IP isolation in api.harrhy.xyz/mcp api.get(): User A hitting 429 does not 429 User B
    resetRateLimits();
    const callMcpExec = async (ip: string, count: number) => {
      const res = await apiRouter.fetch(
        new Request("https://api.harrhy.xyz/mcp", {
          method: "POST",
          headers: {
            "User-Agent": CUSTOM_UA,
            "Content-Type": "application/json",
            Accept: "application/json, text/event-stream",
            "CF-Connecting-IP": ip,
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: {
              name: "execute",
              arguments: {
                code: `
                  for (let i = 0; i < ${count}; i++) {
                    await api.get("/plows/sources");
                  }
                  return { ok: true };
                `,
              },
            },
          }),
        }),
      );
      assert.equal(res.status, 200);
      const raw = await res.text();
      const jsonLine = raw.slice(raw.indexOf("{"));
      return JSON.parse(jsonLine) as {
        result: {
          isError?: boolean;
          structuredContent: {
            ok?: boolean;
            error?: { kind?: string; message?: string };
          };
        };
      };
    };

    // User A exhausts its 120 req/min api-data bucket via 6 x 20 api.get() calls
    for (let i = 0; i < 6; i++) {
      const r = await callMcpExec("203.0.113.10", 20);
      assert.equal(r.result.structuredContent.ok, true);
    }
    const userABlocked = await callMcpExec("203.0.113.10", 1);
    assert.equal(userABlocked.result.isError, true);
    assert.equal(userABlocked.result.structuredContent.error?.kind, "Http429");

    // User B on a different IP is unaffected
    const userBAllowed = await callMcpExec("203.0.113.20", 1);
    assert.equal(userBAllowed.result.isError, undefined);
    assert.equal(userBAllowed.result.structuredContent.ok, true);
  } finally {
    foodDb.close();
  }
});
