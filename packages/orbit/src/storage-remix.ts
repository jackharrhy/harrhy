/**
 * Remix 3 native adapter for `@harrhy/orbit/storage`.
 *
 * Bridges Lean-verified `StorageScope` / `PublicReadStorageScope` objects with:
 * - `remix/lazy-file` (`LazyFile` with lazy R2 byte-range reads)
 * - `remix/response/file` (`createFileResponse` with zero-RAM R2 ETag + `304`/`206` + mandatory sandbox CSP)
 * - `remix/multipart-parser/future` (true zero-buffering streaming multipart uploads)
 */

import { LazyFile, type LazyContent } from "remix/lazy-file";
import {
  parseMultipartRequest,
  type MultipartPart,
} from "remix/multipart-parser/future";
import { createFileResponse } from "remix/response/file";
import type { BucketObjectLike } from "./buckets.ts";
import { applySandboxedAssetHeaders } from "./http.ts";
import type {
  BlobReceipt,
  PublicReadStorageScope,
  StorageKeyInputShape,
  StoragePutAndTrackOptions,
  StoragePutOptions,
  StorageScope,
} from "./storage.ts";

export type ReadableStorageScope<RuleId extends string = string> = Pick<
  StorageScope<RuleId, unknown> | PublicReadStorageScope<RuleId>,
  "ruleId" | "spec" | "get" | "head"
>;

