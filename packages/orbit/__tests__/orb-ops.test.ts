import { z } from "zod";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { eq } from "drizzle-orm";
import { sqliteTable, text } from "drizzle-orm/sqlite-core";
import {
  authorizeExistingRow,
  createNodeSqlStorage,
  createOrbDrizzle,
  defineOrb,
  enforceReadPolicy,
  isAuthorizedRow,
  isValidOrbDid,
  OrbAuthError,
  orbMethod,
  orbQuery,
  OrbRuntime,
  OrbValidationError,
  syncDrizzleSchema,
  type OrbOperationSpec,
  type OrbReadPolicy,
} from "../src/index.ts";
import {
  createRebacStore,
  orbitRebacSchema,
  orbitTuples,
  type RebacModel,
  type RebacStore,
  type RelationTuple,
} from "../src/rebac.ts";

const TEST_ORG_REBAC_MODEL: RebacModel = {
  system: {
    superadmin: { kind: "direct" },
    manage_entities: {
      kind: "union",
      rules: [{ kind: "direct" }, { kind: "computed", relation: "superadmin" }],
    },
    manage_jobs: {
      kind: "union",
      rules: [{ kind: "direct" }, { kind: "computed", relation: "superadmin" }],
    },
    manage_imports: {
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

const TEST_ALERTS_REBAC_MODEL: RebacModel = {
  system: {
    superadmin: { kind: "direct" },
    manage_subscribers: {
      kind: "union",
      rules: [{ kind: "direct" }, { kind: "computed", relation: "superadmin" }],
    },
    send_campaigns: {
      kind: "union",
      rules: [{ kind: "direct" }, { kind: "computed", relation: "superadmin" }],
    },
  },
};

const SEED_TUPLES: readonly RelationTuple[] = [
  {
    objectType: "system",
    objectId: "core",
    relation: "superadmin",
    subjectType: "did",
    subjectId: "did:plc:root",
  },
  {
    objectType: "entity",
    objectId: "umbrella-a",
    relation: "system",
    subjectType: "system",
    subjectId: "core",
  },
  {
    objectType: "entity",
    objectId: "acme",
    relation: "system",
    subjectType: "system",
    subjectId: "core",
  },
  {
    objectType: "entity",
    objectId: "umbrella-b",
    relation: "system",
    subjectType: "system",
    subjectId: "core",
  },
  {
    objectType: "entity",
    objectId: "beta",
    relation: "system",
    subjectType: "system",
    subjectId: "core",
  },
  {
    objectType: "entity",
    objectId: "acme",
    relation: "parent",
    subjectType: "entity",
    subjectId: "umbrella-a",
  },
  {
    objectType: "entity",
    objectId: "beta",
    relation: "parent",
    subjectType: "entity",
    subjectId: "umbrella-b",
  },
  {
    objectType: "entity",
    objectId: "umbrella-a",
    relation: "admin",
    subjectType: "did",
    subjectId: "did:plc:alice",
  },
  {
    objectType: "entity",
    objectId: "umbrella-a",
    relation: "moderator",
    subjectType: "did",
    subjectId: "did:plc:bob",
  },
  {
    objectType: "entity",
    objectId: "umbrella-b",
    relation: "admin",
    subjectType: "did",
    subjectId: "did:plc:carol",
  },
];

function createSeededRebacStore(): RebacStore {
  const raw = new DatabaseSync(":memory:");
  const sql = createNodeSqlStorage(raw);
  syncDrizzleSchema(sql, orbitRebacSchema);
  const db = createOrbDrizzle(sql, orbitRebacSchema);
  const store = createRebacStore(db, TEST_ORG_REBAC_MODEL);
  for (const tuple of SEED_TUPLES) {
    store.grant(tuple);
  }
  return store;
}

test("authorizeExistingRow mints frozen, unforgeable AuthorizedRow capabilities and enforces persisted scopes", () => {
  const rebac = createSeededRebacStore();
  const acmeRow = { job_id: "job-acme-1", entity_id: "acme", title: "Staff" };

  assert.throws(
    () =>
      authorizeExistingRow({
        rebac,
        actorDid: null,
        row: acmeRow,
        guard: { objectType: "entity", relation: "moderator" },
        scopeId: acmeRow.entity_id,
        operation: "upsertJob",
        systemId: "core",
      }),
    OrbAuthError,
  );

  const cap = authorizeExistingRow({
    rebac,
    actorDid: "did:plc:bob",
    row: acmeRow,
    guard: { objectType: "entity", relation: "moderator" },
    scopeId: acmeRow.entity_id,
    expectedScopeId: "acme",
    operation: "upsertJob",
    systemId: "core",
  });
  assert.equal(isAuthorizedRow(cap), true);
  assert.equal(Object.isFrozen(cap), true);
  assert.equal(cap.row, acmeRow);
  assert.equal(cap.scopeId, "acme");
  assert.equal(cap.scopeType, "entity");
  assert.equal(cap.actorDid, "did:plc:bob");

  assert.equal(
    isAuthorizedRow({
      row: acmeRow,
      actorDid: "did:plc:bob",
      scopeType: "entity",
      scopeId: "acme",
    }),
    false,
  );

  assert.throws(
    () =>
      authorizeExistingRow({
        rebac,
        actorDid: "did:plc:carol",
        row: acmeRow,
        guard: { objectType: "entity", relation: "moderator" },
        scopeId: acmeRow.entity_id,
        operation: "upsertJob",
        systemId: "core",
      }),
    OrbAuthError,
  );

  assert.throws(
    () =>
      authorizeExistingRow({
        rebac,
        actorDid: "did:plc:alice",
        row: acmeRow,
        guard: { objectType: "entity", relation: "moderator" },
        scopeId: acmeRow.entity_id,
        expectedScopeId: "umbrella-a",
        operation: "setEntityTags",
        systemId: "core",
      }),
    OrbAuthError,
  );

  const globalEventRow = { event_id: "ev-global", organizer_entity_id: null };
  assert.throws(
    () =>
      authorizeExistingRow({
        rebac,
        actorDid: "did:plc:bob",
        row: globalEventRow,
        guard: { objectType: "entity", relation: "moderator" },
        scopeId: globalEventRow.organizer_entity_id,
        expectedScopeId: "acme",
        operation: "setEntityTags",
        systemId: "core",
        allowSystemFallback: true,
        systemFallbackRelation: "manage_entities",
      }),
    OrbAuthError,
  );

  const superCap = authorizeExistingRow({
    rebac,
    actorDid: "did:plc:root",
    row: globalEventRow,
    guard: { objectType: "entity", relation: "moderator" },
    scopeId: globalEventRow.organizer_entity_id,
    expectedScopeId: null,
    operation: "setEntityTags",
    systemId: "core",
    allowSystemFallback: true,
    systemFallbackRelation: "manage_entities",
  });
  assert.equal(isAuthorizedRow(superCap), true);
  assert.equal(superCap.scopeType, "system");
  assert.equal(superCap.scopeId, "core");
});

test("Declarative ownerTuple: compileOrbOperations automatically grants, revokes on reparent, and revokes on delete", async () => {
  const jobsTable = sqliteTable("jobs", {
    job_id: text("job_id").primaryKey(),
    entity_id: text("entity_id").notNull(),
    job_title: text("job_title").notNull(),
  });

  const ops: Record<string, OrbOperationSpec> = {
    upsertJob: {
      name: "upsertJob",
      kind: "upsert",
      table: "jobs",
      pk: "job_id",
      scopeCol: "entity_id",
      ownerTuple: {
        objectType: "job",
        relation: "entity",
        subjectType: "entity",
        subjectCol: "entity_id",
      },
      guard: { objectType: "entity", relation: "moderator" },
      writes: ["jobs", "orbit_tuples"],
      audits: true,
    },
    deleteJob: {
      name: "deleteJob",
      kind: "delete",
      table: "jobs",
      pk: "job_id",
      ownerTuple: {
        objectType: "job",
        relation: "entity",
        subjectType: "entity",
        subjectCol: "entity_id",
      },
      guard: { objectType: "system", relation: "manage_jobs" },
      writes: ["jobs", "orbit_tuples"],
      audits: true,
    },
  };

  const raw = new DatabaseSync(":memory:");
  const sql = createNodeSqlStorage(raw);
  const orb = defineOrb({
    id: "owner-tuple-orb",
    schema: { jobsTable },
    rebac: TEST_ORG_REBAC_MODEL,
    systemId: "core",
    operations: ops,
    views: {
      jobs: (db) => db.select().from(jobsTable).all(),
    },
    methods: {},
  });
  const runtime = new OrbRuntime(sql, orb);
  await runtime.ensureMigrated();
  for (const tuple of SEED_TUPLES) {
    runtime.rebac!.grant(tuple);
  }
  const rebacDb = createOrbDrizzle(sql, orbitRebacSchema);

  await runtime.callMethod("did:plc:bob", "upsertJob", {
    job_id: "job-1",
    entity_id: "acme",
    job_title: "Acme Systems Engineer",
  });
  assert.equal(
    runtime.rebac!.check("did", "did:plc:bob", "moderate", "job", "job-1"),
    true,
  );
  assert.equal(
    runtime.rebac!.check("did", "did:plc:carol", "moderate", "job", "job-1"),
    false,
  );

  await runtime.callMethod("did:plc:bob", "upsertJob", {
    job_id: "job-1",
    entity_id: "acme",
    job_title: "Acme Principal Engineer",
  });
  assert.equal(
    runtime.rebac!.check("did", "did:plc:bob", "moderate", "job", "job-1"),
    true,
  );

  await runtime.callMethod("did:plc:root", "upsertJob", {
    job_id: "job-1",
    entity_id: "beta",
    job_title: "Beta Principal Engineer",
  });
  const jobOwnerTuplesAfterReparent = rebacDb
    .select()
    .from(orbitTuples)
    .where(eq(orbitTuples.object_id, "job-1"))
    .all();
  assert.equal(jobOwnerTuplesAfterReparent.length, 1);
  assert.equal(jobOwnerTuplesAfterReparent[0]?.subject_id, "beta");
  assert.equal(
    runtime.rebac!.check("did", "did:plc:bob", "moderate", "job", "job-1"),
    false,
    "Old entity moderator must immediately lose job#moderate after reparenting",
  );
  assert.equal(
    runtime.rebac!.check("did", "did:plc:carol", "moderate", "job", "job-1"),
    true,
    "New entity admin must gain job#moderate after reparenting",
  );

  await runtime.callMethod("did:plc:root", "deleteJob", { job_id: "job-1" });
  const jobOwnerTuplesAfterDelete = rebacDb
    .select()
    .from(orbitTuples)
    .where(eq(orbitTuples.object_id, "job-1"))
    .all();
  assert.equal(jobOwnerTuplesAfterDelete.length, 0);
  assert.equal(
    runtime.rebac!.check("did", "did:plc:carol", "moderate", "job", "job-1"),
    false,
  );
});

test("enforceReadPolicy & OrbRuntime viewPolicies/queryPolicies enforce Lean read_policy_fail_closed centrally", async () => {
  const rebac = createSeededRebacStore();
  rebac.grant({
    objectType: "system",
    objectId: "core",
    relation: "manage_imports",
    subjectType: "did",
    subjectId: "did:plc:importer",
  });

  const testViewPolicies: Readonly<Record<string, OrbReadPolicy>> = {
    jobs: { kind: "public" },
    audit: { kind: "authenticated" },
    admin: { kind: "operator" },
    imports: {
      kind: "capability",
      objectType: "system",
      relation: "manage_imports",
      objectId: "core",
    },
  };
  const testQueryPolicies: Readonly<Record<string, OrbReadPolicy>> = {
    listJobs: { kind: "public" },
    listImportSources: {
      kind: "capability",
      objectType: "system",
      relation: "manage_imports",
      objectId: "core",
    },
  };

  const policies: readonly [string, OrbReadPolicy][] = [
    ["public", testViewPolicies.jobs!],
    ["authenticated", testViewPolicies.audit!],
    ["operator", testViewPolicies.admin!],
    ["capability", testViewPolicies.imports!],
  ];

  for (const anonPrincipal of [
    null,
    undefined,
    "",
    "   ",
    { did: null },
    { did: "   ", isOperator: true },
  ]) {
    for (const [label, policy] of policies) {
      if (policy.kind === "public") {
        assert.doesNotThrow(() =>
          enforceReadPolicy(policy, {
            principal: anonPrincipal,
            rebac,
            operatorDid: "did:plc:operator",
          }),
        );
      } else {
        assert.throws(
          () =>
            enforceReadPolicy(policy, {
              principal: anonPrincipal,
              rebac,
              operatorDid: "did:plc:operator",
              targetName: label,
            }),
          OrbAuthError,
        );
      }
    }
  }

  assert.doesNotThrow(() =>
    enforceReadPolicy(
      { kind: "authenticated" },
      { principal: { did: "did:plc:bob" }, rebac },
    ),
  );
  assert.throws(
    () =>
      enforceReadPolicy(
        { kind: "operator" },
        {
          principal: { did: "did:plc:bob" },
          rebac,
          operatorDid: "did:plc:operator",
        },
      ),
    OrbAuthError,
  );
  assert.throws(
    () =>
      enforceReadPolicy(testViewPolicies.imports!, {
        principal: { did: "did:plc:bob" },
        rebac,
        systemId: "core",
      }),
    OrbAuthError,
  );

  assert.doesNotThrow(() =>
    enforceReadPolicy(
      { kind: "operator" },
      {
        principal: { did: "  did:plc:operator  " },
        rebac,
        operatorDid: "did:plc:operator",
      },
    ),
  );
  assert.doesNotThrow(() =>
    enforceReadPolicy(testViewPolicies.imports!, {
      principal: { did: "  did:plc:importer  " },
      rebac,
      systemId: "core",
    }),
  );

  let viewRuns = 0;
  let queryRuns = 0;
  const items = sqliteTable("items", { id: text("id").primaryKey() });
  const orb = defineOrb({
    id: "policy-enforced-orb",
    schema: { items },
    rebac: TEST_ORG_REBAC_MODEL,
    systemId: "core",
    viewPolicies: testViewPolicies,
    queryPolicies: testQueryPolicies,
    views: {
      jobs: () => {
        viewRuns += 1;
        return ["public-job"];
      },
      imports: () => {
        viewRuns += 1;
        return ["secret-import-source"];
      },
      unpoliciedView: () => {
        viewRuns += 1;
        return ["must-never-run"];
      },
    },
    queries: {
      listJobs: orbQuery(
        z.object({}),
        () => {
          queryRuns += 1;
          return ["public-job"];
        },
        { public: true },
      ),
      listImportSources: orbQuery(z.object({}), () => {
        queryRuns += 1;
        return ["secret-import"];
      }),
      unpoliciedQuery: orbQuery(
        z.object({}),
        () => {
          queryRuns += 1;
          return ["must-never-run"];
        },
        { public: true },
      ),
    },
    methods: {},
  });

  const runtime = new OrbRuntime(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    orb,
  );
  await runtime.ensureMigrated();
  runtime.rebac!.grant({
    objectType: "system",
    objectId: "core",
    relation: "manage_imports",
    subjectType: "did",
    subjectId: "did:plc:importer",
  });

  assert.deepEqual(await runtime.readView("jobs", null), ["public-job"]);
  assert.deepEqual(await runtime.invoke("listJobs", {}, null), ["public-job"]);
  assert.equal(viewRuns, 1);
  assert.equal(queryRuns, 1);

  await assert.rejects(() => runtime.readView("imports", null), OrbAuthError);
  await assert.rejects(
    () => runtime.readView("imports", { did: "did:plc:bob" }),
    OrbAuthError,
  );
  await assert.rejects(
    () => runtime.readView("unpoliciedView", { did: "did:plc:importer" }),
    OrbAuthError,
  );
  await assert.rejects(
    () => runtime.invoke("listImportSources", {}, null),
    OrbAuthError,
  );
  await assert.rejects(
    () => runtime.invoke("listImportSources", {}, { did: "did:plc:bob" }),
    OrbAuthError,
  );
  await assert.rejects(
    () => runtime.invoke("unpoliciedQuery", {}, { did: "did:plc:importer" }),
    OrbAuthError,
  );
  assert.equal(viewRuns, 1, "Denied views must never invoke view handler");
  assert.equal(queryRuns, 1, "Denied queries must never invoke query handler");

  assert.deepEqual(
    await runtime.readView("imports", { did: "  did:plc:importer  " }),
    ["secret-import-source"],
  );
  assert.deepEqual(
    await runtime.invoke(
      "listImportSources",
      {},
      { did: "  did:plc:importer  " },
    ),
    ["secret-import"],
  );
});

test("AOT validateInput & centralized principal.did normalization enforce enums, trimmed DIDs, and self-revoke guards", async () => {
  assert.equal(isValidOrbDid("did:plc:alice"), true);
  assert.equal(isValidOrbDid("did:web:worker-node.example"), true);
  assert.equal(isValidOrbDid("  did:plc:alice  "), false);
  assert.equal(isValidOrbDid("not-a-did"), false);

  let guardOrHandlerEntered = 0;
  const seenEvents: Array<{ principalDid: string; targetDid: string }> = [];

  const ops: Record<string, OrbOperationSpec> = {
    grantSystemRole: {
      name: "grantSystemRole",
      kind: "custom",
      guard: { objectType: "system", relation: "superadmin" },
      writes: ["orbit_tuples"],
      audits: false,
      argRules: [
        { field: "did", rule: { kind: "trimmedDid" } },
        {
          field: "relation",
          rule: {
            kind: "enumValues",
            values: ["manage_subscribers", "send_campaigns"],
          },
        },
      ],
    },
    revokeSystemRole: {
      name: "revokeSystemRole",
      kind: "custom",
      guard: { objectType: "system", relation: "superadmin" },
      writes: ["orbit_tuples"],
      audits: false,
      argRules: [
        { field: "did", rule: { kind: "trimmedDid" } },
        {
          field: "relation",
          rule: {
            kind: "enumValues",
            values: ["manage_subscribers", "send_campaigns"],
          },
        },
      ],
    },
  };

  const dummy = sqliteTable("dummy", { id: text("id").primaryKey() });
  const orb = defineOrb({
    id: "aot-validation-orb",
    schema: { dummy },
    rebac: TEST_ALERTS_REBAC_MODEL,
    systemId: "alerts",
    operations: ops,
    hooks: {
      grantSystemRole: {
        before() {
          guardOrHandlerEntered += 1;
        },
      },
    },
    views: {},
    methods: {
      grantSystemRole: orbMethod(
        z.object({
          did: z.string(),
          relation: z.enum(["manage_subscribers", "send_campaigns"]),
        }),
        (ctx, input) => {
          const principalDid = (ctx.principal as { did: string }).did;
          seenEvents.push({ principalDid, targetDid: input.did });
          ctx.rebac!.grant({
            objectType: "system",
            objectId: "alerts",
            relation: input.relation,
            subjectType: "did",
            subjectId: input.did,
          });
          return { principalDid, did: input.did, relation: input.relation };
        },
      ),
      revokeSystemRole: orbMethod(
        z.object({
          did: z.string(),
          relation: z.enum(["manage_subscribers", "send_campaigns"]),
        }),
        (ctx, input) => {
          const principalDid = (ctx.principal as { did: string }).did;
          if (input.did === principalDid) {
            throw new OrbAuthError("You cannot revoke your own access");
          }
          ctx.rebac!.revoke({
            objectType: "system",
            objectId: "alerts",
            relation: input.relation,
            subjectType: "did",
            subjectId: input.did,
          });
          return { revoked: true };
        },
      ),
    },
  });

  const runtime = new OrbRuntime(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    orb,
  );
  await runtime.ensureMigrated();
  runtime.rebac!.grant({
    objectType: "system",
    objectId: "alerts",
    relation: "superadmin",
    subjectType: "did",
    subjectId: "did:plc:operator",
  });

  await assert.rejects(
    () =>
      runtime.callMethod({ did: "did:plc:operator" }, "grantSystemRole", {
        did: "not-a-did",
        relation: "manage_subscribers",
      }),
    OrbValidationError,
  );
  await assert.rejects(
    () =>
      runtime.callMethod({ did: "did:plc:operator" }, "grantSystemRole", {
        did: "did:plc:alice",
        relation: "superadmin" as never,
      }),
    OrbValidationError,
  );
  assert.equal(guardOrHandlerEntered, 0);

  const granted = await runtime.callMethod(
    { did: "  did:plc:operator  " },
    "grantSystemRole",
    { did: "  did:plc:alice  ", relation: "manage_subscribers" },
  );
  assert.deepEqual(granted, {
    principalDid: "did:plc:operator",
    did: "did:plc:alice",
    relation: "manage_subscribers",
  });
  assert.equal(
    runtime.rebac!.check(
      "did",
      "did:plc:alice",
      "manage_subscribers",
      "system",
      "alerts",
    ),
    true,
  );

  await assert.rejects(
    () =>
      runtime.callMethod({ did: "  did:plc:operator\t" }, "revokeSystemRole", {
        did: "\ndid:plc:operator  ",
        relation: "manage_subscribers",
      }),
    (err: unknown) =>
      err instanceof OrbAuthError &&
      /cannot revoke your own/i.test(err.message),
  );
});
