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
import {
  CONTACTSUBMISSION_INITIAL_STATE,
  transitionContactSubmission,
  type ContactSubmissionEvent,
  type ContactSubmissionState,
} from "../src/plugins/contact-form/status.machine.gen.ts";
import {
  GUESTBOOKENTRY_INITIAL_STATE,
  transitionGuestbookEntry,
  type GuestbookEntryEvent,
  type GuestbookEntryState,
} from "../src/plugins/guestbook/status.machine.gen.ts";

const {
  harbourAuditLog,
  harbourJobs,
  harbourOrganizationAffiliations,
  harbourOrganizations,
} = harbourSchema;

test("Lean-generated Hub & Harbour state machines enforce moderation and no-resurrection invariants", () => {
  const s0: HarbourJobState = HARBOURJOB_INITIAL_STATE;
  const ev: HarbourJobEvent = "block";
  assert.equal(transitionHarbourJob(s0, ev), "blocked");
  assert.equal(transitionHarbourJob("blocked", "approve"), null);
  assert.equal(transitionHarbourJob("rejected", "scraper_seen"), "rejected");

  const c0: ContactSubmissionState = CONTACTSUBMISSION_INITIAL_STATE;
  const cev: ContactSubmissionEvent = "mark_read";
  assert.equal(transitionContactSubmission(c0, cev), "read");

  const g0: GuestbookEntryState = GUESTBOOKENTRY_INITIAL_STATE;
  const gev: GuestbookEntryEvent = "approve";
  assert.equal(transitionGuestbookEntry(g0, gev), "approved");
  assert.equal(transitionGuestbookEntry("approved", "reject"), "rejected");
});

test("Lean-generated harbourSchema syncs all 16 BCNF tables cleanly into SQLite", () => {
  const raw = new DatabaseSync(":memory:");
  const sql = createNodeSqlStorage(raw);
  syncDrizzleSchema(sql, harbourSchema);
  const db = createOrbDrizzle(sql, harbourSchema);

  const now = Date.now();
  db.insert(harbourOrganizations)
    .values([
      {
        org_id: "org-technl",
        org_slug: "technl",
        org_name: "techNL",
        org_kind: "partner",
        org_created_at: now,
      },
      {
        org_id: "org-colab",
        org_slug: "colab",
        org_name: "CoLab Software",
        org_kind: "company",
        org_created_at: now,
      },
    ])
    .run();

  db.insert(harbourOrganizationAffiliations)
    .values({
      org_id: "org-colab",
      parent_org_id: "org-technl",
      affiliation_kind: "member",
      verified_at: now,
      verified_by: "did:plc:jack",
    })
    .run();

  db.insert(harbourJobs)
    .values({
      job_id: "job-1",
      org_id: "org-colab",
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
      scope_org_id: "org-colab",
      created_at: now,
    })
    .run();

  assert.equal(Object.keys(harbourSchema).length, 16);
  assert.equal(db.select().from(harbourOrganizations).all().length, 2);
  assert.equal(
    db.select().from(harbourOrganizationAffiliations).all().length,
    1,
  );
  assert.equal(db.select().from(harbourJobs).all().length, 1);
  assert.equal(db.select().from(harbourAuditLog).all().length, 1);
});
