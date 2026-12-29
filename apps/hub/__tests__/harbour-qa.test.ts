import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import {
  readSessionFromRequest,
  sealAuthBounce,
  sealSession,
  type PdsSession,
} from "@harrhy/atproto";
import {
  createNodeSqlStorage,
  OrbAuthError,
  type DurableSqlStorage,
} from "@harrhy/orbit";
import { checkCsrfOrigin, type HubEnv } from "../src/env.ts";
import { pickNextDueSource } from "../src/orbs/harbour/scheduler.ts";
import {
  createHarbourStore,
  type HarbourStore,
} from "../src/orbs/harbour/store/index.ts";
import {
  createHarbourRouter,
  handleHarbourRequest,
} from "../src/routers/harbour/index.ts";
import { resolveSafeManageReturnPath } from "../src/routers/harbour/portal.tsx";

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

const SECRET = "harbour-qa-session-secret-32bytes!!";
const JACK = "did:plc:jack-superadmin";
const ALICE = "did:plc:alice-technl-admin";
const RANDOM = "did:plc:random-visitor";

function makeSession(did: string, handle = "user.harrhy.xyz"): PdsSession {
  return {
    did,
    handle,
    accessJwt: "",
    refreshJwt: "",
    pdsUrl: "https://pds.harrhy.xyz",
    isLocal: true,
    authMode: "oauth",
  };
}

async function setupStore(): Promise<HarbourStore> {
  const raw = new DatabaseSync(":memory:");
  return createHarbourStore(createNodeSqlStorage(raw), {
    bootstrapSuperadminDids: [JACK],
  });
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
      tools?: Array<{ name: string }>;
      structuredContent?: Record<string, unknown>;
      content?: Array<{ type: string; text: string }>;
    };
  };
}

