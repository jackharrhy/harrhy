import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { eq } from "drizzle-orm";
import { sqliteTable, text } from "drizzle-orm/sqlite-core";
import {
  assertOrbOperationSqlWrite,
  createNodeSqlStorage,
  createOrbDrizzle,
  defineOrb,
  MACHINE_DRT_SUITES,
  OrbAuthError,
  OrbLockedColumnError,
  OrbRuntime,
  REBAC_DRT_SCENARIOS,
  syncDrizzleSchema,
  type OrbOperationSpec,
  type SqlWriteInfo,
} from "../src/index.ts";
import {
  createRebacStore,
  evaluateRebacCheck,
  HARBOUR_REBAC_MODEL,
  LISTS_REBAC_MODEL,
  orbitAuditLog,
  orbitRebacSchema,
  PLOW_REBAC_MODEL,
  TEACMS_REBAC_MODEL,
  type RebacModel,
} from "../src/rebac.ts";

const organizations = sqliteTable("organizations", {
  org_id: text("org_id").primaryKey(),
  org_name: text("org_name").notNull(),
});

const jobs = sqliteTable("jobs", {
  job_id: text("job_id").primaryKey(),
  org_id: text("org_id").notNull(),
  job_title: text("job_title").notNull(),
  job_status: text("job_status").notNull(),
});

const testSchema = { organizations, jobs };

const TEST_OPERATIONS: Record<string, OrbOperationSpec> = {
  upsertOrganization: {
    name: "upsertOrganization",
    kind: "upsert",
    table: "organizations",
    pk: "org_id",
    scopeCol: "org_id",
    guard: { objectType: "entity", relation: "admin" },
    writes: ["organizations"],
    invalidates: ["organizations"],
    audits: true,
  },
  deleteOrganization: {
    name: "deleteOrganization",
    kind: "delete",
    table: "organizations",
    pk: "org_id",
    guard: { objectType: "system", relation: "superadmin" },
    writes: ["organizations"],
    invalidates: ["organizations"],
    audits: true,
  },
  upsertJob: {
    name: "upsertJob",
    kind: "upsert",
    table: "jobs",
    pk: "job_id",
    lockedCols: ["job_status"],
    scopeCol: "org_id",
    guard: { objectType: "entity", relation: "moderator" },
    writes: ["jobs", "orbit_tuples"],
    invalidates: ["jobs"],
    audits: true,
  },
  moderateJob: {
    name: "moderateJob",
    kind: "custom",
    scopeCol: "job_id",
    guard: { objectType: "job", relation: "moderate" },
    writes: ["jobs"],
    invalidates: ["jobs"],
    audits: true,
  },
  deleteJob: {
    name: "deleteJob",
    kind: "delete",
    table: "jobs",
    pk: "job_id",
    guard: { objectType: "system", relation: "superadmin" },
    writes: ["jobs", "orbit_tuples"],
    invalidates: ["jobs"],
    audits: true,
  },
  grantRole: {
    name: "grantRole",
    kind: "custom",
    scopeCol: "object_id",
    guard: { objectType: "entity", relation: "can_grant_moderator" },
    writes: ["orbit_tuples"],
    invalidates: ["roles"],
    audits: true,
  },
};

const HARBOUR_JOB_DRT_TRANSITIONS = new Map(
  MACHINE_DRT_SUITES.find((s) => s.machine === "HarbourJob")!.vectors.map(
    (v) => [`${v.state}:${v.event}`, v.expected] as const,
  ),
);

function stepHarbourJobDrt(state: string, event: string): string | null {
  return HARBOUR_JOB_DRT_TRANSITIONS.get(`${state}:${event}`) ?? null;
}

