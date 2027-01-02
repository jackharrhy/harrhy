/**
 * Orbit Storage Contract (`@harrhy/orbit/storage`)
 *
 * Write-time counterpart to `@harrhy/orbit/bucket-audit`. Uses the exact same
 * Lean-generated `IrBucketPrefixSpec` rules (`@harrhy/spec/bucket-layout`) to
 * enforce prefix ownership, child-prefix exclusion, write/read authorization,
 * active-content safety, MIME/extension allowlists, sidecar validity, DB-value
 * transform inversion, and canonical public URL minting at creation time.
 */

import {
  applyKeyTransform,
  deriveSidecarParentKeys,
  matchPrefixRule,
} from "./bucket-audit.ts";
import {
  BucketAccessError,
  copyBucketObject,
  moveBucketObject,
  validateBucketKey,
  type BucketCopyResult,
  type BucketGetOptions,
  type BucketHttpMetadata,
  type BucketLike,
  type BucketListPageLike,
  type BucketMoveResult,
  type BucketObjectBodyLike,
  type BucketObjectLike,
} from "./buckets.ts";
import type {
  IrBucketPrefixSpec,
  IrKeyTransform,
  IrWritePolicy,
} from "./codegen/types.ts";
import {
  isActiveAssetType,
  parseStrictMimeEssence,
  sniffActiveMarkupBytes,
} from "./http.ts";
import {
  assertValidTicketParams,
  createS3PresignBackend,
  createSignedLocalUploadBackend,
  handleSignedLocalUpload,
  signUploadTicket,
  verifyUploadTicket,
  type UploadTicket,
  type UploadTicketBackend,
  type UploadTicketBackendMintResult,
} from "./storage-tickets.ts";
import {
  extractNormalizedActorDid,
  isValidOrbDid,
  OrbAuthError,
  OrbValidationError,
} from "./types.ts";

export {
  BucketAccessError,
  createS3PresignBackend,
  createSignedLocalUploadBackend,
  handleSignedLocalUpload,
  OrbAuthError,
  OrbValidationError,
  type BucketGetOptions,
  type BucketLike,
  type UploadTicket,
  type UploadTicketBackend,
};

const BUCKET_KEY_BRAND: unique symbol = Symbol("orbit.BucketKey");
const STORAGE_DB_VALUE_BRAND: unique symbol = Symbol("orbit.StorageDbValue");
const BLOB_RECEIPT_BRAND: unique symbol = Symbol("orbit.BlobReceipt");

/** Unforgeable branded R2 object key guaranteed to belong to `RuleId`. */
export type BucketKey<RuleId extends string = string> = string & {
  readonly [BUCKET_KEY_BRAND]: RuleId;
};

/**
 * Zero-cost covariant branded DB column value guaranteed to conform to `RuleId`'s
 * Lean `BucketPrefixSpec` and `KeyTransform`. Minted by `BlobReceipt<R>.dbValue`
 * or validated synchronously via `parseStorageDbValue(specs, ruleId, raw)`.
 */
export type StorageDbValue<RuleId extends string = string> = string & {
  readonly [STORAGE_DB_VALUE_BRAND]: RuleId;
};

/** Explicit escape hatch for migrations and tests only. Prefer `receipt.dbValue` or `parseStorageDbValue`. */
export function unsafeStorageDbValue<RuleId extends string = string>(
  raw: string,
): StorageDbValue<RuleId> {
  return raw as StorageDbValue<RuleId>;
}

/** Frozen receipt returned by `StorageScope.put` / `putExistingKey` / `putSidecar`. */
export interface BlobReceipt<RuleId extends string = string> {
  readonly [BLOB_RECEIPT_BRAND]: true;
  readonly ruleId: RuleId;
  readonly bucketName: string;
  readonly r2Key: BucketKey<RuleId>;
  /** Value to persist in the owning DB column (inverse of Lean `KeyTransform`). */
  readonly dbValue: StorageDbValue<RuleId>;
  /** Canonical public URL derived from Lean `publicUrlPrefix`, or null for internal rules. */
  readonly publicUrl: string | null;
  readonly sizeBytes: number;
  readonly contentType: string;
  readonly etag: string | null;
}

export type StorageBody =
  | ReadableStream
  | ArrayBuffer
  | ArrayBufferView
  | string
  | Blob;

export interface StoragePutOptions {
  readonly httpMetadata?: BucketHttpMetadata;
  readonly customMetadata?: Record<string, string>;
  /** Optional raw user-supplied filename for defense-in-depth active-content checks. */
  readonly rawFilename?: string;
  /** Allow 0-byte bodies (default false). */
  readonly allowEmpty?: boolean;
  /** Optional hard upper bound on uploaded byte length (enforced even on ReadableStream). */
  readonly maxBytes?: number;
}

export interface StoragePutAndTrackOptions extends StoragePutOptions {
  /** What to do when `r2Key` already exists in R2. Defaults to `"overwrite"`. */
  readonly onConflict?: "overwrite" | "reject";
}

export interface StoragePutSidecarOptions extends StoragePutOptions {
  /** Allow writing a sidecar before the parent exists (for batch imports). Defaults to false. */
  readonly allowMissingParent?: boolean;
}

export interface BuiltStorageKey<RuleId extends string = string> {
  readonly r2Key: BucketKey<RuleId>;
  readonly dbValue: StorageDbValue<RuleId>;
  readonly publicUrl: string | null;
}

export type StorageCopyResult<RuleId extends string = string> =
  BucketCopyResult & BuiltStorageKey<RuleId>;

export type StorageMoveResult<RuleId extends string = string> =
  BucketMoveResult & BuiltStorageKey<RuleId>;

export interface StorageKeyInputShape {
  readonly name?: string;
  readonly path?: string;
  readonly segment?: string;
  readonly scope?: string;
  readonly partition?: string;
  readonly leaf?: string;
}

export interface StorageCapabilityCheck<TPrincipal = unknown> {
  readonly principal: TPrincipal;
  readonly actorDid: string;
  readonly modelId: string;
  readonly objectType: string;
  readonly relation: string;
  readonly targetKind: "systemOrStatic" | "fromLeadingSegment" | "anyInstance";
  readonly objectId: string | null;
  readonly ruleId: string;
}

export interface StorageContractConfig<TPrincipal = unknown> {
  readonly specs: readonly IrBucketPrefixSpec[];
  readonly resolveBucket: (bucketName: string) => BucketLike | null;
  readonly resolveActorDid?: (
    principal: TPrincipal,
  ) => Promise<string | null> | string | null;
  readonly operatorDid?: string | null;
  readonly isOperator?: (
    principal: TPrincipal,
    actorDid: string,
  ) => Promise<boolean> | boolean;
  /** Enforce W3C/ATProto DID syntax (`did:<method>:<id>`) on resolved actor IDs. Defaults to `true`. */
  readonly validateActorDid?: boolean;
  readonly resolveActorSegment?: (
    principal: TPrincipal,
    actorDid: string,
    ruleId: string,
  ) => Promise<string | null> | string | null;
  readonly checkCapability?: (
    check: StorageCapabilityCheck<TPrincipal>,
  ) => Promise<boolean> | boolean;
  /** Optional HMAC-SHA256 secret (>= 16 chars) enabling `mintUploadTicket` / `claimUpload`. */
  readonly ticketSecret?: string;
  /** Optional pluggable upload-ticket backend resolver (local Worker-signed or S3 presigned). */
  readonly resolveUploadTicketBackend?: (
    bucketName: string,
  ) => UploadTicketBackend | null;
}

export interface MintUploadTicketOptions {
  readonly contentType: string;
  readonly contentLength: number;
  readonly rawFilename?: string;
  readonly expiresInSeconds?: number;
}

export interface MintedUploadTicket<RuleId extends string = string>
  extends BuiltStorageKey<RuleId>, UploadTicketBackendMintResult {
  readonly ticket: UploadTicket<RuleId>;
  readonly expiresAt: number;
}

/** Read-only public scope for rules with `publicUrlPrefix != null`, jailed to `spec.prefix` & child-prefix exclusion. */
export interface PublicReadStorageScope<RuleId extends string = string> {
  readonly ruleId: RuleId;
  readonly spec: IrBucketPrefixSpec;
  get(
    r2Key: string,
    options?: BucketGetOptions,
  ): Promise<BucketObjectBodyLike | null>;
  head(r2Key: string): Promise<BucketObjectLike | null>;
  list(options?: {
    readonly subPrefix?: string;
    readonly delimiter?: string;
    readonly limit?: number;
    readonly cursor?: string;
  }): Promise<BucketListPageLike>;
  listAll(options?: {
    readonly subPrefix?: string;
    readonly pageSize?: number;
  }): AsyncGenerator<BucketObjectLike>;
}

export interface StorageScope<
  RuleId extends string = string,
  TKeyInput = StorageKeyInputShape,
