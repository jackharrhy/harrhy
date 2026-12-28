import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import {
  readSessionFromRequest,
  sealSession,
  type PdsSession,
} from "@harrhy/atproto";
import { createNodeSqlStorage, OrbAuthError } from "@harrhy/orbit";
import { redact, type HubContext } from "../src/context.ts";
import { siteBrand } from "../src/brand.ts";
import { HARBOUR_OPERATIONS } from "../src/orbs/harbour-ops.gen.ts";
import {
  createHarbourStore,
  type HarbourStore,
} from "../src/orbs/harbour/store/index.ts";
import { createListsStore } from "../src/orbs/lists/store.ts";
import { HUB_APPS } from "../src/routers/app-registry.tsx";
import { createArtbinRouter } from "../src/routers/artbin/index.tsx";
import { createHarbourRouter } from "../src/routers/harbour/index.ts";
import { createListsRouter } from "../src/routers/lists/index.ts";
import { handleRefRequest } from "../src/routers/ref.tsx";
import {
  displayAccountLabel,
  fetchDidHandle,
  resolveAccountLabels,
} from "../src/shared/account-labels.ts";
import { resetRateLimits } from "../src/shared/rate-limit.ts";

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

const SECRET = "external-bluesky-adversarial-secret-32b!!";
const OPERATOR_DID = "did:plc:jackoperator";
const STRANGER_DID = "did:plc:stranger";
const ATTACKER_DID = "did:plc:attacker1234567890abcd";

function makeStrangerSession(): PdsSession {
  return {
    did: STRANGER_DID,
    handle: "stranger.bsky.social",
    accessJwt: "",
    refreshJwt: "",
    pdsUrl: "https://bsky.social",
    isLocal: false,
    authMode: "oauth",
  };
}

async function setupHarbourStore(): Promise<HarbourStore> {
  const raw = new DatabaseSync(":memory:");
  const store = await createHarbourStore(createNodeSqlStorage(raw), {
    bootstrapSuperadminDids: [OPERATOR_DID],
  });
  await store.mutate("upsertEntity", OPERATOR_DID, {
    entity_id: "company-colab",
    entity_slug: "colab",
    entity_name: "CoLab Software",
    entity_kind: "company",
    entity_website: "https://colabsoftware.com",
  });
  await store.mutate("upsertJob", OPERATOR_DID, {
    job_id: "job-colab-1",
    entity_id: "company-colab",
    job_title: "Staff Engineer",
    job_status: "published",
  });
  return store;
}

async function parseMcpBody(res: Response) {
  const raw = await res.text();
  const ct = res.headers.get("Content-Type") ?? "";
  const jsonText = ct.includes("text/event-stream")
    ? (raw
        .split(/\r?\n/)
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5).trim())
        .filter(Boolean)
        .at(-1) ?? "{}")
    : raw;
  return JSON.parse(jsonText) as {
    result?: {
      isError?: boolean;
      structuredContent?: Record<string, unknown>;
    };
  };
}

function makeJobSubmitForm(idx: number): FormData {
  const fd = new FormData();
  fd.set("company_name", `Stranger NewCo ${idx}`);
  fd.set("company_website", `https://stranger-${idx}.example`);
  fd.set("job_title", `Adversarial Role ${idx}`);
  fd.set("apply_instructions", `apply-${idx}@stranger.example`);
  return fd;
}

const forbiddenUploadStub = async () => ({
  ok: false as const,
  status: 403,
  error: "Forbidden",
});

