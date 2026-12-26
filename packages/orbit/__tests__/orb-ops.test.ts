import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { eq } from "drizzle-orm";
import { sqliteTable, text } from "drizzle-orm/sqlite-core";
import {
  ARTBIN_VIEW_POLICIES,
  authorizeExistingRow,
  createNodeSqlStorage,
  createOrbDrizzle,
  defineOrb,
  enforceReadPolicy,
  HARBOUR_QUERY_POLICIES,
  HARBOUR_VIEW_POLICIES,
  isAuthorizedRow,
  isValidOrbDid,
  LISTS_VIEW_POLICIES,
  OrbAuthError,
  orbMethod,
  orbQuery,
  OrbRuntime,
  OrbValidationError,
  PARENT_MINT_DRT_VECTORS,
  PLOW_VIEW_POLICIES,
  REBAC_DRT_SCENARIOS,
  ROW_TRANSITION_DRT_VECTORS,
  SITE_VIEW_POLICIES,
  syncDrizzleSchema,
  z,
  type AuthorizedRow,
  type OrbOperationSpec,
  type OrbReadPolicy,
} from "../src/index.ts";
import {
  createRebacStore,
  HARBOUR_REBAC_MODEL,
  orbitRebacSchema,
  orbitTuples,
  PLOW_REBAC_MODEL,
  type RebacStore,
} from "../src/rebac.ts";

const HARBOUR_DRT_TUPLES = REBAC_DRT_SCENARIOS.find(
  (s) => s.name === "harbour_multi_partner_delegation",
)!.tuples;

function createSeededHarbourRebacStore(): RebacStore {
  const raw = new DatabaseSync(":memory:");
  const sql = createNodeSqlStorage(raw);
  syncDrizzleSchema(sql, orbitRebacSchema);
  const db = createOrbDrizzle(sql, orbitRebacSchema);
  const store = createRebacStore(db, HARBOUR_REBAC_MODEL);
  for (const tuple of HARBOUR_DRT_TUPLES) {
    store.grant(tuple);
  }
  return store;
}

test("authorizeExistingRow mints frozen, unforgeable AuthorizedRow capabilities and enforces persisted scopes", () => {
  const rebac = createSeededHarbourRebacStore();
  const acmeRow = { job_id: "job-acme-1", entity_id: "acme", title: "Staff" };

  // Unauthenticated actor fails closed
  assert.throws(
    () =>
      authorizeExistingRow({
        rebac,
        actorDid: null,
        row: acmeRow,
        guard: { objectType: "entity", relation: "moderator" },
        scopeId: acmeRow.entity_id,
        operation: "upsertJob",
        systemId: "harbour",
      }),
    OrbAuthError,
  );

  // Authorized partner moderator receives a branded, frozen capability token
  const cap = authorizeExistingRow({
    rebac,
    actorDid: "did:plc:bob",
    row: acmeRow,
    guard: { objectType: "entity", relation: "moderator" },
    scopeId: acmeRow.entity_id,
    expectedScopeId: "acme",
    operation: "upsertJob",
    systemId: "harbour",
  });
  assert.equal(isAuthorizedRow(cap), true);
  assert.equal(Object.isFrozen(cap), true);
  assert.equal(cap.row, acmeRow);
  assert.equal(cap.scopeId, "acme");
  assert.equal(cap.scopeType, "entity");
  assert.equal(cap.actorDid, "did:plc:bob");

  // Plain unbranded objects are never recognized as AuthorizedRow capabilities
  assert.equal(
    isAuthorizedRow({
      row: acmeRow,
      actorDid: "did:plc:bob",
      scopeType: "entity",
      scopeId: "acme",
    }),
    false,
  );

  // Cross-tenant admin (Carol on Genesis/Beta) cannot mint capability on Acme row
  assert.throws(
    () =>
      authorizeExistingRow({
        rebac,
        actorDid: "did:plc:carol",
        row: acmeRow,
        guard: { objectType: "entity", relation: "moderator" },
        scopeId: acmeRow.entity_id,
        operation: "upsertJob",
        systemId: "harbour",
      }),
    OrbAuthError,
  );

  // Confused-deputy scope mismatch: even when Alice holds moderator on BOTH technl and acme,
  // claiming expectedScopeId="technl" for a row persisted under "acme" fails closed.
  assert.throws(
    () =>
      authorizeExistingRow({
        rebac,
        actorDid: "did:plc:alice",
        row: acmeRow,
        guard: { objectType: "entity", relation: "moderator" },
        scopeId: acmeRow.entity_id,
        expectedScopeId: "technl",
        operation: "setEntityTags",
        systemId: "harbour",
      }),
    OrbAuthError,
  );

  // Null-scope global row denies non-system moderator, allows superadmin via system fallback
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
        systemId: "harbour",
        allowSystemFallback: true,
        systemFallbackRelation: "manage_entities",
      }),
    OrbAuthError,
  );

  const superCap = authorizeExistingRow({
    rebac,
    actorDid: "did:plc:jack",
    row: globalEventRow,
    guard: { objectType: "entity", relation: "moderator" },
    scopeId: globalEventRow.organizer_entity_id,
    expectedScopeId: null,
    operation: "setEntityTags",
    systemId: "harbour",
    allowSystemFallback: true,
    systemFallbackRelation: "manage_entities",
  });
  assert.equal(isAuthorizedRow(superCap), true);
  assert.equal(superCap.scopeType, "system");
  assert.equal(superCap.scopeId, "harbour");
});

