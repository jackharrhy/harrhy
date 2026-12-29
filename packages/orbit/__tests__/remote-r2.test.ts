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

  it("rejects empty, slash-only, and path-traversal keys before issuing S3 requests", async () => {
    let fetchCount = 0;
    const bucket = createRemoteR2Bucket({
      endpoint: "http://100.123.66.70:3900",
      bucket: "media-archive",
      accessKeyId: "testkey",
      secretAccessKey: "testsecret",
      fetchFn: async () => {
        fetchCount += 1;
        return new Response(null, { status: 200 });
      },
    });

    for (const badKey of [
      "",
      "/",
      "///",
      ".",
      "..",
      "../other",
      "a/../b",
      "a/./b",
    ]) {
      await assert.rejects(() => bucket.get(badKey), /RemoteR2/);
      await assert.rejects(() => bucket.head(badKey), /RemoteR2/);
      await assert.rejects(() => bucket.put(badKey, "x"), /RemoteR2/);
      await assert.rejects(() => bucket.delete(badKey), /RemoteR2/);
    }
    assert.equal(fetchCount, 0);
  });

  it("decodes VersityGW XML entities, URL-encoded keys, and multiple CommonPrefixes", async () => {
    let sawEncodingType = false;
    const bucket = createRemoteR2Bucket({
      endpoint: "http://100.123.66.70:3900",
      bucket: "media-archive",
      accessKeyId: "testkey",
      secretAccessKey: "testsecret",
      fetchFn: async (input) => {
        const parsed = new URL(
          typeof input === "string" ? input : String(input),
        );
        if (parsed.searchParams.get("encoding-type") === "url") {
          sawEncodingType = true;
        }
        const xml = `<?xml version="1.0" encoding="UTF-8"?>
<ListBucketResult>
  <EncodingType>url</EncodingType>
  <IsTruncated>false</IsTruncated>
  <Contents>
    <Key>jack&#39;s+files/a+%26amp%3Blt%3B+b.txt</Key>
    <LastModified>2026-12-25T18:00:00.000Z</LastModified>
    <ETag>&#34;deadbeef&#34;</ETag>
    <Size>42</Size>
  </Contents>
  <Contents>
    <Key>raw/item+&amp;lt;1&amp;gt;.txt</Key>
    <LastModified>2026-12-25T18:00:00.000Z</LastModified>
    <ETag>&#34;cafebabe&#34;</ETag>
    <Size>7</Size>
  </Contents>
  <CommonPrefixes>
    <Prefix>dir+one/</Prefix>
    <Prefix>dir%20two/</Prefix>
  </CommonPrefixes>
</ListBucketResult>`;
        return new Response(xml, {
          status: 200,
          headers: { "content-type": "application/xml" },
        });
      },
    });

    const listed = await bucket.list({ delimiter: "/" });
    assert.equal(sawEncodingType, true);
    assert.equal(listed.objects.length, 2);
    assert.equal(listed.objects[0]?.key, "jack's files/a &amp;lt; b.txt");
    assert.equal(listed.objects[0]?.etag, "deadbeef");
    assert.equal(listed.objects[1]?.key, "raw/item &lt;1&gt;.txt");
    assert.equal(listed.objects[1]?.etag, "cafebabe");
    assert.deepEqual(listed.delimitedPrefixes, ["dir one/", "dir two/"]);
  });

  it("throws on 404 NoSuchBucket instead of returning null or succeeding", async () => {
    const noSuchBucketXml = `<?xml version="1.0" encoding="UTF-8"?><Error><Code>NoSuchBucket</Code><Message>The specified bucket does not exist</Message></Error>`;
    const bucket = createRemoteR2Bucket({
      endpoint: "http://100.123.66.70:3900",
      bucket: "missing-bucket",
      accessKeyId: "testkey",
      secretAccessKey: "testsecret",
      fetchFn: async (_input, init) => {
        if ((init?.method ?? "GET").toUpperCase() === "HEAD") {
          return new Response(null, {
            status: 404,
            headers: { "x-amz-error-code": "NoSuchBucket" },
          });
        }
        return new Response(noSuchBucketXml, {
          status: 404,
          headers: { "content-type": "application/xml" },
        });
      },
    });

    await assert.rejects(() => bucket.get("a.txt"), /NoSuchBucket/);
    await assert.rejects(() => bucket.head("a.txt"), /NoSuchBucket/);
    await assert.rejects(() => bucket.delete("a.txt"), /NoSuchBucket/);
  });

  it("bounds batch delete concurrency and scopes cache keys by endpoint host", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const deleted: string[] = [];

    const bucketA = createRemoteR2Bucket({
      endpoint: "http://host-a.internal:3900",
      bucket: "shared",
      accessKeyId: "testkey",
      secretAccessKey: "testsecret",
      fetchFn: async (input) => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((r) => setTimeout(r, 5));
        const parsed = new URL(
          typeof input === "string" ? input : String(input),
        );
        deleted.push(parsed.pathname);
        inFlight -= 1;
        return new Response(null, { status: 204 });
      },
    });

    const keys = Array.from({ length: 20 }, (_, i) => `obj-${i}.bin`);
    await bucketA.delete(keys);
    assert.equal(deleted.length, 20);
    assert.ok(
      maxInFlight <= 8,
      `expected bounded concurrency <= 8, got ${maxInFlight}`,
    );

    const { cache, store } = createFakeCache();
    const pending: Promise<unknown>[] = [];
    const makeBucket = (endpoint: string, bodyText: string) =>
      createRemoteR2Bucket({
        endpoint,
        bucket: "shared",
        accessKeyId: "testkey",
        secretAccessKey: "testsecret",
        cache,
        waitUntil: (p) => pending.push(p),
        fetchFn: async () =>
          new Response(bodyText, {
            status: 200,
            headers: { "content-length": String(bodyText.length) },
          }),
      });

    const b1 = makeBucket("http://host-a.internal:3900", "from-a");
    const b2 = makeBucket("http://host-b.internal:3900", "from-b");
    const r1 = await b1.get("same.txt");
    assert.equal(await r1?.text(), "from-a");
    await Promise.all(pending.splice(0));

    const r2 = await b2.get("same.txt");
    assert.equal(await r2?.text(), "from-b");
    await Promise.all(pending.splice(0));
    assert.equal(store.size, 2);
  });
});
