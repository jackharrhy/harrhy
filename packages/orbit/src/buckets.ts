/**
 * Shared operator storage-bucket helpers for both local `workerd` R2Buckets
 * and remote S3/VersityGW `RemoteR2Bucket` instances.
 */

import { ContentDisposition } from "remix/headers/content-disposition";
import { applySandboxedAssetHeaders } from "./http.ts";

export interface BucketHttpMetadata {
  contentType?: string;
  contentLanguage?: string;
  contentDisposition?: string;
  contentEncoding?: string;
  cacheControl?: string;
  cacheExpiry?: Date;
}

export interface BucketObjectLike {
  readonly key: string;
  readonly size: number;
  readonly etag: string;
  readonly uploaded: Date;
  readonly httpMetadata?: BucketHttpMetadata;
  readonly customMetadata?: Record<string, string>;
}

export interface BucketObjectBodyLike extends BucketObjectLike {
  readonly body: ReadableStream;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface BucketListPageLike {
  readonly objects: readonly BucketObjectLike[];
  readonly truncated: boolean;
  readonly cursor?: string;
  readonly delimitedPrefixes?: readonly string[];
}

export interface BucketGetRange {
  readonly offset: number;
  readonly length?: number;
}

export interface BucketGetOptions {
  readonly range?: BucketGetRange;
}

export interface BucketLike {
  head(key: string): Promise<BucketObjectLike | null>;
  get(
    key: string,
    options?: BucketGetOptions,
  ): Promise<BucketObjectBodyLike | null>;
  put(
    key: string,
    value:
      | ReadableStream
      | ArrayBuffer
      | ArrayBufferView
      | string
      | null
      | Blob,
    options?: {
      httpMetadata?: BucketHttpMetadata;
      customMetadata?: Record<string, string>;
      onlyIf?: {
        etagMatches?: string;
        etagDoesNotMatch?: string;
      };
    },
  ): Promise<BucketObjectLike | null>;
  delete(keys: string | string[]): Promise<void>;
  list(options?: {
    prefix?: string;
    delimiter?: string;
    limit?: number;
    cursor?: string;
  }): Promise<BucketListPageLike>;
  copy?(
    fromKey: string,
    toKey: string,
    options?: { overwrite?: boolean },
  ): Promise<BucketObjectLike | null>;
}

export interface BucketDescriptor {
  readonly bucketName: string;
  readonly binding: string;
  readonly tier: "vps" | "remote";
  readonly nodeId: string;
  readonly worker: "hub" | "infra";
  readonly bound: boolean;
  readonly aliases?: readonly string[];
}

export interface BucketObjectInfo {
  readonly key: string;
  readonly size: number;
  readonly etag: string;
  readonly uploaded: string;
  readonly contentType: string | null;
  readonly customMetadata: Record<string, string>;
}

export interface BucketListResult {
  readonly bucket: string;
  readonly prefix: string;
  readonly delimiter: string | null;
  readonly objects: BucketObjectInfo[];
  readonly prefixes: string[];
  readonly truncated: boolean;
  readonly cursor: string | null;
}

export interface BucketScanResult {
  readonly bucket: string;
  readonly prefix: string;
  readonly match: string;
  readonly objects: BucketObjectInfo[];
  readonly scannedKeys: number;
  readonly truncated: boolean;
  readonly cursor: string | null;
}

export interface BucketCopyResult {
  readonly bucket: string;
  readonly from: string;
  readonly to: string;
  readonly size: number;
  readonly etag: string;
  readonly contentType: string | null;
}

export interface BucketMoveResult extends BucketCopyResult {
  readonly moved: true;
}

export interface BucketDeleteResult {
  readonly bucket: string;
  readonly deleted: string[];
}

export class BucketAccessError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "BucketAccessError";
    this.status = status;
  }
}

const MAX_KEY_BYTES = 1024;
const MAX_LIST_LIMIT = 1000;
const DEFAULT_LIST_LIMIT = 200;
const MAX_SCAN_PAGES = 5;
const MAX_SCAN_KEYS = 5_000;
const MAX_SCAN_DURATION_MS = 4_000;
const MAX_MATCH_LENGTH = 256;
const MAX_DELETE_KEYS = 100;

