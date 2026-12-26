import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import {
  createNodeSqlStorage,
  createOrbDrizzle,
  syncDrizzleSchema,
} from "../src/do-sqlite.ts";
import {
  createRebacStore,
  orbitRebacSchema,
  type RebacModel,
} from "../src/rebac.ts";

const HIERARCHICAL_ORG_MODEL: RebacModel = {
  system: {
    superadmin: { kind: "direct" },
    manage_items: {
      kind: "union",
      rules: [{ kind: "direct" }, { kind: "computed", relation: "superadmin" }],
    },
  },
  org: {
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
  },
  item: {
    moderate: {
      kind: "union",
      rules: [
        {
          kind: "tupleToUserset",
          tuplesetRelation: "org",
          computedRelation: "moderator",
        },
        {
          kind: "tupleToUserset",
          tuplesetRelation: "system",
          computedRelation: "manage_items",
        },
      ],
    },
  },
};

const WORKSPACE_FOLDER_MODEL: RebacModel = {
  workspace: {
    owner: { kind: "direct" },
    editor: {
      kind: "union",
      rules: [{ kind: "direct" }, { kind: "computed", relation: "owner" }],
    },
  },
  folder: {
    editor: {
      kind: "union",
      rules: [
        { kind: "direct" },
        {
          kind: "tupleToUserset",
          tuplesetRelation: "parent",
          computedRelation: "editor",
        },
        {
          kind: "tupleToUserset",
          tuplesetRelation: "workspace",
          computedRelation: "editor",
        },
      ],
    },
  },
  addon: {
    viewer: {
      kind: "union",
      rules: [
        { kind: "direct" },
        {
          kind: "tupleToUserset",
          tuplesetRelation: "workspace",
          computedRelation: "editor",
        },
      ],
    },
  },
};

function setupRebacDb() {
  const raw = new DatabaseSync(":memory:");
  const sql = createNodeSqlStorage(raw);
  syncDrizzleSchema(sql, orbitRebacSchema);
  return createOrbDrizzle(sql, orbitRebacSchema);
}

test("createRebacStore enforces superadmin -> org#admin -> org#moderator delegation and scoped audit logs", () => {
  const db = setupRebacDb();
  const rebac = createRebacStore(db, HIERARCHICAL_ORG_MODEL);

  rebac.grant({
    objectType: "system",
    objectId: "core",
    relation: "superadmin",
    subjectType: "did",
    subjectId: "did:plc:root",
  });
  for (const orgId of ["umbrella-a", "child-a", "unaffiliated"]) {
    rebac.grant({
      objectType: "org",
      objectId: orgId,
      relation: "system",
      subjectType: "system",
      subjectId: "core",
    });
  }
  rebac.grant({
    objectType: "org",
    objectId: "child-a",
    relation: "parent",
    subjectType: "org",
    subjectId: "umbrella-a",
  });
  rebac.grant({
    objectType: "item",
    objectId: "item-child-1",
    relation: "org",
    subjectType: "org",
    subjectId: "child-a",
  });
  rebac.grant({
    objectType: "item",
    objectId: "item-other-1",
    relation: "org",
    subjectType: "org",
    subjectId: "unaffiliated",
  });

  rebac.grantDelegated({
    actorDid: "did:plc:root",
    requiredRelation: "admin",
    tuple: {
      objectType: "org",
      objectId: "umbrella-a",
      relation: "admin",
      subjectType: "did",
      subjectId: "did:plc:alice",
    },
  });

  rebac.grantDelegated({
    actorDid: "did:plc:alice",
    requiredRelation: "can_grant_moderator",
    tuple: {
      objectType: "org",
      objectId: "umbrella-a",
      relation: "moderator",
      subjectType: "did",
      subjectId: "did:plc:bob",
    },
  });

  assert.throws(
    () =>
      rebac.grantDelegated({
        actorDid: "did:plc:bob",
        requiredRelation: "can_grant_moderator",
        tuple: {
          objectType: "org",
          objectId: "umbrella-a",
          relation: "moderator",
          subjectType: "did",
          subjectId: "did:plc:eve",
        },
      }),
    /Forbidden/,
  );

  assert.equal(
    rebac.check("did", "did:plc:alice", "moderate", "item", "item-child-1"),
    true,
  );
  assert.equal(
    rebac.check("did", "did:plc:bob", "moderate", "item", "item-child-1"),
    true,
  );
  assert.equal(
    rebac.check("did", "did:plc:bob", "moderate", "item", "item-other-1"),
    false,
  );
  assert.deepEqual(
    rebac.listObjects("did", "did:plc:bob", "moderate", "item"),
    ["item-child-1"],
  );
  assert.deepEqual(
    rebac.listObjects("did", "did:plc:root", "moderate", "item"),
    ["item-child-1", "item-other-1"],
  );

  rebac.appendAudit({
    actorDid: "did:plc:bob",
    action: "item.approve",
    entityKind: "item",
    entityId: "item-child-1",
    scopeType: "org",
    scopeId: "child-a",
  });
  rebac.appendAudit({
    actorDid: "did:plc:root",
    action: "item.hide",
    entityKind: "item",
    entityId: "item-other-1",
    scopeType: "org",
    scopeId: "unaffiliated",
  });

  const bobAudit = rebac.listAuditForDid({
    actorDid: "did:plc:bob",
    scopeRelation: "moderator",
    superadminSystemId: "core",
  });
  assert.equal(
    bobAudit.some((e) => e.scope_id === "unaffiliated"),
    false,
  );
  assert.equal(
    bobAudit.some((e) => e.entity_id === "item-child-1"),
    true,
  );

  const rootAudit = rebac.listAuditForDid({
    actorDid: "did:plc:root",
    scopeRelation: "moderator",
    superadminSystemId: "core",
  });
  assert.equal(
    rootAudit.some((e) => e.scope_id === "unaffiliated"),
    true,
  );
});

