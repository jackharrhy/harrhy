import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import {
  buildSessionCookie,
  readSessionFromRequest,
  sealSession,
  type PdsSession,
} from "@harrhy/atproto";
import {
  createNodeSqlStorage,
  hasRole,
  OrbRuntime,
  type DurableSqlStorage,
  type OrbInvokePrincipal,
  type OrbRole,
} from "@harrhy/orbit";
import { inspectStorage, type InspectQuery } from "@harrhy/orbit/inspect";
import { SiteOrb, type SiteOrbPrincipal } from "@harrhy/teacms/site-orb";
import { createHubContext } from "../src/context.ts";
import type { HubEnv } from "../src/env.ts";
import { createFireStore } from "../src/orbs/fire/store.ts";
import { createFourmStore } from "../src/orbs/fourm/store/index.ts";
import { createHarbourStore } from "../src/orbs/harbour/store/index.ts";
import { createListsOutboxMailer } from "../src/orbs/lists/nightmail.ts";
import { createListsStore } from "../src/orbs/lists/store.ts";
import { createPlowStore } from "../src/orbs/plow/store.ts";
import { createOutboxMailer } from "../src/plow/nightmail.ts";
import { handleOrbsApi } from "../src/routers/orbs-api.ts";

const SESSION_SECRET = "hub-orbs-rpc-security-test-secret-32b!!";
const OPERATOR_DID = "did:plc:jackoperator";
const ATTACKER_DID = "did:plc:attackeruser";
const DELEGATE_DID = "did:plc:harbourdelegate";

const OPERATOR_SESSION: PdsSession = {
  did: OPERATOR_DID,
  handle: "jack.harrhy.xyz",
  accessJwt: "access-op",
  refreshJwt: "refresh-op",
  pdsUrl: "https://pds.harrhy.xyz",
  isLocal: true,
};

const ATTACKER_SESSION: PdsSession = {
  did: ATTACKER_DID,
  handle: "mallory.harrhy.xyz",
  accessJwt: "access-att",
  refreshJwt: "refresh-att",
  pdsUrl: "https://pds.harrhy.xyz",
  isLocal: true,
};

const DELEGATE_SESSION: PdsSession = {
  did: DELEGATE_DID,
  handle: "delegate.harrhy.xyz",
  accessJwt: "access-del",
  refreshJwt: "refresh-del",
  pdsUrl: "https://pds.harrhy.xyz",
  isLocal: true,
};

function makeInspectableState(sql: DurableSqlStorage) {
  return {
    storage: {
      sql: sql as unknown as {
        exec(query: string, ...bindings: unknown[]): {
          toArray(): Record<string, unknown>[];
          one(): Record<string, unknown>;
          raw(): Iterable<unknown[]>;
          readonly columnNames: string[];
        };
        readonly databaseSize: number;
      },
      async list() {
        return new Map<string, unknown>();
      },
      async getAlarm() {
        return null;
      },
    },
  };
}

