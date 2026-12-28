import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import {
  unsealSession,
  type AsyncKvAdapter,
  type PdsSession,
} from "@harrhy/atproto";
import { createNodeSqlStorage } from "@harrhy/orbit";
import type { HubEnv } from "../src/env.ts";
import { isAllowedBounceOrigin } from "../src/host-routing.ts";
import { createHarbourStore } from "../src/orbs/harbour/store/index.ts";
import { createAuthRouter } from "../src/routers/auth.ts";
import { createHarbourRouter } from "../src/routers/harbour/index.ts";
import {
  sealMcpAccessToken,
  unsealMcpAccessToken,
} from "../src/shared/oauth-as.ts";

const TEST_SECRET = "test-session-secret-0123456789abcdef";

function createMemoryKv(): AsyncKvAdapter & { takeCount: number } {
  const map = new Map<string, string>();
  const kv: AsyncKvAdapter & { takeCount: number } = {
    takeCount: 0,
    get: (k) => map.get(k) ?? null,
    put: (k, v) => {
      map.set(k, v);
    },
    del: (k) => {
      map.delete(k);
    },
    take: (k) => {
      kv.takeCount += 1;
      const val = map.get(k) ?? null;
      if (val !== null) map.delete(k);
      return val;
    },
  };
  return kv;
}

async function pkceS256(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(verifier),
  );
  return Buffer.from(digest).toString("base64url");
}

function makeRouter(opts: { kv: AsyncKvAdapter; session: PdsSession | null }) {
  return createAuthRouter({
    getSession: async () => opts.session,
    getLocalDomain: () => "harrhy.xyz",
    getSessionSecret: () => TEST_SECRET,
    getCookieDomain: () => undefined,
    getDefaultAfterLoginUrl: (u) => `${u.origin}/`,
    isDevLocalPds: () => false,
    getPdsUrl: () => "https://pds.harrhy.xyz",
    createOAuthClient: () => {
      throw new Error("unused");
    },
    createDevSession: async () => {
      throw new Error("unused");
    },
    renderLoginHtml: async () => new Response("login"),
    renderClaimHtml: async ({ error }) =>
      new Response(error ?? "claim", { status: error ? 400 : 200 }),
    renderOAuthAuthorizeHtml: async (props) =>
      Response.json({ rendered: true, props }),
    getAuthKv: () => opts.kv,
  });
}