> {
  readonly ruleId: RuleId;
  readonly spec: IrBucketPrefixSpec;
  /** Pure synchronous key formatter & shape validator (no auth check). */
  formatKey(input: TKeyInput): BuiltStorageKey<RuleId>;
  buildKey(input: TKeyInput): Promise<BuiltStorageKey<RuleId>>;
  adoptKey(rawFullR2Key: string): Promise<BuiltStorageKey<RuleId>>;
  put(
    input: TKeyInput,
    body: StorageBody,
    options?: StoragePutOptions,
  ): Promise<BlobReceipt<RuleId>>;
  putAndTrack<T>(
    input: TKeyInput,
    body: StorageBody,
    options: StoragePutAndTrackOptions,
    trackFn: (receipt: BlobReceipt<RuleId>) => Promise<T>,
  ): Promise<{ readonly receipt: BlobReceipt<RuleId>; readonly tracked: T }>;
  putExistingKey(
    fullR2Key: string,
    body: StorageBody,
    options?: StoragePutOptions,
  ): Promise<BlobReceipt<RuleId>>;
  putSidecar(
    parentKey: BucketKey<RuleId> | string,
    candidateSidecarKey: string,
    body: StorageBody,
    options?: StoragePutSidecarOptions,
  ): Promise<BlobReceipt<RuleId>>;
  mintUploadTicket(
    input: TKeyInput,
    options: MintUploadTicketOptions,
  ): Promise<MintedUploadTicket<RuleId>>;
  claimUpload(ticket: UploadTicket<RuleId> | string): Promise<BlobReceipt<RuleId>>;
  copyObject(
    fromKey: string,
    toKey: string,
    options?: { readonly overwrite?: boolean },
  ): Promise<StorageCopyResult<RuleId>>;
  moveObject(
    fromKey: string,
    toKey: string,
    options?: { readonly overwrite?: boolean },
  ): Promise<StorageMoveResult<RuleId>>;
  delete(r2Key: string): Promise<void>;
  deleteMany(r2Keys: readonly string[]): Promise<void>;
  get(
    r2Key: string,
    options?: BucketGetOptions,
  ): Promise<BucketObjectBodyLike | null>;
  head(r2Key: string): Promise<BucketObjectLike | null>;
  list(options?: {
    readonly subPrefix?: string;
    readonly delimiter?: string;
    readonly limit?: number;
    readonly cursor?: string;
  }): Promise<BucketListPageLike>;
  listAll(options?: {
    readonly subPrefix?: string;
    readonly pageSize?: number;
  }): AsyncGenerator<BucketObjectLike>;
}

export interface StorageContract<
  TPrincipal = unknown,
  TKeyInputByRule extends object = Record<string, StorageKeyInputShape>,
> {
  /** Opens a user/operator-authenticated scope. Unconditionally rejects `orbInternal` rules. */
  openScope<R extends keyof TKeyInputByRule & string>(
    ruleId: R,
    principal: TPrincipal,
  ): StorageScope<R, TKeyInputByRule[R]>;
  /** Opens an internal Orb alarm/store scope. Only accepts `orbInternal` rules. */
  openInternalScope<R extends keyof TKeyInputByRule & string>(
    ruleId: R,
  ): StorageScope<R, TKeyInputByRule[R]>;
  /**
   * Opens an unauthenticated read-only scope for rules that explicitly expose `publicUrlPrefix`.
   * Rejects private rules (`publicUrlPrefix == null`) and enforces prefix + child-prefix exclusion.
   */
  openPublicReadScope<R extends keyof TKeyInputByRule & string>(
    ruleId: R,
  ): PublicReadStorageScope<R>;
}

export function isBlobReceipt<RuleId extends string = string>(
  value: unknown,
): value is BlobReceipt<RuleId> {
  return Boolean(
    value &&
    typeof value === "object" &&
    (value as Record<symbol, unknown>)[BLOB_RECEIPT_BRAND] === true,
  );
}

/** Inverse of Lean `KeyTransform` — maps a physical R2 key back to its DB column value. */
export function invertKeyTransform(
  r2Key: string,
  transform: IrKeyTransform,
): string {
  if (transform.kind === "identity") return r2Key;
  if (r2Key.startsWith(transform.toPrefix)) {
    return `${transform.fromPrefix}${r2Key.slice(transform.toPrefix.length)}`;
  }
  return r2Key;
}

function getUniformTransform(spec: IrBucketPrefixSpec): IrKeyTransform {
  if (spec.ownership.kind === "staticAssets") return { kind: "identity" };
  return spec.ownership.sources[0]?.transform ?? { kind: "identity" };
}

