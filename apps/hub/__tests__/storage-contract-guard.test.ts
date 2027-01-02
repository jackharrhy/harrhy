import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { evaluateBucketAudit } from "@harrhy/orbit/bucket-audit";
import type { BucketLike, BucketObjectBodyLike, BucketObjectLike } from "@harrhy/orbit/buckets";
import { BUCKET_PREFIX_SPECS } from "@harrhy/spec/bucket-layout";
import { createHubStorageContract } from "../src/storage/contract.ts";
import type { HubEnv } from "../src/env.ts";

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../..",
);

/**
 * Only the two operator raw-bucket upload escape hatches (authenticated by
 * operator Bearer token) are permitted to call `.put(` directly on an R2 bucket
 * outside `@harrhy/orbit/storage`.
 */
const ALLOWED_RAW_R2_PUT_FILES = new Set([
  "apps/hub/src/routers/orbs-api.ts",
  "apps/infra/src/router.tsx",
  // Streams a ~70 MB gunzipped MMDB via createMultipartUpload after validating key with `geoScope.adoptKey(key)`
  "apps/infra/src/geo.ts",
]);

/** Matches direct R2 bucket variable `.put(` or `.createMultipartUpload(` calls while ignoring `kv.put`, `ctx.storage.put`, `cache.put`, `space.put`. */
const RAW_R2_PUT_RE =
  /\b(?:MEDIA_BUCKET|ANDREW_MEDIA_BUCKET|LUKE_MEDIA_BUCKET|PLOW_BUCKET|PLOW_COLD_BUCKET|FOURM_BUCKET|ARTBIN_BUCKET|SLUGGERS_BUCKET|TELEMETRY_BUCKET|targetBucket|bucket|cold)!?\.(?:put|createMultipartUpload)\(/;

function walkTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      out.push(...walkTsFiles(full));
    } else if (entry.endsWith(".ts") || entry.endsWith(".tsx")) {
      out.push(full);
    }
  }
  return out;
}

test("guardrail: zero raw R2 bucket.put() calls exist outside @harrhy/orbit/storage and operator escape hatches", () => {
  const roots = [
    path.join(REPO_ROOT, "apps/hub/src"),
    path.join(REPO_ROOT, "apps/infra/src"),
  ];
  const violations: string[] = [];

  for (const root of roots) {
    for (const file of walkTsFiles(root)) {
      const rel = path.relative(REPO_ROOT, file);
      if (ALLOWED_RAW_R2_PUT_FILES.has(rel)) continue;
      const lines = readFileSync(file, "utf8").split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        if (RAW_R2_PUT_RE.test(lines[i]!)) {
          violations.push(`${rel}:${i + 1}: ${lines[i]!.trim()}`);
        }
      }
    }
  }

  assert.deepEqual(
    violations,
    [],
    `Found raw R2 bucket.put() bypassing @harrhy/orbit/storage:\n${violations.join("\n")}`,
  );
});

test("createHubStorageContract receipts round-trip cleanly through evaluateBucketAudit with 0 drift", async () => {
  const stored = new Map<string, { size: number; uploaded: Date }>();
  const fakeBucket: BucketLike = {
    async head(key: string): Promise<BucketObjectLike | null> {
      const v = stored.get(key);
      if (!v) return null;
      return { key, size: v.size, etag: "e1", uploaded: v.uploaded };
    },
    async get(): Promise<BucketObjectBodyLike | null> {
      return null;
    },
    async put(key, value) {
      const size =
        typeof value === "string"
          ? value.length
          : value instanceof ArrayBuffer
            ? value.byteLength
            : 1;
      const uploaded = new Date("2026-12-20T00:00:00Z");
      stored.set(key, { size, uploaded });
      return { key, size, etag: "e1", uploaded };
    },
    async delete(k) {
      for (const key of Array.isArray(k) ? k : [k]) stored.delete(key);
    },
    async list() {
      return {
        objects: [...stored.entries()].map(([key, v]) => ({
          key,
          size: v.size,
          etag: "e1",
          uploaded: v.uploaded,
        })),
        truncated: false,
      };
    },
  };

  const contract = createHubStorageContract(
    { ORBIT_HUB_OWNER_DID: "did:plc:op" } as unknown as HubEnv,
    { bucketOverrides: { "harrhy-media": fakeBucket } },
  );

  const refScope = contract.openScope("ref-board-media", {
    did: "did:plc:op",
    isOperator: true,
  });
  const receipt = await refScope.put(
    { segment: "board-42", path: "sketch.png" },
    "pngbytes",
    { httpMetadata: { contentType: "image/png" } },
  );

  assert.equal(receipt.r2Key, "jack/ref/board-42/sketch.png");
  assert.equal(receipt.dbValue, "jack/ref/board-42/sketch.png");
  assert.equal(receipt.publicUrl, "/asset/site/jack/ref/board-42/sketch.png");

  const audit = evaluateBucketAudit({
    bucket: "harrhy-media",
    specs: BUCKET_PREFIX_SPECS,
    objects: [
      {
        key: receipt.r2Key,
        size: receipt.sizeBytes,
        uploaded: "2026-12-20T00:00:00Z",
      },
    ],
    r2Truncated: false,
    dbTruncated: false,
    dbKeysByRule: new Map([["ref-board-media", new Set([receipt.dbValue])]]),
    segmentRefValuesByRule: new Map([["ref-board-media", new Set(["board-42"])]]),
    contentRows: [
      {
        ruleId: "ref-board-media",
        orbInstance: "site:jack:plugin:ref",
        tableName: "ref_nodes",
        pk: "node-1",
        colName: "file",
        siteId: "jack",
        canonicalPrefix: "/asset/site/jack/ref/",
        forbiddenLegacyPrefixes: ["/asset/ref/", "/previews/"],
        refs: [{ kind: "url", value: receipt.publicUrl! }],
      },
    ],
    siteBuckets: new Map([
      ["jack", { bucketName: "harrhy-media", keyPrefix: "jack/" }],
    ]),
  });

  assert.equal(audit.status, "ok");
  assert.equal(audit.danglingDbCount, 0);
  assert.equal(audit.danglingUrlCount, 0);
  assert.equal(audit.legacyUrlCount, 0);
  assert.equal(audit.unclaimedCount, 0);
  assert.equal(audit.orphanCount, 0);
});
