import assert from "node:assert/strict";
import { registerHooks } from "node:module";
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
  OrbAuthError,
  OrbRuntime,
  type DurableSqlStorage,
  type OrbInvokePrincipal,
  type OrbRole,
} from "@harrhy/orbit";
import { inspectStorage, type InspectQuery } from "@harrhy/orbit/inspect";
import { SiteOrb, type SiteOrbPrincipal } from "@harrhy/teacms/site-orb";
import { createHubContext } from "../src/context.ts";
import type { HubEnv } from "../src/env.ts";
import { createCameraStore } from "../src/orbs/cameras/store.ts";
import { createClosuresStore } from "../src/orbs/closures/store.ts";
import { createFireStore } from "../src/orbs/fire/store.ts";
import { createFourmStore } from "../src/orbs/fourm/store/index.ts";
import { createHarbourStore } from "../src/orbs/harbour/store/index.ts";
import { createListsOutboxMailer } from "../src/shared/nightmail.ts";
import { createListsStore } from "../src/orbs/lists/store.ts";
import { ORB_CATALOG } from "@harrhy/spec/catalog";
import { createPlowSourceStore } from "../src/orbs/plow/source-store.ts";
import { createPlowStore } from "../src/orbs/plow/store.ts";
import { createPowerStore } from "../src/orbs/power/store.ts";
import { createStreetsStore } from "../src/orbs/streets/store.ts";
import { createTransitStore } from "../src/orbs/transit/store.ts";
import { createWeatherStore } from "../src/orbs/weather/store.ts";
import { createOutboxMailer } from "../src/plow/nightmail.ts";
import { getPlowSource } from "../src/plow/sources.ts";
import { handleOrbsApi } from "../src/routers/orbs-api.ts";
import { HubOrbsRpcTarget } from "../src/routers/orbs-rpc.ts";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "cloudflare:workers") {
      return {
        shortCircuit: true,
        url:
          "data:text/javascript," +
          encodeURIComponent(
            "export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }",
          ),
      };
    }
    return nextResolve(specifier, context);
  },
});

