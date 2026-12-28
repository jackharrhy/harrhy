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
  OrbAuthError,
  OrbLockedColumnError,
} from "@harrhy/orbit";
import {
  createHarbourStore,
  type HarbourJobRow,
  type HarbourStore,
} from "../src/orbs/harbour/store/index.ts";
import { createHarbourRouter } from "../src/routers/harbour/index.ts";

function makePngForm(): FormData {
  const fd = new FormData();
  fd.set(
    "file",
    new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "badge.png", {
      type: "image/png",
    }),
  );
  return fd;
}

const SESSION_SECRET = "harbour-adversarial-authz-secret-32b!";

const SUPERADMIN = "did:plc:superadmin";
const TECHNL_ADMIN = "did:plc:technl-admin";
const TECHNL_MOD = "did:plc:technl-mod";
const GENESIS_ADMIN = "did:plc:genesis-admin";
const COLAB_ADMIN = "did:plc:colab-admin";
const COLAB_MOD = "did:plc:colab-mod";
const INDEPENDENT_ADMIN = "did:plc:independent-admin";
const OUTSIDER = "did:plc:outsider";
const ANONYMOUS = "";

interface SiliconHarbourWorld {
  store: HarbourStore;
  jobs: {
    colabPendingId: string;
    otherTechNlPendingId: string;
    mysaPendingId: string;
    mysaPublishedId: string;
    independentPendingId: string;
    technlOwnPendingId: string;
  };
  events: {
    colabEventId: string;
    mysaEventId: string;
    independentEventId: string;
    nullScopeEventId: string;
  };
  news: {
    colabNewsId: string;
    mysaNewsId: string;
    independentNewsId: string;
    nullScopeNewsId: string;
  };
}

async function setupHarbourWorld(): Promise<SiliconHarbourWorld> {
  const raw = new DatabaseSync(":memory:");
  const sql = createNodeSqlStorage(raw);
  const store = await createHarbourStore(sql, {
    bootstrapSuperadminDids: [SUPERADMIN],
  });

  // Umbrellas
  await store.mutate("upsertEntity", SUPERADMIN, {
    entity_id: "technl",
    entity_slug: "technl",
    entity_name: "techNL",
    entity_kind: "umbrella",
    entity_website: "https://technl.ca",
  });
  await store.mutate("upsertEntity", SUPERADMIN, {
    entity_id: "genesis",
    entity_slug: "genesis",
    entity_name: "Genesis",
    entity_kind: "umbrella",
    entity_website: "https://genesiscentre.ca",
  });

  // Companies: CoLab & OtherTechNLCo (techNL members), Mysa (Genesis member), Independent (unaffiliated)
  await store.mutate("upsertEntity", SUPERADMIN, {
    entity_id: "colab",
    entity_slug: "colab",
    entity_name: "CoLab Software",
    entity_kind: "company",
    entity_website: "https://colabsoftware.com",
  });
  await store.mutate("upsertEntity", SUPERADMIN, {
    entity_id: "otherTechNlCo",
    entity_slug: "other-technl-co",
    entity_name: "Spellbook Legal",
    entity_kind: "company",
    entity_website: "https://spellbook.legal",
  });
  await store.mutate("upsertEntity", SUPERADMIN, {
    entity_id: "mysa",
    entity_slug: "mysa",
    entity_name: "Mysa Smart Thermostats",
    entity_kind: "company",
    entity_website: "https://getmysa.com",
  });
  await store.mutate("upsertEntity", SUPERADMIN, {
    entity_id: "independent",
    entity_slug: "independent",
    entity_name: "Signal Hill Independent Labs",
    entity_kind: "company",
    entity_website: "https://independent.example",
  });

  // Umbrella memberships (minting entity#parent edges from company -> umbrella)
  await store.mutate("setEntityRelation", SUPERADMIN, {
    entity_id: "colab",
    related_entity_id: "technl",
    relation_kind: "member",
  });
  await store.mutate("setEntityRelation", SUPERADMIN, {
    entity_id: "otherTechNlCo",
    related_entity_id: "technl",
    relation_kind: "member",
  });
  await store.mutate("setEntityRelation", SUPERADMIN, {
    entity_id: "mysa",
    related_entity_id: "genesis",
    relation_kind: "member",
  });

  // Principal role assignments
  await store.mutate("grantRole", SUPERADMIN, {
    entity_id: "technl",
    relation: "admin",
    subject_did: TECHNL_ADMIN,
  });
  await store.mutate("grantRole", TECHNL_ADMIN, {
    entity_id: "technl",
    relation: "moderator",
    subject_did: TECHNL_MOD,
  });
  await store.mutate("grantRole", SUPERADMIN, {
    entity_id: "genesis",
    relation: "admin",
    subject_did: GENESIS_ADMIN,
  });
  await store.mutate("grantRole", SUPERADMIN, {
    entity_id: "colab",
    relation: "admin",
    subject_did: COLAB_ADMIN,
  });
  await store.mutate("grantRole", COLAB_ADMIN, {
    entity_id: "colab",
    relation: "moderator",
    subject_did: COLAB_MOD,
  });
  await store.mutate("grantRole", SUPERADMIN, {
    entity_id: "independent",
    relation: "admin",
    subject_did: INDEPENDENT_ADMIN,
  });

  // Seed baseline jobs across tenants
  const colabPendingId = "job-colab-pending";
  const otherTechNlPendingId = "job-other-technl-pending";
  const mysaPendingId = "job-mysa-pending";
  const mysaPublishedId = "job-mysa-published";
  const independentPendingId = "job-independent-pending";
  const technlOwnPendingId = "job-technl-own-pending";

  await store.mutate("upsertJob", SUPERADMIN, {
    job_id: colabPendingId,
    entity_id: "colab",
    job_title: "CoLab Staff Rust Engineer",
    job_url: "https://colabsoftware.com/careers/rust",
    job_status: "pending",
  });
  await store.mutate("upsertJob", SUPERADMIN, {
    job_id: otherTechNlPendingId,
    entity_id: "otherTechNlCo",
    job_title: "Spellbook AI Engineer",
    job_url: "https://spellbook.legal/careers/ai",
    job_status: "pending",
  });
  await store.mutate("upsertJob", SUPERADMIN, {
    job_id: mysaPendingId,
    entity_id: "mysa",
    job_title: "Mysa Embedded Firmware Engineer",
    job_url: "https://getmysa.com/careers/firmware",
    job_status: "pending",
  });
  await store.mutate("upsertJob", SUPERADMIN, {
    job_id: mysaPublishedId,
    entity_id: "mysa",
    job_title: "Mysa Senior Electrical Engineer",
    job_url: "https://getmysa.com/careers/ee",
    job_status: "published",
  });
  await store.mutate("upsertJob", SUPERADMIN, {
    job_id: independentPendingId,
    entity_id: "independent",
    job_title: "Independent Graphics Programmer",
    job_url: "https://independent.example/jobs/gfx",
    job_status: "pending",
  });
  await store.mutate("upsertJob", SUPERADMIN, {
    job_id: technlOwnPendingId,
    entity_id: "technl",
    job_title: "techNL Program Director",
    job_url: "https://technl.ca/careers/director",
    job_status: "pending",
  });

  // Seed baseline events (including null-scope community event)
  const startsAt = Date.now() + 7 * 86_400_000;
  const colabEventId = "event-colab-townhall";
  const mysaEventId = "event-mysa-summit";
  const independentEventId = "event-independent-hacknight";
  const nullScopeEventId = "event-harbour-global";

  await store.mutate("upsertEvent", SUPERADMIN, {
    event_id: colabEventId,
    event_slug: "colab-townhall",
    organizer_entity_id: "colab",
    event_title: "CoLab Engineering Townhall",
    starts_at: startsAt,
  });
  await store.mutate("upsertEvent", SUPERADMIN, {
    event_id: mysaEventId,
    event_slug: "mysa-summit",
    organizer_entity_id: "mysa",
    event_title: "Mysa CleanTech Summit",
    starts_at: startsAt,
  });
  await store.mutate("upsertEvent", SUPERADMIN, {
    event_id: independentEventId,
    event_slug: "independent-hacknight",
    organizer_entity_id: "independent",
    event_title: "Signal Hill Hack Night",
    starts_at: startsAt,
  });
  await store.mutate("upsertEvent", SUPERADMIN, {
    event_id: nullScopeEventId,
    event_slug: "harbour-global",
    organizer_entity_id: null,
    organizer_name: "Silicon Harbour Community",
    event_title: "Global Harbour Open House",
    starts_at: startsAt,
  });

  // Seed baseline news items (including null-scope community news)
  const colabNewsId = "news-colab-series-b";
  const mysaNewsId = "news-mysa-grid";
  const independentNewsId = "news-independent-launch";
  const nullScopeNewsId = "news-harbour-digest";

  await store.mutate("upsertNewsItem", SUPERADMIN, {
    news_id: colabNewsId,
    news_slug: "colab-series-b",
    entity_id: "colab",
    news_title: "CoLab Series B Announcement",
    news_kind: "announcement",
  });
  await store.mutate("upsertNewsItem", SUPERADMIN, {
    news_id: mysaNewsId,
    news_slug: "mysa-grid",
    entity_id: "mysa",
    news_title: "Mysa Smart Grid Partnership",
    news_kind: "announcement",
  });
  await store.mutate("upsertNewsItem", SUPERADMIN, {
    news_id: independentNewsId,
    news_slug: "independent-launch",
    entity_id: "independent",
    news_title: "Independent Labs v1.0",
    news_kind: "announcement",
  });
  await store.mutate("upsertNewsItem", SUPERADMIN, {
    news_id: nullScopeNewsId,
    news_slug: "harbour-digest",
    entity_id: null,
    news_title: "Silicon Harbour Weekly Digest",
    news_kind: "article",
  });

  // Seed baseline tags on Mysa rows so cross-tenant tag tamper tests can assert preservation
  await store.mutate("setEntityTags", SUPERADMIN, {
    entityKind: "entity",
    entityId: "mysa",
    scopeEntityId: "mysa",
    tagSlugs: ["cleantech", "hardware"],
  });
  await store.mutate("setEntityTags", SUPERADMIN, {
    entityKind: "job",
    entityId: mysaPublishedId,
    scopeEntityId: "mysa",
    tagSlugs: ["embedded"],
  });
  await store.mutate("setEntityTags", SUPERADMIN, {
    entityKind: "event",
    entityId: mysaEventId,
    scopeEntityId: "mysa",
    tagSlugs: ["summit"],
  });
  await store.mutate("setEntityTags", SUPERADMIN, {
    entityKind: "news",
    entityId: mysaNewsId,
    scopeEntityId: "mysa",
    tagSlugs: ["energy"],
  });
  await store.mutate("setEntityTags", SUPERADMIN, {
    entityKind: "event",
    entityId: nullScopeEventId,
    tagSlugs: ["community"],
  });

  return {
    store,
    jobs: {
      colabPendingId,
      otherTechNlPendingId,
      mysaPendingId,
      mysaPublishedId,
      independentPendingId,
      technlOwnPendingId,
    },
    events: {
      colabEventId,
      mysaEventId,
      independentEventId,
      nullScopeEventId,
    },
    news: {
      colabNewsId,
      mysaNewsId,
      independentNewsId,
      nullScopeNewsId,
    },
  };
}

