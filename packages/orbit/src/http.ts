import {
  CacheControl,
  type CacheControlInit,
} from "remix/headers/cache-control";
import { ContentType } from "remix/headers/content-type";
import { Vary } from "remix/headers/vary";
import { cop, type CopOptions } from "remix/middleware/cop";
import { cors, type CorsOptions } from "remix/middleware/cors";
import type { Middleware, RequestContext } from "remix/router";

export const DEFAULT_CORS_METHODS = ["GET", "POST", "OPTIONS"] as const;
export const DEFAULT_CORS_ALLOWED_HEADERS = [
  "Content-Type",
  "Authorization",
  "Accept",
  "If-None-Match",
  "User-Agent",
  "Mcp-Session-Id",
  "MCP-Protocol-Version",
] as const;
export const DEFAULT_CORS_EXPOSED_HEADERS = [
  "ETag",
  "RateLimit-Limit",
  "RateLimit-Remaining",
  "RateLimit-Reset",
  "Retry-After",
  "Mcp-Session-Id",
] as const;

export const DEFAULT_CORS_OPTIONS: CorsOptions = {
  origin: "*",
  methods: DEFAULT_CORS_METHODS,
  allowedHeaders: DEFAULT_CORS_ALLOWED_HEADERS,
  exposedHeaders: DEFAULT_CORS_EXPOSED_HEADERS,
};

export const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": DEFAULT_CORS_METHODS.join(", "),
  "Access-Control-Allow-Headers": DEFAULT_CORS_ALLOWED_HEADERS.join(", "),
  "Access-Control-Expose-Headers": DEFAULT_CORS_EXPOSED_HEADERS.join(", "),
};

export function createCorsMiddleware(options: CorsOptions = {}): Middleware {
  return cors({
    ...DEFAULT_CORS_OPTIONS,
    ...options,
  });
}

export function resolvePublicRequestUrl(request: Request): URL {
  const url = new URL(request.url);
  const forwardedProto = request.headers
    .get("X-Forwarded-Proto")
    ?.split(",")[0]
    ?.trim()
    .toLowerCase();
  if (forwardedProto === "https") {
    url.protocol = "https:";
    if (url.port === "80" || url.port === "443") url.port = "";
  }
  return url;
}

export interface CrossOriginGuardOptions extends CopOptions {
  /**
   * When set, only enforces cross-origin checks on requests carrying a matching cookie
   * (allowing cookieless public POST endpoints while protecting ambient-cookie auth).
   */
  readonly cookiePattern?: RegExp;
  /**
   * Exempt requests authenticated with an explicit `Authorization: Bearer <token>` header.
   * Defaults to `true`.
   */
  readonly allowBearer?: boolean;
  /**
   * Additional pathnames treated as WebSocket endpoints alongside `Upgrade: websocket`.
   */
  readonly websocketPaths?: readonly string[];
}

