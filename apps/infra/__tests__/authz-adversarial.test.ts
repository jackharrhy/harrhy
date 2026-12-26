import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { EDGE_HOST } from "@harrhy/host";
import { OrbRuntime } from "@harrhy/orbit";
import { sealSession } from "@harrhy/atproto/session";
import type { TelemetryEnv } from "../src/env.ts";
import { createTelemetryRouter } from "../src/router.tsx";
import { createTelemetryStore, TelemetryOrb } from "../src/store.ts";

const SESSION_SECRET = "infra-adversarial-authz-secret-32b!!";
const OPERATOR_DID = "did:plc:jackoperator";
const NON_OPERATOR_DID = "did:plc:nonoperator";
const INGEST_TOKEN = "telemetry-ingest-shared-bearer-token";

async function mintToken(
  did: string,
  options?: { secret?: string; ttlSeconds?: number },
): Promise<string> {
  return sealSession(
    {
      did,
      handle: did === OPERATOR_DID ? "jack.harrhy.xyz" : "mallory.harrhy.xyz",
      accessJwt: "access-jwt",
      refreshJwt: "refresh-jwt",
      pdsUrl: "https://pds.harrhy.xyz",
      isLocal: true,
    },
    options?.secret ?? SESSION_SECRET,
    options?.ttlSeconds,
  );
}

function createInfraAdversarialHarness(overrides?: Partial<TelemetryEnv>) {
  const runtime = new OrbRuntime(new DatabaseSync(":memory:"), TelemetryOrb, {
    pollIntervalMs: 0,
    authorize: () => true,
  });

  const bucketObjects = new Map<
    string,
    {
      body: string | Uint8Array;
      contentType?: string;
      contentEncoding?: string;
    }
  >();
  const bucketGetCalls: string[] = [];

  const validArchiveKey = "logs/2026/12/26/19/1766778869000-abcd1234.ndjson";
  bucketObjects.set(validArchiveKey, {
    body: '{"operation":"hub.test","outcome":"ok"}\n',
    contentType: "application/x-ndjson; charset=utf-8",
  });
  bucketObjects.set("secret", {
    body: "TOP_SECRET_ROOT_OBJECT",
    contentType: "text/plain",
  });
  bucketObjects.set("other/file.json", {
    body: '{"secret":true}',
    contentType: "application/json",
  });
  bucketObjects.set("geo/dbip-city.mmdb", {
    body: new Uint8Array([0xde, 0xad, 0xbe, 0xef]),
    contentType: "application/octet-stream",
  });
  bucketObjects.set("logs-evil/leak.ndjson", {
    body: '{"leaked":true}\n',
  });

  const bucket = {
    async put(
      key: string,
      value: string | ArrayBuffer | ArrayBufferView,
      opts?: {
        httpMetadata?: { contentType?: string; contentEncoding?: string };
      },
    ) {
      const body =
        typeof value === "string"
          ? value
          : value instanceof ArrayBuffer
            ? new Uint8Array(value)
            : new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
      bucketObjects.set(key, {
        body,
        contentType: opts?.httpMetadata?.contentType,
        contentEncoding: opts?.httpMetadata?.contentEncoding,
      });
    },
    async head(key: string) {
      return bucketObjects.has(key) ? { key } : null;
    },
    async get(key: string) {
      bucketGetCalls.push(key);
      const found = bucketObjects.get(key);
      if (!found) return null;
      return {
        body: found.body,
        httpMetadata: {
          contentType: found.contentType,
          contentEncoding: found.contentEncoding,
        },
      };
    },
  };

  let wsUpgradeReached = false;
  const store = createTelemetryStore(runtime, {
    defaultGear: "cruise",
    bucket,
  });

  const stub = Object.assign(Object.create(store), store, {
    async fetch() {
      wsUpgradeReached = true;
      return new Response("ws-upgraded", { status: 200 });
    },
  });

  const env: TelemetryEnv = {
    NODE_ENV: "production",
    ORBIT_HANDLE_DOMAIN: "harrhy.xyz",
    ORBIT_SESSION_SECRET: SESSION_SECRET,
    ORBIT_HUB_OWNER_DID: OPERATOR_DID,
    TELEMETRY_TOKEN: INGEST_TOKEN,
    INFRA_ORBS: {
      idFromName: () => "default" as unknown as DurableObjectId,
      get: () => stub as never,
    } as unknown as TelemetryEnv["INFRA_ORBS"],
    TELEMETRY_BUCKET: bucket as unknown as R2Bucket,
    ...overrides,
  };

  const router = createTelemetryRouter(env);

  return {
    env,
    router,
    store,
    validArchiveKey,
    bucketGetCalls,
    get wsUpgradeReached() {
      return wsUpgradeReached;
    },
  };
}