async function createOrbsSecurityHarness(options?: {
  operatorDid?: string | null;
}) {
  const configuredOperatorDid =
    options && "operatorDid" in options ? options.operatorDid : OPERATOR_DID;

  const listsSql = createNodeSqlStorage(new DatabaseSync(":memory:"));
  const listsStore = await createListsStore(listsSql, {
    operatorDid: configuredOperatorDid ?? null,
    mailer: createListsOutboxMailer(),
  });

  const harbourSql = createNodeSqlStorage(new DatabaseSync(":memory:"));
  const harbourStore = await createHarbourStore(harbourSql, {
    bootstrapSuperadminDids: configuredOperatorDid
      ? [configuredOperatorDid]
      : [],
  });

  const plowSql = createNodeSqlStorage(new DatabaseSync(":memory:"));
  const plowMailer = createOutboxMailer();
  const plowStore = await createPlowStore(plowSql, {
    bootstrapSuperadminDids: configuredOperatorDid
      ? [configuredOperatorDid]
      : [],
  });

  const fireSql = createNodeSqlStorage(new DatabaseSync(":memory:"));
  const fireStore = await createFireStore(fireSql, {
    fetchFn: async () => new Response("", { status: 200 }),
  });

  const fourmSql = createNodeSqlStorage(new DatabaseSync(":memory:"));
  const fourmStore = await createFourmStore(fourmSql, {
    operatorDid: configuredOperatorDid ?? null,
  });

  const siteSql = createNodeSqlStorage(new DatabaseSync(":memory:"));
  const siteRuntime = new OrbRuntime(siteSql, SiteOrb, {
    pollIntervalMs: 0,
    authorize: (principal: SiteOrbPrincipal) =>
      hasRole(principal.role, "viewer"),
  });
  await siteRuntime.ensureMigrated();

  const requestedInstances = new Map<string, string[]>();
  function recordGetByName(binding: string, name: string): void {
    const list = requestedInstances.get(binding) ?? [];
    list.push(name);
    requestedInstances.set(binding, list);
  }

  function makeNamespace<T extends object>(
    binding: string,
    buildStub: (name: string) => T,
  ) {
    const cache = new Map<string, T>();
    return {
      getByName(name: string): T {
        recordGetByName(binding, name);
        let stub = cache.get(name);
        if (!stub) {
          stub = buildStub(name);
          cache.set(name, stub);
        }
        return stub;
      },
    };
  }

  const listsStub = {
    inspect: (q: InspectQuery) =>
      inspectStorage(makeInspectableState(listsSql), q),
    describeOrb: () => Promise.resolve(listsStore.describe()),
    invokeOrb: (
      op: string,
      input: unknown,
      principal: OrbInvokePrincipal | null,
    ) => listsStore.invoke(op, input, principal),
  };

  const harbourStub = {
    inspect: (q: InspectQuery) =>
      inspectStorage(makeInspectableState(harbourSql), q),
    describeOrb: () => Promise.resolve(harbourStore.describe()),
    invokeOrb: (
      op: string,
      input: unknown,
      principal: OrbInvokePrincipal | null,
    ) => harbourStore.invoke(op, input, principal),
  };

  const plowStub = {
    inspect: (q: InspectQuery) =>
      inspectStorage(makeInspectableState(plowSql), q),
    describeOrb: () => Promise.resolve(plowStore.describe()),
    invokeOrb: (
      op: string,
      input: unknown,
      principal: OrbInvokePrincipal | null,
    ) =>
      plowStore.invoke(op, input, principal, {
        mailer: plowMailer,
        origin: "https://plow.harrhy.xyz",
        now: Date.now,
      }),
  };

  const fireStub = {
    inspect: (q: InspectQuery) =>
      inspectStorage(makeInspectableState(fireSql), q),
    describeOrb: () => Promise.resolve(fireStore.describe()),
    invokeOrb: (
      op: string,
      input: unknown,
      principal: OrbInvokePrincipal | null,
    ) => fireStore.invoke(op, input, principal),
  };

  const fourmStub = {
    inspect: (q: InspectQuery) =>
      inspectStorage(makeInspectableState(fourmSql), q),
    describeOrb: () => Promise.resolve(fourmStore.describeOrb()),
    invokeOrb: (
      op: string,
      input: unknown,
      principal: OrbInvokePrincipal | null,
    ) => fourmStore.invokeOrb(op, input, principal),
  };

  const siteStub = {
    getViews: async () => ({
      pages: await siteRuntime.readView("pages"),
      assets: await siteRuntime.readView("assets"),
      settings: await siteRuntime.readView("settings"),
      members: await siteRuntime.readView("members"),
    }),
    inspect: (q: InspectQuery) =>
      inspectStorage(makeInspectableState(siteSql), q),
    describeOrb: () => Promise.resolve(siteRuntime.describe()),
    invokeOrb: async (
      op: string,
      input: unknown,
      principal: OrbInvokePrincipal | null,
    ) => {
      const cleanDid = principal?.did?.trim() ?? "";
      if (!cleanDid) {
        return siteRuntime.invoke(op, input, principal);
      }
      const isOperator = Boolean(
        configuredOperatorDid && cleanDid === configuredOperatorDid,
      );
      const role: OrbRole = isOperator ? "owner" : ("" as OrbRole);
      const sitePrincipal: OrbInvokePrincipal & SiteOrbPrincipal = {
        ...principal!,
        did: cleanDid,
        handle: principal?.handle ?? "operator",
        role,
        isOperator,
      };
      return siteRuntime.invoke(op, input, sitePrincipal);
    },
  };

  const authStoreSql = createNodeSqlStorage(new DatabaseSync(":memory:"));
  const inspectOnlyAuthStub = {
    inspect: (q: InspectQuery) =>
      inspectStorage(makeInspectableState(authStoreSql), q),
  };

  const env = {
    NODE_ENV: "production",
    ORBIT_SESSION_SECRET: SESSION_SECRET,
    ...(configuredOperatorDid
      ? { ORBIT_HUB_OWNER_DID: configuredOperatorDid }
      : {}),
    LISTS_ORBS: makeNamespace("LISTS_ORBS", () => listsStub),
    HARBOUR_ORBS: makeNamespace("HARBOUR_ORBS", () => harbourStub),
    PLOW_ORBS: makeNamespace("PLOW_ORBS", () => plowStub),
    FIRE_ORBS: makeNamespace("FIRE_ORBS", () => fireStub),
    FOURM_ORBS: makeNamespace("FOURM_ORBS", () => fourmStub),
    SITE_ORBS: makeNamespace("SITE_ORBS", () => siteStub),
    AUTH_STORE: makeNamespace("AUTH_STORE", () => inspectOnlyAuthStub),
  } as unknown as HubEnv;

  async function send(path: string, init?: RequestInit): Promise<Response> {
    const url = new URL(path, "https://auth.harrhy.xyz");
    const request = new Request(url, init);
    const hub = createHubContext(env);
    return handleOrbsApi(request, url, hub);
  }

  return {
    env,
    listsStore,
    harbourStore,
    plowStore,
    fireStore,
    fourmStore,
    siteRuntime,
    requestedInstances,
    send,
  };
}

