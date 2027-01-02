/**
 * R2Bucket-compatible adapter backed by a remote S3-compatible endpoint
 * (e.g. VersityGW or MinIO running over a private network),
 * with optional local read-through caching via Cloudflare's `Cache` API (`caches.default`).
 */

import { ContentRange } from "remix/headers/content-range";
import { IfMatch } from "remix/headers/if-match";
import { IfNoneMatch } from "remix/headers/if-none-match";
import { Range } from "remix/headers/range";
import { AwsClient } from "./aws4fetch.ts";
import { encodeRfc3986Segment } from "./storage-keys.ts";

const DEFAULT_REGION = "us-east-1";
const DEFAULT_MAX_CACHE_BYTES = 8 * 1024 * 1024; // 8 MiB per object
const DEFAULT_MULTIPART_PART_BYTES = 5 * 1024 * 1024; // 5 MiB (S3 minimum part size)
const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_TTFB_TIMEOUT_MS = 15_000;
const DELETE_CONCURRENCY = 8;
const CACHE_ORIGIN = "https://remote-r2.internal";

export interface RemoteCache {
  match(request: RequestInfo | URL): Promise<Response | undefined>;
  put(request: RequestInfo | URL, response: Response): Promise<void>;
  delete(request: RequestInfo | URL): Promise<boolean>;
}

export interface RemoteR2HTTPMetadata {
  contentType?: string;
  contentLanguage?: string;
  contentDisposition?: string;
  contentEncoding?: string;
  cacheControl?: string;
  cacheExpiry?: Date;
}

export type RemoteR2Range =
  | { offset: number; length?: number }
  | { offset?: number; length: number }
  | { suffix: number };

export interface RemoteR2Conditional {
  etagMatches?: string;
  etagDoesNotMatch?: string;
  uploadedBefore?: Date;
  uploadedAfter?: Date;
}

export interface RemoteR2GetOptions {
  onlyIf?: RemoteR2Conditional | Headers;
  range?: RemoteR2Range | Headers;
}

export interface RemoteR2PutOptions {
  httpMetadata?: RemoteR2HTTPMetadata | Headers;
  customMetadata?: Record<string, string>;
  onlyIf?: RemoteR2Conditional | Headers;
}

export interface RemoteR2ListOptions {
  limit?: number;
  prefix?: string;
  cursor?: string;
  delimiter?: string;
}

export interface RemoteR2Object {
  readonly key: string;
  readonly version: string;
  readonly size: number;
  readonly etag: string;
  readonly httpEtag: string;
  readonly checksums: { toJSON(): Record<string, string> };
  readonly uploaded: Date;
  readonly httpMetadata?: RemoteR2HTTPMetadata;
  readonly customMetadata?: Record<string, string>;
  readonly range?: RemoteR2Range;
  readonly storageClass: string;
  writeHttpMetadata(headers: Headers): void;
}

export interface RemoteR2ObjectBody extends RemoteR2Object {
  readonly body: ReadableStream<Uint8Array>;
  readonly bodyUsed: boolean;
  arrayBuffer(): Promise<ArrayBuffer>;
  bytes(): Promise<Uint8Array>;
  text(): Promise<string>;
  json<T>(): Promise<T>;
  blob(): Promise<Blob>;
}

export type RemoteR2Objects = {
  objects: RemoteR2Object[];
  delimitedPrefixes: string[];
} & (
  | { truncated: true; cursor: string }
  | { truncated: false; cursor?: never }
);

export interface RemoteR2Bucket {
  head(key: string): Promise<RemoteR2Object | null>;
  get(key: string): Promise<RemoteR2ObjectBody | null>;
  get(
    key: string,
    options: RemoteR2GetOptions & { onlyIf: RemoteR2Conditional | Headers },
  ): Promise<RemoteR2ObjectBody | RemoteR2Object | null>;
  get(
    key: string,
    options?: RemoteR2GetOptions,
  ): Promise<RemoteR2ObjectBody | null>;
  put(
    key: string,
    value:
      | ReadableStream
      | ArrayBuffer
      | ArrayBufferView
      | string
      | null
      | Blob,
    options?: RemoteR2PutOptions,
  ): Promise<RemoteR2Object | null>;
  delete(keys: string | string[]): Promise<void>;
  list(options?: RemoteR2ListOptions): Promise<RemoteR2Objects>;
  copy?(
    fromKey: string,
    toKey: string,
    options?: { overwrite?: boolean },
  ): Promise<RemoteR2Object | null>;
  createMultipartUpload(key: string, options?: unknown): Promise<never>;
  resumeMultipartUpload(key: string, uploadId: string): never;
}

export interface RemoteR2Options {
  /** Base S3 endpoint URL, e.g. `http://100.123.66.70:3900`. */
  endpoint: string;
  /** Target bucket name on the S3 server, e.g. `media-archive`. */
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  region?: string;
  /** Optional Cloudflare Cache instance (e.g. `caches.default`) for local NVMe read-through caching. */
  cache?: RemoteCache;
  /** Optional `ctx.waitUntil` hook so cache fills and evictions don't block responses. */
  waitUntil?: (promise: Promise<unknown>) => void;
  /** Max object size (bytes) eligible for local read-through cache (default 8 MiB). */
  maxCacheBytes?: number;
  /** Part size in bytes for streaming S3 multipart uploads (default 5 MiB). */
  multipartPartSizeBytes?: number;
  /** Request timeout in ms for metadata/small requests (default 30s). */
  timeoutMs?: number;
  /** Injectable fetch for unit testing. */
  fetchFn?: typeof fetch;
}

