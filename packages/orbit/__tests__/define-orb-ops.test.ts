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
  OrbAuthError,
  OrbLockedColumnError,
  OrbRuntime,
  type OrbOperationSpec,
  type SqlWriteInfo,
} from "../src/index.ts";
import {
  orbitAuditLog,
  orbitRebacSchema,
  type RebacModel,
} from "../src/rebac.ts";

const TEST_DIRECTORY_REBAC_MODEL: RebacModel = {
  system: {
    superadmin: { kind: "direct" },
    manage_jobs: {
      kind: "union",
      rules: [{ kind: "direct" }, { kind: "computed", relation: "superadmin" }],
    },
    manage_events: {
      kind: "union",
      rules: [{ kind: "direct" }, { kind: "computed", relation: "superadmin" }],
    },
  },
  entity: {
    admin: {
      kind: "union",
      rules: [
        { kind: "direct" },
        {
          kind: "tupleToUserset",
          tuplesetRelation: "system",
          computedRelation: "superadmin",
        },
      ],
    },
    can_grant_moderator: { kind: "computed", relation: "admin" },
    moderator: {
      kind: "union",
      rules: [
        { kind: "direct" },
        { kind: "computed", relation: "admin" },
        {
          kind: "tupleToUserset",
          tuplesetRelation: "parent",
          computedRelation: "moderator",
        },
      ],
    },
    manage_events: {
      kind: "union",
      rules: [
        { kind: "computed", relation: "moderator" },
        {
          kind: "tupleToUserset",
          tuplesetRelation: "system",
          computedRelation: "manage_events",
        },
      ],
    },
  },
  job: {
    moderate: {
      kind: "union",
      rules: [
        {
          kind: "tupleToUserset",
          tuplesetRelation: "entity",
          computedRelation: "moderator",
        },
        {
          kind: "tupleToUserset",
          tuplesetRelation: "system",
          computedRelation: "manage_jobs",
        },
      ],
    },
  },
};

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

function stepModerationState(state: string, event: string): string | null {
  if (state === "blocked") return null;
  switch (event) {
    case "approve":
      return "published";
    case "hide":
      return "hidden";
    case "reject":
      return "rejected";
    case "block":
      return "blocked";
    case "archive":
      return state === "published" ? "archived" : null;
    case "reopen":
      return state === "archived" || state === "hidden" || state === "rejected"
        ? "pending"
        : null;
    default:
      return null;
  }
}