test("createRebacStore supports folder subtree ownership, addon-only viewers, and cycle safety", () => {
  const db = setupRebacDb();
  const rebac = createRebacStore(db, WORKSPACE_FOLDER_MODEL);

  rebac.grant({
    objectType: "folder",
    objectId: "ws1:/docs",
    relation: "workspace",
    subjectType: "workspace",
    subjectId: "ws1",
  });
  rebac.grant({
    objectType: "folder",
    objectId: "ws1:/docs/2026",
    relation: "parent",
    subjectType: "folder",
    subjectId: "ws1:/docs",
  });
  rebac.grant({
    objectType: "folder",
    objectId: "ws1:/about",
    relation: "workspace",
    subjectType: "workspace",
    subjectId: "ws1",
  });
  rebac.grant({
    objectType: "addon",
    objectId: "ws1:comments",
    relation: "workspace",
    subjectType: "workspace",
    subjectId: "ws1",
  });
  rebac.grant({
    objectType: "folder",
    objectId: "ws1:/docs",
    relation: "editor",
    subjectType: "did",
    subjectId: "did:plc:carol",
  });
  rebac.grant({
    objectType: "addon",
    objectId: "ws1:comments",
    relation: "viewer",
    subjectType: "did",
    subjectId: "did:plc:dave",
  });
  rebac.grant({
    objectType: "folder",
    objectId: "cycle:a",
    relation: "parent",
    subjectType: "folder",
    subjectId: "cycle:b",
  });
  rebac.grant({
    objectType: "folder",
    objectId: "cycle:b",
    relation: "parent",
    subjectType: "folder",
    subjectId: "cycle:a",
  });

  assert.equal(
    rebac.check("did", "did:plc:carol", "editor", "folder", "ws1:/docs/2026"),
    true,
  );
  assert.equal(
    rebac.check("did", "did:plc:carol", "editor", "folder", "ws1:/about"),
    false,
  );
  assert.equal(
    rebac.check("did", "did:plc:dave", "viewer", "addon", "ws1:comments"),
    true,
  );
  assert.equal(
    rebac.check("did", "did:plc:dave", "editor", "workspace", "ws1"),
    false,
  );
  assert.equal(
    rebac.check("did", "did:plc:nobody", "editor", "folder", "cycle:a"),
    false,
  );
});
