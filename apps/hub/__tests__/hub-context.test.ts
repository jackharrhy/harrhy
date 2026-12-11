import assert from "node:assert/strict";
import test from "node:test";
import { createHubContext, redact, reveal } from "../src/context.ts";
import type { HubEnv } from "../src/env.ts";

test("Redacted hides secrets across String and JSON.stringify", () => {
  const secret = redact("super-secret-token-123");
  assert.equal(String(secret), "[REDACTED]");
  assert.equal(secret.toString(), "[REDACTED]");
  assert.equal(JSON.stringify({ secret }), '{"secret":"[REDACTED]"}');
  assert.equal(reveal(secret), "super-secret-token-123");
});

test("createHubContext memoizes SiteViews per request and invalidates after mutations", async () => {
  let getViewsCalls = 0;
  let rpcCalls = 0;

  const fakeEnv = {
    SITE_ORBS: {
      idFromName: (name: string) => name,
      get: () => ({
        async getViews() {
          getViewsCalls++;
          return { pages: [], settings: {}, members: [], assets: [] };
        },
        async callRpc() {
          rpcCalls++;
          return { ok: true, status: 200, result: { ok: true } };
        },
      }),
    },
    ORBIT_SESSION_SECRET: "top-secret-cookie-key",
    JACKHARRHY_LASTFM_API_KEY: "lastfm-secret",
    TELEMETRY_TOKEN: "tel-secret",
  } as unknown as HubEnv;

  const hub = createHubContext(fakeEnv);

  // Secrets are redacted at rest and revealable only explicitly
  assert.equal(
    JSON.stringify(hub.secrets),
    '{"sessionSecret":"[REDACTED]","lastFmApiKey":"[REDACTED]","telemetryToken":"[REDACTED]"}',
  );
  assert.equal(reveal(hub.secrets.sessionSecret), "top-secret-cookie-key");
  assert.equal(reveal(hub.secrets.lastFmApiKey!), "lastfm-secret");

  // Concurrent + repeated calls within one request share a single DO RPC
  const [v1, v2] = await Promise.all([
    hub.sites.getViews("jack"),
    hub.sites.getViews("jack"),
  ]);
  const v3 = await hub.sites.getViews("jack");
  assert.equal(v1, v2);
  assert.equal(v2, v3);
  assert.equal(getViewsCalls, 1);

  // Mutations via hub.sites.callRpc automatically invalidate the per-request memo
  await hub.sites.callRpc(
    "jack",
    { did: "did:plc:jack", handle: "jack.harrhy.xyz" },
    "savePage",
    {},
  );
  assert.equal(rpcCalls, 1);
  await hub.sites.getViews("jack");
  assert.equal(getViewsCalls, 2);
});
