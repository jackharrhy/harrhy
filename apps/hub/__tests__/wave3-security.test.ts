import assert from "node:assert/strict";
import test from "node:test";
import { unsealSession } from "@harrhy/atproto";
import { checkCsrfOrigin, type HubEnv } from "../src/env.ts";
import { getCookieDomain, isAllowedBounceOrigin } from "../src/host-routing.ts";
import { createAuthRouter, resetAuthRateLimits } from "../src/routers/auth.ts";

test("isAllowedBounceOrigin rejects plaintext http: in production and allows https:", () => {
  const prodEnv = {
    NODE_ENV: "production",
    ORBIT_HANDLE_DOMAIN: "harrhy.xyz",
  } as HubEnv;
  const reqUrl = new URL("https://auth.harrhy.xyz/bounce");

  assert.equal(
    isAllowedBounceOrigin(prodEnv, "https://teacms.harrhy.xyz", reqUrl),
    true,
  );
  assert.equal(
    isAllowedBounceOrigin(prodEnv, "https://4orm.harrhy.xyz", reqUrl),
    true,
  );
  assert.equal(
    isAllowedBounceOrigin(prodEnv, "https://alice.4orm.harrhy.xyz", reqUrl),
    false,
  );
  assert.equal(
    isAllowedBounceOrigin(
      prodEnv,
      "https://deep.alice.4orm.harrhy.xyz",
      reqUrl,
    ),
    false,
  );
  assert.equal(
    isAllowedBounceOrigin(prodEnv, "http://teacms.harrhy.xyz", reqUrl),
    false,
  );
  assert.equal(
    isAllowedBounceOrigin(prodEnv, "http://auth.harrhy.xyz", reqUrl),
    false,
  );
  assert.equal(
    isAllowedBounceOrigin(prodEnv, "https://evil.example", reqUrl),
    false,
  );

  // Host-only cookies everywhere: getCookieDomain always returns undefined
  assert.equal(
    getCookieDomain(new URL("https://auth.harrhy.xyz/login"), prodEnv),
    undefined,
  );
  assert.equal(
    getCookieDomain(new URL("https://cms.harrhy.xyz/"), prodEnv),
    undefined,
  );
  assert.equal(
    getCookieDomain(new URL("https://jackharrhy.com/"), prodEnv),
    undefined,
  );

  const devEnv = {
    ORBIT_DEV_LOCAL_PDS: "1",
    ORBIT_HANDLE_DOMAIN: "harrhy.xyz",
  } as HubEnv;
  assert.equal(
    isAllowedBounceOrigin(
      devEnv,
      "http://cms.localhost:4200",
      new URL("http://auth.localhost:4200/bounce"),
    ),
    true,
  );
  assert.equal(
    isAllowedBounceOrigin(
      devEnv,
      "http://alice.4orm.localhost:4200",
      new URL("http://auth.localhost:4200/bounce"),
    ),
    false,
  );
});

test("checkCsrfOrigin blocks cross-origin and same-site cookie requests while allowing same-origin and Bearer", () => {
  for (const cookieHeader of [
    "__Host-harrhy_session=abc.def",
    "harrhy_session=abc.def",
  ]) {
    // Same-site subdomain attack: 4orm.harrhy.xyz -> auth.harrhy.xyz
    const sameSiteOrigin = checkCsrfOrigin(
      new Request("https://auth.harrhy.xyz/logout", {
        method: "POST",
        headers: {
          Cookie: cookieHeader,
          Origin: "https://4orm.harrhy.xyz",
          "Sec-Fetch-Site": "same-site",
        },
      }),
    );
    assert.equal(sameSiteOrigin?.status, 403);

    // Sec-Fetch-Site: same-site without Origin header
    const sameSiteFetch = checkCsrfOrigin(
      new Request("https://cms.harrhy.xyz/api/pages", {
        method: "POST",
        headers: {
          Cookie: cookieHeader,
          "Sec-Fetch-Site": "same-site",
        },
      }),
    );
    assert.equal(sameSiteFetch?.status, 403);

    // Cross-origin CSWSH WebSocket upgrade
    const cswsh = checkCsrfOrigin(
      new Request("https://lists.harrhy.xyz/ws", {
        method: "GET",
        headers: {
          Upgrade: "websocket",
          Cookie: cookieHeader,
          Origin: "https://evil.example",
        },
      }),
    );
    assert.equal(cswsh?.status, 403);

    // Same-origin POST allowed
    assert.equal(
      checkCsrfOrigin(
        new Request("https://auth.harrhy.xyz/logout", {
          method: "POST",
          headers: {
            Cookie: cookieHeader,
            Origin: "https://auth.harrhy.xyz",
            "Sec-Fetch-Site": "same-origin",
          },
        }),
      ),
      null,
    );

    // Bearer API request allowed even with cross-origin Origin
    assert.equal(
      checkCsrfOrigin(
        new Request("https://auth.harrhy.xyz/api/orbs", {
          method: "POST",
          headers: {
            Authorization: "Bearer tok123",
            Cookie: cookieHeader,
            Origin: "https://evil.example",
          },
        }),
      ),
      null,
    );

    // Exempt public cross-origin endpoint allowed
    assert.equal(
      checkCsrfOrigin(
        new Request("https://jackharrhy.com/_telemetry/vitals", {
          method: "POST",
          headers: {
            Cookie: cookieHeader,
            Origin: "https://4orm.harrhy.xyz",
          },
        }),
      ),
      null,
    );

    // Non-browser client (neither Origin nor Sec-Fetch-Site) allowed
    assert.equal(
      checkCsrfOrigin(
        new Request("https://cms.harrhy.xyz/api/pages", {
          method: "POST",
          headers: { Cookie: cookieHeader },
        }),
      ),
      null,
    );
  }
});

