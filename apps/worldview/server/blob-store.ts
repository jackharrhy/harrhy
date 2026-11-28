import { createHash } from "node:crypto";
import { sha256Hex } from "./crypto-helpers.ts";
import { MAX_RESOURCE_FILE_BYTES } from "./resource-limits.ts";

export interface StoredBlob {
  readonly sha256: string;
  readonly size: number;
}

export interface BlobStore {
  put(data: Uint8Array): Promise<StoredBlob>;
  putStream(
    source: ReadableStream<Uint8Array>,
    maxBytes?: number,
    declaredSize?: number | null,
  ): Promise<StoredBlob>;
  putKnownStream(
    source: ReadableStream<Uint8Array>,
    expectedSha256: string,
    expectedSize: number,
    maxBytes?: number,
  ): Promise<StoredBlob>;
  get(sha256: string): Promise<Uint8Array | null>;
  openStream(sha256: string): Promise<{
    size: number;
    body: ReadableStream<Uint8Array>;
    httpEtag: string;
  } | null>;
}

const SINGLE_PUT_MAX_BYTES = 100 * 1024 * 1024;
const MULTIPART_CHUNK_BYTES = 8 * 1024 * 1024;

function validHash(value: string): boolean {
  return /^[a-f0-9]{64}$/.test(value);
}

async function cancelUnreadStream(
  source: ReadableStream<Uint8Array>,
): Promise<void> {
  if (!source.locked) {
    await source.cancel().catch(() => undefined);
  }
}

function tooLargeError(): Error & { status: number } {
  return Object.assign(
    new Error("Project assets must be at most 512 MiB per file"),
    { status: 413 },
  );
}

