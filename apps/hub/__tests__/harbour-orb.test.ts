import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import {
  createNodeSqlStorage,
  createOrbDrizzle,
  OrbAuthError,
  syncDrizzleSchema,
} from "@harrhy/orbit";
import { resolveHostTarget } from "../src/env.ts";
import { HARBOUR_OPERATIONS } from "../src/orbs/harbour-ops.gen.ts";
import {
  createHarbourStore,
  harbourOrbSchema,
} from "../src/orbs/harbour-store.ts";
import { createHarbourRouter } from "../src/routers/harbour.ts";

const JACK = "did:plc:jack";
const ALICE = "did:plc:alice-technl-admin";
const BOB = "did:plc:bob-technl-mod";
const CAROL = "did:plc:carol-genesis-admin";
const RANDOM = "did:plc:random-user";

function setupStore() {
  const raw = new DatabaseSync(":memory:");
  const sql = createNodeSqlStorage(raw);
  syncDrizzleSchema(sql, harbourOrbSchema);
  const db = createOrbDrizzle(sql, harbourOrbSchema);
  return createHarbourStore(db, { bootstrapSuperadminDids: [JACK] });
}

function seedEcosystem(store: ReturnType<typeof createHarbourStore>) {
  store.upsertOrganization(JACK, {
    org_id: "technl",
    org_slug: "technl",
    org_name: "TechNL",
    org_kind: "partner",
    org_website: "https://technl.ca",
  });
  store.upsertOrganization(JACK, {
    org_id: "genesis",
    org_slug: "genesis",
    org_name: "Genesis",
    org_kind: "partner",
    org_website: "https://genesiscentre.ca",
  });
  store.upsertOrganization(JACK, {
    org_id: "colab",
    org_slug: "colab",
    org_name: "CoLab Software",
    org_kind: "company",
    org_website: "https://colabsoftware.com",
  });
  store.upsertOrganization(JACK, {
    org_id: "verafin",
    org_slug: "verafin",
    org_name: "Verafin",
    org_kind: "company",
  });
  store.upsertOrganization(JACK, {
    org_id: "indie",
    org_slug: "indie",
    org_name: "Indie Studio NL",
    org_kind: "company",
  });

  // CoLab is affiliated with TechNL; Verafin with Genesis; Indie has no partner.
  store.setAffiliation(JACK, {
    org_id: "colab",
    parent_org_id: "technl",
    affiliation_kind: "member",
  });
  store.setAffiliation(JACK, {
    org_id: "verafin",
    parent_org_id: "genesis",
    affiliation_kind: "alumni",
  });

  // Jack grants Alice TechNL org#admin and Carol Genesis org#admin
  store.grantRole(JACK, {
    org_id: "technl",
    relation: "admin",
    subject_did: ALICE,
  });
  store.grantRole(JACK, {
    org_id: "genesis",
    relation: "admin",
    subject_did: CAROL,
  });

  // Alice delegates Bob as TechNL org#moderator
  store.grantRole(ALICE, {
    org_id: "technl",
    relation: "moderator",
    subject_did: BOB,
  });
}

