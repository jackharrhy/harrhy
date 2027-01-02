/**
 * Unified, topology-independent direct-upload tickets for `@harrhy/orbit/storage`.
 *
 * Provides one identical client handshake (`mintUploadTicket` → `PUT uploadUrl` → `claimUpload`)
 * backed by either:
 * - `createSignedLocalUploadBackend` + `handleSignedLocalUpload` (HMAC-SHA256 Worker-signed
 *   streaming upload via `FixedLengthStream` for local `workerd` R2 disk bindings)
 * - `createS3PresignBackend` (SigV4 presigned `PUT` via `aws4fetch.ts` with `allHeaders: true`,
 *   `service: "s3"`, cached signing keys, bounded `X-Amz-Expires`, and `If-None-Match: *`)
 */

import { AwsV4Signer } from "./aws4fetch.ts";
import {
  BucketAccessError,
  type BucketLike,
  type BucketObjectLike,
} from "./buckets.ts";
import type { IrBucketPrefixSpec } from "./codegen/types.ts";
import { parseStrictMimeEssence, sniffActiveMarkupBytes } from "./http.ts";
import { timingSafeEqualBytes } from "./std.ts";
import {
  compileStorageSpecs,
  encodeRfc3986Segment,
} from "./storage-keys.ts";
import {
  probeAndBoundStream,
  STORAGE_SCOPE_INTERNALS,
  type BlobReceipt,
  type StorageKey,
  type StorageScope,
} from "./storage.ts";
import { OrbAuthError, OrbError, OrbValidationError } from "./types.ts";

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

export interface MintUploadTicketOptions {
  readonly contentType: string;
  readonly contentLength: number;
  readonly secret: string;
  readonly backend: UploadTicketBackend;
  readonly rawFilename?: string;
  readonly expiresInSeconds?: number;
}

export interface MintedUploadTicket<RuleId extends string = string>
  extends StorageKey<RuleId>, UploadTicketBackendMintResult {
  readonly ticket: string;
  readonly expiresAt: number;
}

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder();
const hmacKeyCache = new Map<string, Promise<CryptoKey>>();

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

function importHmacKey(secret: string): Promise<CryptoKey> {
  if (!secret || secret.length < 16) {
    return Promise.reject(
      new OrbAuthError(
        "Upload ticket signing secret must be at least 16 characters",
      ),
    );
  }
  let cached = hmacKeyCache.get(secret);
  if (!cached) {
    cached = crypto.subtle.importKey(
      "raw",
      utf8Encoder.encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign", "verify"],
    );
    if (hmacKeyCache.size >= 32) hmacKeyCache.clear();
    hmacKeyCache.set(secret, cached);
  }
  return cached;
}

export async function signUploadTicket(
  payload: UploadTicketPayload,
  secret: string,
): Promise<string> {
  const key = await importHmacKey(secret);
  const bodyBytes = utf8Encoder.encode(JSON.stringify(payload));
  const bodyB64 = toBase64Url(bodyBytes);
  const sigBuf = await crypto.subtle.sign(
    "HMAC",
    key,
    utf8Encoder.encode(bodyB64),
  );
  const sigB64 = toBase64Url(new Uint8Array(sigBuf));
  return `${bodyB64}.${sigB64}`;
}

