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
  BucketAccessError,
  copyBucketObject,
  moveBucketObject,
  type BucketGetOptions,
  type BucketHttpMetadata,
  type BucketLike,
  type BucketListPageLike,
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
  applyKeyTransform,
  compileStorageSpecs,
  deriveSidecarParentKeys,
  encodeRfc3986Segment,
  invertKeyTransform,
  matchPrefixRule,
  validateStorageKey,
  type CompiledStorageRule,
} from "./storage-keys.ts";
import {
  extractNormalizedActorDid,
  isValidOrbDid,
  OrbAuthError,
  OrbError,
  OrbValidationError,
} from "./types.ts";

export {
  applyKeyTransform,
  BucketAccessError,
  compileStorageSpecs,
  deriveSidecarParentKeys,
  invertKeyTransform,
  matchPrefixRule,
  OrbAuthError,
  OrbError,
  OrbValidationError,
  validateStorageKey,
  type BucketGetOptions,
  type BucketLike,
  type CompiledStorageRule,
};

const BLOB_RECEIPT_BRAND: unique symbol = Symbol("orbit.BlobReceipt");

/** Unforgeable capability symbol for opening `orbInternal` storage scopes. */
export const ORB_INTERNAL: unique symbol = Symbol("orbit.internal");

/** Unforgeable capability symbol for opening unauthenticated public-read storage scopes. */
export const PUBLIC_READ: unique symbol = Symbol("orbit.publicRead");

/** Internal symbol used by `@harrhy/orbit/storage-tickets` to access scope internals. */
export const STORAGE_SCOPE_INTERNALS: unique symbol = Symbol(
  "orbit.storageScopeInternals",
);

/**
 * Zero-cost covariant branded DB column value guaranteed to conform to `RuleId`'s
 * Lean `BucketPrefixSpec` and `KeyTransform`. Minted by `BlobReceipt<R>.dbValue`,
 * `StorageKey<R>.dbValue`, or validated synchronously via `parseStorageDbValue`.
 */
export type StorageDbValue<RuleId extends string = string> = string & {
  readonly __orbitStorageDbValueRule: RuleId;
};

/** Explicit escape hatch for migrations and tests only. Prefer `receipt.dbValue` or `parseStorageDbValue`. */
export function unsafeStorageDbValue<RuleId extends string = string>(
  raw: string,
): StorageDbValue<RuleId> {
  return raw as StorageDbValue<RuleId>;
}

/** Validated key coordinates returned by `scope.resolveKey(...)`. */
export interface StorageKey<RuleId extends string = string> {
  readonly ruleId: RuleId;
  readonly r2Key: string;
  /** Value to persist in the owning DB column (inverse of Lean `KeyTransform`). */
  readonly dbValue: StorageDbValue<RuleId>;
  /** Canonical public URL derived from Lean `publicUrlPrefix`, or null for private rules. */
  readonly publicUrl: string | null;
}

/** Frozen receipt returned by `StorageScope.put`, `copy`, `move`, and `claimUpload`. */
export interface BlobReceipt<RuleId extends string = string>
  extends StorageKey<RuleId> {
  readonly [BLOB_RECEIPT_BRAND]: true;
  readonly bucketName: string;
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
  /** Conflict policy: defaults to `"overwrite"` (or `"reject"` when `spec.immutable`). */
  readonly onConflict?: "overwrite" | "reject";
  /**
   * Declare that this write is a passive sidecar derived from `parentKey`.
   * Sidecars always enforce passive MIME/markup rules even when the parent rule allows active content.
   */
  readonly sidecarOf?:
    | string
    | {
        readonly parentKey: string;
        readonly allowMissingParent?: boolean;
      };
}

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
  readonly resolveBucket:
    | BucketLike
    | ((bucketName: string) => BucketLike | null);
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
}

export interface StorageScopeInternals<
  RuleId extends string = string,
  TKeyInput = StorageKeyInputShape,
> {
  readonly ruleId: RuleId;
  readonly spec: IrBucketPrefixSpec;
  readonly mode: "user" | "internal";
  getBucket(): BucketLike;
  resolveActorContext(): Promise<{ actorDid: string; isOp: boolean }>;
  resolvePrimaryKey(key: TKeyInput | string): Promise<StorageKey<RuleId>>;
  assertContentSafety(
    r2Key: string,
    options?: StoragePutOptions,
    mode?: "primary" | "sidecar",
  ): void;
  mintReceipt(
    key: StorageKey<RuleId>,
    knownSize: number | null,
    putRes: BucketObjectLike | undefined,
    options?: StoragePutOptions,
  ): BlobReceipt<RuleId>;
  mintKey(r2Key: string): StorageKey<RuleId>;
  validateOwnedKey(rawKey: string, mode?: "read" | "write"): string;
  assertKeyMatchesShape(r2Key: string): void;
  assertNotDeclaredSidecar(r2Key: string): void;
  enforceWritePolicy(r2Key: string): Promise<void>;
}

