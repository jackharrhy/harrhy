import assert from "node:assert/strict";
import test from "node:test";
import { P256Keypair } from "@atproto/crypto";
import {
  AtprotoAuthExpiredError,
  AtprotoPdsClient,
  BLOG_ENTRY_COLLECTION,
  DEV_AUTH_NONCE_COOKIE_NAME,
  DEV_COOKIE_NAME,
  HOST_AUTH_NONCE_COOKIE_NAME,
  HOST_COOKIE_NAME,
  SESSION_COOKIE_RE,
  SITE_PAGE_COLLECTION,
  SITE_SPACE_TYPE,
  assertSafePublicUrl,
  buildAuthNonceCookie,
  buildBlogEntryRecord,
  buildClearSessionCookie,
  buildClearSessionCookies,
  buildOAuthClientMetadata,
  buildSessionCookie,
  buildSitePageSpaceRecord,
  createJsonKvStateStore,
  createSsrfSafeFetch,
  didWebFromEndpoint,
  displayHandle,
  encodeBoundOAuthState,
  ensureSiteAtprotoSpace,
  formatSiteSpaceUri,
  generateAuthNonce,
  generateWebCryptoEs256Key,
  handleAuthBounceCallback,
  hasSessionCookie,
  hashAuthNonce,
  handleManagedSpaceCheckAccess,
  handleSpaceConfirmRegistration,
  handleSpaceUpdateNotification,
  isBlockedIpOrHost,
  isSafeRelativeRedirectPath,
  normalizeHandleInput,
  parseBlogEntry,
  parseSpaceUri,
  readSessionFromRequest,
  resolveDidDocument,
  sealAuthBounce,
  sealSession,
  teacmsSiteSpace,
  unsealAuthBounce,
  unsealSession,
  verifyAtprotoServiceAuthJwt,
  verifyBoundOAuthState,
} from "../src/index.ts";

test("normalizeHandleInput and displayHandle keep local *.harrhy.xyz accounts invisible", () => {
  assert.deepEqual(normalizeHandleInput("jack", "harrhy.xyz"), {
    handle: "jack.harrhy.xyz",
    isLocal: true,
  });
  assert.deepEqual(normalizeHandleInput("@alice.harrhy.xyz", "harrhy.xyz"), {
    handle: "alice.harrhy.xyz",
    isLocal: true,
  });
  assert.deepEqual(normalizeHandleInput("@bob.bsky.social", "harrhy.xyz"), {
    handle: "bob.bsky.social",
    isLocal: false,
  });
  assert.equal(displayHandle("jack.harrhy.xyz", "harrhy.xyz"), "@jack");
  assert.equal(
    displayHandle("bob.bsky.social", "harrhy.xyz"),
    "@bob.bsky.social",
  );
});