test("P1-1: POST /jobs/submit with brand-new company does not leak live public company and enforces 429 rate limit", async () => {
  resetRateLimits();
  const store = await setupHarbourStore();
  const stranger = makeStrangerSession();
  const router = createHarbourRouter(store, {
    getSession: async () => stranger,
    getSessionSecret: () => SECRET,
    getAuthOrigin: () => "https://auth.harrhy.xyz",
  });

  // Direct store call: entityCreated must be false and company must not exist in harbourEntities
  const directRes = store.submitPublicJob({
    company_name: "Direct Unmoderated Corp",
    company_website: "https://unmoderated-direct.example",
    job_title: "QA Engineer",
    apply_instructions: "jobs@unmoderated-direct.example",
    actor_did: STRANGER_DID,
  });
  assert.equal(directRes.entityCreated, false);
  assert.equal(directRes.job.job_status, "pending");
  assert.match(
    directRes.job.apply_instructions ?? "",
    /\[Proposed new company: Direct Unmoderated Corp \(https:\/\/unmoderated-direct\.example\/?\)\]/,
  );
  assert.equal(
    store
      .queryEntities({ kind: "company" })
      .some((e) => e.entity_name === "Direct Unmoderated Corp"),
    false,
  );

  // HTTP POST /jobs/submit from external Bluesky stranger
  const firstRes = await router.fetch(
    new Request("https://siliconharbour.dev/jobs/submit", {
      method: "POST",
      headers: { "X-Forwarded-For": "198.51.100.42" },
      body: makeJobSubmitForm(1),
    }),
  );
  assert.equal(firstRes.status, 200);

  // Job exists in pending queue
  const pending = store.queryJobs({ status: "pending" });
  assert.ok(pending.some((j) => j.job_title === "Adversarial Role 1"));

  // Brand-new company MUST NOT appear in queryEntities, /api/companies, or /directory/companies
  assert.equal(
    store
      .queryEntities({ kind: "company" })
      .some((e) => e.entity_name === "Stranger NewCo 1"),
    false,
  );
  const apiCompaniesRes = await router.fetch(
    new Request("https://siliconharbour.dev/api/companies"),
  );
  assert.equal(apiCompaniesRes.status, 200);
  const apiCompanies = (await apiCompaniesRes.json()) as {
    items: Array<{ entity_name: string }>;
  };
  assert.equal(
    apiCompanies.items.some((e) => e.entity_name === "Stranger NewCo 1"),
    false,
  );
  const dirCompaniesHtml = await (
    await router.fetch(
      new Request("https://siliconharbour.dev/directory/companies"),
    )
  ).text();
  assert.equal(dirCompaniesHtml.includes("Stranger NewCo 1"), false);

  // Submissions 2..10 from same IP succeed, 11th triggers HTTP 429
  for (let i = 2; i <= 10; i++) {
    const res = await router.fetch(
      new Request("https://siliconharbour.dev/jobs/submit", {
        method: "POST",
        headers: { "X-Forwarded-For": "198.51.100.42" },
        body: makeJobSubmitForm(i),
      }),
    );
    assert.equal(res.status, 200, `Expected 200 on submission ${i}`);
  }

  const rateLimitedRes = await router.fetch(
    new Request("https://siliconharbour.dev/jobs/submit", {
      method: "POST",
      headers: { "X-Forwarded-For": "198.51.100.42" },
      body: makeJobSubmitForm(11),
    }),
  );
  assert.equal(rateLimitedRes.status, 429);
  assert.ok(rateLimitedRes.headers.get("Retry-After"));
  resetRateLimits();
});

test("P1-4: unverified alsoKnownAs spoofing does not resolve to spoofed handle", async () => {
  const mockFetch: typeof fetch = async (input) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url === `https://plc.directory/${encodeURIComponent(ATTACKER_DID)}`) {
      return Response.json({
        id: ATTACKER_DID,
        alsoKnownAs: ["at://jack.harrhy.xyz"],
      });
    }
    if (url === `https://plc.directory/${encodeURIComponent(OPERATOR_DID)}`) {
      return Response.json({
        id: OPERATOR_DID,
        alsoKnownAs: ["at://jack.harrhy.xyz"],
      });
    }
    if (
      url ===
      "https://public.api.bsky.app/xrpc/com.atproto.identity.resolveHandle?handle=jack.harrhy.xyz"
    ) {
      return Response.json({ did: OPERATOR_DID });
    }
    return new Response("Not found", { status: 404 });
  };

  // Attacker claiming at://jack.harrhy.xyz fails forward verification
  const spoofedHandle = await fetchDidHandle(
    ATTACKER_DID,
    undefined,
    mockFetch,
  );
  assert.equal(spoofedHandle, null);

  const labels = await resolveAccountLabels([ATTACKER_DID, OPERATOR_DID], {
    fetchFn: mockFetch,
  });
  assert.equal(labels[ATTACKER_DID], undefined);
  assert.equal(labels[OPERATOR_DID], "@jack.harrhy.xyz");

  const renderedAttacker = displayAccountLabel(ATTACKER_DID, labels);
  assert.equal(renderedAttacker.includes("jack.harrhy.xyz"), false);
  assert.ok(renderedAttacker.startsWith("did:plc:attack"));
  assert.ok(renderedAttacker.includes("…"));
});

