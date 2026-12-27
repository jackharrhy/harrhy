import assert from "node:assert/strict";
import test from "node:test";
import { Script } from "node:vm";
import { analyticsPlugin } from "../src/plugins/analytics/index.tsx";
import {
  TELEMETRY_BEACON_JS,
  clientAddress,
  computeDailyVisitorHash,
  extractGeoFields,
  extractRefererHost,
  parseUserAgent,
  type SiteAnalyticsSummary,
} from "../src/telemetry-enrichment.ts";

const plowRequest = (headers: Record<string, string>) =>
  new Request("https://plow.harrhy.xyz/vehicles", { headers });

test("clientAddress prefers Caddy's X-Forwarded-For over a client-sent CF-Connecting-IP", () => {
  const req = plowRequest;
  assert.equal(
    clientAddress(
      req({
        "X-Forwarded-For": "203.0.113.9, 10.0.0.1",
        "CF-Connecting-IP": "198.51.100.1",
      }),
    ),
    "203.0.113.9",
  );
  assert.equal(
    clientAddress(req({ "CF-Connecting-IP": "198.51.100.1" })),
    "198.51.100.1",
  );
  assert.equal(clientAddress(req({})), "");
});

test("telemetry enrichment rounds geo coords, classifies UA/bots, and hashes daily visitors without IP leakage", async () => {
  const cfReq = new Request("https://andrew.harrhy.xyz/about", {
    headers: {
      "CF-Connecting-IP": "198.51.100.42",
      "User-Agent":
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
      Referer: "https://bsky.app/profile/harrhy.xyz",
    },
  });
  Object.defineProperty(cfReq, "cf", {
    value: {
      country: "ca",
      city: "St. John's",
      colo: "yyt",
      latitude: "47.5615",
      longitude: "-52.7126",
    },
  });

  const geo = extractGeoFields(cfReq, false);
  assert.deepEqual(geo, {
    country: "CA",
    city: "St. John's",
    colo: "YYT",
    lat: 47.6,
    lng: -52.7,
  });

  const devGeo = extractGeoFields(
    new Request("http://andrew.localhost:4210/"),
    true,
  );
  assert.equal(devGeo.colo, "YYT");
  assert.equal(devGeo.country, "CA");

  const desktop = parseUserAgent(cfReq.headers.get("User-Agent"));
  assert.deepEqual(desktop, {
    browser: "Chrome",
    browserVersion: "131",
    os: "macOS",
    device: "desktop",
    isBot: false,
  });

  const bot = parseUserAgent("curl/8.7.1");
  assert.equal(bot.isBot, true);
  assert.equal(bot.device, "bot");

  assert.equal(extractRefererHost(cfReq, "andrew.harrhy.xyz"), "bsky.app");
  assert.equal(
    extractRefererHost(
      new Request("https://andrew.harrhy.xyz/a", {
        headers: { Referer: "https://andrew.harrhy.xyz/b" },
      }),
      "andrew.harrhy.xyz",
    ),
    "",
  );

  const hashA = await computeDailyVisitorHash(cfReq, "andrew", "secret-a");
  const hashA2 = await computeDailyVisitorHash(cfReq, "andrew", "secret-a");
  const hashLuke = await computeDailyVisitorHash(cfReq, "luke", "secret-a");
  assert.equal(hashA, hashA2);
  assert.notEqual(hashA, hashLuke);
  assert.equal(hashA.length, 16);
  assert.ok(!hashA.includes("198.51.100.7"));
});

test("TELEMETRY_BEACON_JS stays under 3.5 KB and parses cleanly", () => {
  const bytes = Buffer.byteLength(TELEMETRY_BEACON_JS, "utf8");
  assert.ok(
    bytes < 3584,
    `Expected beacon < 3584 bytes (3.5 KB), got ${bytes}`,
  );
  assert.doesNotThrow(() => new Script(TELEMETRY_BEACON_JS));
});

test("TeaCMS analytics plugin renders per-site KPIs and handles offline Telemetry gracefully", async () => {
  const tab = analyticsPlugin.cms?.tabs?.[0];
  assert.ok(tab, "analytics plugin registers overview tab");

  const sample: SiteAnalyticsSummary = {
    siteId: "andrew",
    days: 14,
    totals: {
      views: 42,
      uniqueVisitors: 19,
      errors: 1,
      avgDurationMs: 14.2,
      lcpAvgMs: 820,
      inpAvgMs: 36,
      clsAvg: 0.012,
    },
    series: [
      {
        ts: Date.now() - 86400_000,
        label: "12-01",
        views: 18,
        uniqueVisitors: 8,
        errors: 0,
      },
      {
        ts: Date.now(),
        label: "12-02",
        views: 24,
        uniqueVisitors: 11,
        errors: 1,
      },
    ],
    topPages: [{ path: "/about", views: 27, errors: 0, avgMs: 12 }],
    topReferrers: [{ host: "bsky.app", views: 14 }],
    topCountries: [{ country: "CA", views: 30 }],
    topBrowsers: [{ browser: "Safari", views: 20 }],
    topDevices: [{ device: "desktop", views: 28 }],
    topViewports: [{ bucket: "desktop", views: 16 }],
  };

  let fetchedDays = 0;
  const rendered = await tab.render({
    siteId: "andrew",
    siteIds: ["jack", "andrew", "luke"],
    session: {
      did: "did:plc:andrew",
      handle: "andrew.harrhy.xyz",
      pdsUrl: "https://pds.harrhy.xyz",
      accessJwt: "test-access",
      refreshJwt: "test-refresh",
      isLocal: true,
    },
    localDomain: "harrhy.xyz",
    sitePublicOrigin: "https://andrew.harrhy.xyz",
    authOrigin: "https://auth.harrhy.xyz",
    request: new Request(
      "https://cms.harrhy.xyz/andrew/plugins/analytics/overview?days=7",
    ),
    url: new URL(
      "https://cms.harrhy.xyz/andrew/plugins/analytics/overview?days=7",
    ),
    fetchSiteAnalytics: async (days) => {
      fetchedDays = days ?? 0;
      return sample;
    },
  });
  const html = await rendered.text();

  assert.equal(fetchedDays, 7);
  assert.match(html, /Site Analytics/);
  assert.match(html, /820ms/);
  assert.match(html, /\/about/);
  assert.match(html, /bsky\.app/);

  const offlineRendered = await tab.render({
    siteId: "luke",
    siteIds: ["jack", "andrew", "luke"],
    session: {
      did: "did:plc:luke",
      handle: "luke.harrhy.xyz",
      pdsUrl: "https://pds.harrhy.xyz",
      accessJwt: "test-access",
      refreshJwt: "test-refresh",
      isLocal: true,
    },
    localDomain: "harrhy.xyz",
    sitePublicOrigin: "https://luke.harrhy.xyz",
    authOrigin: "https://auth.harrhy.xyz",
    request: new Request(
      "https://cms.harrhy.xyz/luke/plugins/analytics/overview",
    ),
    url: new URL("https://cms.harrhy.xyz/luke/plugins/analytics/overview"),
    fetchSiteAnalytics: async () => null,
  });
  const offlineHtml = await offlineRendered.text();
  assert.match(offlineHtml, /Could not load analytics from Telemetry/);
});
