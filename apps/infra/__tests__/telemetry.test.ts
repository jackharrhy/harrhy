import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { jsx } from "remix/component/jsx-runtime";
import { createLogger } from "@harrhy/logger";
import { createOtlpShipper, recordToOtlpExport } from "@harrhy/logger/otlp";
import { OrbRuntime } from "@harrhy/orbit";
import { sealSession } from "@harrhy/atproto/session";
import {
  resolveSessionToken,
  sessionToken,
  verifyIngest,
  verifyOperator,
} from "../src/auth.ts";
import { buildFireTally, loadFireTally } from "../src/fire-tally.ts";
import { toAsn } from "../src/geo.ts";
import { EDGE_HOST } from "@harrhy/host";
import { createTelemetryMcpHandler } from "../src/mcp.ts";
import { checkInfraCsrfOrigin, createTelemetryRouter } from "../src/router.tsx";
import { createTelemetryStore, TelemetryOrb } from "../src/store.ts";
import { parseOtlpLogsPayload } from "../src/otlp.ts";
import { renderTelemetryHtml } from "../src/views/shell.tsx";
import { TelemetryFirewallView } from "../src/views/firewall.tsx";

test("parseOtlpLogsPayload decodes @harrhy/logger OTLP ExportLogsServiceRequest payloads", () => {
  const payload = recordToOtlpExport(
    {
      kind: "request",
      service: "hub",
      environment: "production",
      operation: "hub.teacms.save",
      outcome: "ok",
      trace_id: "0123456789abcdef0123456789abcdef",
      span_id: "0123456789abcdef",
      parent_span_id: "fedcba9876543210",
      request_id: "req-1",
      duration_ms: 14.5,
      "site.id": "jack",
      "actor.did": "did:plc:jack",
      "http.method": "GET",
      "http.route": "/jack/edit/home",
      "http.status": 200,
    },
    "ok",
  );

  const rows = parseOtlpLogsPayload(payload);
  assert.equal(rows.length, 1);
  const row = rows[0]!;
  assert.equal(row.service, "hub");
  assert.equal(row.environment, "production");
  assert.equal(row.operation, "hub.teacms.save");
  assert.equal(row.outcome, "ok");
  assert.equal(row.trace_id, "0123456789abcdef0123456789abcdef");
  assert.equal(row.span_id, "0123456789abcdef");
  assert.equal(row.parent_span_id, "fedcba9876543210");
  assert.equal(row.duration_ms, 14.5);
  assert.equal(row.site_id, "jack");
  assert.equal(row.actor_did, "did:plc:jack");
  assert.equal(row.http_status, 200);
  assert.equal(row.severity, "INFO");
});

test("TelemetryOrb store ingests OTLP wide events, queries traces, and flushes NDJSON batches to R2", async () => {
  const runtime = new OrbRuntime(new DatabaseSync(":memory:"), TelemetryOrb, {
    pollIntervalMs: 0,
    authorize: () => true,
  });
  const storedObjects = new Map<string, Uint8Array | string>();
  let scheduledAt: number | null = null;
  const store = createTelemetryStore(runtime, {
    bucket: {
      async put(key, value) {
        storedObjects.set(
          key,
          typeof value === "string"
            ? value
            : new Uint8Array(
                value instanceof ArrayBuffer
                  ? value
                  : value.buffer.slice(
                      value.byteOffset,
                      value.byteOffset + value.byteLength,
                    ),
              ),
        );
      },
    },
    scheduleAlarm: async (whenMs) => {
      scheduledAt = whenMs;
    },
  });

  const shipper = createOtlpShipper({
    url: "https://infra.harrhy.xyz/v1/logs",
    alsoWriteJson: false,
    fetchImpl: async (_url, init) => {
      const parsed = JSON.parse(String(init?.body ?? "{}")) as unknown;
      await store.ingestEvents(parseOtlpLogsPayload(parsed));
      return Response.json({ ok: true });
    },
  });

  const logger = createLogger({ service: "hub", sink: shipper.sink });
  const traceId = "abcdef0123456789abcdef0123456789";

  await logger
    .open("request", {
      trace_id: traceId,
      span_id: "1111111111111111",
      operation: "hub.cms.ws",
      "site.id": "andrew",
      "client.address": "198.51.100.7",
      "user_agent.original": "old-plow-script/1.0",
    })
    .run(async (reqLog) => {
      await reqLog
        .child("job", {
          trace_id: traceId,
          span_id: "2222222222222222",
          parent_span_id: "1111111111111111",
          operation: "orb.site.savePage",
          "site.id": "andrew",
        })
        .run(async (jobLog) => {
          jobLog.warn("atproto.sync_save_failed", {
            "error.message": "PDS offline",
          });
        });
    });

  await shipper.close();
  assert.ok(scheduledAt !== null);

  const statsBefore = await store.getStats();
  assert.equal(statsBefore.totalBuffered, 2);
  assert.equal(statsBefore.unarchivedCount, 2);
  assert.equal(statsBefore.degradedCount, 2);

  const traceDetail = await store.getTrace(traceId);
  assert.equal(traceDetail.spans.length, 2);
  assert.ok(traceDetail.spans.some((s) => s.operation === "orb.site.savePage"));
  assert.ok(traceDetail.breakdown.length >= 1);

  // 12-hex CLI trace prefix resolves the full 32-hex trace waterfall
  const prefixDetail = await store.getTrace(traceId.slice(0, 12));
  assert.equal(prefixDetail.traceId, traceId);
  assert.equal(prefixDetail.spans.length, 2);

  const degraded = await store.queryEvents({
    outcome: "degraded",
    siteId: "andrew",
  });
  assert.equal(degraded.length, 2);
  assert.ok(degraded.some((d) => d.operation === "orb.site.savePage"));
  assert.ok(degraded.some((d) => d.operation === "hub.cms.ws"));

  const flushed = await store.flushToR2();
  assert.equal(flushed.flushed, 2);
  assert.ok(flushed.key?.startsWith("logs/"));
  assert.equal(flushed.remainingUnarchived, 0);

  const rawArchive = storedObjects.get(flushed.key!);
  assert.ok(rawArchive);
  let ndjsonText: string;
  if (typeof rawArchive === "string") {
    ndjsonText = rawArchive;
  } else if (flushed.compressed) {
    const ds = new DecompressionStream("gzip");
    const writer = ds.writable.getWriter();
    await writer.write(rawArchive as Uint8Array<ArrayBuffer>);
    await writer.close();
    ndjsonText = await new Response(ds.readable).text();
  } else {
    ndjsonText = new TextDecoder().decode(rawArchive);
  }
  const lines = ndjsonText.trim().split("\n");
  assert.equal(lines.length, 2);
  // The caller's IP and user-agent stay in the hot store but never reach R2.
  assert.ok(!ndjsonText.includes("198.51.100.7"));
  assert.ok(!ndjsonText.includes("old-plow-script"));
  const hot = await store.queryEvents({ q: "198.51.100.7" });
  assert.equal(hot.length, 1);

  const statsAfter = await store.getStats();
  assert.equal(statsAfter.unarchivedCount, 0);
  assert.equal(statsAfter.archiveCount, 1);
  const archives = await store.listArchives();
  assert.equal(archives[0]?.event_count, 2);
});

