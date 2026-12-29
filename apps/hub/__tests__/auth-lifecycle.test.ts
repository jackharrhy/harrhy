import assert from "node:assert/strict";
import test from "node:test";
import {
  HOST_AUTH_NONCE_COOKIE_NAME,
  formatSiteSpaceUri,
  generateWebCryptoEs256Key,
  handleAuthBounceCallback,
  readSessionFromRequest,
  unsealAuthBounce,
  unsealSession,
  type PdsSession,
} from "@harrhy/atproto";
import { createTeaCmsRouter } from "@harrhy/teacms";
import { checkCsrfOrigin, type HubEnv } from "../src/env.ts";
import { getCookieDomain, isAllowedBounceOrigin } from "../src/host-routing.ts";
import { createAuthRouter, resetAuthRateLimits } from "../src/routers/auth.ts";
import { createSiteOrbSyncAdapter } from "../src/site-adapter.ts";

const SECRET = "auth-lifecycle-e2e-test-secret-key-32b!";

function extractCookiePair(setCookie: string, name: string): string | null {
  for (const part of setCookie.split(";")) {
    const trimmed = part.trim();
    if (trimmed.startsWith(`${name}=`)) return trimmed;
  }
  return null;
}

test("full sign-in -> /bounce -> /_auth/callback -> __Host-harrhy_session -> /logout lifecycle across Hub subdomains and custom domains", async () => {
  resetAuthRateLimits();
  const kvStore = new Map<string, string>();
  const prodEnv = {
    NODE_ENV: "production",
    ORBIT_HANDLE_DOMAIN: "harrhy.xyz",
    ORBIT_PDS_URL: "https://pds.harrhy.xyz",
  } as HubEnv;

  const authRouter = createAuthRouter({
    getSession: (req) => readSessionFromRequest(req, SECRET),
    getLocalDomain: () => "harrhy.xyz",
    getSessionSecret: () => SECRET,
    getCookieDomain: (u) => getCookieDomain(u, prodEnv),
    getDefaultAfterLoginUrl: (u) => `${u.origin}/`,
    isAllowedBounceOrigin: (origin, u) =>
      isAllowedBounceOrigin(prodEnv, origin, u),
    isDevLocalPds: () => true,
    getPdsUrl: () => "https://pds.harrhy.xyz",
    createOAuthClient: () => {
      throw new Error("unused in password flow");
    },
    createDevSession: async (handle): Promise<PdsSession> => ({
      did: "did:plc:jackoperator",
      handle,
      accessJwt: "secret-pds-access-jwt",
      refreshJwt: "secret-pds-refresh-jwt",
      pdsUrl: "https://pds.harrhy.xyz",
      isLocal: true,
      // Omit authMode intentionally to verify default password-mode KV persistence
    }),
    renderLoginHtml: async (p) =>
      new Response(`login:${p.next}:${p.error ?? ""}`, { status: 200 }),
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

  // 1. Unauthenticated visit to teacms.harrhy.xyz redirects to auth.harrhy.xyz/bounce?next=...
  const cmsRouter = createTeaCmsRouter({
    knownSiteIds: ["jack", "andrew", "luke"],
    defaultSiteId: "jack",
    getSession: (req) => readSessionFromRequest(req, SECRET),
    getAuthOrigin: () => "https://auth.harrhy.xyz",
    getSitePublicOrigin: (_u, id) => `https://${id}.harrhy.xyz`,
    getLocalDomain: () => "harrhy.xyz",
    getSessionSecret: () => SECRET,
    isDevLocalPds: () => false,
    isOperator: () => true,
    canAccessSite: async () => true,
    getAccessibleSiteIds: () => ["jack", "andrew", "luke"],
    listSitePages: async () => [],
    getSiteChrome: async () => undefined,
    getSiteStats: async () => ({
      assets: [],
      assetBytes: 0,
      pageBytes: 0,
      totalBytes: 0,
      quotaBytes: 1024 * 1024,
      pageCount: 0,
      assetCount: 0,
    }),
    uploadSiteAssetToR2: async () => ({ ok: true, asset: {} }),
    devImportSite: async () => ({ imported: 0 }),
    renderEditorHtml: async (p) =>
      new Response(`cms-editor:${p.siteId}:${p.routeId}`, { status: 200 }),
    renderAssetsHtml: async () => new Response("assets", { status: 200 }),
    renderPreviewHtml: async () => "",
    renderStandaloneSiteHtml: async () => ({ status: 200 }),
  });

  const cmsUnauth = await cmsRouter.fetch(
    new Request("https://teacms.harrhy.xyz/andrew/edit/works"),
  );
  assert.equal(cmsUnauth.status, 303);
  const bounceUrl = cmsUnauth.headers.get("Location")!;
  assert.equal(
    bounceUrl,
    "https://auth.harrhy.xyz/bounce?next=https%3A%2F%2Fteacms.harrhy.xyz%2Fandrew%2Fedit%2Fworks",
  );

  // 2. Unauthenticated GET /bounce redirects to /login?next=...
  const bounceUnauth = await authRouter.fetch(new Request(bounceUrl));
  assert.equal(bounceUnauth.status, 303);
  const loginLocation = new URL(
    bounceUnauth.headers.get("Location")!,
    "https://auth.harrhy.xyz",
  );
  assert.equal(loginLocation.pathname, "/login");
  const nextParam = loginLocation.searchParams.get("next")!;

  // 3. POST /login authenticates, stores PDS tokens in KV, strips them from cookie, and sets __Host-harrhy_session on auth.harrhy.xyz
  const loginForm = new FormData();
  loginForm.set("username", "jack");
  loginForm.set("password", "correct-horse");
  loginForm.set("next", nextParam);
  const loginRes = await authRouter.fetch(
    new Request("https://auth.harrhy.xyz/login", {
      method: "POST",
      headers: { "X-Forwarded-For": "198.51.100.10" },
      body: loginForm,
    }),
  );
  assert.equal(loginRes.status, 303);
  const authSetCookie = loginRes.headers.get("Set-Cookie") ?? "";
  assert.match(authSetCookie, /^__Host-harrhy_session=/);
  assert.doesNotMatch(authSetCookie, /Domain=/);
  assert.match(authSetCookie, /Secure/);
  assert.match(authSetCookie, /HttpOnly/);
  const authCookiePair = extractCookiePair(
    authSetCookie,
    "__Host-harrhy_session",
  )!;
  assert.ok(authCookiePair);

  // Verify PDS tokens were stored in KV (even with omitted authMode) and stripped from cookie
  const storedTokens = JSON.parse(
    kvStore.get("pds-session-tokens:did:plc:jackoperator") ?? "{}",
  ) as { accessJwt?: string; refreshJwt?: string };
  assert.equal(storedTokens.accessJwt, "secret-pds-access-jwt");
  assert.equal(storedTokens.refreshJwt, "secret-pds-refresh-jwt");

  const rawAuthToken = decodeURIComponent(
    authCookiePair.slice("__Host-harrhy_session=".length),
  );
  const unsealedAuthSession = await unsealSession(rawAuthToken, SECRET);
  assert.ok(unsealedAuthSession);
  assert.equal(unsealedAuthSession.accessJwt, "");
  assert.equal(unsealedAuthSession.refreshJwt, "");
  // Session token must NOT be accepted as a bounce token (`typ` separation)
  assert.equal(
    await unsealAuthBounce(rawAuthToken, "https://teacms.harrhy.xyz", SECRET),
    null,
  );

  // 4. Verify bounce -> /_auth/callback across teacms, 4orm, infra, siliconharbour.dev, andrewgossecomposer.com, luke.harrhy.xyz
  const allowedTargets = [
    "https://teacms.harrhy.xyz/andrew/edit/works",
    "https://4orm.harrhy.xyz/threads/1",
    "https://infra.harrhy.xyz/analytics",
    "https://siliconharbour.dev/manage",
    "https://andrewgossecomposer.com/private-score",
    "https://luke.harrhy.xyz/drafts",
  ];

  for (const target of allowedTargets) {
    const targetUrl = new URL(target);
    const bounceRes = await authRouter.fetch(
      new Request(
        `https://auth.harrhy.xyz/bounce?next=${encodeURIComponent(target)}`,
        { headers: { Cookie: authCookiePair } },
      ),
    );
    assert.equal(bounceRes.status, 303, `expected bounce to allow ${target}`);
    const cbUrl = new URL(bounceRes.headers.get("Location")!);
    assert.equal(cbUrl.origin, targetUrl.origin);
    assert.equal(cbUrl.pathname, "/_auth/callback");
    const bounceToken = cbUrl.searchParams.get("token")!;
    assert.ok(bounceToken);

    // Bounce token must NOT be accepted as a session cookie (`typ` separation) & must bind targetOrigin
    assert.equal(await unsealSession(bounceToken, SECRET), null);
    assert.equal(
      await unsealAuthBounce(bounceToken, "https://evil.harrhy.xyz", SECRET),
      null,
    );

    const fetchCallback = (req: Request) =>
      targetUrl.origin === "https://teacms.harrhy.xyz"
        ? cmsRouter.fetch(req)
        : handleAuthBounceCallback(req, SECRET);

    // Direct /bounce navigation triggers 1-hop browser-bound nonce challenge on /_auth/callback
    const challengeRes = await fetchCallback(new Request(cbUrl));
    assert.equal(challengeRes.status, 303);
    const nonceSetCookie = challengeRes.headers.get("Set-Cookie") ?? "";
    assert.match(nonceSetCookie, /^__Host-harrhy_auth_nonce=/);
    const targetNonceCookie = extractCookiePair(
      nonceSetCookie,
      HOST_AUTH_NONCE_COOKIE_NAME,
    )!;
    assert.ok(targetNonceCookie);

    const bounceWithNonceUrl = challengeRes.headers.get("Location")!;
    const boundBounceRes = await authRouter.fetch(
      new Request(bounceWithNonceUrl, {
        headers: { Cookie: authCookiePair },
      }),
    );
    assert.equal(boundBounceRes.status, 303);
    const boundCbUrl = new URL(boundBounceRes.headers.get("Location")!);

    // Cross-browser Login CSRF via unredeemed callback URL without matching nonce cookie is rejected
    const csrfReplayRes = await fetchCallback(new Request(boundCbUrl));
    assert.equal(csrfReplayRes.status, 401);

    const cbRes = await fetchCallback(
      new Request(boundCbUrl, { headers: { Cookie: targetNonceCookie } }),
    );
    assert.equal(cbRes.status, 303);
    assert.equal(
      cbRes.headers.get("Location"),
      `${targetUrl.pathname}${targetUrl.search}`,
    );
    const targetSetCookies = cbRes.headers.getSetCookie();
    const targetSetCookie = targetSetCookies[0] ?? "";
    assert.match(targetSetCookie, /^__Host-harrhy_session=/);
    assert.doesNotMatch(targetSetCookie, /Domain=/);
    assert.equal(targetSetCookies.length, 2);
    assert.match(
      targetSetCookies[1]!,
      /^__Host-harrhy_auth_nonce=;.*Max-Age=0/,
    );

    if (targetUrl.origin === "https://teacms.harrhy.xyz") {
      const cmsCookiePair = extractCookiePair(
        targetSetCookie,
        "__Host-harrhy_session",
      )!;
      const authedCmsRes = await cmsRouter.fetch(
        new Request(target, { headers: { Cookie: cmsCookiePair } }),
      );
      assert.equal(authedCmsRes.status, 200);
      assert.equal(await authedCmsRes.text(), "cms-editor:andrew:works");
    }
  }

  // Reject user-content 4orm tenant subdomains (*.4orm.harrhy.xyz)
  const rejectedFourmSub = await authRouter.fetch(
    new Request(
      "https://auth.harrhy.xyz/bounce?next=https%3A%2F%2Falice.4orm.harrhy.xyz%2F",
      { headers: { Cookie: authCookiePair } },
    ),
  );
  assert.equal(rejectedFourmSub.status, 400);

  // 5. Same-origin POST /logout on teacms.harrhy.xyz passes checkCsrfOrigin and clears __Host-harrhy_session
  const cmsLogoutReq = new Request("https://teacms.harrhy.xyz/logout", {
    method: "POST",
    headers: {
      Cookie: authCookiePair,
      Origin: "https://teacms.harrhy.xyz",
      "Sec-Fetch-Site": "same-origin",
    },
  });
  assert.equal(checkCsrfOrigin(cmsLogoutReq), null);
  const cmsLogoutRes = await cmsRouter.fetch(cmsLogoutReq);
  assert.equal(cmsLogoutRes.status, 303);
  assert.equal(
    cmsLogoutRes.headers.get("Location"),
    "https://auth.harrhy.xyz/",
  );
  assert.equal(cmsLogoutRes.headers.getSetCookie().length, 1);

  // 6. POST /logout on auth.harrhy.xyz clears strictly __Host-harrhy_session on HTTPS
  const authLogoutRes = await authRouter.fetch(
    new Request("https://auth.harrhy.xyz/logout", {
      method: "POST",
      headers: {
        Cookie: authCookiePair,
        Origin: "https://auth.harrhy.xyz",
      },
    }),
  );
  assert.equal(authLogoutRes.status, 303);
  const authCleared = authLogoutRes.headers.getSetCookie();
  assert.equal(authCleared.length, 1);
  assert.match(authCleared[0]!, /^__Host-harrhy_session=;.*Max-Age=0/);

  resetAuthRateLimits();
});

test("password-mode ATProto sync reads PDS JWTs from AUTH_STORE KV when session cookie JWTs are stripped", async () => {
  const kvStore = new Map<string, string>([
    [
      "pds-session-tokens:did:plc:jackoperator",
      JSON.stringify({
        accessJwt: "kv-stored-access-jwt",
        refreshJwt: "kv-stored-refresh-jwt",
        updatedAt: Date.now(),
      }),
    ],
  ]);
  const authStoreStub = {
    kvGet: async (k: string) => kvStore.get(k) ?? null,
    kvPut: async (k: string, v: string) => {
      kvStore.set(k, v);
    },
    kvDel: async (k: string) => {
      kvStore.delete(k);
    },
  };

  let seenAuthHeader: string | null = null;
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input, init) => {
    const url = String(input);
    if (url.endsWith("/xrpc/com.atproto.repo.putRecord")) {
      seenAuthHeader = new Headers(init?.headers).get("Authorization");
      return Response.json({
        uri: "at://did:plc:jackoperator/com.whtwnd.blog.entry/hello",
        cid: "bafyrei123",
      });
    }
    return new Response("unexpected", { status: 500 });
  }) as typeof fetch;

  try {
    const env = {
      NODE_ENV: "production",
      ORBIT_PDS_URL: "https://pds.harrhy.xyz",
      AUTH_STORE: {
        getByName: () => authStoreStub,
      },
    } as unknown as HubEnv;

    const strippedCookieSession: PdsSession = {
      did: "did:plc:jackoperator",
      handle: "jack.harrhy.xyz",
      accessJwt: "",
      refreshJwt: "",
      pdsUrl: "https://pds.harrhy.xyz",
      isLocal: true,
      authMode: "password",
    };

    const sync = createSiteOrbSyncAdapter(
      env,
      strippedCookieSession,
      "https://auth.harrhy.xyz",
    );
    const out = await sync.mirrorPageSave!({
      siteId: "jack",
      rkey: "hello",
      path: "hello",
      title: "Hello",
      subtitle: "",
      content: "Published with KV tokens!",
      visibility: "public",
      theme: "jack",
      createdAt: "2026-12-26T00:00:00.000Z",
    });

    assert.equal(seenAuthHeader, "Bearer kv-stored-access-jwt");
    assert.equal(out.warning, undefined);
    assert.equal(
      out.publishedUri,
      "at://did:plc:jackoperator/com.whtwnd.blog.entry/hello",
    );
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("POST /oauth/login enforces rate limiting to prevent outbound DID/OAuth amplification and KV state flooding", async () => {
  resetAuthRateLimits();
  let authorizeCalls = 0;
  const router = createAuthRouter({
    getSession: async () => null,
    getLocalDomain: () => "harrhy.xyz",
    getSessionSecret: () => SECRET,
    getCookieDomain: () => undefined,
    getDefaultAfterLoginUrl: (u) => `${u.origin}/`,
    isDevLocalPds: () => false,
    getPdsUrl: () => "https://pds.harrhy.xyz",
    createOAuthClient: () =>
      ({
        authorize: async () => {
          authorizeCalls += 1;
          return new URL("https://bsky.social/oauth/authorize?state=ok");
        },
      }) as never,
    createDevSession: async () => {
      throw new Error("unused");
    },
    renderLoginHtml: async () => new Response("login", { status: 200 }),
    renderClaimHtml: async () => new Response("claim", { status: 200 }),
  });

  for (let i = 0; i < 20; i++) {
    const res = await router.fetch(makeOAuthLoginReq());
    assert.equal(res.status, 303);
  }
  const blocked = await router.fetch(makeOAuthLoginReq());
  assert.equal(blocked.status, 429);
  assert.equal(authorizeCalls, 20);
  resetAuthRateLimits();
});

function makeOAuthLoginReq(): Request {
  const fd = new FormData();
  fd.set("handle", "alice.bsky.social");
  return new Request("https://auth.harrhy.xyz/oauth/login", {
    method: "POST",
    headers: { "X-Forwarded-For": "203.0.113.77" },
    body: fd,
  });
}

test("OAuth callback enforces browser-bound __Host-harrhy_auth_nonce cookie to block Login CSRF", async () => {
  resetAuthRateLimits();
  let capturedState = "";
  let callbackCalls = 0;

  const router = createAuthRouter({
    getSession: (req) => readSessionFromRequest(req, SECRET),
    getLocalDomain: () => "harrhy.xyz",
    getSessionSecret: () => SECRET,
    getCookieDomain: () => undefined,
    getDefaultAfterLoginUrl: (u) => `${u.origin}/`,
    isDevLocalPds: () => false,
    getPdsUrl: () => "https://pds.harrhy.xyz",
    createOAuthClient: () =>
      ({
        authorize: async (_handle: string, opts?: { state?: string }) => {
          capturedState = opts?.state ?? "";
          return new URL("https://bsky.social/oauth/authorize?state=opaque-1");
        },
        callback: async () => {
          callbackCalls += 1;
          return {
            session: { did: "did:plc:aliceoauth" },
            state: capturedState,
          };
        },
      }) as never,
    createDevSession: async () => {
      throw new Error("unused");
    },
    renderLoginHtml: async (p) =>
      new Response(`login:${p.error ?? ""}`, { status: 200 }),
    renderClaimHtml: async () => new Response("claim", { status: 200 }),
  });

  const origFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    Response.json({
      id: "did:plc:aliceoauth",
      alsoKnownAs: ["at://alice.bsky.social"],
      service: [
        {
          id: "#atproto_pds",
          type: "AtprotoPersonalDataServer",
          serviceEndpoint: "https://bsky.social",
        },
      ],
    })) as typeof fetch;

  try {
    const fd = new FormData();
    fd.set("handle", "alice.bsky.social");
    fd.set("next", "/");
    const loginRes = await router.fetch(
      new Request("https://auth.harrhy.xyz/oauth/login", {
        method: "POST",
        headers: { "X-Forwarded-For": "203.0.113.88" },
        body: fd,
      }),
    );
    assert.equal(loginRes.status, 303);
    const nonceSetCookie = loginRes.headers.get("Set-Cookie") ?? "";
    assert.match(nonceSetCookie, /^__Host-harrhy_auth_nonce=/);
    const noncePair = extractCookiePair(
      nonceSetCookie,
      HOST_AUTH_NONCE_COOKIE_NAME,
    )!;
    assert.ok(noncePair);

    // 1. Unredeemed /oauth/callback without nonce cookie is rejected BEFORE calling oauth.callback()
    const noCookieRes = await router.fetch(
      new Request(
        "https://auth.harrhy.xyz/oauth/callback?code=code1&state=opaque-1",
      ),
    );
    assert.equal(noCookieRes.status, 403);
    assert.equal(callbackCalls, 0);
    assert.equal(
      noCookieRes.headers
        .getSetCookie()
        .some((c) => c.startsWith("__Host-harrhy_session=")),
      false,
    );

    // 2. Wrong browser's nonce cookie is rejected without issuing __Host-harrhy_session
    const wrongCookieRes = await router.fetch(
      new Request(
        "https://auth.harrhy.xyz/oauth/callback?code=code1&state=opaque-1",
        {
          headers: {
            Cookie: `${HOST_AUTH_NONCE_COOKIE_NAME}=different-browser-nonce`,
          },
        },
      ),
    );
    assert.equal(wrongCookieRes.status, 403);
    assert.equal(
      wrongCookieRes.headers
        .getSetCookie()
        .some((c) => c.startsWith("__Host-harrhy_session=")),
      false,
    );

    // 3. Matching browser nonce cookie issues __Host-harrhy_session and clears __Host-harrhy_auth_nonce
    const okRes = await router.fetch(
      new Request(
        "https://auth.harrhy.xyz/oauth/callback?code=code1&state=opaque-1",
        { headers: { Cookie: noncePair } },
      ),
    );
    assert.equal(okRes.status, 303);
    const okCookies = okRes.headers.getSetCookie();
    assert.ok(okCookies.some((c) => c.startsWith("__Host-harrhy_session=")));
    assert.ok(
      okCookies.some(
        (c) =>
          c.startsWith("__Host-harrhy_auth_nonce=;") && c.includes("Max-Age=0"),
      ),
    );
  } finally {
    globalThis.fetch = origFetch;
    resetAuthRateLimits();
  }
});

test("OAuth callback never queries attacker-controlled resolved.pdsUrl for forward handle resolution", async () => {
  resetAuthRateLimits();
  let capturedState = "";
  const fetchedUrls: string[] = [];

  const router = createAuthRouter({
    getSession: (req) => readSessionFromRequest(req, SECRET),
    getLocalDomain: () => "harrhy.xyz",
    getSessionSecret: () => SECRET,
    getCookieDomain: () => undefined,
    getDefaultAfterLoginUrl: (u) => `${u.origin}/`,
    isDevLocalPds: () => false,
    getPdsUrl: () => "https://pds.harrhy.xyz",
    createOAuthClient: () =>
      ({
        authorize: async (_handle: string, opts?: { state?: string }) => {
          capturedState = opts?.state ?? "";
          return new URL("https://evil.example/oauth/authorize?state=s1");
        },
        callback: async () => ({
          session: { did: "did:plc:attacker123" },
          state: capturedState,
        }),
      }) as never,
    createDevSession: async () => {
      throw new Error("unused");
    },
    renderLoginHtml: async (p) =>
      new Response(`login:${p.error ?? ""}`, { status: 200 }),
    renderClaimHtml: async () => new Response("claim", { status: 200 }),
  });

  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    fetchedUrls.push(url);
    if (url.startsWith("https://plc.directory/")) {
      return Response.json({
        id: "did:plc:attacker123",
        alsoKnownAs: ["at://jack.harrhy.xyz"],
        service: [
          {
            id: "#atproto_pds",
            type: "AtprotoPersonalDataServer",
            serviceEndpoint: "https://attacker-pds.example",
          },
        ],
      });
    }
    if (url.startsWith("https://attacker-pds.example/")) {
      return Response.json({ did: "did:plc:attacker123" });
    }
    return Response.json({ did: "did:plc:realjack" });
  }) as typeof fetch;

  try {
    const fd = new FormData();
    fd.set("handle", "attacker.example");
    fd.set("next", "/");
    const loginRes = await router.fetch(
      new Request("https://auth.harrhy.xyz/oauth/login", {
        method: "POST",
        headers: { "X-Forwarded-For": "203.0.113.99" },
        body: fd,
      }),
    );
    const noncePair = extractCookiePair(
      loginRes.headers.get("Set-Cookie") ?? "",
      HOST_AUTH_NONCE_COOKIE_NAME,
    )!;
    const cbRes = await router.fetch(
      new Request(
        "https://auth.harrhy.xyz/oauth/callback?code=code1&state=s1",
        { headers: { Cookie: noncePair } },
      ),
    );
    assert.equal(cbRes.status, 303);
    assert.equal(
      fetchedUrls.some((u) => u.includes("attacker-pds.example")),
      false,
      `Must never query attacker PDS for handle resolution: ${fetchedUrls.join(", ")}`,
    );
    const sessionCookie = extractCookiePair(
      cbRes.headers.getSetCookie()[0] ?? "",
      "__Host-harrhy_session",
    )!;
    const token = decodeURIComponent(
      sessionCookie.slice("__Host-harrhy_session=".length),
    );
    const session = await unsealSession(token, SECRET);
    assert.equal(session?.handle, "handle.invalid");
    assert.equal(session?.isLocal, false);
  } finally {
    globalThis.fetch = origFetch;
    resetAuthRateLimits();
  }
});

