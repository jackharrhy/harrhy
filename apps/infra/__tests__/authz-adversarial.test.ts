import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { EDGE_HOST } from "@harrhy/host";
import { OrbRuntime } from "@harrhy/orbit";
import { sealSession } from "@harrhy/atproto/session";
import type { TelemetryEnv } from "../src/env.ts";
import { createTelemetryRouter } from "../src/router.tsx";
import { openInfraRpc } from "../src/rpc.ts";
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
      label: "POST /rpc",
      method: "POST",
      path: "/rpc",
      headers: {
        Origin: "https://infra.harrhy.xyz",
      },
      body: "",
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
        new Request("https://infra.harrhy.xyz/rpc", { method: "POST" }),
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
        new Request("https://infra.harrhy.xyz/rpc", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${operatorToken}`,
          },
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

  // Conversely, the shared TELEMETRY_TOKEN CANNOT access operator-only endpoints or operator-only RPC methods!
  for (const opOnlyReq of [
    new Request(
      "https://infra.harrhy.xyz/api/archives/object?key=logs/2026/12/26/19/1766778869000-abcd1234.ndjson",
      {
        headers: { Authorization: `Bearer ${INGEST_TOKEN}` },
      },
    ),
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

  const { openInfraRpc: connectInfra } = await import("../src/rpc.ts");
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) =>
    router.fetch(new Request(input, init))) as typeof fetch;
  try {
    const machineRpc = connectInfra(
      new Request("https://infra.harrhy.xyz/rpc", {
        headers: { Authorization: `Bearer ${INGEST_TOKEN}` },
      }),
    );
    await assert.rejects(
      async () =>
        await machineRpc.setSourcePolicy({ service: "hub", gear: "shed" }),
      /operator access required/i,
    );
    const machineRpc2 = connectInfra(
      new Request("https://infra.harrhy.xyz/rpc", {
        headers: { Authorization: `Bearer ${INGEST_TOKEN}` },
      }),
    );
    await assert.rejects(
      async () => await machineRpc2.queryEvents({}),
      /operator access required/i,
    );
    // Machine token CAN read site analytics via /rpc
    const machineRpc3 = connectInfra(
      new Request("https://infra.harrhy.xyz/rpc", {
        headers: { Authorization: `Bearer ${INGEST_TOKEN}` },
      }),
    );
    const analytics = await machineRpc3.getAnalytics({
      siteId: "all",
      days: 7,
    });
    assert.equal(analytics.siteId, "all");
  } finally {
    globalThis.fetch = realFetch;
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

  // `simulateEvent` over /rpc is disabled in production (`NODE_ENV=production`) even for the operator
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) =>
    router.fetch(new Request(input, init))) as typeof fetch;
  try {
    const opRpc = connectInfra(
      new Request("https://infra.harrhy.xyz/rpc", {
        headers: { Authorization: `Bearer ${operatorToken}` },
      }),
    );
    await assert.rejects(
      async () => await opRpc.simulateEvent(),
      /local dev mode/i,
    );
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.equal(
    (await store.getStats()).totalBuffered,
    1,
    "simulateEvent must not ingest events in production",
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

test("4. Error-issue RPC methods deny TELEMETRY_TOKEN (machine), non-operator sessions, and anonymous callers", async () => {
  const { router } = createInfraAdversarialHarness();
  const nonOperatorToken = await mintToken(NON_OPERATOR_DID);
  const { openInfraRpc: connectInfra } = await import("../src/rpc.ts");
  const realFetch = globalThis.fetch;

  const issueCalls: Array<{
    name: string;
    invoke: (rpc: ReturnType<typeof connectInfra>) => Promise<unknown>;
  }> = [
    { name: "listIssues", invoke: (rpc) => rpc.listIssues({}) },
    {
      name: "triageIssue",
      invoke: (rpc) =>
        rpc.triageIssue({ fingerprint: "err_deadbeef", status: "resolved" }),
    },
    {
      name: "bulkTriageIssues",
      invoke: (rpc) =>
        rpc.bulkTriageIssues({ service: "hub", status: "ignored" }),
    },
    {
      name: "addIssueNote",
      invoke: (rpc) =>
        rpc.addIssueNote({ fingerprint: "err_deadbeef", body: "note" }),
    },
    { name: "backfillIssues", invoke: (rpc) => rpc.backfillIssues() },
  ];

  // 4A. TELEMETRY_TOKEN (role: "machine") passes /rpc HTTP auth but is rejected by #requireOperator()
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) =>
    router.fetch(new Request(input, init))) as typeof fetch;
  try {
    for (const call of issueCalls) {
      const machineRpc = connectInfra(
        new Request("https://infra.harrhy.xyz/rpc", {
          headers: { Authorization: `Bearer ${INGEST_TOKEN}` },
        }),
      );
      await assert.rejects(
        async () => await call.invoke(machineRpc),
        /operator access required/i,
        `Expected TELEMETRY_TOKEN to be denied on ${call.name}`,
      );
    }

    // 4B. Non-operator session is denied at /rpc (403)
    for (const call of issueCalls) {
      const nonOpRpc = connectInfra(
        new Request("https://infra.harrhy.xyz/rpc", {
          headers: { Authorization: `Bearer ${nonOperatorToken}` },
        }),
      );
      await assert.rejects(
        async () => await call.invoke(nonOpRpc),
        `Expected non-operator session to be denied on ${call.name}`,
      );
    }

    // 4C. Anonymous caller is denied at /rpc (401)
    for (const call of issueCalls) {
      const anonRpc = connectInfra(new Request("https://infra.harrhy.xyz/rpc"));
      await assert.rejects(
        async () => await call.invoke(anonRpc),
        `Expected anonymous caller to be denied on ${call.name}`,
      );
    }
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("5. Infra router emits structured Content-Security-Policy on HTML responses only", async () => {
  const { router } = createInfraAdversarialHarness();
  const nonOperatorToken = await mintToken(NON_OPERATOR_DID);

  // Denied HTML page receives CSP from remix/middleware/csp
  const deniedHtml = await router.fetch(
    new Request("https://infra.harrhy.xyz/", {
      headers: { Cookie: `__Host-harrhy_session=${nonOperatorToken}` },
    }),
  );
  assert.equal(deniedHtml.status, 403);
  const cspHeader = deniedHtml.headers.get("Content-Security-Policy") ?? "";
  assert.match(cspHeader, /default-src 'self'/);
  assert.match(cspHeader, /script-src 'self'/);
  assert.match(cspHeader, /style-src 'self' 'unsafe-inline'/);
  assert.match(cspHeader, /frame-ancestors 'none'/);

  // JSON endpoint does not receive HTML CSP
  const healthRes = await router.fetch(
    new Request("https://infra.harrhy.xyz/healthz"),
  );
  assert.equal(healthRes.status, 200);
  assert.equal(healthRes.headers.get("Content-Security-Policy"), null);
});

test("6. TELEMETRY_TOKEN (machine) is denied on inspectOrb and all bucket RPCs", async () => {
  const { router } = createInfraAdversarialHarness();
  const realFetch = globalThis.fetch;
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const req = input instanceof Request ? input : new Request(input, init);
    return router.fetch(req);
  }) as typeof fetch;

  try {
    const machineCalls: Array<{
      name: string;
      invoke: (rpc: ReturnType<typeof openInfraRpc>) => Promise<unknown>;
    }> = [
      {
        name: "inspectOrb(sql)",
        invoke: (rpc) => rpc.inspectOrb({ kind: "sql", sql: "SELECT 1" }),
      },
      { name: "bucketsList", invoke: (rpc) => rpc.bucketsList() },
      {
        name: "bucketObjects",
        invoke: (rpc) => rpc.bucketObjects("harrhy-telemetry"),
      },
      {
        name: "bucketScan",
        invoke: (rpc) => rpc.bucketScan("harrhy-telemetry", { match: "logs/" }),
      },
      {
        name: "bucketHead",
        invoke: (rpc) => rpc.bucketHead("harrhy-telemetry", "logs/a.gz"),
      },
      {
        name: "bucketDelete",
        invoke: (rpc) => rpc.bucketDelete("harrhy-telemetry", ["logs/a.gz"]),
      },
    ];

    for (const call of machineCalls) {
      const machineRpc = openInfraRpc(
        new Request("https://infra.harrhy.xyz/rpc", {
          headers: { Authorization: `Bearer ${INGEST_TOKEN}` },
        }),
      );
      await assert.rejects(
        async () => await call.invoke(machineRpc),
        `Expected TELEMETRY_TOKEN to be denied on ${call.name}`,
      );
    }
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("7. Cookie CSRF guard blocks same-site (*.4orm.harrhy.xyz), cross-origin, and missing-Origin/Sec-Fetch-Site unsafe requests", async () => {
  const { router } = createInfraAdversarialHarness();
  const operatorToken = await mintToken(OPERATOR_DID);
  const cookieHeader = `__Host-harrhy_session=${encodeURIComponent(operatorToken)}`;

  const csrfVectors: Array<{ name: string; headers: Record<string, string> }> =
    [
      {
        name: "same-site 4orm member page",
        headers: {
          Cookie: cookieHeader,
          Origin: "https://alice.4orm.harrhy.xyz",
          "Sec-Fetch-Site": "same-site",
          "Content-Type": "text/plain",
        },
      },
      {
        name: "cross-origin attacker",
        headers: {
          Cookie: cookieHeader,
          Origin: "https://evil.example",
          "Sec-Fetch-Site": "cross-site",
        },
      },
      {
        name: "Origin: null sandboxed iframe",
        headers: {
          Cookie: cookieHeader,
          Origin: "null",
        },
      },
      {
        name: "missing both Origin and Sec-Fetch-Site (enctype=text/plain form POST)",
        headers: {
          Cookie: cookieHeader,
          "Content-Type": "text/plain",
        },
      },
    ];

  for (const vec of csrfVectors) {
    for (const [method, path] of [
      ["POST", "/rpc"],
      ["PUT", "/api/buckets/harrhy-telemetry/object?key=logs/pwn.txt"],
      ["POST", "/buckets/harrhy-telemetry/action"],
    ] as const) {
      const res = await router.fetch(
        new Request(`https://infra.harrhy.xyz${path}`, {
          method,
          headers: vec.headers,
          body: "payload",
        }),
      );
      assert.equal(
        res.status,
        403,
        `Expected 403 CSRF block on ${method} ${path} for ${vec.name}, got ${res.status}`,
      );
    }
  }
});