const hubWorkerExportsPromise = import("../src/worker.ts");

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
        exec(
          query: string,
          ...bindings: unknown[]
        ): {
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

const noopFetch = async () => new Response("{}", { status: 200 });

function makeDoState(name: string, sql: DurableSqlStorage) {
  const kv = new Map<string, unknown>();
  let alarm: number | null = null;
  return {
    id: {
      name,
      toString: () => name,
      equals: (other: { toString(): string }) => other.toString() === name,
    },
    waitUntil: () => {},
    storage: {
      sql,
      async get(keyOrKeys: string | string[]) {
        if (Array.isArray(keyOrKeys)) {
          const out = new Map<string, unknown>();
          for (const k of keyOrKeys) {
            if (kv.has(k)) out.set(k, kv.get(k));
          }
          return out;
        }
        return kv.get(keyOrKeys);
      },
      async put(
        keyOrEntries: string | Record<string, unknown>,
        value?: unknown,
      ) {
        if (typeof keyOrEntries === "string") {
          kv.set(keyOrEntries, value);
        } else {
          for (const [k, v] of Object.entries(keyOrEntries)) {
            kv.set(k, v);
          }
        }
      },
      async list() {
        return new Map(kv);
      },
      async getAlarm() {
        return alarm;
      },
      async setAlarm(ts: number) {
        alarm = ts;
      },
    },
  } as unknown as DurableObjectState;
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
    operatorDid: configuredOperatorDid ?? null,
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

  const cameraSql = createNodeSqlStorage(new DatabaseSync(":memory:"));
  const cameraStore = await createCameraStore(cameraSql, {
    fetchFn: noopFetch,
    cityCameras: [],
    operatorDid: configuredOperatorDid ?? null,
  });

  const weatherSql = createNodeSqlStorage(new DatabaseSync(":memory:"));
  const weatherStore = await createWeatherStore(weatherSql, {
    fetchFn: noopFetch,
    operatorDid: configuredOperatorDid ?? null,
  });

  const streetsSql = createNodeSqlStorage(new DatabaseSync(":memory:"));
  const streetsStore = await createStreetsStore(streetsSql, {
    fetchFn: noopFetch,
    readTrails: async () => [],
    operatorDid: configuredOperatorDid ?? null,
  });

  const powerSql = createNodeSqlStorage(new DatabaseSync(":memory:"));
  const powerStore = await createPowerStore(powerSql, {
    fetchFn: noopFetch,
    operatorDid: configuredOperatorDid ?? null,
  });

  const closuresSql = createNodeSqlStorage(new DatabaseSync(":memory:"));
  const closuresStore = await createClosuresStore(closuresSql, {
    fetchFn: noopFetch,
    operatorDid: configuredOperatorDid ?? null,
  });

  const transitSql = createNodeSqlStorage(new DatabaseSync(":memory:"));
  const transitStore = await createTransitStore(transitSql, {
    fetchFn: noopFetch,
    operatorDid: configuredOperatorDid ?? null,
  });

  const { PluginOrbObject, PlowSourceOrbObject } =
    await hubWorkerExportsPromise;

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
    getMember: async (_siteId: string, did: string) => {
      const members = await siteRuntime.readView("members");
      return members.find((m) => m.did === did) ?? null;
    },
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

  const cameraStub = {
    inspect: (q: InspectQuery) =>
      inspectStorage(makeInspectableState(cameraSql), q),
    describeOrb: () => Promise.resolve(cameraStore.describe()),
    invokeOrb: (
      op: string,
      input: unknown,
      principal: OrbInvokePrincipal | null,
    ) => cameraStore.invoke(op, input, principal),
  };

  const weatherStub = {
    inspect: (q: InspectQuery) =>
      inspectStorage(makeInspectableState(weatherSql), q),
    describeOrb: () => Promise.resolve(weatherStore.describe()),
    invokeOrb: (
      op: string,
      input: unknown,
      principal: OrbInvokePrincipal | null,
    ) => weatherStore.invoke(op, input, principal),
  };

  const streetsStub = {
    inspect: (q: InspectQuery) =>
      inspectStorage(makeInspectableState(streetsSql), q),
    describeOrb: () => Promise.resolve(streetsStore.describe()),
    invokeOrb: (
      op: string,
      input: unknown,
      principal: OrbInvokePrincipal | null,
    ) => streetsStore.invoke(op, input, principal),
  };

  const powerStub = {
    inspect: (q: InspectQuery) =>
      inspectStorage(makeInspectableState(powerSql), q),
    describeOrb: () => Promise.resolve(powerStore.describe()),
    invokeOrb: (
      op: string,
      input: unknown,
      principal: OrbInvokePrincipal | null,
    ) => powerStore.invoke(op, input, principal),
  };

  const closuresStub = {
    inspect: (q: InspectQuery) =>
      inspectStorage(makeInspectableState(closuresSql), q),
    describeOrb: () => Promise.resolve(closuresStore.describe()),
    invokeOrb: (
      op: string,
      input: unknown,
      principal: OrbInvokePrincipal | null,
    ) => closuresStore.invoke(op, input, principal),
  };

  const transitStub = {
    inspect: (q: InspectQuery) =>
      inspectStorage(makeInspectableState(transitSql), q),
    describeOrb: () => Promise.resolve(transitStore.describe()),
    invokeOrb: (
      op: string,
      input: unknown,
      principal: OrbInvokePrincipal | null,
    ) => transitStore.invoke(op, input, principal),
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
    CAMERA_ORBS: makeNamespace("CAMERA_ORBS", () => cameraStub),
    WEATHER_ORBS: makeNamespace("WEATHER_ORBS", () => weatherStub),
    STREETS_ORBS: makeNamespace("STREETS_ORBS", () => streetsStub),
    POWER_ORBS: makeNamespace("POWER_ORBS", () => powerStub),
    CLOSURES_ORBS: makeNamespace("CLOSURES_ORBS", () => closuresStub),
    TRANSIT_ORBS: makeNamespace("TRANSIT_ORBS", () => transitStub),
    AUTH_STORE: makeNamespace("AUTH_STORE", () => inspectOnlyAuthStub),
  } as unknown as HubEnv;

  (env as unknown as Record<string, unknown>).PLOW_SOURCE_ORBS = makeNamespace(
    "PLOW_SOURCE_ORBS",
    (name) =>
      new PlowSourceOrbObject(
        makeDoState(name, createNodeSqlStorage(new DatabaseSync(":memory:"))),
        env,
      ),
  );

  (env as unknown as Record<string, unknown>).PLUGIN_ORBS = makeNamespace(
    "PLUGIN_ORBS",
    (name) =>
      new PluginOrbObject(
        makeDoState(name, createNodeSqlStorage(new DatabaseSync(":memory:"))),
        env,
      ),
  );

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
    cameraStore,
    weatherStore,
    streetsStore,
    powerStore,
    closuresStore,
    transitStore,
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
  const flippedSig = (sigPart[0] === "A" ? "B" : "A") + sigPart.slice(1);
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
  for (const catalogEntry of ORB_CATALOG.filter((o) => o.worker === "hub")) {
    assert.equal(
      byNode.get(catalogEntry.nodeId)?.callable,
      catalogEntry.callable,
      `Expected GET /api/orbs callable flag for ${catalogEntry.nodeId} to match Lean ORB_CATALOG (${catalogEntry.callable})`,
    );
  }
  assert.deepEqual(byNode.get("do:ListsOrbObject")?.instances, ["lists"]);
  assert.deepEqual(byNode.get("do:HarbourOrbObject")?.instances, ["singleton"]);
  assert.equal(byNode.get("do:CameraOrbObject")?.callable, true);
  assert.equal(byNode.get("do:WeatherOrbObject")?.callable, true);
  assert.equal(byNode.get("do:StreetsOrbObject")?.callable, true);
  assert.equal(byNode.get("do:PowerOrbObject")?.callable, true);
  assert.equal(byNode.get("do:ClosuresOrbObject")?.callable, true);
  assert.equal(byNode.get("do:TransitOrbObject")?.callable, true);
  assert.equal(byNode.get("do:PlowSourceOrbObject")?.callable, true);
  assert.equal(byNode.get("do:ContactFormOrbObject")?.callable, true);
  assert.equal(byNode.get("do:GuestbookOrbObject")?.callable, true);
  assert.equal(byNode.get("do:RefBoardOrbObject")?.callable, true);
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
  const fireBanRes = await send(
    "/api/orbs/do:FireOrbObject/fire:default/call/ban",
    {
      method: "POST",
      headers: operatorHeaders,
      body: JSON.stringify({
        ip: "198.51.100.42",
        reason: "scanner",
        ttlMs: 120_000,
      }),
    },
  );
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

  // 6. End-to-end ops + invoke across all newly wired Hub Orbs & PluginOrbObject
  const innerChecks: Array<{
    nodeId: string;
    instance: string;
    expectedId: string;
    queryOp: string;
    queryBody?: Record<string, unknown>;
  }> = [
    {
      nodeId: "do:CameraOrbObject",
      instance: "cameras:default",
      expectedId: "harrhy.cameras",
      queryOp: "listCameras",
    },
    {
      nodeId: "do:WeatherOrbObject",
      instance: "weather:default",
      expectedId: "harrhy.weather",
      queryOp: "snapshot",
    },
    {
      nodeId: "do:StreetsOrbObject",
      instance: "streets:default",
      expectedId: "harrhy.streets",
      queryOp: "passes",
    },
    {
      nodeId: "do:PowerOrbObject",
      instance: "power:default",
      expectedId: "harrhy.power",
      queryOp: "snapshot",
    },
    {
      nodeId: "do:ClosuresOrbObject",
      instance: "closures:default",
      expectedId: "harrhy.closures",
      queryOp: "snapshot",
    },
    {
      nodeId: "do:TransitOrbObject",
      instance: "transit:default",
      expectedId: "harrhy.transit",
      queryOp: "live",
    },
    {
      nodeId: "do:PlowSourceOrbObject",
      instance: "source:st_johns",
      expectedId: "harrhy.plow.source",
      queryOp: "stats",
    },
    {
      nodeId: "do:ContactFormOrbObject",
      instance: "site:andrew:plugin:contact-form",
      expectedId: "harrhy.teacms.plugin.contact-form",
      queryOp: "submissions",
    },
    {
      nodeId: "do:GuestbookOrbObject",
      instance: "site:andrew:plugin:guestbook",
      expectedId: "harrhy.teacms.plugin.guestbook",
      queryOp: "entries",
    },
    {
      nodeId: "do:RefBoardOrbObject",
      instance: "site:jack:plugin:ref",
      expectedId: "harrhy.teacms.plugin.ref",
      queryOp: "boards",
    },
  ];

  for (const check of innerChecks) {
    const opsRes = await send(
      `/api/orbs/${encodeURIComponent(check.nodeId)}/${encodeURIComponent(check.instance)}/ops`,
      { headers: operatorHeaders },
    );
    assert.equal(
      opsRes.status,
      200,
      `Expected 200 on /ops for ${check.nodeId}/${check.instance}, got ${opsRes.status}`,
    );
    const manifest = (await opsRes.json()) as {
      id: string;
      operations: Array<{ name: string; kind: string; readOnly: boolean }>;
    };
    assert.equal(manifest.id, check.expectedId);
    assert.ok(
      manifest.operations.some((o) => o.name === check.queryOp && o.readOnly),
      `Expected readOnly query ${check.queryOp} in ${check.nodeId} manifest`,
    );
    assert.ok(
      manifest.operations.some((o) => !o.readOnly),
      `Expected at least one mutating method in ${check.nodeId} manifest`,
    );

    const callRes = await send(
      `/api/orbs/${encodeURIComponent(check.nodeId)}/${encodeURIComponent(check.instance)}/call/${encodeURIComponent(check.queryOp)}`,
      {
        method: "POST",
        headers: operatorHeaders,
        body: JSON.stringify(check.queryBody ?? {}),
      },
    );
    assert.equal(
      callRes.status,
      200,
      `Expected 200 calling ${check.queryOp} on ${check.nodeId}, got ${callRes.status}`,
    );
    const callBody = (await callRes.json()) as { ok: boolean };
    assert.equal(callBody.ok, true);
  }

  // Mutate + query round-trip on PluginOrbObject (RefBoardOrb on site:jack)
  const createBoardRes = await send(
    "/api/orbs/do:RefBoardOrbObject/site:jack:plugin:ref/call/createBoard",
    {
      method: "POST",
      headers: operatorHeaders,
      body: JSON.stringify({ id: "ops-board", title: "Operator Board" }),
    },
  );
  assert.equal(createBoardRes.status, 200);
  const boardsRes = await send(
    "/api/orbs/do:RefBoardOrbObject/site:jack:plugin:ref/call/boards",
    { method: "POST", headers: operatorHeaders, body: "{}" },
  );
  assert.equal(boardsRes.status, 200);
  const boardsBody = (await boardsRes.json()) as {
    ok: boolean;
    result: Array<{ id: string; title: string }>;
  };
  assert.equal(boardsBody.result.length, 1);
  assert.equal(boardsBody.result[0]?.title, "Operator Board");

  // Non-enabled plugin site combination -> 404 without spawning DO
  const disabledPluginRes = await send(
    "/api/orbs/do:GuestbookOrbObject/site:jack:plugin:guestbook/ops",
    { headers: operatorHeaders },
  );
  assert.equal(disabledPluginRes.status, 404);
  assert.equal(
    (requestedInstances.get("PLUGIN_ORBS") ?? []).includes(
      "site:jack:plugin:guestbook",
    ),
    false,
  );
});

