import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { AsyncKvAdapter, PdsSession } from "@harrhy/atproto";
import { createNodeSqlStorage, OrbAuthError } from "@harrhy/orbit";
import { createAuthAdminOrb } from "../src/orbs/auth-admin-orb.ts";
import { createAuthRouter, resetAuthRateLimits } from "../src/routers/auth.ts";
import type { PdsAdminAccountInfo } from "../src/shared/pds-admin.ts";

function makeMemoryKv(): AsyncKvAdapter & { keys: () => string[] } {
  const map = new Map<string, string>();
  return {
    get: (k) => map.get(k) ?? null,
    put: (k, v) => {
      map.set(k, v);
    },
    del: (k) => {
      map.delete(k);
    },
    take: (k) => {
      const v = map.get(k) ?? null;
      map.delete(k);
      return v;
    },
    keys: () => [...map.keys()],
  };
}

async function makeHarness(initialSession: PdsSession | null) {
  resetAuthRateLimits();
  let currentSession = initialSession;
  const kv = makeMemoryKv();
  const accounts: PdsAdminAccountInfo[] = [
    {
      did: "did:plc:jack",
      handle: "jack.harrhy.xyz",
      email: "jack@harrhy.xyz",
      indexedAt: "2026-01-01T00:00:00.000Z",
      deactivatedAt: null,
    },
  ];
  const passwordUpdates: Array<{ did: string; password: string }> = [];

  const authAdminOrb = await createAuthAdminOrb(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    {
      kv,
      operatorDid: "did:plc:jack",
      listPdsAccounts: async () => [...accounts],
      createPdsAccount: async ({ handle, email }) => {
        const did = `did:plc:created-${accounts.length + 1}`;
        accounts.push({
          did,
          handle,
          email,
          indexedAt: "2026-12-29T00:00:00.000Z",
          deactivatedAt: null,
        });
        return { did, handle };
      },
      updatePdsPassword: async (did, password) => {
        passwordUpdates.push({ did, password });
      },
    },
  );

  const router = createAuthRouter({
    getSession: async () => currentSession,
    getLocalDomain: () => "harrhy.xyz",
    getSessionSecret: () => "test-session-secret-0123456789abcdef",
    getCookieDomain: () => undefined,
    getDefaultAfterLoginUrl: (u) => `${u.origin}/`,
    isDevLocalPds: () => true,
    getPdsUrl: () => undefined,
    getOperatorDid: () => "did:plc:jack",
    createOAuthClient: () => {
      throw new Error("unused");
    },
    createDevSession: async (handle) => ({
      did:
        accounts.find((a) => a.handle === handle)?.did ??
        `did:plc:${handle.split(".")[0]}`,
      handle,
      accessJwt: "dev-access",
      refreshJwt: "dev-refresh",
      pdsUrl: "https://pds.harrhy.xyz",
      isLocal: true,
    }),
    renderLoginHtml: async () => new Response("login", { status: 200 }),
    renderClaimHtml: async () => new Response("claim", { status: 200 }),
    renderManageAccountsHtml: async (props) =>
      Response.json(props, { status: 200 }),
    renderResetPasswordHtml: async (props) =>
      Response.json(props, { status: props.invalid ? 404 : 200 }),
    authAdminOrb,
    getAuthKv: () => kv,
  });

  return {
    router,
    authAdminOrb,
    kv,
    accounts,
    passwordUpdates,
    setSession(next: PdsSession | null) {
      currentSession = next;
    },
  };
}

test("AuthStoreOrb exposes operator-only Orb RPC operations (listAccounts, provisionAccount, createPasswordResetLink)", async () => {
  const h = await makeHarness(null);

  const manifest = h.authAdminOrb.describe();
  assert.equal(manifest.id, "harrhy.auth");
  const opNames = manifest.operations.map((o) => o.name).toSorted();
  assert.deepEqual(opNames, [
    "createPasswordResetLink",
    "listAccounts",
    "provisionAccount",
  ]);

  // Anonymous & non-operator RPC callers are rejected
  await assert.rejects(
    () => h.authAdminOrb.invoke("listAccounts", {}, null),
    OrbAuthError,
  );
  await assert.rejects(
    () =>
      h.authAdminOrb.invoke(
        "provisionAccount",
        { handle: "noran.harrhy.xyz", email: "noran@example.com" },
        { did: "did:plc:someone-else" },
      ),
    OrbAuthError,
  );

  // Operator RPC caller succeeds
  const list = (await h.authAdminOrb.invoke(
    "listAccounts",
    {},
    { did: "did:plc:jack" },
  )) as PdsAdminAccountInfo[];
  assert.equal(list.length, 1);

  const provisioned = (await h.authAdminOrb.invoke(
    "provisionAccount",
    { handle: "noran.harrhy.xyz", email: "noran@example.com" },
    { did: "did:plc:jack" },
  )) as { did: string; handle: string; resetToken: string };
  assert.equal(provisioned.handle, "noran.harrhy.xyz");
  assert.ok(provisioned.resetToken.length >= 32);
});