test("DRT conformance: buildUpsertMethod & buildDeleteMethod match 100% of Lean 4 stepUpsert/stepDelete oracle vectors", async () => {
  assert.ok(ROW_TRANSITION_DRT_VECTORS.length >= 10);

  const scopedItems = sqliteTable("scoped_items", {
    pk: text("pk").primaryKey(),
    scope_id: text("scope_id"),
    label: text("label").notNull(),
  });

  for (const vec of ROW_TRANSITION_DRT_VECTORS) {
    const ops: Record<string, OrbOperationSpec> = {
      runOp: {
        name: "runOp",
        kind: vec.kind,
        table: "scoped_items",
        pk: "pk",
        scopeCol: "scope_id",
        guard: { objectType: vec.guardObjType, relation: vec.guardRel },
        writes: ["scoped_items"],
        audits: true,
      },
    };

    const raw = new DatabaseSync(":memory:");
    const sql = createNodeSqlStorage(raw);
    const orb = defineOrb({
      id: "drt-row-transition-orb",
      schema: { scopedItems },
      rebac: HARBOUR_REBAC_MODEL,
      systemId: "harbour",
      operations: ops,
      views: {
        items: (db) => db.select().from(scopedItems).all(),
      },
      methods: {},
    });
    const runtime = new OrbRuntime(sql, orb);
    await runtime.ensureMigrated();
    for (const tuple of HARBOUR_DRT_TUPLES) {
      runtime.rebac!.grant(tuple);
    }

    const db = createOrbDrizzle(sql, { scopedItems });
    if (vec.dbHasRow) {
      db.insert(scopedItems)
        .values({
          pk: vec.pk,
          scope_id: vec.dbScope,
          label: "persisted-original",
        })
        .run();
    }

    const payload: Record<string, unknown> = { pk: vec.pk };
    if (vec.kind === "upsert") {
      payload.label = "mutated";
    }
    if (vec.inputScope !== null) {
      payload.scope_id = vec.inputScope;
    } else if (!vec.dbHasRow && vec.kind === "upsert") {
      payload.scope_id = null;
    }

    if (vec.expectedAllowed) {
      await runtime.callMethod(vec.actorDid, "runOp", payload);
      const afterRow = db
        .select()
        .from(scopedItems)
        .where(eq(scopedItems.pk, vec.pk))
        .get();
      if (vec.kind === "upsert") {
        assert.ok(afterRow, `Expected row to exist after [${vec.label}]`);
        assert.equal(
          afterRow.scope_id ?? null,
          vec.expectedNextScope,
          `Post-upsert scope mismatch for [${vec.label}]`,
        );
        assert.equal(afterRow.label, "mutated");
      } else {
        assert.equal(
          afterRow,
          undefined,
          `Expected row deletion for [${vec.label}]`,
        );
      }
    } else {
      await assert.rejects(
        () => runtime.callMethod(vec.actorDid, "runOp", payload),
        OrbAuthError,
        `Expected OrbAuthError for [${vec.label}]`,
      );
      // Verify `upsert_preserves_foreign_scope` / `delete_preserves_foreign_scope`:
      // rejected calls leave pre-existing foreign rows 100% untouched!
      const afterRow = db
        .select()
        .from(scopedItems)
        .where(eq(scopedItems.pk, vec.pk))
        .get();
      if (vec.dbHasRow) {
        assert.deepEqual(
          afterRow,
          {
            pk: vec.pk,
            scope_id: vec.dbScope,
            label: "persisted-original",
          },
          `Persisted row was corrupted on rejected [${vec.label}]`,
        );
      } else {
        assert.equal(afterRow, undefined);
      }
    }
  }
});