/** RFC 3986 URI encoding for a single path segment. */
function awsEncodeSegment(str: string): string {
  return encodeURIComponent(str).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function encodeBucketPath(bucket: string): string {
  const trimmed = bucket.trim();
  if (
    !trimmed ||
    trimmed === "." ||
    trimmed === ".." ||
    trimmed.includes("/")
  ) {
    throw new Error(`RemoteR2: invalid bucket name: ${bucket}`);
  }
  return `/${awsEncodeSegment(trimmed)}`;
}

function encodeObjectPath(bucket: string, key: string): string {
  const bucketPath = encodeBucketPath(bucket);
  const cleanKey = key.replace(/^\/+/, "");
  if (!cleanKey) {
    throw new Error("RemoteR2: object key must not be empty");
  }
  const segments = cleanKey.split("/");
  const encodedSegments: string[] = [];
  for (const seg of segments) {
    if (seg === "." || seg === "..") {
      throw new Error(
        `RemoteR2: invalid path traversal segment in key: ${key}`,
      );
    }
    encodedSegments.push(awsEncodeSegment(seg));
  }
  return `${bucketPath}/${encodedSegments.join("/")}`;
}

async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return [];
  const results = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from(
    { length: Math.min(limit, items.length) },
    async () => {
      while (next < items.length) {
        const idx = next++;
        results[idx] = await worker(items[idx]!);
      }
    },
  );
  await Promise.all(workers);
  return results;
}

function parseHttpMetadata(headers: Headers): RemoteR2HTTPMetadata {
  const meta: RemoteR2HTTPMetadata = {};
  const contentType = headers.get("content-type");
  if (contentType) meta.contentType = contentType;
  const contentLanguage = headers.get("content-language");
  if (contentLanguage) meta.contentLanguage = contentLanguage;
  const contentDisposition = headers.get("content-disposition");
  if (contentDisposition) meta.contentDisposition = contentDisposition;
  const contentEncoding = headers.get("content-encoding");
  if (contentEncoding) meta.contentEncoding = contentEncoding;
  const cacheControl = headers.get("cache-control");
  if (cacheControl) meta.cacheControl = cacheControl;
  const cacheExpiry = headers.get("expires");
  if (cacheExpiry) {
    const parsed = new Date(cacheExpiry);
    if (!Number.isNaN(parsed.getTime())) meta.cacheExpiry = parsed;
  }
  return meta;
}

function parseCustomMetadata(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (lower.startsWith("x-amz-meta-")) {
      out[lower.slice("x-amz-meta-".length)] = value;
    }
  });
  return out;
}

function applyHttpMetadataToHeaders(
  httpMetadata: RemoteR2HTTPMetadata | Headers | undefined,
  target: Headers,
): void {
  if (!httpMetadata) return;
  if (httpMetadata instanceof Headers) {
    for (const h of [
      "content-type",
      "content-language",
      "content-disposition",
      "content-encoding",
      "cache-control",
      "expires",
    ]) {
      const val = httpMetadata.get(h);
      if (val) target.set(h, val);
    }
    return;
  }
  if (httpMetadata.contentType)
    target.set("content-type", httpMetadata.contentType);
  if (httpMetadata.contentLanguage)
    target.set("content-language", httpMetadata.contentLanguage);
  if (httpMetadata.contentDisposition)
    target.set("content-disposition", httpMetadata.contentDisposition);
  if (httpMetadata.contentEncoding)
    target.set("content-encoding", httpMetadata.contentEncoding);
  if (httpMetadata.cacheControl)
    target.set("cache-control", httpMetadata.cacheControl);
  if (httpMetadata.cacheExpiry)
    target.set("expires", httpMetadata.cacheExpiry.toUTCString());
}