test("TelemetryOrb tracks GoatCounter analytics rollups, Web Vitals, topology, BubbleUp, and Gear Shift policies", async () => {
  const runtime = new OrbRuntime(new DatabaseSync(":memory:"), TelemetryOrb, {
    pollIntervalMs: 0,
    authorize: () => true,
  });
  const pulsesReceived: unknown[] = [];
  const store = createTelemetryStore(runtime, {
    defaultGear: "cruise",
    getDatabaseSize: () => 128 * 1024,
    onPulses: (p) => pulsesReceived.push(...p),
  });

  const traceId = "1234567890abcdef1234567890abcdef";
  const now = Date.now();
  const payload = parseOtlpLogsPayload([
    {
      ts: now,
      service: "hub",
      environment: "production",
      "event.kind": "pageview",
      operation: "hub.site.page",
      outcome: "ok",
      trace_id: traceId,
      span_id: "aaaa1111bbbb2222",
      duration_ms: 18.4,
      "site.id": "andrew",
      "http.method": "GET",
      "http.route": "/film-music",
      "http.status": 200,
      "http.referer_host": "bsky.app",
      "geo.country": "CA",
      "geo.city": "St. John's",
      "geo.colo": "YYT",
      "geo.lat": 47.6,
      "geo.lng": -52.7,
      "ua.browser": "Firefox",
      "ua.os": "macOS",
      "ua.device": "desktop",
      "visitor.hash": "v-hash-1",
    },
    {
      ts: now + 5,
      service: "hub",
      environment: "production",
      "event.kind": "span",
      operation: "do.site.getViews",
      outcome: "ok",
      trace_id: traceId,
      span_id: "cccc3333dddd4444",
      parent_span_id: "aaaa1111bbbb2222",
      "peer.service": "do:SiteOrbObject",
      "span.kind": "client",
      duration_ms: 6.2,
      "site.id": "andrew",
    },
    {
      ts: now + 20,
      service: "hub",
      environment: "production",
      "event.kind": "pageview",
      operation: "hub.site.page",
      outcome: "ok",
      trace_id: "fedcba9876543210fedcba9876543210",
      span_id: "eeee5555ffff6666",
      duration_ms: 21,
      "site.id": "andrew",
      "http.method": "GET",
      "http.route": "/film-music",
      "http.status": 200,
      "geo.country": "CA",
      "geo.colo": "YYT",
      "ua.browser": "Firefox",
      "ua.device": "desktop",
      "visitor.hash": "v-hash-1", // same visitor today -> uniqueVisitors stays 1!
    },
    {
      ts: now + 50,
      service: "hub",
      environment: "production",
      "event.kind": "vitals",
      operation: "web.vitals",
      outcome: "ok",
      "site.id": "andrew",
      "http.route": "/film-music",
      "viewport.bucket": "desktop",
      "vitals.lcp_ms": 1120,
      "vitals.inp_ms": 42,
      "vitals.cls": 0.02,
    },
    {
      ts: now + 60,
      service: "hub",
      environment: "production",
      "event.kind": "pageview",
      operation: "hub.site.page",
      outcome: "error",
      duration_ms: 420,
      "site.id": "luke",
      "http.route": "/broken",
      "http.status": 500,
      "error.type": "TypeError",
      "geo.colo": "YYZ",
      is_bot: true, // bot traffic excluded from human analytics rollups!
    },
  ]);

  const ingested = await store.ingestEvents(payload);
  assert.equal(ingested.accepted, 5);
  assert.equal(ingested.policies.hub?.gear, "cruise");
  assert.equal(pulsesReceived.length, 1);

  const andrewAnalytics = await store.getAnalytics({
    siteId: "andrew",
    days: 7,
  });
  assert.equal(andrewAnalytics.totals.views, 2);
  assert.equal(andrewAnalytics.totals.uniqueVisitors, 1);
  assert.equal(andrewAnalytics.totals.lcpAvgMs, 1120);
  assert.equal(andrewAnalytics.totals.inpAvgMs, 42);
  assert.equal(andrewAnalytics.topPages[0]?.path, "/film-music");
  assert.equal(andrewAnalytics.topReferrers[0]?.host, "bsky.app");
  assert.equal(andrewAnalytics.topViewports[0]?.bucket, "desktop");

  // Bot pageview on luke must not inflate Luke's human views
  const lukeAnalytics = await store.getAnalytics({ siteId: "luke", days: 7 });
  assert.equal(lukeAnalytics.totals.views, 0);

  // Topology captures hub:andrew -> do:SiteOrbObject edge
  const topo = await store.getTopology();
  assert.ok(
    topo.nodes.some((n) => n.id === "do:SiteOrbObject" && n.tier === "orb"),
  );
  assert.ok(
    topo.edges.some(
      (e) => e.from === "hub:andrew" && e.to === "do:SiteOrbObject",
    ),
  );

  // Mini-BubbleUp flags /broken & TypeError as outliers
  const bubble = await store.getBubbleUp();
  assert.ok(
    bubble.some(
      (d) => d.field === "error_type" && d.items[0]?.value === "TypeError",
    ),
  );

  // Gear Shift policy mutation via Orb RPC
  const shifted = await store.setSourcePolicy({
    service: "hub",
    gear: "eco",
    sampleAssetRate: 0.02,
    slowMs: 300,
    autoBrake: false,
  });
  assert.equal(shifted.gear, "eco");
  assert.equal(shifted.version, 2);
  const budget = await store.getBudget();
  assert.equal(budget.databaseSizeBytes, 128 * 1024);
  assert.equal(budget.hotRetentionDays, 14);
  assert.equal(budget.policies[0]?.gear, "eco");
});