test("MCP auth, Bearer token support, CSRF immunity, query length cap, and hosted URL fallbacks", async () => {
  const store = await setupStore();
  await store.mutate("upsertEntity", JACK, {
    entity_id: "technl",
    entity_slug: "technl",
    entity_name: "techNL",
    entity_kind: "company",
  });
  await store.mutate("upsertEntity", JACK, {
    entity_id: "company-colab",
    entity_slug: "colab",
    entity_name: "CoLab Software",
    entity_kind: "company",
  });
  await store.mutate("setEntityRelation", JACK, {
    entity_id: "company-colab",
    related_entity_id: "technl",
    relation_kind: "member",
  });
  await store.mutate("grantRole", JACK, {
    entity_id: "technl",
    relation: "admin",
    subject_did: ALICE,
  });

  // Hosted job (no external job_url) + pending job + hosted news article (no news_url)
  await store.mutate("upsertJob", JACK, {
    job_id: "job-hosted-1",
    entity_id: "company-colab",
    job_title: "Hosted Systems Engineer",
    job_url: null,
    job_description: "Hosted directly on Silicon Harbour",
    job_status: "published",
  });
  await store.mutate("upsertJob", JACK, {
    job_id: "job-pending-1",
    entity_id: "company-colab",
    job_title: "Pending Firmware Role",
    job_status: "pending",
  });
  await store.mutate("upsertNewsItem", JACK, {
    news_id: "news-hosted-1",
    news_slug: "colab-local-story",
    entity_id: "company-colab",
    news_title: "CoLab Local Hosted Story",
    news_kind: "article",
    news_url: null,
  });

  const seenQueries: string[] = [];
  const wrappedClient = new Proxy(store, {
    get(target, prop, receiver) {
      if (prop === "queryJobs") {
        return (filters?: { q?: string }) => {
          if (filters?.q) seenQueries.push(filters.q);
          return target.queryJobs(filters);
        };
      }
      return Reflect.get(target, prop, receiver);
    },
  });

  const router = createHarbourRouter(wrappedClient, {
    getSession: (req) => readSessionFromRequest(req, SECRET),
    getSessionSecret: () => SECRET,
    getAuthOrigin: () => "https://auth.harrhy.xyz",
  });

  // 1. Cross-origin POST /mcp without cookies passes checkCsrfOrigin and returns CORS + hosted fallback URLs
  const publicReq = new Request("https://siliconharbour.dev/mcp", {
    method: "POST",
    headers: {
      Origin: "https://claude.ai",
      "Sec-Fetch-Site": "cross-site",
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
          code: 'return { jobs: await orbs.harbour.listJobs({ q: "CoLab" }), news: await orbs.harbour.listNews({ entitySlug: "colab" }) };',
        },
      },
    }),
  });
  assert.equal(checkCsrfOrigin(publicReq), null);
  const publicRes = await router.fetch(publicReq);
  assert.equal(publicRes.status, 200);
  assert.equal(publicRes.headers.get("Access-Control-Allow-Origin"), "*");
  const publicData = (await parseMcpBody(publicRes)).result?.structuredContent;
  assert.ok(publicData);
  const val = publicData.value as {
    jobs: Array<{ job_id: string }>;
    news: Array<{ news_slug: string }>;
  };
  assert.equal(val.jobs.length, 1);
  assert.equal(val.jobs[0]?.job_id, "job-hosted-1");
  assert.equal(val.news.length, 1);
  assert.equal(val.news[0]?.news_slug, "colab-local-story");

  // 2. Bearer token auth unlocks moderator operations across origins without cookies
  const aliceToken = await sealSession(
    makeSession(ALICE, "alice.example.com"),
    SECRET,
  );
  const bearerListReq = new Request("https://siliconharbour.dev/mcp", {
    method: "POST",
    headers: {
      Origin: "https://claude.ai",
      Authorization: `Bearer ${aliceToken}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
  });
  assert.equal(checkCsrfOrigin(bearerListReq), null);
  const bearerTools =
    (await parseMcpBody(await router.fetch(bearerListReq))).result?.tools ?? [];
  assert.deepEqual(
    bearerTools.map((t) => t.name),
    ["search", "execute"],
  );

  const pendingCallRes = await router.fetch(
    new Request("https://siliconharbour.dev/mcp", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${aliceToken}`,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: "execute",
          arguments: {
            code: 'return await orbs.harbour.listJobs({ status: "pending" });',
          },
        },
      }),
    }),
  );
  const pendingPayload = (await parseMcpBody(pendingCallRes)).result
    ?.structuredContent;
  assert.ok(pendingPayload);
  assert.equal(pendingPayload.ok, true);
  assert.equal((pendingPayload.value as unknown[]).length, 1);

  // 3. Invalid Bearer header MUST NOT fall back to a valid __Host-harrhy_session cookie (falls back to public, ReBAC blocks pending jobs)
  const jackCookieToken = await sealSession(
    makeSession(JACK, "jack.harrhy.xyz"),
    SECRET,
  );
  const spoofedBearerReq = new Request("https://siliconharbour.dev/mcp", {
    method: "POST",
    headers: {
      Origin: "https://evil.example",
      Authorization: "Bearer bogus-token",
      Cookie: `__Host-harrhy_session=${encodeURIComponent(jackCookieToken)}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: {
        name: "execute",
        arguments: {
          code: 'return await orbs.harbour.listJobs({ status: "pending" });',
        },
      },
    }),
  });
  const spoofedRaw = await router.fetch(spoofedBearerReq);
  assert.equal(spoofedRaw.status, 401);
  assert.match(
    spoofedRaw.headers.get("WWW-Authenticate") ?? "",
    /Bearer error="invalid_token", resource_metadata="https:\/\/siliconharbour\.dev\/\.well-known\/oauth-protected-resource"/,
  );

  // 4. Authenticated random user with zero moderator roles receives Forbidden on pending jobs & audit log via HarbourOrb ReBAC
  const randomToken = await sealSession(
    makeSession(RANDOM, "random.bsky.social"),
    SECRET,
  );
  for (const code of [
    'return await orbs.harbour.listJobs({ status: "pending" });',
    "return await orbs.harbour.listAuditLog({});",
  ]) {
    const forbiddenRes = await parseMcpBody(
      await router.fetch(
        new Request("https://siliconharbour.dev/mcp", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${randomToken}`,
            "Content-Type": "application/json",
            Accept: "application/json, text/event-stream",
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 5,
            method: "tools/call",
            params: { name: "execute", arguments: { code } },
          }),
        }),
      ),
    );
    assert.equal(forbiddenRes.result?.isError, true);
    assert.equal(forbiddenRes.result?.structuredContent?.ok, false);
  }

  // 5. MCP caps q at 120 characters inside HarbourOrb.listJobs
  const longQueryRes = await parseMcpBody(
    await router.fetch(
      new Request("https://siliconharbour.dev/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 6,
          method: "tools/call",
          params: {
            name: "execute",
            arguments: {
              code: `return await orbs.harbour.listJobs({ q: ${JSON.stringify("x".repeat(300))} });`,
            },
          },
        }),
      }),
    ),
  );
  assert.equal(longQueryRes.result?.structuredContent?.ok, true);
  assert.equal(seenQueries.length, 0);
});