test("auth /manage enforces operator-only access and CSRF protection", async () => {
  const h = await makeHarness(null);

  const unauthRes = await h.router.fetch(
    new Request("https://auth.harrhy.xyz/manage"),
  );
  assert.equal(unauthRes.status, 303);
  assert.equal(
    unauthRes.headers.get("location"),
    "https://auth.harrhy.xyz/login?next=%2Fmanage",
  );

  h.setSession({
    did: "did:plc:someone-else",
    handle: "other.harrhy.xyz",
    accessJwt: "a",
    refreshJwt: "r",
    pdsUrl: "https://pds.harrhy.xyz",
    isLocal: true,
  });
  const nonOpRes = await h.router.fetch(
    new Request("https://auth.harrhy.xyz/manage"),
  );
  assert.equal(nonOpRes.status, 403);

  h.setSession({
    did: "did:plc:jack",
    handle: "jack.harrhy.xyz",
    accessJwt: "a",
    refreshJwt: "r",
    pdsUrl: "https://pds.harrhy.xyz",
    isLocal: true,
  });
  const badCsrfRes = await h.router.fetch(
    new Request("https://auth.harrhy.xyz/manage/accounts", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        handle: "michael",
        email: "michael@example.com",
        csrf_token: "bad-token",
      }).toString(),
    }),
  );
  assert.equal(badCsrfRes.status, 403);
});

test("operator provisions account via AuthStoreOrb, mints one-time reset link, and user sets password & signs in", async () => {
  const h = await makeHarness({
    did: "did:plc:jack",
    handle: "jack.harrhy.xyz",
    accessJwt: "a",
    refreshJwt: "r",
    pdsUrl: "https://pds.harrhy.xyz",
    isLocal: true,
  });

  const manageRes = await h.router.fetch(
    new Request("https://auth.harrhy.xyz/manage"),
  );
  assert.equal(manageRes.status, 200);
  const manageProps = (await manageRes.json()) as {
    csrfToken: string;
    accounts: PdsAdminAccountInfo[];
  };
  assert.equal(manageProps.accounts.length, 1);

  const createRes = await h.router.fetch(
    new Request("https://auth.harrhy.xyz/manage/accounts", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        csrf_token: manageProps.csrfToken,
        handle: "michael",
        email: "michael@example.com",
      }).toString(),
    }),
  );
  assert.equal(createRes.status, 200);
  assert.equal(createRes.headers.get("cache-control"), "no-store");
  const createProps = (await createRes.json()) as {
    generatedLink: { handle: string; url: string; createdNew: boolean };
    accounts: PdsAdminAccountInfo[];
  };
  assert.equal(createProps.generatedLink.handle, "michael.harrhy.xyz");
  assert.equal(createProps.generatedLink.createdNew, true);
  assert.equal(createProps.accounts.length, 2);

  const token = createProps.generatedLink.url.split("/reset/")[1]!;
  assert.ok(token.length >= 32);

  for (const key of h.kv.keys()) {
    assert.ok(!key.includes(token), "raw reset token leaked into KV key");
  }

  h.setSession(null);
  const getResetRes = await h.router.fetch(
    new Request(`https://auth.harrhy.xyz/reset/${token}`),
  );
  assert.equal(getResetRes.status, 200);
  const resetProps = (await getResetRes.json()) as {
    handle: string;
    invalid: boolean;
  };
  assert.equal(resetProps.handle, "michael.harrhy.xyz");
  assert.equal(resetProps.invalid, false);

  const mismatchRes = await h.router.fetch(
    new Request(`https://auth.harrhy.xyz/reset/${token}`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        password: "super-secret-password",
        confirmPassword: "different-password",
      }).toString(),
    }),
  );
  assert.equal(mismatchRes.status, 200);
  const mismatchBody = (await mismatchRes.json()) as { error: string };
  assert.match(mismatchBody.error, /do not match/i);
  assert.equal(h.passwordUpdates.length, 0);

  const submitRes = await h.router.fetch(
    new Request(`https://auth.harrhy.xyz/reset/${token}`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        password: "super-secret-password",
        confirmPassword: "super-secret-password",
      }).toString(),
    }),
  );
  assert.equal(submitRes.status, 303);
  assert.equal(submitRes.headers.get("location"), "https://auth.harrhy.xyz/");
  assert.ok(
    submitRes.headers.get("set-cookie")?.includes("harrhy_session="),
    "expected session cookie after password setup",
  );
  assert.equal(h.passwordUpdates.length, 1);
  assert.equal(h.passwordUpdates[0]!.password, "super-secret-password");

  const replayRes = await h.router.fetch(
    new Request(`https://auth.harrhy.xyz/reset/${token}`),
  );
  assert.equal(replayRes.status, 404);
});