const sealed = (did: string) =>
  sealSession(
    {
      did,
      handle: "x",
      accessJwt: "",
      refreshJwt: "",
      pdsUrl: "",
      isLocal: true,
    },
    "s".repeat(32),
  );

test("ingest needs the shared token; people need an operator session", async () => {
  const url = "https://infra.harrhy.xyz/";
  const tokenReq = (token: string) =>
    new Request(url, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(verifyIngest(tokenReq("x"), {} as never), false);
  assert.equal(
    verifyIngest(tokenReq("wrong"), { TELEMETRY_TOKEN: "t" } as never),
    false,
  );
  assert.equal(
    verifyIngest(tokenReq("t"), { TELEMETRY_TOKEN: "t" } as never),
    true,
  );

  const env = {
    ORBIT_SESSION_SECRET: "s".repeat(32),
    ORBIT_HUB_OWNER_DID: "did:plc:owner",
  } as never;
  const cookie = async (did: string, name = "__Host-harrhy_session") =>
    new Request(url, {
      headers: {
        Cookie: `${name}=${encodeURIComponent(await sealed(did))}`,
      },
    });

  assert.deepEqual(await verifyOperator(new Request(url), env), {
    ok: false,
    reason: "signin",
  });
  assert.deepEqual(await verifyOperator(await cookie("did:plc:other"), env), {
    ok: false,
    reason: "forbidden",
  });
  assert.deepEqual(await verifyOperator(await cookie("did:plc:owner"), env), {
    ok: true,
  });
  // On HTTPS, non-__Host- `harrhy_session` is strictly rejected
  assert.deepEqual(
    await verifyOperator(await cookie("did:plc:owner", "harrhy_session"), env),
    { ok: false, reason: "signin" },
  );
  // On plain HTTP local dev, `harrhy_session` (`DEV_COOKIE_NAME`) works
  assert.deepEqual(
    await verifyOperator(
      new Request("http://infra.localhost:4200/", {
        headers: {
          Cookie: `harrhy_session=${encodeURIComponent(await sealed("did:plc:owner"))}`,
        },
      }),
      env,
    ),
    { ok: true },
  );
  // sessionToken reads ONLY __Host-harrhy_session on HTTPS
  assert.equal(
    sessionToken(
      new Request(url, {
        headers: {
          Cookie: "harrhy_session=dev-tok; __Host-harrhy_session=host-tok",
        },
      }),
    ),
    "host-tok",
  );
  assert.equal(
    sessionToken(
      new Request(url, {
        headers: { Cookie: "harrhy_session=dev-tok" },
      }),
    ),
    null,
  );
  // Malformed %-encoding in Cookie must not throw URIError 500; blank Bearer falls back cleanly
  assert.deepEqual(
    await verifyOperator(
      new Request(url, {
        headers: { Cookie: "__Host-harrhy_session=%E0%A4%A" },
      }),
      env,
    ),
    { ok: false, reason: "signin" },
  );
  assert.equal(
    sessionToken(
      new Request(url, {
        headers: {
          Authorization: "Bearer    ",
          Cookie: "__Host-harrhy_session=%E0%A4%A; harrhy_session=ok-tok",
        },
      }),
    ),
    null,
  );
  // resolveSessionToken rejects stale __Host-harrhy_session on HTTPS and never falls back to harrhy_session
  const validOwnerToken = await sealed("did:plc:owner");
  assert.equal(
    await resolveSessionToken(
      new Request(url, {
        headers: {
          Cookie: `__Host-harrhy_session=stale.invalid; harrhy_session=${encodeURIComponent(validOwnerToken)}`,
        },
      }),
      env,
    ),
    null,
  );
  assert.equal(
    await resolveSessionToken(
      new Request("http://infra.localhost:4200/", {
        headers: {
          Cookie: `harrhy_session=${encodeURIComponent(validOwnerToken)}`,
        },
      }),
      env,
    ),
    validOwnerToken,
  );
  assert.deepEqual(
    await verifyOperator(tokenReq(await sealed("did:plc:owner")), env),
    { ok: true },
  );
  assert.deepEqual(
    await verifyOperator(await cookie("did:plc:owner"), {} as never),
    {
      ok: false,
      reason: "misconfigured",
    },
  );
});

test("infra router enforces CSRF/CSWSH origin checks and clears host-only session cookie on POST /logout", async () => {
  const cookieHeader = `__Host-harrhy_session=${encodeURIComponent(await sealed("did:plc:owner"))}`;
  const env = {
    ORBIT_SESSION_SECRET: "s".repeat(32),
    ORBIT_HUB_OWNER_DID: "did:plc:owner",
    ORBIT_HANDLE_DOMAIN: "harrhy.xyz",
  } as never;
  const router = createTelemetryRouter(env);

  // Same-site subdomain POST blocked (both __Host-harrhy_session and legacy harrhy_session)
  for (const hdr of [
    cookieHeader,
    `harrhy_session=${encodeURIComponent(await sealed("did:plc:owner"))}`,
  ]) {
    const csrfPost = await router.fetch(
      new Request("https://infra.harrhy.xyz/rpc", {
        method: "POST",
        headers: {
          Cookie: hdr,
          Origin: "https://4orm.harrhy.xyz",
          "Sec-Fetch-Site": "same-site",
        },
      }),
    );
    assert.equal(csrfPost.status, 403);
  }

  // Cross-origin /ws upgrade blocked
  const cswsh = await router.fetch(
    new Request("https://infra.harrhy.xyz/ws", {
      method: "GET",
      headers: {
        Upgrade: "websocket",
        Cookie: cookieHeader,
        Origin: "https://evil.example",
      },
    }),
  );
  assert.equal(cswsh.status, 403);

  // Same-origin /ws upgrade behind Caddy reverse proxy (http:// internal URL + X-Forwarded-Proto: https) is allowed!
  assert.equal(
    checkInfraCsrfOrigin(
      new Request("http://infra.harrhy.xyz/ws?peerId=p1", {
        method: "GET",
        headers: {
          Upgrade: "websocket",
          "X-Forwarded-Proto": "https",
          Cookie: cookieHeader,
          Origin: "https://infra.harrhy.xyz",
        },
      }),
    ),
    null,
  );
  // Sibling subdomain /ws behind Caddy is still blocked
  assert.equal(
    checkInfraCsrfOrigin(
      new Request("http://infra.harrhy.xyz/ws?peerId=p1", {
        method: "GET",
        headers: {
          Upgrade: "websocket",
          "X-Forwarded-Proto": "https",
          Cookie: cookieHeader,
          Origin: "https://4orm.harrhy.xyz",
        },
      }),
    )?.status,
    403,
  );

  // Bearer token bypasses cookie CSRF guard
  assert.equal(
    checkInfraCsrfOrigin(
      new Request("https://infra.harrhy.xyz/rpc", {
        method: "POST",
        headers: {
          Authorization: "Bearer tok",
          Cookie: cookieHeader,
          Origin: "https://evil.example",
        },
      }),
    ),
    null,
  );

  // Same-origin POST /logout redirects and clears strictly the host-only __Host-harrhy_session cookie
  const logoutRes = await router.fetch(
    new Request("https://infra.harrhy.xyz/logout", {
      method: "POST",
      headers: {
        Cookie: cookieHeader,
        Origin: "https://infra.harrhy.xyz",
      },
    }),
  );
  assert.equal(logoutRes.status, 303);
  assert.equal(logoutRes.headers.get("Location"), "https://auth.harrhy.xyz/");
  const setCookies = logoutRes.headers.getSetCookie();
  assert.equal(setCookies.length, 1);
  assert.match(setCookies[0]!, /^__Host-harrhy_session=;/);
  assert.match(setCookies[0]!, /Max-Age=0/);
  assert.match(setCookies[0]!, /Secure/);
  assert.doesNotMatch(setCookies[0]!, /Domain=/);
});

test("buildFireTally enriches bans with country, city, and ASN/network rollups", async () => {
  assert.deepEqual(
    toAsn({
      autonomous_system_number: 16509,
      autonomous_system_organization: "Amazon.com, Inc.",
    }),
    { asn: 16509, org: "Amazon.com, Inc." },
  );
  assert.equal(toAsn({ autonomous_system_number: 16509 }), null);

  const now = Date.UTC(2026, 11, 26, 4, 0, 0);
  const tally = await buildFireTally(
    {
      version: 10,
      modes: { feeds: "block", tripwire: "block" },
      feeds: [
        {
          id: "spamhaus_drop",
          label: "Spamhaus DROP",
          entries: 1860,
          fetched_at: now,
          ok_at: now,
          error: null,
        },
      ],
      active_bans: 2,
      allow: [],
      hits: [
        { day: "2026-12-26", rule: "tripwire", action: "block", count: 120 },
        { day: "2026-12-25", rule: "tripwire", action: "block", count: 80 },
        { day: "2026-12-25", rule: "tripwire", action: "log", count: 5 },
      ],
    },
    [
      {
        ip: "167.99.210.137",
        reason: "http-probing-404",
        path: "/ecp/exporttool",
        user_agent: "l9scan/2.0",
        hits: 18,
        created_at: now - 60_000,
        expires_at: now + 86_400_000,
      },
      {
        ip: "52.10.20.30",
        reason: "tripwire",
        path: "/.env",
        user_agent: "Googlebot/2.1",
        hits: 90,
        created_at: now - 120_000,
        expires_at: now + 86_400_000,
      },
    ],
    14,
    {
      asnDbReady: true,
      geo: async (ip) =>
        ip.startsWith("52.")
          ? { country: "US", city: "Ashburn" }
          : { country: "CA", city: "Toronto" },
      asn: async (ip) =>
        ip.startsWith("52.")
          ? { asn: 16509, org: "Amazon.com, Inc." }
          : { asn: 14061, org: "DigitalOcean, LLC" },
    },
    now,
  );

  assert.equal(tally.totalBlocked, 200);
  assert.equal(tally.todayBlocked, 120);
  assert.equal(tally.uniqueCountries, 2);
  assert.equal(tally.uniqueNetworks, 2);
  assert.equal(tally.bans[0]?.ip, "52.10.20.30");
  assert.equal(tally.bans[0]?.org, "Amazon.com, Inc.");
  assert.equal(tally.bans[0]?.asn, 16509);
  assert.equal(tally.byNetwork.length, 2);
  assert.equal(tally.byCountry.length, 2);

  // Empty bans and zero hits render cleanly without NaN/-Infinity
  const emptyTally = await buildFireTally(
    {
      version: 1,
      modes: { feeds: "log", tripwire: "block" },
      feeds: [],
      active_bans: 0,
      allow: [],
      hits: [],
    },
    [],
    7,
    { asnDbReady: false },
    now,
  );
  assert.equal(emptyTally.totalBlocked, 0);
  assert.equal(emptyTally.uniqueCountries, 0);
  assert.equal(emptyTally.uniqueNetworks, 0);
  assert.deepEqual(emptyTally.bans, []);
  const emptyHtml = await (
    await renderTelemetryHtml(
      jsx(TelemetryFirewallView, { tally: emptyTally, days: 7 }),
    )
  ).text();
  assert.match(emptyHtml, /No active bans right now\./);
  assert.match(emptyHtml, /ASN DB unavailable/);
});

test("loadFireTally works with __Host-harrhy_session cookie, IPv6 bans, hub failures, and ASN DB download failure", async () => {
  const ownerTok = await sealed("did:plc:owner");
  const cookieReq = new Request(
    "https://infra.harrhy.xyz/analytics?tab=firewall&days=7",
    {
      headers: {
        Cookie: `__Host-harrhy_session=${encodeURIComponent(ownerTok)}`,
      },
    },
  );
  const env = {
    ORBIT_SESSION_SECRET: "s".repeat(32),
    ORBIT_HUB_OWNER_DID: "did:plc:owner",
    INFRA_HUB_URL: "https://auth.harrhy.test",
    TELEMETRY_BUCKET: {
      head: async () => null,
      get: async () => null,
      createMultipartUpload: async () => {
        throw new Error("R2 offline");
      },
    } as unknown as R2Bucket,
  };

  const realFetch = globalThis.fetch;
  let seenAuth = "";
  let mode: "ok" | "hub503" | "malformed" = "ok";
  const now = Date.UTC(2026, 11, 26, 4, 0, 0);
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = String(input);
    if (u.startsWith("https://download.db-ip.com/")) {
      return new Response("upstream unavailable", { status: 503 });
    }
    seenAuth = new Headers(init?.headers).get("Authorization") ?? "";
    if (mode === "hub503") {
      return Response.json({ error: "FireOrb unavailable" }, { status: 503 });
    }
    if (mode === "malformed") {
      return Response.json({ unexpected: true }, { status: 200 });
    }
    if (u.includes("/api/fire/bans")) {
      return Response.json([
        {
          ip: "2001:db8:1:2::99",
          reason: "http-probing-404",
          path: "/probe-v6",
          user_agent: "scanner/1.0",
          hits: 7,
          created_at: now - 30_000,
          expires_at: now + 86_000_000,
        },
      ]);
    }
    return Response.json({
      version: 5,
      modes: { feeds: "block", tripwire: "block" },
      feeds: [],
      active_bans: 1,
      allow: [],
      hits: [
        { day: "2026-12-26", rule: "tripwire", action: "block", count: 7 },
      ],
    });
  }) as typeof fetch;

  try {
    const okRes = await loadFireTally(cookieReq, env as never, 7);
    assert.equal(seenAuth, `Bearer ${ownerTok}`);
    assert.equal(okRes.ok, true);
    if (okRes.ok) {
      assert.equal(okRes.asnDbReady, false);
      assert.equal(okRes.bans.length, 1);
      assert.equal(okRes.bans[0]?.ip, "2001:db8:1:2::99");
      assert.equal(okRes.byReason[0]?.reason, "http-probing-404");
    }

    mode = "hub503";
    const errRes = await loadFireTally(cookieReq, env as never, 7);
    assert.deepEqual(errRes, { ok: false, error: "FireOrb unavailable" });

    mode = "malformed";
    const badRes = await loadFireTally(cookieReq, env as never, 7);
    assert.deepEqual(badRes, {
      ok: false,
      error: "unexpected FireOrb payload from hub",
    });
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("Infra router serves /api/traces/:traceId with events+spans, multi-disk auto-brake, and Bearer-authed MCP tools", async () => {
  const runtime = new OrbRuntime(new DatabaseSync(":memory:"), TelemetryOrb, {
    pollIntervalMs: 0,
    authorize: () => true,
  });
  const store = createTelemetryStore(runtime, { defaultGear: "cruise" });
  const traceId = "deadbeefcafebabe0123456789abcdef";
  const now = Date.now();

  await store.ingestEvents(
    parseOtlpLogsPayload([
      {
        ts: now,
        service: "hub",
        environment: "production",
        "event.kind": "request",
        operation: "hub.test",
        outcome: "degraded",
        trace_id: traceId,
        span_id: "1111222233334444",
        duration_ms: 15,
        "http.status": 404,
      },
    ]),
  );

  // Multi-disk host sample with disk: null and disks: [...] still drives budget.disk and auto_brake
  await store.ingestHostSample({
    host: EDGE_HOST,
    ts: now,
    intervalS: 30,
    uptimeS: 3600,
    cpus: 4,
    load: [0.2, 0.2, 0.2],
    cpuPct: 12,
    mem: {
      totalB: 8_000_000_000,
      availableB: 6_000_000_000,
      swapTotalB: 0,
      swapUsedB: 0,
    },
    disk: null,
    disks: [
      { mount: "/", totalB: 100_000_000, usedB: 95_000_000 },
      { mount: "/mnt/terrabud", totalB: 500_000_000, usedB: 50_000_000 },
    ],
    dataDirs: [],
    net: [],
    units: [],
    peers: [],
    caddyRequests: {},
  });
  // Next ingest evaluates applyAutoBrakeIfNeeded against the 95% `/` disk from `disks`
  const afterDisk = await store.ingestEvents(
    parseOtlpLogsPayload([
      {
        ts: now + 10,
        service: "hub",
        environment: "production",
        "event.kind": "request",
        operation: "hub.after_disk",
        outcome: "ok",
      },
    ]),
  );
  assert.equal(
    afterDisk.policies.hub?.gear,
    "shed",
    "auto-braked from disks[0]",
  );

  const ownerTok = await sealed("did:plc:owner");
  const cookieHeader = `__Host-harrhy_session=${encodeURIComponent(ownerTok)}`;
  const env = {
    ORBIT_SESSION_SECRET: "s".repeat(32),
    ORBIT_HUB_OWNER_DID: "did:plc:owner",
    TELEMETRY_TOKEN: "ingest-secret",
    INFRA_ORBS: {
      idFromName: () => "default",
      get: () => store,
    },
  } as never;
  const router = createTelemetryRouter(env);
  const mcpHandler = createTelemetryMcpHandler(env);
  void mcpHandler;

  // Cap'n Web POST /rpc resolves 12-hex trace prefix and batches multiple calls in one HTTP POST
  const { openInfraRpc } = await import("../src/rpc.ts");
  const realFetch = globalThis.fetch;
  let rpcHttpPosts = 0;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    rpcHttpPosts += 1;
    return router.fetch(new Request(input, init));
  }) as typeof fetch;
  try {
    const rpc = openInfraRpc(
      new Request("https://infra.harrhy.xyz/rpc", {
        headers: { Authorization: `Bearer ${ownerTok}` },
      }),
    );
    const [traceBody, budgetBody] = await Promise.all([
      rpc.getTrace(traceId.slice(0, 12)),
      rpc.getBudget(),
    ]);
    assert.equal(
      rpcHttpPosts,
      1,
      "Cap'n Web should batch both calls into 1 POST",
    );
    assert.equal(traceBody.traceId, traceId);
    assert.equal(traceBody.spans.length, 1);
    assert.equal(traceBody.events.length, 1);
    assert.equal(typeof budgetBody.totalBuffered, "number");
  } finally {
    globalThis.fetch = realFetch;
  }

  async function mcpCall(
    body: Record<string, unknown>,
    token = ownerTok,
  ): Promise<Record<string, unknown>> {
    const res = await router.fetch(
      new Request("https://infra.harrhy.xyz/mcp", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          // Include cross-origin Origin + Cookie to prove Bearer MCP calls bypass cookie CSRF guard
          Cookie: cookieHeader,
          Origin: "https://claude.ai",
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        body: JSON.stringify(body),
      }),
    );
    assert.equal(res.status, 200);
    const text = await res.text();
    const dataLine = text
      .split(/\r?\n/)
      .find((l) => l.startsWith("data:"))
      ?.slice(5)
      .trim();
    return JSON.parse(dataLine ?? text) as Record<string, unknown>;
  }

  const listRpc = await mcpCall({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/list",
    params: {},
  });
  const tools = (listRpc.result as { tools: Array<{ name: string }> }).tools;
  assert.deepEqual(
    tools.map((t) => t.name),
    [
      "query_events",
      "get_trace",
      "get_analytics",
      "get_budget",
      "get_topology",
      "set_gear",
    ],
  );

  // Machine TELEMETRY_TOKEN also authenticates MCP requests
  const traceRpc = await mcpCall(
    {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: {
        name: "get_trace",
        arguments: { traceId: traceId.slice(0, 12) },
      },
    },
    "ingest-secret",
  );
  const traceStructured = (
    traceRpc.result as { structuredContent: { traceId: string } }
  ).structuredContent;
  assert.equal(traceStructured.traceId, traceId);

  const queryRpc = await mcpCall({
    jsonrpc: "2.0",
    id: 3,
    method: "tools/call",
    params: {
      name: "query_events",
      arguments: { kind: "request", outcome: "degraded", limit: 5 },
    },
  });
  assert.equal(
    (queryRpc.result as { structuredContent: { count: number } })
      .structuredContent.count,
    1,
  );

  // Unknown tool and invalid input set isError: true cleanly
  const unknownRpc = await mcpCall({
    jsonrpc: "2.0",
    id: 4,
    method: "tools/call",
    params: { name: "nonexistent_tool", arguments: {} },
  });
  assert.equal((unknownRpc.result as { isError?: boolean }).isError, true);

  const badGearRpc = await mcpCall({
    jsonrpc: "2.0",
    id: 5,
    method: "tools/call",
    params: { name: "set_gear", arguments: { service: "   ", gear: "eco" } },
  });
  assert.equal((badGearRpc.result as { isError?: boolean }).isError, true);
});

