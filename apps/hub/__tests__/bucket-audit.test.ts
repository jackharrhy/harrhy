import assert from "node:assert/strict";
import test from "node:test";
import type { BucketAuditReport } from "@harrhy/orbit/bucket-audit";
import {
  auditHubBuckets,
  runStorageAuditJob,
  StorageDriftError,
} from "../src/storage/audit.ts";
import { handleOrbsApi } from "../src/routers/orbs-api.ts";
import type { HubEnv } from "../src/env.ts";

test("handleOrbsApi rejects unauthenticated and cookie-only callers on bucketAudit", async () => {
  const fakeHub = {
    env: { ORBIT_HUB_OWNER_DID: "did:plc:operator123" } as unknown as HubEnv,
    config: { operatorDid: "did:plc:operator123" },
  } as any;

  const url = new URL("https://auth.harrhy.xyz/api/orbs/rpc");
  const noAuth = await handleOrbsApi(
    new Request(url, { method: "POST" }),
    url,
    fakeHub,
  );
  assert.equal(noAuth.status, 401);

  const cookieOnly = await handleOrbsApi(
    new Request(url, {
      method: "POST",
      headers: { cookie: "harrhy_session=fake-cookie" },
    }),
    url,
    fakeHub,
  );
  assert.equal(cookieOnly.status, 401);
});

test("auditHubBuckets audits R2 + SQLite cleanly, clamps graceHours, and detects drift", async () => {
  const nowMs = Date.parse("2027-01-01T12:00:00Z");
  const oldDate = new Date("2026-12-20T00:00:00Z");

  const fakeBucket = {
    head: async () => null,
    list: async () => ({
      objects: [
        { key: "alice/hello.png", size: 123, etag: "1", uploaded: oldDate },
        { key: "alice/orphan.png", size: 456, etag: "2", uploaded: oldDate },
      ],
      truncated: false,
    }),
  };

  const fakeFourmStub = {
    inspect: async (q: { sql: string; allowWrite?: boolean }) => {
      assert.equal(q.allowWrite, false, "audit must never request allowWrite");
      return {
        columns: ["val"],
        rows: [["alice/hello.png"], ["alice/missing.png"]],
        truncated: false,
      };
    },
  };

  const fakeEnv = {
    FOURM_BUCKET: fakeBucket,
    FOURM_ORBS: {
      getByName: () => fakeFourmStub,
      idFromName: () => "fourm-id",
      get: () => fakeFourmStub,
    },
  } as unknown as HubEnv;

  const report = await auditHubBuckets(fakeEnv, {
    bucket: "harrhy-fourm",
    graceHoursOverride: -50, // must clamp to 0
    nowMs,
  });

  assert.equal(report.status, "drift");
  assert.equal(report.buckets.length, 1);
  const b = report.buckets[0]!;
  assert.equal(b.bucket, "harrhy-fourm");
  assert.equal(b.graceHours, 0);
  assert.equal(b.danglingDbCount, 1);
  assert.equal(b.danglingDbRefs[0]?.target, "alice/missing.png");
  assert.equal(b.orphanCount, 1);
  assert.equal(b.orphanBlobs[0]?.key, "alice/orphan.png");
});

test("runStorageAuditJob emits StorageDriftError wide event without throwing so 24h schedule advances", async () => {
  const capturedBodies: string[] = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    if (typeof init?.body === "string") capturedBodies.push(init.body);
    return new Response("ok", { status: 200 });
  }) as typeof fetch;

  try {
    const pending: Promise<unknown>[] = [];
    const fakeEnv = {
      TELEMETRY_OTLP_URL: "https://infra.example/v1/logs",
      TELEMETRY_TOKEN: "test-token",
    } as unknown as HubEnv;

    const fakeReport: BucketAuditReport = {
      auditedAt: "2027-01-01T12:00:00Z",
      durationMs: 42,
      status: "drift",
      buckets: [
        {
          bucket: "harrhy-media",
          status: "drift",
          r2Objects: 10,
          r2Bytes: 1000,
          r2Truncated: false,
          dbTruncated: false,
          graceHours: 24,
          danglingDbCount: 1,
          danglingUrlCount: 0,
          legacyUrlCount: 1,
          unclaimedCount: 0,
          orphanCount: 0,
          orphanBytes: 0,
          danglingDbRefs: [
            {
              ruleId: "site-media-jack",
              locator: "harrhy-media:site-media-jack",
              target: "jack/missing.png",
              reason: "missing_in_r2",
            },
          ],
          danglingContentUrls: [],
          legacyContentUrls: [
            {
              ruleId: "site-media-jack",
              locator: "site:jack:site_pages:private-draft:content",
              target: "/asset/old.png",
              reason: "expected_/asset/site/jack/",
            },
          ],
          unclaimedKeys: [],
          orphanBlobs: [],
        },
      ],
    };

    // Must NOT throw even when drift is present
    await runStorageAuditJob(
      fakeEnv,
      (p) => pending.push(p),
      async () => fakeReport,
    );
    await Promise.all(pending);

    assert.equal(StorageDriftError.name, "StorageDriftError");
    const joined = capturedBodies.join("\n");
    assert.ok(joined.includes("StorageDriftError"), "logs StorageDriftError");
    assert.ok(joined.includes("harrhy-media"), "logs bucket name");
    assert.ok(
      joined.includes("site:jack:site_pages:private-draft:content"),
      "logs structured locator",
    );
  } finally {
    globalThis.fetch = origFetch;
  }
});