test("MCP OAuth 2.1 AS: metadata, dynamic registration, CSRF-bound consent, PKCE S256 mcp_access exchange, atomic take, refresh rotation, and revocation", async () => {
  const kv = createMemoryKv();
  const alice: PdsSession = {
    did: "did:plc:alice123",
    handle: "alice.harrhy.xyz",
    accessJwt: "",
    refreshJwt: "",
    pdsUrl: "https://pds.harrhy.xyz",
    isLocal: false,
    authMode: "oauth",
  };

  // 1. Server metadata (RFC 8414)
  const routerAnon = makeRouter({ kv, session: null });
  const metaRes = await routerAnon.fetch(
    new Request(
      "https://auth.harrhy.xyz/.well-known/oauth-authorization-server",
    ),
  );
  assert.equal(metaRes.status, 200);
  const meta = (await metaRes.json()) as Record<string, unknown>;
  assert.equal(meta.issuer, "https://auth.harrhy.xyz");
  assert.equal(
    meta.authorization_endpoint,
    "https://auth.harrhy.xyz/oauth/authorize",
  );
  assert.equal(meta.token_endpoint, "https://auth.harrhy.xyz/oauth/token");
  assert.equal(
    meta.registration_endpoint,
    "https://auth.harrhy.xyz/oauth/register",
  );
  assert.equal(
    meta.revocation_endpoint,
    "https://auth.harrhy.xyz/oauth/revoke",
  );
  assert.deepEqual(meta.token_endpoint_auth_methods_supported, ["none"]);

  // 2. Dynamic Client Registration rejects bad redirect URIs and oversized bodies (>16 KB)
  const badRegRes = await routerAnon.fetch(
    new Request("https://auth.harrhy.xyz/oauth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_name: "Evil",
        redirect_uris: ["javascript:alert(1)"],
      }),
    }),
  );
  assert.equal(badRegRes.status, 400);

  const hugeRegRes = await routerAnon.fetch(
    new Request("https://auth.harrhy.xyz/oauth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_name: "x".repeat(20_000),
        redirect_uris: ["https://chatgpt.com/cb"],
      }),
    }),
  );
  assert.equal(hugeRegRes.status, 413);

  // Valid registration (ChatGPT callback)
  const redirectUri = "https://chatgpt.com/connector_platform_oauth_redirect";
  const regRes = await routerAnon.fetch(
    new Request("https://auth.harrhy.xyz/oauth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_name: "ChatGPT",
        redirect_uris: [redirectUri],
      }),
    }),
  );
  assert.equal(regRes.status, 201);
  const reg = (await regRes.json()) as { client_id: string };
  assert.ok(reg.client_id.startsWith("mcp_"));

  // 3. Unauthenticated GET /oauth/authorize bounces to /login?next=...
  const verifier =
    "verifier-0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
  const challenge = await pkceS256(verifier);
  const authUrl = new URL("https://auth.harrhy.xyz/oauth/authorize");
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("client_id", reg.client_id);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("code_challenge", challenge);
  authUrl.searchParams.set("code_challenge_method", "S256");
  authUrl.searchParams.set("state", "st_xyz");
  authUrl.searchParams.set("resource", "https://siliconharbour.dev/mcp");

  // Unsupported resource is rejected
  const badResourceUrl = new URL(authUrl);
  badResourceUrl.searchParams.set("resource", "https://evil.example/mcp");
  const badResourceRes = await routerAnon.fetch(new Request(badResourceUrl));
  assert.equal(badResourceRes.status, 400);

  const anonAuthRes = await routerAnon.fetch(new Request(authUrl));
  assert.equal(anonAuthRes.status, 303);
  assert.ok(
    anonAuthRes.headers
      .get("Location")
      ?.startsWith("https://auth.harrhy.xyz/login?next="),
  );

  // 4. Authenticated GET /oauth/authorize renders consent page with CSRF token
  const routerAuthed = makeRouter({ kv, session: alice });
  const consentRes = await routerAuthed.fetch(new Request(authUrl));
  assert.equal(consentRes.status, 200);
  const consentJson = (await consentRes.json()) as {
    rendered: boolean;
    props: { clientName: string; resource: string; csrfToken: string };
  };
  assert.equal(consentJson.props.clientName, "ChatGPT");
  assert.equal(consentJson.props.resource, "https://siliconharbour.dev/mcp");
  assert.ok(consentJson.props.csrfToken.length > 20);

  // 5a. POST /oauth/authorize without csrf_token is rejected (403)
  const missingCsrfForm = new URLSearchParams({
    response_type: "code",
    client_id: reg.client_id,
    redirect_uri: redirectUri,
    code_challenge: challenge,
    code_challenge_method: "S256",
    state: "st_xyz",
    resource: "https://siliconharbour.dev/mcp",
    decision: "approve",
  });
  const missingCsrfRes = await routerAuthed.fetch(
    new Request("https://auth.harrhy.xyz/oauth/authorize", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: missingCsrfForm.toString(),
    }),
  );
  assert.equal(missingCsrfRes.status, 403);

  // 5b. POST /oauth/authorize approve with valid csrf_token -> 303 with code
  const approveForm = new URLSearchParams(missingCsrfForm);
  approveForm.set("csrf_token", consentJson.props.csrfToken);
  const approveRes = await routerAuthed.fetch(
    new Request("https://auth.harrhy.xyz/oauth/authorize", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: approveForm.toString(),
    }),
  );
  assert.equal(approveRes.status, 303);
  const cbUrl = new URL(approveRes.headers.get("Location")!);
  assert.equal(cbUrl.origin + cbUrl.pathname, redirectUri);
  assert.equal(cbUrl.searchParams.get("state"), "st_xyz");
  const code = cbUrl.searchParams.get("code")!;
  assert.ok(code.startsWith("mcpc_"));

  // 6a. Token endpoint validation checks (before consuming valid code)
  // Missing client_id
  const missingClientRes = await routerAnon.fetch(
    new Request("https://auth.harrhy.xyz/oauth/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        redirect_uri: redirectUri,
        code,
        code_verifier: verifier,
      }).toString(),
    }),
  );
  assert.equal(missingClientRes.status, 400);

  // Invalid code_verifier grammar (RFC 7636 §4.1: <43 chars)
  const badVerifierRes = await routerAnon.fetch(
    new Request("https://auth.harrhy.xyz/oauth/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: reg.client_id,
        redirect_uri: redirectUri,
        code,
        code_verifier: "too-short",
      }).toString(),
    }),
  );
  assert.equal(badVerifierRes.status, 400);

  // Malformed Authorization: Basic header -> 401 invalid_client
  const badBasicRes = await routerAnon.fetch(
    new Request("https://auth.harrhy.xyz/oauth/token", {
      method: "POST",
      headers: {
        Authorization: "Basic !!!not-base64!!!",
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        redirect_uri: redirectUri,
        code,
        code_verifier: verifier,
      }).toString(),
    }),
  );
  assert.equal(badBasicRes.status, 401);
  assert.equal(
    ((await badBasicRes.json()) as { error: string }).error,
    "invalid_client",
  );

  // Mismatched Basic vs body client_id -> 400 invalid_request
  const mismatchBasicRes = await routerAnon.fetch(
    new Request("https://auth.harrhy.xyz/oauth/token", {
      method: "POST",
      headers: {
        Authorization: `Basic ${btoa(`${reg.client_id}:`)}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: "mcp_other_client",
        redirect_uri: redirectUri,
        code,
        code_verifier: verifier,
      }).toString(),
    }),
  );
  assert.equal(mismatchBasicRes.status, 400);
  assert.equal(
    ((await mismatchBasicRes.json()) as { error: string }).error,
    "invalid_request",
  );

  // 6b. Token exchange with valid PKCE verifier -> sealed mcp_access token + refresh_token
  const takesBeforeCode = kv.takeCount;
  const tokenRes = await routerAnon.fetch(
    new Request("https://auth.harrhy.xyz/oauth/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: reg.client_id,
        redirect_uri: redirectUri,
        code,
        code_verifier: verifier,
      }).toString(),
    }),
  );
  assert.equal(tokenRes.status, 200);
  assert.equal(kv.takeCount, takesBeforeCode + 1);
  const tokens = (await tokenRes.json()) as {
    access_token: string;
    refresh_token: string;
    token_type: string;
    expires_in: number;
  };
  assert.equal(tokens.token_type, "Bearer");
  assert.equal(tokens.expires_in, 3600);

  // P0-1: mcp_access token MUST be rejected by unsealSession
  assert.equal(await unsealSession(tokens.access_token, TEST_SECRET), null);

  // P0-1: mcp_access token is accepted on matching resource and rejected on wrong resource
  const unsealedMatch = await unsealMcpAccessToken(
    tokens.access_token,
    TEST_SECRET,
    "https://siliconharbour.dev/mcp",
  );
  assert.equal(unsealedMatch?.typ, "mcp_access");
  assert.equal(unsealedMatch?.sub, alice.did);
  assert.equal(unsealedMatch?.handle, alice.handle);
  assert.equal(unsealedMatch?.client_id, reg.client_id);
  assert.equal(unsealedMatch?.resource, "https://siliconharbour.dev/mcp");

  assert.equal(
    await unsealMcpAccessToken(
      tokens.access_token,
      TEST_SECRET,
      "https://api.harrhy.xyz/mcp",
    ),
    null,
  );

  // Code replay must fail (single-use)
  const replayRes = await routerAnon.fetch(
    new Request("https://auth.harrhy.xyz/oauth/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: reg.client_id,
        redirect_uri: redirectUri,
        code,
        code_verifier: verifier,
      }).toString(),
    }),
  );
  assert.equal(replayRes.status, 400);

  // 7. Refresh token requires client_id, uses atomic take, and rotates
  const refreshMissingClient = await routerAnon.fetch(
    new Request("https://auth.harrhy.xyz/oauth/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: tokens.refresh_token,
      }).toString(),
    }),
  );
  assert.equal(refreshMissingClient.status, 400);

  const takesBeforeRefresh = kv.takeCount;
  const refreshRes = await routerAnon.fetch(
    new Request("https://auth.harrhy.xyz/oauth/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: reg.client_id,
        refresh_token: tokens.refresh_token,
      }).toString(),
    }),
  );
  assert.equal(refreshRes.status, 200);
  assert.equal(kv.takeCount, takesBeforeRefresh + 1);
  const rotated = (await refreshRes.json()) as {
    access_token: string;
    refresh_token: string;
  };
  assert.notEqual(rotated.refresh_token, tokens.refresh_token);
  assert.equal(await unsealSession(rotated.access_token, TEST_SECRET), null);
  const unsealed2 = await unsealMcpAccessToken(
    rotated.access_token,
    TEST_SECRET,
    "https://siliconharbour.dev/mcp",
  );
  assert.equal(unsealed2?.sub, alice.did);

  // Old refresh token replay must fail
  const staleRefreshRes = await routerAnon.fetch(
    new Request("https://auth.harrhy.xyz/oauth/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: reg.client_id,
        refresh_token: tokens.refresh_token,
      }).toString(),
    }),
  );
  assert.equal(staleRefreshRes.status, 400);

  // 8. POST /oauth/revoke revokes refresh token (RFC 7009)
  const revokeRes = await routerAnon.fetch(
    new Request("https://auth.harrhy.xyz/oauth/revoke", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token: rotated.refresh_token }).toString(),
    }),
  );
  assert.equal(revokeRes.status, 200);

  const revokedRefreshRes = await routerAnon.fetch(
    new Request("https://auth.harrhy.xyz/oauth/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: reg.client_id,
        refresh_token: rotated.refresh_token,
      }).toString(),
    }),
  );
  assert.equal(revokedRefreshRes.status, 400);
});

test("P2-1: Harbour MCP returns 401 + WWW-Authenticate on invalid/expired/wrong-resource Bearer token while headerless stays 200 public", async () => {
  const db = new DatabaseSync(":memory:");
  try {
    const store = await createHarbourStore(createNodeSqlStorage(db), {
      bootstrapSuperadminDids: ["did:plc:jack"],
    });
    const router = createHarbourRouter(store, {
      getSession: async () => null,
      getSessionSecret: () => TEST_SECRET,
      getAuthOrigin: () => "https://auth.harrhy.xyz",
    });

    const rpcBody = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "search", arguments: {} },
    });

    // 1. Headerless stays 200 public
    const publicRes = await router.fetch(
      new Request("https://siliconharbour.dev/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        body: rpcBody,
      }),
    );
    assert.equal(publicRes.status, 200);

    // 2. Invalid Bearer token -> 401 + WWW-Authenticate
    const invalidRes = await router.fetch(
      new Request("https://siliconharbour.dev/mcp", {
        method: "POST",
        headers: {
          Authorization: "Bearer totally-invalid-token",
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        body: rpcBody,
      }),
    );
    assert.equal(invalidRes.status, 401);
    const wwwAuth = invalidRes.headers.get("WWW-Authenticate") ?? "";
    assert.match(wwwAuth, /error="invalid_token"/);
    assert.match(
      wwwAuth,
      /resource_metadata="https:\/\/siliconharbour\.dev\/\.well-known\/oauth-protected-resource"/,
    );

    // 3. Wrong-resource mcp_access token -> 401
    const wrongResourceToken = await sealMcpAccessToken(
      {
        sub: "did:plc:alice123",
        handle: "alice.harrhy.xyz",
        client_id: "mcp_client1",
        scope: "mcp",
        resource: "https://api.harrhy.xyz/mcp",
      },
      TEST_SECRET,
    );
    const wrongRes = await router.fetch(
      new Request("https://siliconharbour.dev/mcp", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${wrongResourceToken}`,
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        body: rpcBody,
      }),
    );
    assert.equal(wrongRes.status, 401);

    // 4. Matching-resource mcp_access token -> 200 authenticated
    const validToken = await sealMcpAccessToken(
      {
        sub: "did:plc:alice123",
        handle: "alice.harrhy.xyz",
        client_id: "mcp_client1",
        scope: "mcp",
        resource: "https://siliconharbour.dev/mcp",
      },
      TEST_SECRET,
    );
    const validRes = await router.fetch(
      new Request("https://siliconharbour.dev/mcp", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${validToken}`,
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        body: rpcBody,
      }),
    );
    assert.equal(validRes.status, 200);
  } finally {
    db.close();
  }
});

test("P2-2: isAllowedBounceOrigin restricts to explicit SITE_BRANDS origins and rejects worldview/pds/user-4orm", () => {
  const prodEnv = {
    NODE_ENV: "production",
    ORBIT_HANDLE_DOMAIN: "harrhy.xyz",
  } as unknown as HubEnv;
  const authUrl = new URL("https://auth.harrhy.xyz/bounce");

  assert.equal(
    isAllowedBounceOrigin(prodEnv, "https://harrhy.xyz", authUrl),
    true,
  );
  assert.equal(
    isAllowedBounceOrigin(prodEnv, "https://teacms.harrhy.xyz", authUrl),
    true,
  );
  assert.equal(
    isAllowedBounceOrigin(prodEnv, "https://infra.harrhy.xyz", authUrl),
    true,
  );
  assert.equal(
    isAllowedBounceOrigin(prodEnv, "https://4orm.harrhy.xyz", authUrl),
    true,
  );
  assert.equal(
    isAllowedBounceOrigin(prodEnv, "https://siliconharbour.dev", authUrl),
    true,
  );
  assert.equal(
    isAllowedBounceOrigin(prodEnv, "https://www.siliconharbour.dev", authUrl),
    true,
  );

  // Rejected origins
  assert.equal(
    isAllowedBounceOrigin(prodEnv, "https://worldview.harrhy.xyz", authUrl),
    false,
  );
  assert.equal(
    isAllowedBounceOrigin(prodEnv, "https://pds.harrhy.xyz", authUrl),
    false,
  );
  assert.equal(
    isAllowedBounceOrigin(prodEnv, "https://alice.4orm.harrhy.xyz", authUrl),
    false,
  );
  assert.equal(
    isAllowedBounceOrigin(prodEnv, "https://evil.example", authUrl),
    false,
  );
});

test("Auth hardening: logout clears KV tokens and claimSubmit blocks missing invite, external handles, and reserved handles", async () => {
  const kv = createMemoryKv();
  const alice: PdsSession = {
    did: "did:plc:alice123",
    handle: "alice.harrhy.xyz",
    accessJwt: "",
    refreshJwt: "",
    pdsUrl: "https://pds.harrhy.xyz",
    isLocal: true,
    authMode: "oauth",
  };
  await kv.put(`atproto-oauth-session:${alice.did}`, "{}");
  await kv.put(`pds-session-tokens:${alice.did}`, "{}");

  const router = makeRouter({ kv, session: alice });
  const logoutRes = await router.fetch(
    new Request("https://auth.harrhy.xyz/logout", { method: "POST" }),
  );
  assert.equal(logoutRes.status, 303);
  assert.equal(await kv.get(`atproto-oauth-session:${alice.did}`), null);
  assert.equal(await kv.get(`pds-session-tokens:${alice.did}`), null);

  // Missing invite code
  const noInviteRes = await router.fetch(
    new Request("https://auth.harrhy.xyz/claim", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        username: "bob",
        email: "bob@example.com",
        password: "secretpassword",
      }).toString(),
    }),
  );
  assert.equal(noInviteRes.status, 400);
  assert.match(await noInviteRes.text(), /Invalid invite code/);

  // Reserved handle
  const reservedRes = await router.fetch(
    new Request("https://auth.harrhy.xyz/claim", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        inviteCode: "inv-123",
        username: "admin",
        email: "admin@example.com",
        password: "secretpassword",
      }).toString(),
    }),
  );
  assert.equal(reservedRes.status, 400);
  assert.match(await reservedRes.text(), /Handle not available/);

  // External handle
  const externalRes = await router.fetch(
    new Request("https://auth.harrhy.xyz/claim", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        inviteCode: "inv-123",
        username: "bob.bsky.social",
        email: "bob@example.com",
        password: "secretpassword",
      }).toString(),
    }),
  );
  assert.equal(externalRes.status, 400);
  assert.match(await externalRes.text(), /Invalid handle/);
});