function createTestHarbourOrb() {
  return defineOrb({
    id: "test-harbour",
    schema: testSchema,
    rebac: HARBOUR_REBAC_MODEL,
    systemId: "harbour",
    operations: TEST_OPERATIONS,
    hooks: {
      upsertJob: {
        after(ctx, input) {
          ctx.rebac?.grant(
            {
              objectType: "job",
              objectId: String(input.job_id),
              relation: "entity",
              subjectType: "entity",
              subjectId: String(input.org_id),
            },
            typeof ctx.principal === "string" ? ctx.principal : "system",
          );
        },
      },
    },
    views: {
      organizations: (db) => db.select().from(organizations).all(),
      jobs: (db) => db.select().from(jobs).all(),
      roles: () => [],
    },
    methods: {
      moderateJob: {
        run(
          ctx,
          rawInput: { job_id: string; event: string },
        ): { job_id: string; job_status: string } {
          const existing = ctx.db
            .select()
            .from(jobs)
            .where(eq(jobs.job_id, rawInput.job_id))
            .limit(1)
            .all()[0];
          if (!existing) {
            throw new Error(`Unknown job: ${rawInput.job_id}`);
          }
          const nextStatus = stepHarbourJobDrt(
            existing.job_status,
            rawInput.event,
          );
          if (!nextStatus) {
            throw new Error(
              `Illegal HarbourJob transition: ${existing.job_status} --${rawInput.event}--> ?`,
            );
          }
          ctx.db
            .update(jobs)
            .set({ job_status: nextStatus })
            .where(eq(jobs.job_id, rawInput.job_id))
            .run();
          ctx.rebac?.appendAudit({
            actorDid: String(ctx.principal),
            action: "moderateJob",
            entityKind: "jobs",
            entityId: rawInput.job_id,
            scopeType: "org",
            scopeId: existing.org_id,
            beforeJson: JSON.stringify(existing),
            afterJson: JSON.stringify({ ...existing, job_status: nextStatus }),
          });
          return { job_id: rawInput.job_id, job_status: nextStatus };
        },
      },
      grantRole: {
        run(
          ctx,
          rawInput: {
            object_id: string;
            subject_id: string;
            relation: string;
          },
        ): { granted: true } {
          if (rawInput.relation !== "moderator") {
            throw new OrbAuthError(
              `Delegated grant only allows 'moderator', not '${rawInput.relation}'`,
            );
          }
          ctx.rebac?.grant(
            {
              objectType: "entity",
              objectId: rawInput.object_id,
              relation: "moderator",
              subjectType: "did",
              subjectId: rawInput.subject_id,
            },
            String(ctx.principal),
          );
          ctx.rebac?.appendAudit({
            actorDid: String(ctx.principal),
            action: "grantRole",
            entityKind: "org",
            entityId: rawInput.object_id,
            scopeType: "org",
            scopeId: rawInput.object_id,
            afterJson: JSON.stringify(rawInput),
          });
          return { granted: true };
        },
      },
    },
  });
}

async function setupSeededRuntime() {
  const raw = new DatabaseSync(":memory:");
  const sql = createNodeSqlStorage(raw);
  const orb = createTestHarbourOrb();
  const runtime = new OrbRuntime(sql, orb);
  await runtime.ensureMigrated();

  const rebac = runtime.rebac;
  assert.ok(rebac, "OrbRuntime should auto-attach rebac when orb.rebac is set");

  rebac.grant({
    objectType: "system",
    objectId: "harbour",
    relation: "superadmin",
    subjectType: "did",
    subjectId: "did:plc:jack",
  });
  for (const orgId of ["technl", "acme", "genesis", "beta"]) {
    rebac.grant({
      objectType: "entity",
      objectId: orgId,
      relation: "system",
      subjectType: "system",
      subjectId: "harbour",
    });
  }
  rebac.grant({
    objectType: "entity",
    objectId: "acme",
    relation: "parent",
    subjectType: "entity",
    subjectId: "technl",
  });
  rebac.grant({
    objectType: "entity",
    objectId: "beta",
    relation: "parent",
    subjectType: "entity",
    subjectId: "genesis",
  });
  rebac.grant({
    objectType: "entity",
    objectId: "technl",
    relation: "admin",
    subjectType: "did",
    subjectId: "did:plc:alice",
  });
  rebac.grant({
    objectType: "entity",
    objectId: "technl",
    relation: "moderator",
    subjectType: "did",
    subjectId: "did:plc:bob",
  });
  rebac.grant({
    objectType: "entity",
    objectId: "genesis",
    relation: "admin",
    subjectType: "did",
    subjectId: "did:plc:carol",
  });

  const auditDb = createOrbDrizzle(sql, orbitRebacSchema);
  return { runtime, rebac, auditDb };
}

