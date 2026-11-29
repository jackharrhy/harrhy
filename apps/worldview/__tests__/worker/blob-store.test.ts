import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { R2BlobStore } from "../../server/blob-store.ts";
import { sha256Hex } from "../../server/crypto-helpers.ts";
import { MAX_RESOURCE_FILE_BYTES } from "../../server/resource-limits.ts";

describe("R2BlobStore", () => {
  it("stores and reads back blobs by SHA-256", async () => {
    const store = new R2BlobStore(env.BLOBS);
    const payload = new TextEncoder().encode("quake-wad-test-bytes");
    const stored = await store.put(payload);
    expect(stored.size).toBe(payload.byteLength);
    expect(stored.sha256).toBe(await sha256Hex(payload));

    const roundtrip = await store.get(stored.sha256);
    expect(roundtrip).toEqual(payload);

    const streamInfo = await store.openStream(stored.sha256);
    expect(streamInfo).not.toBeNull();
    expect(streamInfo!.size).toBe(payload.byteLength);
    const streamedBytes = new Uint8Array(
      await new Response(streamInfo!.body).arrayBuffer(),
    );
    expect(streamedBytes).toEqual(payload);
  });

  it("streams uploads with SHA-256 verification and enforces size limits", async () => {
    const store = new R2BlobStore(env.BLOBS);
    const chunks = [
      new TextEncoder().encode("chunk-one-"),
      new TextEncoder().encode("chunk-two"),
    ];
    const combined = new TextEncoder().encode("chunk-one-chunk-two");
    const expectedHash = await sha256Hex(combined);

    const makeStream = () =>
      new ReadableStream<Uint8Array>({
        start(controller) {
          for (const chunk of chunks) controller.enqueue(chunk);
          controller.close();
        },
      });

    const stored = await store.putStream(makeStream(), 1024);
    expect(stored).toEqual({ sha256: expectedHash, size: combined.byteLength });

    const known = await store.putKnownStream(
      makeStream(),
      expectedHash,
      combined.byteLength,
      1024,
    );
    expect(known).toEqual({ sha256: expectedHash, size: combined.byteLength });

    await expect(
      store.putKnownStream(
        makeStream(),
        "0".repeat(64),
        combined.byteLength,
        1024,
      ),
    ).rejects.toThrow("Artbin asset size or digest mismatch");

    const shortData = new TextEncoder().encode("short-data");
    const shortStored = await store.put(shortData);
    await expect(
      store.putKnownStream(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(shortData);
            controller.enqueue(new TextEncoder().encode("-extra"));
            controller.close();
          },
        }),
        shortStored.sha256,
        shortData.byteLength,
        1024,
      ),
    ).rejects.toMatchObject({ status: 422 });

    const uncachedMismatch = new TextEncoder().encode("uncached-mismatch-data");
    const uncachedSha = await sha256Hex(uncachedMismatch);
    await expect(
      store.putKnownStream(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(uncachedMismatch);
            controller.close();
          },
        }),
        uncachedSha,
        uncachedMismatch.byteLength - 2,
        1024,
      ),
    ).rejects.toMatchObject({ status: 422 });
    expect(await env.BLOBS.head(`blobs/${uncachedSha}`)).toBeNull();

    await expect(store.putStream(makeStream(), 8)).rejects.toMatchObject({
      status: 413,
    });
  });

  it("rejects oversized declared lengths before buffering", async () => {
    const store = new R2BlobStore(env.BLOBS);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2, 3]));
        controller.close();
      },
    });

    await expect(store.putStream(stream, 1024, 2048)).rejects.toMatchObject({
      status: 413,
    });
  });

  it("rejects locked streams in putStream without leaking multipart uploads", async () => {
    let multipartCreates = 0;
    let multipartAborts = 0;
    const trackedBucket: R2Bucket = {
      head: (key) => env.BLOBS.head(key),
      get: ((key: string, options?: R2GetOptions) =>
        env.BLOBS.get(key, options)) as R2Bucket["get"],
      put: ((
        key: string,
        value:
          | ReadableStream
          | ArrayBuffer
          | ArrayBufferView
          | string
          | null
          | Blob,
        options?: R2PutOptions,
      ) => env.BLOBS.put(key, value, options)) as R2Bucket["put"],
      delete: (keys) => env.BLOBS.delete(keys),
      list: (options) => env.BLOBS.list(options),
      createMultipartUpload: async (key, options) => {
        multipartCreates += 1;
        const upload = await env.BLOBS.createMultipartUpload(key, options);
        return {
          key: upload.key,
          uploadId: upload.uploadId,
          uploadPart: (partNumber, value) =>
            upload.uploadPart(partNumber, value),
          abort: async () => {
            multipartAborts += 1;
            return upload.abort();
          },
          complete: (uploadedParts) => upload.complete(uploadedParts),
        };
      },
      resumeMultipartUpload: (key, uploadId) =>
        env.BLOBS.resumeMultipartUpload(key, uploadId),
    };

    const store = new R2BlobStore(trackedBucket);
    const lockedStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2, 3]));
        controller.close();
      },
    });
    const heldReader = lockedStream.getReader();

    try {
      await expect(
        store.putStream(lockedStream, MAX_RESOURCE_FILE_BYTES, null),
      ).rejects.toThrow(/locked/i);
      expect(multipartCreates).toBe(0);
      expect(multipartAborts).toBe(0);
    } finally {
      heldReader.releaseLock();
    }
  });
});