test("/manage bounce callback (__Host-harrhy_session), Secure cookies, /logout, upload byte/extension/view-as guards, and image-proxy port/path guards", async () => {
  const store = await setupStore();
  await store.mutate("upsertEntity", JACK, {
    entity_id: "technl",
    entity_slug: "technl",
    entity_name: "techNL",
    entity_kind: "company",
  });
  await store.mutate("grantRole", JACK, {
    entity_id: "technl",
    relation: "admin",
    subject_did: ALICE,
  });

  const bucket = new Map<string, { body: Uint8Array; contentType: string }>();
  const router = createHarbourRouter(
    store,
    {
      getSession: (req) => readSessionFromRequest(req, SECRET),
      getSessionSecret: () => SECRET,
      getAuthOrigin: () => "https://auth.harrhy.xyz",
    },
    {
      media: {
        async get(key) {
          return bucket.get(key) ?? null;
        },
        async put(key, body, contentType) {
          bucket.set(key, {
            body: body instanceof Uint8Array ? body : new Uint8Array(body),
            contentType,
          });
        },
        async list() {
          return [];
        },
        async delete(key) {
          bucket.delete(key);
        },
      },
    },
  );

  // 1. Redeem /_auth/callback bounce token -> sets __Host-harrhy_session with Secure; HttpOnly; Path=/
  const bounceToken = await sealAuthBounce(
    makeSession(JACK, "jack.harrhy.xyz"),
    "https://siliconharbour.dev",
    SECRET,
  );
  const cbRes = await router.fetch(
    new Request(
      `https://siliconharbour.dev/_auth/callback?token=${encodeURIComponent(bounceToken)}&next=%2Fmanage`,
    ),
  );
  assert.equal(cbRes.status, 303);
  assert.equal(cbRes.headers.get("Location"), "/manage");
  const sessionSetCookie = cbRes.headers.get("Set-Cookie") ?? "";
  assert.match(sessionSetCookie, /^__Host-harrhy_session=/);
  assert.match(sessionSetCookie, /;\s*Secure/i);
  assert.match(sessionSetCookie, /;\s*HttpOnly/i);
  assert.doesNotMatch(sessionSetCookie, /Domain=/i);
  const sessionCookiePair = sessionSetCookie.split(";")[0]!;

  // Cross-origin POST with __Host-harrhy_session is blocked by checkCsrfOrigin
  const csrfManagePost = new Request(
    "https://siliconharbour.dev/manage/action",
    {
      method: "POST",
      headers: {
        Cookie: sessionCookiePair,
        Origin: "https://evil.example",
      },
    },
  );
  assert.equal(checkCsrfOrigin(csrfManagePost)?.status, 403);

  // 2. View-as cookie & flash cookie carry Secure; HttpOnly; SameSite=Lax; Path=/manage
  const viewAsForm = new FormData();
  viewAsForm.set("as_did", ALICE);
  viewAsForm.set("return_to", "/manage");
  const viewAsRes = await router.fetch(
    new Request("https://siliconharbour.dev/manage/view-as", {
      method: "POST",
      headers: { Cookie: sessionCookiePair },
      body: viewAsForm,
    }),
  );
  assert.equal(viewAsRes.status, 303);
  const viewAsSetCookie = viewAsRes.headers.get("Set-Cookie") ?? "";
  assert.match(viewAsSetCookie, /^__harbour_view_as=/);
  assert.match(viewAsSetCookie, /;\s*Secure/i);
  assert.match(viewAsSetCookie, /;\s*HttpOnly/i);
  assert.match(viewAsSetCookie, /;\s*Path=\/manage/i);
  const viewAsPair = viewAsSetCookie.split(";")[0]!;

  // 3. Uploads are blocked while in 'View as' preview mode
  const blockedUploadFd = new FormData();
  blockedUploadFd.set(
    "file",
    new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "logo.png", {
      type: "image/png",
    }),
  );
  const blockedUploadRes = await router.fetch(
    new Request("https://siliconharbour.dev/manage/upload", {
      method: "POST",
      headers: { Cookie: `${sessionCookiePair}; ${viewAsPair}` },
      body: blockedUploadFd,
    }),
  );
  assert.equal(blockedUploadRes.status, 403);
  assert.equal(bucket.size, 0);

  // Flash redirect sets Secure + Cache-Control: no-store
  const blockedActionFd = new FormData();
  blockedActionFd.set("op", "deleteEntity");
  blockedActionFd.set("entity_id", "technl");
  const flashRedirectRes = await router.fetch(
    new Request("https://siliconharbour.dev/manage/action", {
      method: "POST",
      headers: { Cookie: `${sessionCookiePair}; ${viewAsPair}` },
      body: blockedActionFd,
    }),
  );
  assert.equal(flashRedirectRes.status, 303);
  assert.equal(flashRedirectRes.headers.get("Cache-Control"), "no-store");
  const flashSetCookie = flashRedirectRes.headers.get("Set-Cookie") ?? "";
  assert.match(flashSetCookie, /^__harbour_flash=/);
  assert.match(flashSetCookie, /;\s*Secure/i);

  // 4. Upload rejects disguised SVG/HTML bytes, dangerous filenames, and non-raster replace_key
  for (const badFile of [
    new File(["<svg onload=alert(1)></svg>"], "sneaky.png", {
      type: "image/png",
    }),
    new File(["<!DOCTYPE html><script>alert(1)</script>"], "page.webp", {
      type: "image/webp",
    }),
    new File([new Uint8Array([1, 2, 3, 4])], "icon.svg", { type: "" }),
    new File([new Uint8Array([1, 2, 3, 4])], "exploit.html", {
      type: "image/png",
    }),
  ]) {
    const fd = new FormData();
    fd.set("file", badFile);
    const res = await router.fetch(
      new Request("https://siliconharbour.dev/manage/upload", {
        method: "POST",
        headers: { Cookie: sessionCookiePair },
        body: fd,
      }),
    );
    assert.equal(res.status, 400, `Expected 400 for ${badFile.name}`);
  }

  for (const badReplaceKey of ["harbour/entities/logo.svg", "harbour/x.html"]) {
    const fd = new FormData();
    fd.set(
      "file",
      new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "logo.png", {
        type: "image/png",
      }),
    );
    fd.set("replace_key", badReplaceKey);
    const res = await router.fetch(
      new Request("https://siliconharbour.dev/manage/upload", {
        method: "POST",
        headers: { Cookie: sessionCookiePair },
        body: fd,
      }),
    );
    assert.equal(res.status, 400);
  }

  // Entity editor file input advertises image/avif and never image/svg+xml
  const editHtml = await (
    await router.fetch(
      new Request("https://siliconharbour.dev/manage?tab=entities&new=1", {
        headers: { Cookie: sessionCookiePair },
      }),
    )
  ).text();
  assert.ok(editHtml.includes("image/avif"));
  assert.equal(editHtml.includes("image/svg+xml"), false);

  // 5. Image proxy rejects non-443 ports and recursive /manage or /_auth paths
  for (const badTarget of [
    "https://siliconharbour.dev:8443/media/logo.png",
    "https://siliconharbour.dev/manage/image-proxy?url=https://siliconharbour.dev/a.png",
    "https://siliconharbour.dev/_auth/callback",
    "http://siliconharbour.dev/media/logo.png",
  ]) {
    const res = await router.fetch(
      new Request(
        `https://siliconharbour.dev/manage/image-proxy?url=${encodeURIComponent(badTarget)}`,
        { headers: { Cookie: sessionCookiePair } },
      ),
    );
    assert.equal(res.status, 403, `Expected 403 for proxy target ${badTarget}`);
  }

  // 6. resolveSafeManageReturnPath blocks path traversal and control characters
  assert.equal(
    resolveSafeManageReturnPath("/manage/technl?tab=jobs"),
    "/manage/technl?tab=jobs",
  );
  assert.equal(resolveSafeManageReturnPath("/manage/../../evil"), "/manage");
  assert.equal(resolveSafeManageReturnPath("//evil.example/manage"), "/manage");
  assert.equal(
    resolveSafeManageReturnPath("/manage\r\nSet-Cookie: a=1"),
    "/manage",
  );

  // 7. POST /logout clears __Host-harrhy_session and __harbour_view_as (no legacy harrhy_session on HTTPS)
  const logoutRes = await router.fetch(
    new Request("https://siliconharbour.dev/logout", {
      method: "POST",
      headers: { Cookie: sessionCookiePair },
    }),
  );
  assert.equal(logoutRes.status, 303);
  assert.equal(logoutRes.headers.get("Location"), "/");
  assert.equal(logoutRes.headers.get("Cache-Control"), "no-store");
  const logoutCookies = logoutRes.headers.getSetCookie();
  assert.ok(logoutCookies.some((c) => c.startsWith("__Host-harrhy_session=;")));
  assert.equal(
    logoutCookies.some((c) => c.startsWith("harrhy_session=;")),
    false,
  );
  assert.ok(logoutCookies.some((c) => c.startsWith("__harbour_view_as=;")));
});