function base58BtcMultibase(bytes: Uint8Array): string {
  const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  let num = 0n;
  for (const b of bytes) num = (num << 8n) + BigInt(b);
  let encoded = "";
  while (num > 0n) {
    encoded = alphabet[Number(num % 58n)]! + encoded;
    num /= 58n;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    encoded = `1${encoded}`;
  }
  return `z${encoded}`;
}

test("GET /xrpc/com.atproto.managedspace.checkAccess verifies space.authority owns/writes site:<skey> before outbound DID resolution", async () => {
  const dpopOrSigningKey = await generateWebCryptoEs256Key();
  const pubJwk = dpopOrSigningKey.privateJwk as unknown as JsonWebKey;
  const pubCryptoKey = await crypto.subtle.importKey(
    "jwk",
    { kty: "EC", crv: "P-256", x: pubJwk.x, y: pubJwk.y },
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["verify"],
  );
  const rawUncompressed = new Uint8Array(
    await crypto.subtle.exportKey("raw", pubCryptoKey),
  );
  const compressed = new Uint8Array(35);
  compressed[0] = 0x80;
  compressed[1] = 0x24;
  compressed[2] = (rawUncompressed[64]! & 1) === 0 ? 0x02 : 0x03;
  compressed.set(rawUncompressed.subarray(1, 33), 3);
  const publicKeyMultibase = base58BtcMultibase(compressed);

  const signJwt = async (iss: string) => {
    const now = Math.floor(Date.now() / 1000);
    return dpopOrSigningKey.createJwt(
      { alg: "ES256", typ: "JWT" } as never,
      {
        iss,
        aud: "did:web:auth.harrhy.xyz#managedspace",
        lxm: "com.atproto.managedspace.checkAccess",
        iat: now,
        exp: now + 60,
      } as never,
    );
  };

  let outboundFetches = 0;
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    outboundFetches += 1;
    return Response.json({
      id: "did:plc:jackowner",
      verificationMethod: [
        {
          id: "did:plc:jackowner#atproto",
          type: "Multikey",
          controller: "did:plc:jackowner",
          publicKeyMultibase,
        },
      ],
      service: [
        {
          id: "#atproto_pds",
          type: "AtprotoPersonalDataServer",
          serviceEndpoint: "https://pds.harrhy.xyz",
        },
      ],
    });
  }) as typeof fetch;

  try {
    const makeRouter = (devLocalPds: boolean) =>
      createAuthRouter({
        getSession: async () => null,
        getLocalDomain: () => "harrhy.xyz",
        getSessionSecret: () => SECRET,
        getCookieDomain: () => undefined,
        getDefaultAfterLoginUrl: (u) => `${u.origin}/`,
        isDevLocalPds: () => devLocalPds,
        getPdsUrl: () => "https://pds.harrhy.xyz",
        getManagingAppDid: () => "did:web:auth.harrhy.xyz#managedspace",
        checkManagedSpaceAccess: async (skey, repo) => {
          if (skey !== "jack") return null;
          if (repo === "did:plc:jackowner") return { read: true, write: true };
          if (repo === "did:plc:vieweronly")
            return { read: true, write: false };
          return { read: false, write: false };
        },
        createOAuthClient: () => {
          throw new Error("unused");
        },
        createDevSession: async () => {
          throw new Error("unused");
        },
        renderLoginHtml: async () => new Response("login"),
        renderClaimHtml: async () => new Response("claim"),
      });

    const prodRouter = makeRouter(false);

    // 1. Untrusted space.authority (arbitrary did:web or read-only viewer) is rejected with 401 and ZERO outbound network fetches
    for (const untrustedAuthority of [
      "did:web:ssrf-probe.example",
      "did:plc:vieweronly",
    ]) {
      const spaceUri = formatSiteSpaceUri(untrustedAuthority, "jack");
      const jwt = await signJwt(untrustedAuthority);
      const res = await prodRouter.fetch(
        new Request(
          `https://auth.harrhy.xyz/xrpc/com.atproto.managedspace.checkAccess?space=${encodeURIComponent(spaceUri)}&repo=did:plc:jackowner`,
          { headers: { Authorization: `Bearer ${jwt}` } },
        ),
      );
      assert.equal(res.status, 401);
      assert.equal(outboundFetches, 0);
    }

    // 2. In dev mode without service auth, untrusted space.authority returns { read: false, write: false }
    const devRouter = makeRouter(true);
    const devBadSpace = formatSiteSpaceUri("did:plc:attacker", "jack");
    const devRes = await devRouter.fetch(
      new Request(
        `https://auth.harrhy.xyz/xrpc/com.atproto.managedspace.checkAccess?space=${encodeURIComponent(devBadSpace)}&repo=did:plc:jackowner`,
      ),
    );
    assert.equal(devRes.status, 200);
    assert.deepEqual(await devRes.json(), { read: false, write: false });

    // 3. Authorized space.authority with write access resolves DID key and checks repo access
    const validSpace = formatSiteSpaceUri("did:plc:jackowner", "jack");
    const validJwt = await signJwt("did:plc:jackowner");
    const okRes = await prodRouter.fetch(
      new Request(
        `https://auth.harrhy.xyz/xrpc/com.atproto.managedspace.checkAccess?space=${encodeURIComponent(validSpace)}&repo=did:plc:vieweronly`,
        { headers: { Authorization: `Bearer ${validJwt}` } },
      ),
    );
    assert.equal(okRes.status, 200);
    assert.ok(outboundFetches > 0);
    assert.deepEqual(await okRes.json(), { read: true, write: false });
  } finally {
    globalThis.fetch = origFetch;
  }
});
