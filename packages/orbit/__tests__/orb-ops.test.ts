import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { eq } from "drizzle-orm";
import { sqliteTable, text } from "drizzle-orm/sqlite-core";
import {
  createNodeSqlStorage,
  createOrbDrizzle,
  syncDrizzleSchema,
} from "../src/do-sqlite.ts";
import {
  PARENT_MINT_DRT_VECTORS,
  REBAC_DRT_SCENARIOS,
  ROW_TRANSITION_DRT_VECTORS,
} from "../src/drt-vectors.gen.ts";
import {
  authorizeExistingRow,
  isAuthorizedRow,
  OrbAuthError,
  type AuthorizedRow,
  type OrbOperationSpec,
} from "../src/index.ts";
import { defineOrb, OrbRuntime } from "../src/orb.ts";
import {
  createRebacStore,
  HARBOUR_REBAC_MODEL,
  orbitRebacSchema,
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