interface TestEntityRow {
  readonly entity_id: string;
  readonly entity_kind: string;
}

function tryAuthorizedParentGrant(params: {
  rebac: RebacStore;
  actorDid: string;
  targetRow: TestEntityRow;
  relatedRow: TestEntityRow;
}): boolean {
  const { rebac, actorDid, targetRow, relatedRow } = params;
  const hasSystemManage =
    rebac.check("did", actorDid, "manage_entities", "system", "harbour") ||
    rebac.check("did", actorDid, "superadmin", "system", "harbour");

  let authorizedTarget: AuthorizedRow<TestEntityRow>;
  let authorizedRelated: AuthorizedRow<TestEntityRow>;
  try {
    authorizedTarget = authorizeExistingRow({
      rebac,
      actorDid,
      operation: "setEntityRelation",
      row: targetRow,
      guard: { objectType: "entity", relation: "manage_entities" },
      scopeId: targetRow.entity_id,
      systemId: "harbour",
      allowSystemFallback: true,
    });
    authorizedRelated = authorizeExistingRow({
      rebac,
      actorDid,
      operation: "setEntityRelation",
      row: relatedRow,
      guard: { objectType: "entity", relation: "manage_entities" },
      scopeId: relatedRow.entity_id,
      systemId: "harbour",
      allowSystemFallback: true,
    });
  } catch (err) {
    if (err instanceof OrbAuthError) return false;
    throw err;
  }

  const targetKind = authorizedTarget.row.entity_kind;
  const relatedKind = authorizedRelated.row.entity_kind;
  const canGrant =
    authorizedTarget.row.entity_id !== authorizedRelated.row.entity_id &&
    targetKind === "company" &&
    (relatedKind === "umbrella" ||
      (relatedKind === "company" && hasSystemManage));
  if (!canGrant) return false;

  rebac.grant(
    {
      objectType: "entity",
      objectId: authorizedTarget.row.entity_id,
      relation: "parent",
      subjectType: "entity",
      subjectId: authorizedRelated.row.entity_id,
    },
    actorDid,
  );
  return true;
}