function makeSession(did: string, handle = "actor.harrhy.xyz"): PdsSession {
  return {
    did,
    handle,
    accessJwt: "test-access-jwt",
    refreshJwt: "test-refresh-jwt",
    pdsUrl: "https://pds.harrhy.xyz",
    isLocal: true,
    authMode: "oauth",
  };
}

async function makeSessionCookiePair(did: string): Promise<string> {
  const token = await sealSession(makeSession(did), SESSION_SECRET);
  const full = buildSessionCookie(token, "https://siliconharbour.dev");
  return full.split(";")[0]!;
}

function mcpErrorText(res: {
  result?: { structuredContent?: Record<string, unknown> };
}) {
  const sc = res.result?.structuredContent as
    | { error?: { kind?: string; message?: string } | string }
    | undefined;
  if (typeof sc?.error === "string") return sc.error;
  return `${sc?.error?.kind ?? ""} ${sc?.error?.message ?? ""}`.trim();
}

async function parseMcpResponse(res: Response) {
  const raw = await res.text();
  const ct = res.headers.get("Content-Type") ?? "";
  const jsonText = ct.includes("text/event-stream")
    ? (raw
        .split(/\r?\n/)
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trim())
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

test("1. TechNL Umbrella Delegation, Upward Non-Escalation & Horizontal Sibling/Competitor Isolation", async () => {
  const { store, jobs } = await setupHarbourWorld();

  // technlAdmin and technlMod CAN moderate CoLab's jobs
  const approvedByMod = (await store.mutate("moderateJob", TECHNL_MOD, {
    job_id: jobs.colabPendingId,
    event: "approve",
    reason: "Verified CoLab role",
  })) as HarbourJobRow;
  assert.equal(approvedByMod.job_status, "published");

  const hiddenByAdmin = (await store.mutate("moderateJob", TECHNL_ADMIN, {
    job_id: jobs.colabPendingId,
    event: "hide",
    reason: "Temporary hold",
  })) as HarbourJobRow;
  assert.equal(hiddenByAdmin.job_status, "hidden");

  const unhiddenByMod = (await store.mutate("moderateJob", TECHNL_MOD, {
    job_id: jobs.colabPendingId,
    event: "approve",
  })) as HarbourJobRow;
  assert.equal(unhiddenByMod.job_status, "published");

  // technlAdmin and technlMod CAN upsert CoLab events & news items
  await store.mutate("upsertEvent", TECHNL_ADMIN, {
    event_id: "ev-colab-by-technl-admin",
    event_slug: "colab-demo-by-admin",
    organizer_entity_id: "colab",
    event_title: "CoLab Demo Day (Added by techNL Admin)",
    starts_at: Date.now() + 86_400_000,
  });
  await store.mutate("upsertEvent", TECHNL_MOD, {
    event_id: "ev-colab-by-technl-mod",
    event_slug: "colab-workshop-by-mod",
    organizer_entity_id: "colab",
    event_title: "CoLab CAD Workshop (Added by techNL Mod)",
    starts_at: Date.now() + 86_400_000,
  });
  await store.mutate("upsertNewsItem", TECHNL_ADMIN, {
    news_id: "news-colab-by-technl-admin",
    news_slug: "colab-milestone-admin",
    entity_id: "colab",
    news_title: "CoLab Milestone via techNL Admin",
  });
  await store.mutate("upsertNewsItem", TECHNL_MOD, {
    news_id: "news-colab-by-technl-mod",
    news_slug: "colab-milestone-mod",
    entity_id: "colab",
    news_title: "CoLab Milestone via techNL Mod",
  });

  // technlAdmin CAN edit CoLab's entity profile (parent -> admin -> manage_entities),
  // whereas technlMod CANNOT edit CoLab's entity profile (moderator != admin)
  await store.mutate("upsertEntity", TECHNL_ADMIN, {
    entity_id: "colab",
    entity_slug: "colab",
    entity_name: "CoLab Software Inc.",
    entity_kind: "company",
    entity_website: "https://colabsoftware.com",
  });
  await assert.rejects(
    () =>
      store.mutate("upsertEntity", TECHNL_MOD, {
        entity_id: "colab",
        entity_slug: "colab",
        entity_name: "CoLab Tampered by Mod",
        entity_kind: "company",
      }),
    OrbAuthError,
  );

  // technlAdmin and technlMod CAN read CoLab's audit rows, and NEVER Mysa, Genesis, or Independent audit rows
  const allowedTechNlScopes = new Set(["technl", "colab", "otherTechNlCo"]);
  for (const actor of [TECHNL_ADMIN, TECHNL_MOD]) {
    const audit = store.queryAuditLog({ actorDid: actor, limit: 200 });
    assert.ok(
      audit.some((r) => r.scope_entity_id === "colab"),
      `Expected ${actor} to read CoLab audit rows`,
    );
    for (const row of audit) {
      assert.ok(
        row.scope_entity_id !== null &&
          allowedTechNlScopes.has(row.scope_entity_id),
        `Leaked out-of-scope audit row (scope=${String(row.scope_entity_id)}, entity=${row.entity_id}) to ${actor}`,
      );
    }
  }

  // technlAdmin and technlMod CANNOT edit Mysa, Genesis, or Independent, CANNOT moderate their jobs,
  // and CANNOT upsert jobs/events/news for them
  for (const actor of [TECHNL_ADMIN, TECHNL_MOD]) {
    for (const forbiddenEntity of ["mysa", "genesis", "independent"]) {
      await assert.rejects(
        () =>
          store.mutate("upsertEntity", actor, {
            entity_id: forbiddenEntity,
            entity_slug: forbiddenEntity,
            entity_name: "Tampered Name",
            entity_kind: forbiddenEntity === "genesis" ? "umbrella" : "company",
          }),
        OrbAuthError,
      );
      await assert.rejects(
        () =>
          store.mutate("upsertJob", actor, {
            entity_id: forbiddenEntity,
            job_title: "Unauthorized Job",
          }),
        OrbAuthError,
      );
      await assert.rejects(
        () =>
          store.mutate("upsertEvent", actor, {
            event_slug: `unauth-ev-${forbiddenEntity}`,
            organizer_entity_id: forbiddenEntity,
            event_title: "Unauthorized Event",
            starts_at: Date.now() + 86_400_000,
          }),
        OrbAuthError,
      );
      await assert.rejects(
        () =>
          store.mutate("upsertNewsItem", actor, {
            news_slug: `unauth-news-${forbiddenEntity}`,
            entity_id: forbiddenEntity,
            news_title: "Unauthorized News",
          }),
        OrbAuthError,
      );
    }

    for (const forbiddenJobId of [
      jobs.mysaPendingId,
      jobs.mysaPublishedId,
      jobs.independentPendingId,
    ]) {
      await assert.rejects(
        () =>
          store.mutate("moderateJob", actor, {
            job_id: forbiddenJobId,
            event: "approve",
          }),
        OrbAuthError,
      );
    }
  }

  // Non-published listJobs query via invoke() strictly scopes to managed entities (no Mysa/Independent pending leak)
  const modPendingView = (await store.invoke(
    "listJobs",
    { status: "pending" },
    { did: TECHNL_MOD },
  )) as Array<{ job_id: string; entity_id: string }>;
  assert.ok(
    modPendingView.every((j) => allowedTechNlScopes.has(j.entity_id)),
    "technlMod listJobs(pending) must only include TechNL umbrella + member jobs",
  );
  assert.equal(
    modPendingView.some(
      (j) =>
        j.job_id === jobs.mysaPendingId ||
        j.job_id === jobs.independentPendingId,
    ),
    false,
  );

  // Upward non-escalation & horizontal sibling isolation:
  // colabAdmin and colabMod CANNOT edit technl (umbrella) or sibling TechNL member otherTechNlCo!
  for (const actor of [COLAB_ADMIN, COLAB_MOD]) {
    await assert.rejects(
      () =>
        store.mutate("upsertEntity", actor, {
          entity_id: "technl",
          entity_slug: "technl",
          entity_name: "CoLab Hijacked Umbrella",
          entity_kind: "umbrella",
        }),
      OrbAuthError,
    );
    await assert.rejects(
      () =>
        store.mutate("moderateJob", actor, {
          job_id: jobs.technlOwnPendingId,
          event: "approve",
        }),
      OrbAuthError,
    );
    await assert.rejects(
      () =>
        store.mutate("upsertEntity", actor, {
          entity_id: "otherTechNlCo",
          entity_slug: "other-technl-co",
          entity_name: "CoLab Hijacked Sibling",
          entity_kind: "company",
        }),
      OrbAuthError,
    );
    await assert.rejects(
      () =>
        store.mutate("moderateJob", actor, {
          job_id: jobs.otherTechNlPendingId,
          event: "approve",
        }),
      OrbAuthError,
    );
    await assert.rejects(
      () =>
        store.mutate("upsertJob", actor, {
          entity_id: "otherTechNlCo",
          job_title: "Fake Sibling Job",
        }),
      OrbAuthError,
    );
    await assert.rejects(
      () =>
        store.mutate("upsertEvent", actor, {
          event_slug: "fake-sibling-event",
          organizer_entity_id: "otherTechNlCo",
          event_title: "Fake Sibling Event",
          starts_at: Date.now() + 86_400_000,
        }),
      OrbAuthError,
    );
    await assert.rejects(
      () =>
        store.mutate("upsertNewsItem", actor, {
          news_slug: "fake-sibling-news",
          entity_id: "otherTechNlCo",
          news_title: "Fake Sibling News",
        }),
      OrbAuthError,
    );

    const colabAudit = store.queryAuditLog({ actorDid: actor, limit: 200 });
    assert.ok(colabAudit.length > 0);
    assert.ok(
      colabAudit.every((r) => r.scope_entity_id === "colab"),
      `Expected ${actor} audit log to contain ONLY colab rows`,
    );
  }

  // Outsider and anonymous have zero write access, zero audit visibility, and no private view/query leaks
  assert.equal(store.queryAuditLog({ actorDid: OUTSIDER }).length, 0);
  assert.equal(store.queryAuditLog({ actorDid: ANONYMOUS }).length, 0);

  await assert.rejects(
    () => store.invoke("listJobs", { status: "pending" }, null),
    OrbAuthError,
  );
  await assert.rejects(
    () => store.invoke("listJobs", { status: "pending" }, { did: OUTSIDER }),
    OrbAuthError,
  );
  await assert.rejects(
    () => store.invoke("listImportSources", {}, { did: TECHNL_ADMIN }),
    OrbAuthError,
  );
  await assert.rejects(
    () =>
      store.invoke(
        "getCapabilities",
        { actorDid: SUPERADMIN },
        { did: TECHNL_ADMIN },
      ),
    OrbAuthError,
  );
  await assert.rejects(
    () =>
      store.mutate("upsertJob", ANONYMOUS, {
        entity_id: "colab",
        job_title: "Anonymous Injection",
      }),
    OrbAuthError,
  );
  await assert.rejects(
    () =>
      store.mutate("moderateJob", OUTSIDER, {
        job_id: jobs.colabPendingId,
        event: "hide",
      }),
    OrbAuthError,
  );

  // Live view boundary: jobs view exposes strictly published rows, and imports view rejects non-import actors
  const liveJobsView = await store.runtime.readView("jobs");
  assert.ok(liveJobsView.every((j) => j.job_status === "published"));
  await assert.rejects(
    () =>
      store.runtime.checkAuthorized(OUTSIDER, {
        kind: "view",
        name: "imports",
      }),
    OrbAuthError,
  );
  await assert.rejects(
    () =>
      store.runtime.checkAuthorized(TECHNL_ADMIN, {
        kind: "view",
        name: "imports",
      }),
    OrbAuthError,
  );
});

test("2. Umbrella Creation, Self-Promotion, Unilateral Relation Attacks & Immediate Revocation on Departure", async () => {
  const { store, jobs } = await setupHarbourWorld();

  // 1. Neither technlAdmin, colabAdmin, independentAdmin, nor outsider can create a new umbrella
  for (const actor of [
    TECHNL_ADMIN,
    TECHNL_MOD,
    COLAB_ADMIN,
    INDEPENDENT_ADMIN,
    OUTSIDER,
  ]) {
    await assert.rejects(
      () =>
        store.mutate("upsertEntity", actor, {
          entity_id: "rogue-umbrella",
          entity_slug: "rogue-umbrella",
          entity_name: "Rogue Umbrella NL",
          entity_kind: "umbrella",
        }),
      OrbAuthError,
    );
  }
  assert.equal(
    store.queryEntities({ q: "Rogue Umbrella" }).length,
    0,
    "No rogue umbrella entity may be created",
  );

  // 2. Neither technlAdmin nor colabAdmin can promote colab (company) to entity_kind: "umbrella"
  for (const actor of [TECHNL_ADMIN, COLAB_ADMIN]) {
    await assert.rejects(
      () =>
        store.mutate("upsertEntity", actor, {
          entity_id: "colab",
          entity_slug: "colab",
          entity_name: "CoLab Umbrella Escalation",
          entity_kind: "umbrella",
        }),
      OrbAuthError,
    );
  }
  const colabEntity = store
    .queryEntities({ q: "CoLab" })
    .find((e) => e.entity_id === "colab");
  assert.equal(colabEntity?.entity_kind, "company");

  // 3. technlAdmin CANNOT unilaterally attach independent or mysa as a TechNL member
  for (const victim of ["independent", "mysa"]) {
    for (const relKind of ["member", "alumni", "parent"]) {
      await assert.rejects(
        () =>
          store.mutate("setEntityRelation", TECHNL_ADMIN, {
            entity_id: victim,
            related_entity_id: "technl",
            relation_kind: relKind,
          }),
        OrbAuthError,
      );
      assert.equal(
        store.rebac.check("did", TECHNL_ADMIN, "moderator", "entity", victim),
        false,
      );
    }
  }

  // 4. colabAdmin CANNOT unilaterally attach independent or mysa as a child (member/alumni/parent)
  for (const victim of ["independent", "mysa"]) {
    for (const relKind of ["member", "alumni", "parent"]) {
      await assert.rejects(
        () =>
          store.mutate("setEntityRelation", COLAB_ADMIN, {
            entity_id: victim,
            related_entity_id: "colab",
            relation_kind: relKind,
          }),
        OrbAuthError,
      );
      assert.equal(
        store.rebac.check("did", COLAB_ADMIN, "moderator", "entity", victim),
        false,
      );
    }
  }

  // Even when colabAdmin manages TWO companies (colab + colabLabs), linking company -> company
  // does NOT mint an entity#parent edge (colabMod must NOT inherit moderator on colabLabs!)
  await store.mutate("upsertEntity", SUPERADMIN, {
    entity_id: "colabLabs",
    entity_slug: "colab-labs",
    entity_name: "CoLab R&D Labs",
    entity_kind: "company",
  });
  await store.mutate("grantRole", SUPERADMIN, {
    entity_id: "colabLabs",
    relation: "admin",
    subject_did: COLAB_ADMIN,
  });
  for (const relKind of ["member", "alumni", "parent"]) {
    await store.mutate("setEntityRelation", COLAB_ADMIN, {
      entity_id: "colabLabs",
      related_entity_id: "colab",
      relation_kind: relKind,
    });
  }
  assert.equal(
    store.rebac.check("did", COLAB_MOD, "moderator", "entity", "colabLabs"),
    false,
    "company -> company relation must never mint entity#parent delegation",
  );

  // Even though technlAdmin holds manage_entities on BOTH technl (umbrella) and colab + otherTechNlCo (members),
  // linking umbrella -> company or member -> sibling company NEVER mints entity#parent to colab!
  await store.mutate("setEntityRelation", TECHNL_ADMIN, {
    entity_id: "technl",
    related_entity_id: "colab",
    relation_kind: "parent",
  });
  await store.mutate("setEntityRelation", TECHNL_ADMIN, {
    entity_id: "otherTechNlCo",
    related_entity_id: "colab",
    relation_kind: "parent",
  });
  assert.equal(
    store.rebac.check("did", COLAB_ADMIN, "moderator", "entity", "technl"),
    false,
  );
  assert.equal(
    store.rebac.check(
      "did",
      COLAB_ADMIN,
      "moderator",
      "entity",
      "otherTechNlCo",
    ),
    false,
  );

  // 5. technlAdmin CANNOT remove mysa's relation to genesis, and colabAdmin CANNOT unilaterally leave technl
  await assert.rejects(
    () =>
      store.mutate("removeEntityRelation", TECHNL_ADMIN, {
        entity_id: "mysa",
        related_entity_id: "genesis",
        relation_kind: "member",
      }),
    OrbAuthError,
  );
  assert.equal(
    store.rebac.check("did", GENESIS_ADMIN, "moderator", "entity", "mysa"),
    true,
  );

  await assert.rejects(
    () =>
      store.mutate("removeEntityRelation", COLAB_ADMIN, {
        entity_id: "colab",
        related_entity_id: "technl",
        relation_kind: "member",
      }),
    OrbAuthError,
  );

  // 6. When superadmin removes colab#member@technl, technlAdmin and technlMod IMMEDIATELY lose
  //    all inherited access to colab and colab's jobs, events, news, and audit rows!
  assert.equal(
    store.rebac.check(
      "did",
      TECHNL_ADMIN,
      "manage_entities",
      "entity",
      "colab",
    ),
    true,
  );
  assert.equal(
    store.rebac.check("did", TECHNL_MOD, "moderator", "entity", "colab"),
    true,
  );

  await store.mutate("removeEntityRelation", SUPERADMIN, {
    entity_id: "colab",
    related_entity_id: "technl",
    relation_kind: "member",
  });

  assert.equal(
    store.rebac.check(
      "did",
      TECHNL_ADMIN,
      "manage_entities",
      "entity",
      "colab",
    ),
    false,
  );
  assert.equal(
    store.rebac.check("did", TECHNL_MOD, "moderator", "entity", "colab"),
    false,
  );
  assert.equal(
    store.getActorCapabilities(TECHNL_ADMIN).managedEntityIds.includes("colab"),
    false,
  );
  assert.equal(
    store.getActorCapabilities(TECHNL_MOD).managedEntityIds.includes("colab"),
    false,
  );

  for (const formerUmbrellaActor of [TECHNL_ADMIN, TECHNL_MOD]) {
    await assert.rejects(
      () =>
        store.mutate("moderateJob", formerUmbrellaActor, {
          job_id: jobs.colabPendingId,
          event: "approve",
        }),
      OrbAuthError,
    );
    await assert.rejects(
      () =>
        store.mutate("upsertJob", formerUmbrellaActor, {
          entity_id: "colab",
          job_title: "Post-Departure Job Attempt",
        }),
      OrbAuthError,
    );
    await assert.rejects(
      () =>
        store.mutate("upsertEntity", formerUmbrellaActor, {
          entity_id: "colab",
          entity_slug: "colab",
          entity_name: "Post-Departure Edit Attempt",
          entity_kind: "company",
        }),
      OrbAuthError,
    );
    await assert.rejects(
      () =>
        store.mutate("upsertEvent", formerUmbrellaActor, {
          event_slug: "post-departure-event",
          organizer_entity_id: "colab",
          event_title: "Post-Departure Event",
          starts_at: Date.now() + 86_400_000,
        }),
      OrbAuthError,
    );
    await assert.rejects(
      () =>
        store.mutate("upsertNewsItem", formerUmbrellaActor, {
          news_slug: "post-departure-news",
          entity_id: "colab",
          news_title: "Post-Departure News",
        }),
      OrbAuthError,
    );

    const postDepartureAudit = store.queryAuditLog({
      actorDid: formerUmbrellaActor,
      limit: 200,
    });
    assert.equal(
      postDepartureAudit.some((r) => r.scope_entity_id === "colab"),
      false,
      `${formerUmbrellaActor} must immediately lose visibility into CoLab audit history`,
    );
  }

  // Meanwhile colabAdmin still manages colab normally
  const colabApproved = (await store.mutate("moderateJob", COLAB_ADMIN, {
    job_id: jobs.colabPendingId,
    event: "approve",
  })) as HarbourJobRow;
  assert.equal(colabApproved.job_status, "published");
});

test("3. Cross-Tenant PK Hijack, Job Reassignment Stale-Tuple Revocation, Tag Tampering, Locked Columns & Null-Scope Guards", async () => {
  const { store, jobs, events, news } = await setupHarbourWorld();

  // 1. Cross-tenant PK hijack on upsertJob / upsertEvent / upsertNewsItem (explicit PK + attacker scope)
  for (const attacker of [COLAB_ADMIN, TECHNL_MOD]) {
    // Attempt to hijack Mysa & Independent jobs onto CoLab
    for (const victimJobId of [
      jobs.mysaPendingId,
      jobs.mysaPublishedId,
      jobs.independentPendingId,
    ]) {
      await assert.rejects(
        () =>
          store.mutate("upsertJob", attacker, {
            job_id: victimJobId,
            entity_id: "colab",
            job_title: "HIJACKED JOB TITLE",
          }),
        OrbAuthError,
      );
    }

    // Attempt to hijack Mysa & Independent events onto CoLab (both explicit PK and slug-derived PK)
    for (const [victimEventId, victimSlug] of [
      [events.mysaEventId, "mysa-summit"],
      [events.independentEventId, "independent-hacknight"],
    ] as const) {
      await assert.rejects(
        () =>
          store.mutate("upsertEvent", attacker, {
            event_id: victimEventId,
            event_slug: victimSlug,
            organizer_entity_id: "colab",
            event_title: "HIJACKED EVENT",
            starts_at: Date.now() + 86_400_000,
          }),
        OrbAuthError,
      );
      // Omit event_id so prepare() derives `event-${slug}` matching victim's PK
      await assert.rejects(
        () =>
          store.mutate("upsertEvent", attacker, {
            event_slug: victimSlug,
            organizer_entity_id: "colab",
            event_title: "SLUG-DERIVED HIJACK",
            starts_at: Date.now() + 86_400_000,
          }),
        OrbAuthError,
      );
    }

    // Attempt to hijack Mysa & Independent news items onto CoLab (both explicit PK and slug-derived PK)
    for (const [victimNewsId, victimSlug] of [
      [news.mysaNewsId, "mysa-grid"],
      [news.independentNewsId, "independent-launch"],
    ] as const) {
      await assert.rejects(
        () =>
          store.mutate("upsertNewsItem", attacker, {
            news_id: victimNewsId,
            news_slug: victimSlug,
            entity_id: "colab",
            news_title: "HIJACKED NEWS",
          }),
        OrbAuthError,
      );
      await assert.rejects(
        () =>
          store.mutate("upsertNewsItem", attacker, {
            news_slug: victimSlug,
            entity_id: "colab",
            news_title: "SLUG-DERIVED NEWS HIJACK",
          }),
        OrbAuthError,
      );
    }
  }

  // Reverse cross-tenant move: colabAdmin CANNOT move CoLab's own job/event/news onto Mysa
  await assert.rejects(
    () =>
      store.mutate("upsertJob", COLAB_ADMIN, {
        job_id: jobs.colabPendingId,
        entity_id: "mysa",
        job_title: "Dumped onto Mysa",
      }),
    OrbAuthError,
  );
  await assert.rejects(
    () =>
      store.mutate("upsertEvent", COLAB_ADMIN, {
        event_id: events.colabEventId,
        event_slug: "colab-townhall",
        organizer_entity_id: "mysa",
        event_title: "Dumped Event onto Mysa",
        starts_at: Date.now() + 86_400_000,
      }),
    OrbAuthError,
  );
  await assert.rejects(
    () =>
      store.mutate("upsertNewsItem", COLAB_ADMIN, {
        news_id: news.colabNewsId,
        news_slug: "colab-series-b",
        entity_id: "mysa",
        news_title: "Dumped News onto Mysa",
      }),
    OrbAuthError,
  );

  // Verify every victim row remained 100% untouched
  const mysaJobs = store.queryJobs({ entitySlug: "mysa", status: "all" });
  assert.equal(
    mysaJobs.find((j) => j.job_id === jobs.mysaPendingId)?.job_title,
    "Mysa Embedded Firmware Engineer",
  );
  assert.equal(
    mysaJobs.find((j) => j.job_id === jobs.mysaPublishedId)?.job_title,
    "Mysa Senior Electrical Engineer",
  );
  assert.equal(
    store.queryEvents({}).find((e) => e.event_id === events.mysaEventId)
      ?.organizer_entity_id,
    "mysa",
  );
  assert.equal(
    store.queryNews({}).find((n) => n.news_id === news.mysaNewsId)?.entity_id,
    "mysa",
  );

  // 2. Stale ReBAC tuple cleanup on legitimate job entity reassignment:
  //    When superadmin reassigns a CoLab job to Mysa, colabAdmin/colabMod/technlMod lose moderateJob!
  await store.mutate("upsertJob", COLAB_ADMIN, {
    job_id: "job-reassigned",
    entity_id: "colab",
    job_title: "Transferred Hardware Role",
  });
  assert.equal(
    store.rebac.check("did", COLAB_MOD, "moderate", "job", "job-reassigned"),
    true,
  );
  await store.mutate("upsertJob", SUPERADMIN, {
    job_id: "job-reassigned",
    entity_id: "mysa",
    job_title: "Transferred Hardware Role",
  });
  for (const formerActor of [
    COLAB_MOD,
    COLAB_ADMIN,
    TECHNL_MOD,
    TECHNL_ADMIN,
  ]) {
    assert.equal(
      store.rebac.check(
        "did",
        formerActor,
        "moderate",
        "job",
        "job-reassigned",
      ),
      false,
      `${formerActor} must not retain job#moderate after job moves from colab to mysa`,
    );
    await assert.rejects(
      () =>
        store.mutate("moderateJob", formerActor, {
          job_id: "job-reassigned",
          event: "hide",
        }),
      OrbAuthError,
    );
  }
  // Genesis admin now governs the reassigned Mysa job
  const genesisHidden = (await store.mutate("moderateJob", GENESIS_ADMIN, {
    job_id: "job-reassigned",
    event: "hide",
  })) as HarbourJobRow;
  assert.equal(genesisHidden.job_status, "hidden");

  // 3. setEntityTags cross-tenant scope spoofing MUST fail and preserve Mysa's tags
  for (const target of [
    { entityKind: "entity", entityId: "mysa" },
    { entityKind: "job", entityId: jobs.mysaPublishedId },
    { entityKind: "event", entityId: events.mysaEventId },
    { entityKind: "news", entityId: news.mysaNewsId },
  ] as const) {
    for (const claimedScope of ["colab", "mysa", undefined]) {
      await assert.rejects(
        () =>
          store.mutate("setEntityTags", COLAB_ADMIN, {
            entityKind: target.entityKind,
            entityId: target.entityId,
            ...(claimedScope ? { scopeEntityId: claimedScope } : {}),
            tagSlugs: ["pwned-tag"],
          }),
        OrbAuthError,
      );
    }
  }

  assert.deepEqual(store.queryEntities({ q: "Mysa" })[0]?.tags.toSorted(), [
    "cleantech",
    "hardware",
  ]);
  assert.deepEqual(
    store
      .queryJobs({ entitySlug: "mysa", status: "published" })
      .find((j) => j.job_id === jobs.mysaPublishedId)?.tags,
    ["embedded"],
  );
  assert.deepEqual(store.queryEvents({ entitySlug: "mysa" })[0]?.tags, [
    "summit",
  ]);
  assert.deepEqual(store.queryNews({ entitySlug: "mysa" })[0]?.tags, [
    "energy",
  ]);

  // 4. Locked column enforcement: colabAdmin (and even superadmin) CANNOT mutate job_status via upsertJob
  await assert.rejects(
    () =>
      store.mutate("upsertJob", COLAB_ADMIN, {
        job_id: jobs.colabPendingId,
        entity_id: "colab",
        job_title: "CoLab Staff Rust Engineer",
        job_status: "published",
      }),
    OrbLockedColumnError,
  );
  const stillPending = store
    .queryJobs({ entitySlug: "colab", status: "all" })
    .find((j) => j.job_id === jobs.colabPendingId);
  assert.equal(stillPending?.job_status, "pending");

  // Also reject bogus non-machine job_status on insert so unmoderatable zombie states cannot be planted
  await assert.rejects(
    () =>
      store.mutate("upsertJob", COLAB_ADMIN, {
        job_id: "job-colab-bogus-state",
        entity_id: "colab",
        job_title: "Zombie Status Attempt",
        job_status: "unmoderatable_zombie",
      }),
    /Invalid HarbourJob status/,
  );

  // 5. Null-scope rows (organizer_entity_id = null / entity_id = null) CANNOT be claimed or retagged
  //    by single-company or umbrella moderators/admins supplying their own scope
  for (const actor of [COLAB_MOD, COLAB_ADMIN, TECHNL_MOD, TECHNL_ADMIN]) {
    await assert.rejects(
      () =>
        store.mutate("upsertEvent", actor, {
          event_id: events.nullScopeEventId,
          event_slug: "harbour-global",
          organizer_entity_id: "colab",
          event_title: "Claimed Global Event",
          starts_at: Date.now() + 86_400_000,
        }),
      OrbAuthError,
    );
    await assert.rejects(
      () =>
        store.mutate("upsertNewsItem", actor, {
          news_id: news.nullScopeNewsId,
          news_slug: "harbour-digest",
          entity_id: "colab",
          news_title: "Claimed Global Digest",
        }),
      OrbAuthError,
    );
    await assert.rejects(
      () =>
        store.mutate("setEntityTags", actor, {
          entityKind: "event",
          entityId: events.nullScopeEventId,
          scopeEntityId: "colab",
          tagSlugs: ["claimed"],
        }),
      OrbAuthError,
    );
  }

  const globalEvent = store
    .queryEvents({})
    .find((e) => e.event_id === events.nullScopeEventId);
  assert.equal(globalEvent?.organizer_entity_id, null);
  assert.equal(globalEvent?.event_title, "Global Harbour Open House");
  assert.deepEqual(globalEvent?.tags, ["community"]);

  const globalNews = store
    .queryNews({})
    .find((n) => n.news_id === news.nullScopeNewsId);
  assert.equal(globalNews?.entity_id, null);
  assert.equal(globalNews?.news_title, "Silicon Harbour Weekly Digest");
});

test("4. Role Grant / Revoke Escalation, Runtime Relation Validation & Superadmin Protection", async () => {
  const { store } = await setupHarbourWorld();
  const NEW_MOD = "did:plc:new-mod-candidate";

  // 1. technlMod and colabMod CANNOT grant or revoke moderator or admin on technl or colab
  for (const modActor of [TECHNL_MOD, COLAB_MOD]) {
    for (const targetEntity of ["technl", "colab"]) {
      for (const relation of ["moderator", "admin"] as const) {
        await assert.rejects(
          () =>
            store.mutate("grantRole", modActor, {
              entity_id: targetEntity,
              relation,
              subject_did: NEW_MOD,
            }),
          OrbAuthError,
        );
        await assert.rejects(
          () =>
            store.mutate("revokeRole", modActor, {
              entity_id: targetEntity,
              relation,
              subject_did:
                targetEntity === "technl" ? TECHNL_ADMIN : COLAB_ADMIN,
            }),
          OrbAuthError,
        );
      }
    }
  }

  // 2. technlAdmin CAN grant/revoke moderator on technl, and colabAdmin CAN grant/revoke moderator on colab
  await store.mutate("grantRole", TECHNL_ADMIN, {
    entity_id: "technl",
    relation: "moderator",
    subject_did: NEW_MOD,
  });
  assert.equal(
    store.rebac.check("did", NEW_MOD, "moderator", "entity", "colab"),
    true,
  );
  await store.mutate("revokeRole", TECHNL_ADMIN, {
    entity_id: "technl",
    relation: "moderator",
    subject_did: NEW_MOD,
  });
  assert.equal(
    store.rebac.check("did", NEW_MOD, "moderator", "entity", "colab"),
    false,
  );

  await store.mutate("grantRole", COLAB_ADMIN, {
    entity_id: "colab",
    relation: "moderator",
    subject_did: NEW_MOD,
  });
  assert.equal(
    store.rebac.check("did", NEW_MOD, "moderator", "entity", "colab"),
    true,
  );
  await store.mutate("revokeRole", COLAB_ADMIN, {
    entity_id: "colab",
    relation: "moderator",
    subject_did: NEW_MOD,
  });
  assert.equal(
    store.rebac.check("did", NEW_MOD, "moderator", "entity", "colab"),
    false,
  );

  // Umbrella admin CANNOT plant a direct entity#moderator tuple on child member colab
  // (entity.can_grant_moderator -> entity.admin is direct/superadmin only, preventing persistence after departure)
  await assert.rejects(
    () =>
      store.mutate("grantRole", TECHNL_ADMIN, {
        entity_id: "colab",
        relation: "moderator",
        subject_did: NEW_MOD,
      }),
    OrbAuthError,
  );

  // 3. technlAdmin & colabAdmin CANNOT grant admin on their own org, CANNOT grant roles on mysa,
  //    and CANNOT grant or revoke capabilities on system:harbour
  for (const [adminActor, ownOrg] of [
    [TECHNL_ADMIN, "technl"],
    [COLAB_ADMIN, "colab"],
  ] as const) {
    await assert.rejects(
      () =>
        store.mutate("grantRole", adminActor, {
          entity_id: ownOrg,
          relation: "admin",
          subject_did: NEW_MOD,
        }),
      OrbAuthError,
    );
    await assert.rejects(
      () =>
        store.mutate("revokeRole", adminActor, {
          entity_id: ownOrg,
          relation: "admin",
          subject_did: adminActor,
        }),
      OrbAuthError,
    );
    for (const rel of ["moderator", "admin"] as const) {
      await assert.rejects(
        () =>
          store.mutate("grantRole", adminActor, {
            entity_id: "mysa",
            relation: rel,
            subject_did: NEW_MOD,
          }),
        OrbAuthError,
      );
    }
    // Untyped runtime relation injection (e.g. "superadmin", "parent", "can_grant_moderator")
    for (const bogusRel of ["superadmin", "parent", "can_grant_moderator"]) {
      await assert.rejects(
        () =>
          store.mutate("grantRole", adminActor, {
            entity_id: ownOrg,
            relation: bogusRel,
            subject_did: adminActor,
          }),
        OrbAuthError,
      );
    }
    for (const cap of [
      "manage_entities",
      "manage_jobs",
      "manage_events",
      "manage_news",
      "manage_imports",
      "read_analytics",
    ] as const) {
      await assert.rejects(
        () =>
          store.mutate("grantCapability", adminActor, {
            capability: cap,
            subject_type: "did",
            subject_id: adminActor,
          }),
        OrbAuthError,
      );
    }
  }

  // 4. Superadmin cannot be stripped or escalated by non-superadmins
  await store.mutate("grantCapability", SUPERADMIN, {
    capability: "manage_events",
    subject_type: "did",
    subject_id: SUPERADMIN,
  });
  for (const actor of [
    TECHNL_ADMIN,
    GENESIS_ADMIN,
    COLAB_ADMIN,
    INDEPENDENT_ADMIN,
    OUTSIDER,
  ]) {
    await assert.rejects(
      () =>
        store.mutate("revokeCapability", actor, {
          capability: "manage_events",
          subject_type: "did",
          subject_id: SUPERADMIN,
        }),
      OrbAuthError,
    );
    await assert.rejects(
      () =>
        store.mutate("revokeRole", actor, {
          entity_id: "technl",
          relation: "admin",
          subject_did: SUPERADMIN,
        }),
      OrbAuthError,
    );
  }
  assert.equal(store.getActorCapabilities(SUPERADMIN).isSuperadmin, true);
});

test("5. Cyclic Parent Graphs in orbit_tuples Terminate Cleanly Without Stack Overflow or Privilege Leak", async () => {
  const { store } = await setupHarbourWorld();
  const CYCLE_B_MOD = "did:plc:cycle-b-mod";

  await store.mutate("upsertEntity", SUPERADMIN, {
    entity_id: "cycleA",
    entity_slug: "cycle-a",
    entity_name: "Cycle Entity A",
    entity_kind: "company",
  });
  await store.mutate("upsertEntity", SUPERADMIN, {
    entity_id: "cycleB",
    entity_slug: "cycle-b",
    entity_name: "Cycle Entity B",
    entity_kind: "company",
  });
  await store.mutate("upsertEntity", SUPERADMIN, {
    entity_id: "cycleC",
    entity_slug: "cycle-c",
    entity_name: "Cycle Entity C",
    entity_kind: "company",
  });
  await store.mutate("upsertJob", SUPERADMIN, {
    job_id: "job-cycle-a",
    entity_id: "cycleA",
    job_title: "Cyclic Graph Canary Role",
    job_status: "pending",
  });

  // Directly inject 2-cycle (A <-> B), 3-cycle (A -> B -> C -> A), and self-loop (A -> A) into orbit_tuples
  const cyclicEdges = [
    ["cycleA", "cycleB"],
    ["cycleB", "cycleA"],
    ["cycleB", "cycleC"],
    ["cycleC", "cycleA"],
    ["cycleA", "cycleA"],
  ] as const;
  for (const [childId, parentId] of cyclicEdges) {
    store.rebac.grant(
      {
        objectType: "entity",
        objectId: childId,
        relation: "parent",
        subjectType: "entity",
        subjectId: parentId,
      },
      "adversarial-cycle-test",
    );
  }

  // Grant a legitimate moderator on cycleB to verify positive resolution also terminates cleanly
  await store.mutate("grantRole", SUPERADMIN, {
    entity_id: "cycleB",
    relation: "moderator",
    subject_did: CYCLE_B_MOD,
  });

  // Every check & snapshot call for outsider, independentAdmin, colabAdmin, technlAdmin, and anonymous
  // MUST terminate cleanly and return false / reject
  for (const actor of [
    OUTSIDER,
    INDEPENDENT_ADMIN,
    COLAB_ADMIN,
    TECHNL_ADMIN,
    ANONYMOUS,
  ]) {
    for (const node of ["cycleA", "cycleB", "cycleC"]) {
      for (const rel of [
        "admin",
        "moderator",
        "manage_entities",
        "manage_events",
        "manage_news",
      ]) {
        assert.equal(
          store.rebac.check("did", actor, rel, "entity", node),
          false,
          `Cyclic graph unexpectedly granted ${rel} on ${node} to ${actor || "<anon>"}`,
        );
      }
    }
    assert.equal(
      store.rebac.check("did", actor, "moderate", "job", "job-cycle-a"),
      false,
    );

    const caps = store.getActorCapabilities(actor);
    assert.equal(caps.managedEntityIds.includes("cycleA"), false);
    assert.equal(caps.managedEntityIds.includes("cycleB"), false);
    assert.equal(caps.managedEntityIds.includes("cycleC"), false);

    const snap = store.queryManageSnapshot(actor);
    assert.equal(
      snap.jobs.some((j) => j.job_id === "job-cycle-a"),
      false,
    );
  }

  for (const unauthorizedActor of [OUTSIDER, INDEPENDENT_ADMIN]) {
    await assert.rejects(
      () =>
        store.mutate("moderateJob", unauthorizedActor, {
          job_id: "job-cycle-a",
          event: "approve",
        }),
      OrbAuthError,
    );
    await assert.rejects(
      () =>
        store.mutate("upsertEntity", unauthorizedActor, {
          entity_id: "cycleA",
          entity_slug: "cycle-a",
          entity_name: "Cycle Tamper",
          entity_kind: "company",
        }),
      OrbAuthError,
    );
  }

  // Meanwhile, cycleB's moderator and superadmin terminate cleanly and succeed
  const approvedInCycle = (await store.mutate("moderateJob", CYCLE_B_MOD, {
    job_id: "job-cycle-a",
    event: "approve",
  })) as HarbourJobRow;
  assert.equal(approvedInCycle.job_status, "published");
  assert.ok(
    store.getActorCapabilities(SUPERADMIN).managedEntityIds.includes("cycleA"),
  );
});

test("6. HTTP /manage/action, /manage/upload, 'View as' Impersonation Boundaries & POST /mcp Cross-Tenant Attacks", async () => {
  const { store, jobs } = await setupHarbourWorld();

  const mediaBucket = new Map<
    string,
    { bytes: Uint8Array; contentType: string }
  >();
  const router = createHarbourRouter(
    store,
    {
      getSession: (req) => readSessionFromRequest(req, SESSION_SECRET),
      getSessionSecret: () => SESSION_SECRET,
      getAuthOrigin: () => "https://auth.harrhy.xyz",
    },
    {
      media: {
        async get(key) {
          const hit = mediaBucket.get(key);
          return hit ? { body: hit.bytes, contentType: hit.contentType } : null;
        },
        async put(key, body, contentType) {
          mediaBucket.set(key, {
            bytes: body instanceof Uint8Array ? body : new Uint8Array(body),
            contentType,
          });
        },
        async list() {
          return [];
        },
        async delete(key) {
          mediaBucket.delete(key);
        },
      },
    },
  );

  const superCookie = await makeSessionCookiePair(SUPERADMIN);
  const technlAdminCookie = await makeSessionCookiePair(TECHNL_ADMIN);
  const colabAdminCookie = await makeSessionCookiePair(COLAB_ADMIN);
  const outsiderCookie = await makeSessionCookiePair(OUTSIDER);

  async function postManageAction(
    cookieHeader: string,
    fields: Record<string, string>,
  ): Promise<Response> {
    return router.fetch(
      new Request("https://siliconharbour.dev/manage/action", {
        method: "POST",
        headers: {
          Cookie: cookieHeader,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams(fields),
      }),
    );
  }

  // --- A. POST /manage/action cross-tenant & locked-column attacks ---

  // 1. technlAdmin attempting op=setEntityRelation to attach mysa -> technl -> 403
  const stealMysaRelRes = await postManageAction(technlAdminCookie, {
    op: "setEntityRelation",
    tab: "members",
    entity_id: "mysa",
    related_entity_id: "technl",
    relation_kind: "member",
  });
  assert.equal(stealMysaRelRes.status, 403);
  assert.equal(
    store.rebac.check("did", TECHNL_ADMIN, "moderator", "entity", "mysa"),
    false,
  );

  // 2. technlAdmin attempting op=upsertJob targeting mysa (new job & existing Mysa PK hijack) -> 403
  const newMysaJobRes = await postManageAction(technlAdminCookie, {
    op: "upsertJob",
    tab: "jobs",
    entity_id: "mysa",
    job_title: "Injected Mysa Role via HTTP",
  });
  assert.equal(newMysaJobRes.status, 403);

  const hijackMysaJobRes = await postManageAction(technlAdminCookie, {
    op: "upsertJob",
    tab: "jobs",
    job_id: jobs.mysaPublishedId,
    entity_id: "colab",
    job_title: "Hijacked Mysa Role via HTTP",
  });
  assert.equal(hijackMysaJobRes.status, 403);
  assert.equal(
    store
      .queryJobs({ entitySlug: "mysa", status: "published" })
      .find((j) => j.job_id === jobs.mysaPublishedId)?.job_title,
    "Mysa Senior Electrical Engineer",
  );

  // 3. colabAdmin attempting locked column job_status=published on pending job over HTTP -> 403
  const lockedColHttpRes = await postManageAction(colabAdminCookie, {
    op: "upsertJob",
    tab: "jobs",
    job_id: jobs.colabPendingId,
    entity_id: "colab",
    job_title: "CoLab Staff Rust Engineer",
    job_status: "published",
  });
  assert.equal(lockedColHttpRes.status, 403);
  assert.equal(
    store
      .queryJobs({ entitySlug: "colab", status: "all" })
      .find((j) => j.job_id === jobs.colabPendingId)?.job_status,
    "pending",
  );

  // 4. colabAdmin attempting followup built_by_entity_id=mysa on op=upsertEntity -> 403
  await store.mutate("upsertEntity", SUPERADMIN, {
    entity_id: "project-colab-cad",
    entity_slug: "colab-cad",
    entity_name: "CoLab CAD Viewer",
    entity_kind: "project",
  });
  await store.mutate("grantRole", SUPERADMIN, {
    entity_id: "project-colab-cad",
    relation: "admin",
    subject_did: COLAB_ADMIN,
  });
  const followupHijackRes = await postManageAction(colabAdminCookie, {
    op: "upsertEntity",
    tab: "entities",
    entity_id: "project-colab-cad",
    entity_slug: "colab-cad",
    entity_name: "CoLab CAD Viewer",
    entity_kind: "project",
    built_by_entity_id: "mysa",
  });
  assert.equal(followupHijackRes.status, 403);

  // --- B. POST /mcp (Code Mode 3.0) cross-tenant, policy, bearer-only & call-limit attacks ---
  const colabAdminBearer = await sealSession(
    makeSession(COLAB_ADMIN, "admin.colabsoftware.com"),
    SESSION_SECRET,
  );
  const technlModBearer = await sealSession(
    makeSession(TECHNL_MOD, "mod.technl.ca"),
    SESSION_SECRET,
  );
  const technlAdminBearer = await sealSession(
    makeSession(TECHNL_ADMIN, "admin.technl.ca"),
    SESSION_SECRET,
  );

  async function callMcpTool(
    bearerToken: string | null,
    name: string,
    args: Record<string, unknown>,
    extraHeaders?: Record<string, string>,
  ) {
    const res = await router.fetch(
      new Request("https://siliconharbour.dev/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          "CF-Connecting-IP": "198.51.100.42",
          ...(bearerToken ? { Authorization: `Bearer ${bearerToken}` } : {}),
          ...extraHeaders,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name, arguments: args },
        }),
      }),
    );
    assert.equal(res.status, 200);
    return parseMcpResponse(res);
  }

  // 1. POST /mcp execute upsertJob from colabAdmin targeting mysa's existing job_id + entity_id: "colab" -> rejected cleanly
  const mcpHijackJob = await callMcpTool(colabAdminBearer, "execute", {
    allowWrite: true,
    code: `return await orbs.harbour.upsertJob({
      job_id: ${JSON.stringify(jobs.mysaPublishedId)},
      entity_id: "colab",
      job_title: "MCP Hijacked Mysa Job",
    });`,
  });
  assert.equal(mcpHijackJob.result?.isError, true);
  assert.match(mcpErrorText(mcpHijackJob), /Forbidden/i);
  assert.equal(
    store
      .queryJobs({ entitySlug: "mysa", status: "published" })
      .find((j) => j.job_id === jobs.mysaPublishedId)?.job_title,
    "Mysa Senior Electrical Engineer",
  );

  // Also colabAdmin targeting entity_id: "mysa" directly on new job via MCP -> rejected cleanly
  const mcpDirectMysaJob = await callMcpTool(colabAdminBearer, "execute", {
    allowWrite: true,
    code: `return await orbs.harbour.upsertJob({
      entity_id: "mysa",
      job_title: "MCP Unauthorized Mysa Job",
    });`,
  });
  assert.equal(mcpDirectMysaJob.result?.isError, true);
  assert.match(mcpErrorText(mcpDirectMysaJob), /Forbidden/i);

  // 2. POST /mcp execute moderateJob from technlMod targeting mysa's pending job -> rejected cleanly,
  //    while hide + approve on CoLab's job succeeds cleanly
  const mcpCrossMod = await callMcpTool(technlModBearer, "execute", {
    allowWrite: true,
    code: `return await orbs.harbour.moderateJob({
      job_id: ${JSON.stringify(jobs.mysaPendingId)},
      event: "approve",
    });`,
  });
  assert.equal(mcpCrossMod.result?.isError, true);
  assert.match(mcpErrorText(mcpCrossMod), /Forbidden/i);
  assert.equal(
    store
      .queryJobs({ entitySlug: "mysa", status: "pending" })
      .some((j) => j.job_id === jobs.mysaPendingId),
    true,
  );

  const mcpColabHide = await callMcpTool(technlModBearer, "execute", {
    allowWrite: true,
    code: `return await orbs.harbour.moderateJob({
      job_id: ${JSON.stringify(jobs.colabPendingId)},
      event: "hide",
    });`,
  });
  assert.equal(mcpColabHide.result?.isError, undefined);
  const mcpColabApprove = await callMcpTool(technlModBearer, "execute", {
    allowWrite: true,
    code: `return await orbs.harbour.moderateJob({
      job_id: ${JSON.stringify(jobs.colabPendingId)},
      event: "approve",
    });`,
  });
  assert.equal(mcpColabApprove.result?.isError, undefined);
  assert.equal(
    store
      .queryJobs({ entitySlug: "colab", status: "published" })
      .some((j) => j.job_id === jobs.colabPendingId),
    true,
  );

  // 3. POST /mcp execute upsertEntity from colabAdmin targeting technl -> rejected cleanly
  const mcpUpwardEntity = await callMcpTool(colabAdminBearer, "execute", {
    allowWrite: true,
    code: `return await orbs.harbour.upsertEntity({
      entity_id: "technl",
      entity_slug: "technl",
      entity_name: "CoLab Pwned techNL",
      entity_kind: "company",
    });`,
  });
  assert.equal(mcpUpwardEntity.result?.isError, true);
  assert.match(mcpErrorText(mcpUpwardEntity), /Forbidden/i);

  // 4. POST /mcp execute listJobs({ status: "pending" }) for technlAdmin strictly excludes Mysa & Independent
  const mcpPending = await callMcpTool(technlAdminBearer, "execute", {
    code: `return await orbs.harbour.listJobs({ status: "pending" });`,
  });
  assert.equal(mcpPending.result?.isError, undefined);
  const pendingItems = (mcpPending.result?.structuredContent?.value ??
    []) as Array<{ job_id: string }>;
  assert.ok(pendingItems.some((j) => j.job_id === jobs.otherTechNlPendingId));
  assert.ok(pendingItems.some((j) => j.job_id === jobs.technlOwnPendingId));
  assert.equal(
    pendingItems.some(
      (j) =>
        j.job_id === jobs.mysaPendingId ||
        j.job_id === jobs.independentPendingId,
    ),
    false,
  );

  // 5. Anonymous POST /mcp mutation fails closed (allowWrite is ignored and mutations are not exposed)
  const anonMcp = await callMcpTool(null, "execute", {
    allowWrite: true,
    code: `return await orbs.harbour.upsertJob({
      entity_id: "colab",
      job_title: "Anon MCP Job",
    });`,
  });
  assert.equal(anonMcp.result?.isError, true);

  // 6. person/group entity admin cannot self-publish jobs via upsertJob (entity-kind policy enforced)
  const PERSON_ADMIN = "did:plc:person-admin";
  const GROUP_ADMIN = "did:plc:group-admin";
  await store.mutate("upsertEntity", SUPERADMIN, {
    entity_id: "person-jane",
    entity_slug: "jane-doe",
    entity_name: "Jane Doe",
    entity_kind: "person",
  });
  await store.mutate("upsertEntity", SUPERADMIN, {
    entity_id: "group-nl-js",
    entity_slug: "nl-js",
    entity_name: "NL JS Meetup",
    entity_kind: "group",
  });
  await store.mutate("grantRole", SUPERADMIN, {
    entity_id: "person-jane",
    relation: "admin",
    subject_did: PERSON_ADMIN,
  });
  await store.mutate("grantRole", SUPERADMIN, {
    entity_id: "group-nl-js",
    relation: "admin",
    subject_did: GROUP_ADMIN,
  });
  await assert.rejects(
    () =>
      store.invoke(
        "upsertJob",
        {
          entity_id: "person-jane",
          job_title: "Self-published person job",
        },
        { did: PERSON_ADMIN },
      ),
    OrbAuthError,
  );
  await assert.rejects(
    () =>
      store.invoke(
        "upsertJob",
        {
          entity_id: "group-nl-js",
          job_title: "Self-published group job",
        },
        { did: GROUP_ADMIN },
      ),
    OrbAuthError,
  );

  // 7. Ambient browser cookie without Authorization: Bearer runs as public (strictly Bearer-only MCP)
  const cookieOnlySearch = await callMcpTool(
    null,
    "search",
    {},
    { Cookie: superCookie },
  );
  assert.equal(cookieOnlySearch.result?.isError, undefined);
  assert.equal(cookieOnlySearch.result?.structuredContent?.auth_mode, "public");
  const cookieOnlyMutate = await callMcpTool(
    null,
    "execute",
    {
      allowWrite: true,
      code: `return await orbs.harbour.upsertJob({
        entity_id: "colab",
        job_title: "Cookie CSRF Job",
      });`,
    },
    { Cookie: superCookie },
  );
  assert.equal(cookieOnlyMutate.result?.isError, true);

  // 8. Public Code Mode execute caps orbs.harbour calls at 20 (CallLimitExceeded on call 21)
  const callLimitRes = await callMcpTool(null, "execute", {
    code: `
      for (let i = 0; i < 25; i++) {
        await orbs.harbour.listEntities({ limit: 1 });
      }
      return "ok";
    `,
  });
  assert.equal(callLimitRes.result?.isError, true);
  assert.match(mcpErrorText(callLimitRes), /CallLimitExceeded/i);

  // --- C. "View as" Impersonation & /manage/upload Enforcement ---

  // 1. Non-superadmin CANNOT enter View-as mode
  const nonSuperViewAsFd = new FormData();
  nonSuperViewAsFd.set("as_did", SUPERADMIN);
  const nonSuperViewAsRes = await router.fetch(
    new Request("https://siliconharbour.dev/manage/view-as", {
      method: "POST",
      headers: { Cookie: technlAdminCookie },
      body: nonSuperViewAsFd,
    }),
  );
  assert.equal(nonSuperViewAsRes.status, 403);

  // 2. Anonymous gets 401 and outsider gets 403 on POST /manage/upload
  const anonUploadRes = await router.fetch(
    new Request("https://siliconharbour.dev/manage/upload", {
      method: "POST",
      body: makePngForm(),
    }),
  );
  assert.equal(anonUploadRes.status, 401);

  const outsiderUploadRes = await router.fetch(
    new Request("https://siliconharbour.dev/manage/upload", {
      method: "POST",
      headers: { Cookie: outsiderCookie },
      body: makePngForm(),
    }),
  );
  assert.equal(outsiderUploadRes.status, 403);

  // 3. Superadmin enters "View as" mode (impersonating technlAdmin) -> POST /manage/upload MUST return 403!
  const enterViewAsFd = new FormData();
  enterViewAsFd.set("as_did", TECHNL_ADMIN);
  const enterViewAsRes = await router.fetch(
    new Request("https://siliconharbour.dev/manage/view-as", {
      method: "POST",
      headers: { Cookie: superCookie },
      body: enterViewAsFd,
    }),
  );
  assert.equal(enterViewAsRes.status, 303);
  const viewAsCookiePair = (
    enterViewAsRes.headers.get("Set-Cookie") ?? ""
  ).split(";")[0]!;
  assert.ok(viewAsCookiePair.startsWith("__harbour_view_as="));

  const superViewAsUploadRes = await router.fetch(
    new Request("https://siliconharbour.dev/manage/upload", {
      method: "POST",
      headers: { Cookie: `${superCookie}; ${viewAsCookiePair}` },
      body: makePngForm(),
    }),
  );
  assert.equal(superViewAsUploadRes.status, 403);
  const uploadErrBody = (await superViewAsUploadRes.json()) as {
    error?: string;
  };
  assert.match(uploadErrBody.error ?? "", /View as/i);
  assert.equal(mediaBucket.size, 0);

  // POST /manage/action while superadmin is in "View as" mode is also blocked with zero DB changes
  const blockedViewAsActionRes = await postManageAction(
    `${superCookie}; ${viewAsCookiePair}`,
    {
      op: "moderateJob",
      job_id: jobs.mysaPendingId,
      event: "approve",
    },
  );
  assert.equal(blockedViewAsActionRes.status, 303);
  assert.equal(
    store
      .queryJobs({ entitySlug: "mysa", status: "pending" })
      .some((j) => j.job_id === jobs.mysaPendingId),
    true,
  );

  // 4. Stolen/replayed __harbour_view_as=<SUPERADMIN> cookie attached to colabAdmin's session
  //    MUST NOT grant superadmin UI or mutation privileges!
  const mintSuperViewAsFd = new FormData();
  mintSuperViewAsFd.set("as_did", SUPERADMIN);
  const mintSuperViewAsRes = await router.fetch(
    new Request("https://siliconharbour.dev/manage/view-as", {
      method: "POST",
      headers: { Cookie: superCookie },
      body: mintSuperViewAsFd,
    }),
  );
  const superTargetViewAsPair = (
    mintSuperViewAsRes.headers.get("Set-Cookie") ?? ""
  ).split(";")[0]!;

  const replayedManageRes = await router.fetch(
    new Request("https://siliconharbour.dev/manage/mysa", {
      headers: { Cookie: `${colabAdminCookie}; ${superTargetViewAsPair}` },
    }),
  );
  assert.equal(
    replayedManageRes.status,
    403,
    "Non-superadmin replaying a signed __harbour_view_as cookie must never gain access to Mysa portal",
  );

  // 5. Once superadmin exits "View as" mode, upload succeeds normally
  const exitViewAsFd = new FormData();
  exitViewAsFd.set("as_did", "");
  const exitViewAsRes = await router.fetch(
    new Request("https://siliconharbour.dev/manage/view-as", {
      method: "POST",
      headers: { Cookie: superCookie },
      body: exitViewAsFd,
    }),
  );
  assert.equal(exitViewAsRes.status, 303);

  const normalSuperUploadRes = await router.fetch(
    new Request("https://siliconharbour.dev/manage/upload", {
      method: "POST",
      headers: { Cookie: superCookie },
      body: makePngForm(),
    }),
  );
  assert.equal(normalSuperUploadRes.status, 200);
  assert.equal(mediaBucket.size, 1);
});