test("sealSession and unsealSession verify HMAC signatures, enforce exp, and ignore legacy orbit_session", async () => {
  const secret = "test-secret-key-123";
  const session = {
    did: "did:plc:jack123",
    handle: "jack.harrhy.xyz",
    accessJwt: "jwt-a",
    refreshJwt: "jwt-r",
    pdsUrl: "http://127.0.0.1:2583",
    isLocal: true,
  };
  const sealed = await sealSession(session, secret, 60);
  const unsealed = await unsealSession(sealed, secret);
  assert.deepEqual(unsealed, session);

  // Expired server-side claim rejected even if signature is valid
  assert.equal(await unsealSession(sealed, secret, Date.now() + 120_000), null);

  assert.equal(await unsealSession(`${sealed}x`, secret), null);
  assert.equal(await unsealSession(sealed, "wrong-secret"), null);

  // Legacy orbit_session cookie fallback is dropped
  const legacyReq = new Request("https://cms.harrhy.xyz/", {
    headers: { Cookie: `orbit_session=${encodeURIComponent(sealed)}` },
  });
  assert.equal(await readSessionFromRequest(legacyReq, secret), null);

  // On HTTPS, DEV_COOKIE_NAME (`harrhy_session`) is strictly ignored
  const httpsDevCookieReq = new Request("https://cms.harrhy.xyz/", {
    headers: { Cookie: `${DEV_COOKIE_NAME}=${encodeURIComponent(sealed)}` },
  });
  assert.equal(await readSessionFromRequest(httpsDevCookieReq, secret), null);

  // Behind a reverse proxy (`http://` + `X-Forwarded-Proto: https`), `harrhy_session` is also ignored
  const proxiedHttpsDevCookieReq = new Request("http://cms.harrhy.xyz/", {
    headers: {
      "X-Forwarded-Proto": "https",
      Cookie: `${DEV_COOKIE_NAME}=${encodeURIComponent(sealed)}`,
    },
  });
  assert.equal(
    await readSessionFromRequest(proxiedHttpsDevCookieReq, secret),
    null,
  );

  // On plain HTTP local dev, DEV_COOKIE_NAME (`harrhy_session`) is accepted
  const httpDevReq = new Request("http://cms.localhost:4200/", {
    headers: { Cookie: `${DEV_COOKIE_NAME}=${encodeURIComponent(sealed)}` },
  });
  assert.deepEqual(await readSessionFromRequest(httpDevReq, secret), session);

  // On HTTPS, ONLY __Host-harrhy_session is accepted, and an invalid __Host-harrhy_session never falls back to harrhy_session
  const hostSession = { ...session, did: "did:plc:hostwinner" };
  const hostSealed = await sealSession(hostSession, secret, 60);
  const bothReq = new Request("https://cms.harrhy.xyz/", {
    headers: {
      Cookie: `${DEV_COOKIE_NAME}=${encodeURIComponent(sealed)}; ${HOST_COOKIE_NAME}=${encodeURIComponent(hostSealed)}`,
    },
  });
  assert.deepEqual(await readSessionFromRequest(bothReq, secret), hostSession);

  const noFallbackReq = new Request("https://cms.harrhy.xyz/", {
    headers: {
      Cookie: `${HOST_COOKIE_NAME}=invalid.token; ${DEV_COOKIE_NAME}=${encodeURIComponent(sealed)}`,
    },
  });
  assert.equal(await readSessionFromRequest(noFallbackReq, secret), null);

  // Cookie builders: HTTPS ALWAYS uses host-only __Host-harrhy_session without Domain
  const httpsCookie = buildSessionCookie(sealed, "https://cms.harrhy.xyz");
  assert.match(httpsCookie, /^__Host-harrhy_session=/);
  assert.match(httpsCookie, /Path=\//);
  assert.match(httpsCookie, /HttpOnly/);
  assert.match(httpsCookie, /SameSite=Lax/);
  assert.match(httpsCookie, /Secure/);
  assert.doesNotMatch(httpsCookie, /Domain=/);

  const httpsClear = buildClearSessionCookie("https://cms.harrhy.xyz");
  assert.match(httpsClear, /^__Host-harrhy_session=;/);
  assert.match(httpsClear, /Secure/);
  assert.match(httpsClear, /Max-Age=0/);
  assert.doesNotMatch(httpsClear, /Domain=/);
  assert.deepEqual(buildClearSessionCookies("https://cms.harrhy.xyz"), [
    httpsClear,
  ]);

  // HTTP localhost uses DEV_COOKIE_NAME (`harrhy_session`) without Secure
  const httpCookie = buildSessionCookie(sealed, "http://cms.localhost:4200");
  assert.match(httpCookie, /^harrhy_session=/);
  assert.doesNotMatch(httpCookie, /Secure/);
  assert.doesNotMatch(httpCookie, /Domain=/);

  const httpClear = buildClearSessionCookie("http://cms.localhost:4200");
  assert.match(httpClear, /^harrhy_session=;/);
  assert.doesNotMatch(httpClear, /Secure/);
  assert.match(httpClear, /Max-Age=0/);

  // Even if options.domain is passed on HTTPS, __Host-harrhy_session remains strictly host-only
  const domainCookie = buildSessionCookie(sealed, "https://cms.harrhy.xyz", {
    domain: "harrhy.xyz",
  });
  assert.match(domainCookie, /^__Host-harrhy_session=/);
  assert.doesNotMatch(domainCookie, /Domain=/);

  // hasSessionCookie & SESSION_COOKIE_RE match both cookie names
  assert.equal(SESSION_COOKIE_RE.test("__Host-harrhy_session=abc"), true);
  assert.equal(SESSION_COOKIE_RE.test("foo=1; harrhy_session=abc"), true);
  assert.equal(SESSION_COOKIE_RE.test("other_harrhy_session=abc"), false);
  assert.equal(hasSessionCookie(bothReq), true);
  assert.equal(hasSessionCookie(httpsDevCookieReq), true);
  assert.equal(hasSessionCookie(legacyReq), false);
});

test("handleAuthBounceCallback sets __Host-harrhy_session on HTTPS and blocks protocol-relative redirects", async () => {
  const secret = "test-bounce-secret";
  const session = {
    did: "did:plc:jack123",
    handle: "jack.harrhy.xyz",
    accessJwt: "",
    refreshJwt: "",
    pdsUrl: "https://pds.harrhy.xyz",
    isLocal: true,
    authMode: "oauth" as const,
  };
  const token = await sealAuthBounce(
    session,
    "https://teacms.harrhy.xyz",
    secret,
  );
  const res = await handleAuthBounceCallback(
    new URL(
      `https://teacms.harrhy.xyz/_auth/callback?token=${encodeURIComponent(token)}&next=${encodeURIComponent("//evil.com/phish")}`,
    ),
    secret,
  );
  assert.equal(res.status, 303);
  assert.equal(res.headers.get("Location"), "/");
  const setCookie = res.headers.get("Set-Cookie") ?? "";
  assert.match(setCookie, /^__Host-harrhy_session=/);
  assert.match(setCookie, /Secure/);
  assert.doesNotMatch(setCookie, /Domain=/);
});

test("Lexicons and OAuth metadata declare ATProto Spaces scopes and schemas", () => {
  const raw = buildBlogEntryRecord({
    title: "Hello Orbit",
    content: "Written in TeaCMS, published to PDS.",
  });
  const parsed = parseBlogEntry(
    `at://did:plc:jack/${BLOG_ENTRY_COLLECTION}/hello-orbit`,
    "bafycid1",
    raw,
  );
  assert.ok(parsed);
  assert.equal(parsed.title, "Hello Orbit");
  assert.equal(parsed.rkey, "hello-orbit");
  assert.equal(parsed.visibility, "public");

  const spacePage = buildSitePageSpaceRecord({
    path: "drafts/secret",
    title: "Private Draft",
    content: "Only in my ATProto Space.",
    visibility: "private",
  });
  assert.equal(spacePage.$type, SITE_PAGE_COLLECTION);
  assert.equal(teacmsSiteSpace.$spaceType, SITE_SPACE_TYPE);
  assert.equal(
    teacmsSiteSpace.spaceRefFor("did:plc:jack", "jack").toString(),
    formatSiteSpaceUri("did:plc:jack", "jack"),
  );

  const meta = buildOAuthClientMetadata("https://auth.harrhy.xyz");
  assert.equal(
    meta.client_id,
    "https://auth.harrhy.xyz/.well-known/oauth-client-metadata.json",
  );
  assert.equal(meta.dpop_bound_access_tokens, true);
  assert.ok(meta.scope?.includes(`space:${SITE_SPACE_TYPE}?manage=create`));
  assert.ok(meta.scope?.includes(`space:${SITE_SPACE_TYPE}?authority=*`));
});

test("JSON KV OAuth StateStore persists and rehydrates WebCrypto DPoP keys", async () => {
  const backing = new Map<string, string>();
  const store = createJsonKvStateStore({
    get: (k) => backing.get(k) ?? null,
    put: (k, v) => {
      backing.set(k, v);
    },
    del: (k) => {
      backing.delete(k);
    },
  });

  const key = await generateWebCryptoEs256Key("dpop-1");
  await store.set("st-1", {
    iss: "https://pds.harrhy.xyz",
    dpopKey: key,
    authMethod: { method: "none" },
    verifier: "pkce-verifier-123",
    appState: "/jack",
  });

  const loaded = await store.get("st-1");
  assert.ok(loaded);
  assert.equal(loaded.iss, "https://pds.harrhy.xyz");
  assert.equal(loaded.dpopKey.kid, "dpop-1");
  assert.equal(loaded.dpopKey.isPrivate, true);
  const jwt = await loaded.dpopKey.createJwt(
    { alg: "ES256" },
    { sub: "did:plc:jack" },
  );
  assert.equal(jwt.split(".").length, 3);
});

test("ATProto managedspace checkAccess and Space notification handlers validate tokens and URIs", async () => {
  const uri = formatSiteSpaceUri("did:plc:jack", "jack");
  const parsed = parseSpaceUri(uri);
  assert.deepEqual(parsed, {
    uri,
    authority: "did:plc:jack",
    spaceType: SITE_SPACE_TYPE,
    skey: "jack",
  });

  const checkRes = await handleManagedSpaceCheckAccess(
    new Request(
      `https://auth.harrhy.xyz/xrpc/com.atproto.managedspace.checkAccess?space=${encodeURIComponent(uri)}&repo=did:plc:editor1`,
    ),
    {
      checkAccess: ({ space, repo }) => ({
        read: space.skey === "jack" && repo === "did:plc:editor1",
        write: repo === "did:plc:editor1",
      }),
    },
  );
  assert.equal(checkRes.status, 200);
  assert.deepEqual(await checkRes.json(), { read: true, write: true });

  const badCheck = await handleManagedSpaceCheckAccess(
    new Request(
      "https://auth.harrhy.xyz/xrpc/com.atproto.managedspace.checkAccess?space=not-a-space&repo=bad",
    ),
    { checkAccess: () => ({ read: false, write: false }) },
  );
  assert.equal(badCheck.status, 400);

  const confirmOk = await handleSpaceConfirmRegistration(
    new Request(
      "https://auth.harrhy.xyz/xrpc/com.atproto.space.confirmRegistration",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          space: uri,
          token: "secret-tok-1",
          challenge: "chal-abc",
        }),
      },
    ),
    () => "secret-tok-1",
  );
  assert.equal(confirmOk.status, 200);
  assert.deepEqual(await confirmOk.json(), { challenge: "chal-abc" });

  const confirmBad = await handleSpaceConfirmRegistration(
    new Request(
      "https://auth.harrhy.xyz/xrpc/com.atproto.space.confirmRegistration",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          space: uri,
          token: "wrong-token",
          challenge: "chal-abc",
        }),
      },
    ),
    () => "secret-tok-1",
  );
  assert.equal(confirmBad.status, 401);

  let notifiedRepo = "";
  const notifyRes = await handleSpaceUpdateNotification(
    new Request(
      "https://auth.harrhy.xyz/xrpc/com.atproto.space.notifySpaceUpdate",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          space: uri,
          token: "secret-tok-1",
          repo: "did:plc:editor1",
          repoRev: "3mabc",
        }),
      },
    ),
    {
      getExpectedToken: () => "secret-tok-1",
      onUpdate: (ev) => {
        notifiedRepo = ev.repo ?? "";
      },
    },
  );
  assert.equal(notifyRes.status, 200);
  assert.equal(notifiedRepo, "did:plc:editor1");
});