test("unauthenticated requests to every /api/orbs endpoint return 401", async () => {
  const { send } = await createOrbsSecurityHarness();

  const targets: Array<{ method: string; path: string; body?: string }> = [
    { method: "GET", path: "/api/orbs" },
    { method: "GET", path: "/api/orbs/do:ListsOrbObject/lists:default" },
    {
      method: "GET",
      path: "/api/orbs/do:ListsOrbObject/lists:default/tables/lists",
    },
    { method: "GET", path: "/api/orbs/do:ListsOrbObject/lists:default/ops" },
    {
      method: "POST",
      path: "/api/orbs/do:ListsOrbObject/lists:default/call/listLists",
      body: "{}",
    },
    {
      method: "POST",
      path: "/api/orbs/do:HarbourOrbObject/harbour:default/call/upsertEntity",
      body: JSON.stringify({
        entity_slug: "unauth-co",
        entity_name: "Unauth Co",
      }),
    },
  ];

  for (const t of targets) {
    const res = await send(t.path, {
      method: t.method,
      ...(t.body ? { body: t.body } : {}),
    });
    assert.equal(
      res.status,
      401,
      `Expected 401 for unauthenticated ${t.method} ${t.path}, got ${res.status}`,
    );
    const body = (await res.json()) as { error?: string };
    assert.equal(body.error, "operator bearer token required");
  }
});

test("malformed, tampered, wrong-secret, empty, and expired Bearer tokens return 401", async () => {
  const { send } = await createOrbsSecurityHarness();
  const validOperatorToken = await sealSession(
    OPERATOR_SESSION,
    SESSION_SECRET,
  );
  const [payloadPart, sigPart] = validOperatorToken.split(".");
  assert.ok(payloadPart && sigPart);

  // Tamper with the signature byte
  const flippedSig =
    (sigPart[0] === "A" ? "B" : "A") + sigPart.slice(1);
  const tamperedSigToken = `${payloadPart}.${flippedSig}`;

  // Tamper with the payload while keeping the original signature
  const fakePayload = Buffer.from(
    JSON.stringify({
      session: OPERATOR_SESSION,
      exp: Date.now() + 9_999_999,
    }),
  ).toString("base64url");
  const tamperedPayloadToken = `${fakePayload}.${sigPart}`;

  // Token signed with a different secret
  const wrongSecretToken = await sealSession(
    OPERATOR_SESSION,
    "completely-different-secret-key-0000",
  );

  // Expired operator session token
  const expiredToken = await sealSession(OPERATOR_SESSION, SESSION_SECRET, -60);

  const badAuthHeaders = [
    "",
    "Bearer",
    "Bearer ",
    "Bearer    ",
    `Basic ${validOperatorToken}`,
    `Token ${validOperatorToken}`,
    "Bearer random-garbage-token",
    "Bearer not.valid.hmac",
    `Bearer ${tamperedSigToken}`,
    `Bearer ${tamperedPayloadToken}`,
    `Bearer ${wrongSecretToken}`,
    `Bearer ${expiredToken}`,
  ];

  for (const authHeader of badAuthHeaders) {
    for (const reqSpec of [
      { method: "GET", path: "/api/orbs" },
      { method: "GET", path: "/api/orbs/do:ListsOrbObject/lists:default/ops" },
      {
        method: "POST",
        path: "/api/orbs/do:ListsOrbObject/lists:default/call/listLists",
        body: "{}",
      },
    ]) {
      const res = await send(reqSpec.path, {
        method: reqSpec.method,
        headers: authHeader ? { Authorization: authHeader } : {},
        ...(reqSpec.body ? { body: reqSpec.body } : {}),
      });
      assert.equal(
        res.status,
        401,
        `Expected 401 for Authorization="${authHeader}" on ${reqSpec.method} ${reqSpec.path}`,
      );
    }
  }
});