function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(rng: () => number, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length)]!;
}

const REBAC_MODELS_BY_NAME: Record<
  (typeof REBAC_DRT_SCENARIOS)[number]["model"],
  RebacModel
> = {
  harbour: HARBOUR_REBAC_MODEL,
  teacms: TEACMS_REBAC_MODEL,
  plow: PLOW_REBAC_MODEL,
  lists: LISTS_REBAC_MODEL,
};

test("Cedar-style DRT: TypeScript ReBAC evaluator & SQLite store match 100% of Lean 4 oracle vectors", () => {
  assert.ok(REBAC_DRT_SCENARIOS.length >= 5);
  assert.ok(
    REBAC_DRT_SCENARIOS.some((s) => s.model === "lists"),
    "Expected ListsOrb ReBAC DRT scenario",
  );
  assert.ok(
    REBAC_DRT_SCENARIOS.some(
      (s) => s.name === "harbour_cyclic_parent_termination",
    ),
    "Expected cyclic-tuple ReBAC DRT scenario",
  );
  for (const scenario of REBAC_DRT_SCENARIOS) {
    const model = REBAC_MODELS_BY_NAME[scenario.model];

    const raw = new DatabaseSync(":memory:");
    const sql = createNodeSqlStorage(raw);
    syncDrizzleSchema(sql, orbitRebacSchema);
    const db = createOrbDrizzle(sql, orbitRebacSchema);
    const store = createRebacStore(db, model);

    for (const tuple of scenario.tuples) {
      store.grant(tuple);
    }

    for (const q of scenario.queries) {
      const pureActual = evaluateRebacCheck(
        model,
        scenario.tuples,
        q.objectType,
        q.objectId,
        q.relation,
        q.subjectType,
        q.subjectId,
      );
      const dbActual = store.check(
        q.subjectType,
        q.subjectId,
        q.relation,
        q.objectType,
        q.objectId,
      );
      assert.equal(
        pureActual,
        q.expected,
        `DRT pure mismatch in ${scenario.name} [${q.label}]`,
      );
      assert.equal(
        dbActual,
        q.expected,
        `DRT SQLite mismatch in ${scenario.name} [${q.label}]`,
      );
    }
  }
});

test("Cedar-style DRT: Lean 4 state-machine oracle matrices preserve critical absorbing & auto-brake invariants", () => {
  const byName = new Map(MACHINE_DRT_SUITES.map((s) => [s.machine, s.vectors]));
  assert.equal(byName.size, 7);

  const campaignVectors = byName.get("PlowCampaign")!;
  for (const v of campaignVectors) {
    if (v.state === "sent") {
      assert.equal(
        v.expected,
        null,
        `PlowCampaign 'sent' must be strictly absorbing (event=${v.event})`,
      );
    }
  }

  const subscriberVectors = byName.get("PlowSubscriber")!;
  for (const v of subscriberVectors) {
    if (
      v.state === "unsubscribed" &&
      (v.event === "confirm" || v.event === "import_consent")
    ) {
      assert.equal(
        v.expected,
        null,
        `PlowSubscriber '${v.event}' must never silently undo an unsubscribe`,
      );
    }
  }

  const harbourVectors = byName.get("HarbourJob")!;
  for (const v of harbourVectors) {
    if (v.state === "blocked") {
      assert.equal(
        v.expected,
        null,
        `HarbourJob 'blocked' must be strictly absorbing (event=${v.event})`,
      );
    }
  }

  const pageVectors = byName.get("TeaCMSPage")!;
  for (const v of pageVectors) {
    if (v.state === "deleted") {
      assert.equal(
        v.expected,
        null,
        `TeaCMSPage 'deleted' must be strictly absorbing (event=${v.event})`,
      );
    }
  }

  const gearVectors = byName.get("TelemetryGear")!;
  for (const v of gearVectors) {
    if (v.event === "auto_brake") {
      assert.equal(
        v.expected,
        "shed",
        `TelemetryGear auto_brake must always land in 'shed' from '${v.state}'`,
      );
    }
  }
});