function encodePathSegments(relPath: string): string {
  return relPath
    .split("/")
    .map((seg) =>
      encodeURIComponent(seg).replace(
        /[!'()*]/g,
        (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
      ),
    )
    .join("/");
}

function buildPublicUrl(
  spec: IrBucketPrefixSpec,
  r2Key: string,
): string | null {
  const urlPrefix = spec.publicUrlPrefix ?? null;
  if (!urlPrefix) return null;
  const rel = spec.prefix ? r2Key.slice(spec.prefix.length) : r2Key;
  return `${urlPrefix}${encodePathSegments(rel)}`;
}

function assertSingleSegment(value: string, label: string): string {
  const trimmed = value.trim();
  if (!trimmed || trimmed.includes("/") || trimmed.includes("\\")) {
    throw new OrbValidationError([
      { message: `${label} must be a single non-empty path segment` },
    ]);
  }
  if (trimmed === "." || trimmed === "..") {
    throw new OrbValidationError([
      { message: `${label} cannot be '.' or '..'` },
    ]);
  }
  return trimmed;
}

function assertRelativePath(value: string, label: string): string {
  const trimmed = value.trim().replace(/^\/+/, "");
  if (!trimmed) {
    throw new OrbValidationError([{ message: `${label} cannot be empty` }]);
  }
  return trimmed;
}

const ISO_DAY_RE = /^(\d{4})-(\d{2})-(\d{2})(?:\.[A-Za-z0-9._-]+)?$/;
const SLASH_YMD_RE = /^(\d{4})\/(\d{2})\/(\d{2})(?:\/[A-Za-z0-9._/-]+)?$/;

function isValidCalendarDate(yStr: string, mStr: string, dStr: string): boolean {
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

function buildRelativeKeyForShape(
  spec: IrBucketPrefixSpec,
  input: StorageKeyInputShape,
): { relKey: string; leadingSegment: string | null } {
  const shape = spec.keyShape ?? { kind: "nestedPath" as const };

  if (shape.kind === "flatFile") {
    const name = assertSingleSegment(input.name ?? "", "name");
    return { relKey: name, leadingSegment: null };
  }

  if (shape.kind === "nestedPath") {
    const rel = assertRelativePath(input.path ?? "", "path");
    return { relKey: rel, leadingSegment: null };
  }

  if (shape.kind === "scopedSegment") {
    const seg = assertSingleSegment(input.segment ?? "", shape.segmentName);
    const rel = assertRelativePath(input.path ?? "", "path");
    return { relKey: `${seg}/${rel}`, leadingSegment: seg };
  }

  // timePartitioned
  const partition = (input.partition ?? "").trim();
  if (shape.style === "isoDay") {
    const m = ISO_DAY_RE.exec(partition);
    if (!m || !isValidCalendarDate(m[1]!, m[2]!, m[3]!)) {
      throw new OrbValidationError([
        {
          message: `partition '${partition}' must be a valid calendar date YYYY-MM-DD (or YYYY-MM-DD.ext)`,
        },
      ]);
    }
  } else {
    const m = SLASH_YMD_RE.exec(partition);
    if (!m || !isValidCalendarDate(m[1]!, m[2]!, m[3]!)) {
      throw new OrbValidationError([
        {
          message: `partition '${partition}' must be a valid calendar date YYYY/MM/DD[/...]`,
        },
      ]);
    }
  }

  const leaf = input.leaf ? assertRelativePath(input.leaf, "leaf") : null;
  const datePart = leaf ? `${partition}/${leaf}` : partition;

  if (shape.scopeSegment) {
    const scope = assertSingleSegment(input.scope ?? "", shape.scopeSegment);
    return { relKey: `${scope}/${datePart}`, leadingSegment: scope };
  }
  return { relKey: datePart, leadingSegment: null };
}

function assertKeyMatchesShape(
  spec: IrBucketPrefixSpec,
  fullR2Key: string,
): void {
  const shape = spec.keyShape ?? { kind: "nestedPath" as const };
  const rel = spec.prefix ? fullR2Key.slice(spec.prefix.length) : fullR2Key;
  if (!rel) {
    throw new OrbValidationError([
      { message: `Key '${fullR2Key}' has empty relative path under '${spec.id}'` },
    ]);
  }
  if (shape.kind === "flatFile") {
    if (rel.includes("/")) {
      throw new OrbValidationError([
        { message: `Key '${fullR2Key}' must be a flat filename under '${spec.id}'` },
      ]);
    }
    return;
  }
  if (shape.kind === "nestedPath") {
    return;
  }
  if (shape.kind === "scopedSegment") {
    const slash = rel.indexOf("/");
    if (slash <= 0 || slash === rel.length - 1) {
      throw new OrbValidationError([
        {
          message: `Key '${fullR2Key}' must include leading '${shape.segmentName}/<path>' under '${spec.id}'`,
        },
      ]);
    }
    return;
  }
  // timePartitioned
  let dateAndLeaf = rel;
  if (shape.scopeSegment) {
    const slash = rel.indexOf("/");
    if (slash <= 0 || slash === rel.length - 1) {
      throw new OrbValidationError([
        {
          message: `Key '${fullR2Key}' must include leading '${shape.scopeSegment}/<partition>' under '${spec.id}'`,
        },
      ]);
    }
    dateAndLeaf = rel.slice(slash + 1);
  }
  if (shape.style === "isoDay") {
    const firstPart = dateAndLeaf.split("/")[0] ?? "";
    const m = ISO_DAY_RE.exec(firstPart);
    if (!m || !isValidCalendarDate(m[1]!, m[2]!, m[3]!)) {
      throw new OrbValidationError([
        {
          message: `Key '${fullR2Key}' partition '${firstPart}' must be a valid calendar date YYYY-MM-DD under '${spec.id}'`,
        },
      ]);
    }
  } else {
    const m = SLASH_YMD_RE.exec(dateAndLeaf);
    if (!m || !isValidCalendarDate(m[1]!, m[2]!, m[3]!)) {
      throw new OrbValidationError([
        {
          message: `Key '${fullR2Key}' must start with a valid calendar date YYYY/MM/DD/... under '${spec.id}'`,
        },
      ]);
    }
  }
}

function normalizeStreamChunk(value: unknown, ruleId: string): Uint8Array {
  if (value instanceof Uint8Array) return value;
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (typeof value === "string") return new TextEncoder().encode(value);
  throw new OrbValidationError([
    {
      message: `Unsupported ReadableStream chunk type '${typeof value}' on storage rule '${ruleId}'`,
    },
  ]);
}

function resolveEffectiveMaxBytes(
  spec: IrBucketPrefixSpec,
  callerMaxBytes?: number,
): number | undefined {
  const specMax =
    typeof spec.maxBytes === "number" && spec.maxBytes > 0
      ? spec.maxBytes
      : undefined;
  if (specMax !== undefined && callerMaxBytes !== undefined) {
    return Math.min(specMax, callerMaxBytes);
  }
  return specMax ?? callerMaxBytes;
}

function assertPassiveBodyBytes(
  spec: IrBucketPrefixSpec,
  bytes: Uint8Array,
  mode: "primary" | "sidecar",
): void {
  if ((mode === "sidecar" || !spec.allowActiveContent) && sniffActiveMarkupBytes(bytes)) {
    throw new OrbValidationError([
      {
        message: `Active markup polyglot bytes blocked by storage rule '${spec.id}'`,
      },
    ]);
  }
}

/**
 * Normalizes and validates body size and active-markup polyglot bytes for strings,
 * buffers, Blobs, and ReadableStreams:
 * - Encodes string once to `Uint8Array` (avoiding double allocation).
 * - Coalesces initial chunks up to `min(streamLen, 512)` bytes on `ReadableStream`
 *   to block 0-byte streams and split-chunk polyglots before `bucket.put`.
 * - Single-chunk / small (≤512 B) streams collapse directly to a `Uint8Array` (workerd-safe).
 * - Enforces Lean `spec.maxBytes` (and optional tighter `options.maxBytes`) across all body types.
 */
async function prepareBodyForPut(
  spec: IrBucketPrefixSpec,
  body: StorageBody,
  options?: StoragePutOptions,
  mode: "primary" | "sidecar" = "primary",
): Promise<{
  readonly normalizedBody: StorageBody;
  readonly knownSize: number | null;
}> {
  const allowEmpty = options?.allowEmpty === true;
  const maxBytes = resolveEffectiveMaxBytes(spec, options?.maxBytes);

  if (typeof body === "string") {
    if (!allowEmpty && body.length === 0) {
      throw new OrbValidationError([
        { message: `Empty 0-byte upload rejected by storage rule '${spec.id}'` },
      ]);
    }
    const encoded = new TextEncoder().encode(body);
    if (maxBytes !== undefined && encoded.byteLength > maxBytes) {
      throw new BucketAccessError(
        413,
        `Upload exceeds maximum allowed size (${maxBytes} bytes) for '${spec.id}'`,
      );
    }
    assertPassiveBodyBytes(spec, encoded, mode);
    return { normalizedBody: encoded, knownSize: encoded.byteLength };
  }

  if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) {
    const len = body.byteLength;
    if (!allowEmpty && len <= 0) {
      throw new OrbValidationError([
        { message: `Empty 0-byte upload rejected by storage rule '${spec.id}'` },
      ]);
    }
    if (maxBytes !== undefined && len > maxBytes) {
      throw new BucketAccessError(
        413,
        `Upload exceeds maximum allowed size (${maxBytes} bytes) for '${spec.id}'`,
      );
    }
    const probeBytes =
      body instanceof Uint8Array
        ? body
        : ArrayBuffer.isView(body)
          ? new Uint8Array(body.buffer, body.byteOffset, Math.min(body.byteLength, 512))
          : new Uint8Array(body, 0, Math.min(body.byteLength, 512));
    assertPassiveBodyBytes(spec, probeBytes, mode);
    return { normalizedBody: body, knownSize: len };
  }

  if (body instanceof Blob) {
    if (!allowEmpty && body.size <= 0) {
      throw new OrbValidationError([
        { message: `Empty 0-byte upload rejected by storage rule '${spec.id}'` },
      ]);
    }
    if (maxBytes !== undefined && body.size > maxBytes) {
      throw new BucketAccessError(
        413,
        `Upload exceeds maximum allowed size (${maxBytes} bytes) for '${spec.id}'`,
      );
    }
    if (mode === "sidecar" || !spec.allowActiveContent) {
      const headBuf = await body.slice(0, 512).arrayBuffer();
      assertPassiveBodyBytes(spec, new Uint8Array(headBuf), mode);
    }
    return { normalizedBody: body, knownSize: body.size };
  }

  // ReadableStream: coalesce initial chunks up to 512 bytes (closes split-chunk polyglot bypass!)
  const reader = body.getReader();
  let totalRead = 0;
  const initialChunks: Uint8Array[] = [];
  let streamEnded = false;

  try {
    while (totalRead < 512) {
      const { done, value } = await reader.read();
      if (done) {
        streamEnded = true;
        break;
      }
      const chunk = normalizeStreamChunk(value, spec.id);
      if (chunk.byteLength === 0) continue;
      totalRead += chunk.byteLength;
      if (maxBytes !== undefined && totalRead > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new BucketAccessError(
          413,
          `Upload exceeds maximum allowed size (${maxBytes} bytes) for '${spec.id}'`,
        );
      }
      initialChunks.push(chunk);
    }
    // Check if the stream ends immediately after the initial read when single-chunk
    if (!streamEnded && initialChunks.length === 1 && totalRead >= 512) {
      const { done, value } = await reader.read();
      if (done) {
        streamEnded = true;
      } else {
        const chunk = normalizeStreamChunk(value, spec.id);
        if (chunk.byteLength > 0) {
          totalRead += chunk.byteLength;
          if (maxBytes !== undefined && totalRead > maxBytes) {
            await reader.cancel().catch(() => {});
            throw new BucketAccessError(
              413,
              `Upload exceeds maximum allowed size (${maxBytes} bytes) for '${spec.id}'`,
            );
          }
          initialChunks.push(chunk);
        }
      }
    }
  } catch (err) {
    await reader.cancel().catch(() => {});
    throw err;
  }

  if (initialChunks.length === 0) {
    if (!allowEmpty) {
      throw new OrbValidationError([
        { message: `Empty 0-byte stream rejected by storage rule '${spec.id}'` },
      ]);
    }
    return { normalizedBody: new Uint8Array(0), knownSize: 0 };
  }

  // Build up to 512-byte contiguous probe for active-markup sniffing
  const probeLen = Math.min(totalRead, 512);
  let probeBytes: Uint8Array;
  if (initialChunks.length === 1) {
    probeBytes = initialChunks[0]!.subarray(0, probeLen);
  } else {
    probeBytes = new Uint8Array(probeLen);
    let off = 0;
    for (const c of initialChunks) {
      if (off >= probeLen) break;
      const take = Math.min(c.byteLength, probeLen - off);
      probeBytes.set(c.subarray(0, take), off);
      off += take;
    }
  }
  try {
    assertPassiveBodyBytes(spec, probeBytes, mode);
  } catch (err) {
    await reader.cancel().catch(() => {});
    throw err;
  }

  // If the entire stream finished during the initial probe, return a single Uint8Array directly (workerd-safe!)
  if (streamEnded) {
    if (initialChunks.length === 1) {
      return {
        normalizedBody: initialChunks[0]!,
        knownSize: initialChunks[0]!.byteLength,
      };
    }
    const merged = new Uint8Array(totalRead);
    let off = 0;
    for (const c of initialChunks) {
      merged.set(c, off);
      off += c.byteLength;
    }
    return { normalizedBody: merged, knownSize: merged.byteLength };
  }

  const boundedStream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of initialChunks) controller.enqueue(c);
    },
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          controller.close();
          return;
        }
        const chunk = normalizeStreamChunk(value, spec.id);
        if (chunk.byteLength === 0) return;
        totalRead += chunk.byteLength;
        if (maxBytes !== undefined && totalRead > maxBytes) {
          await reader.cancel().catch(() => {});
          controller.error(
            new BucketAccessError(
              413,
              `Upload exceeds maximum allowed size (${maxBytes} bytes) for '${spec.id}'`,
            ),
          );
          return;
        }
        controller.enqueue(chunk);
      } catch (err) {
        await reader.cancel().catch(() => {});
        controller.error(err);
      }
    },
    async cancel(reason) {
      await reader.cancel(reason).catch(() => {});
    },
  });

  return { normalizedBody: boundedStream, knownSize: null };
}

interface EnrichedPutOptions extends StoragePutOptions {
  readonly intrinsicFileName?: string;
  readonly intrinsicBlobType?: string;
}