test("Lean ORB_CATALOG callable flag has exact 1:1 prototype parity with Hub Durable Object classes", async () => {
  const workerExports = (await hubWorkerExportsPromise) as unknown as Record<
    string,
    { prototype?: Record<string, unknown> } | undefined
  >;
  const hubCatalog = ORB_CATALOG.filter((o) => o.worker === "hub");
  assert.ok(hubCatalog.length > 0);

  for (const entry of hubCatalog) {
    const doClass = workerExports[entry.className];
    assert.equal(
      typeof doClass,
      "function",
      `Expected Hub worker.ts to export DO class ${entry.className} for ${entry.nodeId}`,
    );
    const proto = doClass!.prototype ?? {};
    if (entry.callable) {
      assert.equal(
        typeof proto.describeOrb,
        "function",
        `Expected ${entry.className} (${entry.nodeId}, callable=true) to implement describeOrb() on its prototype`,
      );
      assert.equal(
        typeof proto.invokeOrb,
        "function",
        `Expected ${entry.className} (${entry.nodeId}, callable=true) to implement invokeOrb() on its prototype`,
      );
    } else {
      assert.equal(
        proto.describeOrb,
        undefined,
        `Expected ${entry.className} (${entry.nodeId}, callable=false) NOT to implement describeOrb()`,
      );
      assert.equal(
        proto.invokeOrb,
        undefined,
        `Expected ${entry.className} (${entry.nodeId}, callable=false) NOT to implement invokeOrb()`,
      );
    }
  }
});

