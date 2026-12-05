import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import {
  createNodeSqlStorage,
  OrbAuthError,
  OrbLockedColumnError,
} from "@harrhy/orbit";
import { resolveHostTarget } from "../src/env.ts";
import { HARBOUR_OPERATIONS } from "../src/orbs/harbour-ops.gen.ts";
import {
  createHarbourStore,
  type HarbourJobRow,
  type HarbourStore,
} from "../src/orbs/harbour-store.ts";
import { createHarbourRouter } from "../src/routers/harbour.ts";

const JACK = "did:plc:jack";
const ALICE = "did:plc:alice-technl-admin";
const BOB = "did:plc:bob-technl-mod";
const CAROL = "did:plc:carol-genesis-admin";
const RANDOM = "did:plc:random-user";

async function setupStore(): Promise<HarbourStore> {
  const raw = new DatabaseSync(":memory:");
  const sql = createNodeSqlStorage(raw);
  return createHarbourStore(sql, { bootstrapSuperadminDids: [JACK] });
}

async function seedEcosystem(store: HarbourStore) {
  await store.mutate("upsertOrganization", JACK, {
    org_id: "technl",
    org_slug: "technl",
    org_name: "TechNL",
    org_kind: "partner",
    org_website: "https://technl.ca",
  });
  await store.mutate("upsertOrganization", JACK, {
    org_id: "genesis",
    org_slug: "genesis",
    org_name: "Genesis",
    org_kind: "partner",
    org_website: "https://genesiscentre.ca",
  });
  await store.mutate("upsertOrganization", JACK, {
    org_id: "colab",
    org_slug: "colab",
    org_name: "CoLab Software",
    org_kind: "company",
    org_website: "https://colabsoftware.com",
  });
  await store.mutate("upsertOrganization", JACK, {
    org_id: "verafin",
    org_slug: "verafin",
    org_name: "Verafin",
    org_kind: "company",
  });
  await store.mutate("upsertOrganization", JACK, {
    org_id: "indie",
    org_slug: "indie",
    org_name: "Indie Studio NL",
    org_kind: "company",
  });

  // CoLab is affiliated with TechNL; Verafin with Genesis; Indie has no partner.
  await store.mutate("setAffiliation", JACK, {
    org_id: "colab",
    parent_org_id: "technl",
    affiliation_kind: "member",
  });
  await store.mutate("setAffiliation", JACK, {
    org_id: "verafin",
    parent_org_id: "genesis",
    affiliation_kind: "alumni",
  });

  // Jack grants Alice TechNL org#admin and Carol Genesis org#admin
  await store.mutate("grantRole", JACK, {
    org_id: "technl",
    relation: "admin",
    subject_did: ALICE,
  });
  await store.mutate("grantRole", JACK, {
    org_id: "genesis",
    relation: "admin",
    subject_did: CAROL,
  });

  // Alice delegates Bob as TechNL org#moderator
  await store.mutate("grantRole", ALICE, {
    org_id: "technl",
    relation: "moderator",
    subject_did: BOB,
  });
}

