import type {
  IrBucketPrefixSpec,
  IrKeyTransform,
  IrSidecarRule,
} from "./codegen/types.ts";
import { OrbError } from "./types.ts";

const MAX_KEY_BYTES = 1024;
const textEncoder = new TextEncoder();

const RESERVED_DEVICE_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i;
const PCT_TRAVERSAL_RE = /%2e|%2f|%5c|%00/i;
const UNICODE_FORBIDDEN_RE = /[\p{Cc}\p{Cf}\p{Cs}\p{NChar}\u2028\u2029]/u;

function keyErr(message: string): OrbError {
  return new OrbError("invalid_input", message, { status: 400 });
}

/**
 * Validates an R2/S3 object key for `"read"` or `"write"` (`"canonical"`).
 * Fast-paths pure printable ASCII (`0x20..0x7e`, `length <= 1024`) to avoid
 * `TextEncoder.encode()`, ICU `.normalize("NFC")`, and Unicode regexes on 99.9% of keys.
 */
export function validateStorageKey(
  rawKey: string,
  mode: "read" | "write",
): string {
  if (typeof rawKey !== "string" || rawKey.length === 0) {
    throw keyErr("Object key must not be empty");
  }

  let isPurePrintableAscii = rawKey.length <= MAX_KEY_BYTES;
  let hasBackslash = false;
  let hasQueryOrHash = false;
  let hasPercent = false;

  for (let i = 0; i < rawKey.length; i++) {
    const c = rawKey.charCodeAt(i);
    if (c < 0x20 || c === 0x7f) {
      throw keyErr("Object key must not contain control characters or NUL bytes");
    }
    if (c >= 0x80) {
      isPurePrintableAscii = false;
    } else if (c === 0x5c) {
      hasBackslash = true;
    } else if (c === 0x3f || c === 0x23) {
      hasQueryOrHash = true;
    } else if (c === 0x25) {
      hasPercent = true;
    }
  }

  if (!isPurePrintableAscii) {
    if (textEncoder.encode(rawKey).byteLength > MAX_KEY_BYTES) {
      throw keyErr(`Object key exceeds ${MAX_KEY_BYTES} bytes`);
    }
    if (UNICODE_FORBIDDEN_RE.test(rawKey)) {
      throw keyErr(
        "Object key must not contain Unicode control, BiDi, surrogate, non-character, or invisible format characters",
      );
    }
  }

  if (hasBackslash) {
    throw keyErr("Object key must not contain backslashes");
  }

  if (mode === "write") {
    if (hasQueryOrHash || (!isPurePrintableAscii && /[\uff0f\uff0e]/.test(rawKey))) {
      throw keyErr(
        "Object key must not contain '?', '#', or fullwidth path confusables",
      );
    }
    if (hasPercent && PCT_TRAVERSAL_RE.test(rawKey)) {
      throw keyErr(
        "Object key must not contain percent-encoded path separators or traversal",
      );
    }
    if (!isPurePrintableAscii && rawKey.normalize("NFC") !== rawKey) {
      throw keyErr("Object key must be Unicode NFC-normalized");
    }
    if (rawKey.startsWith("/") || rawKey.endsWith("/")) {
      throw keyErr("Destination object key must not start or end with '/'");
    }
    if (rawKey.includes("//")) {
      throw keyErr(
        "Destination object key must not contain empty path segments ('//')",
      );
    }
  }

  const normalized = rawKey.startsWith("/") ? rawKey.replace(/^\/+/, "") : rawKey;
  const segments = normalized.split("/");
  for (const seg of segments) {
    if (seg === "." || seg === "..") {
      throw keyErr("Object key must not contain '.' or '..' path segments");
    }
    if (mode === "write" && (seg.trim() !== seg || seg.length === 0)) {
      throw keyErr(
        "Object key path segments must not be empty or have leading/trailing whitespace",
      );
    }
    if (mode === "write" && seg.endsWith(".")) {
      throw keyErr("Object key path segments must not end with '.'");
    }
    if (mode === "write" && RESERVED_DEVICE_RE.test(seg)) {
      throw keyErr(`Object key path segment '${seg}' is a reserved device name`);
    }
  }

  return rawKey;
}

/** RFC 3986 path-segment percent-encoding (also encodes `! ' ( ) *`). */
export function encodeRfc3986Segment(segment: string): string {
  return encodeURIComponent(segment).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

/** Strips optional weak (`W/`) prefix and surrounding double quotes from an ETag. */
export function stripEtagQuotes(etag: string | null | undefined): string | null {
  if (!etag) return null;
  let s = etag.trim();
  if (s.startsWith("W/") || s.startsWith("w/")) s = s.slice(2).trim();
  if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) {
    s = s.slice(1, -1);
  }
  return s || null;
}

