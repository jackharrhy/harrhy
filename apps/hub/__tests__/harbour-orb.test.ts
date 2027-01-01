import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import {
  createNodeSqlStorage,
  OrbAuthError,
  OrbLockedColumnError,
} from "@harrhy/orbit";
import { resolveHostTarget } from "../src/host-routing.ts";
import { HARBOUR_OPERATIONS } from "../src/orbs/harbour-ops.gen.ts";
import {
  createHarbourStore,
  type HarbourJobRow,
  type HarbourStore,
} from "../src/orbs/harbour/store/index.ts";
import { createHarbourRouter } from "../src/routers/harbour/index.ts";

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
  await store.mutate("upsertEntity", JACK, {
    entity_id: "technl",
    entity_slug: "technl",
    entity_name: "TechNL",
    entity_kind: "company",
    entity_website: "https://technl.ca",
  });
  await store.mutate("upsertEntity", JACK, {
    entity_id: "genesis",
    entity_slug: "genesis",
    entity_name: "Genesis",
    entity_kind: "company",
    entity_website: "https://genesiscentre.ca",
  });
  await store.mutate("upsertEntity", JACK, {
    entity_id: "colab",
    entity_slug: "colab",
    entity_name: "CoLab Software",
    entity_kind: "company",
    entity_website: "https://colabsoftware.com",
  });
  await store.mutate("upsertEntity", JACK, {
    entity_id: "verafin",
    entity_slug: "verafin",
    entity_name: "Verafin",
    entity_kind: "company",
  });
  await store.mutate("upsertEntity", JACK, {
    entity_id: "indie",
    entity_slug: "indie",
    entity_name: "Indie Studio NL",
    entity_kind: "company",
  });

  // CoLab is affiliated with TechNL; Verafin with Genesis; Indie has no partner.
  await store.mutate("setEntityRelation", JACK, {
    entity_id: "colab",
    related_entity_id: "technl",
    relation_kind: "member",
  });
  await store.mutate("setEntityRelation", JACK, {
    entity_id: "verafin",
    related_entity_id: "genesis",
    relation_kind: "alumni",
  });

  // Jack grants Alice TechNL entity#admin and Carol Genesis entity#admin
  await store.mutate("grantRole", JACK, {
    entity_id: "technl",
    relation: "admin",
    subject_did: ALICE,
  });
  await store.mutate("grantRole", JACK, {
    entity_id: "genesis",
    relation: "admin",
    subject_did: CAROL,
  });

  // Alice delegates Bob as TechNL entity#moderator
  await store.mutate("grantRole", ALICE, {
    entity_id: "technl",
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
        entity_id: "technl",
        relation: "moderator",
        subject_did: RANDOM,
      }),
    OrbAuthError,
  );
  // Entity admin cannot grant entity#admin (only superadmin can)
  await assert.rejects(
    () =>
      store.mutate("grantRole", ALICE, {
        entity_id: "technl",
        relation: "admin",
        subject_did: BOB,
      }),
    OrbAuthError,
  );

  // Jobs across CoLab (TechNL), Verafin (Genesis), and Indie (unaffiliated)
  await store.mutate("upsertJob", JACK, {
    job_id: "job-colab-1",
    entity_id: "colab",
    job_title: "Staff Rust Engineer",
    job_status: "pending",
  });
  await store.mutate("upsertJob", JACK, {
    job_id: "job-verafin-1",
    entity_id: "verafin",
    job_title: "Detection Engineer",
    job_status: "pending",
  });
  await store.mutate("upsertJob", JACK, {
    job_id: "job-indie-1",
    entity_id: "indie",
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

test("HarbourJob state machine enforces terminal blocked state, lockedCols, and scraper no-resurrection", async () => {
  const store = await setupStore();
  await seedEcosystem(store);

  await store.mutate("upsertImportSource", JACK, {
    source_id: "src-colab-ashby",
    adapter: "ashby",
    entity_id: "colab",
    config_json: JSON.stringify({ board: "colab" }),
    enabled: 1,
  });

  // First import -> scraped jobs always enter pending (never auto-published)
  const run1 = (await store.mutate("recordImportRun", JACK, {
    source_id: "src-colab-ashby",
    status: "ok",
    jobs: [
      {
        external_id: "ext-1",
        entity_id: "colab",
        job_title: "Backend Engineer",
      },
      { external_id: "ext-2", entity_id: "colab", job_title: "Spam Listing" },
    ],
  })) as {
    inserted: number;
    updated: number;
    skippedBlockedOrRejected: number;
  };
  assert.equal(run1.inserted, 2);
  assert.equal(run1.skippedBlockedOrRejected, 0);

  // Bob blocks the pending spam listing
  const spamJob = store
    .queryJobs({ entitySlug: "colab", status: "pending" })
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
        entity_id: "colab",
        job_title: "Spam Listing",
        job_status: "published",
      }),
    OrbLockedColumnError,
  );

  // Subsequent scraper run: blocked ext-2 is skipped (no resurrection), and new ext-3 enters pending
  const run2 = (await store.mutate("recordImportRun", JACK, {
    source_id: "src-colab-ashby",
    status: "ok",
    jobs: [
      { external_id: "ext-2", entity_id: "colab", job_title: "Spam Listing" },
      {
        external_id: "ext-3",
        entity_id: "colab",
        job_title: "New Scraped Role",
      },
    ],
  })) as {
    inserted: number;
    updated: number;
    skippedBlockedOrRejected: number;
  };
  assert.equal(run2.skippedBlockedOrRejected, 1);
  assert.equal(run2.inserted, 1);

  const pendingJobs = store.queryJobs({
    affiliation: "technl",
    status: "pending",
  });
  assert.equal(pendingJobs.length, 2);
  assert.ok(pendingJobs.some((j) => j.job_title === "Backend Engineer"));
  assert.ok(pendingJobs.some((j) => j.job_title === "New Scraped Role"));
  assert.ok(!pendingJobs.some((j) => j.job_title === "Spam Listing"));
  assert.equal(
    store.queryJobs({ affiliation: "technl", status: "published" }).length,
    0,
  );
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
    entity_id: "colab",
    job_title: "Rust Platform Engineer",
    job_url: "https://colabsoftware.com/careers/rust",
    department: "Platform",
    workplace_type: "hybrid",
    job_status: "published",
  });
  await store.mutate("upsertJob", JACK, {
    job_id: "job-2",
    entity_id: "colab",
    job_title: "Quarantined Pending Role",
    job_status: "pending",
  });
  await store.mutate("upsertJob", JACK, {
    job_id: "job-3",
    entity_id: "verafin",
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
    organizer_entity_id: "colab",
    event_title: "NL Rust Meetup",
    event_location: "St. John's",
    starts_at: Date.now() + 86_400_000,
  });
  await store.mutate("upsertNewsItem", JACK, {
    news_id: "news-1",
    news_slug: "colab-series-c",
    entity_id: "colab",
    news_title: "CoLab Announces Growth Milestone",
    news_kind: "announcement",
  });
  await store.mutate("upsertEntity", JACK, {
    entity_id: "p-1",
    entity_slug: "jack-harrhy",
    entity_name: "Jack Harrhy",
    entity_kind: "person",
  });
  await store.mutate("upsertEntity", JACK, {
    entity_id: "proj-1",
    entity_slug: "silicon-harbour",
    entity_name: "Silicon Harbour",
    entity_kind: "project",
  });
  await store.mutate("setEntityRelation", JACK, {
    entity_id: "proj-1",
    related_entity_id: "colab",
    relation_kind: "built_by",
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

  // Operations metadata matches Lean-generated count (19)
  const resOps = await router.fetch(
    new Request("https://siliconharbour.dev/api/operations"),
  );
  const opsBody = (await resOps.json()) as { count: number };
  assert.equal(opsBody.count, Object.keys(HARBOUR_OPERATIONS).length);
  assert.equal(opsBody.count, 19);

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
    rssXml.includes("<title>Rust Platform Engineer - CoLab Software</title>"),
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

  // Code Mode 3.0 MCP: tools/list, search, and execute (shared with api.harrhy.xyz/mcp)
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
  assert.ok(listText.includes('"search"'));
  assert.ok(listText.includes('"execute"'));

  const callRes = await router.fetch(
    new Request("https://siliconharbour.dev/mcp", {
      method: "POST",
      headers: mcpHeaders,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "execute",
          arguments: {
            code: 'return await orbs.harbour.listJobs({ affiliation: "technl" });',
          },
        },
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

test("Public Silicon Harbour SSR HTML routes render harbourTheme views without leaking pending jobs", async (t) => {
  // The calendar assertion needs both the event ten days ago and tomorrow's listing in the same month.
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 5, 15, 15) });
  const store = await setupStore();
  await seedEcosystem(store);

  await store.mutate("upsertTag", JACK, {
    tag_slug: "rust",
    tag_label: "Rust",
  });
  await store.mutate("upsertJob", JACK, {
    job_id: "job-1",
    entity_id: "colab",
    job_title: "Rust Platform Engineer",
    job_url: "https://colabsoftware.com/careers/rust",
    department: "Platform",
    workplace_type: "hybrid",
    job_status: "published",
  });
  await store.mutate("upsertJob", JACK, {
    job_id: "job-2",
    entity_id: "colab",
    job_title: "Quarantined Pending Role",
    job_status: "pending",
  });
  await store.mutate("upsertJob", JACK, {
    job_id: "job-3",
    entity_id: "verafin",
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
    organizer_entity_id: "colab",
    event_title: "NL Rust Meetup",
    event_description: "Systems talk hosted with [[CoLab Software]].",
    event_location: "St. John's",
    event_url: "https://siliconharbour.dev/events/nl-rust-meetup",
    starts_at: Date.now() + 86_400_000,
    ends_at: Date.now() + 2 * 86_400_000,
  });
  await store.mutate("upsertEvent", JACK, {
    event_id: "ev-past",
    event_slug: "legacy-demo-night",
    organizer_entity_id: "verafin",
    event_title: "Legacy Demo Night",
    event_location: "Downtown St. John's",
    starts_at: Date.now() - 10 * 86_400_000,
  });
  await store.mutate("upsertEvent", JACK, {
    event_id: "ev-rec",
    event_slug: "cts-weekly",
    event_title: "CTS Weekly Meetup",
    event_description: "We meet Thursdays from 7:00 to 10:00 PM.",
    recurrence_rule: "FREQ=WEEKLY;BYDAY=TH",
    starts_at: Date.now() - 30 * 86_400_000,
  });
  await store.mutate("upsertNewsItem", JACK, {
    news_id: "news-1",
    news_slug: "colab-series-c",
    entity_id: "colab",
    news_title: "CoLab Announces Growth Milestone",
    news_excerpt: "Major expansion for St. John's engineering team.",
    news_kind: "announcement",
    news_url: "https://colabsoftware.com/news/growth",
  });
  await store.mutate("upsertEntity", JACK, {
    entity_id: "p-1",
    entity_slug: "jack-harrhy",
    entity_name: "Jack Harrhy",
    entity_kind: "person",
    entity_description: "[[{Staff Engineer} at {CoLab Software}]]",
  });
  await store.mutate("upsertEntity", JACK, {
    entity_id: "proj-1",
    entity_slug: "silicon-harbour",
    entity_name: "Silicon Harbour",
    entity_kind: "project",
    entity_description: "Open NL tech directory",
  });
  await store.mutate("setEntityRelation", JACK, {
    entity_id: "proj-1",
    related_entity_id: "colab",
    relation_kind: "built_by",
  });
  await store.mutate("upsertEntity", JACK, {
    entity_id: "tech-rust",
    entity_slug: "rust",
    entity_name: "Rust",
    entity_kind: "technology",
    entity_website: "https://www.rust-lang.org",
  });
  await store.mutate("setEntityTags", JACK, {
    entityKind: "entity",
    entityId: "tech-rust",
    tagSlugs: ["language"],
  });
  await store.mutate("setEntityRelation", JACK, {
    entity_id: "colab",
    related_entity_id: "tech-rust",
    relation_kind: "uses_technology",
  });

  const router = createHarbourRouter(store);

  // Home page (/): clean Stay in the loop card (no MCP CTA), multi-day & recurring MiniCalendar, separated footer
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
  assert.ok(homeHtml.includes("CTS Weekly Meetup"));
  assert.ok(homeHtml.includes("CoLab Announces Growth Milestone"));
  assert.ok(homeHtml.includes("/rss/jobs.xml"));
  assert.ok(homeHtml.includes("/stay-connected"));
  assert.ok(homeHtml.includes('href="/sitemap"'));
  assert.ok(!homeHtml.includes("/mcp"));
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
  assert.ok(jobsHtml.includes("data-harbour-autosubmit"));
  assert.ok(jobsHtml.includes("/rss/jobs.xml?affiliation=technl"));
  assert.ok(!jobsHtml.includes("ML Scientist"));
  assert.ok(!jobsHtml.includes("Quarantined Pending Role"));

  // Events page (/events?filter=upcoming | past | all) and Event detail (/events/:slug)
  const eventsRes = await router.fetch(
    new Request("https://siliconharbour.dev/events?upcoming=true"),
  );
  assert.equal(eventsRes.status, 200);
  const eventsHtml = await eventsRes.text();
  assert.ok(eventsHtml.includes(">NL Rust Meetup<"));
  assert.ok(eventsHtml.includes("Past"));
  assert.ok(!eventsHtml.includes(">Legacy Demo Night<"));
  assert.ok(eventsHtml.includes('title="Legacy Demo Night"'));
  assert.ok(eventsHtml.includes("/rss/events.xml"));

  const pastEventsRes = await router.fetch(
    new Request("https://siliconharbour.dev/events?filter=past"),
  );
  assert.equal(pastEventsRes.status, 200);
  const pastEventsHtml = await pastEventsRes.text();
  assert.ok(pastEventsHtml.includes(">Legacy Demo Night<"));
  assert.ok(!pastEventsHtml.includes(">NL Rust Meetup<"));

  const eventDetailRes = await router.fetch(
    new Request("https://siliconharbour.dev/events/nl-rust-meetup"),
  );
  assert.equal(eventDetailRes.status, 200);
  const eventDetailHtml = await eventDetailRes.text();
  assert.ok(eventDetailHtml.includes("Systems talk hosted with"));
  assert.ok(eventDetailHtml.includes('href="/directory/companies/colab"'));

  // Directory category paths (/directory, /directory/people, /directory/projects, /directory/technologies)
  const dirRes = await router.fetch(
    new Request("https://siliconharbour.dev/directory"),
  );
  assert.equal(dirRes.status, 200);
  const dirHtml = await dirRes.text();
  assert.ok(dirHtml.includes("CoLab Software"));
  assert.ok(dirHtml.includes("Verafin"));
  assert.ok(dirHtml.includes('href="/directory/people"'));
  assert.ok(dirHtml.includes('href="/directory/technologies"'));

  const peopleDirRes = await router.fetch(
    new Request("https://siliconharbour.dev/directory/people"),
  );
  assert.equal(peopleDirRes.status, 200);
  assert.ok((await peopleDirRes.text()).includes("Jack Harrhy"));

  const projectsDirRes = await router.fetch(
    new Request("https://siliconharbour.dev/directory/projects"),
  );
  assert.equal(projectsDirRes.status, 200);
  assert.ok((await projectsDirRes.text()).includes("Silicon Harbour"));

  const techDirRes = await router.fetch(
    new Request("https://siliconharbour.dev/directory/technologies"),
  );
  assert.equal(techDirRes.status, 200);
  const techDirHtml = await techDirRes.text();
  assert.ok(techDirHtml.includes("Languages"));
  assert.ok(techDirHtml.includes("Rust"));

  // Entity detail routes (/directory/companies/:slug, /directory/people/:slug, and /directory/:slug)
  const companyDetailRes = await router.fetch(
    new Request("https://siliconharbour.dev/directory/companies/colab"),
  );
  assert.equal(companyDetailRes.status, 200);
  const companyDetailHtml = await companyDetailRes.text();
  assert.ok(companyDetailHtml.includes("Technologies"));
  assert.ok(companyDetailHtml.includes('href="/directory/technologies/rust"'));
  assert.ok(companyDetailHtml.includes("Jack Harrhy"));
  assert.ok(companyDetailHtml.includes("Staff Engineer"));

  const personDetailRes = await router.fetch(
    new Request("https://siliconharbour.dev/directory/people/jack-harrhy"),
  );
  assert.equal(personDetailRes.status, 200);
  const personDetailHtml = await personDetailRes.text();
  assert.ok(personDetailHtml.includes("Staff Engineer at"));
  assert.ok(personDetailHtml.includes('href="/directory/companies/colab"'));

  // News listing, detail, API HTML docs, combined feed.rss, and Sitemap
  const newsRes = await router.fetch(
    new Request("https://siliconharbour.dev/news"),
  );
  assert.equal(newsRes.status, 200);
  const newsHtml = await newsRes.text();
  assert.ok(newsHtml.includes("CoLab Announces Growth Milestone"));
  assert.ok(newsHtml.includes("/rss/news.xml"));

  const newsDetailRes = await router.fetch(
    new Request("https://siliconharbour.dev/news/colab-series-c"),
  );
  assert.equal(newsDetailRes.status, 200);
  assert.ok(
    (await newsDetailRes.text()).includes(
      "Major expansion for St. John's engineering team.",
    ),
  );

  const apiHtmlRes = await router.fetch(
    new Request("https://siliconharbour.dev/api", {
      headers: { Accept: "text/html" },
    }),
  );
  assert.equal(apiHtmlRes.status, 200);
  const apiHtml = await apiHtmlRes.text();
  assert.ok(apiHtml.includes("Code Mode MCP"));
  assert.ok(apiHtml.includes("execute"));
  assert.ok(apiHtml.includes("copy prompt"));
  assert.ok(apiHtml.includes("using this?"));

  const feedRssRes = await router.fetch(
    new Request("https://siliconharbour.dev/feed.rss"),
  );
  assert.equal(feedRssRes.status, 200);
  assert.ok((await feedRssRes.text()).includes("Silicon Harbour All Updates"));

  const sitemapRes = await router.fetch(
    new Request("https://siliconharbour.dev/sitemap"),
  );
  assert.equal(sitemapRes.status, 200);
  assert.ok((await sitemapRes.text()).includes("/directory/companies/colab"));

  const sitemapXmlRes = await router.fetch(
    new Request("https://siliconharbour.dev/sitemap.xml"),
  );
  assert.equal(sitemapXmlRes.status, 200);
  assert.ok((await sitemapXmlRes.text()).includes("<urlset"));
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
    entity_id: "colab",
    job_title: "CoLab Pending Systems Role",
    job_status: "pending",
  });
  await store.mutate("upsertJob", JACK, {
    job_id: "job-verafin-pending",
    entity_id: "verafin",
    job_title: "Verafin Detection Role",
    job_status: "pending",
  });

  // Verify getActorCapabilities directly
  const jackCaps = store.getActorCapabilities(JACK);
  assert.equal(jackCaps.isSuperadmin, true);
  assert.equal(jackCaps.managedEntityIds.length, 5);

  const aliceCaps = store.getActorCapabilities(ALICE);
  assert.equal(aliceCaps.isSuperadmin, false);
  assert.deepEqual(aliceCaps.adminEntityIds, ["technl"]);
  assert.ok(aliceCaps.managedEntityIds.includes("technl"));
  assert.ok(aliceCaps.managedEntityIds.includes("colab"));
  assert.ok(!aliceCaps.managedEntityIds.includes("verafin"));
  assert.ok(!aliceCaps.managedEntityIds.includes("genesis"));

  const bobCaps = store.getActorCapabilities(BOB);
  assert.equal(bobCaps.isSuperadmin, false);
  assert.deepEqual(bobCaps.adminEntityIds, []);
  assert.ok(bobCaps.managedEntityIds.includes("technl"));
  assert.ok(bobCaps.managedEntityIds.includes("colab"));
  assert.ok(!bobCaps.managedEntityIds.includes("verafin"));

  const randomCaps = store.getActorCapabilities(RANDOM);
  assert.equal(randomCaps.isSuperadmin, false);
  assert.deepEqual(randomCaps.managedEntityIds, []);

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
  assert.ok(randomHtml.includes("Access Denied"));

  // 3. Superadmin (Jack) sees all 9 tabs and can perform mutations via POST /manage/action
  const jackRouter = makeRouter(JACK, "jack.harrhy.xyz");
  const jackRes = await jackRouter.fetch(
    new Request("https://siliconharbour.dev/manage"),
  );
  assert.equal(jackRes.status, 200);
  const jackHtml = await jackRes.text();
  assert.ok(jackHtml.includes("Admin"));
  assert.ok(jackHtml.includes("Jobs Waiting for Review"));
  assert.ok(jackHtml.includes('href="/manage"'));
  for (const tab of [
    "jobs",
    "entities",
    "events",
    "news",
    "imports",
    "access",
    "analytics",
    "audit",
  ]) {
    assert.ok(
      jackHtml.includes(`/manage?tab=${tab}`),
      `Expected superadmin to see tab ${tab}`,
    );
  }
  assert.ok(jackHtml.includes("CoLab Pending Systems Role"));
  assert.ok(jackHtml.includes("Verafin Detection Role"));

  // Superadmin opens inline entity editor via ?tab=entities&edit=colab
  const jackEditRes = await jackRouter.fetch(
    new Request("https://siliconharbour.dev/manage?tab=entities&edit=colab"),
  );
  assert.equal(jackEditRes.status, 200);
  const jackEditHtml = await jackEditRes.text();
  assert.ok(jackEditHtml.includes("Edit CoLab Software"));
  assert.ok(jackEditHtml.includes("Manage Access"));

  // Superadmin views simplified Access tab (Who has access + 2-field Add Access form + portal jump)
  const jackAccessRes = await jackRouter.fetch(
    new Request("https://siliconharbour.dev/manage?tab=access&entity=technl"),
  );
  assert.equal(jackAccessRes.status, 200);
  const jackAccessHtml = await jackAccessRes.text();
  assert.ok(jackAccessHtml.includes("Who has access"));
  assert.ok(jackAccessHtml.includes("Add Access"));
  assert.ok(jackAccessHtml.includes("/manage/technl"));

  // Superadmin creates a new entity via POST /manage/action
  const createEntityRes = await postForm(jackRouter, {
    op: "upsertEntity",
    tab: "entities",
    entity_id: "mysa",
    entity_slug: "mysa",
    entity_name: "Mysa Smart Thermostats",
    entity_kind: "company",
  });
  assert.equal(createEntityRes.status, 303);
  const createLoc = createEntityRes.headers.get("Location") ?? "";
  assert.ok(createLoc.includes("tab=entities"));
  assert.equal(createLoc.includes("notice="), false);
  const flashSetCookie = createEntityRes.headers.get("Set-Cookie") ?? "";
  assert.ok(flashSetCookie.includes("__harbour_flash="));
  const flashCookiePair = flashSetCookie.split(";")[0]!;

  // First GET consumes the flash notice and clears the cookie
  const afterSaveRes = await jackRouter.fetch(
    new Request(createLoc, { headers: { Cookie: flashCookiePair } }),
  );
  assert.equal(afterSaveRes.status, 200);
  const afterSaveHtml = await afterSaveRes.text();
  assert.ok(afterSaveHtml.includes("Saved directory listing."));
  assert.ok(
    (afterSaveRes.headers.get("Set-Cookie") ?? "").includes("Max-Age=0"),
  );

  // Subsequent refresh has no flash notice
  const refreshRes = await jackRouter.fetch(new Request(createLoc));
  assert.equal(refreshRes.status, 200);
  assert.equal(
    (await refreshRes.text()).includes("Saved directory listing."),
    false,
  );

  // Superadmin links Mysa -> TechNL relation via POST /manage/action
  const relRes = await postForm(jackRouter, {
    op: "setEntityRelation",
    tab: "entities",
    entity_id: "mysa",
    related_entity_id: "technl",
    relation_kind: "member",
  });
  assert.equal(relRes.status, 303);

  // Superadmin grants a role on Genesis via POST /manage/action
  const jackGrantRes = await postForm(jackRouter, {
    op: "grantRole",
    tab: "access",
    entity_id: "genesis",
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

  // 4. TechNL moderator (Bob) visiting /manage redirects to /manage/technl portal
  const bobRouter = makeRouter(BOB, "bob.technl.ca");
  const bobRedirect = await bobRouter.fetch(
    new Request("https://siliconharbour.dev/manage"),
  );
  assert.equal(bobRedirect.status, 302);
  assert.equal(
    bobRedirect.headers.get("Location"),
    "https://siliconharbour.dev/manage/technl",
  );

  // Bob's /manage/technl portal shows ONLY Review Queue (CoLab job, no Verafin, no Team/Members)
  const bobPortalRes = await bobRouter.fetch(
    new Request("https://siliconharbour.dev/manage/technl"),
  );
  assert.equal(bobPortalRes.status, 200);
  const bobHtml = await bobPortalRes.text();
  assert.ok(bobHtml.includes("Moderator"));
  assert.ok(bobHtml.includes("Review Queue"));
  assert.ok(!bobHtml.includes("Member Companies"));
  assert.ok(!bobHtml.includes("Team"));
  assert.ok(bobHtml.includes("CoLab Pending Systems Role"));
  assert.ok(!bobHtml.includes("Verafin Detection Role"));

  // Bob approves CoLab job via POST /manage/action returning to /manage/technl
  const bobApproveRes = await postForm(bobRouter, {
    op: "moderateJob",
    return_to: "/manage/technl",
    tab: "jobs",
    job_id: "job-colab-pending",
    event: "approve",
  });
  assert.equal(bobApproveRes.status, 303);
  assert.ok(
    (bobApproveRes.headers.get("Location") ?? "").includes("/manage/technl"),
  );
  const publishedColab = store
    .queryJobs({ entitySlug: "colab", status: "published" })
    .find((j) => j.job_id === "job-colab-pending");
  assert.ok(publishedColab);

  // Bob gets 403 attempting to moderate Verafin (Genesis) or create an entity
  const bobVerafinRes = await postForm(bobRouter, {
    op: "moderateJob",
    tab: "jobs",
    job_id: "job-verafin-pending",
    event: "approve",
  });
  assert.equal(bobVerafinRes.status, 403);

  const bobCreateEntityRes = await postForm(bobRouter, {
    op: "upsertEntity",
    tab: "entities",
    entity_slug: "sneaky-org",
    entity_name: "Sneaky Org",
    entity_kind: "company",
  });
  assert.equal(bobCreateEntityRes.status, 403);

  // 5. TechNL admin (Alice) gets /manage/technl with Member Companies, Profile, Team
  //    and gets 403 trying to access /manage/genesis or grant a role on Genesis
  const aliceRouter = makeRouter(ALICE, "alice.technl.ca");
  const aliceMembersRes = await aliceRouter.fetch(
    new Request("https://siliconharbour.dev/manage/technl?tab=members"),
  );
  assert.equal(aliceMembersRes.status, 200);
  const aliceMembersHtml = await aliceMembersRes.text();
  assert.ok(aliceMembersHtml.includes("TechNL Member Companies"));
  assert.ok(aliceMembersHtml.includes("Profile"));
  assert.ok(aliceMembersHtml.includes("Team"));
  assert.ok(!aliceMembersHtml.includes("News"));
  assert.ok(!aliceMembersHtml.includes("Imports"));
  assert.ok(!aliceMembersHtml.includes("Analytics"));

  const aliceGenesisPortalRes = await aliceRouter.fetch(
    new Request("https://siliconharbour.dev/manage/genesis"),
  );
  assert.equal(aliceGenesisPortalRes.status, 403);

  const aliceDelegateRes = await postForm(aliceRouter, {
    op: "grantRole",
    return_to: "/manage/technl",
    tab: "team",
    entity_id: "technl",
    relation: "moderator",
    subject_did: "did:plc:eve-technl-mod",
  });
  assert.equal(aliceDelegateRes.status, 303);
  assert.ok(
    store
      .getActorCapabilities("did:plc:eve-technl-mod")
      .managedEntityIds.includes("colab"),
  );

  const aliceGenesisGrantRes = await postForm(aliceRouter, {
    op: "grantRole",
    tab: "team",
    entity_id: "genesis",
    relation: "moderator",
    subject_did: "did:plc:eve-technl-mod",
  });
  assert.equal(aliceGenesisGrantRes.status, 403);
});

test("Superadmin can grant site-wide capabilities to partner userset without superadmin escalation", async () => {
  const store = await setupStore();
  await seedEcosystem(store);

  // Before grant: Alice cannot create a brand-new unaffiliated entity or edit Verafin
  await assert.rejects(
    () =>
      store.mutate("upsertEntity", ALICE, {
        entity_id: "person-jane",
        entity_slug: "jane-doe",
        entity_name: "Jane Doe",
        entity_kind: "person",
      }),
    OrbAuthError,
  );
  await assert.rejects(
    () =>
      store.mutate("upsertEvent", ALICE, {
        event_id: "ev-community",
        event_slug: "st-johns-ai-night",
        event_title: "St. John's AI Night",
        starts_at: Date.now() + 86_400_000,
      }),
    OrbAuthError,
  );

  // Jack grants manage_entities + manage_events to entity:technl#admin
  await store.mutate("grantCapability", JACK, {
    capability: "manage_entities",
    subject_type: "entity",
    subject_id: "technl",
    subject_relation: "admin",
  });
  await store.mutate("grantCapability", JACK, {
    capability: "manage_events",
    subject_type: "entity",
    subject_id: "technl",
    subject_relation: "admin",
  });

  // Alice (entity:technl#admin) inherits both capabilities, while still NOT superadmin
  const aliceCaps = store.getActorCapabilities(ALICE);
  assert.equal(aliceCaps.isSuperadmin, false);
  assert.equal(aliceCaps.canManageEntities, true);
  assert.equal(aliceCaps.canManageEvents, true);
  assert.equal(aliceCaps.canManageImports, false);

  // Bob (entity:technl#moderator) does NOT inherit entity:technl#admin capabilities
  const bobCaps = store.getActorCapabilities(BOB);
  assert.equal(bobCaps.canManageEntities, false);
  assert.equal(bobCaps.canManageEvents, false);

  // Alice can now create a person entity and an independent community event
  await store.mutate("upsertEntity", ALICE, {
    entity_id: "person-jane",
    entity_slug: "jane-doe",
    entity_name: "Jane Doe",
    entity_kind: "person",
  });
  await store.mutate("upsertEvent", ALICE, {
    event_id: "ev-community",
    event_slug: "st-johns-ai-night",
    event_title: "St. John's AI Night",
    starts_at: Date.now() + 86_400_000,
  });

  // Alice STILL cannot escalate to grantCapability or touch Genesis partner policy
  await assert.rejects(
    () =>
      store.mutate("grantCapability", ALICE, {
        capability: "manage_imports",
        subject_type: "entity",
        subject_id: "technl",
        subject_relation: "admin",
      }),
    OrbAuthError,
  );

  // Revoking manage_entities immediately removes Alice's capability
  await store.mutate("revokeCapability", JACK, {
    capability: "manage_entities",
    subject_type: "entity",
    subject_id: "technl",
    subject_relation: "admin",
  });
  assert.equal(store.getActorCapabilities(ALICE).canManageEntities, false);
});

test("Harbour /manage/upload, /media/*, Media Library usage tracking, and safe unused pruning", async () => {
  const store = await setupStore();
  await seedEcosystem(store);

  const memBucket = new Map<
    string,
    { bytes: Uint8Array; contentType: string; uploadedAt: number }
  >();
  const media = {
    async get(key: string) {
      const item = memBucket.get(key);
      if (!item) return null;
      return { body: item.bytes, contentType: item.contentType };
    },
    async put(
      key: string,
      body: ArrayBuffer | Uint8Array,
      contentType: string,
    ) {
      const bytes = body instanceof Uint8Array ? body : new Uint8Array(body);
      memBucket.set(key, { bytes, contentType, uploadedAt: Date.now() });
    },
    async list() {
      return Array.from(memBucket.entries()).map(([key, v]) => ({
        key,
        url: `/media/${key.replace(/^harbour\//, "")}`,
        size: v.bytes.byteLength,
        uploadedAt: v.uploadedAt,
        contentType: v.contentType,
      }));
    },
    async delete(key: string) {
      memBucket.delete(key);
    },
  };

  const router = createHarbourRouter(
    store,
    {
      getSession: async () => ({
        did: JACK,
        handle: "jack.harrhy.xyz",
        accessJwt: "test-jwt",
        refreshJwt: "test-refresh",
        pdsUrl: "https://pds.harrhy.xyz",
        isLocal: true,
      }),
      getSessionSecret: () => "test-secret",
      getAuthOrigin: () => "https://auth.harrhy.xyz",
    },
    { media },
  );

  // 1. Upload two WebP images
  const uploadImage = async (slug: string) => {
    const fd = new FormData();
    fd.append(
      "file",
      new File([new Uint8Array([82, 73, 70, 70])], `${slug}.webp`, {
        type: "image/webp",
      }),
    );
    fd.append("folder", "entities");
    fd.append("slug", slug);
    const res = await router.fetch(
      new Request("https://siliconharbour.dev/manage/upload", {
        method: "POST",
        body: fd,
      }),
    );
    assert.equal(res.status, 200);
    return (await res.json()) as { key: string; url: string };
  };

  const usedImg = await uploadImage("colab-logo");
  const unusedImg = await uploadImage("orphan-logo");
  assert.ok(usedImg.url.startsWith("/media/entities/colab-logo-"));

  // 2. GET /media/* serves the uploaded WebP image
  const serveRes = await router.fetch(
    new Request(`https://siliconharbour.dev${usedImg.url}`),
  );
  assert.equal(serveRes.status, 200);
  assert.equal(serveRes.headers.get("Content-Type"), "image/webp");

  // 3. Attach usedImg to CoLab via POST /manage/action
  const attachForm = new FormData();
  attachForm.set("op", "upsertEntity");
  attachForm.set("tab", "entities");
  attachForm.set("entity_id", "colab");
  attachForm.set("entity_slug", "colab");
  attachForm.set("entity_name", "CoLab Software");
  attachForm.set("entity_kind", "company");
  attachForm.set("entity_logo_r2_key", usedImg.url);
  const attachRes = await router.fetch(
    new Request("https://siliconharbour.dev/manage/action", {
      method: "POST",
      body: attachForm,
    }),
  );
  assert.equal(attachRes.status, 303);

  // 4. Media Library shows both usage & unused counts and links to CoLab
  const mediaRes = await router.fetch(
    new Request("https://siliconharbour.dev/manage?tab=media"),
  );
  assert.equal(mediaRes.status, 200);
  const mediaHtml = await mediaRes.text();
  assert.ok(mediaHtml.includes("Media Library"));
  assert.ok(mediaHtml.includes("CoLab Software"));
  assert.ok(mediaHtml.includes("Prune 1 Unused"));

  // 5. Deleting a used image is refused safely
  const delUsedForm = new FormData();
  delUsedForm.set("op", "deleteMediaAsset");
  delUsedForm.set("key", usedImg.key);
  const delUsedRes = await router.fetch(
    new Request("https://siliconharbour.dev/manage/action", {
      method: "POST",
      body: delUsedForm,
    }),
  );
  assert.equal(delUsedRes.status, 303);
  assert.ok(memBucket.has(usedImg.key));

  // 6. Pruning unused removes ONLY the orphan image and preserves the used one
  const pruneForm = new FormData();
  pruneForm.set("op", "pruneUnusedMedia");
  const pruneRes = await router.fetch(
    new Request("https://siliconharbour.dev/manage/action", {
      method: "POST",
      body: pruneForm,
    }),
  );
  assert.equal(pruneRes.status, 303);
  assert.ok(memBucket.has(usedImg.key));
  assert.equal(memBucket.has(unusedImg.key), false);
});

test("Lean entity-kind access policy enforces affiliation non-escalation and person delegation boundary", async () => {
  const { getHarbourEntityAccessPolicy } = await import("@harrhy/spec/rebac");
  const personPolicy = getHarbourEntityAccessPolicy("person");
  assert.equal(personPolicy.editSelf, true);
  assert.equal(personPolicy.directPublish, true);
  assert.equal(personPolicy.manageEvents, true);
  assert.equal(personPolicy.manageAffiliations, true);
  assert.equal(personPolicy.manageJobs, false);
  assert.equal(personPolicy.manageNews, false);
  assert.equal(personPolicy.manageTeam, false);

  const companyPolicy = getHarbourEntityAccessPolicy("company");
  assert.equal(companyPolicy.kind, "company");
  assert.equal(companyPolicy.manageCompanies, true);
  assert.equal(companyPolicy.reviewMemberJobs, true);
  assert.equal(companyPolicy.manageTeam, true);
  assert.equal(companyPolicy.manageNews, false);

  const store = await setupStore();
  await seedEcosystem(store);
  await store.mutate("upsertEntity", JACK, {
    entity_id: "person-ethan",
    entity_slug: "ethan-denny",
    entity_name: "Ethan Denny",
    entity_kind: "person",
  });
  await store.mutate("grantRole", JACK, {
    entity_id: "person-ethan",
    relation: "admin",
    subject_did: RANDOM,
  });

  // Linking Ethan to CoLab does NOT grant CoLab edit rights or vice versa
  await store.mutate("setEntityRelation", JACK, {
    entity_id: "person-ethan",
    related_entity_id: "colab",
    relation_kind: "affiliated",
  });
  assert.equal(
    store.rebac.check("did", RANDOM, "manage_entities", "entity", "colab"),
    false,
  );
  assert.equal(
    store.rebac.check(
      "did",
      RANDOM,
      "manage_entities",
      "entity",
      "person-ethan",
    ),
    true,
  );

  // Person admin cannot delegate co-admins/moderators (only superadmin manages Person access)
  await assert.rejects(
    () =>
      store.mutate("grantRole", RANDOM, {
        entity_id: "person-ethan",
        relation: "moderator",
        subject_did: BOB,
      }),
    OrbAuthError,
  );
});

test("Public job submission (no URL), hosted /jobs/:id, techBoard company-tag filter, shared audit log, and CSV export", async () => {
  const store = await setupStore();
  await seedEcosystem(store);

  // Tag CoLab as a tech-company; leave Indie untagged (non-tech employer)
  await store.mutate("setEntityTags", JACK, {
    entityKind: "entity",
    entityId: "colab",
    scopeEntityId: "colab",
    tagSlugs: ["tech-company"],
  });

  // Grant techNL moderators site-wide manage_jobs so they can review all jobs & view shared audit log
  await store.mutate("grantRole", JACK, {
    entity_id: "technl",
    relation: "moderator",
    subject_did: BOB,
  });
  await store.mutate("grantCapability", JACK, {
    capability: "manage_jobs",
    subject_type: "entity",
    subject_id: "technl",
    subject_relation: "moderator",
  });

  // Seed a non-technical job at CoLab (tech-company) and a non-technical + technical job at Indie (non-tech employer)
  await store.mutate("upsertJob", JACK, {
    job_id: "job-colab-sales",
    entity_id: "colab",
    job_title: "Account Executive",
    job_url: "https://colabsoftware.com/jobs/ae",
    job_status: "published",
  });
  await store.mutate("setEntityTags", JACK, {
    entityKind: "job",
    entityId: "job-colab-sales",
    scopeEntityId: "colab",
    tagSlugs: ["non-technical"],
  });

  await store.mutate("upsertJob", JACK, {
    job_id: "job-indie-hr",
    entity_id: "indie",
    job_title: "HR Coordinator",
    job_url: "https://indie.example/jobs/hr",
    job_status: "published",
  });
  await store.mutate("setEntityTags", JACK, {
    entityKind: "job",
    entityId: "job-indie-hr",
    scopeEntityId: "indie",
    tagSlugs: ["non-technical"],
  });

  await store.mutate("upsertJob", JACK, {
    job_id: "job-indie-swe",
    entity_id: "indie",
    job_title: "Software Developer",
    job_url: "https://indie.example/jobs/swe",
    job_status: "published",
  });

  const router = createHarbourRouter(store, {
    getAuthOrigin: () => "https://auth.harrhy.xyz",
    async getSession(req) {
      const did = req.headers.get("x-test-did");
      return did
        ? {
            did,
            handle: "bob.technl.ca",
            pdsUrl: "https://pds.harrhy.xyz",
            accessJwt: "test-jwt",
            refreshJwt: "test-refresh",
            isLocal: true,
          }
        : null;
    },
    getSessionSecret: () => "test-secret",
  });

  // 1. Public submission with NO external URL (hosted job)
  const form = new FormData();
  form.set("entity_id", "colab");
  form.set("job_title", "Staff Rust Engineer");
  form.set("job_location", "St. John's, NL");
  form.set("workplace_type", "hybrid");
  form.set("apply_instructions", "jobs@colabsoftware.com");
  form.set("job_description", "Build fast CAD review tools in **Rust**.");
  form.set("via", "technl");

  const submitRes = await router.fetch(
    new Request("https://siliconharbour.dev/jobs/submit", {
      method: "POST",
      body: form,
    }),
  );
  assert.equal(submitRes.status, 200);
  const submitHtml = await submitRes.text();
  assert.ok(submitHtml.includes("Job submitted for review"));
  assert.ok(submitHtml.includes("Staff Rust Engineer"));

  // Pending job must NOT appear on public /api/jobs yet
  const beforeApproveRes = await router.fetch(
    new Request("https://siliconharbour.dev/api/jobs"),
  );
  const beforeApprove = (await beforeApproveRes.json()) as {
    items: Array<{ job_id: string; job_title: string }>;
  };
  assert.equal(
    beforeApprove.items.some((j) => j.job_title === "Staff Rust Engineer"),
    false,
  );

  // Moderator BOB approves the pending job
  const pendingJobs = store.queryJobs({ status: "pending" });
  const submittedJob = pendingJobs.find(
    (j) => j.job_title === "Staff Rust Engineer",
  );
  assert.ok(submittedJob);
  await store.mutate("moderateJob", BOB, {
    job_id: submittedJob!.job_id,
    event: "approve",
  });

  // Now hosted detail page /jobs/:id renders Markdown + mailto link
  const detailRes = await router.fetch(
    new Request(`https://siliconharbour.dev/jobs/${submittedJob!.job_id}`),
  );
  assert.equal(detailRes.status, 200);
  const detailHtml = await detailRes.text();
  assert.ok(detailHtml.includes("Staff Rust Engineer"));
  assert.ok(detailHtml.includes("<strong>Rust</strong>"));
  assert.ok(detailHtml.includes("mailto:jobs@colabsoftware.com"));

  // 2. techBoard=true filter: includes all roles at tech-company + software roles at non-tech employers, excludes non-tech roles at non-tech employers
  const techBoardRes = await router.fetch(
    new Request("https://siliconharbour.dev/api/jobs?techBoard=true"),
  );
  assert.equal(techBoardRes.status, 200);
  const techBoardData = (await techBoardRes.json()) as {
    items: Array<{
      job_id: string;
      job_title: string;
      affiliations: string[];
      entity_tags: string[];
      hosted_url: string;
    }>;
  };
  const titles = new Set(techBoardData.items.map((j) => j.job_title));
  assert.ok(titles.has("Staff Rust Engineer"));
  assert.ok(titles.has("Account Executive")); // non-technical at tech-company -> included
  assert.ok(titles.has("Software Developer")); // technical at non-tech employer -> included
  assert.equal(titles.has("HR Coordinator"), false); // non-technical at non-tech employer -> excluded

  // 3. Shared audit log visible to site-wide manage_jobs moderator BOB
  const bobAudit = store.queryAuditLog({ actorDid: BOB });
  assert.ok(bobAudit.some((r) => r.action === "submitPublicJob"));
  assert.ok(bobAudit.some((r) => r.entity_id === "job-indie-swe"));

  // 4. CSV export gated by auth and includes affiliations + company_tags + job_tags
  const csvRes = await router.fetch(
    new Request(
      "https://siliconharbour.dev/manage/export/jobs.csv?status=all",
      {
        headers: { "x-test-did": BOB },
      },
    ),
  );
  assert.equal(csvRes.status, 200);
  assert.ok(csvRes.headers.get("content-type")?.includes("text/csv"));
  const csv = await csvRes.text();
  assert.ok(
    csv.includes(
      "job_id,title,company,company_slug,affiliations,company_tags,job_tags",
    ),
  );
  assert.ok(csv.includes("Staff Rust Engineer"));
  assert.ok(csv.includes("tech-company"));
  assert.ok(csv.includes("technl"));
});

test("Hardening: public job submit validation, honeypot, XSS sanitization, unpublished 404, CSV formula neutralization, and portal audit/export scoping", async () => {
  const store = await setupStore();
  await seedEcosystem(store);

  // ALICE is admin of techNL (scoped to techNL + CoLab ONLY, no site-wide manage_jobs)
  await store.mutate("grantRole", JACK, {
    entity_id: "technl",
    relation: "admin",
    subject_did: ALICE,
  });

  // Seed jobs across CoLab (techNL member) and Verafin (Genesis member)
  await store.mutate("upsertJob", JACK, {
    job_id: "job-colab-formula",
    entity_id: "colab",
    job_title: "=CMD|' /C calc'!A0",
    job_url: "https://colabsoftware.com/jobs/1",
    job_status: "published",
  });
  await store.mutate("upsertJob", JACK, {
    job_id: "job-verafin-secret",
    entity_id: "verafin",
    job_title: "Principal Security Engineer",
    job_url: "https://verafin.com/jobs/sec",
    job_status: "published",
  });

  const router = createHarbourRouter(store, {
    getAuthOrigin: () => "https://auth.harrhy.xyz",
    async getSession(req) {
      const did = req.headers.get("x-test-did");
      return did
        ? {
            did,
            handle: `${did}.harrhy.xyz`,
            pdsUrl: "https://pds.harrhy.xyz",
            accessJwt: "test-jwt",
            refreshJwt: "test-refresh",
            isLocal: true,
          }
        : null;
    },
    getSessionSecret: () => "test-secret",
  });

  // 1. Reject javascript: URL injection
  const xssForm = new FormData();
  xssForm.set("entity_id", "colab");
  xssForm.set("job_title", "Bad Link Role");
  xssForm.set("job_url", "javascript:alert(1)");
  const xssRes = await router.fetch(
    new Request("https://siliconharbour.dev/jobs/submit", {
      method: "POST",
      body: xssForm,
    }),
  );
  assert.equal(xssRes.status, 400);
  assert.ok((await xssRes.text()).includes("http:// or https://"));

  // 2. Reject missing apply method / description
  const emptyApplyForm = new FormData();
  emptyApplyForm.set("entity_id", "colab");
  emptyApplyForm.set("job_title", "No Apply Role");
  const emptyApplyRes = await router.fetch(
    new Request("https://siliconharbour.dev/jobs/submit", {
      method: "POST",
      body: emptyApplyForm,
    }),
  );
  assert.equal(emptyApplyRes.status, 400);

  // 3. Reject oversized title (>200 chars)
  const longForm = new FormData();
  longForm.set("entity_id", "colab");
  longForm.set("job_title", "A".repeat(205));
  longForm.set("apply_instructions", "jobs@colab.example");
  const longRes = await router.fetch(
    new Request("https://siliconharbour.dev/jobs/submit", {
      method: "POST",
      body: longForm,
    }),
  );
  assert.equal(longRes.status, 400);

  // 4. Honeypot silently drops spam without creating DB rows
  const spamForm = new FormData();
  spamForm.set("company_name", "SpamCo International");
  spamForm.set("job_title", "Free Crypto Manager");
  spamForm.set("apply_instructions", "spam@evil.example");
  spamForm.set("website_confirm", "http://bot-filled-this.example");
  const spamRes = await router.fetch(
    new Request("https://siliconharbour.dev/jobs/submit", {
      method: "POST",
      body: spamForm,
    }),
  );
  assert.equal(spamRes.status, 200);
  assert.equal(store.queryEntities({ q: "SpamCo" }).length, 0);
  assert.equal(store.queryJobs({ status: "all", q: "Free Crypto" }).length, 0);

  // 5. New company creation + second submission reuses slug cleanly
  const newCoForm1 = new FormData();
  newCoForm1.set("company_name", "Signal Hill Labs");
  newCoForm1.set("company_website", "https://signalhill.example");
  newCoForm1.set("job_title", "Founding Engineer");
  newCoForm1.set("apply_instructions", "founders@signalhill.example");
  newCoForm1.set(
    "job_description",
    "Join [[Signal Hill Labs]]! <script>alert(1)</script> [click](javascript:void0)",
  );
  const newCoRes1 = await router.fetch(
    new Request("https://siliconharbour.dev/jobs/submit", {
      method: "POST",
      body: newCoForm1,
    }),
  );
  assert.equal(newCoRes1.status, 200);

  const newCoForm2 = new FormData();
  newCoForm2.set("company_name", "Signal Hill Labs");
  newCoForm2.set("job_title", "Product Designer");
  newCoForm2.set("apply_instructions", "founders@signalhill.example");
  const newCoRes2 = await router.fetch(
    new Request("https://siliconharbour.dev/jobs/submit", {
      method: "POST",
      body: newCoForm2,
    }),
  );
  assert.equal(newCoRes2.status, 200);

  const pendingSignalJobs = store.queryJobs({
    status: "pending",
    entitySlug: "signal-hill-labs",
  });
  assert.equal(pendingSignalJobs.length, 2);

  // 6. Pending job MUST 404 on /jobs/:id and /api/jobs/:id
  const foundingJob = pendingSignalJobs.find(
    (j) => j.job_title === "Founding Engineer",
  )!;
  const unpubHtmlRes = await router.fetch(
    new Request(`https://siliconharbour.dev/jobs/${foundingJob.job_id}`),
  );
  assert.equal(unpubHtmlRes.status, 404);
  const unpubApiRes = await router.fetch(
    new Request(`https://siliconharbour.dev/api/jobs/${foundingJob.job_id}`),
  );
  assert.equal(unpubApiRes.status, 404);

  // Approve and verify XSS sanitization on hosted /jobs/:id
  await store.mutate("moderateJob", JACK, {
    job_id: foundingJob.job_id,
    event: "approve",
  });
  const pubHtmlRes = await router.fetch(
    new Request(`https://siliconharbour.dev/jobs/${foundingJob.job_id}`),
  );
  assert.equal(pubHtmlRes.status, 200);
  const pubHtml = await pubHtmlRes.text();
  assert.equal(pubHtml.includes("<script>alert(1)</script>"), false);
  assert.equal(pubHtml.includes('href="javascript:'), false);
  assert.ok(pubHtml.includes("Signal Hill Labs"));

  // 7. CSV/JSON export auth, scoping, and formula neutralization
  const unauthCsv = await router.fetch(
    new Request("https://siliconharbour.dev/manage/export/jobs.csv"),
  );
  assert.equal(unauthCsv.status, 303);

  const randomCsv = await router.fetch(
    new Request("https://siliconharbour.dev/manage/export/jobs.csv", {
      headers: { "x-test-did": RANDOM },
    }),
  );
  assert.equal(randomCsv.status, 403);

  // ALICE (scoped to techNL/CoLab) sees CoLab's job with formula neutralized, NEVER Verafin's
  const aliceCsvRes = await router.fetch(
    new Request(
      "https://siliconharbour.dev/manage/export/jobs.csv?status=all",
      {
        headers: { "x-test-did": ALICE },
      },
    ),
  );
  assert.equal(aliceCsvRes.status, 200);
  const aliceCsv = await aliceCsvRes.text();
  assert.ok(aliceCsv.includes("'=CMD|' /C calc'!A0"));
  assert.equal(aliceCsv.includes("Principal Security Engineer"), false);

  // JSON export respects status filter
  const jackJsonRes = await router.fetch(
    new Request(
      "https://siliconharbour.dev/manage/export/jobs.json?status=pending",
      { headers: { "x-test-did": JACK } },
    ),
  );
  assert.equal(jackJsonRes.status, 200);
  const jackJson = (await jackJsonRes.json()) as {
    items: Array<{ job_title: string; job_status: string }>;
  };
  assert.ok(jackJson.items.every((j) => j.job_status === "pending"));
  assert.ok(jackJson.items.some((j) => j.job_title === "Product Designer"));

  // 8. Portal /manage/technl?tab=audit renders 200 for ALICE and 403 for RANDOM
  const auditRes = await router.fetch(
    new Request("https://siliconharbour.dev/manage/technl?tab=audit", {
      headers: { "x-test-did": ALICE },
    }),
  );
  assert.equal(auditRes.status, 200);
  const auditHtml = await auditRes.text();
  assert.ok(auditHtml.includes("Shared audit log"));

  const randomPortalRes = await router.fetch(
    new Request("https://siliconharbour.dev/manage/technl?tab=audit", {
      headers: { "x-test-did": RANDOM },
    }),
  );
  assert.equal(randomPortalRes.status, 403);

  // 9. Superadmin "View as" account switcher: JACK switches to ALICE (techNL Admin)
  const nonAdminSwitch = new FormData();
  nonAdminSwitch.set("as_did", JACK);
  const nonAdminSwitchRes = await router.fetch(
    new Request("https://siliconharbour.dev/manage/view-as", {
      method: "POST",
      headers: { "x-test-did": ALICE },
      body: nonAdminSwitch,
    }),
  );
  assert.equal(nonAdminSwitchRes.status, 403);

  const switchForm = new FormData();
  switchForm.set("as_did", ALICE);
  const switchRes = await router.fetch(
    new Request("https://siliconharbour.dev/manage/view-as", {
      method: "POST",
      headers: { "x-test-did": JACK },
      body: switchForm,
    }),
  );
  assert.equal(switchRes.status, 303);
  const viewAsCookie = switchRes.headers.get("set-cookie");
  assert.ok(viewAsCookie && viewAsCookie.includes("__harbour_view_as="));

  // Visiting /manage as JACK with ALICE's view-as cookie redirects to /manage/technl
  const manageAsAlice = await router.fetch(
    new Request("https://siliconharbour.dev/manage", {
      headers: {
        "x-test-did": JACK,
        cookie: viewAsCookie!.split(";")[0]!,
      },
    }),
  );
  assert.equal(manageAsAlice.status, 302);
  assert.ok(manageAsAlice.headers.get("location")?.endsWith("/manage/technl"));

  // Visiting /manage/technl with view-as cookie shows preview banner & switcher
  const portalAsAlice = await router.fetch(
    new Request("https://siliconharbour.dev/manage/technl", {
      headers: {
        "x-test-did": JACK,
        cookie: viewAsCookie!.split(";")[0]!,
      },
    }),
  );
  assert.equal(portalAsAlice.status, 200);
  const portalAsAliceHtml = await portalAsAlice.text();
  assert.ok(portalAsAliceHtml.includes("Preview - Exit"));
  assert.ok(portalAsAliceHtml.includes("View as"));
  const visibleText = portalAsAliceHtml
    .replace(/<style[\s\S]*?<\/style>/g, " ")
    .replace(/<script[\s\S]*?<\/script>/g, " ")
    .replace(/<[^>]+>/g, " ");
  assert.equal(visibleText.includes("did:plc:"), false);

  // Mutations are blocked while in View-as preview mode
  const blockedActionForm = new FormData();
  blockedActionForm.set("op", "moderateJob");
  blockedActionForm.set("job_id", "job-colab-formula");
  blockedActionForm.set("event", "hide");
  blockedActionForm.set("return_to", "/manage/technl");
  const blockedActionRes = await router.fetch(
    new Request("https://siliconharbour.dev/manage/action", {
      method: "POST",
      headers: {
        "x-test-did": JACK,
        cookie: viewAsCookie!.split(";")[0]!,
      },
      body: blockedActionForm,
    }),
  );
  assert.equal(blockedActionRes.status, 303);
  const stillPublished = store
    .queryJobs({ status: "published" })
    .find((j) => j.job_id === "job-colab-formula");
  assert.ok(stillPublished);
});

test("OWASP Hardening: cross-tenant upsert/setEntityTags isolation and setEntityRelation entity#parent non-escalation", async () => {
  const store = await setupStore();
  await seedEcosystem(store);

  const INDIE_ADMIN = "did:plc:indie-admin";
  const INDIE_MOD = "did:plc:indie-mod";

  await store.mutate("grantRole", JACK, {
    entity_id: "indie",
    relation: "admin",
    subject_did: INDIE_ADMIN,
  });
  await store.mutate("grantRole", INDIE_ADMIN, {
    entity_id: "indie",
    relation: "moderator",
    subject_did: INDIE_MOD,
  });

  await store.mutate("upsertJob", JACK, {
    job_id: "job-verafin-target",
    entity_id: "verafin",
    job_title: "Verafin Core Role",
    job_status: "published",
  });
  await store.mutate("upsertJob", JACK, {
    job_id: "job-colab-own",
    entity_id: "colab",
    job_title: "CoLab Own Role",
    job_status: "published",
  });
  await store.mutate("upsertEvent", JACK, {
    event_id: "ev-verafin-1",
    event_slug: "verafin-sec-talk",
    organizer_entity_id: "verafin",
    event_title: "Verafin Security Talk",
    starts_at: Date.now() + 86_400_000,
  });
  await store.mutate("upsertEvent", JACK, {
    event_id: "ev-global-1",
    event_slug: "global-harbour-night",
    organizer_entity_id: null,
    event_title: "Global Harbour Night",
    starts_at: Date.now() + 86_400_000,
  });
  await store.mutate("upsertNewsItem", JACK, {
    news_id: "news-verafin-1",
    news_slug: "verafin-update",
    entity_id: "verafin",
    news_title: "Verafin Quarterly Update",
  });

  // 1. Cross-tenant PK overwrite via upsertJob / upsertEvent is blocked
  await assert.rejects(
    () =>
      store.mutate("upsertJob", BOB, {
        job_id: "job-verafin-target",
        entity_id: "colab",
        job_title: "Hijacked to CoLab!",
      }),
    OrbAuthError,
  );
  await assert.rejects(
    () =>
      store.mutate("upsertJob", BOB, {
        job_id: "job-colab-own",
        entity_id: "verafin",
        job_title: "Moved onto Verafin!",
      }),
    OrbAuthError,
  );
  await assert.rejects(
    () =>
      store.mutate("upsertEvent", BOB, {
        event_id: "ev-global-1",
        event_slug: "global-harbour-night",
        organizer_entity_id: "colab",
        event_title: "Hijacked Global Night",
        starts_at: Date.now() + 86_400_000,
      }),
    OrbAuthError,
  );

  // 2. setEntityTags enforces owning entity_id matches authorized scopeEntityId
  await store.mutate("setEntityTags", BOB, {
    entityKind: "job",
    entityId: "job-colab-own",
    scopeEntityId: "colab",
    tagSlugs: ["rust"],
  });
  await assert.rejects(
    () =>
      store.mutate("setEntityTags", BOB, {
        entityKind: "job",
        entityId: "job-verafin-target",
        scopeEntityId: "colab",
        tagSlugs: ["hijacked"],
      }),
    OrbAuthError,
  );
  await assert.rejects(
    () =>
      store.mutate("setEntityTags", BOB, {
        entityKind: "entity",
        entityId: "verafin",
        scopeEntityId: "colab",
        tagSlugs: ["hijacked"],
      }),
    OrbAuthError,
  );
  await assert.rejects(
    () =>
      store.mutate("setEntityTags", BOB, {
        entityKind: "event",
        entityId: "ev-verafin-1",
        scopeEntityId: "colab",
        tagSlugs: ["hijacked"],
      }),
    OrbAuthError,
  );
  await assert.rejects(
    () =>
      store.mutate("setEntityTags", BOB, {
        entityKind: "event",
        entityId: "ev-global-1",
        scopeEntityId: "colab",
        tagSlugs: ["hijacked"],
      }),
    OrbAuthError,
  );
  await assert.rejects(
    () =>
      store.mutate("setEntityTags", BOB, {
        entityKind: "news",
        entityId: "news-verafin-1",
        scopeEntityId: "colab",
        tagSlugs: ["hijacked"],
      }),
    OrbAuthError,
  );

  // 3. setEntityRelation & removeEntityRelation require manage_entities on BOTH ends unless system#manage_entities
  await assert.rejects(
    () =>
      store.mutate("setEntityRelation", INDIE_ADMIN, {
        entity_id: "verafin",
        related_entity_id: "indie",
        relation_kind: "member",
      }),
    OrbAuthError,
  );
  assert.equal(
    store.rebac.check(
      "did",
      INDIE_ADMIN,
      "manage_entities",
      "entity",
      "verafin",
    ),
    false,
  );
  await assert.rejects(
    () =>
      store.mutate("removeEntityRelation", INDIE_ADMIN, {
        entity_id: "colab",
        related_entity_id: "technl",
        relation_kind: "member",
      }),
    OrbAuthError,
  );

  // Single-company admin cannot self-promote their entity_kind to "umbrella"
  await assert.rejects(
    () =>
      store.mutate("upsertEntity", INDIE_ADMIN, {
        entity_id: "indie",
        entity_slug: "indie",
        entity_name: "Indie Umbrella Attempt",
        entity_kind: "umbrella",
      }),
    OrbAuthError,
  );

  // Even when a non-system admin manages TWO companies, linking them does NOT grant entity#parent
  await store.mutate("upsertEntity", JACK, {
    entity_id: "indie-sister",
    entity_slug: "indie-sister",
    entity_name: "Indie Sister Studio",
    entity_kind: "company",
  });
  await store.mutate("grantRole", JACK, {
    entity_id: "indie-sister",
    relation: "admin",
    subject_did: INDIE_ADMIN,
  });
  await store.mutate("setEntityRelation", INDIE_ADMIN, {
    entity_id: "indie-sister",
    related_entity_id: "indie",
    relation_kind: "member",
  });
  assert.equal(
    store.rebac.check("did", INDIE_MOD, "moderator", "entity", "indie-sister"),
    false,
    "single-company relation must not grant transitive entity#parent moderation",
  );
});