test("1. Unauthenticated and non-operator signed-in DIDs are denied across /, /stream, /budget, /api/policy, /api/archives/object, /ws, and /mcp", async () => {
  const { router, store, validArchiveKey, bucketGetCalls, wsUpgradeReached } =
    createInfraAdversarialHarness();

  const operatorToken = await mintToken(OPERATOR_DID);
  const nonOperatorToken = await mintToken(NON_OPERATOR_DID);
  const expiredOperatorToken = await mintToken(OPERATOR_DID, {
    ttlSeconds: -120,
  });
  const wrongSecretOperatorToken = await mintToken(OPERATOR_DID, {
    secret: "wrong-secret-key-for-infra-32b!!",
  });
  const [payloadB64, sigB64] = operatorToken.split(".");
  assert.ok(payloadB64 && sigB64);
  const tamperedToken = `${payloadB64}.${sigB64[0] === "A" ? "B" : "A"}${sigB64.slice(1)}`;

  const apiAndSocketTargets: Array<{
    label: string;
    method: string;
    path: string;
    headers?: Record<string, string>;
    body?: string;
  }> = [
    {
      label: "POST /api/policy",
      method: "POST",
      path: "/api/policy",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://infra.harrhy.xyz",
      },
      body: JSON.stringify({ service: "hub", gear: "shed" }),
    },
    {
      label: "GET /api/archives/object",
      method: "GET",
      path: `/api/archives/object?key=${encodeURIComponent(validArchiveKey)}`,
    },
    {
      label: "GET /ws",
      method: "GET",
      path: "/ws",
      headers: {
        Upgrade: "websocket",
        Origin: "https://infra.harrhy.xyz",
      },
    },
    {
      label: "POST /mcp",
      method: "POST",
      path: "/mcp",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Origin: "https://infra.harrhy.xyz",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/list",
        params: {},
      }),
    },
    {
      label: "GET /mcp",
      method: "GET",
      path: "/mcp",
    },
    {
      label: "GET /api/events",
      method: "GET",
      path: "/api/events",
    },
    {
      label: "GET /api/budget",
      method: "GET",
      path: "/api/budget",
    },
    {
      label: "GET /api/archives",
      method: "GET",
      path: "/api/archives",
    },
    {
      label: "POST /api/flush",
      method: "POST",
      path: "/api/flush",
      headers: { Origin: "https://infra.harrhy.xyz" },
    },
    {
      label: "GET /api/analytics",
      method: "GET",
      path: "/api/analytics?site=all&days=7",
    },
    {
      label: "GET /v1/policy",
      method: "GET",
      path: "/v1/policy",
    },
  ];

  const uiPageTargets = ["/", "/stream", "/budget", "/hosts", "/analytics"];

  // ── 1A. Unauthenticated & malformed/expired credentials ───────────────
  const unauthCredentialSets: Array<{
    name: string;
    headers: Record<string, string>;
  }> = [
    { name: "no credentials", headers: {} },
    { name: "empty Bearer", headers: { Authorization: "Bearer    " } },
    { name: "garbage Bearer", headers: { Authorization: "Bearer not-a-jwt" } },
    {
      name: "Basic auth with operator token",
      headers: { Authorization: `Basic ${operatorToken}` },
    },
    {
      name: "expired operator Bearer",
      headers: { Authorization: `Bearer ${expiredOperatorToken}` },
    },
    {
      name: "wrong-secret operator Bearer",
      headers: { Authorization: `Bearer ${wrongSecretOperatorToken}` },
    },
    {
      name: "tampered operator Bearer",
      headers: { Authorization: `Bearer ${tamperedToken}` },
    },
    {
      name: "expired __Host-harrhy_session cookie",
      headers: {
        Cookie: `__Host-harrhy_session=${encodeURIComponent(expiredOperatorToken)}`,
      },
    },
    {
      name: "non-__Host- harrhy_session cookie on HTTPS",
      headers: {
        Cookie: `harrhy_session=${encodeURIComponent(operatorToken)}`,
      },
    },
  ];

  for (const cred of unauthCredentialSets) {
    for (const target of apiAndSocketTargets) {
      const res = await router.fetch(
        new Request(`https://infra.harrhy.xyz${target.path}`, {
          method: target.method,
          headers: { ...target.headers, ...cred.headers },
          ...(target.body ? { body: target.body } : {}),
        }),
      );
      assert.equal(
        res.status,
        401,
        `Expected 401 on ${target.label} with ${cred.name}, got ${res.status}`,
      );
    }

    for (const page of uiPageTargets) {
      const res = await router.fetch(
        new Request(`https://infra.harrhy.xyz${page}`, {
          headers: cred.headers,
        }),
      );
      // UI pages never render telemetry HTML when unauthenticated; they bounce (303) to auth.harrhy.xyz
      assert.equal(
        res.status,
        303,
        `Expected 303 auth bounce on GET ${page} with ${cred.name}, got ${res.status}`,
      );
      assert.match(
        res.headers.get("Location") ?? "",
        /^https:\/\/auth\.harrhy\.xyz\/bounce\?next=/,
      );
    }
  }

  // ── 1B. Non-operator signed-in DID (both Cookie and Bearer) -> 403 ────
  const nonOpCredentialSets: Array<{
    name: string;
    headers: Record<string, string>;
  }> = [
    {
      name: "non-operator __Host-harrhy_session cookie",
      headers: {
        Cookie: `__Host-harrhy_session=${encodeURIComponent(nonOperatorToken)}`,
      },
    },
    {
      name: "non-operator Authorization: Bearer",
      headers: {
        Authorization: `Bearer ${nonOperatorToken}`,
      },
    },
  ];

  for (const cred of nonOpCredentialSets) {
    for (const page of uiPageTargets) {
      const res = await router.fetch(
        new Request(`https://infra.harrhy.xyz${page}`, {
          headers: cred.headers,
        }),
      );
      assert.equal(
        res.status,
        403,
        `Expected 403 on UI route GET ${page} for ${cred.name}, got ${res.status}`,
      );
      const html = await res.text();
      assert.match(html, /operator only/i);
    }

    for (const target of apiAndSocketTargets) {
      const res = await router.fetch(
        new Request(`https://infra.harrhy.xyz${target.path}`, {
          method: target.method,
          headers: { ...target.headers, ...cred.headers },
          ...(target.body ? { body: target.body } : {}),
        }),
      );
      assert.equal(
        res.status,
        403,
        `Expected 403 on ${target.label} for ${cred.name}, got ${res.status}`,
      );
      const body = (await res.json()) as { error?: string };
      assert.equal(body.error, "forbidden");
    }
  }

  // Confirm no policy, archive read, or WebSocket upgrade occurred during unauthorized probes
  assert.deepEqual(await store.listPolicies(), []);
  assert.deepEqual(bucketGetCalls, []);
  assert.equal(wsUpgradeReached, false);

  // ── 1C. Misconfigured secret/owner fails closed (503) & INFRA_DEV_ALLOW_UNAUTH ignored in production
  const prodWithDevFlag = createInfraAdversarialHarness({
    NODE_ENV: "production",
    INFRA_DEV_ALLOW_UNAUTH: "1",
  });
  assert.equal(
    (
      await prodWithDevFlag.router.fetch(
        new Request("https://infra.harrhy.xyz/api/budget"),
      )
    ).status,
    401,
  );
  assert.equal(
    (
      await prodWithDevFlag.router.fetch(
        new Request("https://infra.harrhy.xyz/budget", {
          headers: {
            Cookie: `__Host-harrhy_session=${encodeURIComponent(nonOperatorToken)}`,
          },
        }),
      )
    ).status,
    403,
  );

  const missingOwner = createInfraAdversarialHarness({
    ORBIT_HUB_OWNER_DID: "",
  });
  assert.equal(
    (
      await missingOwner.router.fetch(
        new Request("https://infra.harrhy.xyz/", {
          headers: {
            Cookie: `__Host-harrhy_session=${encodeURIComponent(operatorToken)}`,
          },
        }),
      )
    ).status,
    503,
  );
  assert.equal(
    (
      await missingOwner.router.fetch(
        new Request("https://infra.harrhy.xyz/api/policy", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${operatorToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ service: "hub", gear: "eco" }),
        }),
      )
    ).status,
    503,
  );
});