test("HarbourOrb enforces Lean-proven Zanzibar delegation, scoping, and audit isolation", async () => {
  const store = await setupStore();
  await seedEcosystem(store);

  // Moderator cannot escalate or delegate
  await assert.rejects(
    () =>
      store.mutate("grantRole", BOB, {
        org_id: "technl",
        relation: "moderator",
        subject_did: RANDOM,
      }),
    OrbAuthError,
  );
  // Org admin cannot grant org#admin (only superadmin can)
  await assert.rejects(
    () =>
      store.mutate("grantRole", ALICE, {
        org_id: "technl",
        relation: "admin",
        subject_did: BOB,
      }),
    OrbAuthError,
  );

  // Jobs across CoLab (TechNL), Verafin (Genesis), and Indie (unaffiliated)
  await store.mutate("upsertJob", JACK, {
    job_id: "job-colab-1",
    org_id: "colab",
    job_title: "Staff Rust Engineer",
    job_status: "pending",
  });
  await store.mutate("upsertJob", JACK, {
    job_id: "job-verafin-1",
    org_id: "verafin",
    job_title: "Detection Engineer",
    job_status: "pending",
  });
  await store.mutate("upsertJob", JACK, {
    job_id: "job-indie-1",
    org_id: "indie",
    job_title: "Gameplay Engineer",
    job_status: "pending",
  });

  // Bob (TechNL moderator) CAN approve CoLab's job
  const approved = (await store.mutate("moderateJob", BOB, {
    job_id: "job-colab-1",
    event: "approve",
  })) as HarbourJobRow;
  assert.equal(approved.job_status, "published");

  // Bob CANNOT moderate Verafin (Genesis) or Indie (unaffiliated)
  await assert.rejects(
    () =>
      store.mutate("moderateJob", BOB, {
        job_id: "job-verafin-1",
        event: "approve",
      }),
    OrbAuthError,
  );
  await assert.rejects(
    () =>
      store.mutate("moderateJob", BOB, {
        job_id: "job-indie-1",
        event: "approve",
      }),
    OrbAuthError,
  );

  // Carol (Genesis admin) CAN approve Verafin's job, CANNOT moderate CoLab's
  const verafinApproved = (await store.mutate("moderateJob", CAROL, {
    job_id: "job-verafin-1",
    event: "approve",
  })) as HarbourJobRow;
  assert.equal(verafinApproved.job_status, "published");
  await assert.rejects(
    () =>
      store.mutate("moderateJob", CAROL, {
        job_id: "job-colab-1",
        event: "archive",
      }),
    OrbAuthError,
  );

  // Scoped audit logs: Alice sees TechNL/CoLab entries, NEVER Verafin or Indie
  const aliceAudit = store.queryAuditLog({ actorDid: ALICE });
  assert.ok(aliceAudit.some((r) => r.entity_id === "job-colab-1"));
  assert.ok(!aliceAudit.some((r) => r.entity_id === "job-verafin-1"));
  assert.ok(!aliceAudit.some((r) => r.entity_id === "job-indie-1"));

  // Random user sees zero audit entries
  assert.equal(store.queryAuditLog({ actorDid: RANDOM }).length, 0);

  // Superadmin sees everything
  const jackAudit = store.queryAuditLog({ actorDid: JACK });
  assert.ok(jackAudit.some((r) => r.entity_id === "job-colab-1"));
  assert.ok(jackAudit.some((r) => r.entity_id === "job-verafin-1"));
  assert.ok(jackAudit.some((r) => r.entity_id === "job-indie-1"));
});