test("Client Health ingests client_error + client_perf OTLP events, aggregates groups/FPS/p95/slow sessions, and SSR renders /analytics?tab=client", async () => {
  const runtime = new OrbRuntime(new DatabaseSync(":memory:"), TelemetryOrb, {
    pollIntervalMs: 0,
    authorize: () => true,
  });
  const store = createTelemetryStore(runtime, { defaultGear: "cruise" });
  const ownerTok = await sealed("did:plc:owner");
  const cookieHeader = `__Host-harrhy_session=${encodeURIComponent(ownerTok)}`;
  const env = {
    ORBIT_SESSION_SECRET: "s".repeat(32),
    ORBIT_HUB_OWNER_DID: "did:plc:owner",
    TELEMETRY_TOKEN: "ingest-secret",
    INFRA_ORBS: {
      idFromName: () => "default",
      get: () => store,
    },
  } as never;
  const router = createTelemetryRouter(env);

  // Empty state renders cleanly with zeroed KPIs and no NaN
  const emptyRes = await router.fetch(
    new Request("https://infra.harrhy.xyz/analytics?tab=client&days=7", {
      headers: { Cookie: cookieHeader },
    }),
  );
  assert.equal(emptyRes.status, 200);
  const emptyHtml = await emptyRes.text();
  assert.doesNotMatch(emptyHtml, /NaN|-Infinity/);
  assert.match(
    emptyHtml,
    /No frontend client errors recorded in this window\./,
  );
  assert.match(
    emptyHtml,
    /No WebGL, WebGPU, or MapLibre performance samples recorded in this window\./,
  );

  const now = Date.now();
  const traceOld = "11111111111111111111111111111111";
  const traceNewest = "22222222222222222222222222222222";
  const traceOther = "33333333333333333333333333333333";
  const tracePerf = "44444444444444444444444444444444";

  // Verify OTLP ExportLogsServiceRequest wire format ingestion via POST /v1/logs
  const otlpWireError = recordToOtlpExport(
    {
      ts: now - 30_000,
      kind: "client_error",
      service: "hub",
      environment: "production",
      operation: "client.error",
      outcome: "error",
      trace_id: traceOld,
      "site.id": "jack",
      "http.host": "jack.harrhy.xyz",
      "http.route": "/atlas",
      "error.type": "TypeError",
      "error.message": "Cannot read properties of null (reading 'getContext')",
      "ua.browser": "Safari",
      "ua.browser_version": "18.2",
      "ua.os": "iOS",
      "ua.device": "mobile",
      "viewport.bucket": "mobile",
      "client.component": "MapLibreAtlas",
      "client.source": "/assets/atlas.js",
      "client.line": 142,
      "client.col": 27,
      "client.stack":
        "TypeError: Cannot read properties of null (reading 'getContext')\n    at initAtlas (/assets/atlas.js:142:27)",
    },
    "error",
  );
  const ingestWireRes = await router.fetch(
    new Request("https://infra.harrhy.xyz/v1/logs", {
      method: "POST",
      headers: {
        Authorization: "Bearer ingest-secret",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(otlpWireError),
    }),
  );
  assert.equal(ingestWireRes.status, 200);
  assert.equal(
    ((await ingestWireRes.json()) as { accepted: number }).accepted,
    1,
  );

  // Ingest remaining client_error and client_perf events (including an expired event outside window)
  const batch = [
    // Out-of-window error (20 days ago) — must be excluded by 7d sinceMs query
    {
      ts: now - 20 * 24 * 60 * 60 * 1000,
      service: "hub",
      environment: "production",
      "event.kind": "client_error",
      operation: "client.error",
      outcome: "error",
      "site.id": "jack",
      "http.host": "jack.harrhy.xyz",
      "http.route": "/atlas",
      "error.type": "TypeError",
      "error.message": "Cannot read properties of null (reading 'getContext')",
      "client.component": "MapLibreAtlas",
    },
    // Duplicate Safari 18.2 / iOS mobile occurrence of same error group
    {
      ts: now - 20_000,
      service: "hub",
      environment: "production",
      "event.kind": "client_error",
      operation: "client.error",
      outcome: "error",
      trace_id: traceOld,
      "site.id": "jack",
      "http.host": "jack.harrhy.xyz",
      "http.route": "/atlas",
      "error.type": "TypeError",
      "error.message": "Cannot read properties of null (reading 'getContext')",
      "ua.browser": "Safari",
      "ua.browser_version": "18.2",
      "ua.os": "iOS",
      "ua.device": "mobile",
      "client.component": "MapLibreAtlas",
    },
    // Latest occurrence on Chrome 131.0 / macOS desktop (no stack -> group retains sampleStack from earlier event, updates latestTraceId & lastSeenMs)
    {
      ts: now - 5_000,
      service: "hub",
      environment: "production",
      "event.kind": "client_error",
      operation: "client.error",
      outcome: "error",
      trace_id: traceNewest,
      "site.id": "jack",
      "http.host": "jack.harrhy.xyz",
      "http.route": "/atlas",
      "error.type": "TypeError",
      "error.message": "Cannot read properties of null (reading 'getContext')",
      "ua.browser": "Chrome",
      "ua.browser_version": "131.0",
      "ua.os": "macOS",
      "ua.device": "desktop",
      "client.component": "MapLibreAtlas",
    },
    // Distinct second error group on another subdomain/component
    {
      ts: now - 10_000,
      service: "hub",
      environment: "production",
      "event.kind": "client_error",
      operation: "client.error",
      outcome: "error",
      trace_id: traceOther,
      "site.id": "andrew",
      "http.host": "4orm.harrhy.xyz",
      "http.route": "/studio",
      "error.type": "GPUOutOfMemoryError",
      "error.message": "Buffer allocation failed",
      "ua.browser": "Firefox",
      "ua.browser_version": "133.0",
      "ua.os": "Linux",
      "ua.device": "desktop",
      "client.component": "ShaderStage",
    },
    // Render perf group 1 (MapLibreAtlas / maplibre / jack.harrhy.xyz): 3 samples -> avgFps = 40 (amber), p95 = 58, slowSessions = 2
    {
      ts: now - 15_000,
      service: "hub",
      environment: "production",
      "event.kind": "client_perf",
      operation: "client.perf",
      outcome: "ok",
      trace_id: tracePerf,
      "site.id": "jack",
      "http.host": "jack.harrhy.xyz",
      "http.route": "/atlas",
      "ua.browser": "Safari",
      "ua.browser_version": "18.2",
      "ua.os": "macOS",
      "ua.device": "desktop",
      "viewport.bucket": "desktop",
      "perf.engine": "maplibre",
      "perf.component": "MapLibreAtlas",
      "perf.fps_avg": 60,
      "perf.frame_p95_ms": 16.5,
      "perf.jank_pct": 0.5,
      "perf.init_ms": 200,
      "perf.sample_s": 10,
      "perf.gpu": "Apple M3 Max",
    },
    {
      ts: now - 12_000,
      service: "hub",
      environment: "production",
      "event.kind": "client_perf",
      operation: "client.perf",
      outcome: "degraded",
      "site.id": "jack",
      "http.host": "jack.harrhy.xyz",
      "http.route": "/atlas",
      "ua.browser": "Chrome",
      "ua.browser_version": "131.0",
      "ua.os": "Windows",
      "ua.device": "desktop",
      "viewport.bucket": "desktop",
      "perf.engine": "maplibre",
      "perf.component": "MapLibreAtlas",
      "perf.fps_avg": 24,
      "perf.frame_p95_ms": 58.0,
      "perf.jank_pct": 18.5,
      "perf.init_ms": 600,
      "perf.sample_s": 10,
      "perf.gpu": "Intel UHD 620",
    },
    {
      ts: now - 8_000,
      service: "hub",
      environment: "production",
      "event.kind": "client_perf",
      operation: "client.perf",
      outcome: "degraded",
      "site.id": "jack",
      "http.host": "jack.harrhy.xyz",
      "http.route": "/atlas",
      "ua.browser": "Chrome",
      "ua.browser_version": "131.0",
      "ua.os": "Windows",
      "ua.device": "desktop",
      "viewport.bucket": "desktop",
      "perf.engine": "maplibre",
      "perf.component": "MapLibreAtlas",
      "perf.fps_avg": 36,
      "perf.frame_p95_ms": 54.0,
      "perf.jank_pct": 11.0,
      "perf.init_ms": 400,
      "perf.sample_s": 10,
      "perf.gpu": "Intel UHD 620",
    },
    // Render perf group 2 (ParticleField / webgpu / 4orm.harrhy.xyz): avgFps = 58.5 (green >= 50)
    {
      ts: now - 6_000,
      service: "hub",
      environment: "production",
      "event.kind": "client_perf",
      operation: "client.perf",
      outcome: "ok",
      "site.id": "andrew",
      "http.host": "4orm.harrhy.xyz",
      "http.route": "/studio",
      "ua.browser": "Chrome",
      "ua.browser_version": "131.0",
      "ua.os": "macOS",
      "ua.device": "desktop",
      "perf.engine": "webgpu",
      "perf.component": "ParticleField",
      "perf.fps_avg": 58.5,
      "perf.frame_p95_ms": 17.2,
      "perf.jank_pct": 0.8,
      "perf.init_ms": 140,
      "perf.sample_s": 15,
      "perf.gpu": "Apple M3 Pro",
    },
    // Render perf group 3 (FallbackMesh / webgl / 4orm.harrhy.xyz): avgFps = 22.0 (red < 30)
    {
      ts: now - 4_000,
      service: "hub",
      environment: "production",
      "event.kind": "client_perf",
      operation: "client.perf",
      outcome: "degraded",
      "site.id": "andrew",
      "http.host": "4orm.harrhy.xyz",
      "http.route": "/studio",
      "ua.browser": "Safari",
      "ua.browser_version": "17.6",
      "ua.os": "iOS",
      "ua.device": "mobile",
      "perf.engine": "webgl",
      "perf.component": "FallbackMesh",
      "perf.fps_avg": 22,
      "perf.frame_p95_ms": 48.0,
      "perf.jank_pct": 26.4,
      "perf.init_ms": 510,
      "perf.sample_s": 10,
      "perf.gpu": "Apple A15 GPU",
    },
  ];

  const batchRes = await router.fetch(
    new Request("https://infra.harrhy.xyz/v1/logs", {
      method: "POST",
      headers: {
        Authorization: "Bearer ingest-secret",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(batch),
    }),
  );
  assert.equal(batchRes.status, 200);
  assert.equal(((await batchRes.json()) as { accepted: number }).accepted, 9);

  // Client events must never inflate GoatCounter human pageviews
  const jackAnalytics = await store.getAnalytics({ siteId: "jack", days: 7 });
  assert.equal(jackAnalytics.totals.views, 0);

  // Verify getClientHealthSummary(sinceMs) grouping & math over 7d window
  const since7d = now - 7 * 24 * 60 * 60 * 1000;
  const summary = await store.getClientHealthSummary(since7d);
  assert.equal(summary.totals.totalErrors, 4);
  assert.equal(summary.totals.uniqueErrorGroups, 2);
  assert.equal(summary.totals.perfSamples, 5);
  assert.equal(summary.totals.slowSessions, 3);
  assert.deepEqual(summary.sites, ["andrew", "jack"]);

  const topErr = summary.errors[0]!;
  assert.equal(topErr.host, "jack.harrhy.xyz");
  assert.equal(topErr.errorType, "TypeError");
  assert.equal(
    topErr.errorMessage,
    "Cannot read properties of null (reading 'getContext')",
  );
  assert.equal(topErr.httpRoute, "/atlas");
  assert.equal(topErr.component, "MapLibreAtlas");
  assert.equal(topErr.count, 3);
  assert.equal(topErr.lastSeenMs, now - 5_000);
  assert.equal(topErr.latestTraceId, traceNewest);
  assert.equal(topErr.sampleSource, "/assets/atlas.js:142:27");
  assert.match(topErr.sampleStack ?? "", /at initAtlas/);
  // Deduplicated browsers & OS/devices ordered by frequency desc
  assert.deepEqual(topErr.browsers, ["Safari 18.2", "Chrome 131.0"]);
  assert.deepEqual(topErr.devices, ["iOS / mobile", "macOS / desktop"]);

  const atlasPerf = summary.perf.find((p) => p.component === "MapLibreAtlas")!;
  assert.ok(atlasPerf);
  assert.equal(atlasPerf.engine, "maplibre");
  assert.equal(atlasPerf.host, "jack.harrhy.xyz");
  assert.equal(atlasPerf.samples, 3);
  assert.equal(atlasPerf.avgFps, 40);
  assert.equal(atlasPerf.p95FrameMs, 58);
  assert.equal(atlasPerf.avgJankPct, 10);
  assert.equal(atlasPerf.avgInitMs, 400);
  assert.equal(atlasPerf.slowSessions, 2);
  assert.equal(atlasPerf.topGpus[0]?.gpu, "Intel UHD 620");
  assert.equal(atlasPerf.topGpus[0]?.samples, 2);
  assert.equal(atlasPerf.topGpus[0]?.avgFps, 30);
  assert.equal(atlasPerf.slowestProfile?.avgFps, 30);
  assert.match(atlasPerf.slowestProfile?.label ?? "", /Intel UHD 620/);

  // Optional siteId filter scopes summary cleanly while keeping site list intact
  const jackOnly = await store.getClientHealthSummary(since7d, "jack");
  assert.equal(jackOnly.totals.totalErrors, 3);
  assert.equal(jackOnly.totals.uniqueErrorGroups, 1);
  assert.equal(jackOnly.totals.perfSamples, 3);
  assert.deepEqual(jackOnly.sites, ["andrew", "jack"]);

  // Verify SSR rendering of /analytics?tab=client
  const pageRes = await router.fetch(
    new Request("https://infra.harrhy.xyz/analytics?tab=client&days=7", {
      headers: { Cookie: cookieHeader },
    }),
  );
  assert.equal(pageRes.status, 200);
  const html = await pageRes.text();
  assert.match(html, /Client Health \| Analytics \| Infra/);
  assert.match(html, /Total Client Errors/);
  assert.match(html, /Unique Error Groups/);
  assert.match(html, /Render Perf Samples/);
  assert.match(html, /Slow Render Sessions/);
  assert.match(html, /Grouped Frontend Errors \(2\)/);
  assert.match(html, /WebGL \/ WebGPU \/ MapLibre Performance \(3\)/);
  assert.match(html, /MapLibreAtlas/);
  assert.match(html, /\/assets\/atlas\.js:142:27/);
  assert.match(html, /Stack preview/);
  assert.match(html, new RegExp(`/traces/${traceNewest}`));
  assert.match(html, /Safari 18\.2, Chrome 131\.0/);
  assert.match(html, /iOS \/ mobile, macOS \/ desktop/);
  // All three FPS badge tiers render: green (>=50), amber (30-49), red (<30)
  assert.match(html, /data-fps-tier="good"[^>]*>58\.5 fps/);
  assert.match(html, /data-fps-tier="warn"[^>]*>40\.0 fps/);
  assert.match(html, /data-fps-tier="bad"[^>]*>22\.0 fps/);
  assert.match(html, /Intel UHD 620/);
});
