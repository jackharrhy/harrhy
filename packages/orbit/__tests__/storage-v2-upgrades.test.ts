import assert from "node:assert/strict";
import test from "node:test";
import type {
  BucketGetOptions,
  BucketLike,
  BucketObjectBodyLike,
  BucketObjectLike,
} from "../src/buckets.ts";
import type { IrBucketPrefixSpec } from "../src/codegen/types.ts";
import { sniffActiveMarkupBytes } from "../src/http.ts";
import {
  BucketAccessError,
  createStorageContract,
  isBlobReceipt,
  ORB_INTERNAL,
  OrbAuthError,
  OrbValidationError,
  parseStorageDbValue,
} from "../src/storage.ts";
import {
  claimUpload,
  createS3PresignBackend,
  createSignedLocalUploadBackend,
  handleSignedLocalUpload,
  mintUploadTicket,
} from "../src/storage-tickets.ts";

function createFullMemoryBucket(): BucketLike & {
  readonly stored: Map<
    string,
    {
      bytes: Uint8Array;
      contentType?: string;
      customMetadata?: Record<string, string>;
      etag: string;
      uploaded: Date;
    }
  >;
} {
  const stored = new Map<
    string,
    {
      bytes: Uint8Array;
      contentType?: string;
      customMetadata?: Record<string, string>;
      etag: string;
      uploaded: Date;
    }
  >();
  let seq = 0;

  return {
    stored,
    async head(key: string): Promise<BucketObjectLike | null> {
      const e = stored.get(key);
      if (!e) return null;
      return {
        key,
        size: e.bytes.byteLength,
        etag: e.etag,
        uploaded: e.uploaded,
        httpMetadata: { contentType: e.contentType },
        customMetadata: e.customMetadata,
      };
    },
    async get(
      key: string,
      options?: BucketGetOptions,
    ): Promise<BucketObjectBodyLike | null> {
      const e = stored.get(key);
      if (!e) return null;
      const slice = options?.range
        ? e.bytes.subarray(
            options.range.offset,
            options.range.length !== undefined
              ? options.range.offset + options.range.length
              : undefined,
          )
        : e.bytes;
      return {
        key,
        size: slice.byteLength,
        etag: e.etag,
        uploaded: e.uploaded,
        httpMetadata: { contentType: e.contentType },
        customMetadata: e.customMetadata,
        body: new ReadableStream({
          start(c) {
            c.enqueue(slice);
            c.close();
          },
        }),
        async arrayBuffer() {
          return slice.slice().buffer;
        },
      };
    },
    async put(key, value, options) {
      if (options?.onlyIf?.etagDoesNotMatch === "*" && stored.has(key)) {
        return null;
      }
      let bytes: Uint8Array;
      if (typeof value === "string") {
        bytes = new TextEncoder().encode(value);
      } else if (value instanceof ArrayBuffer) {
        bytes = new Uint8Array(value);
      } else if (ArrayBuffer.isView(value)) {
        bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
      } else if (value instanceof Blob) {
        bytes = new Uint8Array(await value.arrayBuffer());
      } else if (value instanceof ReadableStream) {
        const reader = value.getReader();
        const parts: Uint8Array[] = [];
        let total = 0;
        while (true) {
          const { done, value: chunk } = await reader.read();
          if (done) break;
          const u8 = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
          parts.push(u8);
          total += u8.byteLength;
        }
        bytes = new Uint8Array(total);
        let off = 0;
        for (const p of parts) {
          bytes.set(p, off);
          off += p.byteLength;
        }
      } else {
        bytes = new Uint8Array();
      }
      const etag = `etag-${++seq}`;
      const uploaded = new Date("2027-01-01T00:00:00Z");
      stored.set(key, {
        bytes,
        contentType: options?.httpMetadata?.contentType,
        customMetadata: options?.customMetadata,
        etag,
        uploaded,
      });
      return {
        key,
        size: bytes.byteLength,
        etag,
        uploaded,
        httpMetadata: options?.httpMetadata,
        customMetadata: options?.customMetadata,
      };
    },
    async delete(k) {
      for (const key of Array.isArray(k) ? k : [k]) {
        stored.delete(key);
      }
    },
    async list(options) {
      const pfx = options?.prefix ?? "";
      const objects: BucketObjectLike[] = [];
      for (const [key, e] of stored) {
        if (!key.startsWith(pfx)) continue;
        objects.push({
          key,
          size: e.bytes.byteLength,
          etag: e.etag,
          uploaded: e.uploaded,
          httpMetadata: { contentType: e.contentType },
          customMetadata: e.customMetadata,
        });
      }
      return { objects, truncated: false };
    },
  };
}