test("browser Cookie-only auth (even with a valid operator harrhy_session cookie) returns 401 to prevent CSRF", async () => {
  const { send, listsStore } = await createOrbsSecurityHarness();
  const operatorToken = await sealSession(OPERATOR_SESSION, SESSION_SECRET);
  const attackerToken = await sealSession(ATTACKER_SESSION, SESSION_SECRET);

  // Sanity check: the sealed cookie IS a valid browser session for normal web routes
  const setCookieHeader = buildSessionCookie(
    operatorToken,
    "https://auth.harrhy.xyz",
  );
  const cookiePair = setCookieHeader.split(";")[0]!;
  const verifyBrowserReq = new Request("https://auth.harrhy.xyz/", {
    headers: { Cookie: cookiePair },
  });
  const parsedCookieSession = await readSessionFromRequest(
    verifyBrowserReq,
    SESSION_SECRET,
  );
  assert.equal(parsedCookieSession?.did, OPERATOR_DID);

  // Yet /api/orbs MUST reject Cookie-only requests with 401 across every route
  for (const reqSpec of [
    { method: "GET", path: "/api/orbs" },
    { method: "GET", path: "/api/orbs/do:ListsOrbObject/lists:default" },
    { method: "GET", path: "/api/orbs/do:ListsOrbObject/lists:default/ops" },
    {
      method: "POST",
      path: "/api/orbs/do:ListsOrbObject/lists:default/call/upsertList",
      body: JSON.stringify({
        listId: "csrf-list",
        name: "CSRF Injected",
        fromEmail: "csrf@harrhy.xyz",
        fromName: "CSRF",
      }),
    },
  ]) {
    const res = await send(reqSpec.path, {
      method: reqSpec.method,
      headers: {
        Cookie: cookiePair,
        Origin: "https://evil.example",
      },
      ...(reqSpec.body ? { body: reqSpec.body } : {}),
    });
    assert.equal(
      res.status,
      401,
      `Cookie-only request must return 401 on ${reqSpec.method} ${reqSpec.path}`,
    );
  }

  // An operator Cookie paired with a non-operator Bearer token must still return 403 (Cookie ignored)
  const mixedRes = await send(
    "/api/orbs/do:ListsOrbObject/lists:default/call/listLists",
    {
      method: "POST",
      headers: {
        Cookie: cookiePair,
        Authorization: `Bearer ${attackerToken}`,
      },
      body: "{}",
    },
  );
  assert.equal(mixedRes.status, 403);

  // Confirm CSRF mutation never touched SQLite
  assert.equal(listsStore.getList("csrf-list"), null);
});