function stripQuotes(etag: string | null): string {
  if (!etag) return "";
  return etag.replace(/^W\//, "").replace(/^"|"$/g, "");
}

function buildRangeHeader(
  range: RemoteR2Range | Headers | undefined,
): string | null {
  if (!range) return null;
  if (range instanceof Headers) {
    const raw = range.get("range");
    if (!raw) return null;
    const parsed = Range.from(raw);
    return parsed.toString() || raw;
  }
  if ("suffix" in range && typeof range.suffix === "number") {
    return new Range({
      unit: "bytes",
      ranges: [{ end: range.suffix }],
    }).toString();
  }
  const offset = "offset" in range ? range.offset : undefined;
  const length = "length" in range ? range.length : undefined;
  if (typeof offset === "number" && typeof length === "number") {
    return new Range({
      unit: "bytes",
      ranges: [{ start: offset, end: offset + length - 1 }],
    }).toString();
  }
  if (typeof offset === "number") {
    return new Range({
      unit: "bytes",
      ranges: [{ start: offset }],
    }).toString();
  }
  if (typeof length === "number") {
    return new Range({
      unit: "bytes",
      ranges: [{ start: 0, end: length - 1 }],
    }).toString();
  }
  return null;
}

function parseContentRange(
  header: string | null,
): { offset: number; length: number; totalSize: number | null } | undefined {
  if (!header) return undefined;
  const parsed = ContentRange.from(header.trim());
  if (
    parsed.unit.toLowerCase() !== "bytes" ||
    parsed.start === null ||
    parsed.end === null ||
    parsed.end < parsed.start
  ) {
    return undefined;
  }
  return {
    offset: parsed.start,
    length: parsed.end - parsed.start + 1,
    totalSize: typeof parsed.size === "number" ? parsed.size : null,
  };
}

function buildR2Object(key: string, headers: Headers): RemoteR2Object {
  const etag = stripQuotes(headers.get("etag"));
  const parsedRange = parseContentRange(headers.get("content-range"));
  // Match Cloudflare workerd R2Object.size: ALWAYS total object size even on 206 ranged reads!
  const size =
    parsedRange?.totalSize ?? (Number(headers.get("content-length") ?? "0") || 0);
  const lastMod = headers.get("last-modified");
  const uploaded = lastMod ? new Date(lastMod) : new Date();
  const httpMetadata = parseHttpMetadata(headers);
  const customMetadata = parseCustomMetadata(headers);
  const range = parsedRange
    ? { offset: parsedRange.offset, length: parsedRange.length }
    : undefined;

  const obj: RemoteR2Object = {
    key,
    version: headers.get("x-amz-version-id") ?? etag,
    size,
    etag,
    httpEtag: etag ? `"${etag}"` : "",
    checksums: { toJSON: () => ({}) },
    uploaded: Number.isNaN(uploaded.getTime()) ? new Date() : uploaded,
    httpMetadata,
    customMetadata,
    range,
    storageClass: "Standard",
    writeHttpMetadata(target: Headers) {
      applyHttpMetadataToHeaders(httpMetadata, target);
    },
  };
  return obj;
}

function buildR2ObjectBody(
  key: string,
  response: Response,
): RemoteR2ObjectBody {
  const base = buildR2Object(key, response.headers);
  let consumed = false;
  const body =
    response.body ??
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.close();
      },
    });

  return {
    ...base,
    body,
    get bodyUsed() {
      return consumed || response.bodyUsed;
    },
    async arrayBuffer() {
      consumed = true;
      return response.arrayBuffer();
    },
    async bytes() {
      consumed = true;
      return new Uint8Array(await response.arrayBuffer());
    },
    async text() {
      consumed = true;
      return response.text();
    },
    async json<T>() {
      consumed = true;
      return response.json() as Promise<T>;
    },
    async blob() {
      consumed = true;
      return response.blob();
    },
  };
}

function decodeXmlEntities(raw: string): string {
  if (!raw.includes("&")) return raw;
  return raw.replace(
    /&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g,
    (m, ent: string) => {
      if (ent === "amp") return "&";
      if (ent === "lt") return "<";
      if (ent === "gt") return ">";
      if (ent === "quot") return '"';
      if (ent === "apos") return "'";
      if (ent.startsWith("#x")) {
        const cp = Number.parseInt(ent.slice(2), 16);
        return Number.isFinite(cp) ? String.fromCodePoint(cp) : m;
      }
      if (ent.startsWith("#")) {
        const cp = Number.parseInt(ent.slice(1), 10);
        return Number.isFinite(cp) ? String.fromCodePoint(cp) : m;
      }
      return m;
    },
  );
}