/** Auto-populates `httpMetadata.contentType` and `rawFilename` from Web `File`/`Blob` bodies, preserving intrinsic metadata for safety checks. */
function enrichPutOptionsFromBody(
  body: StorageBody,
  options?: StoragePutOptions,
): EnrichedPutOptions {
  if (!(body instanceof Blob)) {
    const contentType =
      options?.httpMetadata?.contentType ?? "application/octet-stream";
    return {
      ...options,
      httpMetadata: { ...options?.httpMetadata, contentType },
    };
  }
  const blobType = body.type?.trim() || undefined;
  const fileName =
    typeof File !== "undefined" && body instanceof File ? body.name : undefined;
  const contentType =
    options?.httpMetadata?.contentType ?? blobType ?? "application/octet-stream";
  return {
    ...options,
    intrinsicFileName: fileName,
    intrinsicBlobType: blobType,
    rawFilename: options?.rawFilename ?? fileName,
    httpMetadata: { ...options?.httpMetadata, contentType },
  };
}

const CUSTOM_META_KEY_RE = /^[A-Za-z0-9_-]{1,128}$/;
const HEADER_UNSAFE_RE = /[\r\n\x00-\x08\x0b\x0c\x0e-\x1f\x7f]|[^\x20-\x7e]/;

const ORBIT_RULE_META_KEY = "orbit-rule";

function buildStampedCustomMetadata(
  spec: IrBucketPrefixSpec,
  customMetadata?: Record<string, string>,
): Record<string, string> {
  return {
    ...(customMetadata ?? {}),
    [ORBIT_RULE_META_KEY]: spec.id,
  };
}

function assertMetadataHeadersSafe(
  spec: IrBucketPrefixSpec,
  options?: StoragePutOptions,
): void {
  // Always account for the automatic `x-amz-meta-orbit-rule` provenance header in the 2048-byte budget
  let totalBytes = ORBIT_RULE_META_KEY.length + spec.id.length;
  if (options?.customMetadata) {
    for (const [k, v] of Object.entries(options.customMetadata)) {
      if (k.toLowerCase() === ORBIT_RULE_META_KEY) {
        throw new OrbValidationError([
          {
            message: `customMetadata key '${k}' is reserved for Orbit rule provenance on '${spec.id}'`,
          },
        ]);
      }
      if (!CUSTOM_META_KEY_RE.test(k)) {
        throw new OrbValidationError([
          {
            message: `Invalid customMetadata key '${k}' on storage rule '${spec.id}' (must match [A-Za-z0-9_-]{1,128})`,
          },
        ]);
      }
      if (typeof v !== "string" || HEADER_UNSAFE_RE.test(v)) {
        throw new OrbValidationError([
          {
            message: `Invalid customMetadata value for '${k}' on storage rule '${spec.id}' (must be printable ASCII without CR/LF)`,
          },
        ]);
      }
      totalBytes += k.length + v.length;
    }
    if (totalBytes > 2048) {
      throw new OrbValidationError([
        {
          message: `customMetadata exceeds 2048-byte limit on storage rule '${spec.id}'`,
        },
      ]);
    }
  }
  const httpMeta = options?.httpMetadata;
  if (httpMeta) {
    for (const field of [
      "contentType",
      "contentLanguage",
      "contentDisposition",
      "contentEncoding",
      "cacheControl",
    ] as const) {
      const val = httpMeta[field];
      if (val !== undefined && HEADER_UNSAFE_RE.test(val)) {
        throw new OrbValidationError([
          {
            message: `Invalid httpMetadata.${field} on storage rule '${spec.id}' (must be printable ASCII without CR/LF)`,
          },
        ]);
      }
    }
  }
}

/**
 * Pure synchronous validator for DB column values crossing RPC, `<form>`, or Drizzle `eq()` boundaries.
 * Applies `KeyTransform`, verifies prefix ownership, child-prefix exclusion, `BlobKeyShape`,
 * non-sidecar status, and passive filename/extension rules before returning `StorageDbValue<R>`.
 */