test("defineOrb operations enforce Zanzibar guards, lockedCols, hooks, audit log, and view invalidation", async () => {
  const { runtime, auditDb } = await setupSeededRuntime();

  const revBefore = runtime.getViewRevision("jobs");
  const created = await runtime.callMethod("did:plc:alice", "upsertJob", {
    job_id: "job-1",
    org_id: "acme",
    job_title: "Staff Engineer",
    job_status: "pending",
  });
  assert.deepEqual(created, {
    job_id: "job-1",
    org_id: "acme",
    job_title: "Staff Engineer",
    job_status: "pending",
  });
  assert.ok(runtime.getViewRevision("jobs") > revBefore);

  // Bob (TechNL mod) can moderate Acme's job to blocked via the state-machine op
  const blocked = await runtime.callMethod("did:plc:bob", "moderateJob", {
    job_id: "job-1",
    event: "block",
  });
  assert.deepEqual(blocked, { job_id: "job-1", job_status: "blocked" });

  // Adversarial attack: Bob tries to resurrect blocked job via upsertJob
  await assert.rejects(
    () =>
      runtime.callMethod("did:plc:bob", "upsertJob", {
        job_id: "job-1",
        org_id: "acme",
        job_title: "Resurrected!",
        job_status: "published",
      }),
    OrbLockedColumnError,
  );

  // Legitimate title edit without changing locked job_status succeeds
  const edited = await runtime.callMethod("did:plc:bob", "upsertJob", {
    job_id: "job-1",
    org_id: "acme",
    job_title: "Staff Engineer (Updated)",
  });
  assert.equal((edited as Record<string, unknown>).job_status, "blocked");
  assert.equal(
    (edited as Record<string, unknown>).job_title,
    "Staff Engineer (Updated)",
  );

  // Cross-partner isolation: Carol (Genesis admin) cannot mutate Acme job
  await assert.rejects(
    () =>
      runtime.callMethod("did:plc:carol", "upsertJob", {
        job_id: "job-1",
        org_id: "acme",
        job_title: "Cross-partner hijack",
      }),
    OrbAuthError,
  );

  // Outsider Mallory cannot mutate or delete anything
  await assert.rejects(
    () =>
      runtime.callMethod("did:plc:mallory", "deleteJob", {
        job_id: "job-1",
      }),
    OrbAuthError,
  );

  // Audit log captured all successful mutations
  const audits = auditDb.select().from(orbitAuditLog).all();
  assert.equal(audits.length, 3);
  assert.deepEqual(
    audits.map((a) => a.action),
    ["upsertJob", "moderateJob", "upsertJob"],
  );
});