function toBase64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

test("verifyAtprotoServiceAuthJwt cryptographically verifies ES256 service auth and rejects invalid claims", async () => {
  const kp = await P256Keypair.create();
  const didKey = kp.did();

  const signJwt = async (payload: Record<string, unknown>) => {
    const header = toBase64Url(
      new TextEncoder().encode(JSON.stringify({ alg: "ES256", typ: "JWT" })),
    );
    const body = toBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
    const sig = await kp.sign(new TextEncoder().encode(`${header}.${body}`));
    return `${header}.${body}.${toBase64Url(sig)}`;
  };

  const now = Math.floor(Date.now() / 1000);
  const validJwt = await signJwt({
    iss: "did:plc:authority1",
    aud: "did:web:hub.harrhy.xyz#managedspace",
    lxm: "com.atproto.managedspace.checkAccess",
    iat: now,
    exp: now + 60,
  });

  assert.equal(
    await verifyAtprotoServiceAuthJwt(`Bearer ${validJwt}`, {
      expectedIss: "did:plc:authority1",
      expectedAud: "did:web:hub.harrhy.xyz#managedspace",
      expectedLxm: "com.atproto.managedspace.checkAccess",
      resolveDidKey: async () => didKey,
    }),
    true,
  );

  // Wrong aud rejected
  assert.equal(
    await verifyAtprotoServiceAuthJwt(`Bearer ${validJwt}`, {
      expectedIss: "did:plc:authority1",
      expectedAud: "did:web:other.example",
      expectedLxm: "com.atproto.managedspace.checkAccess",
      resolveDidKey: async () => didKey,
    }),
    false,
  );

  // Expired token rejected
  const expiredJwt = await signJwt({
    iss: "did:plc:authority1",
    aud: "did:web:hub.harrhy.xyz#managedspace",
    lxm: "com.atproto.managedspace.checkAccess",
    exp: now - 120,
  });
  assert.equal(
    await verifyAtprotoServiceAuthJwt(`Bearer ${expiredJwt}`, {
      expectedIss: "did:plc:authority1",
      expectedAud: "did:web:hub.harrhy.xyz#managedspace",
      expectedLxm: "com.atproto.managedspace.checkAccess",
      resolveDidKey: async () => didKey,
    }),
    false,
  );

  // Tampered signature rejected
  assert.equal(
    await verifyAtprotoServiceAuthJwt(`Bearer ${validJwt.slice(0, -4)}AAAA`, {
      expectedIss: "did:plc:authority1",
      expectedAud: "did:web:hub.harrhy.xyz#managedspace",
      expectedLxm: "com.atproto.managedspace.checkAccess",
      resolveDidKey: async () => didKey,
    }),
    false,
  );

  // Supports array of trusted issuers (e.g. space authority + PDS service did:web)
  assert.equal(
    didWebFromEndpoint("https://pds.harrhy.xyz"),
    "did:web:pds.harrhy.xyz",
  );
  assert.equal(
    await verifyAtprotoServiceAuthJwt(`Bearer ${validJwt}`, {
      expectedIss: ["did:web:pds.harrhy.xyz", "did:plc:authority1"],
      expectedAud: "did:web:hub.harrhy.xyz#managedspace",
      expectedLxm: "com.atproto.managedspace.checkAccess",
      resolveDidKey: async () => didKey,
    }),
    true,
  );
});

