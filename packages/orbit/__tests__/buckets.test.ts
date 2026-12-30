import assert from "node:assert/strict";
import test from "node:test";
import {
  BucketAccessError,
  buildSandboxedObjectHeaders,
  compileSafeScanRegex,
  copyBucketObject,
  deleteBucketObjects,
  moveBucketObject,
  scanBucketObjects,
  validateBucketKey,
  type BucketHttpMetadata,
  type BucketLike,
  type BucketObjectBodyLike,
  type BucketObjectLike,
} from "../src/buckets.ts";

interface StoredObj {
  bytes: Uint8Array;
  etag: string;
  uploaded: Date;
  httpMetadata?: BucketHttpMetadata;
  customMetadata?: Record<string, string>;
}

function makeMemoryBucket(
  initial?: Record<
    string,
    {
      data: string;
      contentType?: string;
      customMetadata?: Record<string, string>;
    }
  >,
): {
  bucket: BucketLike;
  store: Map<string, StoredObj>;
} {
  const store = new Map<string, StoredObj>();
  let seq = 1;
  for (const [k, v] of Object.entries(initial ?? {})) {
    store.set(k, {
      bytes: new TextEncoder().encode(v.data),
      etag: `etag-${seq++}`,
      uploaded: new Date("2026-12-30T00:00:00.000Z"),
      httpMetadata: v.contentType ? { contentType: v.contentType } : undefined,
      customMetadata: v.customMetadata,
    });
  }

  const toMeta = (key: string, s: StoredObj): BucketObjectLike => ({
    key,
    size: s.bytes.byteLength,
    etag: s.etag,
    uploaded: s.uploaded,
    httpMetadata: s.httpMetadata,
    customMetadata: s.customMetadata,
  });

  const bucket: BucketLike = {
    async head(key) {
      const s = store.get(key);
      return s ? toMeta(key, s) : null;
    },
    async get(key): Promise<BucketObjectBodyLike | null> {
      const s = store.get(key);
      if (!s) return null;
      const bytes = s.bytes;
      return {
        ...toMeta(key, s),
        body: new ReadableStream({
          start(controller) {
            controller.enqueue(bytes);
            controller.close();
          },
        }),
        async arrayBuffer() {
          return bytes.buffer.slice(
            bytes.byteOffset,
            bytes.byteOffset + bytes.byteLength,
          ) as ArrayBuffer;
        },
      };
    },
    async put(key, value, options) {
      let bytes: Uint8Array;
      if (value instanceof ReadableStream) {
        const chunks: Uint8Array[] = [];
        const reader = value.getReader();
        while (true) {
          const { done, value: chunk } = await reader.read();
          if (done) break;
          chunks.push(
            chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk),
          );
        }
        const total = chunks.reduce((n, c) => n + c.byteLength, 0);
        bytes = new Uint8Array(total);
        let offset = 0;
        for (const c of chunks) {
          bytes.set(c, offset);
          offset += c.byteLength;
        }
      } else if (typeof value === "string") {
        bytes = new TextEncoder().encode(value);
      } else if (value instanceof ArrayBuffer) {
        bytes = new Uint8Array(value);
      } else if (ArrayBuffer.isView(value)) {
        bytes = new Uint8Array(
          value.buffer,
          value.byteOffset,
          value.byteLength,
        );
      } else {
        bytes = new Uint8Array(0);
      }
      const rec: StoredObj = {
        bytes,
        etag: `etag-${seq++}`,
        uploaded: new Date("2026-12-30T01:00:00.000Z"),
        httpMetadata: options?.httpMetadata,
        customMetadata: options?.customMetadata,
      };
      store.set(key, rec);
      return toMeta(key, rec);
    },
    async delete(keys) {
      for (const k of Array.isArray(keys) ? keys : [keys]) {
        store.delete(k);
      }
    },
    async list(options) {
      const prefix = options?.prefix ?? "";
      const limit = options?.limit ?? 1000;
      const allKeys = [...store.keys()]
        .filter((k) => k.startsWith(prefix))
        .toSorted();
      const startIdx = options?.cursor ? Number(options.cursor) : 0;
      const slice = allKeys.slice(startIdx, startIdx + limit);
      const nextIdx = startIdx + slice.length;
      const truncated = nextIdx < allKeys.length;
      return {
        objects: slice.map((k) => toMeta(k, store.get(k)!)),
        truncated,
        cursor: truncated ? String(nextIdx) : undefined,
        delimitedPrefixes: [],
      };
    },
  };
  return { bucket, store };
}

test("validateBucketKey rejects traversal, NUL, control chars, backslashes, and leading '/' on write", () => {
  const badBoth = [
    "",
    "a".repeat(1025),
    "foo\0bar",
    "foo\nbar",
    "foo\\bar",
    "../secret",
    "a/../../b",
    "a/./b",
  ];
  for (const k of badBoth) {
    assert.throws(() => validateBucketKey(k, "read"), BucketAccessError);
    assert.throws(() => validateBucketKey(k, "write"), BucketAccessError);
  }
  assert.throws(
    () => validateBucketKey("/leading", "write"),
    BucketAccessError,
  );
  assert.throws(() => validateBucketKey("a//b", "write"), BucketAccessError);
  // Read/delete still allows legacy leading '/' cleanup
  assert.equal(validateBucketKey("/leading", "read"), "/leading");
  assert.equal(
    validateBucketKey("harrhy/7false.mp4", "write"),
    "harrhy/7false.mp4",
  );
});