test("valid signed Bearer token for any non-operator user returns 403 across all /api/orbs routes", async () => {
  const { send, listsStore, harbourStore } = await createOrbsSecurityHarness();

  // Seed an entity and even grant DELEGATE_DID entity admin inside HarbourOrb:
  // /api/orbs is strictly operator-only, so even a Harbour entity admin cannot touch /api/orbs!
  await harbourStore.mutate("upsertEntity", OPERATOR_DID, {
    entity_id: "company-verafin",
    entity_slug: "verafin",
    entity_name: "Verafin",
    entity_kind: "company",
  });
  await harbourStore.mutate("grantRole", OPERATOR_DID, {
    entity_id: "company-verafin",
    subject_did: DELEGATE_DID,
    relation: "admin",
  });

  const attackerBearer = `Bearer ${await sealSession(ATTACKER_SESSION, SESSION_SECRET)}`;
  const delegateBearer = `Bearer ${await sealSession(DELEGATE_SESSION, SESSION_SECRET)}`;

  for (const bearer of [attackerBearer, delegateBearer]) {
    const attempts: Array<{ method: string; path: string; body?: string }> = [
      { method: "GET", path: "/api/orbs" },
      { method: "GET", path: "/api/orbs/do:ListsOrbObject/lists:default" },
      {
        method: "GET",
        path: "/api/orbs/do:ListsOrbObject/lists:default/tables/lists",
      },
      { method: "GET", path: "/api/orbs/do:ListsOrbObject/lists:default/ops" },
      {
        method: "POST",
        path: "/api/orbs/do:ListsOrbObject/lists:default/call/listLists",
        body: "{}",
      },
      {
        method: "POST",
        path: "/api/orbs/do:ListsOrbObject/lists:default/call/upsertList",
        body: JSON.stringify({
          listId: "hijacked",
          name: "Hijacked",
          fromEmail: "hijack@harrhy.xyz",
          fromName: "Hijack",
        }),
      },
      {
        method: "GET",
        path: "/api/orbs/do:HarbourOrbObject/harbour:default/ops",
      },
      {
        method: "POST",
        path: "/api/orbs/do:HarbourOrbObject/harbour:default/call/upsertEntity",
        body: JSON.stringify({
          entity_id: "company-verafin",
          entity_slug: "verafin",
          entity_name: "Pwned Verafin",
          entity_kind: "company",
        }),
      },
      {
        method: "POST",
        path: "/api/orbs/do:FireOrbObject/fire:default/call/allow",
        body: JSON.stringify({ cidr: "203.0.113.0/24", note: "backdoor" }),
      },
      {
        method: "POST",
        path: "/api/orbs/do:SiteOrbObject/site:jack/call/savePage",
        body: JSON.stringify({
          path: "pwned",
          title: "Pwned",
          content: "hacked",
        }),
      },
    ];

    for (const attempt of attempts) {
      const res = await send(attempt.path, {
        method: attempt.method,
        headers: { Authorization: bearer },
        ...(attempt.body ? { body: attempt.body } : {}),
      });
      assert.equal(
        res.status,
        403,
        `Expected 403 for non-operator on ${attempt.method} ${attempt.path}, got ${res.status}`,
      );
      const body = (await res.json()) as { error?: string };
      assert.equal(body.error, "operator access required");
    }
  }

  assert.equal(listsStore.getList("hijacked"), null);
  const verafin = harbourStore
    .queryEntities({ q: "Verafin" })
    .find((e) => e.entity_id === "company-verafin");
  assert.equal(verafin?.entity_name, "Verafin");
});

test("unset or blank operator DID fails closed with 403 even for a valid signed Bearer token", async () => {
  for (const unsetValue of [null, "", "   "]) {
    const { send } = await createOrbsSecurityHarness({
      operatorDid: unsetValue,
    });
    const token = await sealSession(OPERATOR_SESSION, SESSION_SECRET);
    const headers = { Authorization: `Bearer ${token}` };

    for (const reqSpec of [
      { method: "GET", path: "/api/orbs" },
      { method: "GET", path: "/api/orbs/do:ListsOrbObject/lists:default/ops" },
      {
        method: "POST",
        path: "/api/orbs/do:ListsOrbObject/lists:default/call/listLists",
        body: "{}",
      },
    ]) {
      const res = await send(reqSpec.path, {
        method: reqSpec.method,
        headers,
        ...(reqSpec.body ? { body: reqSpec.body } : {}),
      });
      assert.equal(res.status, 403);
      const body = (await res.json()) as { error?: string };
      assert.equal(body.error, "operator access required");
    }
  }
});