test("HarbourJob state machine enforces terminal blocked state, lockedCols, and flood_mode containment", async () => {
  const store = await setupStore();
  await seedEcosystem(store);

  await store.mutate("upsertImportSource", JACK, {
    source_id: "src-colab-ashby",
    adapter: "ashby",
    org_id: "colab",
    config_json: JSON.stringify({ board: "colab" }),
    enabled: 1,
  });

  // First import under normal mode -> jobs are published
  const run1 = (await store.mutate("recordImportRun", JACK, {
    source_id: "src-colab-ashby",
    status: "ok",
    jobs: [
      { external_id: "ext-1", org_id: "colab", job_title: "Backend Engineer" },
      { external_id: "ext-2", org_id: "colab", job_title: "Spam Listing" },
    ],
  })) as {
    inserted: number;
    updated: number;
    skippedBlockedOrRejected: number;
  };
  assert.equal(run1.inserted, 2);
  assert.equal(run1.skippedBlockedOrRejected, 0);

  // Bob blocks the spam listing
  const spamJob = store
    .queryJobs({ orgSlug: "colab", status: "published" })
    .find((j) => j.job_title === "Spam Listing");
  assert.ok(spamJob);
  const blocked = (await store.mutate("moderateJob", BOB, {
    job_id: spamJob.job_id,
    event: "block",
  })) as HarbourJobRow;
  assert.equal(blocked.job_status, "blocked");

  // Terminal invariant: blocked cannot be resurrected by moderateJob
  await assert.rejects(
    () =>
      store.mutate("moderateJob", JACK, {
        job_id: spamJob.job_id,
        event: "approve",
      }),
    /Invalid HarbourJob transition/,
  );

  // Adversarial lockedCols invariant: even superadmin CANNOT resurrect blocked job via upsertJob
  await assert.rejects(
    () =>
      store.mutate("upsertJob", JACK, {
        job_id: spamJob.job_id,
        org_id: "colab",
        job_title: "Spam Listing",
        job_status: "published",
      }),
    OrbLockedColumnError,
  );

  // Alice flips TechNL partner flood_mode to paused
  await store.mutate("setPartnerPolicy", ALICE, {
    partner_org_id: "technl",
    flood_mode: "paused",
  });

  // Subsequent scraper run: blocked ext-2 is skipped (no resurrection), and new ext-3 is quarantined as pending
  const run2 = (await store.mutate("recordImportRun", JACK, {
    source_id: "src-colab-ashby",
    status: "ok",
    jobs: [
      { external_id: "ext-2", org_id: "colab", job_title: "Spam Listing" },
      {
        external_id: "ext-3",
        org_id: "colab",
        job_title: "Flooded Role",
      },
    ],
  })) as {
    inserted: number;
    updated: number;
    skippedBlockedOrRejected: number;
  };
  assert.equal(run2.skippedBlockedOrRejected, 1);
  assert.equal(run2.inserted, 1);

  const publishedJobs = store.queryJobs({
    affiliation: "technl",
    status: "published",
  });
  assert.equal(publishedJobs.length, 1);
  assert.equal(publishedJobs[0]?.job_title, "Backend Engineer");

  const pendingJobs = store.queryJobs({
    affiliation: "technl",
    status: "pending",
  });
  assert.equal(pendingJobs.length, 1);
  assert.equal(pendingJobs[0]?.job_title, "Flooded Role");
});