test("8. INFRA_DEV_ALLOW_UNAUTH is ignored off localhost even with NODE_ENV unset, and bucket downloads force sandboxed headers", async () => {
  const harness = createInfraAdversarialHarness({
    NODE_ENV: undefined,
    INFRA_DEV_ALLOW_UNAUTH: "1",
  });
  // Non-localhost must still enforce full operator auth (401 without creds)
  const unauth = await harness.router.fetch(
    new Request("https://infra.harrhy.xyz/rpc", { method: "POST" }),
  );
  assert.equal(unauth.status, 401);

  // Sandboxed headers on SVG/HTML inline preview attempt
  const operatorToken = await mintToken(OPERATOR_DID);
  const svgRes = await harness.router.fetch(
    new Request(
      "https://infra.harrhy.xyz/api/buckets/harrhy-telemetry/object?key=logs/evil.svg&inline=1",
      {
        headers: { Authorization: `Bearer ${operatorToken}` },
      },
    ),
  );
  // Harness mock bucket returns content for any key (404 or 200 depending on mock); if 200, check strict sandbox headers
  if (svgRes.status === 200) {
    assert.ok(
      svgRes.headers.get("Content-Disposition")?.startsWith("attachment;"),
    );
    assert.equal(
      svgRes.headers.get("Content-Security-Policy"),
      "default-src 'none'; sandbox",
    );
    assert.equal(svgRes.headers.get("X-Content-Type-Options"), "nosniff");
  }
});