export async function verifyUploadTicket(
  token: string,
  secret: string,
  nowMs = Date.now(),
): Promise<UploadTicketPayload> {
  const dot = token.indexOf(".");
  if (
    dot <= 0 ||
    dot === token.length - 1 ||
    token.indexOf(".", dot + 1) !== -1
  ) {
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
    await crypto.subtle.sign("HMAC", key, utf8Encoder.encode(bodyB64)),
  );
  if (!timingSafeEqualBytes(sigBytes, expectedSig)) {
    throw new OrbAuthError("Invalid upload ticket signature");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(utf8Decoder.decode(bodyBytes));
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
 * Mints a signed direct-upload ticket (`PUT uploadUrl` + `requiredHeaders`) for
 * a validated key on `scope`, enforcing rule write policy, content safety, and
 * non-existence (`409` if already present).
 */
export async function mintUploadTicket<
  RuleId extends string,
  TKeyInput,
>(
  scope: StorageScope<RuleId, TKeyInput>,
  key: TKeyInput | string,
  options: MintUploadTicketOptions,
): Promise<MintedUploadTicket<RuleId>> {
  const internal = scope[STORAGE_SCOPE_INTERNALS];
  const spec = internal.spec;
  const built = await internal.resolvePrimaryKey(key);
  internal.assertContentSafety(built.r2Key, {
    rawFilename: options.rawFilename,
    httpMetadata: { contentType: options.contentType },
  });
  const ttl = assertValidTicketParams(
    spec,
    options.contentLength,
    options.expiresInSeconds,
  );
  const bucket = internal.getBucket();
  const existing = await bucket.head(built.r2Key);
  if (existing) {
    throw new BucketAccessError(
      409,
      `Object already exists at '${built.r2Key}' (upload tickets require a fresh key)`,
    );
  }
  const actorDid =
    internal.mode === "internal"
      ? "did:orbit:internal"
      : (await internal.resolveActorContext()).actorDid;
  const expiresAt = Date.now() + ttl * 1000;
  const ticketToken = await signUploadTicket(
    {
      v: 1,
      ruleId: spec.id,
      bucketName: spec.bucketName,
      r2Key: built.r2Key,
      actorDid,
      contentType: options.contentType,
      contentLength: options.contentLength,
      expiresAt,
      singleUse: true,
    },
    options.secret,
  );
  const minted = await options.backend.mintUploadUrl({
    ruleId: spec.id,
    bucketName: spec.bucketName,
    r2Key: built.r2Key,
    contentType: options.contentType,
    contentLength: options.contentLength,
    expiresInSeconds: ttl,
    ticketToken,
  });
  return {
    ...built,
    ...minted,
    ticket: ticketToken,
    expiresAt,
  };
}

/**
 * Verifies a direct-uploaded object after `PUT uploadUrl`, checking ticket HMAC,
 * actor binding, exact byte size, provenance metadata, and (for passive rules)
 * 512-byte polyglot sniffing in **1 RTT** (quarantine-deleting malicious uploads).
 */
export async function claimUpload<RuleId extends string, TKeyInput>(
  scope: StorageScope<RuleId, TKeyInput>,
  rawTicket: string,
  secret: string,
): Promise<BlobReceipt<RuleId>> {
  const internal = scope[STORAGE_SCOPE_INTERNALS];
  const spec = internal.spec;
  const payload = await verifyUploadTicket(String(rawTicket), secret);
  if (payload.ruleId !== spec.id || payload.bucketName !== spec.bucketName) {
    throw new OrbAuthError(
      `Upload ticket rule '${payload.ruleId}' does not match scope '${spec.id}'`,
    );
  }
  const validKey = internal.validateOwnedKey(payload.r2Key, "write");
  internal.assertKeyMatchesShape(validKey);
  internal.assertNotDeclaredSidecar(validKey);
  await internal.enforceWritePolicy(validKey);
  if (internal.mode !== "internal") {
    const { actorDid, isOp } = await internal.resolveActorContext();
    if (!isOp && actorDid !== payload.actorDid) {
      throw new OrbAuthError(
        `Upload ticket actor mismatch on storage rule '${spec.id}'`,
      );
    }
  }

  const bucket = internal.getBucket();

  if (!spec.allowActiveContent) {
    // 1 RTT: fetch ranged 512-byte probe + metadata together!
    const probeObj = await bucket.get(validKey, {
      range: { offset: 0, length: Math.min(payload.contentLength, 512) },
    });
    if (!probeObj) {
      throw new BucketAccessError(
        404,
        `Uploaded object not found at '${validKey}'`,
      );
    }
    // Note: if a mock bucket sets `size` to the ranged slice length instead of total size,
    // fall back to `head()` only when `probeObj.size < payload.contentLength` and `payload.contentLength > 512`.
    let meta: BucketObjectLike = probeObj;
    if (
      payload.contentLength > 512 &&
      !probeObj.range &&
      probeObj.size === 512
    ) {
      const h = await bucket.head(validKey);
      if (h) meta = h;
    }
    if (meta.size !== payload.contentLength) {
      await probeObj.body.cancel().catch(() => {});
      throw new OrbValidationError([
        {
          message: `Uploaded size (${meta.size}) does not match ticket contentLength (${payload.contentLength})`,
        },
      ]);
    }
    if (
      meta.customMetadata?.["orbit-rule"] &&
      meta.customMetadata["orbit-rule"] !== spec.id
    ) {
      await probeObj.body.cancel().catch(() => {});
      throw new OrbValidationError([
        {
          message: `Uploaded object provenance '${meta.customMetadata["orbit-rule"]}' does not match rule '${spec.id}'`,
        },
      ]);
    }
    const probeBuf = await probeObj.arrayBuffer();
    const probeBytes = new Uint8Array(
      probeBuf,
      0,
      Math.min(probeBuf.byteLength, 512),
    );
    if (sniffActiveMarkupBytes(probeBytes)) {
      const latest = await bucket.head(validKey).catch(() => null);
      if (latest && (!meta.etag || latest.etag === meta.etag)) {
        await bucket.delete(validKey).catch(() => {});
      }
      throw new OrbValidationError([
        {
          message: `Active markup polyglot quarantined on claimUpload for rule '${spec.id}'`,
        },
      ]);
    }
    return internal.mintReceipt(internal.mintKey(validKey), meta.size, meta, {
      httpMetadata: {
        contentType: meta.httpMetadata?.contentType ?? payload.contentType,
      },
    });
  }

  const head = await bucket.head(validKey);
  if (!head) {
    throw new BucketAccessError(
      404,
      `Uploaded object not found at '${validKey}'`,
    );
  }
  if (head.size !== payload.contentLength) {
    throw new OrbValidationError([
      {
        message: `Uploaded size (${head.size}) does not match ticket contentLength (${payload.contentLength})`,
      },
    ]);
  }
  if (
    head.customMetadata?.["orbit-rule"] &&
    head.customMetadata["orbit-rule"] !== spec.id
  ) {
    throw new OrbValidationError([
      {
        message: `Uploaded object provenance '${head.customMetadata["orbit-rule"]}' does not match rule '${spec.id}'`,
      },
    ]);
  }
  return internal.mintReceipt(internal.mintKey(validKey), head.size, head, {
    httpMetadata: {
      contentType: head.httpMetadata?.contentType ?? payload.contentType,
    },
  });
}

/**
 * Local Worker-signed upload backend for local `workerd` R2 disk bindings.
 * Pairs with `handleSignedLocalUpload` on the Worker's upload route.
 */
export function createSignedLocalUploadBackend(options: {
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

/**
 * S3 / Cloudflare R2 SigV4 presigned `PUT` backend using `@harrhy/orbit/aws4fetch`.
 * Enforces all 4 SigV4 hardening invariants + caches SigV4 signing keys (5→1 HMACs).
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
  const signingKeyCache = new Map<string, ArrayBuffer>();

  return {
    kind: "s3",
    async mintUploadUrl(input) {
      const encodedKey = input.r2Key
        .split("/")
        .map(encodeRfc3986Segment)
        .join("/");
      const url = new URL(
        `${baseEndpoint}/${encodeRfc3986Segment(options.bucket)}/${encodedKey}`,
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
        cache: signingKeyCache,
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
 * Streams via 512-byte polyglot probe + `FixedLengthStream(ticket.contentLength)`
 * (~64 KiB peak RAM even on 100 MiB uploads — zero full-body buffering).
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

  const compiled = compileStorageSpecs(options.specs).byId.get(ticket.ruleId);
  const spec = compiled?.spec;
  if (!spec || spec.bucketName !== ticket.bucketName) {
    return new Response("Unknown storage rule", { status: 400 });
  }

  const rawContentType = request.headers.get("content-type");
  const reqEssence = rawContentType
    ? parseStrictMimeEssence(rawContentType)
    : null;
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

  const existing = await bucket.head(ticket.r2Key);
  if (existing) {
    await request.body?.cancel().catch(() => {});
    return new Response("Object already exists", { status: 412 });
  }

  if (!request.body) {
    return new Response("Missing request body", { status: 400 });
  }

  let body: Uint8Array | ReadableStream<Uint8Array>;
  try {
    const probed = await probeAndBoundStream(request.body, {
      ruleId: spec.id,
      exactBytes: ticket.contentLength,
      sniffPassive: !spec.allowActiveContent,
    });
    body = probed.body;
  } catch (err) {
    const orbErr = OrbError.from(err);
    if (orbErr?.code === "payload_too_large") {
      return new Response(orbErr.message, { status: 413 });
    }
    if (err instanceof OrbValidationError) {
      return new Response(err.message, { status: 422 });
    }
    return new Response(
      orbErr?.message ?? "Body length does not match ticket contentLength",
      { status: orbErr?.status ?? 400 },
    );
  }

  try {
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
  } catch (err) {
    const orbErr = OrbError.from(err);
    if (orbErr) {
      return new Response(orbErr.message, { status: orbErr.status });
    }
    return new Response("Upload stream interrupted", { status: 400 });
  }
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