export interface StorageScope<
  RuleId extends string = string,
  TKeyInput = StorageKeyInputShape,
> {
  readonly ruleId: RuleId;
  readonly spec: IrBucketPrefixSpec;
  readonly [STORAGE_SCOPE_INTERNALS]: StorageScopeInternals<RuleId, TKeyInput>;

  /** Validates key shape, ownership, non-sidecar status, passive filename/extension rules, and write auth. */
  resolveKey(key: TKeyInput | string): Promise<StorageKey<RuleId>>;

  put<T>(
    key: TKeyInput | string,
    body: StorageBody,
    options: StoragePutOptions & {
      readonly track: (receipt: BlobReceipt<RuleId>) => Promise<T>;
    },
  ): Promise<{ readonly receipt: BlobReceipt<RuleId>; readonly tracked: T }>;
  put(
    key: TKeyInput | string,
    body: StorageBody,
    options?: StoragePutOptions,
  ): Promise<BlobReceipt<RuleId>>;

  copy(
    fromKey: string,
    toKey: TKeyInput | string,
    options?: { readonly overwrite?: boolean },
  ): Promise<BlobReceipt<RuleId>>;
  move(
    fromKey: string,
    toKey: TKeyInput | string,
    options?: { readonly overwrite?: boolean },
  ): Promise<BlobReceipt<RuleId>>;
  delete(keys: string | readonly string[]): Promise<void>;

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
}

/** Read-only public scope for rules with `readPolicy === "public"`. */
export type ReadStorageScope<RuleId extends string = string> = Pick<
  StorageScope<RuleId, never>,
  "ruleId" | "spec" | "get" | "head" | "list"
>;

export interface StorageContract<
  TPrincipal = unknown,
  TKeyInputByRule extends object = Record<string, StorageKeyInputShape>,
  TUserRule extends keyof TKeyInputByRule & string = keyof TKeyInputByRule &
    string,
  TInternalRule extends keyof TKeyInputByRule & string = keyof TKeyInputByRule &
    string,
  TPublicRule extends keyof TKeyInputByRule & string = keyof TKeyInputByRule &
    string,