test("inner Hub Orb stores and PluginOrbObject enforce operator gating on direct invoke() mutations", async () => {
  const {
    cameraStore,
    weatherStore,
    streetsStore,
    powerStore,
    closuresStore,
    transitStore,
    env,
  } = await createOrbsSecurityHarness();

  const plowSourceStore = await createPlowSourceStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    {
      source: getPlowSource("st_johns")!,
      fetchFn: async () => new Response("{}", { status: 200 }),
      operatorDid: OPERATOR_DID,
    },
  );

  const guardedMutations: Array<{
    label: string;
    invoke: (
      op: string,
      input: unknown,
      principal: OrbInvokePrincipal | null,
    ) => Promise<unknown>;
    op: string;
    input?: Record<string, unknown>;
  }> = [
    {
      label: "CameraOrb",
      invoke: cameraStore.invoke,
      op: "pruneFrames",
    },
    {
      label: "WeatherOrb",
      invoke: weatherStore.invoke,
      op: "pruneFrames",
    },
    {
      label: "StreetsOrb",
      invoke: streetsStore.invoke,
      op: "prunePasses",
    },
    {
      label: "PowerOrb",
      invoke: powerStore.invoke,
      op: "poll",
    },
    {
      label: "ClosuresOrb",
      invoke: closuresStore.invoke,
      op: "pollNotices",
    },
    {
      label: "TransitOrb",
      invoke: transitStore.invoke,
      op: "archiveExpiredDays",
    },
    {
      label: "PlowSourceOrb",
      invoke: plowSourceStore.invoke,
      op: "archiveExpiredDays",
    },
  ];

  for (const item of guardedMutations) {
    await assert.rejects(
      () => item.invoke(item.op, item.input ?? {}, null),
      OrbAuthError,
      `Expected ${item.label}.${item.op} to reject unauthenticated principal`,
    );
    await assert.rejects(
      () =>
        item.invoke(item.op, item.input ?? {}, {
          did: ATTACKER_DID,
          handle: "mallory",
        }),
      OrbAuthError,
      `Expected ${item.label}.${item.op} to reject non-operator principal`,
    );
  }

  const refPluginStub = env.PLUGIN_ORBS.getByName(
    "site:jack:plugin:ref",
  ) as unknown as {
    invokeOrb(
      op: string,
      input: unknown,
      principal: OrbInvokePrincipal | null,
    ): Promise<unknown>;
  };
  await assert.rejects(
    () => refPluginStub.invokeOrb("createBoard", { title: "Hijack" }, null),
    OrbAuthError,
  );
  await assert.rejects(
    () =>
      refPluginStub.invokeOrb(
        "createBoard",
        { title: "Hijack" },
        { did: ATTACKER_DID, handle: "mallory" },
      ),
    OrbAuthError,
  );
  await assert.rejects(
    () =>
      refPluginStub.invokeOrb(
        "boards",
        {},
        { did: ATTACKER_DID, handle: "mallory" },
      ),
    OrbAuthError,
  );
});