test("External Bluesky stranger is denied on ref.harrhy.xyz, siliconharbour.dev/manage + /mcp writes + HarbourOrb ops, and lists.harrhy.xyz/manage", async () => {
  const stranger = makeStrangerSession();
  const strangerToken = await sealSession(stranger, SECRET);

  // 1. ref.harrhy.xyz (GET / and POST /)
  const mockHubForRef = {
    secrets: {
      sessionSecret: redact(SECRET),
      lastFmApiKey: null,
      telemetryToken: null,
    },
    config: {
      localDomain: "harrhy.xyz",
      isDevLocalPds: false,
      operatorDid: OPERATOR_DID,
      pdsUrl: "https://pds.harrhy.xyz",
      managingAppDid: undefined,
      spaceHostDid: undefined,
      telemetryOtlpUrl: undefined,
    },
    auth: {
      readSession: (req: Request) => readSessionFromRequest(req, SECRET),
      buildSubdomainOrigin: (_u: URL, sub: string) =>
        `https://${sub}.harrhy.xyz`,
    },
    sites: {
      canAccess: async () => false,
      checkManagedSpaceAccess: async () => ({ read: false, write: false }),
    },
  } as unknown as HubContext;

  const refCookie = `__Host-harrhy_session=${encodeURIComponent(strangerToken)}`;
  const refGetRes = await handleRefRequest(
    new Request("https://ref.harrhy.xyz/", {
      method: "GET",
      headers: { Cookie: refCookie },
    }),
    new URL("https://ref.harrhy.xyz/"),
    mockHubForRef,
    forbiddenUploadStub,
  );
  assert.equal(refGetRes.status, 403);

  const refPostRes = await handleRefRequest(
    new Request("https://ref.harrhy.xyz/", {
      method: "POST",
      headers: {
        Cookie: refCookie,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ op: "createBoard", title: "Pwned" }),
    }),
    new URL("https://ref.harrhy.xyz/"),
    mockHubForRef,
    forbiddenUploadStub,
  );
  assert.equal(refPostRes.status, 403);

  const refAnonPostRes = await handleRefRequest(
    new Request("https://ref.harrhy.xyz/", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ op: "createBoard", title: "Pwned" }),
    }),
    new URL("https://ref.harrhy.xyz/"),
    mockHubForRef,
    forbiddenUploadStub,
  );
  assert.equal(refAnonPostRes.status, 401);

  // 2. siliconharbour.dev/manage + POST /mcp (allowWrite: true) + direct HarbourOrb mutations & getCapabilities
  const harbourStore = await setupHarbourStore();
  const harbourRouter = createHarbourRouter(harbourStore, {
    getSession: (req) => readSessionFromRequest(req, SECRET),
    getSessionSecret: () => SECRET,
    getAuthOrigin: () => "https://auth.harrhy.xyz",
  });

  const manageGetRes = await harbourRouter.fetch(
    new Request("https://siliconharbour.dev/manage", {
      headers: { Cookie: refCookie },
    }),
  );
  assert.equal(manageGetRes.status, 403);

  const mcpWriteRes = await harbourRouter.fetch(
    new Request("https://siliconharbour.dev/mcp", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${strangerToken}`,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "execute",
          arguments: {
            allowWrite: true,
            code: 'return await orbs.harbour.upsertEntity({ entity_slug: "pwned", entity_name: "Pwned", entity_kind: "company" });',
          },
        },
      }),
    }),
  );
  const mcpWriteBody = await parseMcpBody(mcpWriteRes);
  assert.equal(mcpWriteBody.result?.isError, true);
  assert.equal(mcpWriteBody.result?.structuredContent?.ok, false);

  // Every mutating Harbour operation throws OrbAuthError for the external stranger
  const mutatingPayloads: Record<string, Record<string, unknown>> = {
    upsertEntity: {
      entity_id: "company-colab",
      entity_slug: "colab",
      entity_name: "Hacked",
      entity_kind: "company",
    },
    deleteEntity: { entity_id: "company-colab" },
    setEntityRelation: {
      entity_id: "company-colab",
      related_entity_id: "company-colab",
      relation_kind: "member",
    },
    removeEntityRelation: {
      entity_id: "company-colab",
      related_entity_id: "company-colab",
      relation_kind: "member",
    },
    upsertJob: {
      job_id: "job-colab-1",
      entity_id: "company-colab",
      job_title: "Hacked",
    },
    deleteJob: { job_id: "job-colab-1" },
    moderateJob: { job_id: "job-colab-1", event: "archive" },
    upsertEvent: {
      event_slug: "hacked-ev",
      event_title: "Hacked Event",
      starts_at: Date.now() + 60_000,
    },
    deleteEvent: { event_id: "ev-1" },
    upsertNewsItem: {
      news_slug: "hacked-news",
      news_title: "Hacked News",
      news_kind: "announcement",
    },
    deleteNewsItem: { news_id: "news-1" },
    upsertTag: { tag_slug: "hacked", tag_label: "Hacked" },
    deleteTag: { tag_slug: "hacked" },
    setEntityTags: {
      entityKind: "entity",
      entityId: "company-colab",
      tagSlugs: ["hacked"],
    },
    upsertImportSource: {
      source_id: "src-1",
      adapter: "greenhouse",
      entity_id: "company-colab",
      config_json: "{}",
      enabled: 1,
    },
    deleteImportSource: { source_id: "src-1" },
    recordImportRun: { source_id: "src-1", status: "ok", jobs: [] },
    grantRole: {
      entity_id: "company-colab",
      relation: "moderator",
      subject_did: STRANGER_DID,
    },
    revokeRole: {
      entity_id: "company-colab",
      relation: "moderator",
      subject_did: OPERATOR_DID,
    },
    grantCapability: {
      capability: "manage_jobs",
      subject_type: "did",
      subject_id: STRANGER_DID,
    },
    revokeCapability: {
      capability: "manage_jobs",
      subject_type: "did",
      subject_id: OPERATOR_DID,
    },
  };

  for (const opName of Object.keys(HARBOUR_OPERATIONS)) {
    const payload = mutatingPayloads[opName];
    assert.ok(payload, `Missing adversarial payload for Harbour op ${opName}`);
    await assert.rejects(
      () => harbourStore.mutate(opName, STRANGER_DID, payload),
      OrbAuthError,
      `Expected OrbAuthError for stranger calling Harbour op ${opName}`,
    );
  }

  // getCapabilities({ actorDid: OPERATOR_DID }) throws OrbAuthError for non-superadmin stranger
  await assert.rejects(
    () =>
      harbourStore.invoke(
        "getCapabilities",
        { actorDid: OPERATOR_DID },
        { did: STRANGER_DID, handle: stranger.handle },
      ),
    OrbAuthError,
  );

  // 3. lists.harrhy.xyz/manage (GET /manage and POST /manage/action)
  const listsRaw = new DatabaseSync(":memory:");
  const listsStore = await createListsStore(createNodeSqlStorage(listsRaw), {
    bootstrapSuperadminDids: [OPERATOR_DID],
  });
  const listsRouter = createListsRouter(listsStore, {
    getSession: (req) => readSessionFromRequest(req, SECRET),
    getSessionSecret: () => SECRET,
    getAuthOrigin: () => "https://auth.harrhy.xyz",
  });

  const listsGetRes = await listsRouter.fetch(
    new Request("https://lists.harrhy.xyz/manage", {
      headers: { Cookie: refCookie },
    }),
  );
  assert.equal(listsGetRes.status, 403);

  const listsPostBody = new FormData();
  listsPostBody.set("intent", "upsert_list");
  listsPostBody.set("list_id", "pwned");
  listsPostBody.set("name", "Pwned List");
  const listsPostRes = await listsRouter.fetch(
    new Request("https://lists.harrhy.xyz/manage/action", {
      method: "POST",
      headers: { Cookie: refCookie },
      body: listsPostBody,
    }),
  );
  assert.equal(listsPostRes.status, 403);
});

test("P2-5: auth.harrhy.xyz/ hides 4orm card for external Bluesky stranger without FourmOrb membership and shows it for members", async () => {
  const stranger = makeStrangerSession();
  const makeHub = (fourmMember: { id: number; is_admin: number } | null) =>
    ({
      env: {
        HARBOUR_ORBS: {
          getByName: () => ({
            getActorCapabilities: async () => ({
              isSuperadmin: false,
              systemCapabilities: [],
              canManageEntities: false,
              canManageJobs: false,
              canManageEvents: false,
              canManageNews: false,
              canManageImports: false,
              canReadAnalytics: false,
              adminEntityIds: [],
              moderatorEntityIds: [],
              managedEntityIds: [],
            }),
          }),
        },
        PLOW_ORBS: {
          getByName: () => ({
            capabilities: async () => ({
              isSuperadmin: false,
              manageSubscribers: false,
              sendCampaigns: false,
            }),
          }),
        },
        LISTS_ORBS: {
          getByName: () => ({
            capabilities: async () => ({
              isSuperadmin: false,
              canManageAny: false,
              managedListIds: [],
              canSendAny: false,
            }),
          }),
        },
        FOURM_ORBS: {
          getByName: () => ({
            invoke: async () => ({ ok: true, value: fourmMember }),
          }),
        },
      },
      secrets: {
        sessionSecret: redact(SECRET),
        lastFmApiKey: null,
        telemetryToken: null,
      },
      config: {
        localDomain: "harrhy.xyz",
        isDevLocalPds: false,
        operatorDid: OPERATOR_DID,
        pdsUrl: "https://pds.harrhy.xyz",
        managingAppDid: undefined,
        spaceHostDid: undefined,
        telemetryOtlpUrl: undefined,
      },
      auth: {
        readSession: async () => stranger,
        getCookieDomain: () => ".harrhy.xyz",
        isAllowedBounceOrigin: () => true,
        createOAuthClient: () => {
          throw new Error("unused");
        },
        createDevSession: async () => null,
        getKv: () => ({}),
      },
      sites: {
        canAccess: async () => false,
        checkManagedSpaceAccess: async () => ({ read: false, write: false }),
      },
    }) as unknown as HubContext;

  const fourmLabel = siteBrand("hub:fourm").label;

  const strangerHomeRes = await HUB_APPS.auth.handle({
    request: new Request("https://auth.harrhy.xyz/"),
    url: new URL("https://auth.harrhy.xyz/"),
    hub: makeHub(null),
    log: { set() {} },
  });
  assert.equal(strangerHomeRes.status, 200);
  const strangerHomeHtml = await strangerHomeRes.text();
  assert.equal(strangerHomeHtml.includes(fourmLabel), false);

  const memberHomeRes = await HUB_APPS.auth.handle({
    request: new Request("https://auth.harrhy.xyz/"),
    url: new URL("https://auth.harrhy.xyz/"),
    hub: makeHub({ id: 7, is_admin: 0 }),
    log: { set() {} },
  });
  assert.equal(memberHomeRes.status, 200);
  const memberHomeHtml = await memberHomeRes.text();
  assert.ok(memberHomeHtml.includes(fourmLabel));
});

test("Artbin is restricted to 4orm members and operator: anonymous bounces/401, external Bluesky stranger gets 403, 4orm member gets 200", async () => {
  const stranger = makeStrangerSession();
  const member: PdsSession = {
    did: "did:plc:fourmmember",
    handle: "member.harrhy.xyz",
    accessJwt: "",
    refreshJwt: "",
    pdsUrl: "https://pds.harrhy.xyz",
    isLocal: true,
    authMode: "password",
  };
  const stubClient = {
    isOperator: async (did: string) => did === OPERATOR_DID,
    stats: async () => ({
      totalFiles: 0,
      totalFolders: 0,
      totalBytes: 0,
      kindCounts: {},
    }),
    listTags: async () => [],
    listFolders: async () => [],
    listFiles: async () => ({
      items: [],
      total: 0,
      limit: 48,
      offset: 0,
      hasMore: false,
    }),
  } as unknown as Parameters<typeof createArtbinRouter>[0];

  const makeArtbin = (session: PdsSession | null) =>
    createArtbinRouter(stubClient, {
      readSession: async () => session,
      getAuthOrigin: () => "https://auth.harrhy.xyz",
      operatorDid: OPERATOR_DID,
      isMember: async (did) => did === member.did,
    });

  // Anonymous HTML -> 303 redirect to auth bounce
  const anonHtml = await makeArtbin(null).fetch(
    new Request("https://artbin.harrhy.xyz/file/shenmue-i-ii/test.png", {
      headers: { Accept: "text/html" },
    }),
  );
  assert.equal(anonHtml.status, 303);
  assert.ok(
    anonHtml.headers
      .get("Location")
      ?.startsWith("https://auth.harrhy.xyz/bounce?"),
  );

  // Anonymous non-HTML (direct media/API fetch) -> 401
  const anonRaw = await makeArtbin(null).fetch(
    new Request("https://artbin.harrhy.xyz/media/test.png"),
  );
  assert.equal(anonRaw.status, 401);

  // Signed-in external Bluesky stranger -> 403
  const strangerRes = await makeArtbin(stranger).fetch(
    new Request("https://artbin.harrhy.xyz/", {
      headers: { Accept: "text/html" },
    }),
  );
  assert.equal(strangerRes.status, 403);

  // Signed-in 4orm member -> 200
  const memberRes = await makeArtbin(member).fetch(
    new Request("https://artbin.harrhy.xyz/", {
      headers: { Accept: "text/html" },
    }),
  );
  assert.equal(memberRes.status, 200);
});