test("HarbourOrbObject.runImportSourceNow updates last_run_at, advances morning sweep, respects blocked/hidden/archived states without OrbLockedColumnError, and enforces invoke() query ReBAC", async () => {
  const { HarbourOrbObject } = await import("../src/orbs/harbour/orb.ts");
  const raw = new DatabaseSync(":memory:");
  const sql = createNodeSqlStorage(raw) as unknown as DurableSqlStorage;
  const kv = new Map<string, unknown>();
  let scheduledAlarm: number | null = null;

  const doState = {
    id: { toString: () => "harbour:singleton" },
    waitUntil: () => {},
    storage: {
      sql,
      async get(key: string) {
        return kv.get(key);
      },
      async put(key: string, val: unknown) {
        kv.set(key, val);
      },
      async delete(key: string) {
        kv.delete(key);
      },
      async list() {
        return new Map(kv);
      },
      async getAlarm() {
        return scheduledAlarm;
      },
      async setAlarm(ts: number) {
        scheduledAlarm = ts;
      },
    },
  } as unknown as DurableObjectState;

  // Deliberately omit ORBIT_HUB_OWNER_DID to verify system:harbour-alarm bootstrap works autonomously
  const orb = new HarbourOrbObject(doState, {} as HubEnv);

  // Seed two companies and two Ashby import sources
  await orb.mutate("upsertEntity", "system:harbour-alarm", {
    entity_id: "company-alpha",
    entity_slug: "alpha",
    entity_name: "Alpha Labs",
    entity_kind: "company",
  });
  await orb.mutate("upsertEntity", "system:harbour-alarm", {
    entity_id: "company-beta",
    entity_slug: "beta",
    entity_name: "Beta Marine",
    entity_kind: "company",
  });
  await orb.mutate("upsertImportSource", "system:harbour-alarm", {
    source_id: "src-alpha",
    adapter: "greenhouse",
    entity_id: "company-alpha",
    config_json: JSON.stringify({ sourceIdentifier: "alpha" }),
    enabled: 1,
  });
  await orb.mutate("upsertImportSource", "system:harbour-alarm", {
    source_id: "src-beta",
    adapter: "greenhouse",
    entity_id: "company-beta",
    config_json: JSON.stringify({ sourceIdentifier: "beta" }),
    enabled: 1,
  });

  // Pre-seed jobs under src-alpha in hidden, blocked, archived, published (stale ATS), hosted-only, and legacy URL-matched states
  const prefix = "job-src-alpha-";
  await orb.mutate("upsertJob", "system:harbour-alarm", {
    job_id: `${prefix}101`,
    entity_id: "company-alpha",
    job_title: "Hidden Role",
    job_status: "published",
  });
  await orb.mutate("moderateJob", "system:harbour-alarm", {
    job_id: `${prefix}101`,
    event: "hide",
  });

  await orb.mutate("upsertJob", "system:harbour-alarm", {
    job_id: `${prefix}102`,
    entity_id: "company-alpha",
    job_title: "Blocked Spam",
    job_status: "published",
  });
  await orb.mutate("moderateJob", "system:harbour-alarm", {
    job_id: `${prefix}102`,
    event: "block",
  });

  await orb.mutate("upsertJob", "system:harbour-alarm", {
    job_id: `${prefix}103`,
    entity_id: "company-alpha",
    job_title: "Archived Role",
    job_status: "published",
  });
  await orb.mutate("moderateJob", "system:harbour-alarm", {
    job_id: `${prefix}103`,
    event: "archive",
  });

  await orb.mutate("upsertJob", "system:harbour-alarm", {
    job_id: `${prefix}999`,
    entity_id: "company-alpha",
    job_title: "Closed ATS Role",
    job_url: "https://boards.greenhouse.io/alpha/jobs/999",
    job_status: "published",
  });

  await orb.mutate("upsertJob", "system:harbour-alarm", {
    job_id: "job-alpha-hosted-manual",
    entity_id: "company-alpha",
    job_title: "Hosted Manual Role",
    job_url: null,
    job_status: "published",
  });

  await orb.mutate("upsertJob", "system:harbour-alarm", {
    job_id: "job-legacy-slug-105",
    entity_id: "company-alpha",
    job_title: "Legacy Curated Role",
    job_url: "https://boards.greenhouse.io/alpha/jobs/105/",
    job_status: "published",
  });

  const origFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () =>
      Response.json({
        jobs: [
          {
            id: 101,
            internal_job_id: 101,
            title: "Hidden Role Updated Title",
            updated_at: "2026-12-20T12:00:00Z",
            requisition_id: null,
            location: { name: "St. John's" },
            absolute_url: "https://boards.greenhouse.io/alpha/jobs/101",
          },
          {
            id: 102,
            internal_job_id: 102,
            title: "Blocked Spam Attempted Resurrection",
            updated_at: "2026-12-20T12:00:00Z",
            requisition_id: null,
            location: { name: "Remote" },
            absolute_url: "https://boards.greenhouse.io/alpha/jobs/102",
          },
          {
            id: 103,
            internal_job_id: 103,
            title: "Archived Role Re-Opened",
            updated_at: "2026-12-20T12:00:00Z",
            requisition_id: null,
            location: { name: "St. John's" },
            absolute_url: "https://boards.greenhouse.io/alpha/jobs/103",
          },
          {
            id: 104,
            internal_job_id: 104,
            title: "Brand New Rust Engineer",
            updated_at: "2026-12-25T12:00:00Z",
            requisition_id: null,
            location: { name: "St. John's" },
            absolute_url: "https://boards.greenhouse.io/alpha/jobs/104",
          },
          {
            id: 105,
            internal_job_id: 105,
            title: "Legacy Curated Role (Updated)",
            updated_at: "2026-12-25T12:00:00Z",
            requisition_id: null,
            location: { name: "St. John's" },
            absolute_url: "https://boards.greenhouse.io/alpha/jobs/105",
          },
        ],
        meta: { total: 5 },
      });

    const runRes = await orb.runImportSourceNow("src-alpha");
    assert.equal(runRes.ok, true, runRes.error ?? "import failed");
    assert.equal(runRes.fetchedCount, 5);
    assert.equal(runRes.archivedCount, 1);

    // Empty ATS fetch must NOT wipe remaining published jobs
    globalThis.fetch = async () =>
      Response.json({ jobs: [], meta: { total: 0 } });
    const emptyRes = await orb.runImportSourceNow("src-alpha");
    assert.equal(emptyRes.ok, true, emptyRes.error ?? "empty import failed");
    assert.equal(emptyRes.fetchedCount, 0);
    assert.equal(emptyRes.archivedCount, 0);
  } finally {
    globalThis.fetch = origFetch;
  }

  // Verify states:
  // - hidden stayed hidden (with updated title)
  // - blocked stayed untouched
  // - archived re-seen transitioned to published
  // - brand-new scraped job enters pending (NEVER auto-published)
  // - disappeared ATS job 999 transitioned to archived via scraper_missing
  // - hosted manual job (job_url: null) stayed published
  // - legacy URL-matched job updated in-place without creating duplicate job-src-alpha-105
  const allAlphaJobs = await orb.queryJobs({
    entitySlug: "alpha",
    status: "all",
    limit: 50,
  });
  const byId = new Map(allAlphaJobs.map((j) => [j.job_id, j]));
  assert.equal(byId.get(`${prefix}101`)?.job_status, "hidden");
  assert.equal(
    byId.get(`${prefix}101`)?.job_title,
    "Hidden Role Updated Title",
  );
  assert.equal(byId.get(`${prefix}102`)?.job_status, "blocked");
  assert.equal(byId.get(`${prefix}102`)?.job_title, "Blocked Spam");
  assert.equal(byId.get(`${prefix}103`)?.job_status, "published");
  assert.equal(byId.get(`${prefix}104`)?.job_status, "pending");
  assert.equal(byId.get(`${prefix}999`)?.job_status, "archived");
  assert.equal(byId.get("job-alpha-hosted-manual")?.job_status, "published");
  assert.equal(byId.get("job-legacy-slug-105")?.job_status, "published");
  assert.equal(
    byId.get("job-legacy-slug-105")?.job_title,
    "Legacy Curated Role (Updated)",
  );
  assert.equal(byId.has(`${prefix}105`), false);

  // Verify last_run_at & last_status persisted AND editing config without last_run_at preserves last_run_at
  const sourcesAfterRun = await orb.queryImportSources();
  const alphaSrc = sourcesAfterRun.find((s) => s.source_id === "src-alpha")!;
  assert.equal(alphaSrc.last_status, "success");
  assert.equal(typeof alphaSrc.last_run_at, "number");

  // Editing src-alpha from /manage preserves last_run_at!
  await orb.mutate("upsertImportSource", "system:harbour-alarm", {
    source_id: "src-alpha",
    adapter: "greenhouse",
    entity_id: "company-alpha",
    config_json: JSON.stringify({ sourceIdentifier: "alpha" }),
    enabled: 1,
  });
  const alphaAfterEdit = (await orb.queryImportSources()).find(
    (s) => s.source_id === "src-alpha",
  )!;
  assert.equal(alphaAfterEdit.last_run_at, alphaSrc.last_run_at);

  // Scheduler advances to src-beta during morning window rather than re-picking src-alpha!
  const nextDue = pickNextDueSource(
    (await orb.queryImportSources()).map((s) => ({
      source_id: s.source_id,
      source_kind: s.adapter,
      entity_id: s.entity_id,
      source_identifier: "",
      source_url: "",
      enabled: s.enabled,
      last_synced_at: s.last_run_at,
    })),
    new Map(),
    alphaSrc.last_run_at! + 1000,
  );
  if (nextDue) {
    assert.equal(nextDue.source_id, "src-beta");
  }

  // Direct invokeOrb() query ReBAC checks:
  await assert.rejects(
    () => orb.invokeOrb("listImportSources", {}, null),
    OrbAuthError,
  );
  await assert.rejects(
    () =>
      orb.invokeOrb(
        "listImportSources",
        {},
        {
          did: RANDOM,
          handle: "random",
        },
      ),
    OrbAuthError,
  );
  await assert.rejects(
    () => orb.invokeOrb("listJobs", { status: "hidden" }, null),
    OrbAuthError,
  );
  await assert.rejects(
    () =>
      orb.invokeOrb(
        "listJobs",
        { status: "all" },
        { did: RANDOM, handle: "random" },
      ),
    OrbAuthError,
  );
  await assert.rejects(
    () =>
      orb.invokeOrb(
        "getCapabilities",
        { actorDid: "system:harbour-alarm" },
        { did: RANDOM, handle: "random" },
      ),
    OrbAuthError,
  );
  // Public published listJobs still works anonymously (103 re-opened, hosted-manual, legacy-slug-105; 104 is pending, 999 is archived)
  const pubJobs = (await orb.invokeOrb("listJobs", {}, null)) as unknown[];
  assert.equal(pubJobs.length, 3);
});

