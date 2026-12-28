import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { OrbRuntime } from "@harrhy/orbit";
import { sealSession } from "@harrhy/atproto/session";
import type { TelemetryEnv } from "../src/env.ts";
import { parseOtlpLogsPayload } from "../src/otlp.ts";
import { createTelemetryRouter } from "../src/router.tsx";
import { openInfraRpc } from "../src/rpc.ts";
import { createTelemetryStore, TelemetryOrb } from "../src/store.ts";

const SESSION_SECRET = "infra-issues-test-secret-key-32b!!";
const OPERATOR_DID = "did:plc:jackoperator";

function createTestStore() {
  const runtime = new OrbRuntime(new DatabaseSync(":memory:"), TelemetryOrb, {
    pollIntervalMs: 0,
    authorize: () => true,
  });
  const storedObjects = new Map<string, Uint8Array | string>();
  const store = createTelemetryStore(runtime, {
    defaultGear: "cruise",
    bucket: {
      async put(key, value) {
        storedObjects.set(
          key,
          typeof value === "string"
            ? value
            : new Uint8Array(
                value instanceof ArrayBuffer
                  ? value
                  : value.buffer.slice(
                      value.byteOffset,
                      value.byteOffset + value.byteLength,
                    ),
              ),
        );
      },
    },
  });
  return { runtime, store, storedObjects };
}

function makeErrorEvent(opts: {
  ts: number;
  service?: string;
  operation?: string;
  errorType?: string;
  errorMessage?: string;
  traceId?: string;
  httpRoute?: string;
  httpStatus?: number;
}) {
  return parseOtlpLogsPayload([
    {
      ts: opts.ts,
      service: opts.service ?? "hub",
      environment: "production",
      "event.kind": "request",
      operation: opts.operation ?? "hub.plow.poll",
      outcome: "error",
      trace_id:
        opts.traceId ?? crypto.randomUUID().replaceAll("-", "").slice(0, 32),
      span_id: crypto.randomUUID().replaceAll("-", "").slice(0, 16),
      "http.route": opts.httpRoute ?? "/api/plow",
      "http.status": opts.httpStatus ?? 500,
      "error.type": opts.errorType ?? "UpstreamError",
      "error.message": opts.errorMessage ?? "Upstream timeout after 5000ms",
    },
  ])[0]!;
}

