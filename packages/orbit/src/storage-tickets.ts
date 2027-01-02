/**
 * Unified, topology-independent direct-upload tickets for `@harrhy/orbit/storage`.
 *
 * Provides one identical client handshake (`mintUploadTicket` → `PUT uploadUrl` → `claimUpload(ticket)`)
 * backed by either:
 * - `createSignedLocalUploadBackend` + `handleSignedLocalUpload` (HMAC-SHA256 Worker-signed upload
 *   for local `workerd` R2 disk bindings)
 * - `createS3PresignBackend` (SigV4 presigned `PUT` via `aws4fetch.ts` with `allHeaders: true`,
 *   `service: "s3"`, bounded `X-Amz-Expires`, and `If-None-Match: *` replay protection)
 */

import { AwsV4Signer } from "./aws4fetch.ts";
import { BucketAccessError, type BucketLike } from "./buckets.ts";
import type { IrBucketPrefixSpec } from "./codegen/types.ts";
import { parseStrictMimeEssence, sniffActiveMarkupBytes } from "./http.ts";
import { OrbAuthError, OrbValidationError } from "./types.ts";

const UPLOAD_TICKET_BRAND: unique symbol = Symbol("orbit.UploadTicket");

export const DEFAULT_TICKET_TTL_SECONDS = 300;
export const MAX_TICKET_TTL_SECONDS = 900;

export interface UploadTicketPayload {
  readonly v: 1;
  readonly ruleId: string;
  readonly bucketName: string;
  readonly r2Key: string;
  readonly actorDid: string;
  readonly contentType: string;
  readonly contentLength: number;
  readonly expiresAt: number;
  readonly singleUse: true;
}

/** Opaque HMAC-SHA256 signed upload ticket bound to `RuleId`. */
export type UploadTicket<RuleId extends string = string> = string & {
  readonly [UPLOAD_TICKET_BRAND]: RuleId;
};

export interface UploadTicketBackendMintInput {
  readonly ruleId: string;
  readonly bucketName: string;
  readonly r2Key: string;
  readonly contentType: string;
  readonly contentLength: number;
  readonly expiresInSeconds: number;
  readonly ticketToken: string;
}

export interface UploadTicketBackendMintResult {
  readonly uploadUrl: string;
  readonly method: "PUT";
  /**
   * Headers the client MUST send on the `PUT` request.
   * Intentionally omits `Content-Length` (which browsers set automatically from `Blob.size`
   * and forbid setting manually in `fetch`).
   */
  readonly requiredHeaders: Readonly<Record<string, string>>;
}

export interface UploadTicketBackend {
  readonly kind: "local" | "s3";
  mintUploadUrl(
    input: UploadTicketBackendMintInput,
  ): Promise<UploadTicketBackendMintResult>;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(input: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(input)) return null;
  const padded = input
    .replace(/-/g, "+")
    .replace(/_/g, "/")
    .padEnd(Math.ceil(input.length / 4) * 4, "=");
  try {
    const binary = atob(padded);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  if (!secret || secret.length < 16) {
    throw new OrbAuthError(
      "Upload ticket signing secret must be at least 16 characters",
    );
  }
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  let diff = 0;
  for (let i = 0; i < a.byteLength; i += 1) {
    diff |= a[i]! ^ b[i]!;
  }
  return diff === 0;
}

export async function signUploadTicket<RuleId extends string>(
  payload: UploadTicketPayload,
  secret: string,
): Promise<UploadTicket<RuleId>> {
  const key = await importHmacKey(secret);
  const bodyBytes = new TextEncoder().encode(JSON.stringify(payload));
  const bodyB64 = toBase64Url(bodyBytes);
  const sigBuf = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(bodyB64),
  );
  const sigB64 = toBase64Url(new Uint8Array(sigBuf));
  return `${bodyB64}.${sigB64}` as UploadTicket<RuleId>;
}