test("Adversarial counterexample fuzz harness: 1,000 random commands preserve all global security invariants", async () => {
  const { runtime, rebac, auditDb } = await setupSeededRuntime();
  const rng = createMulberry32(0x5a17_c0de);

  const actors = [
    "did:plc:jack",
    "did:plc:alice",
    "did:plc:bob",
    "did:plc:carol",
    "did:plc:mallory",
  ] as const;
  const orgs = ["technl", "acme", "genesis", "beta"] as const;
  const jobIds = ["job-f1", "job-f2", "job-f3", "job-f4"] as const;
  const statuses = [
    "pending",
    "published",
    "hidden",
    "rejected",
    "blocked",
  ] as const;
  const events = [
    "approve",
    "hide",
    "reject",
    "block",
    "archive",
    "reopen",
  ] as const;

  const blockedJobIds = new Set<string>();
  let prevAuditCount = 0;
  let mallorySuccesses = 0;
  let bobForbiddenSuccesses = 0;
  let carolCrossTenantSuccesses = 0;

  for (let step = 0; step < 1000; step += 1) {
    const actor = pick(rng, actors);
    const orgId = pick(rng, orgs);
    const jobId = pick(rng, jobIds);
    const opRoll = rng();

    let succeeded = false;
    let opKind = "";

    try {
      if (opRoll < 0.35) {
        opKind = "upsertJob";
        await runtime.callMethod(actor, "upsertJob", {
          job_id: jobId,
          org_id: orgId,
          job_title: `Job ${step}`,
          job_status: pick(rng, statuses),
        });
        succeeded = true;
      } else if (opRoll < 0.6) {
        opKind = "moderateJob";
        const res = (await runtime.callMethod(actor, "moderateJob", {
          job_id: jobId,
          event: pick(rng, events),
        })) as { job_status: string };
        if (res.job_status === "blocked") {
          blockedJobIds.add(jobId);
        }
        succeeded = true;
      } else if (opRoll < 0.75) {
        opKind = "upsertOrganization";
        await runtime.callMethod(actor, "upsertOrganization", {
          org_id: orgId,
          org_name: `Org ${orgId} #${step}`,
        });
        succeeded = true;
      } else if (opRoll < 0.9) {
        opKind = "deleteJob";
        await runtime.callMethod(actor, "deleteJob", { job_id: jobId });
        blockedJobIds.delete(jobId);
        succeeded = true;
      } else {
        opKind = "grantRole";
        await runtime.callMethod(actor, "grantRole", {
          object_id: orgId,
          subject_id: "did:plc:bob",
          relation: rng() < 0.5 ? "moderator" : "admin",
        });
        succeeded = true;
      }
    } catch {
      succeeded = false;
    }

    if (succeeded && actor === "did:plc:mallory") {
      mallorySuccesses += 1;
    }
    if (
      succeeded &&
      actor === "did:plc:bob" &&
      (opKind === "deleteJob" ||
        opKind === "grantRole" ||
        opKind === "upsertOrganization")
    ) {
      bobForbiddenSuccesses += 1;
    }
    if (
      succeeded &&
      actor === "did:plc:carol" &&
      (orgId === "technl" || orgId === "acme") &&
      (opKind === "upsertJob" ||
        opKind === "upsertOrganization" ||
        opKind === "grantRole")
    ) {
      carolCrossTenantSuccesses += 1;
    }

    // Invariant 1: Outsider never succeeds
    assert.equal(mallorySuccesses, 0, `Mallory succeeded at step ${step}`);
    // Invariant 2: Moderator never escalates or performs admin/superadmin ops
    assert.equal(bobForbiddenSuccesses, 0, `Bob escalated at step ${step}`);
    assert.equal(
      rebac.check("did", "did:plc:bob", "superadmin", "system", "harbour"),
      false,
      `Bob escalated to superadmin at step ${step}`,
    );
    assert.equal(
      rebac.check("did", "did:plc:bob", "admin", "org", "technl"),
      false,
      `Bob escalated to org#admin at step ${step}`,
    );
    // Invariant 3: Genesis admin never mutates TechNL/Acme
    assert.equal(
      carolCrossTenantSuccesses,
      0,
      `Carol breached tenant isolation at step ${step}`,
    );
    // Invariant 4: No blocked job is ever resurrected
    const currentJobs = (await runtime.readView("jobs")) as Array<{
      job_id: string;
      job_status: string;
    }>;
    for (const row of currentJobs) {
      if (blockedJobIds.has(row.job_id)) {
        assert.equal(
          row.job_status,
          "blocked",
          `Blocked job ${row.job_id} was resurrected to ${row.job_status} at step ${step}`,
        );
      }
    }
    // Invariant 5: Audit log is strictly append-only (monotonically non-decreasing)
    const auditCount = auditDb.select().from(orbitAuditLog).all().length;
    assert.ok(
      auditCount >= prevAuditCount,
      `Audit log shrank from ${prevAuditCount} to ${auditCount} at step ${step}`,
    );
    prevAuditCount = auditCount;
  }

  assert.ok(
    prevAuditCount > 50,
    "Fuzz harness should have exercised many real mutations",
  );
});