test("compaction never deletes unarchived telemetry_events, compacts >120 archived rows down to oldest 1 + newest 4, and flushToR2 archives all unarchived rows", async () => {
  const { store, storedObjects } = createTestStore();
  const baseTs = Date.now() - 300_000;

  // 1. Ingest 130 identical-fingerprint error events (unarchived so far)
  const batch1 = Array.from({ length: 130 }, (_, i) =>
    makeErrorEvent({
      ts: baseTs + i * 1000,
      errorMessage: `Upstream timeout after ${5000 + i} ms`,
    }),
  );
  await store.ingestEvents(batch1);

  const { issues } = await store.listIssues({ status: "open" });
  assert.equal(issues.length, 1);
  const fp = issues[0]!.fingerprint;
  assert.equal(issues[0]!.occurrence_count, 130);

  // 2. Attempt compaction BEFORE flushing to R2 -> MUST delete 0 rows (all are unarchived)
  const beforeFlushTriage = await store.triageIssue({
    fingerprint: fp,
    status: "resolved",
    compact: true,
  });
  assert.equal(beforeFlushTriage.compactedEvents, 0);
  assert.equal(beforeFlushTriage.keptSampleEvents, 0);
  assert.equal((await store.getStats()).totalBuffered, 130);
  assert.equal((await store.getStats()).unarchivedCount, 130);

  // 3. Flush the first 130 events to R2 (advances last_archived_rowid to 130)
  const flush1 = await store.flushToR2();
  assert.equal(flush1.flushed, 130);
  assert.equal(flush1.remainingUnarchived, 0);

  // 4. Ingest 15 MORE unarchived events for the same fingerprint (rowid 131..145)
  const batch2 = Array.from({ length: 15 }, (_, i) =>
    makeErrorEvent({
      ts: baseTs + (200 + i) * 1000,
      errorMessage: `Upstream timeout after ${6000 + i} ms`,
    }),
  );
  await store.ingestEvents(batch2);
  assert.equal((await store.getStats()).totalBuffered, 145);
  assert.equal((await store.getStats()).unarchivedCount, 15);

  // 5. Compact now -> should compact ONLY the 130 archived rows (exercising 90-var chunking: 125 deleted)
  //    down to oldest 1 + newest 4 archived samples, while keeping all 15 unarchived rows untouched!
  const afterFlushTriage = await store.triageIssue({
    fingerprint: fp,
    status: "ignored",
    compact: true,
  });
  assert.equal(afterFlushTriage.compactedEvents, 125);
  assert.equal(afterFlushTriage.keptSampleEvents, 5);

  // Total remaining in SQLite = 5 archived samples + 15 unarchived = 20
  const remainingEvents = await store.queryEvents({ limit: 200 });
  assert.equal(remainingEvents.length, 20);
  const remainingTs = remainingEvents
    .map((e) => e.ts)
    .toSorted((a, b) => a - b);
  // Oldest 1 archived sample (index 0) + newest 4 archived samples (indices 126..129)
  assert.equal(remainingTs[0], baseTs);
  assert.deepEqual(
    remainingTs.slice(1, 5),
    [126, 127, 128, 129].map((idx) => baseTs + idx * 1000),
  );
  // All 15 unarchived events (indices 200..214) are still present
  assert.deepEqual(
    remainingTs.slice(5),
    Array.from({ length: 15 }, (_, i) => baseTs + (200 + i) * 1000),
  );

  // 6. flushToR2() still archives all 15 unarchived rows
  const flush2 = await store.flushToR2();
  assert.equal(flush2.flushed, 15);
  assert.equal(flush2.remainingUnarchived, 0);
  assert.equal(storedObjects.size, 2);
});

test("auto-regression reopens resolved issues after REGRESSION_GRACE_MS while ignored issues never regress", async () => {
  const { store } = createTestStore();
  const t0 = Date.now();

  // Issue A: will be resolved
  await store.ingestEvents([
    makeErrorEvent({
      ts: t0,
      operation: "hub.issue.a",
      errorMessage: "DB lock busy",
    }),
  ]);
  // Issue B: will be ignored
  await store.ingestEvents([
    makeErrorEvent({
      ts: t0,
      operation: "hub.issue.b",
      errorMessage: "Bot 404 noise",
    }),
  ]);

  const openList = await store.listIssues({ status: "open" });
  const fpA = openList.issues.find(
    (i) => i.operation === "hub.issue.a",
  )!.fingerprint;
  const fpB = openList.issues.find(
    (i) => i.operation === "hub.issue.b",
  )!.fingerprint;

  await store.triageIssue({
    fingerprint: fpA,
    status: "resolved",
    commitSha: "abcdef1",
  });
  await store.triageIssue({
    fingerprint: fpB,
    status: "ignored",
  });

  // Event within grace period (resolved_at + 10s) -> stays resolved
  await store.ingestEvents([
    makeErrorEvent({
      ts: Date.now() + 10_000,
      operation: "hub.issue.a",
      errorMessage: "DB lock busy",
    }),
  ]);
  assert.equal((await store.getIssue(fpA)).issue?.status, "resolved");

  // Event AFTER REGRESSION_GRACE_MS (resolved_at + 120s) -> regresses to open!
  await store.ingestEvents([
    makeErrorEvent({
      ts: Date.now() + 120_000,
      operation: "hub.issue.a",
      errorMessage: "DB lock busy",
    }),
  ]);
  const detailA = await store.getIssue(fpA);
  assert.equal(detailA.issue?.status, "open");
  assert.equal(detailA.issue?.regression_count, 1);
  assert.equal(detailA.issue?.resolved_at, null);
  assert.ok(detailA.notes.some((n) => n.kind === "regression"));

  // Event AFTER REGRESSION_GRACE_MS on ignored issue -> MUST stay ignored!
  await store.ingestEvents([
    makeErrorEvent({
      ts: Date.now() + 120_000,
      operation: "hub.issue.b",
      errorMessage: "Bot 404 noise",
    }),
  ]);
  const detailB = await store.getIssue(fpB);
  assert.equal(detailB.issue?.status, "ignored");
  assert.equal(detailB.issue?.regression_count, 0);
  assert.equal(detailB.issue?.occurrence_count, 2);
});

