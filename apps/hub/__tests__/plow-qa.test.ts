import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  buildSessionCookie,
  sealAuthBounce,
  sealSession,
  type PdsSession,
} from "@harrhy/atproto";
import {
  createNodeSqlStorage,
  OrbAuthError,
  OrbValidationError,
} from "@harrhy/orbit";
import type { HubEnv } from "../src/env.ts";
import { createPlowSourceStore } from "../src/orbs/plow/source-store.ts";
import { createPlowStore } from "../src/orbs/plow/store.ts";
import { createOutboxMailer } from "../src/plow/nightmail.ts";
import { plowRoutes } from "../src/plow/routes.ts";
import { getPlowSource } from "../src/plow/sources.ts";
import { resetRateLimits } from "../src/shared/rate-limit.ts";
import {
  createPlowRouter,
  handlePlowRequest,
} from "../src/routers/plow/index.ts";
import { JACK, NOW, setup } from "./plow-fixture.ts";

const HUB_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SECRET = "plow-qa-session-secret-32-bytes!!";

const JACK_SESSION: PdsSession = {
  did: JACK,
  handle: "jack.harrhy.xyz",
  accessJwt: "",
  refreshJwt: "",
  pdsUrl: "https://pds.harrhy.xyz",
  isLocal: true,
};

const HELPER_DID = "did:plc:helper-delegate";
const HELPER_SESSION: PdsSession = {
  did: HELPER_DID,
  handle: "helper.harrhy.xyz",
  accessJwt: "",
  refreshJwt: "",
  pdsUrl: "https://pds.harrhy.xyz",
  isLocal: true,
};

const STRANGER_DID = "did:plc:stranger-user";