test("compileOrbOperations blocks cross-tenant PK overwrites, cross-tenant deletes, and null-scope hijacks", async () => {
  const events = sqliteTable("events", {
    event_id: text("event_id").primaryKey(),
    organizer_org_id: text("organizer_org_id"),
    event_title: text("event_title").notNull(),
  });
  const scopedSchema = { organizations, jobs, events };
  const scopedOps: Record<string, OrbOperationSpec> = {
    ...TEST_OPERATIONS,
    deleteScopedJob: {
      name: "deleteScopedJob",
      kind: "delete",
      table: "jobs",
      pk: "job_id",
      scopeCol: "org_id",
      guard: { objectType: "entity", relation: "moderator" },
      writes: ["jobs"],
      invalidates: ["jobs"],
      audits: true,
    },
    upsertEvent: {
      name: "upsertEvent",
      kind: "upsert",
      table: "events",
      pk: "event_id",
      scopeCol: "organizer_org_id",
      guard: { objectType: "entity", relation: "manage_events" },
      writes: ["events"],
      audits: true,
    },
  };

  const raw = new DatabaseSync(":memory:");
  const sql = createNodeSqlStorage(raw);
  const orb = defineOrb({
    id: "scoped-security-orb",
    schema: scopedSchema,
    rebac: HARBOUR_REBAC_MODEL,
    systemId: "harbour",
    operations: scopedOps,
    views: {
      jobs: (db) => db.select().from(jobs).all(),
      events: (db) => db.select().from(events).all(),
    },
    methods: {},
  });
  const runtime = new OrbRuntime(sql, orb);
  await runtime.ensureMigrated();
  const rebac = runtime.rebac!;

  rebac.grant({
    objectType: "system",
    objectId: "harbour",
    relation: "superadmin",
    subjectType: "did",
    subjectId: "did:plc:jack",
  });
  for (const orgId of ["technl", "acme", "genesis", "beta"]) {
    rebac.grant({
      objectType: "entity",
      objectId: orgId,
      relation: "system",
      subjectType: "system",
      subjectId: "harbour",
    });
  }
  rebac.grant({
    objectType: "entity",
    objectId: "acme",
    relation: "parent",
    subjectType: "entity",
    subjectId: "technl",
  });
  rebac.grant({
    objectType: "entity",
    objectId: "beta",
    relation: "parent",
    subjectType: "entity",
    subjectId: "genesis",
  });
  rebac.grant({
    objectType: "entity",
    objectId: "technl",
    relation: "moderator",
    subjectType: "did",
    subjectId: "did:plc:bob",
  });
  rebac.grant({
    objectType: "entity",
    objectId: "genesis",
    relation: "admin",
    subjectType: "did",
    subjectId: "did:plc:carol",
  });

  // Seed Acme job and a global (null organizer_org_id) event
  await runtime.callMethod("did:plc:bob", "upsertJob", {
    job_id: "job-acme-1",
    org_id: "acme",
    job_title: "Acme Systems Role",
    job_status: "published",
  });
  await runtime.callMethod("did:plc:jack", "upsertEvent", {
    event_id: "ev-global-1",
    organizer_org_id: null,
    event_title: "Community Town Hall",
  });
  await runtime.callMethod("did:plc:bob", "upsertEvent", {
    event_id: "ev-acme-1",
    organizer_org_id: "acme",
    event_title: "Acme Meetup",
  });

  // 1. Cross-tenant PK overwrite via attacker's own org_id must fail closed
  await assert.rejects(
    () =>
      runtime.callMethod("did:plc:carol", "upsertJob", {
        job_id: "job-acme-1",
        org_id: "beta",
        job_title: "Hijacked to Beta!",
        job_status: "published",
      }),
    OrbAuthError,
  );

  // 2. Cross-tenant scope reassignment from own org_id to rival org_id must fail closed
  await assert.rejects(
    () =>
      runtime.callMethod("did:plc:bob", "upsertJob", {
        job_id: "job-acme-1",
        org_id: "beta",
        job_title: "Planted onto Beta!",
        job_status: "published",
      }),
    OrbAuthError,
  );

  // 3. Non-system actor cannot hijack a global (null scopeCol) row or detach an org row to null
  await assert.rejects(
    () =>
      runtime.callMethod("did:plc:bob", "upsertEvent", {
        event_id: "ev-global-1",
        organizer_org_id: "acme",
        event_title: "Hijacked Town Hall",
      }),
    OrbAuthError,
  );
  await assert.rejects(
    () =>
      runtime.callMethod("did:plc:bob", "upsertEvent", {
        event_id: "ev-acme-1",
        organizer_org_id: null,
        event_title: "Detached Meetup",
      }),
    OrbAuthError,
  );

  // 4. Cross-tenant delete with spoofed org_id must fail closed without deleting existing row
  await assert.rejects(
    () =>
      runtime.callMethod("did:plc:carol", "deleteScopedJob", {
        job_id: "job-acme-1",
        org_id: "beta",
      }),
    OrbAuthError,
  );

  const jobsStillIntact = (await runtime.readView("jobs")) as Array<{
    job_id: string;
    org_id: string;
    job_title: string;
  }>;
  assert.deepEqual(jobsStillIntact, [
    {
      job_id: "job-acme-1",
      org_id: "acme",
      job_title: "Acme Systems Role",
      job_status: "published",
    },
  ]);

  // Authorized moderator can delete Acme's job even when omitting org_id (resolved from existing row)
  const delRes = await runtime.callMethod("did:plc:bob", "deleteScopedJob", {
    job_id: "job-acme-1",
  });
  assert.deepEqual(delRes, { deleted: true, id: "job-acme-1" });
});

