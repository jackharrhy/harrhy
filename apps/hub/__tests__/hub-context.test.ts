import assert from "node:assert/strict";
import test from "node:test";
import bcrypt from "bcryptjs";
import { createHubContext, redact, reveal } from "../src/context.ts";
import {
  accountAliasKvKey,
  verifyLegacyPasswordHash,
} from "../src/shared/legacy-password.ts";
import { resolvePublicRequestUrl } from "@harrhy/orbit/http";
import { getSessionSecret, isDevLocalPds, type HubEnv } from "../src/env.ts";
import { getCookieDomain, isAllowedBounceOrigin } from "../src/host-routing.ts";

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

  const siteOrbStub = {
    async getViews() {
      getViewsCalls++;
      return { pages: [], settings: {}, members: [], assets: [] };
    },
    async callRpc() {
      rpcCalls++;
      return { ok: true, status: 200, result: { ok: true } };
    },
  };

  const fakeEnv = {
    SITE_ORBS: {
      idFromName: (name: string) => name,
      get: () => siteOrbStub,
      getByName: () => siteOrbStub,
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

test("isDevLocalPds and getSessionSecret fail closed outside explicit local dev", () => {
  // Missing ORBIT_PDS_URL must never activate dev mode
  assert.equal(isDevLocalPds({} as HubEnv), false);
  assert.throws(() => getSessionSecret({} as HubEnv), /ORBIT_SESSION_SECRET/);

  // Explicit ORBIT_DEV_LOCAL_PDS=1 works only when not in production
  assert.equal(isDevLocalPds({ ORBIT_DEV_LOCAL_PDS: "1" } as HubEnv), true);
  assert.equal(
    isDevLocalPds({
      ORBIT_DEV_LOCAL_PDS: "1",
      NODE_ENV: "production",
    } as HubEnv),
    false,
  );
  assert.equal(
    isDevLocalPds({
      ORBIT_DEV_LOCAL_PDS: "1",
      BASE_URL: "https://harrhy.xyz",
    } as HubEnv),
    false,
  );
});

test("isAllowedBounceOrigin blocks localhost outside dev mode and resolvePublicRequestUrl honors X-Forwarded-Proto", () => {
  const prodEnv = {
    NODE_ENV: "production",
    ORBIT_HANDLE_DOMAIN: "harrhy.xyz",
  } as HubEnv;
  const reqUrl = new URL("https://auth.harrhy.xyz/bounce");

  assert.equal(
    isAllowedBounceOrigin(prodEnv, "http://localhost:3000", reqUrl),
    false,
  );
  assert.equal(
    isAllowedBounceOrigin(prodEnv, "https://teacms.harrhy.xyz", reqUrl),
    true,
  );
  assert.equal(
    isAllowedBounceOrigin(prodEnv, "https://alice.4orm.harrhy.xyz", reqUrl),
    false,
  );
  assert.equal(getCookieDomain(reqUrl, prodEnv), undefined);

  const proxied = resolvePublicRequestUrl(
    new Request("http://auth.harrhy.xyz/login", {
      headers: { "X-Forwarded-Proto": "https" },
    }),
  );
  assert.equal(proxied.origin, "https://auth.harrhy.xyz");
});

/** Passlib's adapted base64: '.' for '+', no padding. */
const toAb64 = (b: Uint8Array) =>
  btoa(String.fromCharCode(...b))
    .replace(/\+/g, ".")
    .replace(/=+$/, "");

test("verifyLegacyPasswordHash verifies bcrypt ($2a$) and Passlib PBKDF2-SHA256 hashes", async () => {
  const bcryptHash = await bcrypt.hash("s3cret-pass", 4);
  assert.equal(await verifyLegacyPasswordHash("s3cret-pass", bcryptHash), true);
  assert.equal(await verifyLegacyPasswordHash("wrong-pass", bcryptHash), false);

  // Build a Passlib-encoded $pbkdf2-sha256$ hash (with '.' replacing '+' and no '=' padding)
  const salt = new Uint8Array([
    1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16,
  ]);
  const baseKey = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode("hunter2"),
    { name: "PBKDF2" },
    false,
    ["deriveBits"],
  );
  const dk = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "PBKDF2", hash: "SHA-256", salt, iterations: 1000 },
      baseKey,
      256,
    ),
  );
  const pbkdf2Hash = `$pbkdf2-sha256$1000$${toAb64(salt)}$${toAb64(dk)}`;

  assert.equal(await verifyLegacyPasswordHash("hunter2", pbkdf2Hash), true);
  assert.equal(await verifyLegacyPasswordHash("nope", pbkdf2Hash), false);
  assert.equal(accountAliasKvKey("  @The Denny "), "account-alias:the denny");
});
