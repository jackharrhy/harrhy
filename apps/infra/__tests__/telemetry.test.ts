import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { createLogger } from "@harrhy/logger";
import { createOtlpShipper, recordToOtlpExport } from "@harrhy/logger/otlp";
import { OrbRuntime } from "@harrhy/orbit";
import { sealSession } from "@harrhy/atproto/session";
import { sessionToken, verifyIngest, verifyOperator } from "../src/auth.ts";
import { buildFireTally } from "../src/fire-tally.ts";
import { toAsn } from "../src/geo.ts";
import { checkInfraCsrfOrigin, createTelemetryRouter } from "../src/router.tsx";
import { createTelemetryStore, TelemetryOrb } from "../src/store.ts";
import { parseOtlpLogsPayload } from "../src/otlp.ts";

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
  // Legacy harrhy_session cookie fallback still works
  assert.deepEqual(
    await verifyOperator(await cookie("did:plc:owner", "harrhy_session"), env),
    { ok: true },
  );
  // sessionToken prefers __Host-harrhy_session over legacy harrhy_session
  assert.equal(
    sessionToken(
      new Request(url, {
        headers: {
          Cookie: "harrhy_session=legacy-tok; __Host-harrhy_session=host-tok",
        },
      }),
    ),
    "host-tok",
  );
  assert.equal(
    sessionToken(
      new Request(url, {
        headers: { Cookie: "harrhy_session=legacy-tok" },
      }),
    ),
    "legacy-tok",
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
      new Request("https://infra.harrhy.xyz/api/flush", {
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

  // Bearer token bypasses cookie CSRF guard
  assert.equal(
    checkInfraCsrfOrigin(
      new Request("https://infra.harrhy.xyz/api/flush", {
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

  // Same-origin POST /logout redirects and clears host-only __Host-harrhy_session cookie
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
  assert.equal(setCookies.length, 3);
  assert.match(setCookies[0]!, /^__Host-harrhy_session=;/);
  assert.match(setCookies[0]!, /Max-Age=0/);
  assert.match(setCookies[0]!, /Secure/);
  assert.doesNotMatch(setCookies[0]!, /Domain=/);
  assert.match(setCookies[1]!, /^harrhy_session=;/);
  assert.match(setCookies[2]!, /^harrhy_session=;.*Domain=harrhy\.xyz/);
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
});
