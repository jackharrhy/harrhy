import assert from "node:assert/strict";
import test from "node:test";
import {
  handleAuthBounceCallback,
  readSessionFromRequest,
  unsealAuthBounce,
  unsealSession,
  type PdsSession,
} from "@harrhy/atproto";
import { createTeaCmsRouter } from "@harrhy/teacms";
import {
  checkCsrfOrigin,
  getCookieDomain,
  isAllowedBounceOrigin,
  type HubEnv,
} from "../src/env.ts";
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

    const cbRes =
      targetUrl.origin === "https://teacms.harrhy.xyz"
        ? await cmsRouter.fetch(new Request(cbUrl))
        : await handleAuthBounceCallback(cbUrl, SECRET);
    assert.equal(cbRes.status, 303);
    assert.equal(
      cbRes.headers.get("Location"),
      `${targetUrl.pathname}${targetUrl.search}`,
    );
    const targetSetCookie = cbRes.headers.get("Set-Cookie") ?? "";
    assert.match(targetSetCookie, /^__Host-harrhy_session=/);
    assert.doesNotMatch(targetSetCookie, /Domain=/);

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

  // 5. Same-origin POST /logout on teacms.harrhy.xyz passes checkCsrfOrigin and clears all 3 cookies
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
  assert.equal(cmsLogoutRes.headers.getSetCookie().length, 3);

  // 6. POST /logout on auth.harrhy.xyz also clears __Host-harrhy_session + host-only & Domain=harrhy.xyz legacy cookies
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
  assert.equal(authCleared.length, 3);
  assert.match(authCleared[0]!, /^__Host-harrhy_session=;.*Max-Age=0/);
  assert.match(authCleared[1]!, /^harrhy_session=; Path=\/;.*Max-Age=0/);
  assert.match(
    authCleared[2]!,
    /^harrhy_session=; Path=\/; Domain=harrhy\.xyz;.*Max-Age=0/,
  );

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