test("handleOrbsApi maps workerd DO-RPC serialized Orb errors to 400/403/404", async () => {
  const { env } = await createOrbsSecurityHarness();
  const operatorToken = await sealSession(OPERATOR_SESSION, SESSION_SECRET);
  const cases = [
    {
      thrown: new Error("OrbValidationError: Either id or path is required"),
      expectedStatus: 400,
    },
    {
      thrown: new Error("OrbAuthError: operator required"),
      expectedStatus: 403,
    },
    {
      thrown: new Error("OrbUnknownOperationError: no such op"),
      expectedStatus: 404,
    },
  ];

  for (const { thrown, expectedStatus } of cases) {
    const customEnv: HubEnv = {
      ...env,
      FIRE_ORBS: {
        getByName: () => ({
          async invokeOrb() {
            throw thrown;
          },
        }),
      } as unknown as HubEnv["FIRE_ORBS"],
    };
    const hub = createHubContext(customEnv);
    const url = new URL(
      "https://auth.harrhy.xyz/api/orbs/do:FireOrbObject/fire:default/call/check",
    );
    const req = new Request(url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${operatorToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({}),
    });
    const res = await handleOrbsApi(req, url, hub);
    assert.equal(res.status, expectedStatus);
    const body = (await res.json()) as { error: string };
    assert.equal(body.error, thrown.message);
  }
});

