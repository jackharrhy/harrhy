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
  HARBOUR_REBAC_MODEL,
  orbitRebacSchema,
  TEACMS_REBAC_MODEL,
} from "../src/rebac.ts";

function setupRebacDb() {
  const raw = new DatabaseSync(":memory:");
  const sql = createNodeSqlStorage(raw);
  syncDrizzleSchema(sql, orbitRebacSchema);
  return createOrbDrizzle(sql, orbitRebacSchema);
}

test("Harbour ReBAC enforces superadmin -> entity#admin -> entity#moderator delegation and scoped audit logs", () => {
  const db = setupRebacDb();
  const rebac = createRebacStore(db, HARBOUR_REBAC_MODEL);

  // Wire system & orgs
  rebac.grant({
    objectType: "system",
    objectId: "harbour",
    relation: "superadmin",
    subjectType: "did",
    subjectId: "did:plc:jack",
  });
  for (const entityId of ["technl", "colab", "unaffiliated"]) {
    rebac.grant({
      objectType: "entity",
      objectId: entityId,
      relation: "system",
      subjectType: "system",
      subjectId: "harbour",
    });
  }
  // CoLab is affiliated with TechNL
  rebac.grant({
    objectType: "entity",
    objectId: "colab",
    relation: "parent",
    subjectType: "entity",
    subjectId: "technl",
  });
  // Jobs
  rebac.grant({
    objectType: "job",
    objectId: "job-colab-1",
    relation: "entity",
    subjectType: "entity",
    subjectId: "colab",
  });
  rebac.grant({
    objectType: "job",
    objectId: "job-other-1",
    relation: "entity",
    subjectType: "entity",
    subjectId: "unaffiliated",
  });

  // Jack grants Alice entity#admin on technl
  rebac.grantDelegated({
    actorDid: "did:plc:jack",
    requiredRelation: "admin",
    tuple: {
      objectType: "entity",
      objectId: "technl",
      relation: "admin",
      subjectType: "did",
      subjectId: "did:plc:alice",
    },
  });

  // Alice (entity#admin) CAN delegate entity#moderator to Bob on technl
  rebac.grantDelegated({
    actorDid: "did:plc:alice",
    requiredRelation: "can_grant_moderator",
    tuple: {
      objectType: "entity",
      objectId: "technl",
      relation: "moderator",
      subjectType: "did",
      subjectId: "did:plc:bob",
    },
  });

  // Bob (entity#moderator) CANNOT delegate entity#moderator to Eve
  assert.throws(
    () =>
      rebac.grantDelegated({
        actorDid: "did:plc:bob",
        requiredRelation: "can_grant_moderator",
        tuple: {
          objectType: "entity",
          objectId: "technl",
          relation: "moderator",
          subjectType: "did",
          subjectId: "did:plc:eve",
        },
      }),
    /Forbidden/,
  );

  // Alice & Bob can moderate CoLab jobs, NOT unaffiliated jobs
  assert.equal(
    rebac.check("did", "did:plc:alice", "moderate", "job", "job-colab-1"),
    true,
  );
  assert.equal(
    rebac.check("did", "did:plc:bob", "moderate", "job", "job-colab-1"),
    true,
  );
  assert.equal(
    rebac.check("did", "did:plc:bob", "moderate", "job", "job-other-1"),
    false,
  );
  assert.deepEqual(rebac.listObjects("did", "did:plc:bob", "moderate", "job"), [
    "job-colab-1",
  ]);
  assert.deepEqual(
    rebac.listObjects("did", "did:plc:jack", "moderate", "job"),
    ["job-colab-1", "job-other-1"],
  );

  // Append scoped audit entries
  rebac.appendAudit({
    actorDid: "did:plc:bob",
    action: "job.approve",
    entityKind: "job",
    entityId: "job-colab-1",
    scopeType: "entity",
    scopeId: "colab",
  });
  rebac.appendAudit({
    actorDid: "did:plc:jack",
    action: "job.hide",
    entityKind: "job",
    entityId: "job-other-1",
    scopeType: "entity",
    scopeId: "unaffiliated",
  });

  // Bob sees only TechNL + CoLab audit entries; Jack sees everything
  const bobAudit = rebac.listAuditForDid({
    actorDid: "did:plc:bob",
    scopeRelation: "moderator",
    superadminSystemId: "harbour",
  });
  assert.equal(
    bobAudit.some((e) => e.scope_id === "unaffiliated"),
    false,
  );
  assert.equal(
    bobAudit.some((e) => e.entity_id === "job-colab-1"),
    true,
  );

  const jackAudit = rebac.listAuditForDid({
    actorDid: "did:plc:jack",
    scopeRelation: "moderator",
    superadminSystemId: "harbour",
  });
  assert.equal(
    jackAudit.some((e) => e.scope_id === "unaffiliated"),
    true,
  );
});

test("TeaCMS ReBAC supports folder subtree ownership, guestbook-only viewers, and cycle safety", () => {
  const db = setupRebacDb();
  const rebac = createRebacStore(db, TEACMS_REBAC_MODEL);

  rebac.grant({
    objectType: "folder",
    objectId: "jack:/blog",
    relation: "site",
    subjectType: "site",
    subjectId: "jack",
  });
  rebac.grant({
    objectType: "folder",
    objectId: "jack:/blog/2026",
    relation: "parent",
    subjectType: "folder",
    subjectId: "jack:/blog",
  });
  rebac.grant({
    objectType: "folder",
    objectId: "jack:/about",
    relation: "site",
    subjectType: "site",
    subjectId: "jack",
  });
  rebac.grant({
    objectType: "plugin",
    objectId: "jack:guestbook",
    relation: "site",
    subjectType: "site",
    subjectId: "jack",
  });
  // Carol owns only /blog
  rebac.grant({
    objectType: "folder",
    objectId: "jack:/blog",
    relation: "editor",
    subjectType: "did",
    subjectId: "did:plc:carol",
  });
  // Dave can ONLY view guestbook
  rebac.grant({
    objectType: "plugin",
    objectId: "jack:guestbook",
    relation: "viewer",
    subjectType: "did",
    subjectId: "did:plc:dave",
  });
  // Cyclic parent pointers must never hang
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
    rebac.check("did", "did:plc:carol", "editor", "folder", "jack:/blog/2026"),
    true,
  );
  assert.equal(
    rebac.check("did", "did:plc:carol", "editor", "folder", "jack:/about"),
    false,
  );
  assert.equal(
    rebac.check("did", "did:plc:dave", "viewer", "plugin", "jack:guestbook"),
    true,
  );
  assert.equal(
    rebac.check("did", "did:plc:dave", "editor", "site", "jack"),
    false,
  );
  assert.equal(
    rebac.check("did", "did:plc:nobody", "editor", "folder", "cycle:a"),
    false,
  );
});