export async function verifyUploadTicket(
  token: string,
  secret: string,
  nowMs = Date.now(),
): Promise<UploadTicketPayload> {
  const dot = token.indexOf(".");
  if (dot <= 0 || dot === token.length - 1 || token.indexOf(".", dot + 1) !== -1) {
    throw new OrbAuthError("Malformed upload ticket");
  }
  const bodyB64 = token.slice(0, dot);
  const sigB64 = token.slice(dot + 1);
  const sigBytes = fromBase64Url(sigB64);
  const bodyBytes = fromBase64Url(bodyB64);
  if (!sigBytes || !bodyBytes) {
    throw new OrbAuthError("Malformed upload ticket encoding");
  }

  const key = await importHmacKey(secret);
  const expectedSig = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(bodyB64)),
  );
  if (!timingSafeEqual(sigBytes, expectedSig)) {
    throw new OrbAuthError("Invalid upload ticket signature");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(bodyBytes));
  } catch {
    throw new OrbAuthError("Corrupt upload ticket payload");
  }
  if (!parsed || typeof parsed !== "object") {
    throw new OrbAuthError("Invalid upload ticket payload");
  }
  const p = parsed as Partial<UploadTicketPayload>;
  if (
    p.v !== 1 ||
    typeof p.ruleId !== "string" ||
    typeof p.bucketName !== "string" ||
    typeof p.r2Key !== "string" ||
    typeof p.actorDid !== "string" ||
    typeof p.contentType !== "string" ||
    typeof p.contentLength !== "number" ||
    !Number.isInteger(p.contentLength) ||
    p.contentLength <= 0 ||
    typeof p.expiresAt !== "number" ||
    p.singleUse !== true
  ) {
    throw new OrbAuthError("Incomplete upload ticket payload");
  }
  if (p.expiresAt <= nowMs) {
    throw new OrbAuthError("Upload ticket expired");
  }
  return p as UploadTicketPayload;
}

/**
 * Local Worker-signed upload backend for local `workerd` R2 disk bindings.
 * Pairs with `handleSignedLocalUpload` on the Worker's upload route.
 */
export function createSignedLocalUploadBackend(options: {
  /** Absolute or origin-relative upload endpoint, e.g. `https://4orm.harrhy.xyz/_orbit/upload`. */
  readonly baseUploadUrl: string;
}): UploadTicketBackend {
  return {
    kind: "local",
    async mintUploadUrl(input) {
      const sep = options.baseUploadUrl.includes("?") ? "&" : "?";
      return {
        uploadUrl: `${options.baseUploadUrl}${sep}ticket=${encodeURIComponent(input.ticketToken)}`,
        method: "PUT",
        requiredHeaders: {
          "Content-Type": input.contentType,
          "If-None-Match": "*",
        },
      };
    },
  };
}

