import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { createNodeSqlStorage } from "../src/do-sqlite.ts";
import { createOrbQueue, type OrbQueueJob } from "../src/queue.ts";

function setupQueue(options?: { tableName?: string }) {
  const raw = new DatabaseSync(":memory:");
  const sql = createNodeSqlStorage(raw);
  const queue = createOrbQueue(sql, options);
  return { raw, sql, queue };
}

test("enqueue -> processDue -> done and lazy schema creation", async () => {
  const { raw, queue } = setupQueue();

  // Table is not created until first operation
  const beforeTables = raw
    .prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='orbit_queue_jobs'",
    )
    .all();
  assert.equal(beforeTables.length, 0);

  const t0 = 1_700_000_000_000;
  const id = queue.enqueue({
    type: "send_email",
    payload: { to: "reader@example.com", subject: "Hello" },
    now: t0,
  });
  assert.ok(id.length > 0);

  const afterTables = raw
    .prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='orbit_queue_jobs'",
    )
    .all();
  assert.equal(afterTables.length, 1);

  assert.deepEqual(queue.stats(), { pending: 1, done: 0, dead: 0 });
  assert.equal(queue.nextDueAt(), t0);

  const received: OrbQueueJob[] = [];
  const res = await queue.processDue(
    async (job) => {
      received.push(job);
    },
    { now: t0 },
  );

  assert.deepEqual(res, {
    processed: 1,
    succeeded: 1,
    retried: 0,
    deadLettered: 0,
  });
  assert.equal(received.length, 1);
  assert.equal(received[0]!.id, id);
  assert.equal(received[0]!.type, "send_email");
  assert.deepEqual(received[0]!.payload, {
    to: "reader@example.com",
    subject: "Hello",
  });
  assert.deepEqual(queue.stats(), { pending: 0, done: 1, dead: 0 });
  assert.equal(queue.nextDueAt(), null);
});

test("transient failure -> exponential backoff retry -> eventual success", async () => {
  const { queue } = setupQueue();
  const t0 = 1_700_000_000_000;

  queue.enqueue({
    id: "job-transient",
    type: "deliver_webhook",
    payload: { url: "https://example.com/hook" },
    maxAttempts: 5,
    now: t0,
  });

  let callCount = 0;
  const handler = async () => {
    callCount += 1;
    if (callCount <= 2) {
      throw new Error(`503 Service Unavailable (attempt ${callCount})`);
    }
  };

  // Attempt 1 fails -> backoff = min(5000, 1000 * 2^0) = 1000ms
  const r1 = await queue.processDue(handler, {
    now: t0,
    baseBackoffMs: 1_000,
    maxBackoffMs: 5_000,
  });
  assert.deepEqual(r1, {
    processed: 1,
    succeeded: 0,
    retried: 1,
    deadLettered: 0,
  });
  assert.equal(queue.nextDueAt(), t0 + 1_000);

  // Too early -> nothing processed
  const tooEarly = await queue.processDue(handler, {
    now: t0 + 999,
    baseBackoffMs: 1_000,
    maxBackoffMs: 5_000,
  });
  assert.equal(tooEarly.processed, 0);

  // Attempt 2 fails -> backoff = min(5000, 1000 * 2^1) = 2000ms
  const t1 = t0 + 1_000;
  const r2 = await queue.processDue(handler, {
    now: t1,
    baseBackoffMs: 1_000,
    maxBackoffMs: 5_000,
  });
  assert.deepEqual(r2, {
    processed: 1,
    succeeded: 0,
    retried: 1,
    deadLettered: 0,
  });
  assert.equal(queue.nextDueAt(), t1 + 2_000);

  // Attempt 3 succeeds
  const t2 = t1 + 2_000;
  const r3 = await queue.processDue(handler, {
    now: t2,
    baseBackoffMs: 1_000,
    maxBackoffMs: 5_000,
  });
  assert.deepEqual(r3, {
    processed: 1,
    succeeded: 1,
    retried: 0,
    deadLettered: 0,
  });
  assert.equal(callCount, 3);
  assert.deepEqual(queue.stats(), { pending: 0, done: 1, dead: 0 });
  assert.equal(queue.nextDueAt(), null);
});