export function parseStorageDbValue<RuleId extends string>(
  specs: readonly IrBucketPrefixSpec[],
  ruleId: RuleId,
  rawDbValue: string,
): StorageDbValue<RuleId> {
  const spec = specs.find((s) => s.id === ruleId);
  if (!spec) {
    throw new OrbValidationError([
      { message: `Unknown bucket prefix rule: ${ruleId}` },
    ]);
  }
  const trimmed = rawDbValue.trim();
  if (!trimmed) {
    throw new OrbValidationError([
      { message: `Storage DB value for '${ruleId}' cannot be empty` },
    ]);
  }
  const transform = getUniformTransform(spec);
  const fullR2Key = applyKeyTransform(trimmed, transform);
  const validKey = validateBucketKey(fullR2Key, "write");
  if (
    validKey.startsWith("/") ||
    validKey.endsWith("/") ||
    validKey.includes("//") ||
    /[?#\uff0f\uff0e]/.test(validKey) ||
    /%(?:2e|2f|5c|00)/i.test(validKey)
  ) {
    throw new OrbValidationError([
      { message: `Invalid storage key '${fullR2Key}' for rule '${ruleId}'` },
    ]);
  }
  const owner = matchPrefixRule(specs, spec.bucketName, validKey);
  if (!owner || owner.id !== spec.id) {
    throw new OrbValidationError([
      {
        message: `Key '${validKey}' belongs to rule '${owner?.id ?? "unclaimed"}', not '${spec.id}'`,
      },
    ]);
  }
  assertKeyMatchesShape(spec, validKey);
  if (spec.ownership.kind === "tracked" && spec.ownership.sidecars.length > 0) {
    if (deriveSidecarParentKeys(validKey, spec.ownership.sidecars).length > 0) {
      throw new OrbValidationError([
        {
          message: `Key '${validKey}' is a declared sidecar in rule '${spec.id}'`,
        },
      ]);
    }
  }
  if (!spec.allowActiveContent && isActiveAssetType({ filename: validKey })) {
    throw new OrbValidationError([
      { message: `Active content key blocked by storage rule '${spec.id}'` },
    ]);
  }
  const allowedExts = spec.allowedExtensions ?? [];
  if (allowedExts.length > 0) {
    const leaf = validKey.split("/").pop()?.toLowerCase() ?? "";
    const ok = allowedExts.some((ext) => {
      const lowerExt = ext.toLowerCase();
      return leaf.length > lowerExt.length && leaf.endsWith(lowerExt);
    });
    if (!ok) {
      throw new OrbValidationError([
        {
          message: `File extension on '${validKey}' is not allowed by storage rule '${spec.id}' (allowed: ${allowedExts.join(", ")})`,
        },
      ]);
    }
  }
  return invertKeyTransform(validKey, transform) as StorageDbValue<RuleId>;
}

/**
 * Instantiates a Lean-backed Orbit Storage Contract for a worker or test harness.
 */
export function createStorageContract<
  TPrincipal = unknown,
  TKeyInputByRule extends object = Record<string, StorageKeyInputShape>,
>(
  config: StorageContractConfig<TPrincipal>,
): StorageContract<TPrincipal, TKeyInputByRule> {
  const specsById = new Map<string, IrBucketPrefixSpec>(
    config.specs.map((s) => [s.id, s]),
  );
  const resolveActorDid =
    config.resolveActorDid ??
    ((p: TPrincipal) => extractNormalizedActorDid(p));

  function getSpec(ruleId: string): IrBucketPrefixSpec {
    const spec = specsById.get(ruleId);
    if (!spec) {
      throw new OrbValidationError([
        { message: `Unknown bucket prefix rule: ${ruleId}` },
      ]);
    }
    return spec;
  }

  function getBucket(spec: IrBucketPrefixSpec): BucketLike {
    const bucket = config.resolveBucket(spec.bucketName);
    if (!bucket) {
      throw new BucketAccessError(
        503,
        `Bucket '${spec.bucketName}' is not bound on this host`,
      );
    }
    return bucket;
  }

  const ENCODED_TRAVERSAL_RE = /%(?:2e|2f|5c|00)/i;

  function assertKeyOwnedByRule(
    spec: IrBucketPrefixSpec,
    rawKey: string,
    mode: "read" | "write" = "write",
  ): string {
    const key = validateBucketKey(rawKey, mode);
    // Unconditionally block leading/trailing slashes, empty segments, query/fragment chars,
    // fullwidth slash/dot, and percent-encoded traversal even in "read" mode so root rules
    // (prefix: "") can never bypass child-prefix exclusion via "/admin/secret.json".
    if (
      key.startsWith("/") ||
      key.endsWith("/") ||
      key.includes("//") ||
      /[?#\uff0f\uff0e]/.test(key) ||
      ENCODED_TRAVERSAL_RE.test(key)
    ) {
      throw new OrbValidationError([
        {
          message: `Invalid key '${key}' on storage rule '${spec.id}'`,
        },
      ]);
    }
    const owner = matchPrefixRule(config.specs, spec.bucketName, key);
    if (!owner || owner.id !== spec.id) {
      throw new OrbValidationError([
        {
          message: `Key '${key}' belongs to rule '${owner?.id ?? "unclaimed"}', not '${spec.id}'`,
        },
      ]);
    }
    return key;
  }

  function assertNotDeclaredSidecar(
    spec: IrBucketPrefixSpec,
    r2Key: string,
  ): void {
    if (spec.ownership.kind !== "tracked" || spec.ownership.sidecars.length === 0) {
      return;
    }
    const parents = deriveSidecarParentKeys(r2Key, spec.ownership.sidecars);
    if (parents.length > 0) {
      throw new OrbValidationError([
        {
          message: `Key '${r2Key}' is a declared sidecar in rule '${spec.id}'; write sidecars via putSidecar(parentKey, sidecarKey, body)`,
        },
      ]);
    }
  }

  function assertContentSafety(
    spec: IrBucketPrefixSpec,
    r2Key: string,
    options?: EnrichedPutOptions,
    mode: "primary" | "sidecar" = "primary",
  ): void {
    assertMetadataHeadersSafe(spec, options);
    const rawContentType = options?.httpMetadata?.contentType;
    let essence: string | null = null;

    if (rawContentType !== undefined) {
      essence = parseStrictMimeEssence(rawContentType);
      if (!essence) {
        throw new OrbValidationError([
          {
            message: `Invalid or malformed Content-Type '${rawContentType}' on storage rule '${spec.id}'`,
          },
        ]);
      }
    }

    // Sidecars (previews/thumbnails/metadata JSON) must ALWAYS be passive even when parent rule allows active content
    const mustBePassive = mode === "sidecar" || !spec.allowActiveContent;
    if (mustBePassive) {
      if (
        isActiveAssetType({ filename: r2Key, contentType: rawContentType }) ||
        (options?.rawFilename &&
          isActiveAssetType({
            filename: options.rawFilename,
            contentType: rawContentType,
          })) ||
        (options?.intrinsicFileName &&
          isActiveAssetType({
            filename: options.intrinsicFileName,
            contentType: options.intrinsicBlobType ?? rawContentType,
          })) ||
        (options?.intrinsicBlobType &&
          isActiveAssetType({
            filename: r2Key,
            contentType: options.intrinsicBlobType,
          }))
      ) {
        throw new OrbValidationError([
          {
            message: `Active content upload blocked by storage rule '${spec.id}'`,
          },
        ]);
      }
    }

    if (mode === "sidecar") return;

    const allowedMimes = spec.allowedContentTypes ?? [];
    if (allowedMimes.length > 0) {
      if (!essence) {
        throw new OrbValidationError([
          {
            message: `Content-Type is required by storage rule '${spec.id}' (allowed: ${allowedMimes.join(", ")})`,
          },
        ]);
      }
      const mimeOk = allowedMimes.some((allowed) =>
        allowed.endsWith("/")
          ? essence!.startsWith(allowed.toLowerCase())
          : essence === allowed.toLowerCase(),
      );
      if (!mimeOk) {
        throw new OrbValidationError([
          {
            message: `Content-Type '${rawContentType}' is not allowed by storage rule '${spec.id}' (allowed: ${allowedMimes.join(", ")})`,
          },
        ]);
      }
    }

    const allowedExts = spec.allowedExtensions ?? [];
    if (allowedExts.length > 0) {
      const leaf = r2Key.split("/").pop()?.toLowerCase() ?? "";
      const keyExtOk = allowedExts.some((ext) => {
        const lowerExt = ext.toLowerCase();
        return leaf.length > lowerExt.length && leaf.endsWith(lowerExt);
      });
      const rawLeaf = options?.rawFilename?.split(/[/\\]/).pop()?.toLowerCase();
      const rawExtOk =
        !rawLeaf ||
        allowedExts.some((ext) => {
          const lowerExt = ext.toLowerCase();
          return rawLeaf.length > lowerExt.length && rawLeaf.endsWith(lowerExt);
        });
      if (!keyExtOk || !rawExtOk) {
        throw new OrbValidationError([
          {
            message: `File extension on '${r2Key}' is not allowed by storage rule '${spec.id}' (allowed: ${allowedExts.join(", ")})`,
          },
        ]);
      }
    }
  }

  async function resolveActorContext(
    spec: IrBucketPrefixSpec,
    principal: TPrincipal | undefined,
  ): Promise<{ actorDid: string; isOp: boolean }> {
    const rawActorDid = await resolveActorDid(principal as TPrincipal);
    const actorDid = typeof rawActorDid === "string" ? rawActorDid.trim() : "";
    if (!actorDid) {
      throw new OrbAuthError(
        `Authentication required for storage rule '${spec.id}'`,
      );
    }
    if (config.validateActorDid !== false && !isValidOrbDid(actorDid)) {
      throw new OrbAuthError(
        `Invalid actor DID '${actorDid}' for storage rule '${spec.id}'`,
      );
    }
    const normalizedOperatorDid = config.operatorDid?.trim() || null;
    const isOp = config.isOperator
      ? Boolean(await config.isOperator(principal as TPrincipal, actorDid))
      : Boolean(normalizedOperatorDid && actorDid === normalizedOperatorDid);
    return { actorDid, isOp };
  }

  async function enforceWritePolicy(
    spec: IrBucketPrefixSpec,
    mode: "user" | "internal",
    principal: TPrincipal | undefined,
    leadingSegment: string | null,
  ): Promise<void> {
    const policy: IrWritePolicy = spec.writePolicy ?? { kind: "operator" };

    if (policy.kind === "orbInternal") {
      if (mode !== "internal") {
        throw new OrbAuthError(
          `Storage rule '${spec.id}' is orbInternal and cannot be opened with a user principal`,
        );
      }
      return;
    }

    if (mode === "internal") {
      throw new OrbAuthError(
        `Storage rule '${spec.id}' is not orbInternal; use openScope(ruleId, principal)`,
      );
    }

    const { actorDid, isOp } = await resolveActorContext(spec, principal);

    if (policy.kind === "operator") {
      if (!isOp) {
        throw new OrbAuthError(
          `Operator access required for storage rule '${spec.id}'`,
        );
      }
      return;
    }

    if (policy.kind === "authenticated") {
      if (policy.scopedToActor && !isOp) {
        if (!config.resolveActorSegment) {
          throw new OrbAuthError(
            `Actor segment resolver not configured for rule '${spec.id}'`,
          );
        }
        const expected = await config.resolveActorSegment(
          principal as TPrincipal,
          actorDid,
          spec.id,
        );
        if (!expected || !leadingSegment || leadingSegment !== expected) {
          throw new OrbAuthError(
            `Cross-actor access denied on storage rule '${spec.id}'`,
          );
        }
      }
      return;
    }

    // policy.kind === "capability"
    if (isOp) return;
    if (!config.checkCapability) {
      throw new OrbAuthError(
        `Capability checker not configured for storage rule '${spec.id}'`,
      );
    }
    const target = policy.target;
    const objectId =
      target.kind === "systemOrStatic"
        ? target.objectId
        : target.kind === "fromLeadingSegment"
          ? leadingSegment
          : null;

    const allowed = await config.checkCapability({
      principal: principal as TPrincipal,
      actorDid,
      modelId: policy.modelId,
      objectType: policy.objectType,
      relation: policy.relation,
      targetKind: target.kind,
      objectId,
      ruleId: spec.id,
    });
    if (!allowed) {
      throw new OrbAuthError(
        `Missing capability ${policy.modelId}:${policy.objectType}#${policy.relation} for storage rule '${spec.id}'`,
      );
    }
  }

  /**
   * Read authorization for `get`/`head`/`list`:
   * - `internal` mode: always allowed for its own `orbInternal` rule.
   * - `scopedToActor` rules: require matching actor segment (or operator).
   * - Private rules (`publicUrlPrefix == null`): enforce the same policy as writes.
   * - Public non-actor-scoped rules: require an authenticated principal (or capability/operator).
   */
  async function enforceReadPolicy(
    spec: IrBucketPrefixSpec,
    mode: "user" | "internal",
    principal: TPrincipal | undefined,
    leadingSegment: string | null,
  ): Promise<void> {
    if (mode === "internal") return;
    const policy: IrWritePolicy = spec.writePolicy ?? { kind: "operator" };
    const isScopedActor =
      policy.kind === "authenticated" && policy.scopedToActor;
    const effectiveReadPolicy =
      spec.readPolicy ??
      (spec.publicUrlPrefix != null ? "public" : "sameAsWrite");
    // Always preserve cross-actor isolation on user StorageScope even when readPolicy === "public"
    if (isScopedActor || effectiveReadPolicy === "sameAsWrite") {
      await enforceWritePolicy(spec, mode, principal, leadingSegment);
      return;
    }
    await resolveActorContext(spec, principal);
  }

  function makeScope<R extends string, TKeyInput>(
    ruleId: R,
    mode: "user" | "internal",
    principal: TPrincipal | undefined,
  ): StorageScope<R, TKeyInput> {
    const spec = getSpec(ruleId);
    const policy: IrWritePolicy = spec.writePolicy ?? { kind: "operator" };
    if (mode === "user" && policy.kind === "orbInternal") {
      throw new OrbAuthError(
        `Storage rule '${spec.id}' is orbInternal and cannot be opened via openScope`,
      );
    }
    if (mode === "internal" && policy.kind !== "orbInternal") {
      throw new OrbAuthError(
        `Storage rule '${spec.id}' is not orbInternal; use openScope(ruleId, principal)`,
      );
    }

    const transform = getUniformTransform(spec);

    function mintBuiltKey(r2Key: string): BuiltStorageKey<R> {
      return {
        r2Key: r2Key as BucketKey<R>,
        dbValue: invertKeyTransform(r2Key, transform) as StorageDbValue<R>,
        publicUrl: buildPublicUrl(spec, r2Key),
      };
    }

    function mintReceipt(
      built: BuiltStorageKey<R>,
      knownSize: number | null,
      putRes: BucketObjectLike | undefined,
      options?: StoragePutOptions,
    ): BlobReceipt<R> {
      const reportedSize =
        putRes?.size !== undefined && putRes.size > 0
          ? putRes.size
          : (knownSize ?? putRes?.size ?? 0);
      return Object.freeze({
        [BLOB_RECEIPT_BRAND]: true as const,
        ruleId,
        bucketName: spec.bucketName,
        r2Key: built.r2Key,
        dbValue: built.dbValue,
        publicUrl: built.publicUrl,
        sizeBytes: reportedSize,
        contentType:
          options?.httpMetadata?.contentType ??
          putRes?.httpMetadata?.contentType ??
          "application/octet-stream",
        etag: putRes?.etag ?? null,
      });
    }

    function leadingSegmentOf(fullR2Key: string): string | null {
      const rel = spec.prefix ? fullR2Key.slice(spec.prefix.length) : fullR2Key;
      const slash = rel.indexOf("/");
      return slash === -1 ? null : rel.slice(0, slash);
    }

    const scope: StorageScope<R, TKeyInput> = {
      ruleId,
      spec,

      formatKey(input: TKeyInput): BuiltStorageKey<R> {
        const { relKey } = buildRelativeKeyForShape(
          spec,
          input as StorageKeyInputShape,
        );
        const r2Key = assertKeyOwnedByRule(spec, `${spec.prefix}${relKey}`, "write");
        return mintBuiltKey(r2Key);
      },

      async buildKey(input: TKeyInput): Promise<BuiltStorageKey<R>> {
        const { relKey, leadingSegment } = buildRelativeKeyForShape(
          spec,
          input as StorageKeyInputShape,
        );
        const r2Key = assertKeyOwnedByRule(spec, `${spec.prefix}${relKey}`, "write");
        await enforceWritePolicy(spec, mode, principal, leadingSegment);
        return mintBuiltKey(r2Key);
      },

      async adoptKey(rawFullR2Key: string): Promise<BuiltStorageKey<R>> {
        const r2Key = assertKeyOwnedByRule(spec, rawFullR2Key, "write");
        assertKeyMatchesShape(spec, r2Key);
        assertNotDeclaredSidecar(spec, r2Key);
        await enforceWritePolicy(
          spec,
          mode,
          principal,
          leadingSegmentOf(r2Key),
        );
        // Check passive filename and extension allowlist (without requiring Content-Type since no body is supplied)
        if (!spec.allowActiveContent && isActiveAssetType({ filename: r2Key })) {
          throw new OrbValidationError([
            {
              message: `Active content key blocked by storage rule '${spec.id}'`,
            },
          ]);
        }
        const allowedExts = spec.allowedExtensions ?? [];
        if (allowedExts.length > 0) {
          const leaf = r2Key.split("/").pop()?.toLowerCase() ?? "";
          const keyExtOk = allowedExts.some((ext) => {
            const lowerExt = ext.toLowerCase();
            return leaf.length > lowerExt.length && leaf.endsWith(lowerExt);
          });
          if (!keyExtOk) {
            throw new OrbValidationError([
              {
                message: `File extension on '${r2Key}' is not allowed by storage rule '${spec.id}' (allowed: ${allowedExts.join(", ")})`,
              },
            ]);
          }
        }
        return mintBuiltKey(r2Key);
      },

      async put(
        input: TKeyInput,
        body: StorageBody,
        rawOptions?: StoragePutOptions,
      ): Promise<BlobReceipt<R>> {
        const options = enrichPutOptionsFromBody(body, rawOptions);
        const built = await scope.buildKey(input);
        assertNotDeclaredSidecar(spec, built.r2Key);
        assertContentSafety(spec, built.r2Key, options);
        const bucket = getBucket(spec);
        const { normalizedBody, knownSize } = await prepareBodyForPut(
          spec,
          body,
          options,
          "primary",
        );
        const putRes = await bucket.put(built.r2Key, normalizedBody, {
          httpMetadata: options.httpMetadata,
          customMetadata: buildStampedCustomMetadata(spec, options.customMetadata),
          ...(spec.immutable ? { onlyIf: { etagDoesNotMatch: "*" } } : {}),
        });
        if (putRes === null) {
          throw new BucketAccessError(
            409,
            spec.immutable
              ? `Immutable object already exists at '${built.r2Key}'`
              : `Precondition failed writing '${built.r2Key}'`,
          );
        }
        return mintReceipt(built, knownSize, putRes, options);
      },

      async putAndTrack<T>(
        input: TKeyInput,
        body: StorageBody,
        rawOptions: StoragePutAndTrackOptions,
        trackFn: (receipt: BlobReceipt<R>) => Promise<T>,
      ): Promise<{ readonly receipt: BlobReceipt<R>; readonly tracked: T }> {
        if (spec.immutable && rawOptions.onConflict === "overwrite") {
          throw new OrbValidationError([
            {
              message: `Storage rule '${spec.id}' is immutable and does not allow onConflict: "overwrite"`,
            },
          ]);
        }
        const effectiveOnConflict = spec.immutable
          ? "reject"
          : (rawOptions.onConflict ?? "overwrite");
        const options: EnrichedPutOptions & {
          readonly onConflict: "overwrite" | "reject";
        } = {
          ...enrichPutOptionsFromBody(body, rawOptions),
          onConflict: effectiveOnConflict,
        };
        const built = await scope.buildKey(input);
        assertNotDeclaredSidecar(spec, built.r2Key);
        assertContentSafety(spec, built.r2Key, options);
        const bucket = getBucket(spec);
        const prev =
          typeof bucket.head === "function"
            ? await bucket.head(built.r2Key)
            : await bucket.get(built.r2Key);
        if (prev && options.onConflict === "reject") {
          throw new BucketAccessError(
            409,
            `Object already exists at '${built.r2Key}'`,
          );
        }
        const { normalizedBody, knownSize } = await prepareBodyForPut(
          spec,
          body,
          options,
          "primary",
        );
        const putRes = await bucket.put(built.r2Key, normalizedBody, {
          httpMetadata: options.httpMetadata,
          customMetadata: buildStampedCustomMetadata(spec, options.customMetadata),
          ...(options.onConflict === "reject"
            ? { onlyIf: { etagDoesNotMatch: "*" } }
            : {}),
        });
        if (putRes === null) {
          throw new BucketAccessError(
            409,
            `Object already exists at '${built.r2Key}'`,
          );
        }
        const receipt = mintReceipt(built, knownSize, putRes, options);
        try {
          const tracked = await trackFn(receipt);
          return { receipt, tracked };
        } catch (err) {
          // Only rollback-delete if this put created a new object AND we confirm the current
          // object's ETag still matches ours (never blindly delete on transient head() error).
          if (!prev) {
            if (typeof bucket.head === "function" && putRes?.etag) {
              const current = await bucket.head(built.r2Key).catch(() => undefined);
              if (current && current.etag === putRes.etag) {
                await bucket.delete(built.r2Key).catch(() => {});
              }
            } else if (!putRes?.etag) {
              // Minimal mock bucket without etag support
              await bucket.delete(built.r2Key).catch(() => {});
            }
          }
          throw err;
        }
      },

      async putExistingKey(
        fullR2Key: string,
        body: StorageBody,
        rawOptions?: StoragePutOptions,
      ): Promise<BlobReceipt<R>> {
        const options = enrichPutOptionsFromBody(body, rawOptions);
        const r2Key = assertKeyOwnedByRule(spec, fullR2Key, "write");
        assertKeyMatchesShape(spec, r2Key);
        assertNotDeclaredSidecar(spec, r2Key);
        await enforceWritePolicy(
          spec,
          mode,
          principal,
          leadingSegmentOf(r2Key),
        );
        assertContentSafety(spec, r2Key, options);
        const bucket = getBucket(spec);
        const { normalizedBody, knownSize } = await prepareBodyForPut(
          spec,
          body,
          options,
          "primary",
        );
        const putRes = await bucket.put(r2Key, normalizedBody, {
          httpMetadata: options.httpMetadata,
          customMetadata: buildStampedCustomMetadata(spec, options.customMetadata),
          ...(spec.immutable ? { onlyIf: { etagDoesNotMatch: "*" } } : {}),
        });
        if (putRes === null) {
          throw new BucketAccessError(
            409,
            spec.immutable
              ? `Immutable object already exists at '${r2Key}'`
              : `Precondition failed writing '${r2Key}'`,
          );
        }
        return mintReceipt(mintBuiltKey(r2Key), knownSize, putRes, options);
      },

      async putSidecar(
        parentKey: BucketKey<R> | string,
        candidateSidecarKey: string,
        body: StorageBody,
        rawOptions?: StoragePutSidecarOptions,
      ): Promise<BlobReceipt<R>> {
        const options: EnrichedPutOptions & {
          readonly allowMissingParent?: boolean;
        } = {
          ...enrichPutOptionsFromBody(body, rawOptions),
          allowMissingParent: rawOptions?.allowMissingParent,
        };
        const validParent = assertKeyOwnedByRule(spec, String(parentKey), "write");
        assertKeyMatchesShape(spec, validParent);
        const sidecarKey = assertKeyOwnedByRule(spec, candidateSidecarKey, "write");
        const sidecars =
          spec.ownership.kind === "tracked" ? spec.ownership.sidecars : [];
        const derivedParents = deriveSidecarParentKeys(sidecarKey, sidecars);
        if (!derivedParents.includes(validParent)) {
          throw new OrbValidationError([
            {
              message: `Key '${sidecarKey}' is not a declared sidecar of '${validParent}' in rule '${spec.id}'`,
            },
          ]);
        }
        await enforceWritePolicy(
          spec,
          mode,
          principal,
          leadingSegmentOf(sidecarKey),
        );
        assertContentSafety(spec, sidecarKey, options, "sidecar");
        const bucket = getBucket(spec);
        if (!options.allowMissingParent) {
          const parentExists =
            typeof bucket.head === "function"
              ? await bucket.head(validParent)
              : await bucket.get(validParent);
          if (!parentExists) {
            throw new BucketAccessError(
              404,
              `Parent object '${validParent}' does not exist for sidecar '${sidecarKey}'`,
            );
          }
        }
        const { normalizedBody, knownSize } = await prepareBodyForPut(
          spec,
          body,
          options,
          "sidecar",
        );
        const putRes = await bucket.put(sidecarKey, normalizedBody, {
          httpMetadata: options.httpMetadata,
          customMetadata: buildStampedCustomMetadata(spec, options.customMetadata),
          ...(spec.immutable ? { onlyIf: { etagDoesNotMatch: "*" } } : {}),
        });
        if (putRes === null) {
          throw new BucketAccessError(
            409,
            `Precondition failed writing sidecar '${sidecarKey}'`,
          );
        }
        return mintReceipt(mintBuiltKey(sidecarKey), knownSize, putRes, options);
      },

      async mintUploadTicket(
        input: TKeyInput,
        ticketOptions: MintUploadTicketOptions,
      ): Promise<MintedUploadTicket<R>> {
        if (!config.ticketSecret || !config.resolveUploadTicketBackend) {
          throw new BucketAccessError(
            503,
            `Upload tickets are not configured for storage rule '${spec.id}'`,
          );
        }
        const backend = config.resolveUploadTicketBackend(spec.bucketName);
        if (!backend) {
          throw new BucketAccessError(
            503,
            `No upload ticket backend registered for bucket '${spec.bucketName}'`,
          );
        }
        const built = await scope.buildKey(input);
        assertNotDeclaredSidecar(spec, built.r2Key);
        assertContentSafety(spec, built.r2Key, {
          rawFilename: ticketOptions.rawFilename,
          httpMetadata: { contentType: ticketOptions.contentType },
        });
        const ttl = assertValidTicketParams(
          spec,
          ticketOptions.contentLength,
          ticketOptions.expiresInSeconds,
        );
        const bucket = getBucket(spec);
        const existing = await bucket.head(built.r2Key);
        if (existing) {
          throw new BucketAccessError(
            409,
            `Object already exists at '${built.r2Key}' (upload tickets require a fresh key)`,
          );
        }
        const actorDid =
          mode === "internal"
            ? "did:orbit:internal"
            : (await resolveActorContext(spec, principal)).actorDid;
        const expiresAt = Date.now() + ttl * 1000;
        const ticketToken = await signUploadTicket<R>(
          {
            v: 1,
            ruleId: spec.id,
            bucketName: spec.bucketName,
            r2Key: built.r2Key,
            actorDid,
            contentType: ticketOptions.contentType,
            contentLength: ticketOptions.contentLength,
            expiresAt,
            singleUse: true,
          },
          config.ticketSecret,
        );
        const minted = await backend.mintUploadUrl({
          ruleId: spec.id,
          bucketName: spec.bucketName,
          r2Key: built.r2Key,
          contentType: ticketOptions.contentType,
          contentLength: ticketOptions.contentLength,
          expiresInSeconds: ttl,
          ticketToken,
        });
        return {
          ...built,
          ...minted,
          ticket: ticketToken,
          expiresAt,
        };
      },

      async claimUpload(
        rawTicket: UploadTicket<R> | string,
      ): Promise<BlobReceipt<R>> {
        if (!config.ticketSecret) {
          throw new BucketAccessError(
            503,
            `Upload tickets are not configured for storage rule '${spec.id}'`,
          );
        }
        const payload = await verifyUploadTicket(
          String(rawTicket),
          config.ticketSecret,
        );
        if (
          payload.ruleId !== spec.id ||
          payload.bucketName !== spec.bucketName
        ) {
          throw new OrbAuthError(
            `Upload ticket rule '${payload.ruleId}' does not match scope '${spec.id}'`,
          );
        }
        const validKey = assertKeyOwnedByRule(spec, payload.r2Key, "write");
        assertKeyMatchesShape(spec, validKey);
        assertNotDeclaredSidecar(spec, validKey);
        await enforceWritePolicy(
          spec,
          mode,
          principal,
          leadingSegmentOf(validKey),
        );
        if (mode !== "internal") {
          const { actorDid, isOp } = await resolveActorContext(spec, principal);
          if (!isOp && actorDid !== payload.actorDid) {
            throw new OrbAuthError(
              `Upload ticket actor mismatch on storage rule '${spec.id}'`,
            );
          }
        }
        const bucket = getBucket(spec);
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
        // Passive rules: ranged 512-byte polyglot sniff; quarantine-delete if malicious markup snuck past S3!
        if (!spec.allowActiveContent) {
          const probeObj = await bucket.get(validKey, {
            range: { offset: 0, length: Math.min(head.size, 512) },
          });
          if (probeObj) {
            const probeBuf = await probeObj.arrayBuffer();
            const probeBytes = new Uint8Array(
              probeBuf,
              0,
              Math.min(probeBuf.byteLength, 512),
            );
            if (sniffActiveMarkupBytes(probeBytes)) {
              const latest = await bucket.head(validKey).catch(() => null);
              if (latest && (!head.etag || latest.etag === head.etag)) {
                await bucket.delete(validKey).catch(() => {});
              }
              throw new OrbValidationError([
                {
                  message: `Active markup polyglot quarantined on claimUpload for rule '${spec.id}'`,
                },
              ]);
            }
          }
        }
        return mintReceipt(mintBuiltKey(validKey), head.size, head, {
          httpMetadata: {
            contentType:
              head.httpMetadata?.contentType ?? payload.contentType,
          },
        });
      },

      async copyObject(
        fromKey: string,
        toKey: string,
        options?: { readonly overwrite?: boolean },
      ): Promise<StorageCopyResult<R>> {
        if (spec.immutable && options?.overwrite) {
          throw new OrbValidationError([
            {
              message: `Storage rule '${spec.id}' is immutable and does not allow overwrite on copyObject`,
            },
          ]);
        }
        const validFrom = assertKeyOwnedByRule(spec, fromKey, "read");
        const validTo = assertKeyOwnedByRule(spec, toKey, "write");
        assertKeyMatchesShape(spec, validTo);
        assertNotDeclaredSidecar(spec, validTo);
        await enforceWritePolicy(
          spec,
          mode,
          principal,
          leadingSegmentOf(validFrom),
        );
        await enforceWritePolicy(
          spec,
          mode,
          principal,
          leadingSegmentOf(validTo),
        );
        const bucket = getBucket(spec);
        const srcHead =
          typeof bucket.head === "function"
            ? await bucket.head(validFrom)
            : await bucket.get(validFrom);
        if (!srcHead) {
          throw new BucketAccessError(404, `Source object not found: ${validFrom}`);
        }
        if (
          !spec.allowActiveContent &&
          !srcHead.httpMetadata?.contentType &&
          isActiveAssetType({ filename: validFrom })
        ) {
          throw new OrbValidationError([
            {
              message: `Active source object '${validFrom}' cannot be copied under passive rule '${spec.id}'`,
            },
          ]);
        }
        assertContentSafety(spec, validTo, {
          httpMetadata: srcHead.httpMetadata,
        });
        const res = await copyBucketObject(bucket, spec.bucketName, {
          from: validFrom,
          to: validTo,
          overwrite: spec.immutable ? false : options?.overwrite,
          srcHead,
        });
        return { ...res, ...mintBuiltKey(validTo) };
      },

      async moveObject(
        fromKey: string,
        toKey: string,
        options?: { readonly overwrite?: boolean },
      ): Promise<StorageMoveResult<R>> {
        if (spec.immutable && options?.overwrite) {
          throw new OrbValidationError([
            {
              message: `Storage rule '${spec.id}' is immutable and does not allow overwrite on moveObject`,
            },
          ]);
        }
        const validFrom = assertKeyOwnedByRule(spec, fromKey, "read");
        const validTo = assertKeyOwnedByRule(spec, toKey, "write");
        assertKeyMatchesShape(spec, validTo);
        assertNotDeclaredSidecar(spec, validTo);
        await enforceWritePolicy(
          spec,
          mode,
          principal,
          leadingSegmentOf(validFrom),
        );
        await enforceWritePolicy(
          spec,
          mode,
          principal,
          leadingSegmentOf(validTo),
        );
        const bucket = getBucket(spec);
        const srcHead =
          typeof bucket.head === "function"
            ? await bucket.head(validFrom)
            : await bucket.get(validFrom);
        if (!srcHead) {
          throw new BucketAccessError(404, `Source object not found: ${validFrom}`);
        }
        if (
          !spec.allowActiveContent &&
          !srcHead.httpMetadata?.contentType &&
          isActiveAssetType({ filename: validFrom })
        ) {
          throw new OrbValidationError([
            {
              message: `Active source object '${validFrom}' cannot be moved under passive rule '${spec.id}'`,
            },
          ]);
        }
        assertContentSafety(spec, validTo, {
          httpMetadata: srcHead.httpMetadata,
        });
        const res = await moveBucketObject(bucket, spec.bucketName, {
          from: validFrom,
          to: validTo,
          overwrite: spec.immutable ? false : options?.overwrite,
          srcHead,
        });
        return { ...res, ...mintBuiltKey(validTo) };
      },

      async delete(r2Key: string): Promise<void> {
        const validKey = assertKeyOwnedByRule(spec, r2Key, "read");
        await enforceWritePolicy(
          spec,
          mode,
          principal,
          leadingSegmentOf(validKey),
        );
        const bucket = getBucket(spec);
        await bucket.delete(validKey);
      },

      async deleteMany(r2Keys: readonly string[]): Promise<void> {
        if (r2Keys.length === 0) return;
        const validated: string[] = [];
        for (const rawKey of r2Keys) {
          const validKey = assertKeyOwnedByRule(spec, rawKey, "read");
          await enforceWritePolicy(
            spec,
            mode,
            principal,
            leadingSegmentOf(validKey),
          );
          validated.push(validKey);
        }
        const bucket = getBucket(spec);
        await bucket.delete(validated.length === 1 ? validated[0]! : validated);
      },

      async get(
        r2Key: string,
        options?: BucketGetOptions,
      ): Promise<BucketObjectBodyLike | null> {
        const validKey = assertKeyOwnedByRule(spec, r2Key, "read");
        await enforceReadPolicy(
          spec,
          mode,
          principal,
          leadingSegmentOf(validKey),
        );
        const bucket = getBucket(spec);
        return await bucket.get(validKey, options);
      },

      async head(r2Key: string): Promise<BucketObjectLike | null> {
        const validKey = assertKeyOwnedByRule(spec, r2Key, "read");
        await enforceReadPolicy(
          spec,
          mode,
          principal,
          leadingSegmentOf(validKey),
        );
        const bucket = getBucket(spec);
        return await bucket.head(validKey);
      },

      async list(options?: {
        readonly subPrefix?: string;
        readonly delimiter?: string;
        readonly limit?: number;
        readonly cursor?: string;
      }): Promise<BucketListPageLike> {
        let sub = options?.subPrefix ? options.subPrefix.replace(/^\/+/, "") : "";
        if (sub) {
          // Validate subPrefix for control chars, BiDi, encoded traversal, and traversal
          const trimmedSub = sub.replace(/\/+$/, "");
          if (trimmedSub) {
            validateBucketKey(trimmedSub, "read");
          }
          if (
            sub.includes("..") ||
            sub.includes("//") ||
            /[?#\uff0f\uff0e]/.test(sub) ||
            ENCODED_TRAVERSAL_RE.test(sub)
          ) {
            throw new BucketAccessError(400, "Invalid subPrefix");
          }
        }

        // Enforce read policy & actor-segment scoping on list()
        let requiredActorPrefix: string | null = null;
        if (
          mode === "user" &&
          policy.kind === "authenticated" &&
          policy.scopedToActor
        ) {
          const { actorDid, isOp } = await resolveActorContext(spec, principal);
          if (!isOp) {
            const expected = config.resolveActorSegment
              ? await config.resolveActorSegment(
                  principal as TPrincipal,
                  actorDid,
                  spec.id,
                )
              : null;
            if (!expected) {
              throw new OrbAuthError(
                `Actor segment required to list rule '${spec.id}'`,
              );
            }
            const cleanExpected = expected.replace(/^\/+|\/+$/g, "");
            const actorPrefix = `${cleanExpected}/`;
            requiredActorPrefix = `${spec.prefix}${actorPrefix}`;
            if (!sub || sub === cleanExpected) {
              sub = actorPrefix;
            } else if (!sub.startsWith(actorPrefix)) {
              throw new OrbAuthError(
                `Cross-actor list denied on storage rule '${spec.id}'`,
              );
            }
          }
        } else {
          await enforceReadPolicy(spec, mode, principal, null);
        }

        const fullPrefix = `${spec.prefix}${sub}`;
        if (fullPrefix !== spec.prefix) {
          const probe = fullPrefix.endsWith("/") ? fullPrefix : `${fullPrefix}/`;
          if (
            matchPrefixRule(config.specs, spec.bucketName, fullPrefix)?.id !==
              spec.id ||
            matchPrefixRule(config.specs, spec.bucketName, probe)?.id !== spec.id
          ) {
            throw new OrbValidationError([
              {
                message: `subPrefix '${sub}' belongs to a child rule, not '${spec.id}'`,
              },
            ]);
          }
        }

        const bucket = getBucket(spec);
        const page = await bucket.list({
          prefix: fullPrefix || undefined,
          delimiter: options?.delimiter,
          limit: options?.limit,
          cursor: options?.cursor,
        });
        return {
          ...page,
          objects: page.objects.filter(
            (obj) =>
              matchPrefixRule(config.specs, spec.bucketName, obj.key)?.id ===
                spec.id &&
              (!requiredActorPrefix || obj.key.startsWith(requiredActorPrefix)),
          ),
          delimitedPrefixes: page.delimitedPrefixes?.filter(
            (pfx) =>
              matchPrefixRule(config.specs, spec.bucketName, pfx)?.id ===
                spec.id &&
              (!requiredActorPrefix || pfx.startsWith(requiredActorPrefix)),
          ),
        };
      },

      async *listAll(options?: {
        readonly subPrefix?: string;
        readonly pageSize?: number;
      }): AsyncGenerator<BucketObjectLike> {
        let cursor: string | undefined;
        const seenCursors = new Set<string>();
        while (true) {
          const page = await scope.list({
            subPrefix: options?.subPrefix,
            limit: options?.pageSize ?? 500,
            cursor,
          });
          for (const obj of page.objects) {
            yield obj;
          }
          if (!page.truncated || !page.cursor) break;
          if (seenCursors.has(page.cursor)) {
            throw new BucketAccessError(
              500,
              `Bucket list pagination loop detected on rule '${spec.id}'`,
            );
          }
          seenCursors.add(page.cursor);
          cursor = page.cursor;
        }
      },
    };

    return scope;
  }

  function makePublicReadScope<R extends string>(
    ruleId: R,
  ): PublicReadStorageScope<R> {
    const spec = getSpec(ruleId);
    const isPublic =
      spec.readPolicy !== undefined
        ? spec.readPolicy === "public"
        : spec.publicUrlPrefix != null;
    if (!isPublic) {
      throw new OrbAuthError(
        `Storage rule '${spec.id}' is private (readPolicy '${spec.readPolicy ?? "sameAsWrite"}') and cannot be opened via openPublicReadScope`,
      );
    }

    const publicScope: PublicReadStorageScope<R> = {
      ruleId,
      spec,

      async get(
        r2Key: string,
        options?: BucketGetOptions,
      ): Promise<BucketObjectBodyLike | null> {
        const validKey = assertKeyOwnedByRule(spec, r2Key, "read");
        const bucket = getBucket(spec);
        return await bucket.get(validKey, options);
      },

      async head(r2Key: string): Promise<BucketObjectLike | null> {
        const validKey = assertKeyOwnedByRule(spec, r2Key, "read");
        const bucket = getBucket(spec);
        return await bucket.head(validKey);
      },

      async list(options?: {
        readonly subPrefix?: string;
        readonly delimiter?: string;
        readonly limit?: number;
        readonly cursor?: string;
      }): Promise<BucketListPageLike> {
        const sub = options?.subPrefix
          ? options.subPrefix.replace(/^\/+/, "")
          : "";
        if (sub) {
          const trimmedSub = sub.replace(/\/+$/, "");
          if (trimmedSub) {
            validateBucketKey(trimmedSub, "read");
          }
          if (
            sub.includes("..") ||
            sub.includes("//") ||
            /[?#\uff0f\uff0e]/.test(sub) ||
            ENCODED_TRAVERSAL_RE.test(sub)
          ) {
            throw new BucketAccessError(400, "Invalid subPrefix");
          }
        }
        const fullPrefix = `${spec.prefix}${sub}`;
        if (fullPrefix !== spec.prefix) {
          const probe = fullPrefix.endsWith("/") ? fullPrefix : `${fullPrefix}/`;
          if (
            matchPrefixRule(config.specs, spec.bucketName, fullPrefix)?.id !==
              spec.id ||
            matchPrefixRule(config.specs, spec.bucketName, probe)?.id !== spec.id
          ) {
            throw new OrbValidationError([
              {
                message: `subPrefix '${sub}' belongs to a child rule, not '${spec.id}'`,
              },
            ]);
          }
        }
        const bucket = getBucket(spec);
        const page = await bucket.list({
          prefix: fullPrefix || undefined,
          delimiter: options?.delimiter,
          limit: options?.limit,
          cursor: options?.cursor,
        });
        return {
          ...page,
          objects: page.objects.filter(
            (obj) =>
              matchPrefixRule(config.specs, spec.bucketName, obj.key)?.id ===
              spec.id,
          ),
          delimitedPrefixes: page.delimitedPrefixes?.filter(
            (pfx) =>
              matchPrefixRule(config.specs, spec.bucketName, pfx)?.id ===
              spec.id,
          ),
        };
      },

      async *listAll(options?: {
        readonly subPrefix?: string;
        readonly pageSize?: number;
      }): AsyncGenerator<BucketObjectLike> {
        let cursor: string | undefined;
        const seenCursors = new Set<string>();
        while (true) {
          const page = await publicScope.list({
            subPrefix: options?.subPrefix,
            limit: options?.pageSize ?? 500,
            cursor,
          });
          for (const obj of page.objects) {
            yield obj;
          }
          if (!page.truncated || !page.cursor) break;
          if (seenCursors.has(page.cursor)) {
            throw new BucketAccessError(
              500,
              `Bucket list pagination loop detected on rule '${spec.id}'`,
            );
          }
          seenCursors.add(page.cursor);
          cursor = page.cursor;
        }
      },
    };

    return publicScope;
  }

  return {
    openScope(ruleId, principal) {
      return makeScope(ruleId, "user", principal);
    },
    openInternalScope(ruleId) {
      return makeScope(ruleId, "internal", undefined);
    },
    openPublicReadScope(ruleId) {
      return makePublicReadScope(ruleId);
    },
  };
}