const BASE_META = {
  parentRuleId: null,
  contentRules: [] as const,
  graceHours: 24,
  auditSchedule: "daily" as const,
};

const SPECS: readonly IrBucketPrefixSpec[] = [
  {
    ...BASE_META,
    id: "fourm-media",
    bucketName: "harrhy-fourm",
    prefix: "",
    ownership: { kind: "staticAssets" },
    writePolicy: { kind: "authenticated", scopedToActor: true },
    readPolicy: "public",
    keyShape: { kind: "scopedSegment", segmentName: "username" },
    publicUrlPrefix: "https://4orm.harrhy.xyz/media/",
    allowActiveContent: false,
    maxBytes: 1024,
    immutable: false,
    allowedContentTypes: ["image/"],
    allowedExtensions: [".png"],
  },
  {
    ...BASE_META,
    id: "plow-cameras",
    bucketName: "harrhy-plow",
    prefix: "plow/cameras/",
    ownership: { kind: "staticAssets" },
    writePolicy: { kind: "orbInternal" },
    readPolicy: "sameAsWrite",
    keyShape: {
      kind: "timePartitioned",
      scopeSegment: "cameraId",
      style: "isoDay",
    },
    publicUrlPrefix: null,
    allowActiveContent: false,
    maxBytes: 512,
    immutable: true,
    allowedContentTypes: ["image/jpeg"],
    allowedExtensions: [".jpg"],
  },
];

const TICKET_SECRET = "super-secret-ticket-signing-key-2027";
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