function encodeS3PathSegment(seg: string): string {
  return encodeURIComponent(seg).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

/**
 * S3 / Cloudflare R2 SigV4 presigned `PUT` backend using `@harrhy/orbit/aws4fetch`.
 * Enforces all 4 SigV4 hardening invariants:
 * 1. `allHeaders: true` (binds `content-type`, `content-length`, `if-none-match`, `x-amz-meta-orbit-rule`)
 * 2. Explicit `service: "s3"` (signs `"UNSIGNED-PAYLOAD"` on custom endpoints like VersityGW/MinIO/R2)
 * 3. Sets `X-Amz-Expires` on URL query before signing (default 300s, max 900s)
 * 4. Signs `If-None-Match: *` (prevents post-`claimUpload` presigned URL replay/overwrite)
 */
export function createS3PresignBackend(options: {
  readonly endpoint: string;
  readonly bucket: string;
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
  readonly region?: string;
}): UploadTicketBackend {
  const baseEndpoint = options.endpoint.replace(/\/+$/, "");
  const region = options.region ?? "us-east-1";

  return {
    kind: "s3",
    async mintUploadUrl(input) {
      const encodedKey = input.r2Key
        .split("/")
        .map(encodeS3PathSegment)
        .join("/");
      const url = new URL(
        `${baseEndpoint}/${encodeS3PathSegment(options.bucket)}/${encodedKey}`,
      );
      const ttl = Math.max(
        1,
        Math.min(MAX_TICKET_TTL_SECONDS, Math.trunc(input.expiresInSeconds)),
      );
      url.searchParams.set("X-Amz-Expires", String(ttl));

      const headers = new Headers({
        "content-type": input.contentType,
        "content-length": String(input.contentLength),
        "if-none-match": "*",
        "x-amz-meta-orbit-rule": input.ruleId,
      });

      const signer = new AwsV4Signer({
        url: url.toString(),
        method: "PUT",
        headers,
        accessKeyId: options.accessKeyId,
        secretAccessKey: options.secretAccessKey,
        region,
        service: "s3",
        signQuery: true,
        allHeaders: true,
      });
      const signed = await signer.sign();
      return {
        uploadUrl: signed.url.toString(),
        method: "PUT",
        requiredHeaders: {
          "Content-Type": input.contentType,
          "If-None-Match": "*",
          "x-amz-meta-orbit-rule": input.ruleId,
        },
      };
    },
  };
}

/**
 * Worker-side `PUT` handler for `createSignedLocalUploadBackend`.
 * Verifies the HMAC-signed `?ticket=...`, checks `If-None-Match: *` single-use semantics,
 * enforces exact `contentLength`, runs the 512-byte active-markup polyglot sniffer on passive
 * rules, and writes to the bucket with `customMetadata["orbit-rule"] = ticket.ruleId`.
 */
export async function handleSignedLocalUpload(
  request: Request,
  options: {
    readonly specs: readonly IrBucketPrefixSpec[];
    readonly resolveBucket: (bucketName: string) => BucketLike | null;
    readonly secret: string;
    readonly nowMs?: number;
  },
): Promise<Response> {
  if (request.method !== "PUT") {
    return new Response("Method Not Allowed", { status: 405 });
  }
  const url = new URL(request.url);
  const token = url.searchParams.get("ticket");
  if (!token) {
    return new Response("Missing upload ticket", { status: 401 });
  }

  let ticket: UploadTicketPayload;
  try {
    ticket = await verifyUploadTicket(token, options.secret, options.nowMs);
  } catch (err) {
    return new Response(err instanceof Error ? err.message : "Unauthorized", {
      status: 401,
    });
  }

  const spec = options.specs.find((s) => s.id === ticket.ruleId);
  if (!spec || spec.bucketName !== ticket.bucketName) {
    return new Response("Unknown storage rule", { status: 400 });
  }

  const rawContentType = request.headers.get("content-type");
  const reqEssence = rawContentType ? parseStrictMimeEssence(rawContentType) : null;
  const ticketEssence = parseStrictMimeEssence(ticket.contentType);
  if (!reqEssence || !ticketEssence || reqEssence !== ticketEssence) {
    return new Response("Content-Type mismatch", { status: 400 });
  }

  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader !== null) {
    const parsedLen = Number(contentLengthHeader);
    if (!Number.isInteger(parsedLen) || parsedLen !== ticket.contentLength) {
      return new Response("Content-Length mismatch", { status: 400 });
    }
  }

  const bucket = options.resolveBucket(spec.bucketName);
  if (!bucket) {
    return new Response("Bucket unavailable", { status: 503 });
  }

  // Single-use check before consuming body
  const existing = await bucket.head(ticket.r2Key);
  if (existing) {
    await request.body?.cancel().catch(() => {});
    return new Response("Object already exists", { status: 412 });
  }

  if (!request.body) {
    return new Response("Missing request body", { status: 400 });
  }

  // Read bounded chunks while checking exact length and 512-byte polyglot probe
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = value instanceof Uint8Array ? value : new Uint8Array(value);
      total += chunk.byteLength;
      if (total > ticket.contentLength) {
        await reader.cancel().catch(() => {});
        return new Response("Body exceeds ticket contentLength", { status: 413 });
      }
      if (chunk.byteLength > 0) chunks.push(chunk);
    }
  } catch {
    await reader.cancel().catch(() => {});
    return new Response("Upload stream interrupted", { status: 400 });
  }

  if (total !== ticket.contentLength) {
    return new Response("Body length does not match ticket contentLength", {
      status: 400,
    });
  }

  const body =
    chunks.length === 1
      ? chunks[0]!
      : (() => {
          const merged = new Uint8Array(total);
          let off = 0;
          for (const c of chunks) {
            merged.set(c, off);
            off += c.byteLength;
          }
          return merged;
        })();

  if (!spec.allowActiveContent && sniffActiveMarkupBytes(body)) {
    return new Response("Active markup polyglot blocked", { status: 422 });
  }

  const putRes = await bucket.put(ticket.r2Key, body, {
    httpMetadata: { contentType: ticket.contentType },
    customMetadata: { "orbit-rule": spec.id },
    onlyIf: { etagDoesNotMatch: "*" },
  });
  if (putRes === null) {
    return new Response("Precondition failed", { status: 412 });
  }

  return new Response(null, {
    status: 200,
    headers: putRes?.etag ? { ETag: putRes.etag } : undefined,
  });
}

export function assertValidTicketParams(
  spec: IrBucketPrefixSpec,
  contentLength: number,
  expiresInSeconds?: number,
): number {
  if (!Number.isInteger(contentLength) || contentLength <= 0) {
    throw new OrbValidationError([
      {
        message: `contentLength must be a positive integer on storage rule '${spec.id}'`,
      },
    ]);
  }
  if (
    typeof spec.maxBytes === "number" &&
    spec.maxBytes > 0 &&
    contentLength > spec.maxBytes
  ) {
    throw new BucketAccessError(
      413,
      `Upload exceeds maximum allowed size (${spec.maxBytes} bytes) for '${spec.id}'`,
    );
  }
  const ttl = expiresInSeconds ?? DEFAULT_TICKET_TTL_SECONDS;
  if (!Number.isInteger(ttl) || ttl <= 0 || ttl > MAX_TICKET_TTL_SECONDS) {
    throw new OrbValidationError([
      {
        message: `expiresInSeconds must be an integer between 1 and ${MAX_TICKET_TTL_SECONDS}`,
      },
    ]);
  }
  return ttl;
}