test("POST /api/orbs/rpc and auth /mcp reject unauthenticated (401) and non-operator (403) callers", async () => {
  const { env } = await createOrbsSecurityHarness();
  const hub = createHubContext(env);
  const attackerToken = await sealSession(ATTACKER_SESSION, SESSION_SECRET);

  const rpcUrl = new URL("https://auth.harrhy.xyz/api/orbs/rpc");
  const unauthRpc = await handleOrbsApi(
    new Request(rpcUrl, { method: "POST", body: "[]" }),
    rpcUrl,
    hub,
  );
  assert.equal(unauthRpc.status, 401);

  const forbiddenRpc = await handleOrbsApi(
    new Request(rpcUrl, {
      method: "POST",
      headers: { authorization: `Bearer ${attackerToken}` },
      body: "[]",
    }),
    rpcUrl,
    hub,
  );
  assert.equal(forbiddenRpc.status, 403);
});

test("HubOrbsRpcTarget runs types() and Psychoscript eval() with read-only default and --write opt-in", async () => {
  const { env } = await createOrbsSecurityHarness();
  const hub = createHubContext(env);
  const rpc = new HubOrbsRpcTarget(hub, {
    did: OPERATOR_DID,
    handle: "jack.harrhy.xyz",
    channel: "cli",
  });

  const dts = await rpc.types(["fire", "lists"]);
  assert.match(dts, /declare const orbs: \{/);
  assert.match(dts, /fire: \{/);
  assert.match(dts, /lists: \{/);

  // Compositional cross-orb read-only query
  const readRes = await rpc.eval(
    `
    const [status, lists] = await Promise.all([
      orbs.fire.status(),
      orbs.lists.listLists(),
    ]);
    return { feeds: status.feeds.length, listCount: lists.length, tag: input.tag };
  `,
    { input: { tag: "ok" } },
  );
  assert.equal(readRes.ok, true, JSON.stringify(readRes.error));
  assert.equal((readRes.value as { tag: string }).tag, "ok");
  assert.equal(readRes.stats.orbCalls, 2);
  assert.equal(readRes.stats.writeEnabled, false);

  // Mutating op blocked by default
  const blocked = await rpc.eval(`
    return await orbs.fire.ban({ ip: "198.51.100.42", reason: "test" });
  `);
  assert.equal(blocked.ok, false);
  assert.equal(blocked.error?.kind, "WriteBlocked");
  assert.equal(blocked.stats.orbCalls, 0);

  // Mutating op allowed with allowWrite: true
  const allowed = await rpc.eval(
    `
      await orbs.fire.ban({ ip: "198.51.100.42", reason: "test", ttlMs: 60000 });
      return await orbs.fire.check({ ip: "198.51.100.42" });
    `,
    { allowWrite: true },
  );
  assert.equal(allowed.ok, true, JSON.stringify(allowed.error));
  assert.equal(allowed.stats.orbCalls, 2);
  assert.equal(allowed.stats.writeEnabled, true);
});

test("HubOrbsRpcTarget SQL & bucket endpoints enforce operator auth, AuthStore exclusion, and eval write gating", async () => {
  const { env } = await createOrbsSecurityHarness();
  const hub = createHubContext(env);
  const operatorToken = await sealSession(OPERATOR_SESSION, SESSION_SECRET);
  const nonOperatorToken = await sealSession(ATTACKER_SESSION, SESSION_SECRET);
  const rpc = new HubOrbsRpcTarget(hub, {
    did: OPERATOR_DID,
    handle: "jack.harrhy.xyz",
    channel: "cli",
  });

  // AuthStoreOrbObject is permanently excluded from SQL inspect (read & write)
  await assert.rejects(
    () =>
      rpc.inspect("do:AuthStoreOrbObject", "auth", {
        kind: "sql",
        sql: "SELECT 1",
      }),
    /secret store/i,
  );
  await assert.rejects(
    () =>
      rpc.inspect("do:AuthStoreOrbObject", "auth", {
        kind: "sql",
        sql: "DELETE FROM users",
        allowWrite: true,
      }),
    /secret store/i,
  );

  // Read-only SQL works on regular Orbs; CTE write bypass is rejected
  const sqlOk = (await rpc.inspect("lists", "lists", {
    kind: "sql",
    sql: "SELECT name FROM sqlite_master WHERE type = 'table'",
  })) as { columns: string[]; rows: unknown[][] };
  assert.deepEqual(sqlOk.columns, ["name"]);
  assert.ok(sqlOk.rows.length > 0);

  await assert.rejects(
    () =>
      rpc.inspect("lists", "lists", {
        kind: "sql",
        sql: "WITH t AS (SELECT 1) DELETE FROM sqlite_master",
      }),
    /not allowed in read-only mode/i,
  );

  // Binary bucket stream route enforces Bearer-only operator auth
  for (const [label, headers, expectedStatus] of [
    ["unauthenticated", {}, 401],
    [
      "cookie-only operator",
      { Cookie: `__Host-harrhy_session=${encodeURIComponent(operatorToken)}` },
      401,
    ],
    [
      "non-operator Bearer",
      { Authorization: `Bearer ${nonOperatorToken}` },
      403,
    ],
  ] as const) {
    for (const method of ["GET", "PUT"] as const) {
      const url = new URL(
        "https://auth.harrhy.xyz/api/orbs/buckets/harrhy-fourm/object?key=harrhy/a.png",
      );
      const res = await handleOrbsApi(
        new Request(url, {
          method,
          headers,
          ...(method === "PUT" ? { body: "abc" } : {}),
        }),
        url,
        hub,
      );
      assert.equal(
        res.status,
        expectedStatus,
        `Expected ${expectedStatus} on ${method} bucket object with ${label}, got ${res.status}`,
      );
    }
  }

  // Eval exposes buckets.list() read-only and blocks buckets.delete() without allowWrite
  const evalRead = await rpc.eval(`
    const list = await buckets.list();
    return list.length;
  `);
  assert.equal(evalRead.ok, true, JSON.stringify(evalRead.error));
  assert.ok((evalRead.value as number) > 0);

  const evalBlocked = await rpc.eval(`
    return await buckets.delete("harrhy-fourm", ["harrhy/a.png"]);
  `);
  assert.equal(evalBlocked.ok, false);
});
