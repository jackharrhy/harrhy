import assert from "node:assert/strict";
import test from "node:test";
import {
  unsealSession,
  type AsyncKvAdapter,
  type PdsSession,
} from "@harrhy/atproto";
import { createAuthRouter } from "../src/routers/auth.ts";

const TEST_SECRET = "test-session-secret-0123456789abcdef";

function createMemoryKv(): AsyncKvAdapter {
  const map = new Map<string, string>();
  return {
    get: (k) => map.get(k) ?? null,
    put: (k, v) => {
      map.set(k, v);
    },
    del: (k) => {
      map.delete(k);
    },
  };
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
    renderClaimHtml: async () => new Response("claim"),
    renderOAuthAuthorizeHtml: async (props) =>
      Response.json({ rendered: true, props }),
    getAuthKv: () => opts.kv,
  });
}

test("MCP OAuth 2.1 AS: metadata, dynamic registration, PKCE S256 code exchange, and refresh token rotation", async () => {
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

  // 2. Dynamic Client Registration rejects bad redirect URIs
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

  const anonAuthRes = await routerAnon.fetch(new Request(authUrl));
  assert.equal(anonAuthRes.status, 303);
  assert.ok(
    anonAuthRes.headers
      .get("Location")
      ?.startsWith("https://auth.harrhy.xyz/login?next="),
  );

  // 4. Authenticated GET /oauth/authorize renders consent page
  const routerAuthed = makeRouter({ kv, session: alice });
  const consentRes = await routerAuthed.fetch(new Request(authUrl));
  assert.equal(consentRes.status, 200);
  const consentJson = (await consentRes.json()) as {
    rendered: boolean;
    props: { clientName: string; resource: string };
  };
  assert.equal(consentJson.props.clientName, "ChatGPT");
  assert.equal(consentJson.props.resource, "https://siliconharbour.dev/mcp");

  // 5. POST /oauth/authorize approve -> 303 with code
  const approveForm = new URLSearchParams({
    response_type: "code",
    client_id: reg.client_id,
    redirect_uri: redirectUri,
    code_challenge: challenge,
    code_challenge_method: "S256",
    state: "st_xyz",
    resource: "https://siliconharbour.dev/mcp",
    decision: "approve",
  });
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

  // 6. Token exchange with valid PKCE verifier -> sealed access_token + refresh_token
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
  const tokens = (await tokenRes.json()) as {
    access_token: string;
    refresh_token: string;
    token_type: string;
    expires_in: number;
  };
  assert.equal(tokens.token_type, "Bearer");
  assert.equal(tokens.expires_in, 3600);
  const unsealed = await unsealSession(tokens.access_token, TEST_SECRET);
  assert.equal(unsealed?.did, alice.did);
  assert.equal(unsealed?.handle, alice.handle);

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

  // 7. Refresh token rotates and mints fresh sealed access_token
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
  const rotated = (await refreshRes.json()) as {
    access_token: string;
    refresh_token: string;
  };
  assert.notEqual(rotated.refresh_token, tokens.refresh_token);
  const unsealed2 = await unsealSession(rotated.access_token, TEST_SECRET);
  assert.equal(unsealed2?.did, alice.did);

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
});
