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
  OrbAuthError,
  OrbRuntime,
  syncDrizzleSchema,
  type AuthorizedRow,
  type OrbOperationSpec,
} from "@harrhy/orbit";
import {
  createRebacStore,
  evaluateRebacCheck,
  orbitRebacSchema,
  type RebacModel,
  type RebacStore,
} from "@harrhy/orbit/rebac";
import {
  MACHINE_DRT_SUITES,
  PARENT_MINT_DRT_VECTORS,
  REBAC_DRT_SCENARIOS,
  ROW_TRANSITION_DRT_VECTORS,
} from "../src/drt-vectors.gen.ts";
import {
  ARTBIN_QUERY_POLICIES,
  ARTBIN_VIEW_POLICIES,
  HARBOUR_QUERY_POLICIES,
  HARBOUR_VIEW_POLICIES,
  LISTS_QUERY_POLICIES,
  LISTS_VIEW_POLICIES,
  PLOW_QUERY_POLICIES,
  PLOW_VIEW_POLICIES,
  SITE_VIEW_POLICIES,
} from "../src/read-policies.gen.ts";
import {
  getHarbourEntityAccessPolicy,
  HARBOUR_ENTITY_ACCESS_POLICIES,
  HARBOUR_REBAC_MODEL,
  LISTS_REBAC_MODEL,
  normalizeHarbourEntityKind,
  PLOW_REBAC_MODEL,
  SLUGGERS_REBAC_MODEL,
  TEACMS_REBAC_MODEL,
} from "../src/rebac-models.gen.ts";

const REBAC_MODELS_BY_NAME: Record<
  (typeof REBAC_DRT_SCENARIOS)[number]["model"],
  RebacModel
> = {
  harbour: HARBOUR_REBAC_MODEL,
  teacms: TEACMS_REBAC_MODEL,
  plow: PLOW_REBAC_MODEL,
  lists: LISTS_REBAC_MODEL,
  sluggers: SLUGGERS_REBAC_MODEL,
};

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
  assert.equal(byName.size, 11);

  for (const v of byName.get("SluggersTrade")!) {
    if (
      v.state === "accepted" ||
      v.state === "denied" ||
      v.state === "cancelled"
    ) {
      assert.equal(
        v.expected,
        null,
        `SluggersTrade '${v.state}' must be strictly absorbing (event=${v.event})`,
      );
    }
  }
  const matchFinishFromUpcoming = byName
    .get("SluggersMatch")!
    .find((v) => v.state === "upcoming" && v.event === "finish_match");
  assert.equal(matchFinishFromUpcoming?.expected, null);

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

test("Harrhy generated read-policy catalogs and entity-kind access matrix match Lean 4 specs", () => {
  assert.equal(HARBOUR_VIEW_POLICIES.jobs?.kind, "public");
  assert.equal(HARBOUR_VIEW_POLICIES.imports?.kind, "capability");
  assert.equal(HARBOUR_VIEW_POLICIES.audit?.kind, "authenticated");
  assert.equal(HARBOUR_QUERY_POLICIES.listJobs?.kind, "public");
  assert.equal(PLOW_VIEW_POLICIES.vehicles?.kind, "public");
  assert.equal(PLOW_VIEW_POLICIES.subscribers?.kind, "capability");
  assert.equal(PLOW_QUERY_POLICIES.listLiveVehicles?.kind, "public");
  assert.equal(ARTBIN_VIEW_POLICIES.folders?.kind, "public");
  assert.equal(ARTBIN_VIEW_POLICIES.admin?.kind, "operator");
  assert.equal(ARTBIN_QUERY_POLICIES.listFiles?.kind, "public");
  assert.equal(LISTS_VIEW_POLICIES.lists?.kind, "public");
  assert.equal(LISTS_QUERY_POLICIES.listLists?.kind, "public");
  assert.equal(SITE_VIEW_POLICIES.pages?.kind, "authenticated");

  assert.equal(normalizeHarbourEntityKind("  PERSON "), "person");
  assert.equal(normalizeHarbourEntityKind("unknown"), "company");
  assert.equal(HARBOUR_ENTITY_ACCESS_POLICIES.person.manageNews, false);
  assert.equal(getHarbourEntityAccessPolicy("umbrella").manageCompanies, true);
});