test("Uniform JSON API, RSS 2.0 feeds, and @harrhy/mcp share the same query layer", async () => {
  const store = await setupStore();
  await seedEcosystem(store);

  await store.mutate("upsertTag", JACK, {
    tag_slug: "rust",
    tag_label: "Rust",
  });
  await store.mutate("upsertJob", JACK, {
    job_id: "job-1",
    org_id: "colab",
    job_title: "Rust Platform Engineer",
    job_url: "https://colabsoftware.com/careers/rust",
    department: "Platform",
    workplace_type: "hybrid",
    job_status: "published",
  });
  await store.mutate("upsertJob", JACK, {
    job_id: "job-2",
    org_id: "colab",
    job_title: "Quarantined Pending Role",
    job_status: "pending",
  });
  await store.mutate("upsertJob", JACK, {
    job_id: "job-3",
    org_id: "verafin",
    job_title: "ML Scientist",
    job_status: "published",
  });
  await store.mutate("setEntityTags", JACK, {
    entityKind: "job",
    entityId: "job-1",
    tagSlugs: ["rust"],
  });
  await store.mutate("upsertEvent", JACK, {
    event_id: "ev-1",
    event_slug: "nl-rust-meetup",
    organizer_org_id: "colab",
    event_title: "NL Rust Meetup",
    event_location: "St. John's",
    starts_at: Date.now() + 86_400_000,
  });
  await store.mutate("upsertNewsItem", JACK, {
    news_id: "news-1",
    news_slug: "colab-series-c",
    org_id: "colab",
    news_title: "CoLab Announces Growth Milestone",
    news_kind: "announcement",
  });
  await store.mutate("upsertPerson", JACK, {
    person_id: "p-1",
    person_slug: "jack-harrhy",
    person_name: "Jack Harrhy",
  });
  await store.mutate("upsertProject", JACK, {
    project_id: "proj-1",
    project_slug: "silicon-harbour",
    project_name: "Silicon Harbour",
    org_id: "colab",
  });

  const router = createHarbourRouter(store);

  // Host target routing
  assert.deepEqual(
    resolveHostTarget(new URL("https://siliconharbour.dev/api/jobs")),
    { app: "harbour" },
  );
  assert.deepEqual(
    resolveHostTarget(new URL("http://siliconharbour.localhost:4200/mcp")),
    { app: "harbour" },
  );

  // JSON API: ?affiliation=technl and ?technl=true return identical active CoLab job (pending never leaks)
  const resAff = await router.fetch(
    new Request("https://siliconharbour.dev/api/jobs?affiliation=technl"),
  );
  assert.equal(resAff.status, 200);
  assert.equal(resAff.headers.get("Access-Control-Allow-Origin"), "*");
  const affBody = (await resAff.json()) as {
    count: number;
    items: Array<{ job_id: string; tags: string[] }>;
  };
  assert.equal(affBody.count, 1);
  assert.equal(affBody.items[0]?.job_id, "job-1");
  assert.deepEqual(affBody.items[0]?.tags, ["rust"]);

  const resAlias = await router.fetch(
    new Request("https://siliconharbour.dev/api/jobs?technl=true"),
  );
  const aliasBody = (await resAlias.json()) as {
    count: number;
    items: Array<{ job_id: string }>;
  };
  assert.equal(aliasBody.count, 1);
  assert.equal(aliasBody.items[0]?.job_id, "job-1");

  // Genesis affiliation works identically with zero special-casing
  const resGenesis = await router.fetch(
    new Request("https://siliconharbour.dev/api/jobs?affiliation=genesis"),
  );
  const genesisBody = (await resGenesis.json()) as {
    count: number;
    items: Array<{ job_id: string }>;
  };
  assert.equal(genesisBody.count, 1);
  assert.equal(genesisBody.items[0]?.job_id, "job-3");

  // Operations metadata matches Lean-generated count (22)
  const resOps = await router.fetch(
    new Request("https://siliconharbour.dev/api/operations"),
  );
  const opsBody = (await resOps.json()) as { count: number };
  assert.equal(opsBody.count, Object.keys(HARBOUR_OPERATIONS).length);
  assert.equal(opsBody.count, 22);

  // RSS 2.0 feeds
  const rssJobs = await router.fetch(
    new Request("https://siliconharbour.dev/rss/jobs.xml?affiliation=technl"),
  );
  assert.equal(rssJobs.status, 200);
  assert.ok(
    rssJobs.headers.get("Content-Type")?.includes("application/rss+xml"),
  );
  const rssXml = await rssJobs.text();
  assert.ok(
    rssXml.includes("<title>Rust Platform Engineer — CoLab Software</title>"),
  );
  assert.ok(!rssXml.includes("Quarantined Pending Role"));

  const rssEvents = await router.fetch(
    new Request("https://siliconharbour.dev/rss/events.xml?upcoming=true"),
  );
  assert.ok((await rssEvents.text()).includes("<title>NL Rust Meetup</title>"));

  const rssNews = await router.fetch(
    new Request("https://siliconharbour.dev/rss/news.xml"),
  );
  assert.ok(
    (await rssNews.text()).includes(
      "<title>CoLab Announces Growth Milestone</title>",
    ),
  );

  // @harrhy/mcp: tools/list and tools/call
  const mcpHeaders = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    "MCP-Protocol-Version": "2025-11-25",
  };
  const listRes = await router.fetch(
    new Request("https://siliconharbour.dev/mcp", {
      method: "POST",
      headers: mcpHeaders,
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    }),
  );
  assert.equal(listRes.status, 200);
  assert.equal(listRes.headers.get("Access-Control-Allow-Origin"), "*");
  const listText = await listRes.text();
  assert.ok(listText.includes("list_jobs"));
  assert.ok(listText.includes("list_organizations"));

  const callRes = await router.fetch(
    new Request("https://siliconharbour.dev/mcp", {
      method: "POST",
      headers: mcpHeaders,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "list_jobs", arguments: { affiliation: "technl" } },
      }),
    }),
  );
  assert.equal(callRes.status, 200);
  const callText = await callRes.text();
  assert.ok(callText.includes("Rust Platform Engineer"));
  assert.ok(!callText.includes("Quarantined Pending Role"));

  // JSON endpoint index moved to /api
  const apiIndexRes = await router.fetch(
    new Request("https://siliconharbour.dev/api"),
  );
  assert.equal(apiIndexRes.status, 200);
  assert.equal(apiIndexRes.headers.get("Access-Control-Allow-Origin"), "*");
  const apiIndexBody = (await apiIndexRes.json()) as {
    service: string;
    endpoints: { jobs: string; mcp: string };
  };
  assert.equal(apiIndexBody.service, "siliconharbour");
  assert.equal(apiIndexBody.endpoints.jobs, "/api/jobs");
  assert.equal(apiIndexBody.endpoints.mcp, "/mcp");
});