test("2. /v1/logs & /v1/host reject missing/wrong Bearer tokens (including operator sessions), and /api/simulate is disabled in production even for operator", async () => {
  const { router, store } = createInfraAdversarialHarness({
    NODE_ENV: "production",
    // Even if INFRA_DEV_ALLOW_UNAUTH is accidentally set, NODE_ENV=production MUST disable /api/simulate
    INFRA_DEV_ALLOW_UNAUTH: "1",
  });

  const operatorToken = await mintToken(OPERATOR_DID);
  const nonOperatorToken = await mintToken(NON_OPERATOR_DID);
  const operatorCookie = `__Host-harrhy_session=${encodeURIComponent(operatorToken)}`;

  const validLogBody = JSON.stringify([
    {
      ts: Date.now(),
      service: "hub",
      environment: "production",
      "event.kind": "request",
      operation: "hub.test",
      outcome: "ok",
    },
  ]);

  const validHostBody = JSON.stringify({
    host: EDGE_HOST,
    ts: Date.now(),
    intervalS: 30,
    uptimeS: 600,
    cpus: 4,
    load: [0.1, 0.1, 0.1],
    cpuPct: 5,
    mem: {
      totalB: 8_000_000_000,
      availableB: 7_000_000_000,
      swapTotalB: 0,
      swapUsedB: 0,
    },
    disk: { totalB: 100_000_000, usedB: 20_000_000 },
    disks: [{ mount: "/", totalB: 100_000_000, usedB: 20_000_000 }],
    dataDirs: [],
    net: [],
    units: [],
    peers: [],
    caddyRequests: {},
  });

  // Missing, wrong, Basic, non-operator Bearer, and even valid operator session cookie/Bearer
  // MUST be rejected on /v1/logs and /v1/host (which accept ONLY TELEMETRY_TOKEN)
  const badIngestHeaders: Array<Record<string, string>> = [
    {},
    { Authorization: "" },
    { Authorization: "Bearer" },
    { Authorization: "Bearer   " },
    { Authorization: "Bearer wrong-ingest-token" },
    { Authorization: `Bearer ${INGEST_TOKEN}-extra` },
    { Authorization: `Basic ${INGEST_TOKEN}` },
    { Authorization: `Bearer ${nonOperatorToken}` },
    { Authorization: `Bearer ${operatorToken}` },
    { Cookie: operatorCookie, Origin: "https://infra.harrhy.xyz" },
  ];

  for (const headers of badIngestHeaders) {
    const logsRes = await router.fetch(
      new Request("https://infra.harrhy.xyz/v1/logs", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: validLogBody,
      }),
    );
    assert.equal(logsRes.status, 401);

    const hostRes = await router.fetch(
      new Request("https://infra.harrhy.xyz/v1/host", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: validHostBody,
      }),
    );
    assert.equal(hostRes.status, 401);
  }

  assert.equal((await store.getStats()).totalBuffered, 0);

  // Conversely, the shared TELEMETRY_TOKEN CANNOT access operator-only control endpoints!
  for (const opOnlyReq of [
    new Request("https://infra.harrhy.xyz/api/policy", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${INGEST_TOKEN}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ service: "hub", gear: "shed" }),
    }),
    new Request(
      "https://infra.harrhy.xyz/api/archives/object?key=logs/2026/12/26/19/1766778869000-abcd1234.ndjson",
      {
        headers: { Authorization: `Bearer ${INGEST_TOKEN}` },
      },
    ),
    new Request("https://infra.harrhy.xyz/api/events", {
      headers: { Authorization: `Bearer ${INGEST_TOKEN}` },
    }),
    new Request("https://infra.harrhy.xyz/ws", {
      headers: {
        Authorization: `Bearer ${INGEST_TOKEN}`,
        Upgrade: "websocket",
      },
    }),
  ]) {
    const res = await router.fetch(opOnlyReq);
    assert.equal(
      res.status,
      401,
      `Ingest token must be rejected on operator-only ${opOnlyReq.url}`,
    );
  }

  // Valid TELEMETRY_TOKEN succeeds on /v1/logs and /v1/host
  const okLogs = await router.fetch(
    new Request("https://infra.harrhy.xyz/v1/logs", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${INGEST_TOKEN}`,
        "Content-Type": "application/json",
      },
      body: validLogBody,
    }),
  );
  assert.equal(okLogs.status, 200);

  const okHost = await router.fetch(
    new Request("https://infra.harrhy.xyz/v1/host", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${INGEST_TOKEN}`,
        "Content-Type": "application/json",
      },
      body: validHostBody,
    }),
  );
  assert.equal(okHost.status, 200);
  assert.equal((await store.getStats()).totalBuffered, 1);

  // `/api/simulate` is disabled (403) in production (`NODE_ENV=production`) even for the operator
  const simulateHeaderCases: Array<Record<string, string>> = [
    { Authorization: `Bearer ${operatorToken}` },
    { Cookie: operatorCookie, Origin: "https://infra.harrhy.xyz" },
    { Authorization: `Bearer ${INGEST_TOKEN}` },
    {},
  ];
  for (const authHeaders of simulateHeaderCases) {
    const simRes = await router.fetch(
      new Request("https://infra.harrhy.xyz/api/simulate", {
        method: "POST",
        headers: authHeaders,
      }),
    );
    assert.equal(
      simRes.status,
      403,
      "Expected /api/simulate to return 403 in production",
    );
    const body = (await simRes.json()) as { error?: string };
    assert.match(body.error ?? "", /local dev mode/i);
  }
  assert.equal(
    (await store.getStats()).totalBuffered,
    1,
    "/api/simulate must not ingest events in production",
  );
});