test("handlePlowRequest normalizes X-Forwarded-Proto, sets __Host-harrhy_session on /_auth/callback, and blocks CSRF/CSWSH", async () => {
  const plowSql = createNodeSqlStorage(new DatabaseSync(":memory:"));
  const store = await createPlowStore(plowSql, {
    bootstrapSuperadminDids: [JACK],
  });
  const mailer = createOutboxMailer(() => NOW);
  const env = {
    NODE_ENV: "production",
    ORBIT_HANDLE_DOMAIN: "harrhy.xyz",
    ORBIT_SESSION_SECRET: SECRET,
    ORBIT_HUB_OWNER_DID: JACK,
    PLOW_ORBS: {
      getByName: () => ({
        readLive: () => store.readLive(),
        subscribe: (input: Record<string, unknown>, ctx: { origin: string }) =>
          store.subscribe(input, {
            mailer,
            origin: ctx.origin,
            now: () => NOW,
          }),
        confirm: (token: string, ctx: { origin: string }) =>
          store.confirm(token, { mailer, origin: ctx.origin, now: () => NOW }),
        unsubscribe: (token: string, ctx: { origin: string }) =>
          store.unsubscribe(token, {
            mailer,
            origin: ctx.origin,
            now: () => NOW,
          }),
        capabilities: (did: string) => Promise.resolve(store.capabilities(did)),
        manageSnapshot: (did: string) => store.manageSnapshot(did),
        mutate: (
          did: string,
          op: string,
          input: Record<string, unknown>,
          ctx: {
            origin: string;
            ip?: string | null;
            userAgent?: string | null;
          },
        ) =>
          store.mutate(did, op, input, {
            mailer,
            origin: ctx.origin,
            now: () => NOW,
            requestContext: { ip: ctx.ip, userAgent: ctx.userAgent },
          }),
        devOutbox: () => Promise.resolve(mailer.messages),
        ensurePollers: () => Promise.resolve(),
        fetch: () => Promise.resolve(new Response("ws-ok", { status: 200 })),
      }),
    },
    PLOW_SOURCE_ORBS: {
      getByName: () => ({
        coverage: async () => [],
        stats: async () => null,
      }),
    },
  } as unknown as HubEnv;

  // 1. Behind Caddy (http:// upstream + X-Forwarded-Proto: https), /manage bounces to https://auth.harrhy.xyz
  const unauthBounce = await handlePlowRequest(
    new Request("http://plow.harrhy.xyz/manage", {
      headers: { "X-Forwarded-Proto": "https" },
    }),
    env,
  );
  assert.equal(unauthBounce.status, 303);
  assert.equal(
    unauthBounce.headers.get("Location"),
    "https://auth.harrhy.xyz/bounce?next=https%3A%2F%2Fplow.harrhy.xyz%2Fmanage",
  );

  // 2. /_auth/callback redeems bounce token, emits __Host-harrhy_session (no Domain), and sanitizes protocol-relative next
  const bounceToken = await sealAuthBounce(
    JACK_SESSION,
    "https://plow.harrhy.xyz",
    SECRET,
  );
  const callbackRes = await handlePlowRequest(
    new Request(
      `http://plow.harrhy.xyz/_auth/callback?token=${encodeURIComponent(bounceToken)}&next=${encodeURIComponent("//evil.example/pwn")}`,
      { headers: { "X-Forwarded-Proto": "https" } },
    ),
    env,
  );
  assert.equal(callbackRes.status, 303);
  assert.equal(callbackRes.headers.get("Location"), "/");
  const setCookie = callbackRes.headers.get("Set-Cookie") ?? "";
  assert.match(setCookie, /^__Host-harrhy_session=/);
  assert.match(setCookie, /;\s*Secure\b/);
  assert.match(setCookie, /;\s*HttpOnly\b/);
  assert.match(setCookie, /;\s*SameSite=Lax\b/);
  assert.doesNotMatch(setCookie, /Domain=/i);

  const hostCookiePair = setCookie.split(";")[0]!;

  // 3. __Host-harrhy_session authenticates GET /manage and renders HTTPS listsOrigin
  const manageRes = await handlePlowRequest(
    new Request("http://plow.harrhy.xyz/manage", {
      headers: {
        "X-Forwarded-Proto": "https",
        Cookie: hostCookiePair,
      },
    }),
    env,
  );
  assert.equal(manageRes.status, 200);
  const manageHtml = await manageRes.text();
  assert.match(manageHtml, /https:\/\/lists\.harrhy\.xyz\/manage\?list=plow/);

  // 4. Cross-origin and same-site subdomain CSRF attempts against POST /manage/action are blocked with 403
  const csrfVectors: Record<string, string>[] = [
    {
      Cookie: hostCookiePair,
      Origin: "https://evil.example",
      "Sec-Fetch-Site": "cross-site",
    },
    {
      Cookie: hostCookiePair,
      Origin: "https://alice.4orm.harrhy.xyz",
      "Sec-Fetch-Site": "same-site",
    },
    {
      Cookie: hostCookiePair,
      Origin: "https://4orm.harrhy.xyz",
      "Sec-Fetch-Site": "same-site",
    },
    {
      Cookie: hostCookiePair,
      "Sec-Fetch-Site": "same-site",
    },
  ];
  for (const attackHeaders of csrfVectors) {
    const blocked = await handlePlowRequest(
      new Request("https://plow.harrhy.xyz/manage/action", {
        method: "POST",
        headers: attackHeaders,
        body: new URLSearchParams({
          intent: "grant",
          did: HELPER_DID,
          relation: "manage_subscribers",
        }),
      }),
      env,
    );
    assert.equal(blocked.status, 403);
    assert.equal(store.capabilities(HELPER_DID).manageSubscribers, false);
  }

  // 5. Cross-origin WebSocket upgrade (CSWSH) carrying __Host-harrhy_session is blocked with 403
  const cswshRes = await handlePlowRequest(
    new Request("https://plow.harrhy.xyz/ws", {
      headers: {
        Upgrade: "websocket",
        Cookie: hostCookiePair,
        Origin: "https://alice.4orm.harrhy.xyz",
      },
    }),
    env,
  );
  assert.equal(cswshRes.status, 403);

  // 6. Legitimate same-origin POST /manage/action with __Host-harrhy_session succeeds and records client IP from X-Forwarded-For
  const grantRes = await handlePlowRequest(
    new Request("https://plow.harrhy.xyz/manage/action", {
      method: "POST",
      headers: {
        Cookie: hostCookiePair,
        Origin: "https://plow.harrhy.xyz",
        "Sec-Fetch-Site": "same-origin",
        "X-Forwarded-For": "198.51.100.77, 10.0.0.1",
        "CF-Connecting-IP": "203.0.113.99",
      },
      body: new URLSearchParams({
        intent: "grant",
        did: HELPER_DID,
        relation: "manage_subscribers",
      }),
    }),
    env,
  );
  assert.equal(grantRes.status, 303);
  assert.equal(store.capabilities(HELPER_DID).manageSubscribers, true);
});