function extractXmlTag(block: string, tag: string): string | undefined {
  const open = `<${tag}>`;
  const start = block.indexOf(open);
  if (start === -1) return undefined;
  const contentStart = start + open.length;
  const end = block.indexOf(`</${tag}>`, contentStart);
  if (end === -1) return undefined;
  return decodeXmlEntities(block.slice(contentStart, end));
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

async function sha256Hex(content: string | Uint8Array): Promise<string> {
  const bytes =
    typeof content === "string"
      ? new TextEncoder().encode(content)
      : new Uint8Array(content.buffer, content.byteOffset, content.byteLength);
  const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

function toUint8Array(chunk: unknown): Uint8Array {
  if (chunk instanceof Uint8Array) return chunk;
  if (ArrayBuffer.isView(chunk)) {
    return new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength);
  }
  if (chunk instanceof ArrayBuffer) return new Uint8Array(chunk);
  if (typeof chunk === "string") return new TextEncoder().encode(chunk);
  throw new TypeError("RemoteR2: unsupported ReadableStream chunk type");
}

/**
 * Lazily splits a stream into parts of `partSize` bytes, avoiding eager 5 MiB
 * allocation on small streams and returning single chunks zero-copy when possible.
 */
async function* readStreamParts(
  stream: ReadableStream,
  partSize: number,
): AsyncGenerator<Uint8Array, void, void> {
  const reader = stream.getReader();
  const queue: Uint8Array[] = [];
  let queuedBytes = 0;
  let done = false;

  const drainExact = (targetLen: number): Uint8Array => {
    if (queue.length === 1 && queue[0]!.byteLength === targetLen) {
      queuedBytes = 0;
      return queue.pop()!;
    }
    const out = new Uint8Array(targetLen);
    let offset = 0;
    while (offset < targetLen && queue.length > 0) {
      const head = queue[0]!;
      const take = Math.min(head.byteLength, targetLen - offset);
      out.set(head.subarray(0, take), offset);
      offset += take;
      queuedBytes -= take;
      if (take === head.byteLength) {
        queue.shift();
      } else {
        queue[0] = head.subarray(take);
      }
    }
    return out;
  };

  try {
    while (true) {
      const result = await reader.read();
      if (result.done) {
        done = true;
        break;
      }
      const chunk = toUint8Array(result.value);
      if (chunk.byteLength === 0) continue;
      queue.push(chunk);
      queuedBytes += chunk.byteLength;
      while (queuedBytes >= partSize) {
        yield drainExact(partSize);
      }
    }
    if (queuedBytes > 0) {
      yield drainExact(queuedBytes);
    }
  } finally {
    if (!done) {
      await reader.cancel().catch(() => {});
    }
  }
}

function decodeS3UrlValue(raw: string): string {
  try {
    return decodeURIComponent(raw.replace(/\+/g, " "));
  } catch {
    return raw;
  }
}

function parseListV2Xml(xml: string): RemoteR2Objects {
  const isUrlEncoded = extractXmlTag(xml, "EncodingType") === "url";
  const decodeValue = (raw: string) =>
    isUrlEncoded ? decodeS3UrlValue(raw) : raw;

  const objects: RemoteR2Object[] = [];
  const contentsRe = /<Contents>([\s\S]*?)<\/Contents>/g;
  let match: RegExpExecArray | null;
  while ((match = contentsRe.exec(xml)) !== null) {
    const block = match[1]!;
    const rawKey = extractXmlTag(block, "Key");
    if (!rawKey) continue;
    const key = decodeValue(rawKey);
    const size = Number(extractXmlTag(block, "Size") ?? "0") || 0;
    const etag = stripQuotes(extractXmlTag(block, "ETag") ?? "");
    const lastModified = extractXmlTag(block, "LastModified");
    const uploaded = lastModified ? new Date(lastModified) : new Date();
    objects.push({
      key,
      version: etag,
      size,
      etag,
      httpEtag: etag ? `"${etag}"` : "",
      checksums: { toJSON: () => ({}) },
      uploaded: Number.isNaN(uploaded.getTime()) ? new Date() : uploaded,
      httpMetadata: {},
      customMetadata: {},
      storageClass: "Standard",
      writeHttpMetadata() {},
    });
  }

  const delimitedPrefixes: string[] = [];
  const commonPrefixesRe = /<CommonPrefixes>([\s\S]*?)<\/CommonPrefixes>/g;
  while ((match = commonPrefixesRe.exec(xml)) !== null) {
    const block = match[1]!;
    let pPos = 0;
    while (true) {
      const pStart = block.indexOf("<Prefix>", pPos);
      if (pStart === -1) break;
      const pEnd = block.indexOf("</Prefix>", pStart + 8);
      if (pEnd === -1) break;
      delimitedPrefixes.push(
        decodeValue(decodeXmlEntities(block.slice(pStart + 8, pEnd))),
      );
      pPos = pEnd + 9;
    }
  }

  const truncated = extractXmlTag(xml, "IsTruncated") === "true";
  const cursor = extractXmlTag(xml, "NextContinuationToken");

  if (truncated && cursor) {
    return { objects, truncated: true, cursor, delimitedPrefixes };
  }
  return { objects, truncated: false, delimitedPrefixes };
}

async function assertNotNoSuchBucket(
  res: Response,
  op: string,
  bucket: string,
  key: string,
): Promise<void> {
  const headerCode = res.headers.get("x-amz-error-code");
  if (headerCode === "NoSuchBucket") {
    await res.body?.cancel();
    throw new Error(`RemoteR2 ${op} ${bucket}/${key} failed: 404 NoSuchBucket`);
  }
  const text = await res.text().catch(() => "");
  const bodyCode = extractXmlTag(text, "Code");
  if (bodyCode === "NoSuchBucket") {
    throw new Error(`RemoteR2 ${op} ${bucket}/${key} failed: 404 NoSuchBucket`);
  }
}

function cacheRequestFor(
  endpointHost: string,
  bucket: string,
  key: string,
): Request {
  return new Request(
    `${CACHE_ORIGIN}/${awsEncodeSegment(endpointHost)}${encodeObjectPath(bucket, key)}`,
    {
      method: "GET",
    },
  );
}

/**
 * Create an `R2Bucket`-compatible client backed by a remote S3-compatible server
 * (such as VersityGW over Tailscale) with local read-through caching.
 */
export function createRemoteR2Bucket(options: RemoteR2Options): RemoteR2Bucket {
  const baseEndpoint = options.endpoint.replace(/\/+$/, "");
  const endpointHost = new URL(baseEndpoint).host;
  const bucketPath = encodeBucketPath(options.bucket);
  const region = options.region ?? DEFAULT_REGION;
  const maxCacheBytes = options.maxCacheBytes ?? DEFAULT_MAX_CACHE_BYTES;
  const multipartPartSizeBytes =
    options.multipartPartSizeBytes ?? DEFAULT_MULTIPART_PART_BYTES;
  if (
    !Number.isInteger(multipartPartSizeBytes) ||
    multipartPartSizeBytes <= 0
  ) {
    throw new RangeError(
      `RemoteR2: multipartPartSizeBytes must be a positive integer, got ${multipartPartSizeBytes}`,
    );
  }
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const ttfbTimeoutMs = Math.min(timeoutMs, DEFAULT_TTFB_TIMEOUT_MS);
  const fetchFn = options.fetchFn ?? fetch;
  const waitUntil =
    options.waitUntil ??
    ((p: Promise<unknown>) => {
      void p.catch(() => {});
    });

  const aws = new AwsClient({
    accessKeyId: options.accessKeyId,
    secretAccessKey: options.secretAccessKey,
    region,
    service: "s3",
  });

  async function s3FetchPath(
    method: string,
    path: string,
    init?: {
      query?: Record<string, string | undefined>;
      headers?: Headers;
      body?: BodyInit | null;
      ttfbTimeout?: boolean;
    },
  ): Promise<Response> {
    const url = new URL(`${baseEndpoint}${path}`);
    if (init?.query) {
      for (const [k, v] of Object.entries(init.query)) {
        if (v !== undefined) url.searchParams.set(k, v);
      }
    }
    const headers = new Headers(init?.headers);
    const signed = await aws.sign(url.toString(), {
      method,
      headers,
    });

    const reqInit: RequestInit & { duplex?: "half" } = {
      method: signed.method,
      headers: signed.headers,
      body: init?.body ?? undefined,
    };
    if (init?.body instanceof ReadableStream) {
      reqInit.duplex = "half";
    }

    let ttfbTimer: ReturnType<typeof setTimeout> | undefined;
    if (init?.ttfbTimeout) {
      const controller = new AbortController();
      ttfbTimer = setTimeout(
        () => controller.abort(new Error("RemoteR2 TTFB timeout")),
        ttfbTimeoutMs,
      );
      reqInit.signal = controller.signal;
    } else if (typeof AbortSignal.timeout === "function") {
      reqInit.signal = AbortSignal.timeout(timeoutMs);
    }

    try {
      const res = await fetchFn(signed.url, reqInit);
      if (ttfbTimer !== undefined) clearTimeout(ttfbTimer);
      return res;
    } catch (err) {
      if (ttfbTimer !== undefined) clearTimeout(ttfbTimer);
      throw err;
    }
  }

  async function s3FetchObject(
    method: string,
    key: string,
    init?: {
      query?: Record<string, string | undefined>;
      headers?: Headers;
      body?: BodyInit | null;
      ttfbTimeout?: boolean;
    },
  ): Promise<Response> {
    const path = encodeObjectPath(options.bucket, key);
    const checkUrl = new URL(`${baseEndpoint}${path}`);
    if (!checkUrl.pathname.startsWith(`${bucketPath}/`)) {
      throw new Error(`RemoteR2: key escapes bucket boundary: ${key}`);
    }
    return s3FetchPath(method, path, init);
  }

  async function s3FetchBucket(
    method: string,
    init?: {
      query?: Record<string, string | undefined>;
      headers?: Headers;
      body?: BodyInit | null;
      ttfbTimeout?: boolean;
    },
  ): Promise<Response> {
    return s3FetchPath(method, bucketPath, init);
  }

  function evictCache(key: string): void {
    if (!options.cache) return;
    waitUntil(
      options.cache
        .delete(cacheRequestFor(endpointHost, options.bucket, key))
        .catch(() => {}),
    );
  }

  async function evictCacheNow(key: string): Promise<void> {
    if (!options.cache) return;
    await options.cache
      .delete(cacheRequestFor(endpointHost, options.bucket, key))
      .catch(() => {});
  }

  async function head(key: string): Promise<RemoteR2Object | null> {
    encodeObjectPath(options.bucket, key);
    if (options.cache) {
      const cached = await options.cache.match(
        cacheRequestFor(endpointHost, options.bucket, key),
      );
      if (cached) {
        await cached.body?.cancel();
        return buildR2Object(key, cached.headers);
      }
    }
    const res = await s3FetchObject("HEAD", key);
    if (res.status === 404) {
      await assertNotNoSuchBucket(res, "HEAD", options.bucket, key);
      return null;
    }
    if (!res.ok) {
      throw new Error(
        `RemoteR2 HEAD ${options.bucket}/${key} failed: ${res.status}`,
      );
    }
    return buildR2Object(key, res.headers);
  }

  async function get(
    key: string,
    getOptions?: RemoteR2GetOptions,
  ): Promise<RemoteR2ObjectBody | RemoteR2Object | null> {
    encodeObjectPath(options.bucket, key);
    const hasConditional = Boolean(getOptions?.onlyIf);
    const rangeHeader = buildRangeHeader(getOptions?.range);
    const cacheable = Boolean(options.cache) && !hasConditional && !rangeHeader;

    if (cacheable && options.cache) {
      const cached = await options.cache.match(
        cacheRequestFor(endpointHost, options.bucket, key),
      );
      if (cached) {
        return buildR2ObjectBody(key, cached);
      }
    }

    const headers = new Headers();
    if (rangeHeader) headers.set("range", rangeHeader);
    if (getOptions?.onlyIf) {
      if (getOptions.onlyIf instanceof Headers) {
        const ifMatchRaw = getOptions.onlyIf.get("if-match");
        if (ifMatchRaw) {
          const formatted = IfMatch.from(ifMatchRaw).toString();
          if (formatted) headers.set("if-match", formatted);
        }
        const ifNoneMatchRaw = getOptions.onlyIf.get("if-none-match");
        if (ifNoneMatchRaw) {
          const formatted = IfNoneMatch.from(ifNoneMatchRaw).toString();
          if (formatted) headers.set("if-none-match", formatted);
        }
        for (const h of ["if-modified-since", "if-unmodified-since"]) {
          const val = getOptions.onlyIf.get(h);
          if (val) headers.set(h, val);
        }
      } else {
        if (getOptions.onlyIf.etagMatches) {
          const formatted = IfMatch.from(
            getOptions.onlyIf.etagMatches,
          ).toString();
          if (formatted) headers.set("if-match", formatted);
        }
        if (getOptions.onlyIf.etagDoesNotMatch) {
          const formatted = IfNoneMatch.from(
            getOptions.onlyIf.etagDoesNotMatch,
          ).toString();
          if (formatted) headers.set("if-none-match", formatted);
        }
        if (getOptions.onlyIf.uploadedAfter)
          headers.set(
            "if-modified-since",
            getOptions.onlyIf.uploadedAfter.toUTCString(),
          );
        if (getOptions.onlyIf.uploadedBefore)
          headers.set(
            "if-unmodified-since",
            getOptions.onlyIf.uploadedBefore.toUTCString(),
          );
      }
    }

    // Use a connect/header TTFB timeout cleared once headers arrive so large streams aren't cut off.
    const res = await s3FetchObject("GET", key, { headers, ttfbTimeout: true });
    if (res.status === 404) {
      await assertNotNoSuchBucket(res, "GET", options.bucket, key);
      return null;
    }
    if (res.status === 304 || res.status === 412) {
      await res.body?.cancel();
      return buildR2Object(key, res.headers);
    }
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(
        `RemoteR2 GET ${options.bucket}/${key} failed: ${res.status} ${text.slice(0, 200)}`,
      );
    }

    if (cacheable && options.cache && res.status === 200) {
      const contentLength = Number(res.headers.get("content-length") ?? "0");
      if (contentLength > 0 && contentLength <= maxCacheBytes) {
        const forCache = res.clone();
        const cacheHeaders = new Headers(forCache.headers);
        if (!cacheHeaders.has("cache-control")) {
          cacheHeaders.set("cache-control", "public, max-age=86400");
        }
        waitUntil(
          options.cache
            .put(
              cacheRequestFor(endpointHost, options.bucket, key),
              new Response(forCache.body, {
                status: 200,
                headers: cacheHeaders,
              }),
            )
            .catch(() => {}),
        );
      }
    }

    return buildR2ObjectBody(key, res);
  }

  async function createS3MultipartUpload(
    key: string,
    headers: Headers,
  ): Promise<string> {
    const res = await s3FetchObject("POST", key, {
      query: { uploads: "" },
      headers,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(
        `RemoteR2 CreateMultipartUpload ${options.bucket}/${key} failed: ${res.status} ${text.slice(0, 200)}`,
      );
    }
    const xml = await res.text();
    const uploadId = extractXmlTag(xml, "UploadId");
    if (!uploadId) {
      throw new Error(
        `RemoteR2 CreateMultipartUpload ${options.bucket}/${key} failed: missing UploadId`,
      );
    }
    return uploadId;
  }

  async function uploadS3Part(
    key: string,
    uploadId: string,
    partNumber: number,
    partBody: Uint8Array,
  ): Promise<string> {
    const body = partBody.buffer.slice(
      partBody.byteOffset,
      partBody.byteOffset + partBody.byteLength,
    ) as ArrayBuffer;
    const res = await s3FetchObject("PUT", key, {
      query: { partNumber: String(partNumber), uploadId },
      body,
      ttfbTimeout: true,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(
        `RemoteR2 UploadPart ${partNumber} ${options.bucket}/${key} failed: ${res.status} ${text.slice(0, 200)}`,
      );
    }
    await res.body?.cancel();
    const etag = res.headers.get("etag");
    if (!etag) {
      throw new Error(
        `RemoteR2 UploadPart ${partNumber} ${options.bucket}/${key} failed: missing ETag`,
      );
    }
    return etag;
  }

  async function completeS3MultipartUpload(
    key: string,
    uploadId: string,
    etags: string[],
  ): Promise<{ etag: string; headers: Headers }> {
    const xmlBody = [
      "<CompleteMultipartUpload>",
      ...etags.map(
        (etag, index) =>
          `<Part><PartNumber>${index + 1}</PartNumber><ETag>${escapeXml(etag)}</ETag></Part>`,
      ),
      "</CompleteMultipartUpload>",
    ].join("");
    const headers = new Headers({
      "content-type": "application/xml",
      "x-amz-content-sha256": await sha256Hex(xmlBody),
    });
    const res = await s3FetchObject("POST", key, {
      query: { uploadId },
      headers,
      body: xmlBody,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(
        `RemoteR2 CompleteMultipartUpload ${options.bucket}/${key} failed: ${res.status} ${text.slice(0, 200)}`,
      );
    }
    const xml = await res.text();
    if (xml.includes("<Error>")) {
      const msg =
        extractXmlTag(xml, "Message") ??
        extractXmlTag(xml, "Code") ??
        "unknown error";
      throw new Error(
        `RemoteR2 CompleteMultipartUpload ${options.bucket}/${key} failed: ${msg}`,
      );
    }
    const etag = extractXmlTag(xml, "ETag") ?? res.headers.get("etag") ?? "";
    return { etag, headers: res.headers };
  }

  async function abortS3MultipartUpload(
    key: string,
    uploadId: string,
  ): Promise<void> {
    try {
      const res = await s3FetchObject("DELETE", key, {
        query: { uploadId },
      });
      await res.body?.cancel();
    } catch {
      // Best-effort abort; preserve the original error.
    }
  }

  async function putSingle(
    key: string,
    headers: Headers,
    body: BodyInit | null,
    knownByteLength?: number,
  ): Promise<RemoteR2Object | null> {
    const res = await s3FetchObject("PUT", key, {
      headers,
      body,
      ttfbTimeout: true,
    });
    if (res.status === 412) {
      await res.body?.cancel();
      return null;
    }
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(
        `RemoteR2 PUT ${options.bucket}/${key} failed: ${res.status} ${text.slice(0, 200)}`,
      );
    }
    await res.body?.cancel();
    evictCache(key);

    const resHeaders = new Headers(res.headers);
    if (!resHeaders.has("content-type") && headers.has("content-type")) {
      resHeaders.set("content-type", headers.get("content-type")!);
    }
    const byteLength =
      knownByteLength ??
      (body === null
        ? 0
        : typeof body === "string"
          ? new TextEncoder().encode(body).byteLength
          : body instanceof ArrayBuffer
            ? body.byteLength
            : ArrayBuffer.isView(body)
              ? body.byteLength
              : body instanceof Blob
                ? body.size
                : 0);
    // S3 PUT 200 returns an empty response body (Content-Length: 0); report the uploaded object's byte length.
    resHeaders.set("content-length", String(byteLength));
    return buildR2Object(key, resHeaders);
  }

  async function putStream(
    key: string,
    stream: ReadableStream,
    headers: Headers,
  ): Promise<RemoteR2Object | null> {
    const parts = readStreamParts(stream, multipartPartSizeBytes);
    const first = await parts.next();
    const firstPart = first.done ? new Uint8Array(0) : first.value;
    const second = first.done ? first : await parts.next();

    if (second.done) {
      const singleBody = firstPart.buffer.slice(
        firstPart.byteOffset,
        firstPart.byteOffset + firstPart.byteLength,
      ) as ArrayBuffer;
      return putSingle(key, headers, singleBody, firstPart.byteLength);
    }

    let uploadId: string;
    try {
      uploadId = await createS3MultipartUpload(key, headers);
    } catch (error) {
      await parts.return();
      throw error;
    }

    const etags: string[] = [];
    let pending: Promise<string> | undefined;
    let totalSize = 0;
    try {
      let partNumber = 0;
      let part = firstPart;
      let lookahead: IteratorResult<Uint8Array, void> | undefined = second;
      // Overlap uploading part N with reading part N+1 so at most two parts are buffered.
      while (true) {
        totalSize += part.byteLength;
        const upload = uploadS3Part(key, uploadId, ++partNumber, part);
        upload.catch(() => {});
        if (pending) etags.push(await pending);
        pending = upload;
        const next = lookahead ?? (await parts.next());
        lookahead = undefined;
        if (next.done) break;
        part = next.value;
      }
      etags.push(await pending);
      pending = undefined;

      const completed = await completeS3MultipartUpload(key, uploadId, etags);
      evictCache(key);

      const resHeaders = new Headers(headers);
      if (completed.etag) resHeaders.set("etag", completed.etag);
      resHeaders.set("content-length", String(totalSize));
      const versionId = completed.headers.get("x-amz-version-id");
      if (versionId) resHeaders.set("x-amz-version-id", versionId);
      const lastModified = completed.headers.get("last-modified");
      if (lastModified) resHeaders.set("last-modified", lastModified);
      return buildR2Object(key, resHeaders);
    } catch (error) {
      await pending?.catch(() => {});
      await parts.return();
      await abortS3MultipartUpload(key, uploadId);
      throw error;
    }
  }

  async function put(
    key: string,
    value:
      | ReadableStream
      | ArrayBuffer
      | ArrayBufferView
      | string
      | null
      | Blob,
    putOptions?: RemoteR2PutOptions,
  ): Promise<RemoteR2Object | null> {
    encodeObjectPath(options.bucket, key);
    const headers = new Headers();
    applyHttpMetadataToHeaders(putOptions?.httpMetadata, headers);
    if (putOptions?.customMetadata) {
      for (const [mk, mv] of Object.entries(putOptions.customMetadata)) {
        headers.set(`x-amz-meta-${mk.toLowerCase()}`, mv);
      }
    }
    if (putOptions?.onlyIf) {
      if (putOptions.onlyIf instanceof Headers) {
        for (const h of [
          "if-match",
          "if-none-match",
          "if-modified-since",
          "if-unmodified-since",
        ]) {
          const v = putOptions.onlyIf.get(h);
          if (v !== null) headers.set(h, v);
        }
      } else {
        if (putOptions.onlyIf.etagMatches !== undefined) {
          headers.set("if-match", putOptions.onlyIf.etagMatches);
        }
        if (putOptions.onlyIf.etagDoesNotMatch !== undefined) {
          headers.set("if-none-match", putOptions.onlyIf.etagDoesNotMatch);
        }
        if (putOptions.onlyIf.uploadedAfter !== undefined) {
          headers.set(
            "if-modified-since",
            putOptions.onlyIf.uploadedAfter.toUTCString(),
          );
        }
        if (putOptions.onlyIf.uploadedBefore !== undefined) {
          headers.set(
            "if-unmodified-since",
            putOptions.onlyIf.uploadedBefore.toUTCString(),
          );
        }
      }
    }

    if (value instanceof ReadableStream) {
      return putStream(key, value, headers);
    }

    const body: BodyInit | null =
      value === null
        ? new Uint8Array(0)
        : ArrayBuffer.isView(value)
          ? (value.buffer.slice(
              value.byteOffset,
              value.byteOffset + value.byteLength,
            ) as ArrayBuffer)
          : (value as BodyInit);

    const knownByteLength =
      value === null
        ? 0
        : typeof value === "string"
          ? new TextEncoder().encode(value).byteLength
          : value instanceof ArrayBuffer
            ? value.byteLength
            : ArrayBuffer.isView(value)
              ? value.byteLength
              : value instanceof Blob
                ? value.size
                : undefined;

    return putSingle(key, headers, body, knownByteLength);
  }

  async function del(keys: string | string[]): Promise<void> {
    const keyList = Array.isArray(keys) ? keys : [keys];
    // Validate every key up-front before issuing any S3 requests.
    for (const key of keyList) {
      encodeObjectPath(options.bucket, key);
    }
    await mapLimit(keyList, DELETE_CONCURRENCY, async (key) => {
      const res = await s3FetchObject("DELETE", key);
      if (res.status === 404) {
        await assertNotNoSuchBucket(res, "DELETE", options.bucket, key);
        evictCache(key);
        return;
      }
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new Error(
          `RemoteR2 DELETE ${options.bucket}/${key} failed: ${res.status} ${text.slice(0, 200)}`,
        );
      }
      await res.body?.cancel();
      evictCache(key);
    });
  }

  async function list(
    listOptions?: RemoteR2ListOptions,
  ): Promise<RemoteR2Objects> {
    const res = await s3FetchBucket("GET", {
      query: {
        "list-type": "2",
        "encoding-type": "url",
        prefix: listOptions?.prefix,
        delimiter: listOptions?.delimiter,
        "max-keys":
          listOptions?.limit !== undefined
            ? String(listOptions.limit)
            : undefined,
        "continuation-token": listOptions?.cursor,
      },
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(
        `RemoteR2 LIST ${options.bucket} failed: ${res.status} ${text.slice(0, 200)}`,
      );
    }
    const xml = await res.text();
    return parseListV2Xml(xml);
  }

  async function copy(
    fromKey: string,
    toKey: string,
    copyOptions?: { overwrite?: boolean },
  ): Promise<RemoteR2Object | null> {
    const srcPath = encodeObjectPath(options.bucket, fromKey);
    const dstPath = encodeObjectPath(options.bucket, toKey);
    if (srcPath === dstPath) {
      throw new Error("RemoteR2 COPY source and destination keys must differ");
    }
    const headers = new Headers();
    headers.set("x-amz-copy-source", srcPath);
    headers.set("x-amz-metadata-directive", "COPY");
    if (!copyOptions?.overwrite) {
      headers.set("If-None-Match", "*");
    }
    const res = await s3FetchObject("PUT", toKey, { headers });
    if (res.status === 412) {
      await res.body?.cancel();
      return null;
    }
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(
        `RemoteR2 COPY ${options.bucket}/${fromKey} -> ${toKey} failed: ${res.status} ${text.slice(0, 200)}`,
      );
    }
    const xml = await res.text().catch(() => "");
    await evictCacheNow(toKey);
    const etag = stripQuotes(
      extractXmlTag(xml, "ETag") ?? res.headers.get("etag"),
    );
    const lastModStr = extractXmlTag(xml, "LastModified");
    const uploaded = lastModStr ? new Date(lastModStr) : new Date();
    return {
      key: toKey,
      version: res.headers.get("x-amz-version-id") ?? etag,
      size: 0,
      etag,
      httpEtag: etag ? `"${etag}"` : "",
      checksums: { toJSON: () => ({}) },
      uploaded: Number.isNaN(uploaded.getTime()) ? new Date() : uploaded,
      httpMetadata: {},
      customMetadata: {},
      storageClass: "Standard",
      writeHttpMetadata() {},
    };
  }

  return {
    head,
    get: get as RemoteR2Bucket["get"],
    put: put as RemoteR2Bucket["put"],
    delete: del,
    list,
    copy,
    createMultipartUpload() {
      throw new Error("RemoteR2 createMultipartUpload is not implemented");
    },
    resumeMultipartUpload() {
      throw new Error("RemoteR2 resumeMultipartUpload is not implemented");
    },
  };
}