test("Pass 1-2: immutable write-once, maxBytes ceiling, polyglot sniffer (split-chunk/comment/UTF-16), orbit-rule provenance", async () => {
  const plowBucket = createFullMemoryBucket();
  const fourmBucket = createFullMemoryBucket();
  const contract = createStorageContract<{ did: string; handle?: string }>({
    specs: SPECS,
    resolveBucket: (name) =>
      name === "harrhy-plow"
        ? plowBucket
        : name === "harrhy-fourm"
          ? fourmBucket
          : null,
    resolveActorSegment: (p) => p.handle ?? null,
  });

  // 1. immutable: true blocks overwrite with 409, rejects onConflict:"overwrite", allows delete
  const camScope = contract.scope("plow-cameras", ORB_INTERNAL);
  const r1 = await camScope.put(
    { scope: "cam1", partition: "2027-01-01", leaf: "frame.jpg" },
    new Uint8Array([0xff, 0xd8, 0xff, 0xe0]),
    { httpMetadata: { contentType: "image/jpeg" } },
  );
  assert.equal(plowBucket.stored.get(r1.r2Key)?.customMetadata?.["orbit-rule"], "plow-cameras");

  await assert.rejects(
    () =>
      camScope.put(
        { scope: "cam1", partition: "2027-01-01", leaf: "frame.jpg" },
        new Uint8Array([0xff, 0xd8, 0xff, 0xe1]),
        { httpMetadata: { contentType: "image/jpeg" } },
      ),
    (err: unknown) => err instanceof BucketAccessError && err.status === 409,
  );
  await assert.rejects(
    () =>
      camScope.put(
        { scope: "cam1", partition: "2027-01-01", leaf: "frame2.jpg" },
        new Uint8Array([0xff, 0xd8, 0xff, 0xe0]),
        {
          httpMetadata: { contentType: "image/jpeg" },
          onConflict: "overwrite",
          track: async () => true,
        },
      ),
    OrbValidationError,
  );
  await camScope.delete(r1.r2Key);
  assert.equal(await camScope.head(r1.r2Key), null);

  // 2. spec.maxBytes cannot be loosened by caller options.maxBytes
  await assert.rejects(
    () =>
      camScope.put(
        { scope: "cam1", partition: "2027-01-01", leaf: "huge.jpg" },
        new Uint8Array(600),
        { httpMetadata: { contentType: "image/jpeg" }, maxBytes: 10_000 },
      ),
    (err: unknown) => err instanceof BucketAccessError && err.status === 413,
  );

  // 3. Case-insensitive orbit-rule spoofing blocked
  const aliceScope = contract.scope("fourm-media", {
    did: "did:plc:alice",
    handle: "alice",
  });
  await assert.rejects(
    () =>
      aliceScope.put({ segment: "alice", path: "ok.png" }, PNG_BYTES, {
        httpMetadata: { contentType: "image/png" },
        customMetadata: { "Orbit-Rule": "other-rule" },
      }),
    OrbValidationError,
  );

  // 4. Polyglot sniffing: split-chunk stream, <!-- comment, <!doctype svg, UTF-16BE & UTF-16LE BOM
  const splitSvgStream = new ReadableStream({
    start(c) {
      c.enqueue(new TextEncoder().encode(" "));
      c.enqueue(new TextEncoder().encode("<"));
      c.enqueue(new TextEncoder().encode("svg onload=alert(1)>"));
      c.close();
    },
  });
  await assert.rejects(
    () =>
      aliceScope.put({ segment: "alice", path: "split.png" }, splitSvgStream, {
        httpMetadata: { contentType: "image/png" },
      }),
    OrbValidationError,
  );

  assert.equal(sniffActiveMarkupBytes(new TextEncoder().encode("<!-- pad --><svg/>")), true);
  assert.equal(sniffActiveMarkupBytes(new TextEncoder().encode("<!DOCTYPE svg>")), true);
  // UTF-16LE BOM + "<svg>"
  const utf16leSvg = new Uint8Array([0xff, 0xfe, 0x3c, 0x00, 0x73, 0x00, 0x76, 0x00, 0x67, 0x00, 0x3e, 0x00]);
  assert.equal(sniffActiveMarkupBytes(utf16leSvg), true);
  // UTF-16BE BOM + "<html"
  const utf16beHtml = new Uint8Array([0xfe, 0xff, 0x00, 0x3c, 0x00, 0x68, 0x00, 0x74, 0x00, 0x6d, 0x00, 0x6c, 0x00, 0x3e]);
  assert.equal(sniffActiveMarkupBytes(utf16beHtml), true);
  // Benign PNG passes
  assert.equal(sniffActiveMarkupBytes(PNG_BYTES), false);

  // 5. parseStorageDbValue validates synchronously
  const branded = parseStorageDbValue(SPECS, "fourm-media", "alice/ok.png");
  assert.equal(branded, "alice/ok.png");
  assert.throws(
    () => parseStorageDbValue(SPECS, "fourm-media", "alice/xss.svg"),
    OrbValidationError,
  );
});