test("Public Silicon Harbour SSR HTML routes render harbourTheme views without leaking pending jobs", async () => {
  const store = await setupStore();
  await seedEcosystem(store);

  await store.mutate("upsertTag", JACK, {
    tag_slug: "rust",
    tag_label: "Rust",
  });
  await store.mutate("upsertJob", JACK, {
    job_id: "job-1",
    org_id: "colab",
    job_title: "Rust Platform Engineer",
    job_url: "https://colabsoftware.com/careers/rust",
    department: "Platform",
    workplace_type: "hybrid",
    job_status: "published",
  });
  await store.mutate("upsertJob", JACK, {
    job_id: "job-2",
    org_id: "colab",
    job_title: "Quarantined Pending Role",
    job_status: "pending",
  });
  await store.mutate("upsertJob", JACK, {
    job_id: "job-3",
    org_id: "verafin",
    job_title: "ML Scientist",
    job_status: "published",
  });
  await store.mutate("setEntityTags", JACK, {
    entityKind: "job",
    entityId: "job-1",
    tagSlugs: ["rust"],
  });
  await store.mutate("upsertEvent", JACK, {
    event_id: "ev-1",
    event_slug: "nl-rust-meetup",
    organizer_org_id: "colab",
    event_title: "NL Rust Meetup",
    event_location: "St. John's",
    event_url: "https://siliconharbour.dev/events/nl-rust-meetup",
    starts_at: Date.now() + 86_400_000,
  });
  await store.mutate("upsertNewsItem", JACK, {
    news_id: "news-1",
    news_slug: "colab-series-c",
    org_id: "colab",
    news_title: "CoLab Announces Growth Milestone",
    news_kind: "announcement",
    news_url: "https://colabsoftware.com/news/growth",
  });
  await store.mutate("upsertPerson", JACK, {
    person_id: "p-1",
    person_slug: "jack-harrhy",
    person_name: "Jack Harrhy",
    person_bio: "Software engineer in St. John's",
  });
  await store.mutate("upsertProject", JACK, {
    project_id: "proj-1",
    project_slug: "silicon-harbour",
    project_name: "Silicon Harbour",
    project_description: "Open NL tech directory",
    org_id: "colab",
  });

  const router = createHarbourRouter(store);

  // Home page (/)
  const homeRes = await router.fetch(
    new Request("https://siliconharbour.dev/"),
  );
  assert.equal(homeRes.status, 200);
  assert.equal(homeRes.headers.get("Content-Type"), "text/html; charset=utf-8");
  const homeHtml = await homeRes.text();
  assert.ok(homeHtml.startsWith("<!doctype html>"));
  assert.ok(homeHtml.includes("Silicon Harbour"));
  assert.ok(homeHtml.includes("Rust Platform Engineer"));
  assert.ok(homeHtml.includes("NL Rust Meetup"));
  assert.ok(homeHtml.includes("CoLab Announces Growth Milestone"));
  assert.ok(homeHtml.includes("/rss/jobs.xml"));
  assert.ok(homeHtml.includes("/mcp"));
  assert.ok(!homeHtml.includes("Quarantined Pending Role"));

  // Jobs page filtered by partner affiliation (/jobs?affiliation=technl)
  const jobsRes = await router.fetch(
    new Request("https://siliconharbour.dev/jobs?affiliation=technl"),
  );
  assert.equal(jobsRes.status, 200);
  assert.equal(jobsRes.headers.get("Content-Type"), "text/html; charset=utf-8");
  const jobsHtml = await jobsRes.text();
  assert.ok(jobsHtml.includes("Rust Platform Engineer"));
  assert.ok(jobsHtml.includes("CoLab Software"));
  assert.ok(jobsHtml.includes("TechNL"));
  assert.ok(jobsHtml.includes("Genesis"));
  assert.ok(jobsHtml.includes("/rss/jobs.xml?affiliation=technl"));
  assert.ok(!jobsHtml.includes("ML Scientist"));
  assert.ok(!jobsHtml.includes("Quarantined Pending Role"));

  // Events page (/events)
  const eventsRes = await router.fetch(
    new Request("https://siliconharbour.dev/events?upcoming=true"),
  );
  assert.equal(eventsRes.status, 200);
  assert.equal(
    eventsRes.headers.get("Content-Type"),
    "text/html; charset=utf-8",
  );
  const eventsHtml = await eventsRes.text();
  assert.ok(eventsHtml.includes("NL Rust Meetup"));
  assert.ok(eventsHtml.includes("St. John"));
  assert.ok(eventsHtml.includes("/rss/events.xml"));

  // Directory page (/directory)
  const dirRes = await router.fetch(
    new Request("https://siliconharbour.dev/directory?kind=company"),
  );
  assert.equal(dirRes.status, 200);
  assert.equal(dirRes.headers.get("Content-Type"), "text/html; charset=utf-8");
  const dirHtml = await dirRes.text();
  assert.ok(dirHtml.includes("CoLab Software"));
  assert.ok(dirHtml.includes("Jack Harrhy"));
  assert.ok(dirHtml.includes("Silicon Harbour"));
  assert.ok(dirHtml.includes("TechNL"));
  assert.ok(dirHtml.includes("Genesis"));

  // News page (/news)
  const newsRes = await router.fetch(
    new Request("https://siliconharbour.dev/news"),
  );
  assert.equal(newsRes.status, 200);
  assert.equal(newsRes.headers.get("Content-Type"), "text/html; charset=utf-8");
  const newsHtml = await newsRes.text();
  assert.ok(newsHtml.includes("CoLab Announces Growth Milestone"));
  assert.ok(newsHtml.includes("announcement"));
  assert.ok(newsHtml.includes("/rss/news.xml"));
});