function stripEtagQuotes(etag: string): string {
  return etag.replace(/^W\//i, "").replace(/^"|"$/g, "");
}

function emptyByteStream(): ReadableStream<Uint8Array<ArrayBuffer>> {
  return new ReadableStream<Uint8Array<ArrayBuffer>>({
    start(controller) {
      controller.close();
    },
  });
}

/**
 * Wraps a storage object in a Remix `LazyFile` backed by lazy R2 byte-range reads.
 * Returns `null` if the object does not exist.
 */
export async function toLazyFile<RuleId extends string>(
  scope: ReadableStorageScope<RuleId>,
  r2Key: string,
  objectMeta?: BucketObjectLike | null,
): Promise<LazyFile | null> {
  const meta = objectMeta ?? (await scope.head(r2Key));
  if (!meta) return null;

  const totalSize = meta.size;
  const leafName = r2Key.split("/").pop() || "object";
  const contentType =
    meta.httpMetadata?.contentType ?? "application/octet-stream";

  const lazyContent: LazyContent = {
    byteLength: totalSize,
    stream(start?: number, end?: number): ReadableStream<Uint8Array<ArrayBuffer>> {
      const s = Math.max(0, start ?? 0);
      const e = Math.min(totalSize, end ?? totalSize);
      if (e <= s) {
        return emptyByteStream();
      }
      const expectedLength = e - s;
      const isRanged = s > 0 || e < totalSize;

      let activeReader: ReadableStreamDefaultReader<Uint8Array> | null = null;
      let bytesEmitted = 0;
      let bytesToSkip = 0;

      return new ReadableStream<Uint8Array<ArrayBuffer>>({
        async start(controller) {
          try {
            const obj = await scope.get(
              r2Key,
              isRanged
                ? { range: { offset: s, length: expectedLength } }
                : undefined,
            );
            if (!obj) {
              controller.close();
              return;
            }
            // If a mock bucket ignored `range` and returned the full object, skip `s` bytes gracefully.
            if (isRanged && obj.size === totalSize && totalSize > expectedLength) {
              bytesToSkip = s;
            }
            activeReader = (
              obj.body as ReadableStream<Uint8Array>
            ).getReader();
          } catch (err) {
            controller.error(err);
          }
        },
        async pull(controller) {
          if (!activeReader) {
            controller.close();
            return;
          }
          try {
            while (true) {
              const { done, value } = await activeReader.read();
              if (done) {
                controller.close();
                return;
              }
              let chunk =
                value instanceof Uint8Array ? value : new Uint8Array(value);
              if (bytesToSkip > 0) {
                if (chunk.byteLength <= bytesToSkip) {
                  bytesToSkip -= chunk.byteLength;
                  continue;
                }
                chunk = chunk.subarray(bytesToSkip);
                bytesToSkip = 0;
              }
              const remaining = expectedLength - bytesEmitted;
              if (remaining <= 0) {
                await activeReader.cancel().catch(() => {});
                controller.close();
                return;
              }
              if (chunk.byteLength > remaining) {
                chunk = chunk.subarray(0, remaining);
              }
              bytesEmitted += chunk.byteLength;
              // Copy into an ArrayBuffer-backed Uint8Array if needed for strict TS BufferSource compatibility
              const out = new Uint8Array(chunk.byteLength);
              out.set(chunk);
              controller.enqueue(out);
              if (bytesEmitted >= expectedLength) {
                await activeReader.cancel().catch(() => {});
                controller.close();
              }
              return;
            }
          } catch (err) {
            await activeReader.cancel().catch(() => {});
            controller.error(err);
          }
        },
        async cancel(reason) {
          if (activeReader) {
            await activeReader.cancel(reason).catch(() => {});
          }
        },
      });
    },
  };

  return new LazyFile(lazyContent, leafName, {
    type: contentType,
    lastModified: meta.uploaded.getTime(),
  });
}

export interface ServeStorageObjectOptions {
  readonly objectMeta?: BucketObjectLike | null;
  readonly cacheControl?: string;
  readonly acceptRanges?: boolean;
  /** Override filename used for Content-Disposition / active-extension checks. */
  readonly filename?: string;
}

/**
 * Serves an R2 object via Remix `createFileResponse` with:
 * - Zero-RAM native R2 ETag (`If-None-Match` → `304 Not Modified`)
 * - Lazy byte-range streaming (`Range` → `206 Partial Content`)
 * - Mandatory `applySandboxedAssetHeaders` (`nosniff`, sandbox CSP, attachment on active MIME/ext)
 */
export async function serveStorageObject<RuleId extends string>(
  request: Request,
  scope: ReadableStorageScope<RuleId>,
  r2Key: string,
  options?: ServeStorageObjectOptions,
): Promise<Response | null> {
  const meta = options?.objectMeta ?? (await scope.head(r2Key));
  if (!meta) return null;

  const lazyFile = await toLazyFile(scope, r2Key, meta);
  if (!lazyFile) return null;

  const cleanEtag = meta.etag ? stripEtagQuotes(meta.etag) : "";
  const response = await createFileResponse(lazyFile, request, {
    cacheControl: options?.cacheControl,
    acceptRanges: options?.acceptRanges ?? true,
    etag: cleanEtag ? "strong" : "weak",
    digest: cleanEtag ? async () => cleanEtag : undefined,
  });

  const headers = new Headers(response.headers);
  if (response.status === 200 || response.status === 206) {
    applySandboxedAssetHeaders(headers, {
      contentType:
        meta.httpMetadata?.contentType ?? "application/octet-stream",
      filename: options?.filename ?? lazyFile.name,
      cacheControl: options?.cacheControl,
    });
  } else {
    // 304 / 412 / 416: preserve security headers without fabricating Content-Type on bodyless responses
    headers.set("X-Content-Type-Options", "nosniff");
    headers.set("Content-Security-Policy", "default-src 'none'; sandbox");
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/**
 * Streams a `multipart/form-data` request using `remix/multipart-parser/future`
 * (zero full-file buffering), defaulting `maxFileSize` from the Lean `scope.spec.maxBytes`.
 */
export function parseStorageMultipartRequest<RuleId extends string>(
  request: Request,
  scope: Pick<StorageScope<RuleId, unknown>, "spec">,
  options?: {
    readonly maxHeaderSize?: number;
    readonly maxFileSize?: number;
    readonly maxTotalSize?: number;
  },
): AsyncGenerator<MultipartPart, void, unknown> {
  const specMax =
    typeof scope.spec.maxBytes === "number" && scope.spec.maxBytes > 0
      ? scope.spec.maxBytes
      : undefined;
  const maxFileSize =
    specMax !== undefined && options?.maxFileSize !== undefined
      ? Math.min(specMax, options.maxFileSize)
      : (options?.maxFileSize ?? specMax);
  return parseMultipartRequest(request, {
    ...(options?.maxHeaderSize !== undefined
      ? { maxHeaderSize: options.maxHeaderSize }
      : {}),
    ...(maxFileSize !== undefined ? { maxFileSize } : {}),
    ...(options?.maxTotalSize !== undefined
      ? { maxTotalSize: options.maxTotalSize }
      : {}),
  });
}

/**
 * Streams a `remix/multipart-parser/future` `MultipartPart` directly into `scope.put`
 * without buffering the file in memory.
 */
export async function uploadMultipartPart<
  RuleId extends string,
  TKeyInput = StorageKeyInputShape,
>(
  scope: StorageScope<RuleId, TKeyInput>,
  keyInput: TKeyInput,
  part: MultipartPart,
  options?: StoragePutOptions,
): Promise<BlobReceipt<RuleId>> {
  const contentType =
    options?.httpMetadata?.contentType ??
    part.mediaType ??
    "application/octet-stream";
  return scope.put(keyInput, part.body, {
    ...options,
    rawFilename: options?.rawFilename ?? part.filename,
    httpMetadata: {
      ...options?.httpMetadata,
      contentType,
    },
  });
}

/**
 * Streams a `remix/multipart-parser/future` `MultipartPart` directly into `scope.putAndTrack`.
 */
export async function uploadAndTrackMultipartPart<
  RuleId extends string,
  TKeyInput,
  TTracked,
>(
  scope: StorageScope<RuleId, TKeyInput>,
  keyInput: TKeyInput,
  part: MultipartPart,
  options: StoragePutAndTrackOptions,
  trackFn: (receipt: BlobReceipt<RuleId>) => Promise<TTracked>,
): Promise<{ readonly receipt: BlobReceipt<RuleId>; readonly tracked: TTracked }> {
  const contentType =
    options.httpMetadata?.contentType ??
    part.mediaType ??
    "application/octet-stream";
  return scope.putAndTrack(
    keyInput,
    part.body,
    {
      ...options,
      rawFilename: options.rawFilename ?? part.filename,
      httpMetadata: {
        ...options.httpMetadata,
        contentType,
      },
    },
    trackFn,
  );
}