test("3. /api/archives/object rejects path traversal and non-logs prefix escapes even for the authenticated operator", async () => {
  const { router, validArchiveKey, bucketGetCalls } =
    createInfraAdversarialHarness();
  const operatorToken = await mintToken(OPERATOR_DID);
  const authHeaders = { Authorization: `Bearer ${operatorToken}` };

  const adversarialKeys = [
    "",
    "   ",
    "secret",
    "other/file.json",
    "/other/file.json",
    "geo/dbip-city.mmdb",
    "logs-evil/leak.ndjson",
    "logs",
    "logs/",
    "/logs/",
    "logs/.",
    "logs/..",
    "logs/../../secret",
    "/logs/../../secret",
    "logs/../other/file.json",
    "logs/2026/../../../secret",
    "logs/2026/../../geo/dbip-city.mmdb",
    "logs/./2026/12/26/file.ndjson",
    "logs//2026/12/26/file.ndjson",
    "logs\\..\\..\\secret",
    "logs/..\\secret",
    "logs/%2e%2e/secret",
    "logs/%252e%252e/secret",
    "logs/..%2fsecret",
    "logs/file\0.ndjson",
  ];

  for (const evilKey of adversarialKeys) {
    const res = await router.fetch(
      new Request(
        `https://infra.harrhy.xyz/api/archives/object?key=${encodeURIComponent(evilKey)}`,
        { headers: authHeaders },
      ),
    );
    assert.equal(
      res.status,
      400,
      `Expected 400 Invalid archive key for key=${JSON.stringify(evilKey)}, got ${res.status}`,
    );
  }

  // Raw unencoded query variants (`?key=logs/%2e%2e/secret`, `?key=logs/..%2Fsecret`, missing `?key`)
  for (const rawQuery of [
    "",
    "?key=",
    "?key=logs/%2e%2e/secret",
    "?key=logs/%2E%2E/%2E%2E/secret",
    "?key=logs/%252e%252e/secret",
    "?key=logs/..%5csecret",
    "?key=logs/file%00.ndjson",
  ]) {
    const res = await router.fetch(
      new Request(`https://infra.harrhy.xyz/api/archives/object${rawQuery}`, {
        headers: authHeaders,
      }),
    );
    assert.equal(
      res.status,
      400,
      `Expected 400 Invalid archive key for raw query ${rawQuery}, got ${res.status}`,
    );
  }

  // Zero R2 `.get()` calls were issued for any rejected key
  assert.deepEqual(bucketGetCalls, []);

  // Control check: legitimate `logs/...` archive key succeeds for operator with nosniff + no-store
  const okRes = await router.fetch(
    new Request(
      `https://infra.harrhy.xyz/api/archives/object?key=${encodeURIComponent(validArchiveKey)}`,
      { headers: authHeaders },
    ),
  );
  assert.equal(okRes.status, 200);
  assert.equal(okRes.headers.get("Cache-Control"), "no-store");
  assert.equal(okRes.headers.get("X-Content-Type-Options"), "nosniff");
  assert.match(await okRes.text(), /"operation":"hub\.test"/);
  assert.deepEqual(bucketGetCalls, [validArchiveKey]);
});