function postForm(
  router: ReturnType<typeof createHarbourRouter>,
  fields: Record<string, string>,
) {
  const body = new URLSearchParams(fields);
  return router.fetch(
    new Request("https://siliconharbour.dev/manage/action", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    }),
  );
}

test("Silicon Harbour /manage workbench enforces auth bounce, ReBAC tab tightening, and scoped POST actions", async () => {
  const store = await setupStore();
  await seedEcosystem(store);

  await store.mutate("upsertJob", JACK, {
    job_id: "job-colab-pending",
    org_id: "colab",
    job_title: "CoLab Pending Systems Role",
    job_status: "pending",
  });
  await store.mutate("upsertJob", JACK, {
    job_id: "job-verafin-pending",
    org_id: "verafin",
    job_title: "Verafin Detection Role",
    job_status: "pending",
  });

  // Verify getActorCapabilities directly
  const jackCaps = store.getActorCapabilities(JACK);
  assert.equal(jackCaps.isSuperadmin, true);
  assert.equal(jackCaps.managedOrgIds.length, 5);

  const aliceCaps = store.getActorCapabilities(ALICE);
  assert.equal(aliceCaps.isSuperadmin, false);
  assert.deepEqual(aliceCaps.adminOrgIds, ["technl"]);
  assert.ok(aliceCaps.managedOrgIds.includes("technl"));
  assert.ok(aliceCaps.managedOrgIds.includes("colab"));
  assert.ok(!aliceCaps.managedOrgIds.includes("verafin"));
  assert.ok(!aliceCaps.managedOrgIds.includes("genesis"));

  const bobCaps = store.getActorCapabilities(BOB);
  assert.equal(bobCaps.isSuperadmin, false);
  assert.deepEqual(bobCaps.adminOrgIds, []);
  assert.ok(bobCaps.managedOrgIds.includes("technl"));
  assert.ok(bobCaps.managedOrgIds.includes("colab"));
  assert.ok(!bobCaps.managedOrgIds.includes("verafin"));

  const randomCaps = store.getActorCapabilities(RANDOM);
  assert.equal(randomCaps.isSuperadmin, false);
  assert.deepEqual(randomCaps.managedOrgIds, []);

  function makeRouter(actorDid: string | null, handle?: string) {
    return createHarbourRouter(store, {
      getSession: async () =>
        actorDid
          ? {
              did: actorDid,
              handle: handle ?? actorDid,
              pdsUrl: "https://pds.harrhy.xyz",
              accessJwt: "test-access-jwt",
              refreshJwt: "test-refresh-jwt",
              isLocal: true,
            }
          : null,
      getSessionSecret: () => "test-secret",
      getAuthOrigin: () => "https://auth.harrhy.xyz",
    });
  }

  // 1. Unauthenticated GET /manage redirects 303 to auth.harrhy.xyz/bounce
  const unauthRouter = makeRouter(null);
  const unauthRes = await unauthRouter.fetch(
    new Request("https://siliconharbour.dev/manage?tab=jobs"),
  );
  assert.equal(unauthRes.status, 303);
  const bounceLoc = unauthRes.headers.get("Location") ?? "";
  assert.ok(bounceLoc.startsWith("https://auth.harrhy.xyz/bounce?next="));
  assert.ok(
    bounceLoc.includes(
      encodeURIComponent("https://siliconharbour.dev/manage?tab=jobs"),
    ),
  );

  // 2. Unauthorized random DID gets 403 HTML on GET /manage
  const randomRouter = makeRouter(RANDOM, "random.bsky.social");
  const randomRes = await randomRouter.fetch(
    new Request("https://siliconharbour.dev/manage"),
  );
  assert.equal(randomRes.status, 403);
  const randomHtml = await randomRes.text();
  assert.ok(randomHtml.includes("Forbidden"));

  // 3. Superadmin (Jack) sees all 7 tabs and can perform mutations via POST /manage/action
  const jackRouter = makeRouter(JACK, "jack.harrhy.xyz");
  const jackRes = await jackRouter.fetch(
    new Request("https://siliconharbour.dev/manage"),
  );
  assert.equal(jackRes.status, 200);
  const jackHtml = await jackRes.text();
  assert.ok(jackHtml.includes("Superadmin"));
  for (const tab of [
    "jobs",
    "orgs",
    "events",
    "news",
    "imports",
    "partners",
    "audit",
  ]) {
    assert.ok(
      jackHtml.includes(`/manage?tab=${tab}`),
      `Expected superadmin to see tab ${tab}`,
    );
  }
  assert.ok(jackHtml.includes("CoLab Pending Systems Role"));
  assert.ok(jackHtml.includes("Verafin Detection Role"));

  // Superadmin creates a new org via POST /manage/action
  const createOrgRes = await postForm(jackRouter, {
    op: "upsertOrganization",
    tab: "orgs",
    org_id: "mysa",
    org_slug: "mysa",
    org_name: "Mysa Smart Thermostats",
    org_kind: "company",
  });
  assert.equal(createOrgRes.status, 303);
  assert.ok((createOrgRes.headers.get("Location") ?? "").includes("tab=orgs"));

  // Superadmin links Mysa -> TechNL affiliation via POST /manage/action
  const affRes = await postForm(jackRouter, {
    op: "setAffiliation",
    tab: "orgs",
    org_id: "mysa",
    parent_org_id: "technl",
    affiliation_kind: "member",
  });
  assert.equal(affRes.status, 303);

  // Superadmin flips Genesis flood_mode to throttle via POST /manage/action
  const jackFloodRes = await postForm(jackRouter, {
    op: "setPartnerPolicy",
    tab: "partners",
    partner_org_id: "genesis",
    flood_mode: "throttle",
  });
  assert.equal(jackFloodRes.status, 303);

  // Superadmin grants a partner role via POST /manage/action
  const jackGrantRes = await postForm(jackRouter, {
    op: "grantRole",
    tab: "partners",
    org_id: "genesis",
    relation: "moderator",
    subject_did: "did:plc:dave-genesis-mod",
  });
  assert.equal(jackGrantRes.status, 303);

  // Superadmin invalid state-machine transition (pending -> reopen) returns 400
  const invalidTransitionRes = await postForm(jackRouter, {
    op: "moderateJob",
    tab: "jobs",
    job_id: "job-verafin-pending",
    event: "reopen",
  });
  assert.equal(invalidTransitionRes.status, 400);

  // 4. TechNL moderator (Bob) sees tightened UI (only CoLab jobs, only jobs + audit tabs)
  const bobRouter = makeRouter(BOB, "bob.technl.ca");
  const bobRes = await bobRouter.fetch(
    new Request("https://siliconharbour.dev/manage"),
  );
  assert.equal(bobRes.status, 200);
  const bobHtml = await bobRes.text();
  assert.ok(bobHtml.includes("Partner Moderator"));
  assert.ok(bobHtml.includes("/manage?tab=jobs"));
  assert.ok(bobHtml.includes("/manage?tab=audit"));
  assert.ok(!bobHtml.includes("/manage?tab=events"));
  assert.ok(!bobHtml.includes("/manage?tab=news"));
  assert.ok(!bobHtml.includes("/manage?tab=imports"));
  assert.ok(!bobHtml.includes("/manage?tab=partners"));
  assert.ok(bobHtml.includes("CoLab Pending Systems Role"));
  assert.ok(!bobHtml.includes("Verafin Detection Role"));

  // Bob approves CoLab job via POST /manage/action
  const bobApproveRes = await postForm(bobRouter, {
    op: "moderateJob",
    tab: "jobs",
    job_id: "job-colab-pending",
    event: "approve",
  });
  assert.equal(bobApproveRes.status, 303);
  const publishedColab = store
    .queryJobs({ orgSlug: "colab", status: "published" })
    .find((j) => j.job_id === "job-colab-pending");
  assert.ok(publishedColab);

  // Bob gets 403 attempting to moderate Verafin (Genesis) or create an org
  const bobVerafinRes = await postForm(bobRouter, {
    op: "moderateJob",
    tab: "jobs",
    job_id: "job-verafin-pending",
    event: "approve",
  });
  assert.equal(bobVerafinRes.status, 403);

  const bobCreateOrgRes = await postForm(bobRouter, {
    op: "upsertOrganization",
    tab: "orgs",
    org_slug: "sneaky-org",
    org_name: "Sneaky Org",
    org_kind: "company",
  });
  assert.equal(bobCreateOrgRes.status, 403);

  // 5. TechNL admin (Alice) flips TechNL flood_mode to paused and grants a moderator,
  //    and gets 403 trying to flip Genesis flood_mode
  const aliceRouter = makeRouter(ALICE, "alice.technl.ca");
  const alicePartnersRes = await aliceRouter.fetch(
    new Request("https://siliconharbour.dev/manage?tab=partners"),
  );
  assert.equal(alicePartnersRes.status, 200);
  const alicePartnersHtml = await alicePartnersRes.text();
  assert.ok(alicePartnersHtml.includes("TechNL"));
  assert.ok(!alicePartnersHtml.includes("/manage?tab=imports"));
  assert.ok(!alicePartnersHtml.includes("/manage?tab=events"));

  const alicePauseRes = await postForm(aliceRouter, {
    op: "setPartnerPolicy",
    tab: "partners",
    partner_org_id: "technl",
    flood_mode: "paused",
  });
  assert.equal(alicePauseRes.status, 303);
  const policies = store.queryPartnerPolicies();
  assert.equal(
    policies.find((p) => p.partner_org_id === "technl")?.flood_mode,
    "paused",
  );

  const aliceDelegateRes = await postForm(aliceRouter, {
    op: "grantRole",
    tab: "partners",
    org_id: "technl",
    relation: "moderator",
    subject_did: "did:plc:eve-technl-mod",
  });
  assert.equal(aliceDelegateRes.status, 303);
  assert.ok(
    store
      .getActorCapabilities("did:plc:eve-technl-mod")
      .managedOrgIds.includes("colab"),
  );

  const aliceGenesisRes = await postForm(aliceRouter, {
    op: "setPartnerPolicy",
    tab: "partners",
    partner_org_id: "genesis",
    flood_mode: "paused",
  });
  assert.equal(aliceGenesisRes.status, 403);
});