function concatParts(
  parts: readonly Uint8Array[],
  totalLength: number,
): Uint8Array {
  const out = new Uint8Array(totalLength);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

async function copyMultipartFromObject(
  bucket: R2Bucket,
  sourceKey: string,
  destinationKey: string,
): Promise<void> {
  const object = await bucket.get(sourceKey);
  if (!object) throw new Error("Staged upload missing");
  const upload = await bucket.createMultipartUpload(destinationKey);
  const uploadedParts: R2UploadedPart[] = [];
  let partNumber = 1;
  let buffered: Uint8Array[] = [];
  let bufferedBytes = 0;
  const reader = object.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value.byteLength) continue;
      buffered.push(value);
      bufferedBytes += value.byteLength;
      while (bufferedBytes >= MULTIPART_CHUNK_BYTES) {
        const merged = concatParts(buffered, bufferedBytes);
        const slice = merged.subarray(0, MULTIPART_CHUNK_BYTES);
        const remainder = merged.subarray(MULTIPART_CHUNK_BYTES);
        uploadedParts.push(await upload.uploadPart(partNumber++, slice));
        buffered = remainder.byteLength ? [remainder] : [];
        bufferedBytes = remainder.byteLength;
      }
    }
    if (bufferedBytes > 0) {
      const merged = concatParts(buffered, bufferedBytes);
      uploadedParts.push(await upload.uploadPart(partNumber++, merged));
    }
    await upload.complete(uploadedParts);
  } catch (error) {
    await upload.abort().catch(() => undefined);
    throw error;
  } finally {
    void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

export class R2BlobStore implements BlobStore {
  public constructor(private readonly bucket: R2Bucket) {}

  private blobKey(hash: string): string {
    if (!validHash(hash)) throw new Error("Invalid blob hash");
    return `blobs/${hash}`;
  }

  public async put(data: Uint8Array): Promise<StoredBlob> {
    const sha256 = await sha256Hex(data);
    const key = this.blobKey(sha256);
    const existing = await this.bucket.head(key);
    if (existing) {
      if (existing.size !== data.byteLength) {
        throw new Error("Blob hash collision");
      }
      return { sha256, size: data.byteLength };
    }
    await this.bucket.put(key, data);
    return { sha256, size: data.byteLength };
  }

  public async get(sha256: string): Promise<Uint8Array | null> {
    const object = await this.bucket.get(this.blobKey(sha256));
    if (!object) return null;
    return new Uint8Array(await object.arrayBuffer());
  }

  public async openStream(sha256: string): Promise<{
    size: number;
    body: ReadableStream<Uint8Array>;
    httpEtag: string;
  } | null> {
    const object = await this.bucket.get(this.blobKey(sha256));
    if (!object) return null;
    return {
      size: object.size,
      body: object.body,
      httpEtag: object.httpEtag,
    };
  }

  public async putKnownStream(
    source: ReadableStream<Uint8Array>,
    expectedSha256: string,
    expectedSize: number,
    maxBytes = MAX_RESOURCE_FILE_BYTES,
  ): Promise<StoredBlob> {
    if (!validHash(expectedSha256)) {
      await cancelUnreadStream(source);
      throw Object.assign(new Error("Artbin asset has no stable SHA-256"), {
        status: 422,
      });
    }
    if (
      !Number.isSafeInteger(expectedSize) ||
      expectedSize < 0 ||
      expectedSize > maxBytes
    ) {
      await cancelUnreadStream(source);
      throw tooLargeError();
    }
    const key = this.blobKey(expectedSha256);
    const existing = await this.bucket.head(key);
    if (existing) {
      if (existing.size !== expectedSize) {
        await cancelUnreadStream(source);
        throw new Error("Blob hash collision");
      }
      const { size, sha256 } = await this.hashStream(
        source,
        maxBytes,
        expectedSize,
      );
      if (size !== expectedSize || sha256 !== expectedSha256) {
        throw Object.assign(new Error("Artbin asset size or digest mismatch"), {
          status: 422,
        });
      }
      return { sha256, size };
    }

    if (expectedSize <= SINGLE_PUT_MAX_BYTES) {
      let written: StoredBlob;
      try {
        written = await this.streamFixedPut(
          source,
          key,
          expectedSize,
          maxBytes,
        );
      } catch (error) {
        await this.bucket.delete(key).catch(() => undefined);
        if (
          typeof error === "object" &&
          error !== null &&
          "status" in error &&
          error.status === 400
        ) {
          throw Object.assign(
            new Error("Artbin asset size or digest mismatch"),
            { status: 422 },
          );
        }
        throw error;
      }
      if (written.size !== expectedSize || written.sha256 !== expectedSha256) {
        await this.bucket.delete(key).catch(() => undefined);
        throw Object.assign(new Error("Artbin asset size or digest mismatch"), {
          status: 422,
        });
      }
      return written;
    }

    const { size, sha256 } = await this.streamMultipart(source, key, maxBytes);
    if (size !== expectedSize || sha256 !== expectedSha256) {
      await this.bucket.delete(key).catch(() => undefined);
      throw Object.assign(new Error("Artbin asset size or digest mismatch"), {
        status: 422,
      });
    }
    return { sha256, size };
  }

  public async putStream(
    source: ReadableStream<Uint8Array>,
    maxBytes = MAX_RESOURCE_FILE_BYTES,
    declaredSize: number | null = null,
  ): Promise<StoredBlob> {
    if (
      declaredSize !== null &&
      (!Number.isSafeInteger(declaredSize) ||
        declaredSize < 0 ||
        declaredSize > maxBytes)
    ) {
      await cancelUnreadStream(source);
      throw tooLargeError();
    }
    const tempKey = `uploads/${crypto.randomUUID()}`;
    try {
      const written =
        declaredSize !== null && declaredSize <= SINGLE_PUT_MAX_BYTES
          ? await this.streamFixedPut(source, tempKey, declaredSize, maxBytes)
          : await this.streamMultipart(source, tempKey, maxBytes);
      const finalKey = this.blobKey(written.sha256);
      const existing = await this.bucket.head(finalKey);
      if (existing) {
        if (existing.size !== written.size) {
          throw new Error("Blob hash collision");
        }
        return written;
      }
      if (written.size <= SINGLE_PUT_MAX_BYTES) {
        const tempObject = await this.bucket.get(tempKey);
        if (!tempObject) throw new Error("Staged upload missing");
        await this.bucket.put(finalKey, tempObject.body);
      } else {
        await copyMultipartFromObject(this.bucket, tempKey, finalKey);
      }
      return written;
    } finally {
      await this.bucket.delete(tempKey).catch(() => undefined);
    }
  }

  private async hashStream(
    source: ReadableStream<Uint8Array>,
    maxBytes: number,
    exactSize?: number,
  ): Promise<StoredBlob> {
    const hash = createHash("sha256");
    let size = 0;
    const reader = source.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxBytes) throw tooLargeError();
        if (exactSize !== undefined && size > exactSize) {
          throw Object.assign(
            new Error("Artbin asset size or digest mismatch"),
            { status: 422 },
          );
        }
        hash.update(value);
      }
      return { sha256: hash.digest("hex"), size };
    } finally {
      void reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
  }

  private async streamFixedPut(
    source: ReadableStream<Uint8Array>,
    key: string,
    expectedSize: number,
    maxBytes: number,
  ): Promise<StoredBlob> {
    const hash = createHash("sha256");
    let size = 0;
    const fixed = new FixedLengthStream(expectedSize);
    const writer = fixed.writable.getWriter();
    const reader = source.getReader();
    const putPromise = this.bucket.put(key, fixed.readable);

    const pump = (async () => {
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > maxBytes) throw tooLargeError();
          if (size > expectedSize) {
            throw Object.assign(
              new Error("Request body exceeded declared Content-Length"),
              { status: 400 },
            );
          }
          hash.update(value);
          if (value.byteLength > 0) await writer.write(value);
        }
        if (size !== expectedSize) {
          throw Object.assign(
            new Error("Request body did not match declared Content-Length"),
            { status: 400 },
          );
        }
        await writer.close();
      } catch (error) {
        await writer.abort(error).catch(() => undefined);
        throw error;
      } finally {
        void reader.cancel().catch(() => undefined);
        reader.releaseLock();
      }
    })();

    const [,] = await Promise.all([pump, putPromise]);
    return { sha256: hash.digest("hex"), size };
  }

  private async streamMultipart(
    source: ReadableStream<Uint8Array>,
    key: string,
    maxBytes: number,
  ): Promise<StoredBlob> {
    const reader = source.getReader();
    try {
      const upload = await this.bucket.createMultipartUpload(key);
      const hash = createHash("sha256");
      let size = 0;
      const uploadedParts: R2UploadedPart[] = [];
      let partNumber = 1;
      let buffered: Uint8Array[] = [];
      let bufferedBytes = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value.byteLength) continue;
          size += value.byteLength;
          if (size > maxBytes) throw tooLargeError();
          hash.update(value);
          buffered.push(value);
          bufferedBytes += value.byteLength;
          while (bufferedBytes >= MULTIPART_CHUNK_BYTES) {
            const merged = concatParts(buffered, bufferedBytes);
            const slice = merged.subarray(0, MULTIPART_CHUNK_BYTES);
            const remainder = merged.subarray(MULTIPART_CHUNK_BYTES);
            uploadedParts.push(await upload.uploadPart(partNumber++, slice));
            buffered = remainder.byteLength ? [remainder] : [];
            bufferedBytes = remainder.byteLength;
          }
        }
        if (bufferedBytes > 0 || uploadedParts.length === 0) {
          const merged = concatParts(buffered, bufferedBytes);
          uploadedParts.push(await upload.uploadPart(partNumber++, merged));
        }
        await upload.complete(uploadedParts);
        return { sha256: hash.digest("hex"), size };
      } catch (error) {
        await upload.abort().catch(() => undefined);
        throw error;
      }
    } finally {
      void reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
  }
}