test("moveBucketObject rejects self-move without data loss, protects overwrite, and preserves metadata", async () => {
  const { bucket, store } = makeMemoryBucket({
    "harrhy/old.mp4": {
      data: "video-bytes-here",
      contentType: "video/mp4",
      customMetadata: { owner: "harrhy" },
    },
    "harrhy/existing.mp4": {
      data: "do-not-clobber",
      contentType: "video/mp4",
    },
  });

  // Self-move must fail and NOT delete the object
  await assert.rejects(
    () =>
      moveBucketObject(bucket, "harrhy-fourm", {
        from: "harrhy/old.mp4",
        to: "harrhy/old.mp4",
        overwrite: true,
      }),
    (err: unknown) => err instanceof BucketAccessError && err.status === 400,
  );
  assert.ok(store.has("harrhy/old.mp4"));

  // Overwrite protection (409) when destination exists
  await assert.rejects(
    () =>
      copyBucketObject(bucket, "harrhy-fourm", {
        from: "harrhy/old.mp4",
        to: "harrhy/existing.mp4",
      }),
    (err: unknown) => err instanceof BucketAccessError && err.status === 409,
  );
  assert.ok(store.has("harrhy/old.mp4"));

  // Successful move preserves metadata and removes source
  const moved = await moveBucketObject(bucket, "harrhy-fourm", {
    from: "harrhy/old.mp4",
    to: "harrhy/7false.mp4",
  });
  assert.equal(moved.moved, true);
  assert.equal(moved.contentType, "video/mp4");
  assert.equal(store.has("harrhy/old.mp4"), false);
  const dst = store.get("harrhy/7false.mp4");
  assert.ok(dst);
  assert.equal(dst.httpMetadata?.contentType, "video/mp4");
  assert.deepEqual(dst.customMetadata, { owner: "harrhy" });
});

test("compileSafeScanRegex rejects ReDoS nested quantifiers and backreferences, and scanBucketObjects is bounded", async () => {
  for (const bad of [
    "(a+)+$",
    "([a-z]+)*$",
    "(.*-.*)+mp4",
    "(a)\\1",
    "a".repeat(257),
  ]) {
    assert.throws(() => compileSafeScanRegex(bad), BucketAccessError);
  }

  // Valid timestamp regex compiles cleanly
  const ok = compileSafeScanRegex("\\d{13}-[0-9a-f]{8}-");
  assert.ok(ok.test("harrhy/1798665893990-72aa5475-7false.mp4"));

  // Bounded scan over 1,200 keys stops at maxScannedKeys=500 and returns resumable cursor
  const initial: Record<string, { data: string }> = {};
  for (let i = 0; i < 1_200; i++) {
    const key =
      i === 950
        ? "harrhy/1798665893990-72aa5475-7false.mp4"
        : `harrhy/file-${String(i).padStart(4, "0")}.png`;
    initial[key] = { data: "x" };
  }
  const { bucket } = makeMemoryBucket(initial);
  const page1 = await scanBucketObjects(bucket, "harrhy-fourm", {
    match: "\\d{13}-[0-9a-f]{8}-",
    maxScannedKeys: 500,
    maxPages: 2,
  });
  assert.equal(page1.scannedKeys, 500);
  assert.equal(page1.truncated, true);
  assert.ok(page1.cursor);

  // Batch delete cap (>100 rejected)
  await assert.rejects(
    () =>
      deleteBucketObjects(
        bucket,
        "harrhy-fourm",
        Array.from({ length: 101 }, (_, i) => `k${i}`),
      ),
    (err: unknown) => err instanceof BucketAccessError && err.status === 400,
  );
});

test("buildSandboxedObjectHeaders blocks inline XSS for HTML/SVG and allows passive media", () => {
  const baseObj: BucketObjectLike = {
    key: "u/evil.svg",
    size: 42,
    etag: "e1",
    uploaded: new Date(),
    httpMetadata: { contentType: "image/svg+xml" },
  };
  const svgHeaders = buildSandboxedObjectHeaders("u/evil.svg", baseObj, {
    inline: true,
  });
  assert.ok(
    svgHeaders.get("Content-Disposition")?.startsWith("attachment;"),
    "SVG must never render inline on operator origins",
  );
  assert.equal(
    svgHeaders.get("Content-Security-Policy"),
    "default-src 'none'; sandbox",
  );
  assert.equal(svgHeaders.get("X-Content-Type-Options"), "nosniff");
  assert.equal(svgHeaders.get("Cross-Origin-Resource-Policy"), "same-origin");

  const htmlHeaders = buildSandboxedObjectHeaders(
    "u/exploit.html",
    {
      ...baseObj,
      key: "u/exploit.html",
      httpMetadata: { contentType: "text/html" },
    },
    { inline: true },
  );
  assert.ok(htmlHeaders.get("Content-Disposition")?.startsWith("attachment;"));

  const mp4Headers = buildSandboxedObjectHeaders(
    "harrhy/7false.mp4",
    {
      ...baseObj,
      key: "harrhy/7false.mp4",
      httpMetadata: { contentType: "video/mp4" },
    },
    { inline: true },
  );
  assert.ok(mp4Headers.get("Content-Disposition")?.startsWith("inline;"));
  assert.equal(
    mp4Headers.get("Content-Security-Policy"),
    "default-src 'none'; sandbox",
  );
});