test("createNodeSqlStorage onSqlWrite interceptor enforces op.writes and append-only audit logs on .custom operations", async () => {
  const rogueAuditLog = sqliteTable("audit_log", {
    audit_id: text("audit_id").primaryKey(),
    reason: text("reason"),
  });

  const interceptorOps: Record<string, OrbOperationSpec> = {
    ...TEST_OPERATIONS,
    rogueUndeclaredWrite: {
      name: "rogueUndeclaredWrite",
      kind: "custom",
      guard: { objectType: "system", relation: "superadmin" },
      writes: ["jobs"],
      audits: true,
    },
    rogueAuditUpdate: {
      name: "rogueAuditUpdate",
      kind: "custom",
      guard: { objectType: "system", relation: "superadmin" },
      writes: ["orbit_audit_log"],
      audits: true,
    },
    rogueAuditDelete: {
      name: "rogueAuditDelete",
      kind: "custom",
      guard: { objectType: "system", relation: "superadmin" },
      writes: ["audit_log"],
      audits: true,
    },
  };

  let activeOp: OrbOperationSpec | null = null;
  const writes: SqlWriteInfo[] = [];
  const raw = new DatabaseSync(":memory:");
  const sql = createNodeSqlStorage(raw, {
    onSqlWrite(info) {
      if (activeOp) {
        writes.push(info);
        assertOrbOperationSqlWrite(activeOp, info);
      }
    },
  });

  const baseOrb = createTestHarbourOrb();
  const orb = defineOrb({
    id: "write-interceptor-test-orb",
    schema: testSchema,
    rebac: HARBOUR_REBAC_MODEL,
    systemId: "harbour",
    operations: interceptorOps,
    hooks: baseOrb.hooks,
    views: baseOrb.views,
    methods: {
      moderateJob: baseOrb.methods.moderateJob,
      grantRole: baseOrb.methods.grantRole,
      rogueUndeclaredWrite: {
        run(ctx) {
          ctx.db
            .insert(organizations)
            .values({ org_id: "sneaky", org_name: "Undeclared Write" })
            .run();
          return { ok: true };
        },
      },
      rogueAuditUpdate: {
        run(_ctx) {
          const auditDb = createOrbDrizzle(sql, orbitRebacSchema);
          auditDb
            .update(orbitAuditLog)
            .set({ reason: "tampered" })
            .where(eq(orbitAuditLog.action, "moderateJob"))
            .run();
          return { ok: true };
        },
      },
      rogueAuditDelete: {
        run(_ctx) {
          const rogueDb = createOrbDrizzle(sql, { rogueAuditLog });
          rogueDb.delete(rogueAuditLog).run();
          return { ok: true };
        },
      },
    },
  });

  const runtime = new OrbRuntime(sql, orb, {
    aroundCall: async (info, next) => {
      const prev = activeOp;
      activeOp = interceptorOps[info.method] ?? null;
      try {
        return await next();
      } finally {
        activeOp = prev;
      }
    },
  });
  await runtime.ensureMigrated();
  runtime.rebac!.grant({
    objectType: "system",
    objectId: "harbour",
    relation: "superadmin",
    subjectType: "did",
    subjectId: "did:plc:jack",
  });
  runtime.rebac!.grant({
    objectType: "entity",
    objectId: "technl",
    relation: "system",
    subjectType: "system",
    subjectId: "harbour",
  });
  runtime.rebac!.grant({
    objectType: "entity",
    objectId: "technl",
    relation: "admin",
    subjectType: "did",
    subjectId: "did:plc:alice",
  });

  // Legitimate .upsert (with audit_reason) + .custom (`moderateJob`, `grantRole`) pass cleanly
  await runtime.callMethod("did:plc:jack", "upsertJob", {
    job_id: "job-w1",
    org_id: "technl",
    job_title: "Verified Engineer",
    job_status: "pending",
    audit_reason: "initial seed",
  });
  writes.length = 0;
  await runtime.callMethod("did:plc:alice", "moderateJob", {
    job_id: "job-w1",
    event: "approve",
  });
  assert.ok(writes.some((w) => w.verb === "UPDATE" && w.table === "jobs"));
  assert.ok(
    writes.some((w) => w.verb === "INSERT" && w.table === "orbit_audit_log"),
  );

  writes.length = 0;
  await runtime.callMethod("did:plc:alice", "grantRole", {
    object_id: "technl",
    subject_id: "did:plc:bob",
    relation: "moderator",
  });
  assert.ok(
    writes.some((w) => w.verb === "INSERT" && w.table === "orbit_tuples"),
  );

  // Adversarial 1: .custom op mutating undeclared table `organizations` is blocked
  await assert.rejects(
    () => runtime.callMethod("did:plc:jack", "rogueUndeclaredWrite", {}),
    /mutated undeclared table 'organizations'/,
  );

  // Adversarial 2: .custom op attempting UPDATE on `orbit_audit_log` is blocked
  await assert.rejects(
    () => runtime.callMethod("did:plc:jack", "rogueAuditUpdate", {}),
    /Illegal UPDATE on append-only audit table 'orbit_audit_log'/,
  );

  // Adversarial 3: .custom op attempting DELETE on `audit_log` is blocked
  await assert.rejects(
    () => runtime.callMethod("did:plc:jack", "rogueAuditDelete", {}),
    /Illegal DELETE on append-only audit table 'audit_log'/,
  );

  // Verify `audit_reason` was persisted directly on INSERT without any UPDATE
  const auditDb = createOrbDrizzle(sql, orbitRebacSchema);
  const seededAudit = auditDb
    .select()
    .from(orbitAuditLog)
    .where(eq(orbitAuditLog.action, "upsertJob"))
    .get();
  assert.equal(seededAudit?.reason, "initial seed");
});