test("ensureSiteAtprotoSpace matches exact space URI instead of skey suffix", async () => {
  const seenCalls: Array<{ path: string; method: string }> = [];
  const fakeAgent = {
    did: "did:plc:jack123" as const,
    async fetchHandler(path: string, init?: RequestInit) {
      seenCalls.push({ path, method: init?.method ?? "GET" });
      if (path.startsWith("/xrpc/com.atproto.space.listSpaces")) {
        return Response.json({
          spaces: [
            {
              space: formatSiteSpaceUri("did:plc:jack123", "other-jack"),
              author: "did:plc:jack123",
              spaceType: SITE_SPACE_TYPE,
            },
          ],
        });
      }
      if (path.startsWith("/xrpc/com.atproto.space.createSpace")) {
        return Response.json({
          space: formatSiteSpaceUri("did:plc:jack123", "jack"),
          uri: formatSiteSpaceUri("did:plc:jack123", "jack"),
        });
      }
      if (path.startsWith("/xrpc/com.atproto.space.getSpace")) {
        return Response.json({
          space: formatSiteSpaceUri("did:plc:jack123", "jack"),
        });
      }
      return Response.json({ error: "Unexpected call" }, { status: 404 });
    },
  };

  await ensureSiteAtprotoSpace(fakeAgent, {
    authority: "did:plc:jack123",
    skey: "jack",
  });
  assert.ok(
    seenCalls.some((c) =>
      c.path.startsWith("/xrpc/com.atproto.space.createSpace"),
    ),
    "must create space when only suffix-colliding skey 'other-jack' exists",
  );
});