test("auth router strips PDS JWTs from session cookies and rate-limits /login and /claim", async () => {
  resetAuthRateLimits();
  const secret = "hub-auth-test-secret";
  const kvStore = new Map<string, string>();
  const router = createAuthRouter({
    getSession: async () => null,
    getLocalDomain: () => "harrhy.xyz",
    getSessionSecret: () => secret,
    getCookieDomain: () => undefined,
    getDefaultAfterLoginUrl: (u) => `${u.origin}/`,
    isDevLocalPds: () => true,
    getPdsUrl: () => undefined,
    createOAuthClient: () => {
      throw new Error("unused");
    },
    createDevSession: async (handle) => ({
      did: "did:plc:jack123",
      handle,
      accessJwt: "super-secret-access-jwt",
      refreshJwt: "super-secret-refresh-jwt",
      pdsUrl: "http://127.0.0.1:2583",
      isLocal: true,
      authMode: "password",
    }),
    renderLoginHtml: async () => new Response("login", { status: 200 }),
    renderClaimHtml: async () => new Response("claim", { status: 200 }),
    getAuthKv: () => ({
      get: (k) => kvStore.get(k) ?? null,
      put: (k, v) => {
        kvStore.set(k, v);
      },
      del: (k) => {
        kvStore.delete(k);
      },
    }),
  });

  // First login succeeds, persists tokens in KV, and strips them from cookie
  const loginRes = await router.fetch(
    makeAuthFormReq("/login", "203.0.113.10"),
  );
  assert.equal(loginRes.status, 303);
  const setCookie = loginRes.headers.get("Set-Cookie") ?? "";
  assert.match(setCookie, /^__Host-harrhy_session=/);
  assert.doesNotMatch(setCookie, /Domain=/);
  const match = /(?:^|;\s*)__Host-harrhy_session=([^;]+)/.exec(setCookie);
  assert.ok(match);
  const unsealed = await unsealSession(decodeURIComponent(match[1]!), secret);
  assert.ok(unsealed);
  assert.equal(unsealed.accessJwt, "");
  assert.equal(unsealed.refreshJwt, "");
  const stored = JSON.parse(
    kvStore.get("pds-session-tokens:did:plc:jack123") ?? "{}",
  ) as { accessJwt?: string; refreshJwt?: string };
  assert.equal(stored.accessJwt, "super-secret-access-jwt");
  assert.equal(stored.refreshJwt, "super-secret-refresh-jwt");

  // Rate limit: 20 allowed total on /login, 21st returns 429
  for (let i = 1; i < 20; i++) {
    const r = await router.fetch(makeAuthFormReq("/login", "203.0.113.10"));
    assert.equal(r.status, 303);
  }
  const blockedLogin = await router.fetch(
    makeAuthFormReq("/login", "203.0.113.10"),
  );
  assert.equal(blockedLogin.status, 429);

  // Rate limit: 15 allowed total on /claim, 16th returns 429
  for (let i = 0; i < 15; i++) {
    const r = await router.fetch(makeAuthFormReq("/claim", "203.0.113.11"));
    assert.equal(r.status, 303);
  }
  const blockedClaim = await router.fetch(
    makeAuthFormReq("/claim", "203.0.113.11"),
  );
  assert.equal(blockedClaim.status, 429);

  resetAuthRateLimits();
});

function makeAuthFormReq(path: string, ip: string): Request {
  const fd = new FormData();
  fd.set("username", "jack");
  fd.set("password", "hunter2");
  return new Request(`https://auth.harrhy.xyz${path}`, {
    method: "POST",
    headers: { "X-Forwarded-For": ip },
    body: fd,
  });
}