test("DRT conformance: AuthorizedRow parent-tuple minting matches Lean 4 canGrantParentTuple & no_unilateral_parent_escalation", () => {
  assert.ok(PARENT_MINT_DRT_VECTORS.length >= 5);

  for (const vec of PARENT_MINT_DRT_VECTORS) {
    const rebac = createSeededHarbourRebacStore();
    const before = rebac.check(
      "did",
      vec.actorDid,
      vec.probeRel,
      "entity",
      vec.probeEntityId,
    );
    assert.equal(
      before,
      vec.probeBefore,
      `probeBefore mismatch [${vec.label}]`,
    );

    const allowed = tryAuthorizedParentGrant({
      rebac,
      actorDid: vec.actorDid,
      targetRow: { entity_id: vec.entityId, entity_kind: vec.entityKind },
      relatedRow: {
        entity_id: vec.relatedEntityId,
        entity_kind: vec.relatedEntityKind,
      },
    });
    assert.equal(
      allowed,
      vec.expectedAllowed,
      `canGrantParentTuple mismatch [${vec.label}]`,
    );

    const after = rebac.check(
      "did",
      vec.actorDid,
      vec.probeRel,
      "entity",
      vec.probeEntityId,
    );
    assert.equal(after, vec.probeAfter, `probeAfter mismatch [${vec.label}]`);
  }

  // Universal property mirror of `no_unilateral_parent_escalation`:
  // An actor holding ONLY `entity:E1#admin` (even if E1 is an umbrella!) can NEVER
  // flip `check(store, actor, r, entity:E2)` from false to true across ANY candidate
  // parent-minting edge `(child, parent)` and ANY entity relation `r`!
  const rebac = createSeededHarbourRebacStore();
  const entities: readonly TestEntityRow[] = [
    { entity_id: "technl", entity_kind: "umbrella" },
    { entity_id: "acme", entity_kind: "company" },
    { entity_id: "genesis", entity_kind: "umbrella" },
    { entity_id: "beta", entity_kind: "company" },
  ];
  const entityRelations = [
    "admin",
    "can_grant_moderator",
    "moderator",
    "manage_entities",
    "manage_events",
    "manage_news",
    "manage_imports",
  ] as const;

  // Alice holds `entity:technl#admin` (and manages `acme`), NOT `system#manage_entities`,
  // and NOT `entity:beta#manage_entities` or `entity:genesis#manage_entities`.
  for (const foreignId of ["beta", "genesis"] as const) {
    const beforeSnapshot = new Map<string, boolean>();
    for (const rel of entityRelations) {
      beforeSnapshot.set(
        rel,
        rebac.check("did", "did:plc:alice", rel, "entity", foreignId),
      );
    }

    for (const child of entities) {
      for (const parent of entities) {
        tryAuthorizedParentGrant({
          rebac,
          actorDid: "did:plc:alice",
          targetRow: child,
          relatedRow: parent,
        });
      }
    }

    for (const rel of entityRelations) {
      const wasBefore = beforeSnapshot.get(rel)!;
      const isAfter = rebac.check(
        "did",
        "did:plc:alice",
        rel,
        "entity",
        foreignId,
      );
      if (!wasBefore) {
        assert.equal(
          isAfter,
          false,
          `Escalation detected: did:plc:alice flipped entity:${foreignId}#${rel} from false to true!`,
        );
      }
    }
  }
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
    rebac: HARBOUR_REBAC_MODEL,
    systemId: "harbour",
    operations: ops,
    views: {
      jobs: (db) => db.select().from(jobsTable).all(),
    },
    methods: {},
  });
  const runtime = new OrbRuntime(sql, orb);
  await runtime.ensureMigrated();
  for (const tuple of HARBOUR_DRT_TUPLES) {
    runtime.rebac!.grant(tuple);
  }
  const rebacDb = createOrbDrizzle(sql, orbitRebacSchema);

  // 1. Initial insert automatically grants job:job-1#entity@entity:acme (zero manual hook!)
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

  // 2. Same-entity update preserves job:job-1#entity@entity:acme
  await runtime.callMethod("did:plc:bob", "upsertJob", {
    job_id: "job-1",
    entity_id: "acme",
    job_title: "Acme Principal Engineer",
  });
  assert.equal(
    runtime.rebac!.check("did", "did:plc:bob", "moderate", "job", "job-1"),
    true,
  );

  // 3. Reparenting from acme -> beta (`reparent_revokes_old_owner_tuple`) revokes old tuple & grants new tuple
  await runtime.callMethod("did:plc:jack", "upsertJob", {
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

  // 4. Deleting the row (`delete_revokes_owner_tuple`) revokes job:job-1#entity@entity:beta
  await runtime.callMethod("did:plc:jack", "deleteJob", { job_id: "job-1" });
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
  const rebac = createSeededHarbourRebacStore();
  rebac.grant({
    objectType: "system",
    objectId: "harbour",
    relation: "manage_imports",
    subjectType: "did",
    subjectId: "did:plc:importer",
  });

  // Verify Lean-emitted read policy catalogs exist across all 5 Orbs
  assert.equal(HARBOUR_VIEW_POLICIES.jobs?.kind, "public");
  assert.equal(HARBOUR_VIEW_POLICIES.imports?.kind, "capability");
  assert.equal(HARBOUR_VIEW_POLICIES.audit?.kind, "authenticated");
  assert.equal(PLOW_VIEW_POLICIES.vehicles?.kind, "public");
  assert.equal(PLOW_VIEW_POLICIES.subscribers?.kind, "capability");
  assert.equal(ARTBIN_VIEW_POLICIES.folders?.kind, "public");
  assert.equal(ARTBIN_VIEW_POLICIES.admin?.kind, "operator");
  assert.equal(LISTS_VIEW_POLICIES.lists?.kind, "public");
  assert.equal(SITE_VIEW_POLICIES.pages?.kind, "authenticated");

  const policies: readonly [string, OrbReadPolicy][] = [
    ["public", { kind: "public" }],
    ["authenticated", { kind: "authenticated" }],
    ["operator", { kind: "operator" }],
    [
      "capability",
      {
        kind: "capability",
        objectType: "system",
        relation: "manage_imports",
        objectId: "harbour",
      },
    ],
  ];

  // 1. Anonymous & whitespace-only principals ONLY pass .public (even if isOperator: true!)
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

  // 2. Non-operator authenticated DID passes .public & .authenticated, fails .operator & unprivileged .capability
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
      enforceReadPolicy(HARBOUR_VIEW_POLICIES.imports!, {
        principal: { did: "did:plc:bob" },
        rebac,
        systemId: "harbour",
      }),
    OrbAuthError,
  );

  // 3. Operator (including whitespace-padded DID) passes .operator; privileged DID passes .capability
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
    enforceReadPolicy(HARBOUR_VIEW_POLICIES.imports!, {
      principal: { did: "  did:plc:importer  " },
      rebac,
      systemId: "harbour",
    }),
  );

  // 4. OrbRuntime centrally enforces viewPolicies & queryPolicies BEFORE any handler executes
  let viewRuns = 0;
  let queryRuns = 0;
  const items = sqliteTable("items", { id: text("id").primaryKey() });
  const orb = defineOrb({
    id: "policy-enforced-orb",
    schema: { items },
    rebac: HARBOUR_REBAC_MODEL,
    systemId: "harbour",
    viewPolicies: HARBOUR_VIEW_POLICIES,
    queryPolicies: HARBOUR_QUERY_POLICIES,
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
    objectId: "harbour",
    relation: "manage_imports",
    subjectType: "did",
    subjectId: "did:plc:importer",
  });

  // Public view/query allowed anonymously
  assert.deepEqual(await runtime.readView("jobs", null), ["public-job"]);
  assert.deepEqual(await runtime.invoke("listJobs", {}, null), ["public-job"]);
  assert.equal(viewRuns, 1);
  assert.equal(queryRuns, 1);

  // Capability-gated & unpolicied views/queries fail closed BEFORE handlers run!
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

  // Authorized importer succeeds (including with whitespace-padded DID)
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
  assert.equal(isValidOrbDid("did:web:plow-source"), true);
  assert.equal(isValidOrbDid("  did:plc:alice  "), false);
  assert.equal(isValidOrbDid("not-a-did"), false);

  let guardOrHandlerEntered = 0;
  const seenEvents: Array<{ principalDid: string; targetDid: string }> = [];

  const ops: Record<string, OrbOperationSpec> = {
    grantPlowRole: {
      name: "grantPlowRole",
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
    revokePlowRole: {
      name: "revokePlowRole",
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
    rebac: PLOW_REBAC_MODEL,
    systemId: "plow",
    operations: ops,
    hooks: {
      grantPlowRole: {
        before() {
          guardOrHandlerEntered += 1;
        },
      },
    },
    views: {},
    methods: {
      grantPlowRole: orbMethod(
        z.object({
          did: z.string(),
          relation: z.enum(["manage_subscribers", "send_campaigns"]),
        }),
        (ctx, input) => {
          const principalDid = (ctx.principal as { did: string }).did;
          seenEvents.push({ principalDid, targetDid: input.did });
          ctx.rebac!.grant({
            objectType: "system",
            objectId: "plow",
            relation: input.relation,
            subjectType: "did",
            subjectId: input.did,
          });
          return { principalDid, did: input.did, relation: input.relation };
        },
      ),
      revokePlowRole: orbMethod(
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
            objectId: "plow",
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
    objectId: "plow",
    relation: "superadmin",
    subjectType: "did",
    subjectId: "did:plc:operator",
  });

  // 1. Invalid DID & invalid enum fail with OrbValidationError BEFORE guard/before/handler run
  await assert.rejects(
    () =>
      runtime.callMethod({ did: "did:plc:operator" }, "grantPlowRole", {
        did: "not-a-did",
        relation: "manage_subscribers",
      }),
    OrbValidationError,
  );
  await assert.rejects(
    () =>
      runtime.callMethod({ did: "did:plc:operator" }, "grantPlowRole", {
        did: "did:plc:alice",
        relation: "superadmin" as never,
      }),
    OrbValidationError,
  );
  assert.equal(guardOrHandlerEntered, 0);

  // 2. Whitespace-padded principal.did AND whitespace-padded input.did are both trimmed centrally
  const granted = await runtime.callMethod(
    { did: "  did:plc:operator  " },
    "grantPlowRole",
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
      "plow",
    ),
    true,
  );

  // 3. Whitespace-padded principal.did + differently-padded input.did cannot bypass self-revoke check!
  await assert.rejects(
    () =>
      runtime.callMethod({ did: "  did:plc:operator\t" }, "revokePlowRole", {
        did: "\ndid:plc:operator  ",
        relation: "manage_subscribers",
      }),
    (err: unknown) =>
      err instanceof OrbAuthError &&
      /cannot revoke your own/i.test(err.message),
  );
});