test("/manage/action gates non-superadmins before handle lookup and handles serialized DO auth errors", async () => {
  const { store } = await setup(JACK_SESSION);
  await store.mutate(
    JACK,
    "grantPlowRole",
    { did: HELPER_DID, relation: "manage_subscribers" },
    {
      mailer: createOutboxMailer(() => NOW),
      origin: "https://plow.example",
      now: () => NOW,
    },
  );

  // Non-superadmin delegate has manage access to view /manage, but cannot grant/revoke roles
  const helperApp = await setup(HELPER_SESSION);
  await helperApp.store.mutate(
    JACK,
    "grantPlowRole",
    { did: HELPER_DID, relation: "manage_subscribers" },
    {
      mailer: helperApp.mailer,
      origin: "https://plow.example",
      now: () => NOW,
    },
  );

  assert.equal((await helperApp.fetch("/manage")).status, 200);

  // Even with a domain-like handle that would otherwise trigger public.api.bsky.app lookup,
  // non-superadmin is rejected immediately with permission error.
  const deniedGrant = await helperApp.fetch("/manage/action", {
    method: "POST",
    body: new URLSearchParams({
      intent: "grant",
      did: "nonexistent-handle.invalid",
      relation: "send_campaigns",
    }),
  });
  assert.equal(deniedGrant.status, 303);
  const deniedUrl = new URL(
    deniedGrant.headers.get("Location")!,
    "https://plow.example",
  );
  assert.equal(
    deniedUrl.searchParams.get("error"),
    "You don't have permission for that",
  );

  // Custom getSession without Cookie header still blocks cross-origin POST /manage/action
  const crossOrigin = await helperApp.fetch("/manage/action", {
    method: "POST",
    headers: { Origin: "https://evil.example" },
    body: new URLSearchParams({
      intent: "grant",
      did: HELPER_DID,
      relation: "send_campaigns",
    }),
  });
  assert.equal(crossOrigin.status, 403);

  // Across Durable Object RPC, OrbAuthError arrives as a plain Error("Forbidden: ...");
  // manageAction still recognizes it as an auth error rather than a generic 500 ref error.
  const base = await setup(JACK_SESSION);
  const rpcRouter = createPlowRouter(
    {
      ...({
        readLive: () => base.store.readLive(),
        coverage: async () => [],
        sourceStats: async () => null,
        subscribe: () => Promise.resolve({ status: "check_email" }),
        confirm: () => Promise.resolve({ status: "invalid" }),
        unsubscribe: () => Promise.resolve({ status: "invalid" }),
        capabilities: async () => ({
          isSuperadmin: true,
          manageSubscribers: true,
          sendCampaigns: true,
        }),
        manageSnapshot: (did: string) => base.store.manageSnapshot(did),
        mutate: async () => {
          throw new Error(
            "Forbidden: did:plc:x lacks superadmin on system:plow",
          );
        },
        devOutbox: async () => null,
        ensurePollers: async () => {},
        connectLive: async () => new Response("ws"),
      } as unknown as Parameters<typeof createPlowRouter>[0]),
    },
    {
      getSession: async () => JACK_SESSION,
      getSessionSecret: () => SECRET,
      getAuthOrigin: () => "https://auth.example",
    },
  );
  const rpcDenied = await rpcRouter.fetch(
    new Request("https://plow.example/manage/action", {
      method: "POST",
      body: new URLSearchParams({
        intent: "grant",
        did: HELPER_DID,
        relation: "send_campaigns",
      }),
    }),
  );
  assert.equal(rpcDenied.status, 303);
  assert.equal(
    new URL(
      rpcDenied.headers.get("Location")!,
      "https://plow.example",
    ).searchParams.get("error"),
    "You don't have permission for that",
  );
});