test("AtprotoPdsClient auto-refreshes expired accessJwt on ExpiredToken and retries putRecord", async () => {
  const calls: Array<{ url: string; auth: string | null }> = [];
  let refreshedTokens: { accessJwt: string; refreshJwt: string } | null = null;
  let putAttempts = 0;

  const client = new AtprotoPdsClient({
    pdsUrl: "https://pds.harrhy.xyz",
    accessJwt: "expired-access-jwt",
    refreshJwt: "valid-refresh-jwt",
    onSessionRefresh: (tokens) => {
      refreshedTokens = tokens;
    },
    fetchImpl: (async (input, init) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      calls.push({ url, auth: headers.get("Authorization") });

      if (url.endsWith("/xrpc/com.atproto.repo.putRecord")) {
        putAttempts += 1;
        if (putAttempts === 1) {
          return new Response(
            JSON.stringify({
              error: "ExpiredToken",
              message: "Token has expired",
            }),
            { status: 400, headers: { "Content-Type": "application/json" } },
          );
        }
        return Response.json({
          uri: "at://did:plc:jack/com.whtwnd.blog.entry/home",
          cid: "bafyfresh",
        });
      }

      if (url.endsWith("/xrpc/com.atproto.server.refreshSession")) {
        assert.equal(headers.get("Authorization"), "Bearer valid-refresh-jwt");
        return Response.json({
          accessJwt: "fresh-access-jwt",
          refreshJwt: "fresh-refresh-jwt",
        });
      }

      return new Response("not found", { status: 404 });
    }) as typeof fetch,
  });

  const result = await client.putRecord(
    "did:plc:jack",
    BLOG_ENTRY_COLLECTION,
    { title: "Hello" },
    "home",
  );
  assert.equal(result.uri, "at://did:plc:jack/com.whtwnd.blog.entry/home");
  assert.deepEqual(refreshedTokens, {
    accessJwt: "fresh-access-jwt",
    refreshJwt: "fresh-refresh-jwt",
  });
  assert.deepEqual(calls, [
    {
      url: "https://pds.harrhy.xyz/xrpc/com.atproto.repo.putRecord",
      auth: "Bearer expired-access-jwt",
    },
    {
      url: "https://pds.harrhy.xyz/xrpc/com.atproto.server.refreshSession",
      auth: "Bearer valid-refresh-jwt",
    },
    {
      url: "https://pds.harrhy.xyz/xrpc/com.atproto.repo.putRecord",
      auth: "Bearer fresh-access-jwt",
    },
  ]);
});

