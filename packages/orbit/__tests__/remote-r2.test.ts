import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createRemoteR2Bucket, type RemoteCache } from "../src/remote-r2.ts";

function createFakeCache(): {
  cache: RemoteCache;
  store: Map<string, Response>;
} {
  const store = new Map<string, Response>();
  const cache: RemoteCache = {
    async match(req: RequestInfo | URL): Promise<Response | undefined> {
      const key = req instanceof Request ? req.url : String(req);
      const hit = store.get(key);
      return hit ? hit.clone() : undefined;
    },
    async put(req: RequestInfo | URL, res: Response): Promise<void> {
      const key = req instanceof Request ? req.url : String(req);
      store.set(key, res.clone());
    },
    async delete(req: RequestInfo | URL): Promise<boolean> {
      const key = req instanceof Request ? req.url : String(req);
      return store.delete(key);
    },
  };
  return { cache, store };
}

describe("createRemoteR2Bucket", () => {
  it("signs PUT/GET/HEAD/DELETE with AWS SigV4 and caches GETs locally", async () => {
    const objects = new Map<
      string,
      { bytes: Uint8Array; headers: Record<string, string> }
    >();
    const calls: { method: string; url: string; headers: Headers }[] = [];
    const pending: Promise<unknown>[] = [];

    const fetchFn: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      const headers = new Headers(init?.headers);
      calls.push({ method, url, headers });

      assert.ok(
        headers
          .get("authorization")
          ?.startsWith("AWS4-HMAC-SHA256 Credential=testkey/"),
        "expected SigV4 Authorization header",
      );
      assert.equal(headers.get("x-amz-content-sha256"), "UNSIGNED-PAYLOAD");

      const parsed = new URL(url);
      const key = decodeURIComponent(
        parsed.pathname.replace(/^\/media-archive\/?/, ""),
      );

      if (method === "PUT") {
        const buf = new Uint8Array(
          await new Response(init?.body ?? null).arrayBuffer(),
        );
        const storedHeaders: Record<string, string> = {
          etag: '"abc123"',
          "content-length": String(buf.byteLength),
          "last-modified": "Fri, 25 Dec 2026 18:00:00 GMT",
        };
        const ct = headers.get("content-type");
        if (ct) storedHeaders["content-type"] = ct;
        headers.forEach((v, k) => {
          if (k.startsWith("x-amz-meta-")) storedHeaders[k] = v;
        });
        objects.set(key, { bytes: buf, headers: storedHeaders });
        return new Response(null, { status: 200, headers: storedHeaders });
      }

      if (method === "GET" && parsed.searchParams.get("list-type") === "2") {
        const xml = `<?xml version="1.0" encoding="UTF-8"?>
<ListBucketResult>
  <IsTruncated>true</IsTruncated>
  <NextContinuationToken>tok-2</NextContinuationToken>
  <Contents>
    <Key>sprites/hero.png</Key>
    <LastModified>2026-12-25T18:00:00.000Z</LastModified>
    <ETag>"abc123"</ETag>
    <Size>5</Size>
  </Contents>
  <CommonPrefixes><Prefix>audio/</Prefix></CommonPrefixes>
</ListBucketResult>`;
        return new Response(xml, {
          status: 200,
          headers: { "content-type": "application/xml" },
        });
      }

      const found = objects.get(key);
      if (method === "HEAD") {
        return found
          ? new Response(null, { status: 200, headers: found.headers })
          : new Response(null, { status: 404 });
      }
      if (method === "GET") {
        if (!found) return new Response(null, { status: 404 });
        const range = headers.get("range");
        if (range === "bytes=1-3") {
          const slice = found.bytes.slice(1, 4);
          return new Response(slice, {
            status: 206,
            headers: {
              ...found.headers,
              "content-length": String(slice.byteLength),
              "content-range": `bytes 1-3/${found.bytes.byteLength}`,
            },
          });
        }
        return new Response(found.bytes.slice(), {
          status: 200,
          headers: found.headers,
        });
      }
      if (method === "DELETE") {
        objects.delete(key);
        return new Response(null, { status: 204 });
      }
      return new Response(null, { status: 405 });
    };

    const { cache } = createFakeCache();
    const bucket = createRemoteR2Bucket({
      endpoint: "http://100.123.66.70:3900",
      bucket: "media-archive",
      accessKeyId: "testkey",
      secretAccessKey: "testsecret",
      cache,
      waitUntil: (p) => {
        pending.push(p);
      },
      fetchFn,
    });

    // Missing object returns null
    assert.equal(await bucket.get("missing.bin"), null);
    assert.equal(await bucket.head("missing.bin"), null);

    // PUT stores object + metadata
    const putObj = await bucket.put("sprites/hero.png", "hello", {
      httpMetadata: { contentType: "image/png" },
      customMetadata: { source: "archive" },
    });
    assert.ok(putObj);
    assert.equal(putObj.etag, "abc123");

    // First GET hits S3 and populates cache
    const first = await bucket.get("sprites/hero.png");
    assert.ok(first && "text" in first);
    assert.equal(await first.text(), "hello");
    assert.equal(first.httpMetadata?.contentType, "image/png");
    assert.equal(first.customMetadata?.source, "archive");
    await Promise.all(pending.splice(0));

    const callsBeforeCachedGet = calls.length;

    // Second GET is served from local cache (zero S3 requests)
    const second = await bucket.get("sprites/hero.png");
    assert.ok(second && "text" in second);
    assert.equal(await second.text(), "hello");
    assert.equal(calls.length, callsBeforeCachedGet);

    // Range GET bypasses cache and forwards Range header
    const ranged = await bucket.get("sprites/hero.png", {
      range: { offset: 1, length: 3 },
    });
    assert.ok(ranged && "text" in ranged);
    assert.equal(await ranged.text(), "ell");
    assert.deepEqual(ranged.range, { offset: 1, length: 3 });

    // LIST parses S3 ListObjectsV2 XML
    const listed = await bucket.list({ prefix: "sprites/", delimiter: "/" });
    assert.equal(listed.objects.length, 1);
    assert.equal(listed.objects[0]?.key, "sprites/hero.png");
    assert.equal(listed.truncated, true);
    assert.equal(listed.cursor, "tok-2");
    assert.deepEqual(listed.delimitedPrefixes, ["audio/"]);

    // DELETE removes object and evicts local cache
    await bucket.delete("sprites/hero.png");
    await Promise.all(pending.splice(0));
    assert.equal(await bucket.get("sprites/hero.png"), null);
  });
});