export interface CompiledStorageRule {
  readonly spec: IrBucketPrefixSpec;
  /** Direct child rule prefixes in the same bucket (empty for 20/22 rules → O(1) ownership check). */
  readonly directChildPrefixes: readonly string[];
  readonly lowerAllowedContentTypes: readonly string[];
  readonly lowerAllowedExtensions: readonly string[];
}

export interface CompiledStorageSpecs {
  readonly specs: readonly IrBucketPrefixSpec[];
  readonly byId: ReadonlyMap<string, CompiledStorageRule>;
  /** Per-bucket rules sorted by `prefix.length` descending (first `startsWith` match is longest). */
  readonly byBucketDesc: ReadonlyMap<string, readonly IrBucketPrefixSpec[]>;
}

const compiledSpecsCache = new WeakMap<
  readonly IrBucketPrefixSpec[],
  CompiledStorageSpecs
>();

export function compileStorageSpecs(
  specs: readonly IrBucketPrefixSpec[],
): CompiledStorageSpecs {
  const cached = compiledSpecsCache.get(specs);
  if (cached) return cached;

  const byBucketDesc = new Map<string, IrBucketPrefixSpec[]>();
  for (const spec of specs) {
    let list = byBucketDesc.get(spec.bucketName);
    if (!list) {
      list = [];
      byBucketDesc.set(spec.bucketName, list);
    }
    list.push(spec);
  }
  for (const list of byBucketDesc.values()) {
    list.sort((a, b) => b.prefix.length - a.prefix.length);
  }

  const byId = new Map<string, CompiledStorageRule>();
  for (const spec of specs) {
    const sameBucket = byBucketDesc.get(spec.bucketName) ?? [];
    const childPrefixes: string[] = [];
    for (const other of sameBucket) {
      if (other.id === spec.id) continue;
      if (
        other.prefix.length > spec.prefix.length &&
        other.prefix.startsWith(spec.prefix)
      ) {
        childPrefixes.push(other.prefix);
      }
    }
    byId.set(spec.id, {
      spec,
      directChildPrefixes: childPrefixes,
      lowerAllowedContentTypes: (spec.allowedContentTypes ?? []).map((ct) =>
        ct.toLowerCase(),
      ),
      lowerAllowedExtensions: (spec.allowedExtensions ?? []).map((ext) =>
        ext.toLowerCase(),
      ),
    });
  }

  const compiled: CompiledStorageSpecs = {
    specs,
    byId,
    byBucketDesc,
  };
  compiledSpecsCache.set(specs, compiled);
  return compiled;
}

/**
 * Longest-prefix rule matcher for `(bucketName, key)`.
 * Mirrors Lean's `OrbitFormal.Semantics.Topology.matchPrefixRule`.
 */
export function matchPrefixRule(
  specs: readonly IrBucketPrefixSpec[],
  bucketName: string,
  key: string,
): IrBucketPrefixSpec | null {
  const bucketRules = compileStorageSpecs(specs).byBucketDesc.get(bucketName);
  if (!bucketRules) return null;
  for (const spec of bucketRules) {
    if (key.startsWith(spec.prefix)) return spec;
  }
  return null;
}

/** Applies Lean's `KeyTransform` to map a DB column value into an R2 object key. */
export function applyKeyTransform(
  rawValue: string,
  transform: IrKeyTransform,
): string {
  const trimmed = rawValue.trim();
  if (transform.kind === "identity") return trimmed;
  if (trimmed.startsWith(transform.fromPrefix)) {
    return transform.toPrefix + trimmed.slice(transform.fromPrefix.length);
  }
  return trimmed;
}

/** Inverse of Lean's `KeyTransform` — maps a physical R2 key back to its DB column value. */
export function invertKeyTransform(
  r2Key: string,
  transform: IrKeyTransform,
): string {
  if (transform.kind === "identity") return r2Key;
  if (r2Key.startsWith(transform.toPrefix)) {
    return transform.fromPrefix + r2Key.slice(transform.toPrefix.length);
  }
  return r2Key;
}

/**
 * Given a candidate sidecar key and a rule's `sidecars` list, returns all
 * possible parent primary keys it could be derived from.
 */
export function deriveSidecarParentKeys(
  key: string,
  sidecars: readonly IrSidecarRule[],
): string[] {
  const parents: string[] = [];
  for (const rule of sidecars) {
    if (rule.kind === "appendSuffix") {
      if (key.endsWith(rule.suffix) && key.length > rule.suffix.length) {
        parents.push(key.slice(0, -rule.suffix.length));
      }
    } else if (rule.kind === "replaceExt") {
      if (key.endsWith(rule.toExt) && key.length > rule.toExt.length) {
        parents.push(key.slice(0, -rule.toExt.length) + rule.fromExt);
      }
    }
  }
  return parents;
}