export interface CrossOriginGuard {
  readonly check: (request: Request, url?: URL) => Response | null;
  readonly middleware: Middleware;
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const BEARER_HEADER_RE = /^Bearer\s+\S/;

export function createCrossOriginGuard(
  options: CrossOriginGuardOptions = {},
): CrossOriginGuard {
  const copOk = new Response(null, { status: 200 });
  const allowBearer = options.allowBearer ?? true;
  const wsPaths = options.websocketPaths
    ? new Set(options.websocketPaths)
    : null;
  let lastDenied: Response | null = null;
  const copMiddleware = cop({
    trustedOrigins: options.trustedOrigins,
    insecureBypassPatterns: options.insecureBypassPatterns,
    onDeny: (reason, ctx) => {
      const res = options.onDeny
        ? options.onDeny(reason, ctx)
        : new Response("Cross-origin request blocked", { status: 403 });
      if (res instanceof Response) lastDenied = res;
      return res;
    },
  });

  function check(
    request: Request,
    url: URL = resolvePublicRequestUrl(request),
  ): Response | null {
    const method = request.method.toUpperCase();
    const isWebSocket =
      request.headers.get("Upgrade")?.toLowerCase() === "websocket" ||
      Boolean(wsPaths?.has(url.pathname));
    if (!isWebSocket && SAFE_METHODS.has(method)) return null;

    if (
      allowBearer &&
      BEARER_HEADER_RE.test(request.headers.get("Authorization") ?? "")
    ) {
      return null;
    }

    if (
      options.cookiePattern &&
      !options.cookiePattern.test(request.headers.get("Cookie") ?? "")
    ) {
      return null;
    }

    const rawOrigin = request.headers.get("Origin")?.trim() ?? "";
    let headers = request.headers;
    if (rawOrigin !== "" && rawOrigin !== url.origin) {
      headers = new Headers(request.headers);
      headers.set("Sec-Fetch-Site", "cross-site");
    }
    const copRequest =
      isWebSocket && SAFE_METHODS.has(method)
        ? ({ method: "POST" } as Request)
        : request;

    lastDenied = null;
    let allowed = false;
    void copMiddleware(
      { request: copRequest, headers, url } as RequestContext<any, any>,
      async () => {
        allowed = true;
        return copOk;
      },
    );
    if (allowed) return null;
    const denied = lastDenied;
    lastDenied = null;
    return (
      denied ?? new Response("Cross-origin request blocked", { status: 403 })
    );
  }

  const middleware: Middleware = (context, next) => {
    const blocked = check(
      context.request,
      resolvePublicRequestUrl(context.request),
    );
    return blocked ?? next();
  };

  return { check, middleware };
}

export const SINGLE_MIME_ESSENCE_RE =
  /^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$/i;

export const ACTIVE_ASSET_MIME_TYPES = new Set<string>([
  "text/html",
  "application/xhtml+xml",
  "image/svg+xml",
  "text/xml",
  "application/xml",
  "text/xsl",
  "text/javascript",
  "text/javascript1.0",
  "text/javascript1.1",
  "text/javascript1.2",
  "text/javascript1.3",
  "text/javascript1.4",
  "text/javascript1.5",
  "text/jscript",
  "text/livescript",
  "text/ecmascript",
  "text/x-javascript",
  "text/x-ecmascript",
  "application/javascript",
  "application/x-javascript",
  "application/ecmascript",
  "application/x-ecmascript",
  "multipart/related",
  "multipart/x-mixed-replace",
  "message/rfc822",
  "application/x-shockwave-flash",
]);

export const ACTIVE_ASSET_EXTENSIONS = new Set<string>([
  ".html",
  ".htm",
  ".xhtml",
  ".xht",
  ".shtml",
  ".mht",
  ".mhtml",
  ".eml",
  ".svg",
  ".svgz",
  ".swf",
  ".xml",
  ".xsl",
  ".xslt",
  ".mathml",
  ".mml",
  ".rdf",
  ".atom",
  ".rss",
  ".js",
  ".mjs",
  ".cjs",
]);

export function extractAssetExtension(candidate: string): string {
  const withoutQueryOrFragment = candidate.split(/[?#]/)[0] ?? "";
  const trimmed = withoutQueryOrFragment
    .trim()
    .toLowerCase()
    .replace(/[\s./\\]+$/, "");
  const leaf = trimmed.slice(
    Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\")) + 1,
  );
  const dot = leaf.lastIndexOf(".");
  return dot >= 0 ? leaf.slice(dot) : "";
}

/**
 * Strictly parses a `Content-Type` header into its lowercase `type/subtype`
 * essence using Remix's `ContentType.from`, rejecting CR/LF, comma-smuggling,
 * whitespace-only values, or malformed tokens. Returns `null` if invalid.
 */
export function parseStrictMimeEssence(rawType: string): string | null {
  const trimmed = rawType.trim();
  if (!trimmed || /[\r\n,]/.test(trimmed)) return null;
  const baseMime = (ContentType.from(trimmed).mediaType ?? "")
    .trim()
    .toLowerCase();
  if (!SINGLE_MIME_ESSENCE_RE.test(baseMime)) return null;
  return baseMime;
}

export function isActiveAssetType(input: {
  readonly filename?: string | null;
  readonly contentType?: string | null;
}): boolean {
  const rawType = input.contentType?.trim() ?? "";
  if (rawType) {
    const baseMime = parseStrictMimeEssence(rawType);
    if (!baseMime) {
      return true;
    }
    if (ACTIVE_ASSET_MIME_TYPES.has(baseMime) || baseMime.endsWith("+xml")) {
      return true;
    }
  }
  if (input.filename) {
    const ext = extractAssetExtension(input.filename);
    if (ext && ACTIVE_ASSET_EXTENSIONS.has(ext)) {
      return true;
    }
  }
  return false;
}

const ACTIVE_MARKUP_PREFIX_RE =
  /^(?:<!--|<!doctype(?:\s|>|$)|<\?xml(?:[\s?>]|$)|<(?:html|svg|script|iframe|object|embed|math|body|head|meta|style|frameset)(?:[\s/>]|$))/i;

/**
 * Zero-copy active-markup polyglot sniffer over the first 512 bytes of a body.
 * Detects HTML, SVG, XML, script/embed tags, HTML comments (`<!--`), `<!doctype`,
 * and UTF-8 / UTF-16BE / UTF-16LE BOM or NUL-interleaved encodings.
 */
const utf8SniffDecoder = new TextDecoder("utf-8");
const utf16beSniffDecoder = new TextDecoder("utf-16be");
const utf16leSniffDecoder = new TextDecoder("utf-16le");

/**
 * Inspects up to the first 512 bytes of a buffer for leading active HTML/SVG/XML/script
 * markup (handling UTF-8 BOM, UTF-16LE/BE BOM, and BOM-less NUL-interleaved ASCII).
 * Fast-paths binary magic bytes (PNG/JPEG/WebP/PDF/GZIP/etc.) with zero decoding.
 */
export function sniffActiveMarkupBytes(bytes: Uint8Array): boolean {
  if (bytes.byteLength === 0) return false;
  const head = bytes.byteLength > 512 ? bytes.subarray(0, 512) : bytes;

  // 1st-byte fast-path: skip decoding completely unless leading byte can start
  // whitespace, `<`, BOM (`0xEF`/`0xFE`/`0xFF`), or BOM-less UTF-16BE NUL (`0x00`).
  const b0 = head[0]!;
  if (
    b0 !== 0x3c && // '<'
    b0 !== 0x20 && // ' '
    b0 !== 0x09 && // '\t'
    b0 !== 0x0a && // '\n'
    b0 !== 0x0d && // '\r'
    b0 !== 0x00 && // UTF-16BE NUL
    b0 !== 0xef && // UTF-8 BOM
    b0 !== 0xfe && // UTF-16BE BOM
    b0 !== 0xff // UTF-16LE BOM
  ) {
    return false;
  }

  let decoded: string;
  if (head.byteLength >= 2 && head[0] === 0xfe && head[1] === 0xff) {
    decoded = utf16beSniffDecoder.decode(head.subarray(2));
  } else if (head.byteLength >= 2 && head[0] === 0xff && head[1] === 0xfe) {
    decoded = utf16leSniffDecoder.decode(head.subarray(2));
  } else if (
    head.byteLength >= 3 &&
    head[0] === 0xef &&
    head[1] === 0xbb &&
    head[2] === 0xbf
  ) {
    decoded = utf8SniffDecoder.decode(head.subarray(3));
  } else {
    let firstNonWs = 0;
    while (
      firstNonWs < head.byteLength &&
      (head[firstNonWs] === 0x20 ||
        head[firstNonWs] === 0x09 ||
        head[firstNonWs] === 0x0a ||
        head[firstNonWs] === 0x0d)
    ) {
      firstNonWs += 1;
    }
    if (firstNonWs >= head.byteLength) return false;
    const f0 = head[firstNonWs]!;
    if (f0 !== 0x3c && f0 !== 0x00) return false;
    if (
      firstNonWs + 1 < head.byteLength &&
      f0 === 0x00 &&
      head[firstNonWs + 1] === 0x3c
    ) {
      decoded = utf16beSniffDecoder.decode(head.subarray(firstNonWs));
    } else if (
      firstNonWs + 1 < head.byteLength &&
      f0 === 0x3c &&
      head[firstNonWs + 1] === 0x00
    ) {
      decoded = utf16leSniffDecoder.decode(head.subarray(firstNonWs));
    } else {
      decoded = utf8SniffDecoder.decode(head.subarray(firstNonWs));
    }
  }

  const trimmed = decoded.replace(/^[\uFEFF\s]+/, "");
  return ACTIVE_MARKUP_PREFIX_RE.test(trimmed);
}

const SANDBOX_ASSET_CSP = "default-src 'none'; sandbox";
const ATTACHMENT_DISPOSITION = "attachment";

export interface SandboxedAssetHeaderOptions {
  readonly contentType?: string | null;
  readonly filename?: string | null;
  readonly cacheControl?: string | CacheControlInit;
}

export function applySandboxedAssetHeaders(
  headers: Headers,
  options: SandboxedAssetHeaderOptions = {},
): Headers {
  const rawType = options.contentType?.trim() ?? "";
  let resolvedContentType = "application/octet-stream";
  let rejectedContentType = false;
  if (rawType) {
    if (/[\r\n,]/.test(rawType)) {
      rejectedContentType = true;
    } else {
      const parsed = ContentType.from(rawType);
      const baseMime = (parsed.mediaType ?? "").trim().toLowerCase();
      const serialized = parsed.toString();
      if (
        !serialized ||
        /[\r\n,]/.test(serialized) ||
        !SINGLE_MIME_ESSENCE_RE.test(baseMime)
      ) {
        rejectedContentType = true;
      } else {
        resolvedContentType = serialized;
      }
    }
  }
  headers.set("Content-Type", resolvedContentType);
  if (options.cacheControl !== undefined) {
    headers.set(
      "Cache-Control",
      new CacheControl(options.cacheControl).toString(),
    );
  }
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Content-Security-Policy", SANDBOX_ASSET_CSP);
  if (
    rejectedContentType ||
    isActiveAssetType({
      filename: options.filename,
      contentType: resolvedContentType,
    })
  ) {
    headers.set("Content-Disposition", ATTACHMENT_DISPOSITION);
  }
  return headers;
}

export function withCors(
  response: Response,
  options?: { readonly vary?: readonly string[] },
): Response {
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries(CORS_HEADERS)) {
    headers.set(k, v);
  }
  if (options?.vary?.length) {
    const vary = Vary.from(headers.get("Vary"));
    for (const headerName of options.vary) {
      vary.add(headerName);
    }
    if (vary.size > 0) {
      headers.set("Vary", vary.toString());
    }
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export function jsonResponse(
  body: unknown,
  status = 200,
  cacheControl = "public, max-age=60",
): Response {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": cacheControl,
    },
  });
}

export function redirectToAuthBounce(
  authOrigin: string,
  nextUrl: string,
): Response {
  const bounce = new URL("/bounce", authOrigin);
  bounce.searchParams.set("next", nextUrl);
  return Response.redirect(bounce.toString(), 303);
}

export function escapeXml(raw: string): string {
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

export function toRssDate(ms: number | null | undefined): string {
  if (!ms || !Number.isFinite(ms)) return new Date().toUTCString();
  return new Date(ms).toUTCString();
}

export interface RssChannelMeta {
  readonly title: string;
  readonly link: string;
  readonly description: string;
  readonly selfUrl: string;
}

export interface RssItemInput {
  readonly title: string;
  readonly link: string;
  readonly guid: string;
  readonly description?: string;
  readonly pubDate?: string;
  readonly categories?: readonly string[];
}

export function renderRssXml(
  channel: RssChannelMeta,
  items: readonly RssItemInput[],
): string {
  const itemXml = items
    .map((item) => {
      const cats = (item.categories ?? [])
        .map((c) => `      <category>${escapeXml(c)}</category>`)
        .join("\n");
      return [
        "    <item>",
        `      <title>${escapeXml(item.title)}</title>`,
        `      <link>${escapeXml(item.link)}</link>`,
        `      <guid isPermaLink="false">${escapeXml(item.guid)}</guid>`,
        item.description
          ? `      <description>${escapeXml(item.description)}</description>`
          : "",
        item.pubDate
          ? `      <pubDate>${escapeXml(item.pubDate)}</pubDate>`
          : "",
        cats,
        "    </item>",
      ]
        .filter(Boolean)
        .join("\n");
    })
    .join("\n");
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    "  <channel>",
    `    <title>${escapeXml(channel.title)}</title>`,
    `    <link>${escapeXml(channel.link)}</link>`,
    `    <description>${escapeXml(channel.description)}</description>`,
    `    <atom:link href="${escapeXml(channel.selfUrl)}" rel="self" type="application/rss+xml" />`,
    itemXml,
    "  </channel>",
    "</rss>",
  ].join("\n");
}

export function rssResponse(xml: string, maxAgeSeconds = 120): Response {
  return new Response(xml, {
    status: 200,
    headers: {
      "Content-Type": "application/rss+xml; charset=utf-8",
      "Cache-Control": `public, max-age=${maxAgeSeconds}`,
    },
  });
}

/**
 * Coerces a `FormData` payload into a plain key-value object suitable for Zod v4
 * `z.coerce` / object schema validation.
 */
export function coerceFormData(
  formData: FormData,
): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const [key, value] of formData.entries()) {
    if (typeof value !== "string") continue;
    const prev = out[key];
    if (prev === undefined) {
      out[key] = value;
    } else if (Array.isArray(prev)) {
      prev.push(value);
    } else {
      out[key] = [prev, value];
    }
  }
  return out;
}