test("/api/search rate limits per clientAddress using injected clock, sets no-store on errors, and honors ETag across edgeCached", async () => {
  resetRateLimits();
  let clock = NOW;
  let upstreamCalls = 0;
  let failUpstream = false;
  let upstreamPayload: unknown = [
    {
      display_name:
        "Water Street, Downtown, St. John's, Newfoundland and Labrador, Canada",
      lat: "47.56",
      lon: "-52.71",
    },
    // Blank/null coordinates must NOT coerce to [0, 0] Null Island
    { display_name: "Null Island Trap", lat: "", lon: "" },
    { display_name: "Zero Coord Trap", lat: "0", lon: "0" },
  ];

  const base = await setup(null);
  const router = createPlowRouter(
    {
      readLive: () => base.store.readLive(),
    } as unknown as Parameters<typeof createPlowRouter>[0],
    undefined,
    {
      now: () => clock,
      fetchFn: (async () => {
        upstreamCalls += 1;
        if (failUpstream) return new Response("upstream down", { status: 503 });
        return Response.json(upstreamPayload);
      }) as typeof fetch,
    },
  );

  // Install a simulated Cloudflare `caches.default` returning frozen/immutable headers on hit
  const edgeStore = new Map<string, Response>();
  const prevCaches = (globalThis as { caches?: unknown }).caches;
  (globalThis as { caches?: unknown }).caches = {
    default: {
      async match(req: RequestInfo | URL) {
        const key =
          typeof req === "string"
            ? req
            : req instanceof URL
              ? req.href
              : req.url;
        const stored = edgeStore.get(key);
        if (!stored) return undefined;
        const copy = stored.clone();
        // Simulate immutable headers on Cache API responses
        Object.defineProperty(copy.headers, "set", {
          value() {
            throw new TypeError("Can't modify immutable headers");
          },
        });
        return copy;
      },
      async put(req: RequestInfo | URL, res: Response) {
        const key =
          typeof req === "string"
            ? req
            : req instanceof URL
              ? req.href
              : req.url;
        edgeStore.set(key, res);
      },
    },
  };

  try {
    const search = (q: string, headers?: HeadersInit) =>
      router.fetch(
        new Request(
          `https://plow.example/api/search?q=${encodeURIComponent(q)}`,
          {
            headers,
          },
        ),
      );

    // 1. Validation errors return 400 with Cache-Control: no-store
    const shortRes = await search("ab", { "X-Forwarded-For": "198.51.100.1" });
    assert.equal(shortRes.status, 400);
    assert.equal(shortRes.headers.get("Cache-Control"), "no-store");

    // 2. Valid search populates edge cache, strips blank/[0,0] coords, and returns ETag
    const first = await search("Water Street", {
      "X-Forwarded-For": "198.51.100.1",
    });
    assert.equal(first.status, 200);
    assert.equal(first.headers.get("Cache-Control"), "public, max-age=86400");
    assert.equal(first.headers.get("Access-Control-Allow-Origin"), "*");
    const etag = first.headers.get("ETag");
    assert.ok(etag);
    const parsed = (await first.json()) as {
      results: Array<{ label: string; lat: number; lng: number }>;
    };
    assert.equal(parsed.results.length, 1);
    assert.equal(parsed.results[0]!.lat, 47.56);
    assert.equal(upstreamCalls, 1);

    // 3. Edge cache hit WITHOUT If-None-Match succeeds even with frozen Cache headers
    const hit200 = await search("water street", {
      "X-Forwarded-For": "198.51.100.2",
    });
    assert.equal(hit200.status, 200);
    assert.equal(hit200.headers.get("Access-Control-Allow-Origin"), "*");
    assert.equal(upstreamCalls, 1);

    // 4. Edge cache hit WITH matching If-None-Match returns 304 Not Modified!
    const hit304 = await search("WATER STREET", {
      "X-Forwarded-For": "198.51.100.2",
      "If-None-Match": etag,
    });
    assert.equal(hit304.status, 304);
    assert.equal(hit304.headers.get("ETag"), etag);
    assert.equal(hit304.headers.get("Access-Control-Allow-Origin"), "*");
    assert.equal(upstreamCalls, 1);

    // 5. Upstream 503 and non-array JSON payloads return 502 with no-store and are NOT cached
    failUpstream = true;
    const err502 = await search("Duckworth Street", {
      "X-Forwarded-For": "198.51.100.2",
    });
    assert.equal(err502.status, 502);
    assert.equal(err502.headers.get("Cache-Control"), "no-store");

    failUpstream = false;
    upstreamPayload = { error: "Unable to geocode" };
    const nonArray502 = await search("Signal Hill", {
      "X-Forwarded-For": "198.51.100.2",
    });
    assert.equal(nonArray502.status, 502);
    assert.equal(nonArray502.headers.get("Cache-Control"), "no-store");

    // 6. Rate limiter uses X-Forwarded-For (ignoring spoofed CF-Connecting-IP), blocks at 21st req, and resets via injected clock
    for (let i = 0; i < 20; i++) {
      const r = await search("Water Street", {
        "X-Forwarded-For": "198.51.100.50",
        "CF-Connecting-IP": `203.0.113.${i}`,
      });
      assert.equal(r.status, 200);
    }
    const limited = await search("Water Street", {
      "X-Forwarded-For": "198.51.100.50",
      "CF-Connecting-IP": "203.0.113.250",
    });
    assert.equal(limited.status, 429);
    assert.equal(limited.headers.get("Cache-Control"), "no-store");
    assert.equal(limited.headers.get("Retry-After"), "60");
    assert.equal(limited.headers.get("Access-Control-Allow-Origin"), "*");

    // Different X-Forwarded-For IP is unaffected
    assert.equal(
      (
        await search("Water Street", {
          "X-Forwarded-For": "198.51.100.51",
        })
      ).status,
      200,
    );

    // Advancing the router's injected clock resets the rate limit window
    clock += 60_000;
    assert.equal(
      (
        await search("Water Street", {
          "X-Forwarded-For": "198.51.100.50",
        })
      ).status,
      200,
    );
  } finally {
    (globalThis as { caches?: unknown }).caches = prevCaches;
    resetRateLimits();
  }
});