test("AtprotoPdsClient throws AtprotoAuthExpiredError when refreshSession also expires", async () => {
  const client = new AtprotoPdsClient({
    pdsUrl: "https://pds.harrhy.xyz",
    accessJwt: "expired-access-jwt",
    refreshJwt: "expired-refresh-jwt",
    fetchImpl: (async () =>
      new Response(
        JSON.stringify({
          error: "ExpiredToken",
          message: "Token has expired",
        }),
        { status: 400, headers: { "Content-Type": "application/json" } },
      )) as typeof fetch,
  });

  await assert.rejects(
    () =>
      client.putRecord(
        "did:plc:jack",
        BLOG_ENTRY_COLLECTION,
        { title: "Hello" },
        "home",
      ),
    (err: unknown) => err instanceof AtprotoAuthExpiredError,
  );
});

test("SSRF helpers block private IPv4, CGNAT, IPv6, and WHATWG hex-normalized IPv4-mapped IPv6", async () => {
  for (const host of [
    "localhost",
    "sub.localhost",
    "printer.local",
    "metadata.google.internal",
    "0.0.0.1",
    "10.0.0.1",
    "100.64.0.1",
    "127.0.0.1",
    "169.254.169.254",
    "172.16.0.1",
    "192.168.1.1",
    "::1",
    "::",
    "fc00::1",
    "fd12:3456::1",
    "fe80::1",
    "64:ff9b::127.0.0.1",
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "::ffff:a9fe:a9fe",
    "::ffff:6440:1",
    "::ffff:a00:1",
    "::ffff:c0a8:101",
    "s3.harrhy.xyz",
    "S3.HARRHY.XYZ.",
    "artbin.s3.harrhy.xyz",
    "51.222.138.167",
    "::ffff:51.222.138.167",
    "::ffff:33de:8aa7",
    "2607:5300:205:200::c7e2",
    "[2607:5300:0205:0200:0000:0000:0000:C7E2]",
    "user@example.com",
    "example.com/evil",
  ]) {
    assert.equal(isBlockedIpOrHost(host), true, `expected blocked: ${host}`);
  }

  assert.equal(isBlockedIpOrHost("example.com"), false);
  assert.equal(isBlockedIpOrHost("1.1.1.1"), false);
  assert.equal(isBlockedIpOrHost("2606:4700:4700::1111"), false);
  assert.equal(isBlockedIpOrHost("2607:5300:205:200::1"), false);

  assert.throws(() => assertSafePublicUrl("https://s3.harrhy.xyz/bucket/key"));
  assert.throws(() => assertSafePublicUrl("https://51.222.138.167/"));
  assert.throws(() =>
    assertSafePublicUrl("https://[2607:5300:205:200::c7e2]/"),
  );

  assert.throws(() => assertSafePublicUrl("https://[::ffff:7f00:1]/x"));
  assert.throws(() => assertSafePublicUrl("https://[::ffff:a9fe:a9fe]/latest"));
  assert.throws(() => assertSafePublicUrl("https://100.64.0.1/api"));
  assert.throws(() => assertSafePublicUrl("http://example.com/plain"));
  assert.throws(() => assertSafePublicUrl("https://user:pass@example.com/"));
  assert.equal(
    assertSafePublicUrl("http://127.0.0.1:2583/xrpc", {
      allowHttpLocalhost: true,
    }).hostname,
    "127.0.0.1",
  );

  // Redirect to loopback is blocked
  const safeFetch = createSsrfSafeFetch(
    async () =>
      new Response(null, {
        status: 302,
        headers: { Location: "https://[::ffff:7f00:1]/secret" },
      }),
  );
  await assert.rejects(() => safeFetch("https://example.com/start"));

  // did:web encoded `/` injection rejected without calling fetch
  let fetchCalled = false;
  const neverFetch = (async () => {
    fetchCalled = true;
    return Response.json({});
  }) as typeof fetch;
  assert.equal(
    await resolveDidDocument("did:web:example.com%2F..%2Fadmin", {
      fetchImpl: neverFetch,
    }),
    null,
  );
  assert.equal(
    await resolveDidDocument("did:web:user%40example.com", {
      fetchImpl: neverFetch,
    }),
    null,
  );
  assert.equal(
    await resolveDidDocument("did:web:127.0.0.1", {
      fetchImpl: neverFetch,
    }),
    null,
  );
  assert.equal(fetchCalled, false);
});