test("persistent failure -> Dead Letter Queue after maxAttempts and retryDead resurrection", async () => {
  const { queue } = setupQueue();
  const t0 = 1_700_000_000_000;

  queue.enqueue({
    id: "job-dlq",
    type: "send_campaign_email",
    payload: { campaignId: "cmp-1" },
    maxAttempts: 3,
    now: t0,
  });

  let shouldFail = true;
  const handler = async () => {
    if (shouldFail) {
      throw new Error("502 Bad Gateway");
    }
  };

  // Attempt 1 -> retry at t0 + 1000
  const r1 = await queue.processDue(handler, {
    now: t0,
    baseBackoffMs: 1_000,
    maxBackoffMs: 10_000,
  });
  assert.equal(r1.retried, 1);
  assert.equal(r1.deadLettered, 0);

  // Attempt 2 -> retry at t0 + 1000 + 2000
  const r2 = await queue.processDue(handler, {
    now: t0 + 1_000,
    baseBackoffMs: 1_000,
    maxBackoffMs: 10_000,
  });
  assert.equal(r2.retried, 1);
  assert.equal(r2.deadLettered, 0);

  // Attempt 3 (hits maxAttempts=3) -> dead-lettered
  const tDead = t0 + 3_000;
  const r3 = await queue.processDue(handler, {
    now: tDead,
    baseBackoffMs: 1_000,
    maxBackoffMs: 10_000,
  });
  assert.deepEqual(r3, {
    processed: 1,
    succeeded: 0,
    retried: 0,
    deadLettered: 1,
  });
  assert.deepEqual(queue.stats(), { pending: 0, done: 0, dead: 1 });
  assert.equal(queue.nextDueAt(), null);

  const deadJobs = queue.listDead();
  assert.equal(deadJobs.length, 1);
  assert.equal(deadJobs[0]!.id, "job-dlq");
  assert.equal(deadJobs[0]!.status, "dead");
  assert.equal(deadJobs[0]!.attempts, 3);
  assert.equal(deadJobs[0]!.lastError, "502 Bad Gateway");

  // retryDead returns false for unknown job IDs
  assert.equal(queue.retryDead("nonexistent", tDead + 5_000), false);

  // retryDead resurrects dead job back to pending with attempts=0 and runAt=now
  const tRevive = tDead + 5_000;
  assert.equal(queue.retryDead("job-dlq", tRevive), true);
  assert.deepEqual(queue.stats(), { pending: 1, done: 0, dead: 0 });
  assert.equal(queue.nextDueAt(), tRevive);
  assert.equal(queue.listDead().length, 0);

  // Now handler succeeds on resurrected job
  shouldFail = false;
  const r4 = await queue.processDue(handler, { now: tRevive });
  assert.deepEqual(r4, {
    processed: 1,
    succeeded: 1,
    retried: 0,
    deadLettered: 0,
  });
  assert.deepEqual(queue.stats(), { pending: 0, done: 1, dead: 0 });
});

test("nextDueAt returns earliest pending run_at across delayed jobs", () => {
  const { queue } = setupQueue();
  const t0 = 1_700_000_000_000;

  assert.equal(queue.nextDueAt(), null);

  queue.enqueue({
    id: "later",
    type: "a",
    payload: null,
    delayMs: 60_000,
    now: t0,
  });
  queue.enqueue({
    id: "sooner",
    type: "b",
    payload: null,
    delayMs: 10_000,
    now: t0,
  });
  queue.enqueue({
    id: "latest",
    type: "c",
    payload: null,
    delayMs: 120_000,
    now: t0,
  });

  assert.equal(queue.nextDueAt(), t0 + 10_000);
});

test("pruneDone removes only completed jobs older than cutoff", async () => {
  const { queue } = setupQueue();
  const day = 24 * 60 * 60 * 1000;
  const t0 = 1_700_000_000_000;

  queue.enqueue({ id: "old-done", type: "t", payload: 1, now: t0 });
  await queue.processDue(async () => {}, { now: t0 });

  queue.enqueue({
    id: "recent-done",
    type: "t",
    payload: 2,
    now: t0 + 6 * day,
  });
  await queue.processDue(async () => {}, { now: t0 + 6 * day });

  queue.enqueue({
    id: "still-pending",
    type: "t",
    payload: 3,
    delayMs: 10 * day,
    now: t0,
  });

  queue.enqueue({
    id: "still-dead",
    type: "t",
    payload: 4,
    maxAttempts: 1,
    now: t0,
  });
  await queue.processDue(
    async () => {
      throw new Error("boom");
    },
    { now: t0 },
  );

  assert.deepEqual(queue.stats(), { pending: 1, done: 2, dead: 1 });

  // At t0 + 8 days, with 7-day default cutoff, only "old-done" is pruned
  const pruned = queue.pruneDone(7 * day, t0 + 8 * day);
  assert.equal(pruned, 1);
  assert.deepEqual(queue.stats(), { pending: 1, done: 1, dead: 1 });
});

test("supports custom tableName and rejects invalid tableName", () => {
  const { raw, queue } = setupQueue({ tableName: "custom_retry_jobs" });
  queue.enqueue({ type: "ping", payload: { ok: true }, now: 1000 });
  const tables = raw
    .prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='custom_retry_jobs'",
    )
    .all();
  assert.equal(tables.length, 1);

  assert.throws(
    () => setupQueue({ tableName: "bad; DROP TABLE users;" }),
    /Invalid queue tableName/,
  );
});