test("CORS preflight OPTIONS returns 204 across public API and /mcp, and MCP validates inputs & isolates failing sources", async () => {
  const { fetch } = await setup();

  for (const path of [
    "/api",
    "/api/vehicles",
    "/api/search",
    "/mcp",
    "/cameras/nl511%3A7/live.jpg",
    "/camera-frames/plow/cameras/nl511_7/2026-12-22/120000.jpg",
  ]) {
    const preflight = await fetch(path, { method: "OPTIONS" });
    assert.equal(preflight.status, 204, `OPTIONS ${path}`);
    assert.equal(preflight.headers.get("Access-Control-Allow-Origin"), "*");
    assert.match(
      preflight.headers.get("Access-Control-Allow-Headers") ?? "",
      /MCP-Protocol-Version/,
    );
  }

  const callMcp = (name: string, args: unknown) =>
    fetch("/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: args },
      }),
    });

  // POST /mcp carries open CORS headers for browser MCP clients
  const okMcp = await callMcp("plows_near", { lat: 47.56, lng: -52.71 });
  assert.equal(okMcp.status, 200);
  assert.equal(okMcp.headers.get("Access-Control-Allow-Origin"), "*");

  // Invalid inputs (null/"" coercion traps, out-of-range lat/lng, NaN hours/radius) return clean MCP tool errors instead of crashing
  for (const [tool, badArgs] of [
    ["plows_near", { lat: null, lng: null }],
    ["plows_near", { lat: "", lng: "" }],
    ["plows_near", { lat: 999, lng: -52.71 }],
    ["plows_near", { lat: 47.56, lng: -52.71, radius_km: "abc" }],
    ["street_plowed_recently", { lat: 47.56, lng: -52.71, hours: "abc" }],
    ["street_plowed_recently", { lat: 47.56, lng: -52.71, hours: 999 }],
  ] as const) {
    const res = await callMcp(tool, badArgs);
    assert.equal(res.status, 200);
    const text = await res.text();
    assert.match(text, /"isError":true/, `${tool} ${JSON.stringify(badArgs)}`);
  }

  // street_plowed_recently survives one failing PlowSourceOrb and still reports passes from healthy sources
  const base = await setup();
  const router = createPlowRouter(
    {
      readLive: () => base.store.readLive(),
      coverage: async (sourceId: string) => {
        if (sourceId === "cbs") throw new Error("CBS DO unavailable");
        if (sourceId === "st_johns") {
          return [
            {
              sourceId: "st_johns",
              vehicleId: "6819",
              description: "SA PLOW TRUCK",
              vehicleType: "SA PLOW TRUCK",
              coordinates: [
                [-52.71, 47.56],
                [-52.7101, 47.5601],
              ],
              timestamps: [NOW - 60_000, NOW - 30_000],
            },
          ];
        }
        return [];
      },
    } as unknown as Parameters<typeof createPlowRouter>[0],
    undefined,
    { now: () => NOW },
  );

  const partialRes = await router.fetch(
    new Request("https://plow.example/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "street_plowed_recently",
          arguments: { lat: 47.56, lng: -52.71, hours: 6 },
        },
      }),
    }),
  );
  assert.equal(partialRes.status, 200);
  const partialText = await partialRes.text();
  assert.match(partialText, /\\"plowed\\":true/);
});