test("HarbourOrb enforces Lean-proven Zanzibar delegation, scoping, and audit isolation", () => {
  const store = setupStore();
  seedEcosystem(store);

  // Moderator cannot escalate or delegate
  assert.throws(
    () =>
      store.grantRole(BOB, {
        org_id: "technl",
        relation: "moderator",
        subject_did: RANDOM,
      }),
    OrbAuthError,
  );
  // Org admin cannot grant org#admin (only superadmin can)
  assert.throws(
    () =>
      store.grantRole(ALICE, {
        org_id: "technl",
        relation: "admin",
        subject_did: BOB,
      }),
    OrbAuthError,
  );

  // Jobs across CoLab (TechNL), Verafin (Genesis), and Indie (unaffiliated)
  store.upsertJob(JACK, {
    job_id: "job-colab-1",
    org_id: "colab",
    job_title: "Staff Rust Engineer",
    job_status: "pending",
  });
  store.upsertJob(JACK, {
    job_id: "job-verafin-1",
    org_id: "verafin",
    job_title: "Detection Engineer",
    job_status: "pending",
  });
  store.upsertJob(JACK, {
    job_id: "job-indie-1",
    org_id: "indie",
    job_title: "Gameplay Engineer",
    job_status: "pending",
  });

  // Bob (TechNL moderator) CAN approve CoLab's job
  const approved = store.moderateJob(BOB, {
    job_id: "job-colab-1",
    event: "approve",
  });
  assert.equal(approved.job_status, "published");

  // Bob CANNOT moderate Verafin (Genesis) or Indie (unaffiliated)
  assert.throws(
    () =>
      store.moderateJob(BOB, {
        job_id: "job-verafin-1",
        event: "approve",
      }),
    OrbAuthError,
  );
  assert.throws(
    () =>
      store.moderateJob(BOB, {
        job_id: "job-indie-1",
        event: "approve",
      }),
    OrbAuthError,
  );

  // Carol (Genesis admin) CAN approve Verafin's job, CANNOT moderate CoLab's
  const verafinApproved = store.moderateJob(CAROL, {
    job_id: "job-verafin-1",
    event: "approve",
  });
  assert.equal(verafinApproved.job_status, "published");
  assert.throws(
    () =>
      store.moderateJob(CAROL, {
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

test("HarbourJob state machine enforces terminal blocked state and flood_mode containment", () => {
  const store = setupStore();
  seedEcosystem(store);

  store.upsertImportSource(JACK, {
    source_id: "src-colab-ashby",
    adapter: "ashby",
    org_id: "colab",
    config_json: JSON.stringify({ board: "colab" }),
    enabled: 1,
  });

  // First import under normal mode -> jobs are published
  const run1 = store.recordImportRun(JACK, {
    source_id: "src-colab-ashby",
    status: "ok",
    jobs: [
      { external_id: "ext-1", org_id: "colab", job_title: "Backend Engineer" },
      { external_id: "ext-2", org_id: "colab", job_title: "Spam Listing" },
    ],
  });
  assert.equal(run1.inserted, 2);
  assert.equal(run1.skippedBlockedOrRejected, 0);

  // Bob blocks the spam listing
  const spamJob = store
    .queryJobs({ orgSlug: "colab", status: "published" })
    .find((j) => j.job_title === "Spam Listing");
  assert.ok(spamJob);
  const blocked = store.moderateJob(BOB, {
    job_id: spamJob.job_id,
    event: "block",
  });
  assert.equal(blocked.job_status, "blocked");

  // Terminal invariant: blocked cannot be resurrected by moderateJob
  assert.throws(
    () =>
      store.moderateJob(JACK, {
        job_id: spamJob.job_id,
        event: "approve",
      }),
    /Invalid HarbourJob transition/,
  );

  // Alice flips TechNL partner flood_mode to paused
  store.setPartnerPolicy(ALICE, {
    partner_org_id: "technl",
    flood_mode: "paused",
  });

  // Subsequent scraper run: blocked ext-2 is skipped (no resurrection), and new ext-3 is quarantined as pending
  const run2 = store.recordImportRun(JACK, {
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
  });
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
  const store = setupStore();
  seedEcosystem(store);

  store.upsertTag(JACK, { tag_slug: "rust", tag_label: "Rust" });
  store.upsertJob(JACK, {
    job_id: "job-1",
    org_id: "colab",
    job_title: "Rust Platform Engineer",
    job_url: "https://colabsoftware.com/careers/rust",
    department: "Platform",
    workplace_type: "hybrid",
    job_status: "published",
  });
  store.upsertJob(JACK, {
    job_id: "job-2",
    org_id: "colab",
    job_title: "Quarantined Pending Role",
    job_status: "pending",
  });
  store.upsertJob(JACK, {
    job_id: "job-3",
    org_id: "verafin",
    job_title: "ML Scientist",
    job_status: "published",
  });
  store.setEntityTags(JACK, {
    entityKind: "job",
    entityId: "job-1",
    tagSlugs: ["rust"],
  });
  store.upsertEvent(JACK, {
    event_id: "ev-1",
    event_slug: "nl-rust-meetup",
    organizer_org_id: "colab",
    event_title: "NL Rust Meetup",
    event_location: "St. John's",
    starts_at: Date.now() + 86_400_000,
  });
  store.upsertNewsItem(JACK, {
    news_id: "news-1",
    news_slug: "colab-series-c",
    org_id: "colab",
    news_title: "CoLab Announces Growth Milestone",
    news_kind: "announcement",
  });
  store.upsertPerson(JACK, {
    person_id: "p-1",
    person_slug: "jack-harrhy",
    person_name: "Jack Harrhy",
  });
  store.upsertProject(JACK, {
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
  const store = setupStore();
  seedEcosystem(store);

  store.upsertTag(JACK, { tag_slug: "rust", tag_label: "Rust" });
  store.upsertJob(JACK, {
    job_id: "job-1",
    org_id: "colab",
    job_title: "Rust Platform Engineer",
    job_url: "https://colabsoftware.com/careers/rust",
    department: "Platform",
    workplace_type: "hybrid",
    job_status: "published",
  });
  store.upsertJob(JACK, {
    job_id: "job-2",
    org_id: "colab",
    job_title: "Quarantined Pending Role",
    job_status: "pending",
  });
  store.upsertJob(JACK, {
    job_id: "job-3",
    org_id: "verafin",
    job_title: "ML Scientist",
    job_status: "published",
  });
  store.setEntityTags(JACK, {
    entityKind: "job",
    entityId: "job-1",
    tagSlugs: ["rust"],
  });
  store.upsertEvent(JACK, {
    event_id: "ev-1",
    event_slug: "nl-rust-meetup",
    organizer_org_id: "colab",
    event_title: "NL Rust Meetup",
    event_location: "St. John's",
    event_url: "https://siliconharbour.dev/events/nl-rust-meetup",
    starts_at: Date.now() + 86_400_000,
  });
  store.upsertNewsItem(JACK, {
    news_id: "news-1",
    news_slug: "colab-series-c",
    org_id: "colab",
    news_title: "CoLab Announces Growth Milestone",
    news_kind: "announcement",
    news_url: "https://colabsoftware.com/news/growth",
  });
  store.upsertPerson(JACK, {
    person_id: "p-1",
    person_slug: "jack-harrhy",
    person_name: "Jack Harrhy",
    person_bio: "Software engineer in St. John's",
  });
  store.upsertProject(JACK, {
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