test("operator requests enforce nodeId allowlist, instance allowlist (preventing DO spawning), and reject prototype/internal op names with 404", async () => {
  const { send, requestedInstances } = await createOrbsSecurityHarness();
  const operatorHeaders = {
    Authorization: `Bearer ${await sealSession(OPERATOR_SESSION, SESSION_SECRET)}`,
    "Content-Type": "application/json",
  };

  // Unknown or non-hub nodeIds -> 404
  for (const badNodeId of [
    "do:NonExistentOrb",
    "do:InfraOrbObject",
    "constructor",
    "__proto__",
    "toString",
  ]) {
    const res = await send(
      `/api/orbs/${encodeURIComponent(badNodeId)}/default/ops`,
      { headers: operatorHeaders },
    );
    assert.equal(res.status, 404, `Expected 404 for nodeId=${badNodeId}`);
  }

  // Non-allowlisted instances -> 404 AND must never touch DurableObjectNamespace.getByName
  for (const [nodeId, evilInstance, binding] of [
    ["do:ListsOrbObject", "lists:evil", "LISTS_ORBS"],
    ["do:ListsOrbObject", "evil", "LISTS_ORBS"],
    ["do:HarbourOrbObject", "harbour:evil", "HARBOUR_ORBS"],
    ["do:SiteOrbObject", "site:evil-tenant", "SITE_ORBS"],
    ["do:PlowSourceOrbObject", "source:evil", "PLOW_SOURCE_ORBS"],
    ["do:ListsOrbObject", "__proto__", "LISTS_ORBS"],
  ] as const) {
    const opsRes = await send(
      `/api/orbs/${encodeURIComponent(nodeId)}/${encodeURIComponent(evilInstance)}/ops`,
      { headers: operatorHeaders },
    );
    assert.equal(opsRes.status, 404);

    const callRes = await send(
      `/api/orbs/${encodeURIComponent(nodeId)}/${encodeURIComponent(evilInstance)}/call/listLists`,
      { method: "POST", headers: operatorHeaders, body: "{}" },
    );
    assert.equal(callRes.status, 404);

    const spawned = requestedInstances.get(binding) ?? [];
    assert.equal(
      spawned.includes(evilInstance),
      false,
      `Must never spawn non-allowlisted DO instance "${evilInstance}" on ${binding}`,
    );
  }

  // Inspect-only Orb without describeOrb / invokeOrb -> 404 on /ops and /call
  const authOpsRes = await send("/api/orbs/do:AuthStoreOrbObject/default/ops", {
    headers: operatorHeaders,
  });
  assert.equal(authOpsRes.status, 404);
  const authCallRes = await send(
    "/api/orbs/do:AuthStoreOrbObject/default/call/anything",
    { method: "POST", headers: operatorHeaders, body: "{}" },
  );
  assert.equal(authCallRes.status, 404);

  // Prototype & DO internal method names -> 404
  const forbiddenOps = [
    "constructor",
    "__proto__",
    "prototype",
    "toString",
    "valueOf",
    "hasOwnProperty",
    "__defineGetter__",
    "inspect",
    "fetch",
    "alarm",
    "describeOrb",
    "invokeOrb",
    "doesNotExist",
  ];

  for (const badOp of forbiddenOps) {
    const listsRes = await send(
      `/api/orbs/do:ListsOrbObject/lists:default/call/${encodeURIComponent(badOp)}`,
      { method: "POST", headers: operatorHeaders, body: "{}" },
    );
    assert.equal(
      listsRes.status,
      404,
      `Expected 404 for op="${badOp}" on ListsOrb, got ${listsRes.status}`,
    );

    const harbourRes = await send(
      `/api/orbs/do:HarbourOrbObject/harbour:default/call/${encodeURIComponent(badOp)}`,
      { method: "POST", headers: operatorHeaders, body: "{}" },
    );
    assert.equal(
      harbourRes.status,
      404,
      `Expected 404 for op="${badOp}" on HarbourOrb, got ${harbourRes.status}`,
    );
  }

  // Invalid HTTP methods -> 405, invalid JSON body -> 400, Zod validation failure -> 400
  const putRes = await send("/api/orbs", {
    method: "PUT",
    headers: operatorHeaders,
  });
  assert.equal(putRes.status, 405);

  const deleteCallRes = await send(
    "/api/orbs/do:ListsOrbObject/lists:default/call/listLists",
    { method: "DELETE", headers: operatorHeaders },
  );
  assert.equal(deleteCallRes.status, 405);

  const getCallRes = await send(
    "/api/orbs/do:ListsOrbObject/lists:default/call/listLists",
    { method: "GET", headers: operatorHeaders },
  );
  assert.equal(getCallRes.status, 405);

  const postOpsRes = await send(
    "/api/orbs/do:ListsOrbObject/lists:default/ops",
    { method: "POST", headers: operatorHeaders, body: "{}" },
  );
  assert.equal(postOpsRes.status, 405);

  const badJsonRes = await send(
    "/api/orbs/do:ListsOrbObject/lists:default/call/listLists",
    { method: "POST", headers: operatorHeaders, body: "{not-valid-json" },
  );
  assert.equal(badJsonRes.status, 400);
  assert.deepEqual(await badJsonRes.json(), { error: "invalid JSON body" });

  const invalidInputRes = await send(
    "/api/orbs/do:ListsOrbObject/lists:default/call/upsertList",
    {
      method: "POST",
      headers: operatorHeaders,
      body: JSON.stringify({
        listId: "NOT A VALID SLUG!",
        name: "",
        fromEmail: "not-an-email",
        fromName: "",
      }),
    },
  );
  assert.equal(invalidInputRes.status, 400);
});