test("numeric & timestamp edge cases never 500, and 4xx/5xx/POST responses set Cache-Control: no-store", async () => {
  resetRateLimits();
  const { fetch } = await setup();

  // Float limit on /api/cameras/:id/frames truncates cleanly instead of crashing SQLite LIMIT with datatype mismatch
  const framesFloat = await fetch("/api/cameras/nl511%3A7/frames?limit=1.5");
  assert.equal(framesFloat.status, 200);

  // Huge timestamps on /weather-tiles and /api/coverage never throw RangeError: Invalid time value
  const hugeTile = await fetch(
    "/weather-tiles/rate/67553994410557440000/4/1/1.png",
  );
  assert.equal(hugeTile.status, 404);
  const ancientTile = await fetch("/weather-tiles/rate/60000/4/1/1.png");
  assert.equal(ancientTile.status, 404);

  const hugeCoverage = await fetch(
    "/api/coverage?until=99999999999999999999&hours=6",
  );
  assert.equal(hugeCoverage.status, 200); // invalid until falls back to now()
  const hugeSinceCoverage = await fetch(
    "/api/coverage?since=99999999999999999999",
  );
  assert.equal(hugeSinceCoverage.status, 200); // invalid since falls back to default 24h

  // 4xx and 5xx responses must carry Cache-Control: no-store so edges/browsers never cache transient or error states
  for (const [path, expectedStatus] of [
    ["/api/coverage?hours=999", 400],
    ["/api/coverage?bbox=1,2,3", 400],
    ["/api/cameras/missing", 404],
    ["/api/cameras/nl511%3A7/stream", 404],
    ["/api/road-events", 503],
    ["/api/streets/-1/passes", 404],
    ["/api/power/areas/not-a-key", 404],
  ] as const) {
    const res = await fetch(path);
    assert.equal(res.status, expectedStatus, path);
    assert.equal(res.headers.get("Cache-Control"), "no-store", path);
  }

  // Upstream cameraLive 502 must also carry Cache-Control: no-store
  const brokenCam = await setup(
    null,
    (async () =>
      new Response("camera down", { status: 503 })) as typeof globalThis.fetch,
  );
  const live502 = await brokenCam.fetch("/cameras/nl511%3A7/live.jpg");
  assert.equal(live502.status, 502);
  assert.equal(live502.headers.get("Cache-Control"), "no-store");

  // POST /signup JSON responses carry Cache-Control: no-store and enforce per-IP rate limiting
  const signupOk = await fetch("/signup", {
    method: "POST",
    headers: {
      Accept: "application/json",
      "X-Forwarded-For": "198.51.100.88",
    },
    body: new URLSearchParams({ email: "one@example.com" }),
  });
  assert.equal(signupOk.status, 200);
  assert.equal(signupOk.headers.get("Cache-Control"), "no-store");

  // Honeypot bot submissions do not burn IP signup quota
  for (let i = 0; i < 15; i++) {
    const bot = await fetch("/signup", {
      method: "POST",
      headers: {
        Accept: "application/json",
        "X-Forwarded-For": "198.51.100.89",
      },
      body: new URLSearchParams({
        email: `bot${i}@example.com`,
        website: "https://spam.invalid",
      }),
    });
    assert.equal(bot.status, 200);
  }
  for (let i = 0; i < 10; i++) {
    const human = await fetch("/signup", {
      method: "POST",
      headers: {
        Accept: "application/json",
        "X-Forwarded-For": "198.51.100.89",
      },
      body: new URLSearchParams({ email: `human${i}@example.com` }),
    });
    assert.equal(human.status, 200);
  }
  const limitedJson = await fetch("/signup", {
    method: "POST",
    headers: {
      Accept: "application/json",
      "X-Forwarded-For": "198.51.100.89",
    },
    body: new URLSearchParams({ email: "human11@example.com" }),
  });
  assert.equal(limitedJson.status, 429);
  assert.equal(limitedJson.headers.get("Cache-Control"), "no-store");
  assert.ok(limitedJson.headers.get("Retry-After"));

  const limitedHtml = await fetch("/signup", {
    method: "POST",
    headers: { "X-Forwarded-For": "198.51.100.89" },
    body: new URLSearchParams({ email: "human12@example.com" }),
  });
  assert.equal(limitedHtml.status, 429);
  assert.ok(limitedHtml.headers.get("Retry-After"));
  assert.match(await limitedHtml.text(), /Slow down/);

  resetRateLimits();
});