> {
  /** Opens a user/operator-authenticated scope. Unconditionally rejects `orbInternal` rules. */
  scope<R extends TUserRule>(
    ruleId: R,
    principal: TPrincipal,
  ): StorageScope<R, TKeyInputByRule[R]>;
  /** Opens an internal Orb alarm/store scope. Only accepts `orbInternal` rules. */
  scope<R extends TInternalRule>(
    ruleId: R,
    auth: typeof ORB_INTERNAL,
  ): StorageScope<R, TKeyInputByRule[R]>;
  /** Opens an unauthenticated read-only scope for rules with `readPolicy === "public"`. */
  scope<R extends TPublicRule>(
    ruleId: R,
    auth: typeof PUBLIC_READ,
  ): ReadStorageScope<R>;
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

function getUniformTransform(spec: IrBucketPrefixSpec): IrKeyTransform {
  if (spec.ownership.kind === "staticAssets") return { kind: "identity" };
  return spec.ownership.sources[0]?.transform ?? { kind: "identity" };
}

function buildPublicUrl(
  spec: IrBucketPrefixSpec,
  r2Key: string,
): string | null {
  const urlPrefix = spec.publicUrlPrefix ?? null;
  if (!urlPrefix) return null;
  const rel = spec.prefix ? r2Key.slice(spec.prefix.length) : r2Key;
  const encoded = rel.split("/").map(encodeRfc3986Segment).join("/");
  return `${urlPrefix}${encoded}`;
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
  if (shape.kind === "nestedPath") return;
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

const utf8Encoder = new TextEncoder();

function normalizeStreamChunk(value: unknown, ruleId: string): Uint8Array {
  if (value instanceof Uint8Array) return value;
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (typeof value === "string") return utf8Encoder.encode(value);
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
  if (
    (mode === "sidecar" || !spec.allowActiveContent) &&
    sniffActiveMarkupBytes(bytes)
  ) {
    throw new OrbValidationError([
      {
        message: `Active markup polyglot bytes blocked by storage rule '${spec.id}'`,
      },
    ]);
  }
}

/**
 * Coalesces only the first `min(streamLen, 512)` bytes of a `ReadableStream` to
 * enforce 0-byte, `maxBytes`/`exactBytes`, and active-markup polyglot checks,
 * then streams the remainder with zero full-body buffering (`FixedLengthStream`
 * when `exactBytes` is known on `workerd`, or a bounded `ReadableStream`).
 */
export async function probeAndBoundStream(
  stream: ReadableStream,
  options: {
    readonly ruleId: string;
    readonly allowEmpty?: boolean;
    readonly maxBytes?: number;
    readonly exactBytes?: number;
    readonly sniffPassive: boolean;
  },
): Promise<{
  readonly body: Uint8Array | ReadableStream<Uint8Array>;
  readonly knownSize: number | null;
}> {
  const { ruleId, allowEmpty = false, sniffPassive } = options;
  const maxBytes = options.exactBytes ?? options.maxBytes;
  const probeLimit =
    options.exactBytes !== undefined
      ? Math.min(options.exactBytes, 512)
      : 512;

  const reader = stream.getReader();
  let totalRead = 0;
  const initialChunks: Uint8Array[] = [];
  let streamEnded = false;

  try {
    while (totalRead < probeLimit) {
      const { done, value } = await reader.read();
      if (done) {
        streamEnded = true;
        break;
      }
      const chunk = normalizeStreamChunk(value, ruleId);
      if (chunk.byteLength === 0) continue;
      totalRead += chunk.byteLength;
      if (maxBytes !== undefined && totalRead > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new BucketAccessError(
          413,
          `Upload exceeds maximum allowed size (${maxBytes} bytes) for '${ruleId}'`,
        );
      }
      initialChunks.push(chunk);
    }
    if (!streamEnded && initialChunks.length === 1 && totalRead >= probeLimit) {
      const { done, value } = await reader.read();
      if (done) {
        streamEnded = true;
      } else {
        const chunk = normalizeStreamChunk(value, ruleId);
        if (chunk.byteLength > 0) {
          totalRead += chunk.byteLength;
          if (maxBytes !== undefined && totalRead > maxBytes) {
            await reader.cancel().catch(() => {});
            throw new BucketAccessError(
              413,
              `Upload exceeds maximum allowed size (${maxBytes} bytes) for '${ruleId}'`,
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
    if (options.exactBytes !== undefined && options.exactBytes > 0) {
      throw new BucketAccessError(
        400,
        `Uploaded body length (0) does not match expected length (${options.exactBytes})`,
      );
    }
    if (!allowEmpty) {
      throw new OrbValidationError([
        { message: `Empty 0-byte stream rejected by storage rule '${ruleId}'` },
      ]);
    }
    return { body: new Uint8Array(0), knownSize: 0 };
  }

  if (sniffPassive) {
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
    if (sniffActiveMarkupBytes(probeBytes)) {
      await reader.cancel().catch(() => {});
      throw new OrbValidationError([
        {
          message: `Active markup polyglot bytes blocked by storage rule '${ruleId}'`,
        },
      ]);
    }
  }

  if (streamEnded) {
    if (
      options.exactBytes !== undefined &&
      totalRead !== options.exactBytes
    ) {
      throw new BucketAccessError(
        400,
        `Uploaded body length (${totalRead}) does not match expected length (${options.exactBytes})`,
      );
    }
    if (initialChunks.length === 1) {
      return { body: initialChunks[0]!, knownSize: initialChunks[0]!.byteLength };
    }
    const merged = new Uint8Array(totalRead);
    let off = 0;
    for (const c of initialChunks) {
      merged.set(c, off);
      off += c.byteLength;
    }
    return { body: merged, knownSize: merged.byteLength };
  }

  const boundedStream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of initialChunks) controller.enqueue(c);
    },
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          if (
            options.exactBytes !== undefined &&
            totalRead !== options.exactBytes
          ) {
            controller.error(
              new BucketAccessError(
                400,
                `Uploaded body length (${totalRead}) does not match expected length (${options.exactBytes})`,
              ),
            );
            return;
          }
          controller.close();
          return;
        }
        const chunk = normalizeStreamChunk(value, ruleId);
        if (chunk.byteLength === 0) return;
        totalRead += chunk.byteLength;
        if (maxBytes !== undefined && totalRead > maxBytes) {
          await reader.cancel().catch(() => {});
          controller.error(
            new BucketAccessError(
              413,
              `Upload exceeds maximum allowed size (${maxBytes} bytes) for '${ruleId}'`,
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

  // On workerd, pipe through FixedLengthStream when exactBytes is known so R2 accepts
  // zero-buffering streaming PUTs without needing to buffer the full body in V8 heap.
  const FixedLengthStreamCtor = (
    globalThis as unknown as {
      FixedLengthStream?: new (expectedLength: number) => TransformStream<
        Uint8Array,
        Uint8Array
      >;
    }
  ).FixedLengthStream;
  if (options.exactBytes !== undefined && typeof FixedLengthStreamCtor === "function") {
    const fixed = new FixedLengthStreamCtor(options.exactBytes);
    void boundedStream.pipeTo(fixed.writable).catch(() => {});
    return { body: fixed.readable, knownSize: options.exactBytes };
  }

  return { body: boundedStream, knownSize: options.exactBytes ?? null };
}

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
    const encoded = utf8Encoder.encode(body);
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

  const probed = await probeAndBoundStream(body, {
    ruleId: spec.id,
    allowEmpty,
    maxBytes,
    sniffPassive: mode === "sidecar" || !spec.allowActiveContent,
  });
  return { normalizedBody: probed.body, knownSize: probed.knownSize };
}

interface EnrichedPutOptions extends StoragePutOptions {
  readonly intrinsicFileName?: string;
  readonly intrinsicBlobType?: string;
}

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
const ENCODED_TRAVERSAL_RE = /%(?:2e|2f|5c|00)/i;
const ORBIT_RULE_META_KEY = "orbit-rule";
const DELETE_BATCH_SIZE = 100;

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

/** O(1) ownership check for childless rules (20/22), O(children) otherwise. */
function isKeyOwnedByCompiledRule(
  compiled: CompiledStorageRule,
  key: string,
): boolean {
  if (!key.startsWith(compiled.spec.prefix)) return false;
  const children = compiled.directChildPrefixes;
  if (children.length === 0) return true;
  for (const childPfx of children) {
    if (key.startsWith(childPfx)) return false;
  }
  return true;
}

function assertKeyOwnedByCompiledRule(
  compiled: CompiledStorageRule,
  specs: readonly IrBucketPrefixSpec[],
  rawKey: string,
  mode: "read" | "write" = "write",
): string {
  const key = validateStorageKey(rawKey, mode);
  if (
    key.startsWith("/") ||
    key.endsWith("/") ||
    key.includes("//") ||
    /[?#\uff0f\uff0e]/.test(key) ||
    ENCODED_TRAVERSAL_RE.test(key)
  ) {
    throw new OrbValidationError([
      { message: `Invalid key '${key}' on storage rule '${compiled.spec.id}'` },
    ]);
  }
  if (!isKeyOwnedByCompiledRule(compiled, key)) {
    const owner = matchPrefixRule(specs, compiled.spec.bucketName, key);
    throw new OrbValidationError([
      {
        message: `Key '${key}' belongs to rule '${owner?.id ?? "unclaimed"}', not '${compiled.spec.id}'`,
      },
    ]);
  }
  return key;
}

function assertNotDeclaredSidecarForSpec(
  spec: IrBucketPrefixSpec,
  r2Key: string,
): void {
  if (spec.ownership.kind !== "tracked" || spec.ownership.sidecars.length === 0) {
    return;
  }
  if (deriveSidecarParentKeys(r2Key, spec.ownership.sidecars).length > 0) {
    throw new OrbValidationError([
      {
        message: `Key '${r2Key}' is a declared sidecar in rule '${spec.id}'; write sidecars via put(sidecarKey, body, { sidecarOf: parentKey })`,
      },
    ]);
  }
}

function assertAllowedExtensionForRule(
  compiled: CompiledStorageRule,
  r2Key: string,
  rawFilename?: string,
): void {
  const allowedExts = compiled.lowerAllowedExtensions;
  if (allowedExts.length === 0) return;
  const leaf = r2Key.split("/").pop()?.toLowerCase() ?? "";
  const keyExtOk = allowedExts.some(
    (ext) => leaf.length > ext.length && leaf.endsWith(ext),
  );
  const rawLeaf = rawFilename?.split(/[/\\]/).pop()?.toLowerCase();
  const rawExtOk =
    !rawLeaf ||
    allowedExts.some(
      (ext) => rawLeaf.length > ext.length && rawLeaf.endsWith(ext),
    );
  if (!keyExtOk || !rawExtOk) {
    throw new OrbValidationError([
      {
        message: `File extension on '${r2Key}' is not allowed by storage rule '${compiled.spec.id}' (allowed: ${(compiled.spec.allowedExtensions ?? []).join(", ")})`,
      },
    ]);
  }
}

/** Shared single validator backing both `parseStorageDbValue` and `scope.resolveKey`. */
function validatePrimaryRuleKey(
  compiled: CompiledStorageRule,
  specs: readonly IrBucketPrefixSpec[],
  rawR2Key: string,
): string {
  const validKey = assertKeyOwnedByCompiledRule(compiled, specs, rawR2Key, "write");
  assertKeyMatchesShape(compiled.spec, validKey);
  assertNotDeclaredSidecarForSpec(compiled.spec, validKey);
  if (
    !compiled.spec.allowActiveContent &&
    isActiveAssetType({ filename: validKey })
  ) {
    throw new OrbValidationError([
      {
        message: `Active content key blocked by storage rule '${compiled.spec.id}'`,
      },
    ]);
  }
  assertAllowedExtensionForRule(compiled, validKey);
  return validKey;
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
  const compiled = compileStorageSpecs(specs).byId.get(ruleId);
  if (!compiled) {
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
  const transform = getUniformTransform(compiled.spec);
  const fullR2Key = applyKeyTransform(trimmed, transform);
  const validKey = validatePrimaryRuleKey(compiled, specs, fullR2Key);
  return invertKeyTransform(validKey, transform) as StorageDbValue<RuleId>;
}

/**
 * Instantiates a Lean-backed Orbit Storage Contract for a worker or test harness.
 */
export function createStorageContract<
  TPrincipal = unknown,
  TKeyInputByRule extends object = Record<string, StorageKeyInputShape>,
  TUserRule extends keyof TKeyInputByRule & string = keyof TKeyInputByRule &
    string,
  TInternalRule extends keyof TKeyInputByRule & string = keyof TKeyInputByRule &
    string,
  TPublicRule extends keyof TKeyInputByRule & string = keyof TKeyInputByRule &
    string,
>(
  config: StorageContractConfig<TPrincipal>,
): StorageContract<
  TPrincipal,
  TKeyInputByRule,
  TUserRule,
  TInternalRule,
  TPublicRule
> {
  const compiledSpecs = compileStorageSpecs(config.specs);
  const resolveActorDid =
    config.resolveActorDid ??
    ((p: TPrincipal) => extractNormalizedActorDid(p));
  const resolveBucketFn =
    typeof config.resolveBucket === "function"
      ? config.resolveBucket
      : () => config.resolveBucket as BucketLike;

  function getCompiledRule(ruleId: string): CompiledStorageRule {
    const rule = compiledSpecs.byId.get(ruleId);
    if (!rule) {
      throw new OrbValidationError([
        { message: `Unknown bucket prefix rule: ${ruleId}` },
      ]);
    }
    return rule;
  }

  function getBucket(spec: IrBucketPrefixSpec): BucketLike {
    const bucket = resolveBucketFn(spec.bucketName);
    if (!bucket) {
      throw new BucketAccessError(
        503,
        `Bucket '${spec.bucketName}' is not bound on this host`,
      );
    }
    return bucket;
  }

  function assertContentSafety(
    compiled: CompiledStorageRule,
    r2Key: string,
    options?: EnrichedPutOptions,
    mode: "primary" | "sidecar" = "primary",
  ): void {
    const spec = compiled.spec;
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

    const allowedMimes = compiled.lowerAllowedContentTypes;
    if (allowedMimes.length > 0) {
      if (!essence) {
        throw new OrbValidationError([
          {
            message: `Content-Type is required by storage rule '${spec.id}' (allowed: ${(spec.allowedContentTypes ?? []).join(", ")})`,
          },
        ]);
      }
      const mimeOk = allowedMimes.some((allowed) =>
        allowed.endsWith("/") ? essence!.startsWith(allowed) : essence === allowed,
      );
      if (!mimeOk) {
        throw new OrbValidationError([
          {
            message: `Content-Type '${rawContentType}' is not allowed by storage rule '${spec.id}' (allowed: ${(spec.allowedContentTypes ?? []).join(", ")})`,
          },
        ]);
      }
    }

    assertAllowedExtensionForRule(compiled, r2Key, options?.rawFilename);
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
        `Storage rule '${spec.id}' is not orbInternal; use scope(ruleId, principal)`,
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

  async function enforceReadPolicy(
    spec: IrBucketPrefixSpec,
    mode: "user" | "internal" | "public",
    principal: TPrincipal | undefined,
    leadingSegment: string | null,
  ): Promise<void> {
    if (mode === "internal" || mode === "public") return;
    const policy: IrWritePolicy = spec.writePolicy ?? { kind: "operator" };
    const isScopedActor =
      policy.kind === "authenticated" && policy.scopedToActor;
    const effectiveReadPolicy =
      spec.readPolicy ??
      (spec.publicUrlPrefix != null ? "public" : "sameAsWrite");
    if (isScopedActor || effectiveReadPolicy === "sameAsWrite") {
      await enforceWritePolicy(spec, mode, principal, leadingSegment);
      return;
    }
    await resolveActorContext(spec, principal);
  }

  function makeScope<R extends string, TKeyInput>(
    ruleId: R,
    mode: "user" | "internal" | "public",
    principal: TPrincipal | undefined,
  ): StorageScope<R, TKeyInput> {
    const compiled = getCompiledRule(ruleId);
    const spec = compiled.spec;
    const policy: IrWritePolicy = spec.writePolicy ?? { kind: "operator" };

    if (mode === "user" && policy.kind === "orbInternal") {
      throw new OrbAuthError(
        `Storage rule '${spec.id}' is orbInternal and cannot be opened with a user principal`,
      );
    }
    if (mode === "internal" && policy.kind !== "orbInternal") {
      throw new OrbAuthError(
        `Storage rule '${spec.id}' is not orbInternal; use scope(ruleId, principal)`,
      );
    }
    if (mode === "public") {
      const isPublic =
        spec.readPolicy !== undefined
          ? spec.readPolicy === "public"
          : spec.publicUrlPrefix != null;
      if (!isPublic) {
        throw new OrbAuthError(
          `Storage rule '${spec.id}' is private (readPolicy '${spec.readPolicy ?? "sameAsWrite"}') and cannot be opened with PUBLIC_READ`,
        );
      }
    }

    const transform = getUniformTransform(spec);

    function mintKey(r2Key: string): StorageKey<R> {
      return {
        ruleId,
        r2Key,
        dbValue: invertKeyTransform(r2Key, transform) as StorageDbValue<R>,
        publicUrl: buildPublicUrl(spec, r2Key),
      };
    }

    function mintReceipt(
      key: StorageKey<R>,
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
        ruleId: key.ruleId,
        bucketName: spec.bucketName,
        r2Key: key.r2Key,
        dbValue: key.dbValue,
        publicUrl: key.publicUrl,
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

    function toRawR2Key(key: TKeyInput | string): {
      r2Key: string;
      leadingSegment: string | null;
    } {
      if (typeof key === "string") {
        const valid = assertKeyOwnedByCompiledRule(
          compiled,
          config.specs,
          key,
          "write",
        );
        assertKeyMatchesShape(spec, valid);
        return { r2Key: valid, leadingSegment: leadingSegmentOf(valid) };
      }
      const { relKey, leadingSegment } = buildRelativeKeyForShape(
        spec,
        key as StorageKeyInputShape,
      );
      const valid = assertKeyOwnedByCompiledRule(
        compiled,
        config.specs,
        `${spec.prefix}${relKey}`,
        "write",
      );
      return { r2Key: valid, leadingSegment };
    }

    const writeMode = mode === "internal" ? "internal" : "user";

    async function resolvePrimaryKey(
      key: TKeyInput | string,
    ): Promise<StorageKey<R>> {
      const { r2Key, leadingSegment } = toRawR2Key(key);
      assertNotDeclaredSidecarForSpec(spec, r2Key);
      if (!spec.allowActiveContent && isActiveAssetType({ filename: r2Key })) {
        throw new OrbValidationError([
          { message: `Active content key blocked by storage rule '${spec.id}'` },
        ]);
      }
      assertAllowedExtensionForRule(compiled, r2Key);
      await enforceWritePolicy(spec, writeMode, principal, leadingSegment);
      return mintKey(r2Key);
    }

    async function transferObject(
      fromKey: string,
      toKey: TKeyInput | string,
      isMove: boolean,
      options?: { readonly overwrite?: boolean },
    ): Promise<BlobReceipt<R>> {
      const verb = isMove ? "move" : "copy";
      if (spec.immutable && options?.overwrite) {
        throw new OrbValidationError([
          {
            message: `Storage rule '${spec.id}' is immutable and does not allow overwrite on ${verb}`,
          },
        ]);
      }
      const validFrom = assertKeyOwnedByCompiledRule(
        compiled,
        config.specs,
        fromKey,
        "read",
      );
      const { r2Key: validTo, leadingSegment: toSeg } = toRawR2Key(toKey);
      assertNotDeclaredSidecarForSpec(spec, validTo);
      const fromSeg = leadingSegmentOf(validFrom);
      await enforceWritePolicy(spec, writeMode, principal, fromSeg);
      if (toSeg !== fromSeg) {
        await enforceWritePolicy(spec, writeMode, principal, toSeg);
      }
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
            message: `Active source object '${validFrom}' cannot be ${isMove ? "moved" : "copied"} under passive rule '${spec.id}'`,
          },
        ]);
      }
      assertContentSafety(compiled, validTo, {
        httpMetadata: srcHead.httpMetadata,
      });
      const res = isMove
        ? await moveBucketObject(bucket, spec.bucketName, {
            from: validFrom,
            to: validTo,
            overwrite: spec.immutable ? false : options?.overwrite,
            srcHead,
          })
        : await copyBucketObject(bucket, spec.bucketName, {
            from: validFrom,
            to: validTo,
            overwrite: spec.immutable ? false : options?.overwrite,
            srcHead,
          });
      return mintReceipt(
        mintKey(validTo),
        res.size,
        {
          key: validTo,
          size: res.size,
          etag: res.etag ?? "",
          uploaded: new Date(),
          httpMetadata: srcHead.httpMetadata,
        },
        { httpMetadata: srcHead.httpMetadata },
      );
    }

    const internals: StorageScopeInternals<R, TKeyInput> = {
      ruleId,
      spec,
      mode: writeMode,
      getBucket: () => getBucket(spec),
      resolveActorContext: () => resolveActorContext(spec, principal),
      resolvePrimaryKey,
      assertContentSafety: (r2Key, opts, m) =>
        assertContentSafety(compiled, r2Key, opts, m),
      mintReceipt,
      mintKey,
      validateOwnedKey: (rawKey, m = "write") =>
        assertKeyOwnedByCompiledRule(compiled, config.specs, rawKey, m),
      assertKeyMatchesShape: (r2Key) => assertKeyMatchesShape(spec, r2Key),
      assertNotDeclaredSidecar: (r2Key) =>
        assertNotDeclaredSidecarForSpec(spec, r2Key),
      enforceWritePolicy: (r2Key) =>
        enforceWritePolicy(spec, writeMode, principal, leadingSegmentOf(r2Key)),
    };

    const scope: StorageScope<R, TKeyInput> = {
      ruleId,
      spec,
      [STORAGE_SCOPE_INTERNALS]: internals,

      resolveKey: resolvePrimaryKey,

      async put(
        key: TKeyInput | string,
        body: StorageBody,
        rawOptions?: StoragePutOptions & {
          readonly track?: (receipt: BlobReceipt<R>) => Promise<unknown>;
        },
      ): Promise<any> {
        if (spec.immutable && rawOptions?.onConflict === "overwrite") {
          throw new OrbValidationError([
            {
              message: `Storage rule '${spec.id}' is immutable and does not allow onConflict: "overwrite"`,
            },
          ]);
        }
        const effectiveOnConflict = spec.immutable
          ? "reject"
          : (rawOptions?.onConflict ?? "overwrite");
        const options = enrichPutOptionsFromBody(body, rawOptions);
        const bucket = getBucket(spec);

        let builtKey: StorageKey<R>;
        let contentMode: "primary" | "sidecar" = "primary";

        if (rawOptions?.sidecarOf !== undefined) {
          contentMode = "sidecar";
          if (typeof key !== "string") {
            throw new OrbValidationError([
              {
                message: `Sidecar writes require a string sidecar key on storage rule '${spec.id}'`,
              },
            ]);
          }
          const parentKey =
            typeof rawOptions.sidecarOf === "string"
              ? rawOptions.sidecarOf
              : rawOptions.sidecarOf.parentKey;
          const allowMissingParent =
            typeof rawOptions.sidecarOf === "object" &&
            rawOptions.sidecarOf.allowMissingParent === true;

          const validParent = assertKeyOwnedByCompiledRule(
            compiled,
            config.specs,
            parentKey,
            "write",
          );
          assertKeyMatchesShape(spec, validParent);
          const sidecarKey = assertKeyOwnedByCompiledRule(
            compiled,
            config.specs,
            key,
            "write",
          );
          const sidecars =
            spec.ownership.kind === "tracked" ? spec.ownership.sidecars : [];
          if (!deriveSidecarParentKeys(sidecarKey, sidecars).includes(validParent)) {
            throw new OrbValidationError([
              {
                message: `Key '${sidecarKey}' is not a declared sidecar of '${validParent}' in rule '${spec.id}'`,
              },
            ]);
          }
          await enforceWritePolicy(
            spec,
            writeMode,
            principal,
            leadingSegmentOf(sidecarKey),
          );
          assertContentSafety(compiled, sidecarKey, options, "sidecar");
          if (!allowMissingParent) {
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
          builtKey = mintKey(sidecarKey);
        } else {
          const { r2Key, leadingSegment } = toRawR2Key(key);
          assertNotDeclaredSidecarForSpec(spec, r2Key);
          await enforceWritePolicy(spec, writeMode, principal, leadingSegment);
          assertContentSafety(compiled, r2Key, options, "primary");
          builtKey = mintKey(r2Key);
        }

        const trackFn = rawOptions?.track;
        // For trackFn with overwrite: check whether the object pre-existed so rollback never deletes
        // a pre-existing object. For reject/immutable on non-streams, skip pre-flight head() (2->1 RTT)!
        let prev: BucketObjectLike | null = null;
        if (
          trackFn &&
          (effectiveOnConflict === "overwrite" || body instanceof ReadableStream)
        ) {
          prev =
            typeof bucket.head === "function"
              ? await bucket.head(builtKey.r2Key)
              : await bucket.get(builtKey.r2Key);
          if (prev && effectiveOnConflict === "reject") {
            throw new BucketAccessError(
              409,
              `Object already exists at '${builtKey.r2Key}'`,
            );
          }
        }

        const { normalizedBody, knownSize } = await prepareBodyForPut(
          spec,
          body,
          options,
          contentMode,
        );
        const putRes = await bucket.put(builtKey.r2Key, normalizedBody, {
          httpMetadata: options.httpMetadata,
          customMetadata: buildStampedCustomMetadata(spec, options.customMetadata),
          ...(effectiveOnConflict === "reject"
            ? { onlyIf: { etagDoesNotMatch: "*" } }
            : {}),
        });
        if (putRes === null) {
          throw new BucketAccessError(
            409,
            spec.immutable
              ? `Immutable object already exists at '${builtKey.r2Key}'`
              : `Object already exists at '${builtKey.r2Key}'`,
          );
        }
        const receipt = mintReceipt(builtKey, knownSize, putRes, options);
        if (!trackFn) return receipt;

        try {
          const tracked = await trackFn(receipt);
          return { receipt, tracked };
        } catch (err) {
          if (!prev) {
            if (typeof bucket.head === "function" && putRes?.etag) {
              const current = await bucket.head(builtKey.r2Key).catch(() => undefined);
              if (current && current.etag === putRes.etag) {
                await bucket.delete(builtKey.r2Key).catch(() => {});
              }
            } else if (!putRes?.etag) {
              await bucket.delete(builtKey.r2Key).catch(() => {});
            }
          }
          throw err;
        }
      },

      copy(fromKey, toKey, options) {
        return transferObject(fromKey, toKey, false, options);
      },

      move(fromKey, toKey, options) {
        return transferObject(fromKey, toKey, true, options);
      },

      async delete(keys: string | readonly string[]): Promise<void> {
        const list = typeof keys === "string" ? [keys] : keys;
        if (list.length === 0) return;
        const validated: string[] = [];
        const authorizedSegments = new Set<string | null>();
        for (const rawKey of list) {
          const validKey = assertKeyOwnedByCompiledRule(
            compiled,
            config.specs,
            rawKey,
            "read",
          );
          const seg = leadingSegmentOf(validKey);
          if (!authorizedSegments.has(seg)) {
            await enforceWritePolicy(spec, writeMode, principal, seg);
            authorizedSegments.add(seg);
          }
          validated.push(validKey);
        }
        const bucket = getBucket(spec);
        for (let i = 0; i < validated.length; i += DELETE_BATCH_SIZE) {
          const batch = validated.slice(i, i + DELETE_BATCH_SIZE);
          await bucket.delete(batch.length === 1 ? batch[0]! : batch);
        }
      },

      async get(
        r2Key: string,
        options?: BucketGetOptions,
      ): Promise<BucketObjectBodyLike | null> {
        const validKey = assertKeyOwnedByCompiledRule(
          compiled,
          config.specs,
          r2Key,
          "read",
        );
        await enforceReadPolicy(
          spec,
          mode,
          principal,
          leadingSegmentOf(validKey),
        );
        return await getBucket(spec).get(validKey, options);
      },

      async head(r2Key: string): Promise<BucketObjectLike | null> {
        const validKey = assertKeyOwnedByCompiledRule(
          compiled,
          config.specs,
          r2Key,
          "read",
        );
        await enforceReadPolicy(
          spec,
          mode,
          principal,
          leadingSegmentOf(validKey),
        );
        return await getBucket(spec).head(validKey);
      },

      async list(options?: {
        readonly subPrefix?: string;
        readonly delimiter?: string;
        readonly limit?: number;
        readonly cursor?: string;
      }): Promise<BucketListPageLike> {
        let sub = options?.subPrefix ? options.subPrefix.replace(/^\/+/, "") : "";
        if (sub) {
          const trimmedSub = sub.replace(/\/+$/, "");
          if (trimmedSub) {
            validateStorageKey(trimmedSub, "read");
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
        if (fullPrefix !== spec.prefix && compiled.directChildPrefixes.length > 0) {
          const probe = fullPrefix.endsWith("/") ? fullPrefix : `${fullPrefix}/`;
          if (
            !isKeyOwnedByCompiledRule(compiled, fullPrefix) ||
            !isKeyOwnedByCompiledRule(compiled, probe)
          ) {
            throw new OrbValidationError([
              {
                message: `subPrefix '${sub}' belongs to a child rule, not '${spec.id}'`,
              },
            ]);
          }
        }

        const page = await getBucket(spec).list({
          prefix: fullPrefix || undefined,
          delimiter: options?.delimiter,
          limit: options?.limit,
          cursor: options?.cursor,
        });

        // Fast-path: 20/22 rules have 0 child rules and no actor-prefix filter -> zero filtering!
        if (
          compiled.directChildPrefixes.length === 0 &&
          !requiredActorPrefix
        ) {
          return page;
        }
        return {
          ...page,
          objects: page.objects.filter(
            (obj) =>
              isKeyOwnedByCompiledRule(compiled, obj.key) &&
              (!requiredActorPrefix || obj.key.startsWith(requiredActorPrefix)),
          ),
          delimitedPrefixes: page.delimitedPrefixes?.filter(
            (pfx) =>
              isKeyOwnedByCompiledRule(compiled, pfx) &&
              (!requiredActorPrefix || pfx.startsWith(requiredActorPrefix)),
          ),
        };
      },
    };

    return scope;
  }

  return {
    scope(ruleId: any, authOrPrincipal: any): any {
      if (authOrPrincipal === ORB_INTERNAL) {
        return makeScope(ruleId, "internal", undefined);
      }
      if (authOrPrincipal === PUBLIC_READ) {
        const s = makeScope(ruleId, "public", undefined);
        return {
          ruleId: s.ruleId,
          spec: s.spec,
          get: s.get,
          head: s.head,
          list: s.list,
        };
      }
      return makeScope(ruleId, "user", authOrPrincipal);
    },
  };
}
