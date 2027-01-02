import assert from "node:assert/strict";
import test from "node:test";
import type {
  BucketGetOptions,
  BucketLike,
  BucketObjectBodyLike,
  BucketObjectLike,
} from "../src/buckets.ts";
import type { IrBucketPrefixSpec } from "../src/codegen/types.ts";
import { createStorageContract } from "../src/storage.ts";
import {
  parseStorageMultipartRequest,
  serveStorageObject,
  toLazyFile,
  uploadMultipartPart,
} from "../src/storage-remix.ts";

function createRangedMemoryBucket() {
  const stored = new Map<
    string,
    { bytes: Uint8Array; contentType: string; etag: string; uploaded: Date }
  >();
  let rangeCalls = 0;

  const bucket: BucketLike = {
    async head(key: string): Promise<BucketObjectLike | null> {
      const e = stored.get(key);
      if (!e) return null;
      return {
        key,
        size: e.bytes.byteLength,
        etag: e.etag,
        uploaded: e.uploaded,
        httpMetadata: { contentType: e.contentType },
      };
    },
    async get(
      key: string,
      options?: BucketGetOptions,
    ): Promise<BucketObjectBodyLike | null> {
      const e = stored.get(key);
      if (!e) return null;
      if (options?.range) rangeCalls += 1;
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
      let bytes: Uint8Array;
      if (value instanceof Uint8Array) bytes = value;
      else if (value instanceof ReadableStream) {
        const reader = value.getReader();
        const chunks: Uint8Array[] = [];
        let total = 0;
        while (true) {
          const { done, value: c } = await reader.read();
          if (done) break;
          const u8 = c instanceof Uint8Array ? c : new Uint8Array(c);
          chunks.push(u8);
          total += u8.byteLength;
        }
        bytes = new Uint8Array(total);
        let off = 0;
        for (const ch of chunks) {
          bytes.set(ch, off);
          off += ch.byteLength;
        }
      } else {
        bytes = new TextEncoder().encode(String(value));
      }
      const entry = {
        bytes,
        contentType: options?.httpMetadata?.contentType ?? "application/octet-stream",
        etag: "r2-etag-123",
        uploaded: new Date("2027-01-01T00:00:00Z"),
      };
      stored.set(key, entry);
      return {
        key,
        size: bytes.byteLength,
        etag: entry.etag,
        uploaded: entry.uploaded,
        httpMetadata: options?.httpMetadata,
      };
    },
    async delete(k) {
      for (const key of Array.isArray(k) ? k : [k]) stored.delete(key);
    },
    async list() {
      return { objects: [], truncated: false };
    },
  };

  return { bucket, stored, getRangeCalls: () => rangeCalls };
}

const SPEC: IrBucketPrefixSpec = {
  id: "media-public",
  bucketName: "test-bucket",
  prefix: "media/",
  parentRuleId: null,
  ownership: { kind: "staticAssets" },
  contentRules: [],
  graceHours: 24,
  auditSchedule: "daily",
  writePolicy: { kind: "operator" },
  readPolicy: "public",
  keyShape: { kind: "nestedPath" },
  publicUrlPrefix: "/media/",
  allowActiveContent: false,
  maxBytes: 256,
};

test("@harrhy/orbit/storage-remix: serveStorageObject 200/304/206 + sandbox headers + streaming multipart upload", async () => {
  const { bucket, getRangeCalls } = createRangedMemoryBucket();
  const contract = createStorageContract<{ did: string }>({
    specs: [SPEC],
    resolveBucket: () => bucket,
    operatorDid: "did:plc:op",
  });
  const writeScope = contract.openScope("media-public", { did: "did:plc:op" });
  const pubScope = contract.openPublicReadScope("media-public");

  // 1. Streaming multipart upload via remix/multipart-parser/future
  const boundary = "----OrbitTestBoundary";
  const multipartBody = [
    `--${boundary}`,
    'Content-Disposition: form-data; name="file"; filename="hello.bin"',
    "Content-Type: application/octet-stream",
    "",
    "0123456789ABCDEF",
    `--${boundary}--`,
    "",
  ].join("\r\n");

  const uploadReq = new Request("https://example.com/upload", {
    method: "POST",
    headers: { "Content-Type": `multipart/form-data; boundary=${boundary}` },
    body: multipartBody,
  });

  let uploadedKey = "";
  for await (const part of parseStorageMultipartRequest(uploadReq, writeScope)) {
    if (part.isFile) {
      const receipt = await uploadMultipartPart(
        writeScope,
        { path: "hello.bin" },
        part,
      );
      uploadedKey = receipt.r2Key;
    }
  }
  assert.equal(uploadedKey, "media/hello.bin");

  // 2. toLazyFile returns LazyFile with exact byteLength
  const lazy = await toLazyFile(pubScope, "media/hello.bin");
  assert.ok(lazy);
  assert.equal(lazy.size, 16);

  // 3. serveStorageObject 200 with mandatory sandbox headers & native R2 ETag
  const res200 = await serveStorageObject(
    new Request("https://example.com/media/hello.bin"),
    pubScope,
    "media/hello.bin",
    { cacheControl: "public, max-age=60" },
  );
  assert.ok(res200);
  assert.equal(res200.status, 200);
  assert.equal(res200.headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal(
    res200.headers.get("Content-Security-Policy"),
    "default-src 'none'; sandbox",
  );
  assert.equal(res200.headers.get("ETag"), '"r2-etag-123"');
  assert.equal(await res200.text(), "0123456789ABCDEF");

  // 4. serveStorageObject 304 Not Modified without fabricating Content-Type
  const res304 = await serveStorageObject(
    new Request("https://example.com/media/hello.bin", {
      headers: { "If-None-Match": '"r2-etag-123"' },
    }),
    pubScope,
    "media/hello.bin",
  );
  assert.ok(res304);
  assert.equal(res304.status, 304);
  assert.equal(res304.headers.get("Content-Type"), null);
  assert.equal(res304.headers.get("X-Content-Type-Options"), "nosniff");

  // 5. serveStorageObject 206 Partial Content uses ranged R2 get()
  const res206 = await serveStorageObject(
    new Request("https://example.com/media/hello.bin", {
      headers: { Range: "bytes=2-5" },
    }),
    pubScope,
    "media/hello.bin",
  );
  assert.ok(res206);
  assert.equal(res206.status, 206);
  assert.equal(await res206.text(), "2345");
  assert.ok(getRangeCalls() >= 1, "expected ranged R2 get() call for 206");
});
