/**
 * R2Bucket-compatible adapter backed by a remote S3-compatible endpoint
 * (e.g. VersityGW or MinIO running over a private network),
 * with optional local read-through caching via Cloudflare's `Cache` API (`caches.default`).
 */

import { AwsClient } from "./aws4fetch.ts";
import { decodeXML } from "entities";

const DEFAULT_REGION = "us-east-1";
const DEFAULT_MAX_CACHE_BYTES = 8 * 1024 * 1024; // 8 MiB per object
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
    return range.get("range");
  }
  if ("suffix" in range && typeof range.suffix === "number") {
    return `bytes=-${range.suffix}`;
  }
  const offset = "offset" in range ? range.offset : undefined;
  const length = "length" in range ? range.length : undefined;
  if (typeof offset === "number" && typeof length === "number") {
    return `bytes=${offset}-${offset + length - 1}`;
  }
  if (typeof offset === "number") {
    return `bytes=${offset}-`;
  }
  if (typeof length === "number") {
    return `bytes=0-${length - 1}`;
  }
  return null;
}

function parseContentRange(
  header: string | null,
): { offset: number; length: number } | undefined {
  if (!header) return undefined;
  const match = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(header.trim());
  if (!match) return undefined;
  const start = Number(match[1]);
  const end = Number(match[2]);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) {
    return undefined;
  }
  return { offset: start, length: end - start + 1 };
}

function buildR2Object(key: string, headers: Headers): RemoteR2Object {
  const etag = stripQuotes(headers.get("etag"));
  const size = Number(headers.get("content-length") ?? "0") || 0;
  const lastMod = headers.get("last-modified");
  const uploaded = lastMod ? new Date(lastMod) : new Date();
  const httpMetadata = parseHttpMetadata(headers);
  const customMetadata = parseCustomMetadata(headers);
  const range = parseContentRange(headers.get("content-range"));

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

function extractXmlTag(block: string, tag: string): string | undefined {
  const match = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(block);
  return match ? decodeXML(match[1]!) : undefined;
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
    const prefixRe = /<Prefix>([\s\S]*?)<\/Prefix>/g;
    let pm: RegExpExecArray | null;
    while ((pm = prefixRe.exec(block)) !== null) {
      delimitedPrefixes.push(decodeValue(decodeXML(pm[1]!)));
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

    const reqInit: RequestInit = {
      method: signed.method,
      headers: signed.headers,
      body: init?.body ?? undefined,
    };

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
        for (const h of [
          "if-match",
          "if-none-match",
          "if-modified-since",
          "if-unmodified-since",
        ]) {
          const val = getOptions.onlyIf.get(h);
          if (val) headers.set(h, val);
        }
      } else {
        if (getOptions.onlyIf.etagMatches)
          headers.set("if-match", getOptions.onlyIf.etagMatches);
        if (getOptions.onlyIf.etagDoesNotMatch)
          headers.set("if-none-match", getOptions.onlyIf.etagDoesNotMatch);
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

    const body: BodyInit | null =
      value === null
        ? new Uint8Array(0)
        : ArrayBuffer.isView(value)
          ? (value.buffer.slice(
              value.byteOffset,
              value.byteOffset + value.byteLength,
            ) as ArrayBuffer)
          : (value as BodyInit);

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
    return buildR2Object(key, resHeaders);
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

  return {
    head,
    get: get as RemoteR2Bucket["get"],
    put: put as RemoteR2Bucket["put"],
    delete: del,
    list,
    createMultipartUpload() {
      throw new Error("RemoteR2 createMultipartUpload is not implemented");
    },
    resumeMultipartUpload() {
      throw new Error("RemoteR2 resumeMultipartUpload is not implemented");
    },
  };
}