test("commitSha validation, note length cap, server-stamped authorDid, and idempotent backfillIssues", async () => {
  const { store, runtime } = createTestStore();
  const baseTs = 1_760_100_000_000;

  await store.ingestEvents([
    makeErrorEvent({
      ts: baseTs,
      operation: "hub.auth.callback",
      errorMessage: "Token exchange failed 502",
    }),
    makeErrorEvent({
      ts: baseTs + 5_000,
      operation: "hub.auth.callback",
      errorMessage: "Token exchange failed 503",
    }),
  ]);

  const { issues } = await store.listIssues({ status: "open" });
  assert.equal(issues.length, 1);
  const fp = issues[0]!.fingerprint;

  // Prefix lookup via indexed range scan works
  const byPrefix = await store.getIssue(fp.slice(4, 10));
  assert.equal(byPrefix.issue?.fingerprint, fp);

  // Invalid commitSha rejected on triageIssue, addIssueNote, and bulkTriageIssues
  for (const badSha of [
    "abc",
    "zzzzzzz",
    "deadbeef; DROP TABLE error_issues;",
    "a".repeat(41),
  ]) {
    await assert.rejects(
      () =>
        store.triageIssue({
          fingerprint: fp,
          status: "resolved",
          commitSha: badSha,
        }),
      /Invalid commit SHA/i,
    );
    await assert.rejects(
      () =>
        store.addIssueNote({
          fingerprint: fp,
          body: "investigating",
          commitSha: badSha,
        }),
      /Invalid commit SHA/i,
    );
    await assert.rejects(
      () =>
        store.bulkTriageIssues({
          service: "hub",
          status: "resolved",
          commitSha: badSha,
        }),
      /Invalid commit SHA/i,
    );
  }

  // Note length capped at 4,000 chars on both addIssueNote and triageIssue
  const longText = "x".repeat(6_000);
  const addedNote = await store.addIssueNote({
    fingerprint: fp,
    body: longText,
    commitSha: "deadbeef1234",
  });
  assert.equal(addedNote.body.length, 4_000);
  assert.equal(addedNote.commit_sha, "deadbeef1234");

  await store.triageIssue({
    fingerprint: fp,
    status: "acknowledged",
    note: longText,
  });
  const afterNote = await store.getIssue(fp);
  const statusNote = afterNote.notes.find((n) => n.kind === "status");
  assert.equal(statusNote?.body.length, 4_000);

  // Server-stamped authorDid over POST /rpc ignores client-supplied authorDid
  const operatorToken = await sealSession(
    {
      did: OPERATOR_DID,
      handle: "jack.harrhy.xyz",
      accessJwt: "a",
      refreshJwt: "r",
      pdsUrl: "https://pds.harrhy.xyz",
      isLocal: true,
    },
    SESSION_SECRET,
  );
  const env: TelemetryEnv = {
    NODE_ENV: "production",
    ORBIT_HANDLE_DOMAIN: "harrhy.xyz",
    ORBIT_SESSION_SECRET: SESSION_SECRET,
    ORBIT_HUB_OWNER_DID: OPERATOR_DID,
    TELEMETRY_TOKEN: "test-ingest-token",
    INFRA_ORBS: {
      idFromName: () => "default" as unknown as DurableObjectId,
      get: () => store as never,
    } as unknown as TelemetryEnv["INFRA_ORBS"],
    TELEMETRY_BUCKET: {} as unknown as R2Bucket,
  };
  const router = createTelemetryRouter(env);
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) =>
    router.fetch(new Request(input, init))) as typeof fetch;
  try {
    const rpc = openInfraRpc(
      new Request("https://infra.harrhy.xyz/rpc", {
        headers: { Authorization: `Bearer ${operatorToken}` },
      }),
    );
    const spoofedNote = await rpc.addIssueNote({
      fingerprint: fp,
      body: "rpc note",
      authorDid: "did:plc:spoofedattacker",
    });
    assert.equal(spoofedNote.author_did, OPERATOR_DID);

    const rpc2 = openInfraRpc(
      new Request("https://infra.harrhy.xyz/rpc", {
        headers: { Authorization: `Bearer ${operatorToken}` },
      }),
    );
    await rpc2.triageIssue({
      fingerprint: fp,
      status: "resolved",
      note: "rpc triage",
      authorDid: "did:plc:spoofedattacker",
    });

    const rpc3 = openInfraRpc(
      new Request("https://infra.harrhy.xyz/rpc", {
        headers: { Authorization: `Bearer ${operatorToken}` },
      }),
    );
    await rpc3.triageIssue({ fingerprint: fp, status: "open" });

    const rpc4 = openInfraRpc(
      new Request("https://infra.harrhy.xyz/rpc", {
        headers: { Authorization: `Bearer ${operatorToken}` },
      }),
    );
    await rpc4.bulkTriageIssues({
      service: "hub",
      status: "acknowledged",
      note: "rpc bulk triage",
      authorDid: "did:plc:spoofedattacker",
    });
  } finally {
    globalThis.fetch = realFetch;
  }

  const rpcDetail = await store.getIssue(fp);
  const rpcNotes = rpcDetail.notes.filter((n) => n.body.startsWith("rpc "));
  assert.equal(rpcNotes.length, 3);
  for (const n of rpcNotes) {
    assert.equal(n.author_did, OPERATOR_DID);
  }

  // Idempotent backfillIssues (cursor-batched)
  const bf1 = await store.backfillIssues();
  assert.equal(bf1.scannedEvents, 2);
  assert.equal(bf1.issuesTouched, 1);
  const bf2 = await store.backfillIssues();
  assert.equal(bf2.scannedEvents, 2);
  assert.equal(bf2.issuesTouched, 1);
  assert.equal((await store.getIssue(fp)).issue?.occurrence_count, 2);

  // queryEvents LIKE wildcard escaping: `%` and `_` are matched literally, not as wildcards
  const wildcardMatches = await store.queryEvents({ q: "100%_literal\\test" });
  assert.equal(wildcardMatches.length, 0);
  const literalMatch = await store.queryEvents({ q: "hub.auth.callback" });
  assert.equal(literalMatch.length, 2);
  void runtime;
});

test("degraded client errors stay quiet until 1h surge threshold promotes them to an open issue", async () => {
  const { store } = createTestStore();
  const baseTs = 1_760_200_000_000;

  const makeDegraded = (idx: number) => ({
    ...makeErrorEvent({
      ts: baseTs + idx * 1_000,
      operation: "orb.harbour.query:listJobs",
      errorMessage: "limit: Too big: expected number to be <=500",
    }),
    outcome: "degraded" as const,
    severity: "WARN" as const,
    error_type: "OrbValidationError",
    http_status: 400,
  });

  // 9 degraded events in 1h stay below threshold (10) -> 0 issues opened
  await store.ingestEvents(
    Array.from({ length: 9 }, (_, i) => makeDegraded(i)),
  );
  assert.equal((await store.listIssues({ status: "all" })).issues.length, 0);

  // 10th degraded event in 1h triggers surge promotion -> 1 open issue + system note
  await store.ingestEvents([makeDegraded(9)]);
  const after = await store.listIssues({ status: "open" });
  assert.equal(after.issues.length, 1);
  const detail = await store.getIssue(after.issues[0]!.fingerprint);
  assert.ok(
    detail.notes.some((n) => n.body.includes("Auto-promoted from degraded")),
  );
});