test("Pass 5: unified local Worker-signed and S3 presigned upload tickets + anti-replay + polyglot quarantine", async () => {
  const fourmBucket = createFullMemoryBucket();
  const localBackend = createSignedLocalUploadBackend({
    baseUploadUrl: "https://4orm.harrhy.xyz/_orbit/upload",
  });
  const s3Backend = createS3PresignBackend({
    endpoint: "http://100.123.66.70:3900",
    bucket: "harrhy-fourm",
    accessKeyId: "AKIA_TEST",
    secretAccessKey: "SECRET_TEST_KEY",
    region: "us-east-1",
  });

  const contract = createStorageContract<{ did: string; handle?: string }>({
    specs: SPECS,
    resolveBucket: (name) => (name === "harrhy-fourm" ? fourmBucket : null),
    resolveActorSegment: (p) => p.handle ?? null,
  });

  const alice = { did: "did:plc:alice", handle: "alice" };
  const bob = { did: "did:plc:bob", handle: "bob" };
  const aliceScope = contract.scope("fourm-media", alice);
  const bobScope = contract.scope("fourm-media", bob);

  // A. Local Worker-signed backend: mint -> PUT -> replay blocked (412) -> claimUpload -> BlobReceipt
  const minted = await mintUploadTicket(
    aliceScope,
    { segment: "alice", path: "direct.png" },
    {
      contentType: "image/png",
      contentLength: PNG_BYTES.byteLength,
      secret: TICKET_SECRET,
      backend: localBackend,
    },
  );
  assert.equal(minted.method, "PUT");
  assert.equal(minted.requiredHeaders["If-None-Match"], "*");
  assert.equal("Content-Length" in minted.requiredHeaders, false);

  const putRes = await handleSignedLocalUpload(
    new Request(minted.uploadUrl, {
      method: "PUT",
      headers: minted.requiredHeaders,
      body: PNG_BYTES,
    }),
    {
      specs: SPECS,
      resolveBucket: (name) => (name === "harrhy-fourm" ? fourmBucket : null),
      secret: TICKET_SECRET,
    },
  );
  assert.equal(putRes.status, 200);

  // Replay of same local ticket URL fails with 412 Precondition Failed
  const replayRes = await handleSignedLocalUpload(
    new Request(minted.uploadUrl, {
      method: "PUT",
      headers: minted.requiredHeaders,
      body: PNG_BYTES,
    }),
    {
      specs: SPECS,
      resolveBucket: (name) => (name === "harrhy-fourm" ? fourmBucket : null),
      secret: TICKET_SECRET,
    },
  );
  assert.equal(replayRes.status, 412);

  // Cross-actor claimUpload rejected
  await assert.rejects(
    () => claimUpload(bobScope, minted.ticket, TICKET_SECRET),
    OrbAuthError,
  );

  // Valid claimUpload returns frozen BlobReceipt
  const receipt = await claimUpload(aliceScope, minted.ticket, TICKET_SECRET);
  assert.ok(isBlobReceipt(receipt));
  assert.equal(receipt.r2Key, "alice/direct.png");
  assert.equal(receipt.sizeBytes, PNG_BYTES.byteLength);

  // Local handler rejects polyglot bytes with 422
  const polyPayload = new TextEncoder().encode("<svg onload=alert(1)>");
  const polyTicket = await mintUploadTicket(
    aliceScope,
    { segment: "alice", path: "sneaky.png" },
    {
      contentType: "image/png",
      contentLength: polyPayload.byteLength,
      secret: TICKET_SECRET,
      backend: localBackend,
    },
  );
  const polyRes = await handleSignedLocalUpload(
    new Request(polyTicket.uploadUrl, {
      method: "PUT",
      headers: polyTicket.requiredHeaders,
      body: polyPayload,
    }),
    {
      specs: SPECS,
      resolveBucket: (name) => (name === "harrhy-fourm" ? fourmBucket : null),
      secret: TICKET_SECRET,
    },
  );
  assert.equal(polyRes.status, 422);

  // B. S3 Presigned backend: verifies SigV4 signed headers + X-Amz-Expires + claimUpload polyglot quarantine
  const s3Minted = await mintUploadTicket(
    aliceScope,
    { segment: "alice", path: "s3-direct.png" },
    {
      contentType: "image/png",
      contentLength: polyPayload.byteLength,
      expiresInSeconds: 120,
      secret: TICKET_SECRET,
      backend: s3Backend,
    },
  );
  const s3Url = new URL(s3Minted.uploadUrl);
  assert.equal(s3Url.searchParams.get("X-Amz-Expires"), "120");
  const signedHeaders = (s3Url.searchParams.get("X-Amz-SignedHeaders") ?? "").split(";");
  assert.ok(signedHeaders.includes("content-type"), "content-type must be signed");
  assert.ok(signedHeaders.includes("content-length"), "content-length must be signed");
  assert.ok(signedHeaders.includes("if-none-match"), "if-none-match must be signed");
  assert.ok(signedHeaders.includes("x-amz-meta-orbit-rule"), "x-amz-meta-orbit-rule must be signed");
  assert.equal(s3Minted.requiredHeaders["x-amz-meta-orbit-rule"], "fourm-media");

  // Simulate attacker uploading polyglot directly to S3 -> claimUpload quarantines & deletes it!
  await fourmBucket.put("alice/s3-direct.png", polyPayload, {
    httpMetadata: { contentType: "image/png" },
    customMetadata: { "orbit-rule": "fourm-media" },
  });
  await assert.rejects(
    () => claimUpload(aliceScope, s3Minted.ticket, TICKET_SECRET),
    /quarantined/,
  );
  assert.equal(await fourmBucket.head("alice/s3-direct.png"), null);
});
