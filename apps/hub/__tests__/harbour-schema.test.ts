import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import {
  createNodeSqlStorage,
  createOrbDrizzle,
  syncDrizzleSchema,
} from "@harrhy/orbit";
import {
  HARBOURJOB_INITIAL_STATE,
  transitionHarbourJob,
  type HarbourJobEvent,
  type HarbourJobState,
} from "../src/orbs/harbour-job.machine.gen.ts";
import { harbourSchema } from "../src/orbs/harbour-schema.gen.ts";

const {
  harbourAuditLog,
  harbourEntities,
  harbourEntityRelations,
  harbourJobs,
} = harbourSchema;

test("Lean-generated HarbourJob state machine enforces moderation and no-resurrection invariants", () => {
  const s0: HarbourJobState = HARBOURJOB_INITIAL_STATE;
  const ev: HarbourJobEvent = "block";
  assert.equal(transitionHarbourJob(s0, ev), "blocked");
  assert.equal(transitionHarbourJob("blocked", "approve"), null);
  assert.equal(transitionHarbourJob("rejected", "scraper_seen"), "rejected");
});

test("Lean-generated harbourSchema syncs all 14 BCNF tables cleanly into SQLite", () => {
  const raw = new DatabaseSync(":memory:");
  const sql = createNodeSqlStorage(raw);
  syncDrizzleSchema(sql, harbourSchema);
  const db = createOrbDrizzle(sql, harbourSchema);

  const now = Date.now();
  db.insert(harbourEntities)
    .values([
      {
        entity_id: "partner-technl",
        entity_slug: "technl",
        entity_name: "techNL",
        entity_kind: "partner",
        entity_created_at: now,
      },
      {
        entity_id: "company-colab",
        entity_slug: "colab",
        entity_name: "CoLab Software",
        entity_kind: "company",
        entity_created_at: now,
      },
    ])
    .run();

  db.insert(harbourEntityRelations)
    .values({
      entity_id: "company-colab",
      related_entity_id: "partner-technl",
      relation_kind: "member",
      verified_at: now,
      verified_by: "did:plc:jack",
    })
    .run();

  db.insert(harbourJobs)
    .values({
      job_id: "job-1",
      entity_id: "company-colab",
      job_title: "Staff Engineer",
      job_status: "published",
      posted_at: now,
    })
    .run();

  db.insert(harbourAuditLog)
    .values({
      audit_id: "audit-1",
      actor_did: "did:plc:alice",
      action: "job.approve",
      entity_kind: "job",
      entity_id: "job-1",
      scope_entity_id: "company-colab",
      created_at: now,
    })
    .run();

  assert.equal(Object.keys(harbourSchema).length, 14);
  assert.equal(db.select().from(harbourEntities).all().length, 2);
  assert.equal(db.select().from(harbourEntityRelations).all().length, 1);
  assert.equal(db.select().from(harbourJobs).all().length, 1);
  assert.equal(db.select().from(harbourAuditLog).all().length, 1);
});