function createTestDirectoryOrb() {
  return defineOrb({
    id: "test-directory",
    schema: testSchema,
    rebac: TEST_DIRECTORY_REBAC_MODEL,
    systemId: "directory",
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
          const nextStatus = stepModerationState(
            existing.job_status,
            rawInput.event,
          );
          if (!nextStatus) {
            throw new Error(
              `Illegal job transition: ${existing.job_status} --${rawInput.event}--> ?`,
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
  const orb = createTestDirectoryOrb();
  const runtime = new OrbRuntime(sql, orb);
  await runtime.ensureMigrated();

  const rebac = runtime.rebac;
  assert.ok(rebac, "OrbRuntime should auto-attach rebac when orb.rebac is set");

  rebac.grant({
    objectType: "system",
    objectId: "directory",
    relation: "superadmin",
    subjectType: "did",
    subjectId: "did:plc:root",
  });
  for (const orgId of ["umbrella-a", "acme", "umbrella-b", "beta"]) {
    rebac.grant({
      objectType: "entity",
      objectId: orgId,
      relation: "system",
      subjectType: "system",
      subjectId: "directory",
    });
  }
  rebac.grant({
    objectType: "entity",
    objectId: "acme",
    relation: "parent",
    subjectType: "entity",
    subjectId: "umbrella-a",
  });
  rebac.grant({
    objectType: "entity",
    objectId: "beta",
    relation: "parent",
    subjectType: "entity",
    subjectId: "umbrella-b",
  });
  rebac.grant({
    objectType: "entity",
    objectId: "umbrella-a",
    relation: "admin",
    subjectType: "did",
    subjectId: "did:plc:alice",
  });
  rebac.grant({
    objectType: "entity",
    objectId: "umbrella-a",
    relation: "moderator",
    subjectType: "did",
    subjectId: "did:plc:bob",
  });
  rebac.grant({
    objectType: "entity",
    objectId: "umbrella-b",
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

  const blocked = await runtime.callMethod("did:plc:bob", "moderateJob", {
    job_id: "job-1",
    event: "block",
  });
  assert.deepEqual(blocked, { job_id: "job-1", job_status: "blocked" });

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

  await assert.rejects(
    () =>
      runtime.callMethod("did:plc:carol", "upsertJob", {
        job_id: "job-1",
        org_id: "acme",
        job_title: "Cross-partner hijack",
      }),
    OrbAuthError,
  );

  await assert.rejects(
    () =>
      runtime.callMethod("did:plc:mallory", "deleteJob", {
        job_id: "job-1",
      }),
    OrbAuthError,
  );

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
    "did:plc:root",
    "did:plc:alice",
    "did:plc:bob",
    "did:plc:carol",
    "did:plc:mallory",
  ] as const;
  const orgs = ["umbrella-a", "acme", "umbrella-b", "beta"] as const;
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
      (orgId === "umbrella-a" || orgId === "acme") &&
      (opKind === "upsertJob" ||
        opKind === "upsertOrganization" ||
        opKind === "grantRole")
    ) {
      carolCrossTenantSuccesses += 1;
    }

    assert.equal(mallorySuccesses, 0, `Mallory succeeded at step ${step}`);
    assert.equal(bobForbiddenSuccesses, 0, `Bob escalated at step ${step}`);
    assert.equal(
      rebac.check("did", "did:plc:bob", "superadmin", "system", "directory"),
      false,
      `Bob escalated to superadmin at step ${step}`,
    );
    assert.equal(
      rebac.check("did", "did:plc:bob", "admin", "entity", "umbrella-a"),
      false,
      `Bob escalated to entity#admin at step ${step}`,
    );
    assert.equal(
      carolCrossTenantSuccesses,
      0,
      `Carol breached tenant isolation at step ${step}`,
    );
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
    rebac: TEST_DIRECTORY_REBAC_MODEL,
    systemId: "directory",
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
    objectId: "directory",
    relation: "superadmin",
    subjectType: "did",
    subjectId: "did:plc:root",
  });
  for (const orgId of ["umbrella-a", "acme", "umbrella-b", "beta"]) {
    rebac.grant({
      objectType: "entity",
      objectId: orgId,
      relation: "system",
      subjectType: "system",
      subjectId: "directory",
    });
  }
  rebac.grant({
    objectType: "entity",
    objectId: "acme",
    relation: "parent",
    subjectType: "entity",
    subjectId: "umbrella-a",
  });
  rebac.grant({
    objectType: "entity",
    objectId: "beta",
    relation: "parent",
    subjectType: "entity",
    subjectId: "umbrella-b",
  });
  rebac.grant({
    objectType: "entity",
    objectId: "umbrella-a",
    relation: "moderator",
    subjectType: "did",
    subjectId: "did:plc:bob",
  });
  rebac.grant({
    objectType: "entity",
    objectId: "umbrella-b",
    relation: "admin",
    subjectType: "did",
    subjectId: "did:plc:carol",
  });

  await runtime.callMethod("did:plc:bob", "upsertJob", {
    job_id: "job-acme-1",
    org_id: "acme",
    job_title: "Acme Systems Role",
    job_status: "published",
  });
  await runtime.callMethod("did:plc:root", "upsertEvent", {
    event_id: "ev-global-1",
    organizer_org_id: null,
    event_title: "Community Town Hall",
  });
  await runtime.callMethod("did:plc:bob", "upsertEvent", {
    event_id: "ev-acme-1",
    organizer_org_id: "acme",
    event_title: "Acme Meetup",
  });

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

  const baseOrb = createTestDirectoryOrb();
  const orb = defineOrb({
    id: "write-interceptor-test-orb",
    schema: testSchema,
    rebac: TEST_DIRECTORY_REBAC_MODEL,
    systemId: "directory",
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
    objectId: "directory",
    relation: "superadmin",
    subjectType: "did",
    subjectId: "did:plc:root",
  });
  runtime.rebac!.grant({
    objectType: "entity",
    objectId: "umbrella-a",
    relation: "system",
    subjectType: "system",
    subjectId: "directory",
  });
  runtime.rebac!.grant({
    objectType: "entity",
    objectId: "umbrella-a",
    relation: "admin",
    subjectType: "did",
    subjectId: "did:plc:alice",
  });

  await runtime.callMethod("did:plc:root", "upsertJob", {
    job_id: "job-w1",
    org_id: "umbrella-a",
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
    object_id: "umbrella-a",
    subject_id: "did:plc:bob",
    relation: "moderator",
  });
  assert.ok(
    writes.some((w) => w.verb === "INSERT" && w.table === "orbit_tuples"),
  );

  await assert.rejects(
    () => runtime.callMethod("did:plc:root", "rogueUndeclaredWrite", {}),
    /mutated undeclared table 'organizations'/,
  );

  await assert.rejects(
    () => runtime.callMethod("did:plc:root", "rogueAuditUpdate", {}),
    /Illegal UPDATE on append-only audit table 'orbit_audit_log'/,
  );

  await assert.rejects(
    () => runtime.callMethod("did:plc:root", "rogueAuditDelete", {}),
    /Illegal DELETE on append-only audit table 'audit_log'/,
  );

  const auditDb = createOrbDrizzle(sql, orbitRebacSchema);
  const seededAudit = auditDb
    .select()
    .from(orbitAuditLog)
    .where(eq(orbitAuditLog.action, "upsertJob"))
    .get();
  assert.equal(seededAudit?.reason, "initial seed");
});