test("PlowOrb enforces per-view ReBAC, strips subscriber token hashes from views, blocks mutations from readOnly WS peers, and bounds coverage timestamps", async () => {
  const mailer = createOutboxMailer(() => NOW);
  const store = await createPlowStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    { bootstrapSuperadminDids: [JACK] },
  );
  const orbEnv = { mailer, origin: "https://plow.example", now: () => NOW };

  await store.subscribe({ email: "secret-hash@example.com" }, orbEnv);
  await store.mutate(
    JACK,
    "grantPlowRole",
    { did: HELPER_DID, relation: "manage_subscribers" },
    orbEnv,
  );

  // 1. View authorization enforces actual ReBAC capabilities, not merely Boolean(did)
  await store.runtime.checkAuthorized(
    { did: null, readOnly: true },
    { kind: "view", name: "live" },
  );
  for (const viewName of ["subscribers", "campaigns", "access"] as const) {
    await assert.rejects(
      store.runtime.checkAuthorized(
        { did: STRANGER_DID },
        { kind: "view", name: viewName },
      ),
      OrbAuthError,
      `stranger must not watch ${viewName}`,
    );
  }
  await store.runtime.checkAuthorized(
    { did: HELPER_DID },
    { kind: "view", name: "subscribers" },
  );
  await store.runtime.checkAuthorized(
    { did: HELPER_DID },
    { kind: "view", name: "campaigns" },
  );
  await assert.rejects(
    store.runtime.checkAuthorized(
      { did: HELPER_DID },
      { kind: "view", name: "access" },
    ),
    OrbAuthError,
  );

  // 2. The `subscribers` view itself strips confirm_token_hash and unsubscribe_token_hash
  const viewRows = await store.runtime.readView("subscribers");
  assert.equal(viewRows.length, 1);
  assert.equal("confirm_token_hash" in viewRows[0]!, false);
  assert.equal("unsubscribe_token_hash" in viewRows[0]!, false);

  // 3. Non-superadmin cannot enumerate another DID's capabilities via getCapabilities
  const selfCaps = await store.runtime.callQuery(
    { did: HELPER_DID },
    "getCapabilities",
    {},
  );
  assert.equal(selfCaps.manageSubscribers, true);
  await assert.rejects(
    store.runtime.callQuery({ did: STRANGER_DID }, "getCapabilities", {
      did: JACK,
    }),
    OrbAuthError,
  );
  const superInspect = await store.runtime.callQuery(
    { did: JACK },
    "getCapabilities",
    { did: HELPER_DID },
  );
  assert.equal(superInspect.manageSubscribers, true);

  // 4. Read-only public WebSocket peers (`{ did: null, readOnly: true }`) cannot invoke public methods over Cap'n Web
  const session = store.runtime.createRpcTarget({
    id: "ws-viewer-1",
    label: "plow-viewer",
    principal: { did: null, readOnly: true },
  });
  try {
    await assert.rejects(
      session.target.call("subscribe", { email: "ws-bypass@example.com" }),
      OrbAuthError,
    );
  } finally {
    session.dispose();
  }

  // 5. PlowSourceOrb rejects out-of-range epoch ms timestamps with OrbValidationError instead of RangeError
  const sourceStore = await createPlowSourceStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    {
      source: getPlowSource("cbs")!,
      fetchFn: async () => Response.json({}),
      operatorDid: JACK,
    },
  );
  await assert.rejects(
    sourceStore.invoke(
      "coverage",
      { since: 8_700_000_000_000_000 },
      { did: JACK },
    ),
    OrbValidationError,
  );

  // Silence unused import warning check: sealSession remains compatible with readSessionFromRequest
  assert.ok(
    buildSessionCookie(
      await sealSession(JACK_SESSION, SECRET),
      "https://plow.harrhy.xyz",
    ),
  );
});