test("session and bounce tokens enforce typ separation and safe relative redirect paths", async () => {
  const secret = "token-separation-secret";
  const session = {
    did: "did:plc:jack123",
    handle: "jack.harrhy.xyz",
    accessJwt: "",
    refreshJwt: "",
    pdsUrl: "https://pds.harrhy.xyz",
    isLocal: true,
  };

  const sessionToken = await sealSession(session, secret, 60);
  const bounceToken = await sealAuthBounce(
    session,
    "https://cms.harrhy.xyz",
    secret,
    60_000,
  );

  // Cross-use rejected
  assert.equal(
    await unsealAuthBounce(sessionToken, "https://cms.harrhy.xyz", secret),
    null,
  );
  assert.equal(await unsealSession(bounceToken, secret), null);

  // Wrong target origin rejected
  assert.equal(
    await unsealAuthBounce(bounceToken, "https://other.harrhy.xyz", secret),
    null,
  );
  // Correct target origin accepted
  assert.deepEqual(
    await unsealAuthBounce(bounceToken, "https://cms.harrhy.xyz", secret),
    session,
  );

  // Backward compatibility: legacy session token without `typ` is still accepted by unsealSession
  const legacyBody = { session, exp: Date.now() + 60_000 };
  const legacyPayload = toBase64Url(
    new TextEncoder().encode(JSON.stringify(legacyBody)),
  );
  const hmacKey = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const legacySig = new Uint8Array(
    await crypto.subtle.sign(
      "HMAC",
      hmacKey,
      new TextEncoder().encode(legacyPayload),
    ),
  );
  const legacyToken = `${legacyPayload}.${toBase64Url(legacySig)}`;
  assert.deepEqual(await unsealSession(legacyToken, secret), session);
  assert.equal(
    await unsealAuthBounce(legacyToken, "https://cms.harrhy.xyz", secret),
    null,
  );

  // Relative redirect path hardening
  assert.equal(isSafeRelativeRedirectPath("/dashboard?tab=1"), true);
  assert.equal(isSafeRelativeRedirectPath("//evil.com"), false);
  assert.equal(isSafeRelativeRedirectPath("/\\evil.com"), false);
  assert.equal(isSafeRelativeRedirectPath("/ok\r\nSet-Cookie: a=b"), false);
  assert.equal(isSafeRelativeRedirectPath("/ok\x00evil"), false);
});