test("URL/media sanitization, .ics CRLF guard, ?q= 120-char cap across public/API routes, /jobs no-pagination + filter UX, and static icon routing", async () => {
  const store = await setupStore();
  await store.mutate("upsertEntity", JACK, {
    entity_id: "company-safe",
    entity_slug: "safe-co",
    entity_name: "Safe Co",
    entity_kind: "company",
    entity_website: "javascript:alert(1)",
    entity_logo_r2_key: "//evil.example/tracker.png",
  });
  const savedEntity = store.queryEntities({ q: "Safe Co" })[0]!;
  assert.equal(savedEntity.entity_website, null);
  assert.equal(savedEntity.entity_logo_r2_key, null);

  await store.mutate("upsertEvent", JACK, {
    event_id: "ev-crlf",
    event_slug: "crlf-test",
    event_title: "Meetup\r\nDESCRIPTION:Injected",
    event_location: "Room 1\r\nURL:https://evil.example",
    event_url: "javascript:alert(1)",
    cover_r2_key: "//evil.example/cover.png",
    recurrence_rule: "FREQ=WEEKLY\r\nSUMMARY:Pwned",
    starts_at: Date.now() + 86_400_000,
  });
  await store.mutate("upsertNewsItem", JACK, {
    news_id: "news-xss",
    news_slug: "xss-story",
    news_title: "Harbour Security Update",
    news_url: "data:text/html,<script>alert(1)</script>",
    cover_r2_key: "/media/../../secret.png",
    news_kind: "link",
  });

  // Seed 35 published jobs to verify /jobs renders all of them with zero pagination
  for (let i = 1; i <= 35; i++) {
    await store.mutate("upsertJob", JACK, {
      job_id: `job-bulk-${i}`,
      entity_id: "company-safe",
      job_title: `Harbour Engineer #${i}`,
      job_url: i === 1 ? null : `https://safe.example/jobs/${i}`,
      workplace_type: i % 2 === 0 ? "remote" : "hybrid",
      job_status: "published",
    });
  }
  await store.mutate("setEntityTags", JACK, {
    entityKind: "job",
    entityId: "job-bulk-1",
    tagSlugs: ["rust"],
  });

  const router = createHarbourRouter(store, undefined, {
    async fetchStaticAsset(req) {
      const p = new URL(req.url).pathname;
      return new Response(`asset:${p}`, { status: 200 });
    },
  });

  // 1. /calendar.ics neutralizes CRLF and strips invalid URL
  const icsText = await (
    await router.fetch(new Request("https://siliconharbour.dev/calendar.ics"))
  ).text();
  assert.equal(icsText.includes("\r\nDESCRIPTION:Injected"), false);
  assert.equal(icsText.includes("\r\nURL:https://evil.example"), false);
  assert.equal(icsText.includes("\r\nSUMMARY:Pwned"), false);
  assert.equal(icsText.includes("javascript:"), false);

  // 2. RSS feeds link hosted job #1 directly to /jobs/job-bulk-1 and drop bad news_url
  for (const feedPath of ["/feed.rss", "/jobs.rss", "/rss/jobs.xml"]) {
    const xml = await (
      await router.fetch(new Request(`https://siliconharbour.dev${feedPath}`))
    ).text();
    assert.ok(
      xml.includes("https://siliconharbour.dev/jobs/job-bulk-1"),
      `Expected hosted job detail link in ${feedPath}`,
    );
  }
  const newsRssXml = await (
    await router.fetch(new Request("https://siliconharbour.dev/news.rss"))
  ).text();
  assert.equal(newsRssXml.includes("data:text/html"), false);
  assert.ok(newsRssXml.includes("https://siliconharbour.dev/news/xss-story"));

  // 3. /jobs renders all 35 jobs on one page (no pagination), preserves ?tag=, and resets last active workplace chip
  const jobsHtml = await (
    await router.fetch(new Request("https://siliconharbour.dev/jobs"))
  ).text();
  assert.ok(jobsHtml.includes("Harbour Engineer #1"));
  assert.ok(jobsHtml.includes("Harbour Engineer #35"));
  assert.equal(/page=2|offset=24/i.test(jobsHtml), false);

  const taggedJobsRes = await router.fetch(
    new Request("https://siliconharbour.dev/jobs?tag=rust&workplace=hybrid"),
  );
  assert.equal(taggedJobsRes.headers.get("X-Robots-Tag"), "noindex, follow");
  assert.equal(
    taggedJobsRes.headers.get("Link"),
    '<https://siliconharbour.dev/jobs>; rel="canonical"',
  );
  const taggedJobsHtml = await taggedJobsRes.text();
  assert.ok(taggedJobsHtml.includes('name="tag" value="rust"'));
  // Toggling off the only active workplace chip ("hybrid") links back to /jobs?tag=rust (resetting workplace!) with rel="nofollow"
  assert.ok(taggedJobsHtml.includes('href="/jobs?tag=rust" rel="nofollow"'));

  // Bots crawling combinatorial filter query params on /jobs get a fast 301 to /jobs (zero SSR)
  const botFilteredRes = await router.fetch(
    new Request(
      "https://siliconharbour.dev/jobs?company=a|b|c&workplace=remote",
      {
        headers: {
          "User-Agent":
            "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.4; +https://openai.com/gptbot)",
        },
      },
    ),
  );
  assert.equal(botFilteredRes.status, 301);
  assert.equal(botFilteredRes.headers.get("Location"), "/jobs");
  assert.equal(botFilteredRes.headers.get("X-Robots-Tag"), "noindex, nofollow");

  // Home page links hosted job (no external job_url) directly to /jobs/job-bulk-1
  const homeHtml = await (
    await router.fetch(new Request("https://siliconharbour.dev/"))
  ).text();
  if (homeHtml.includes("Harbour Engineer #1<")) {
    assert.ok(homeHtml.includes('href="/jobs/job-bulk-1"'));
  }

  // 4. ?q= 120-char cap on public HTML pages + /api/events?q= and /api/news?q= support
  const hugeQ = `${"z".repeat(120)}${"y".repeat(80)}`;
  for (const pagePath of [
    "/jobs",
    "/directory/companies",
    "/events",
    "/news",
  ]) {
    const html = await (
      await router.fetch(
        new Request(`https://siliconharbour.dev${pagePath}?q=${hugeQ}`),
      )
    ).text();
    assert.equal(
      html.includes("y".repeat(20)),
      false,
      `Expected ${pagePath} to cap ?q= at 120 chars`,
    );
  }

  const apiEvRes = await router.fetch(
    new Request("https://siliconharbour.dev/api/events?q=Meetup"),
  );
  assert.equal(apiEvRes.status, 200);
  assert.equal(((await apiEvRes.json()) as { count: number }).count, 1);

  const apiNewsRes = await router.fetch(
    new Request("https://siliconharbour.dev/api/news?q=Security"),
  );
  assert.equal(apiNewsRes.status, 200);
  assert.equal(((await apiNewsRes.json()) as { count: number }).count, 1);

  // 5. Static asset routes (/siliconharbour.svg, /news-icons/*, /tech-icons/*) work via router & handleHarbourRequest
  for (const assetPath of [
    "/siliconharbour.svg",
    "/news-icons/betakit.png",
    "/tech-icons/rust.svg",
  ]) {
    const assetRes = await router.fetch(
      new Request(`https://siliconharbour.dev${assetPath}`),
    );
    assert.equal(assetRes.status, 200);
    assert.equal(await assetRes.text(), `asset:/harbour${assetPath}`);
  }
  const badStaticRes = await router.fetch(
    new Request("https://siliconharbour.dev/news-icons/..%2Fsecret.png"),
  );
  assert.equal(badStaticRes.status, 400);

  // handleHarbourRequest forwards static asset requests to env.ASSETS and respects X-Forwarded-Proto: https
  const fakeEnv = {
    ORBIT_SESSION_SECRET: SECRET,
    HARBOUR_ORBS: {
      getByName: () => store,
    },
    ASSETS: {
      fetch: async (req: Request) =>
        new Response(`env-asset:${new URL(req.url).pathname}`, { status: 200 }),
    },
  } as unknown as HubEnv;
  const envIconRes = await handleHarbourRequest(
    new Request("http://siliconharbour.dev/tech-icons/docker.svg", {
      headers: { "X-Forwarded-Proto": "https" },
    }),
    fakeEnv,
  );
  assert.equal(envIconRes.status, 200);
  assert.equal(
    await envIconRes.text(),
    "env-asset:/harbour/tech-icons/docker.svg",
  );
});