test("authenticated operator lists Orbs, inspects ops manifests, and invokes real end-to-end operations across Hub Orbs", async () => {
  const { send, requestedInstances } = await createOrbsSecurityHarness();
  const operatorHeaders = {
    Authorization: `Bearer ${await sealSession(OPERATOR_SESSION, SESSION_SECRET)}`,
    "Content-Type": "application/json",
  };

  // 1. GET /api/orbs preserves { orbs: [{ nodeId, instances, callable }] } shape for infra + CLI
  const listRes = await send("/api/orbs", { headers: operatorHeaders });
  assert.equal(listRes.status, 200);
  const listBody = (await listRes.json()) as {
    orbs: Array<{ nodeId: string; instances: string[]; callable: boolean }>;
  };
  assert.ok(Array.isArray(listBody.orbs));

  const byNode = new Map(listBody.orbs.map((o) => [o.nodeId, o]));
  assert.equal(byNode.get("do:ListsOrbObject")?.callable, true);
  assert.deepEqual(byNode.get("do:ListsOrbObject")?.instances, ["lists"]);
  assert.equal(byNode.get("do:HarbourOrbObject")?.callable, true);
  assert.deepEqual(byNode.get("do:HarbourOrbObject")?.instances, ["singleton"]);
  assert.equal(byNode.get("do:PlowOrbObject")?.callable, true);
  assert.equal(byNode.get("do:FireOrbObject")?.callable, true);
  assert.equal(byNode.get("do:FourmOrbObject")?.callable, true);
  assert.equal(byNode.get("do:SiteOrbObject")?.callable, true);
  assert.equal(byNode.get("do:AuthStoreOrbObject")?.callable, false);

  // 2. GET /api/orbs/do:ListsOrbObject/lists:default/ops -> 200 manifest
  const listsOpsRes = await send(
    "/api/orbs/do:ListsOrbObject/lists:default/ops",
    { headers: operatorHeaders },
  );
  assert.equal(listsOpsRes.status, 200);
  const listsManifest = (await listsOpsRes.json()) as {
    id: string;
    operations: Array<{
      name: string;
      kind: string;
      readOnly: boolean;
      inputSchema: Record<string, unknown>;
    }>;
  };
  assert.equal(listsManifest.id, "harrhy.lists");
  const listOpNames = listsManifest.operations.map((o) => o.name);
  assert.ok(listOpNames.includes("listLists"));
  assert.ok(listOpNames.includes("upsertList"));

  // 3. POST /api/orbs/do:ListsOrbObject/lists:default/call/listLists (empty body defaults to {}) -> 200
  const seededListsRes = await send(
    "/api/orbs/do:ListsOrbObject/lists:default/call/listLists",
    {
      method: "POST",
      headers: { Authorization: operatorHeaders.Authorization },
    },
  );
  assert.equal(seededListsRes.status, 200);
  const seededListsBody = (await seededListsRes.json()) as {
    ok: boolean;
    result: Array<{ list_id: string }>;
  };
  assert.equal(seededListsBody.ok, true);
  assert.deepEqual(
    seededListsBody.result.map((l) => l.list_id),
    ["plow", "siliconharbour", "projects"],
  );

  // Mutate via lists:default and read back via canonical singleton name "lists"
  const upsertListRes = await send(
    "/api/orbs/do:ListsOrbObject/lists:default/call/upsertList",
    {
      method: "POST",
      headers: operatorHeaders,
      body: JSON.stringify({
        listId: "security-alerts",
        name: "Security Alerts",
        fromEmail: "security@harrhy.xyz",
        fromName: "Harrhy Security",
      }),
    },
  );
  assert.equal(upsertListRes.status, 200);
  const getListRes = await send(
    "/api/orbs/do:ListsOrbObject/lists/call/getList",
    {
      method: "POST",
      headers: operatorHeaders,
      body: JSON.stringify({ listId: "security-alerts" }),
    },
  );
  assert.equal(getListRes.status, 200);
  const getListBody = (await getListRes.json()) as {
    ok: boolean;
    result: { list_id: string; name: string };
  };
  assert.equal(getListBody.ok, true);
  assert.equal(getListBody.result.name, "Security Alerts");
  // Both lists:default and lists resolved to the single canonical DO instance "lists"
  assert.deepEqual(
    [...new Set(requestedInstances.get("LISTS_ORBS"))],
    ["lists"],
  );

  // 4. End-to-end HarbourOrb mutation + query
  const harbourOpsRes = await send(
    "/api/orbs/do:HarbourOrbObject/harbour:default/ops",
    { headers: operatorHeaders },
  );
  assert.equal(harbourOpsRes.status, 200);

  const upsertEntityRes = await send(
    "/api/orbs/do:HarbourOrbObject/harbour:default/call/upsertEntity",
    {
      method: "POST",
      headers: operatorHeaders,
      body: JSON.stringify({
        entity_slug: "colab-software",
        entity_name: "CoLab Software",
        entity_kind: "company",
      }),
    },
  );
  assert.equal(upsertEntityRes.status, 200);

  const listEntitiesRes = await send(
    "/api/orbs/do:HarbourOrbObject/singleton/call/listEntities",
    {
      method: "POST",
      headers: operatorHeaders,
      body: JSON.stringify({ q: "CoLab" }),
    },
  );
  assert.equal(listEntitiesRes.status, 200);
  const entitiesBody = (await listEntitiesRes.json()) as {
    ok: boolean;
    result: Array<{ entity_slug: string; entity_name: string }>;
  };
  assert.equal(entitiesBody.result.length, 1);
  assert.equal(entitiesBody.result[0]?.entity_name, "CoLab Software");

  // 5. End-to-end FireOrb, PlowOrb, FourmOrb, and SiteOrb RPC calls
  const fireBanRes = await send("/api/orbs/do:FireOrbObject/fire:default/call/ban", {
    method: "POST",
    headers: operatorHeaders,
    body: JSON.stringify({
      ip: "198.51.100.42",
      reason: "scanner",
      ttlMs: 120_000,
    }),
  });
  assert.equal(fireBanRes.status, 200);

  const fireCheckRes = await send(
    "/api/orbs/do:FireOrbObject/fire/call/check",
    {
      method: "POST",
      headers: operatorHeaders,
      body: JSON.stringify({ ip: "198.51.100.42" }),
    },
  );
  assert.equal(fireCheckRes.status, 200);
  const fireCheckBody = (await fireCheckRes.json()) as {
    ok: boolean;
    result: { banned: { reason: string } | null };
  };
  assert.equal(fireCheckBody.result.banned?.reason, "scanner");

  const plowCapsRes = await send(
    "/api/orbs/do:PlowOrbObject/plow:default/call/getCapabilities",
    { method: "POST", headers: operatorHeaders, body: "{}" },
  );
  assert.equal(plowCapsRes.status, 200);
  const plowCapsBody = (await plowCapsRes.json()) as {
    ok: boolean;
    result: { isSuperadmin: boolean };
  };
  assert.equal(plowCapsBody.result.isSuperadmin, true);

  const fourmIndexRes = await send(
    "/api/orbs/do:FourmOrbObject/fourm:default/call/forumIndex",
    { method: "POST", headers: operatorHeaders, body: "{}" },
  );
  assert.equal(fourmIndexRes.status, 200);

  const siteSaveRes = await send(
    "/api/orbs/do:SiteOrbObject/site:jack/call/savePage",
    {
      method: "POST",
      headers: operatorHeaders,
      body: JSON.stringify({
        path: "rpc-test",
        title: "RPC Test Page",
        content: "Hello from operator RPC",
        visibility: "private",
      }),
    },
  );
  assert.equal(siteSaveRes.status, 200);
  const siteSaveBody = (await siteSaveRes.json()) as {
    ok: boolean;
    result: { rkey: string; path: string };
  };
  assert.equal(siteSaveBody.ok, true);
  assert.equal(siteSaveBody.result.path, "rpc-test");
});