test("browser-bound auth nonce helpers protect OAuth state and /_auth/callback bounce redemption", async () => {
  const secret = "nonce-binding-secret-123";
  const session = {
    did: "did:plc:jack123",
    handle: "jack.harrhy.xyz",
    accessJwt: "",
    refreshJwt: "",
    pdsUrl: "https://pds.harrhy.xyz",
    isLocal: true,
    authMode: "oauth" as const,
  };

  // OAuth state nonce binding
  const oauthNonce = generateAuthNonce();
  const httpsNonceCookie = buildAuthNonceCookie(
    oauthNonce,
    "https://auth.harrhy.xyz",
  );
  assert.match(
    httpsNonceCookie,
    new RegExp(`^${HOST_AUTH_NONCE_COOKIE_NAME}=`),
  );
  assert.match(httpsNonceCookie, /HttpOnly/);
  assert.match(httpsNonceCookie, /SameSite=Lax/);
  assert.match(httpsNonceCookie, /Secure/);

  const httpNonceCookie = buildAuthNonceCookie(
    oauthNonce,
    "http://auth.localhost:4200",
  );
  assert.match(httpNonceCookie, new RegExp(`^${DEV_AUTH_NONCE_COOKIE_NAME}=`));
  assert.doesNotMatch(httpNonceCookie, /Secure/);

  const encodedState = encodeBoundOAuthState("/dashboard", oauthNonce);
  assert.deepEqual(verifyBoundOAuthState(encodedState, oauthNonce), {
    ok: true,
    next: "/dashboard",
  });
  assert.deepEqual(verifyBoundOAuthState(encodedState, null), { ok: false });
  assert.deepEqual(verifyBoundOAuthState(encodedState, "wrong-nonce"), {
    ok: false,
  });
  assert.deepEqual(verifyBoundOAuthState("/plain-legacy-state", oauthNonce), {
    ok: false,
  });

  // 1. Direct /bounce unbound token (`authOrigin` present, no `nonce`) initiates browser nonce challenge instead of logging victim in
  const unboundToken = await sealAuthBounce(
    session,
    "https://siliconharbour.dev",
    secret,
    { authOrigin: "https://auth.harrhy.xyz" },
  );
  const challengeRes = await handleAuthBounceCallback(
    new Request(
      `https://siliconharbour.dev/_auth/callback?token=${encodeURIComponent(unboundToken)}&next=%2Fmanage`,
    ),
    secret,
  );
  assert.equal(challengeRes.status, 303);
  const challengeLoc = new URL(challengeRes.headers.get("Location")!);
  assert.equal(challengeLoc.origin, "https://auth.harrhy.xyz");
  assert.equal(challengeLoc.pathname, "/bounce");
  assert.equal(
    challengeLoc.searchParams.get("next"),
    "https://siliconharbour.dev/manage",
  );
  const nonceCommitment = challengeLoc.searchParams.get("nonce")!;
  assert.ok(nonceCommitment);
  const challengeSetCookie = challengeRes.headers.get("Set-Cookie") ?? "";
  assert.match(challengeSetCookie, /^__Host-harrhy_auth_nonce=/);
  const nonceCookiePair = challengeSetCookie.split(";")[0]!;

  // 2. Nonce-bound bounce token is rejected (401) without matching cookie or with another browser's cookie
  const boundToken = await sealAuthBounce(
    session,
    "https://siliconharbour.dev",
    secret,
    { nonce: nonceCommitment },
  );
  const missingCookieRes = await handleAuthBounceCallback(
    new Request(
      `https://siliconharbour.dev/_auth/callback?token=${encodeURIComponent(boundToken)}&next=%2Fmanage`,
    ),
    secret,
  );
  assert.equal(missingCookieRes.status, 401);

  const wrongCookieRes = await handleAuthBounceCallback(
    new Request(
      `https://siliconharbour.dev/_auth/callback?token=${encodeURIComponent(boundToken)}&next=%2Fmanage`,
      {
        headers: {
          Cookie: `${HOST_AUTH_NONCE_COOKIE_NAME}=${encodeURIComponent(generateAuthNonce())}`,
        },
      },
    ),
    secret,
  );
  assert.equal(wrongCookieRes.status, 401);

  // 3. Matching browser nonce cookie redeems session and clears __Host-harrhy_auth_nonce
  const okRes = await handleAuthBounceCallback(
    new Request(
      `https://siliconharbour.dev/_auth/callback?token=${encodeURIComponent(boundToken)}&next=%2Fmanage`,
      { headers: { Cookie: nonceCookiePair } },
    ),
    secret,
  );
  assert.equal(okRes.status, 303);
  assert.equal(okRes.headers.get("Location"), "/manage");
  const okCookies = okRes.headers.getSetCookie();
  assert.equal(okCookies.length, 2);
  assert.match(okCookies[0]!, /^__Host-harrhy_session=/);
  assert.match(okCookies[1]!, /^__Host-harrhy_auth_nonce=;.*Max-Age=0/);

  const rawNonce = decodeURIComponent(
    nonceCookiePair.slice(`${HOST_AUTH_NONCE_COOKIE_NAME}=`.length),
  );
  assert.equal(await hashAuthNonce(rawNonce), nonceCommitment);
  assert.equal(
    await unsealAuthBounce(boundToken, "https://siliconharbour.dev", secret, {
      cookieNonce: null,
    }),
    null,
  );
  assert.deepEqual(
    await unsealAuthBounce(boundToken, "https://siliconharbour.dev", secret, {
      cookieNonce: rawNonce,
    }),
    session,
  );
});