test("every root-relative API and page path in src/client/plow matches plowRoutes", () => {
  const clientDir = join(HUB_ROOT, "src/client/plow");
  const routeRegexes = Object.values(plowRoutes).map((entry) => {
    const src = entry.pattern.source;
    const path = src.startsWith("/") ? src : `/${src}`;
    const pattern = path
      .split("/")
      .map((seg) => {
        if (seg.startsWith("*")) return ".+";
        if (seg.startsWith(":")) return "[^/]+";
        return seg.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      })
      .join("/");
    return new RegExp(`^${pattern}$`);
  });

  const pathLiteralRe =
    /["'`]((?:\/(?:api|replay|mcp|ws|cameras|camera-frames|weather-frames|weather-tiles))(?:[^"'`\s?#]*))/g;
  const checked: string[] = [];
  const failures: string[] = [];

  for (const file of readdirSync(clientDir)) {
    if (!file.endsWith(".ts") && !file.endsWith(".tsx")) continue;
    const src = readFileSync(join(clientDir, file), "utf8");
    for (const match of src.matchAll(pathLiteralRe)) {
      const sample = match[1]!
        .replace(/\$\{[^}]+\}/g, "sample")
        .replace(/\{[^}]+\}/g, "1");
      checked.push(`${file}: ${sample}`);
      if (!routeRegexes.some((re) => re.test(sample))) {
        failures.push(`${file}: ${match[1]} (tested as ${sample})`);
      }
    }
  }

  assert.ok(
    checked.length >= 3,
    `expected client paths, saw ${checked.length}`,
  );
  assert.deepEqual(failures, []);
});

test("Plow Cap'n Web POST /rpc batches concurrent getPlowRpc() calls into one HTTP POST", async () => {
  const { getPlowRpc } = await import("../src/plow/rpc.ts");
  const router = createPlowRouter({
    listCameras: async () => [],
    coverage: async () => [],
  } as unknown as Parameters<typeof createPlowRouter>[0]);
  const realFetch = globalThis.fetch;
  let posts = 0;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    posts += 1;
    const req = new Request(
      typeof input === "string" && input.startsWith("/")
        ? `https://plow.harrhy.xyz${input}`
        : input,
      init,
    );
    return router.fetch(req);
  }) as typeof fetch;

  try {
    // Two independent getPlowRpc() calls in the same microtask tick share one HTTP batch
    const [cams, cov] = await Promise.all([
      getPlowRpc().cameras<{ cameras: unknown[] }>(),
      getPlowRpc().coverage<{ features: unknown[] }>({ hours: 1 }),
    ]);
    assert.equal(posts, 1, "Expected 1 batched POST /rpc for both calls");
    assert.ok(Array.isArray(cams.cameras));
    assert.ok(Array.isArray(cov.features));
  } finally {
    globalThis.fetch = realFetch;
  }
});