const PASSIVE_INLINE_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/avif",
  "video/mp4",
  "video/webm",
  "audio/mpeg",
  "audio/ogg",
  "audio/wav",
  "text/plain",
  "application/pdf",
]);

const textEncoder = new TextEncoder();

export function validateBucketKey(
  rawKey: string,
  mode: "read" | "write",
): string {
  if (typeof rawKey !== "string" || rawKey.length === 0) {
    throw new BucketAccessError(400, "Object key must not be empty");
  }
  if (textEncoder.encode(rawKey).byteLength > MAX_KEY_BYTES) {
    throw new BucketAccessError(
      400,
      `Object key exceeds ${MAX_KEY_BYTES} bytes`,
    );
  }
  if (/[\x00-\x1f\x7f]/.test(rawKey)) {
    throw new BucketAccessError(
      400,
      "Object key must not contain control characters or NUL bytes",
    );
  }
  if (/[\p{Cc}\p{Cf}\p{Cs}\p{NChar}\u2028\u2029]/u.test(rawKey)) {
    throw new BucketAccessError(
      400,
      "Object key must not contain Unicode control, BiDi, surrogate, non-character, or invisible format characters",
    );
  }
  if (rawKey.includes("\\")) {
    throw new BucketAccessError(400, "Object key must not contain backslashes");
  }
  if (mode === "write") {
    if (/[?#\uff0f\uff0e]/.test(rawKey)) {
      throw new BucketAccessError(
        400,
        "Object key must not contain '?', '#', or fullwidth path confusables",
      );
    }
    if (/%2e|%2f|%5c|%00/i.test(rawKey)) {
      throw new BucketAccessError(
        400,
        "Object key must not contain percent-encoded path separators or traversal",
      );
    }
    if (rawKey.normalize("NFC") !== rawKey) {
      throw new BucketAccessError(
        400,
        "Object key must be Unicode NFC-normalized",
      );
    }
    if (rawKey.startsWith("/") || rawKey.endsWith("/")) {
      throw new BucketAccessError(
        400,
        "Destination object key must not start or end with '/'",
      );
    }
    if (rawKey.includes("//")) {
      throw new BucketAccessError(
        400,
        "Destination object key must not contain empty path segments ('//')",
      );
    }
  }
  const segments = rawKey.replace(/^\/+/, "").split("/");
  for (const seg of segments) {
    if (seg === "." || seg === "..") {
      throw new BucketAccessError(
        400,
        "Object key must not contain '.' or '..' path segments",
      );
    }
    if (mode === "write" && (seg.trim() !== seg || seg.length === 0)) {
      throw new BucketAccessError(
        400,
        "Object key path segments must not be empty or have leading/trailing whitespace",
      );
    }
    if (mode === "write" && seg.endsWith(".")) {
      throw new BucketAccessError(
        400,
        "Object key path segments must not end with '.'",
      );
    }
    if (
      mode === "write" &&
      /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i.test(seg)
    ) {
      throw new BucketAccessError(
        400,
        `Object key path segment '${seg}' is a reserved device name`,
      );
    }
  }
  return rawKey;
}

export function canonicalizeKeyForCompare(key: string): string {
  return key.replace(/^\/+/, "");
}

/**
 * Validate and compile a user-supplied regex for bounded bucket scanning.
 * Rejects backreferences and nested quantifiers that can cause catastrophic
 * backtracking (ReDoS) on a single-threaded Worker event loop.
 */
export function compileSafeScanRegex(pattern: string): RegExp {
  if (typeof pattern !== "string" || pattern.length === 0) {
    throw new BucketAccessError(400, "Scan match pattern must not be empty");
  }
  if (pattern.length > MAX_MATCH_LENGTH) {
    throw new BucketAccessError(
      400,
      `Scan match pattern exceeds ${MAX_MATCH_LENGTH} characters`,
    );
  }
  // Reject backreferences (\1..\9, \k<name>) and lookarounds ((?=...), (?!...), (?<=...), (?<!...)).
  if (/(^|[^\\])(\\\\)*(\\[1-9]|\\k<)/.test(pattern)) {
    throw new BucketAccessError(
      400,
      "Backreferences are not allowed in scan match patterns",
    );
  }
  if (/(^|[^\\])(\\\\)*\(\?(?:<?[=!])/.test(pattern)) {
    throw new BucketAccessError(
      400,
      "Lookarounds are not allowed in scan match patterns",
    );
  }

  // Track group stack to detect nested quantifiers or quantified alternations (e.g. `(a+)+`, `(a?)+`, `(a|a)+`).
  const groupHasQuantifier: boolean[] = [];
  let inCharClass = false;
  let i = 0;
  while (i < pattern.length) {
    const ch = pattern[i]!;
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (inCharClass) {
      if (ch === "]") inCharClass = false;
      i++;
      continue;
    }
    if (ch === "[") {
      inCharClass = true;
      i++;
      continue;
    }
    if (ch === "(") {
      groupHasQuantifier.push(false);
      // Skip non-capturing/named group prefix `(?:` or `(?<name>` so `?` is not treated as a quantifier
      if (pattern[i + 1] === "?") {
        i += 2;
        continue;
      }
      i++;
      continue;
    }
    if (ch === ")") {
      const innerHadQuantifier = groupHasQuantifier.pop() ?? false;
      const next = pattern[i + 1];
      const groupQuantified =
        next === "+" || next === "*" || next === "?" || next === "{";
      if (innerHadQuantifier && groupQuantified) {
        throw new BucketAccessError(
          400,
          "Nested quantifiers or quantified alternations are not allowed in scan match patterns (ReDoS guard)",
        );
      }
      if (
        (innerHadQuantifier || groupQuantified) &&
        groupHasQuantifier.length > 0
      ) {
        groupHasQuantifier[groupHasQuantifier.length - 1] = true;
      }
      i++;
      continue;
    }
    if (ch === "+" || ch === "*" || ch === "?" || ch === "{" || ch === "|") {
      if (groupHasQuantifier.length > 0) {
        groupHasQuantifier[groupHasQuantifier.length - 1] = true;
      }
    }
    i++;
  }

  try {
    return new RegExp(pattern, "i");
  } catch (err) {
    throw new BucketAccessError(
      400,
      `Invalid scan regex: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

export function toObjectInfo(obj: BucketObjectLike): BucketObjectInfo {
  return {
    key: obj.key,
    size: obj.size,
    etag: obj.etag,
    uploaded:
      obj.uploaded instanceof Date
        ? obj.uploaded.toISOString()
        : String(obj.uploaded),
    contentType: obj.httpMetadata?.contentType ?? null,
    customMetadata: obj.customMetadata ? { ...obj.customMetadata } : {},
  };
}

export async function listBucketObjects(
  bucket: BucketLike,
  bucketName: string,
  options?: {
    prefix?: string;
    delimiter?: string;
    limit?: number;
    cursor?: string;
  },
): Promise<BucketListResult> {
  const prefix = options?.prefix ?? "";
  if (prefix.length > MAX_KEY_BYTES || /[\x00-\x1f\x7f]/.test(prefix)) {
    throw new BucketAccessError(400, "Invalid prefix");
  }
  const delimiter = options?.delimiter || undefined;
  const limit = Math.max(
    1,
    Math.min(
      MAX_LIST_LIMIT,
      Math.trunc(options?.limit ?? DEFAULT_LIST_LIMIT) || DEFAULT_LIST_LIMIT,
    ),
  );
  const page = await bucket.list({
    prefix: prefix || undefined,
    delimiter,
    limit,
    cursor: options?.cursor || undefined,
  });
  return {
    bucket: bucketName,
    prefix,
    delimiter: delimiter ?? null,
    objects: page.objects.map(toObjectInfo),
    prefixes: [...(page.delimitedPrefixes ?? [])],
    truncated: page.truncated,
    cursor: page.truncated && page.cursor ? page.cursor : null,
  };
}

export async function scanBucketObjects(
  bucket: BucketLike,
  bucketName: string,
  options: {
    match: string;
    prefix?: string;
    cursor?: string;
    limit?: number;
    maxPages?: number;
    maxScannedKeys?: number;
  },
): Promise<BucketScanResult> {
  const re = compileSafeScanRegex(options.match);
  const prefix = options.prefix ?? "";
  if (prefix.length > MAX_KEY_BYTES || /[\x00-\x1f\x7f]/.test(prefix)) {
    throw new BucketAccessError(400, "Invalid prefix");
  }
  const maxMatches = Math.max(
    1,
    Math.min(MAX_LIST_LIMIT, Math.trunc(options.limit ?? 200) || 200),
  );
  const maxPages = Math.max(
    1,
    Math.min(MAX_SCAN_PAGES, Math.trunc(options.maxPages ?? MAX_SCAN_PAGES)),
  );
  const maxScannedKeys = Math.max(
    1,
    Math.min(
      MAX_SCAN_KEYS,
      Math.trunc(options.maxScannedKeys ?? MAX_SCAN_KEYS),
    ),
  );

  const startedAt = Date.now();
  const matched: BucketObjectInfo[] = [];
  let scannedKeys = 0;
  let cursor = options.cursor || undefined;
  let truncated = false;

  for (let pageIdx = 0; pageIdx < maxPages; pageIdx++) {
    const remainingKeys = maxScannedKeys - scannedKeys;
    if (remainingKeys <= 0) {
      truncated = true;
      break;
    }
    const pageLimit = Math.min(1000, remainingKeys);
    const page = await bucket.list({
      prefix: prefix || undefined,
      limit: pageLimit,
      cursor,
    });
    for (const obj of page.objects) {
      scannedKeys++;
      if (re.test(obj.key) && matched.length < maxMatches) {
        matched.push(toObjectInfo(obj));
      }
    }
    cursor = page.truncated && page.cursor ? page.cursor : undefined;
    truncated = page.truncated;
    if (
      !page.truncated ||
      matched.length >= maxMatches ||
      Date.now() - startedAt >= MAX_SCAN_DURATION_MS
    ) {
      break;
    }
  }

  return {
    bucket: bucketName,
    prefix,
    match: options.match,
    objects: matched,
    scannedKeys,
    truncated: Boolean(truncated && cursor),
    cursor: truncated && cursor ? cursor : null,
  };
}

export async function headBucketObject(
  bucket: BucketLike,
  key: string,
): Promise<BucketObjectInfo | null> {
  const validKey = validateBucketKey(key, "read");
  const obj = await bucket.head(validKey);
  return obj ? toObjectInfo(obj) : null;
}

function streamWithFixedLength(
  source: ReadableStream,
  expectedBytes: number,
): ReadableStream {
  const FixedCtor = (
    globalThis as unknown as {
      FixedLengthStream?: new (expectedLength: number) => TransformStream;
    }
  ).FixedLengthStream;
  if (typeof FixedCtor === "function") {
    const fixed = new FixedCtor(expectedBytes);
    void source.pipeTo(fixed.writable).catch(() => {});
    return fixed.readable;
  }
  return source;
}

export async function copyBucketObject(
  bucket: BucketLike,
  bucketName: string,
  options: {
    from: string;
    to: string;
    overwrite?: boolean;
    /** Optional pre-fetched source metadata to avoid a duplicate HEAD RTT. */
    srcHead?: BucketObjectLike;
  },
): Promise<BucketCopyResult> {
  const fromKey = validateBucketKey(options.from, "read");
  const toKey = validateBucketKey(options.to, "write");
  if (canonicalizeKeyForCompare(fromKey) === canonicalizeKeyForCompare(toKey)) {
    throw new BucketAccessError(
      400,
      "Source and destination keys must be different",
    );
  }
  const overwrite = options.overwrite === true;

  if (!overwrite) {
    const existing = await bucket.head(toKey);
    if (existing) {
      throw new BucketAccessError(
        409,
        `Destination key already exists: ${toKey} (pass --overwrite to replace)`,
      );
    }
  }

  // Prefer native server-side S3 copy on RemoteR2Bucket (zero Tailscale bandwidth).
  if (typeof bucket.copy === "function") {
    const srcHead = options.srcHead ?? (await bucket.head(fromKey));
    if (!srcHead) {
      throw new BucketAccessError(404, `Source key not found: ${fromKey}`);
    }
    const copied = await bucket.copy(fromKey, toKey, { overwrite });
    if (!copied) {
      throw new BucketAccessError(
        409,
        `Destination key already exists: ${toKey}`,
      );
    }
    return {
      bucket: bucketName,
      from: fromKey,
      to: toKey,
      size: copied.size,
      etag: copied.etag,
      contentType: copied.httpMetadata?.contentType ?? null,
    };
  }

  const src = await bucket.get(fromKey);
  if (!src) {
    throw new BucketAccessError(404, `Source key not found: ${fromKey}`);
  }
  const stream = streamWithFixedLength(src.body, src.size);
  const putRes = await bucket.put(toKey, stream, {
    httpMetadata: src.httpMetadata,
    customMetadata: src.customMetadata,
    ...(!overwrite ? { onlyIf: { etagDoesNotMatch: "*" } } : {}),
  });
  if (putRes === null) {
    throw new BucketAccessError(
      409,
      `Destination key already exists: ${toKey}`,
    );
  }
  const dst = await bucket.head(toKey);
  if (!dst || dst.size !== src.size) {
    throw new BucketAccessError(
      500,
      `Copy verification failed for ${toKey} (expected ${src.size} bytes, got ${dst?.size ?? "missing"})`,
    );
  }
  return {
    bucket: bucketName,
    from: fromKey,
    to: toKey,
    size: dst.size,
    etag: dst.etag,
    contentType: dst.httpMetadata?.contentType ?? null,
  };
}

export async function moveBucketObject(
  bucket: BucketLike,
  bucketName: string,
  options: {
    from: string;
    to: string;
    overwrite?: boolean;
    srcHead?: BucketObjectLike;
  },
): Promise<BucketMoveResult> {
  const copied = await copyBucketObject(bucket, bucketName, options);
  await bucket.delete(copied.from);
  return { ...copied, moved: true };
}

export async function deleteBucketObjects(
  bucket: BucketLike,
  bucketName: string,
  keys: readonly string[],
): Promise<BucketDeleteResult> {
  if (!Array.isArray(keys) || keys.length === 0) {
    throw new BucketAccessError(400, "At least one object key is required");
  }
  if (keys.length > MAX_DELETE_KEYS) {
    throw new BucketAccessError(
      400,
      `Too many keys in one delete call (max ${MAX_DELETE_KEYS})`,
    );
  }
  const validated = keys.map((k) => validateBucketKey(k, "read"));
  await bucket.delete(validated.length === 1 ? validated[0]! : validated);
  return { bucket: bucketName, deleted: validated };
}

export function buildSandboxedObjectHeaders(
  key: string,
  obj: BucketObjectLike,
  options?: { inline?: boolean },
): Headers {
  const headers = new Headers();
  const rawType = (obj.httpMetadata?.contentType ?? "application/octet-stream")
    .split(";")[0]!
    .trim()
    .toLowerCase();
  const rawLeaf = key.split("/").pop() || "object";
  const asciiFilename = rawLeaf.replace(/[^\x20-\x7e]|["\\]/g, "_") || "object";
  const hasNonAscii = /[^\x20-\x7e]/.test(rawLeaf);
  const canInline =
    options?.inline === true && PASSIVE_INLINE_MIME_TYPES.has(rawType);

  headers.set("Content-Length", String(obj.size));
  headers.set("ETag", obj.etag);
  headers.set("Cross-Origin-Resource-Policy", "same-origin");
  applySandboxedAssetHeaders(headers, {
    contentType: obj.httpMetadata?.contentType ?? "application/octet-stream",
    filename: rawLeaf,
    cacheControl: "private, no-store",
  });
  const encodedRfc8187 = encodeURIComponent(rawLeaf).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  const baseDisp = new ContentDisposition({
    type: canInline ? "inline" : "attachment",
    filename: asciiFilename,
  }).toString();
  headers.set(
    "Content-Disposition",
    hasNonAscii ? `${baseDisp}; filename*=UTF-8''${encodedRfc8187}` : baseDisp,
  );
  // Ensure strict sandbox CSP is always present on operator bucket downloads/previews.
  headers.set("Content-Security-Policy", "default-src 'none'; sandbox");
  headers.set("X-Content-Type-Options", "nosniff");
  return headers;
}
