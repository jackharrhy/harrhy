/**
 * Pure, runtime-agnostic R2 bucket ownership & referential integrity evaluator.
 *
 * Consumes Lean-generated `IrBucketPrefixSpec` rules (`@harrhy/spec/bucket-layout`)
 * and evaluates live R2 object lists + Orb SQLite key/content snapshots without
 * performing any I/O or mutations. Shared identically by Hub Worker (`StorageOrb`,
 * `HubOrbsRpcTarget.bucketAudit`) and the `harrhy bucket audit` CLI.
 */

import type { BucketLike } from "./buckets.ts";
import type {
  IrBucketPrefixSpec,
  IrKeyTransform,
  IrSidecarRule,
} from "./codegen/types.ts";

/** Compile-time read-only bucket surface — `put`, `delete`, and `copy` are absent. */
export type ReadOnlyBucketLike = Pick<BucketLike, "head" | "list">;

export interface AuditBucketObject {
  readonly key: string;
  readonly size: number;
  readonly uploaded: string;
}

export interface AuditFinding {
  readonly ruleId: string;
  readonly locator: string;
  readonly target: string;
  readonly reason: string;
}

export interface AuditOrphanBlob {
  readonly ruleId: string;
  readonly key: string;
  readonly size: number;
  readonly uploaded: string;
  readonly reason: "unreferenced" | "invalid_segment_ref";
}

export interface BucketAuditSummary {
  readonly bucket: string;
  readonly status: "ok" | "drift" | "truncated";
  readonly r2Objects: number;
  readonly r2Bytes: number;
  readonly r2Truncated: boolean;
  readonly dbTruncated: boolean;
  readonly graceHours: number;
  readonly danglingDbCount: number;
  readonly danglingUrlCount: number;
  readonly legacyUrlCount: number;
  readonly unclaimedCount: number;
  readonly orphanCount: number;
  readonly orphanBytes: number;
  readonly danglingDbRefs: readonly AuditFinding[];
  readonly danglingContentUrls: readonly AuditFinding[];
  readonly legacyContentUrls: readonly AuditFinding[];
  readonly unclaimedKeys: readonly string[];
  readonly orphanBlobs: readonly AuditOrphanBlob[];
}

export interface BucketAuditReport {
  readonly auditedAt: string;
  readonly durationMs: number;
  readonly status: "ok" | "drift" | "truncated";
  readonly buckets: readonly BucketAuditSummary[];
}

export interface ExtractedContentRef {
  readonly kind: "url" | "obsidian";
  readonly value: string;
}

export interface ContentRowInput {
  readonly ruleId: string;
  readonly orbInstance: string;
  readonly tableName: string;
  readonly pk: string;
  readonly colName: string;
  readonly siteId: string;
  readonly canonicalPrefix: string;
  readonly forbiddenLegacyPrefixes: readonly string[];
  readonly refs: readonly ExtractedContentRef[];
}

export interface SiteBucketMapping {
  readonly bucketName: string;
  readonly keyPrefix: string;
}

export interface EvaluateBucketAuditInput {
  readonly bucket: string;
  readonly specs: readonly IrBucketPrefixSpec[];
  readonly objects: readonly AuditBucketObject[];
  readonly r2Truncated: boolean;
  readonly dbTruncated: boolean;
  /** Live DB keys per ruleId (already transformed via `applyKeyTransform`). */
  readonly dbKeysByRule: ReadonlyMap<string, ReadonlySet<string>>;
  /** Live valid first-path-segment values per ruleId (for `segmentRef`). */
  readonly segmentRefValuesByRule?: ReadonlyMap<string, ReadonlySet<string>>;
  /** Content rows to verify against R2 & canonical URL templates. */
  readonly contentRows?: readonly ContentRowInput[];
  /** SiteId -> (bucketName, keyPrefix) for resolving `/asset/site/<siteId>/...` URLs. */
  readonly siteBuckets?: ReadonlyMap<string, SiteBucketMapping>;
  /** All R2 keys across buckets (enables cross-site `/asset/site/<other>/...` checks). */
  readonly allR2KeysByBucket?: ReadonlyMap<string, ReadonlySet<string>>;
  /** Optional grace window override (hours). */
  readonly graceHoursOverride?: number;
  /** Current timestamp in ms (defaults to `Date.now()`). */
  readonly nowMs?: number;
  /** Max findings retained per category (counts are always exact). Defaults to 50. */
  readonly maxSamples?: number;
}

/** Applies a Lean `KeyTransform` to map a raw DB column value to a physical R2 key. */
export function applyKeyTransform(
  raw: string,
  transform: IrKeyTransform,
): string {
  const trimmed = raw.trim();
  if (transform.kind === "identity") return trimmed;
  if (trimmed.startsWith(transform.fromPrefix)) {
    return `${transform.toPrefix}${trimmed.slice(transform.fromPrefix.length)}`;
  }
  return trimmed;
}

/** Matches an R2 key to the most specific (longest-prefix) `IrBucketPrefixSpec` in its bucket. */
export function matchPrefixRule(
  specs: readonly IrBucketPrefixSpec[],
  bucketName: string,
  key: string,
): IrBucketPrefixSpec | null {
  let best: IrBucketPrefixSpec | null = null;
  for (const s of specs) {
    if (s.bucketName !== bucketName) continue;
    if (s.prefix === "" || key.startsWith(s.prefix)) {
      if (!best || s.prefix.length > best.prefix.length) {
        best = s;
      }
    }
  }
  return best;
}

/** Returns candidate parent keys if `key` matches any `IrSidecarRule`. */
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
        parents.push(`${key.slice(0, -rule.toExt.length)}${rule.fromExt}`);
      }
    }
  }
  return parents;
}

/** Mirrors `sanitizeAssetPath` in `@harrhy/hub` for safe fallback lookups. */
function sanitizeAssetSegment(seg: string): string {
  return seg.replace(/\s+/g, "_").replace(/[^A-Za-z0-9._-]/g, "_");
}

function decodePathSegments(rawPath: string): string {
  return rawPath
    .split("/")
    .map((seg) => {
      try {
        return decodeURIComponent(seg);
      } catch {
        return seg;
      }
    })
    .join("/");
}

function isTemplatePlaceholder(url: string): boolean {
  return /[{}<>]/.test(url) || url.endsWith("/...") || url === "/asset/...";
}

function cleanUrlToken(raw: string): string {
  return raw
    .trim()
    .split(/[?#]/)[0]!
    .replace(/[)"'`>,.\]]+$/, "");
}

/**
 * Fence- and backtick-aware Markdown asset reference extractor.
 *
 * - Strips YAML frontmatter.
 * - Skips fenced code blocks unless `lang === "component"` (where it inspects
 *   media props `image:`, `src:`, `adornments:` JSON, and relative `url:`).
 * - Strips inline backtick code spans before scanning so documentation prose
 *   (e.g. `` `/asset/...` ``) never triggers false `legacy_url` alerts.
 * - Extracts Obsidian `![[filename|size]]` as `{ kind: "obsidian" }` so it is
 *   checked directly against R2 without ever being misclassified as `legacy_url`.
 */
export function extractMarkdownAssetRefs(
  markdown: string,
): ExtractedContentRef[] {
  if (!markdown) return [];
  const refs: ExtractedContentRef[] = [];

  // Strip YAML frontmatter
  let body = markdown;
  if (body.startsWith("---\n") || body.startsWith("---\r\n")) {
    const endIdx = body.indexOf("\n---", 3);
    if (endIdx !== -1) {
      const afterEnd = body.indexOf("\n", endIdx + 4);
      body = afterEnd === -1 ? "" : body.slice(afterEnd + 1);
    }
  }

  const lines = body.split(/\r?\n/);
  let inFence = false;
  let fenceLang = "";

  for (const rawLine of lines) {
    const fenceMatch = rawLine.match(/^\s*```([A-Za-z0-9_-]*)/);
    if (fenceMatch) {
      if (!inFence) {
        inFence = true;
        fenceLang = (fenceMatch[1] ?? "").toLowerCase();
      } else {
        inFence = false;
        fenceLang = "";
      }
      continue;
    }

    if (inFence) {
      if (fenceLang === "component") {
        // Parse component fence media properties: `image:`, `src:`, `url:`, `adornments:`
        const propMatch = rawLine.match(/^\s*(image|src|url)\s*:\s*(.+)$/);
        if (propMatch) {
          const val = propMatch[2]!.trim().replace(/^["']|["']$/g, "");
          if (val.startsWith("/") && !isTemplatePlaceholder(val)) {
            refs.push({ kind: "url", value: val });
          }
        }
        const adornMatch = rawLine.match(/^\s*adornments\s*:\s*(.+)$/);
        if (adornMatch) {
          try {
            const parsed = JSON.parse(adornMatch[1]!.trim());
            if (Array.isArray(parsed)) {
              for (const item of parsed) {
                if (
                  item &&
                  typeof item.src === "string" &&
                  item.src.startsWith("/") &&
                  !isTemplatePlaceholder(item.src)
                ) {
                  refs.push({ kind: "url", value: item.src });
                }
              }
            }
          } catch {
            // ignore malformed JSON in component fence
          }
        }
      }
      continue;
    }

    // Outside code fences: strip inline backtick spans first
    const line = rawLine.replace(/`[^`]+`/g, "");

    // 1. Obsidian embeds: ![[filename]] or ![[filename|size]]
    for (const m of line.matchAll(/!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g)) {
      const target = m[1]!.trim();
      if (target && !isTemplatePlaceholder(target)) {
        refs.push({ kind: "obsidian", value: target });
      }
    }

    // 2. Markdown images & links: ![alt](url) and [text](url)
    for (const m of line.matchAll(/!?\[[^\]]*\]\(([^)]+)\)/g)) {
      const rawUrl = m[1]!.trim().split(/\s+/)[0] ?? "";
      if (rawUrl.startsWith("/") && !isTemplatePlaceholder(rawUrl)) {
        refs.push({ kind: "url", value: rawUrl });
      }
    }

    // 3. HTML <img src="..."> and <a href="...">
    for (const m of line.matchAll(
      /<(?:img|video|audio|source|a)\b[^>]*\b(?:src|href|poster)=["']([^"']+)["']/gi,
    )) {
      const rawUrl = m[1]!.trim();
      if (rawUrl.startsWith("/") && !isTemplatePlaceholder(rawUrl)) {
        refs.push({ kind: "url", value: rawUrl });
      }
    }
  }

  return refs;
}

/** Extracts media URLs from a TeaCMS `site_settings` `chrome_json` payload. */
export function extractChromeJsonAssetRefs(
  chromeJson: string,
): ExtractedContentRef[] {
  if (!chromeJson) return [];
  try {
    const parsed = JSON.parse(chromeJson) as Record<string, unknown>;
    const urls: string[] = [];
    if (typeof parsed.portraitUrl === "string") urls.push(parsed.portraitUrl);
    if (typeof parsed.homeBackgroundUrl === "string") {
      urls.push(parsed.homeBackgroundUrl);
    }
    if (Array.isArray(parsed.categories)) {
      for (const c of parsed.categories) {
        if (c && typeof c.backgroundImageUrl === "string") {
          urls.push(c.backgroundImageUrl);
        }
      }
    }
    if (Array.isArray(parsed.socialLinks)) {
      for (const s of parsed.socialLinks) {
        if (s && typeof s.iconUrl === "string") {
          urls.push(s.iconUrl);
        }
      }
    }
    return urls
      .filter((u) => u.startsWith("/") && !isTemplatePlaceholder(u))
      .map((value) => ({ kind: "url" as const, value }));
  } catch {
    return [];
  }
}

/** Extracts `/asset/...` and `/previews/...` URLs from RefBoard node/preview fields. */
export function extractRefBoardAssetRefs(
  text: string | null | undefined,
): ExtractedContentRef[] {
  if (!text) return [];
  const clean = text.replace(/`[^`]+`/g, "");
  const matches =
    clean.match(
      /\/(?:asset|previews)\/[A-Za-z0-9._~:/?#[\]@!$&'()*+,;=%-]+/g,
    ) ?? [];
  const refs: ExtractedContentRef[] = [];
  for (const raw of matches) {
    const cleaned = cleanUrlToken(raw);
    if (cleaned && !isTemplatePlaceholder(cleaned)) {
      refs.push({ kind: "url", value: cleaned });
    }
  }
  return refs;
}

function hasKeyWithSanitizeFallback(
  keySet: ReadonlySet<string>,
  prefix: string,
  decodedPath: string,
): boolean {
  const direct = `${prefix}${decodedPath}`;
  if (keySet.has(direct)) return true;
  const sanitized = decodedPath.split("/").map(sanitizeAssetSegment).join("/");
  return keySet.has(`${prefix}${sanitized}`);
}

/**
 * Evaluates a single bucket's R2 objects against its Lean `IrBucketPrefixSpec` rules,
 * live DB key sets, optional segment-ref sets, and content URL rows.
 */
export function evaluateBucketAudit(
  input: EvaluateBucketAuditInput,
): BucketAuditSummary {
  const nowMs = input.nowMs ?? Date.now();
  const maxSamples = input.maxSamples ?? 50;
  const bucketSpecs = input.specs.filter((s) => s.bucketName === input.bucket);
  const r2Bytes = input.objects.reduce((acc, o) => acc + o.size, 0);
  const defaultGraceHours =
    input.graceHoursOverride ??
    bucketSpecs.reduce((min, s) => Math.min(min, s.graceHours), 24);

  // Never compute set-diffs across a truncated R2 or DB boundary!
  if (input.r2Truncated || input.dbTruncated) {
    return {
      bucket: input.bucket,
      status: "truncated",
      r2Objects: input.objects.length,
      r2Bytes,
      r2Truncated: input.r2Truncated,
      dbTruncated: input.dbTruncated,
      graceHours: defaultGraceHours,
      danglingDbCount: 0,
      danglingUrlCount: 0,
      legacyUrlCount: 0,
      unclaimedCount: 0,
      orphanCount: 0,
      orphanBytes: 0,
      danglingDbRefs: [],
      danglingContentUrls: [],
      legacyContentUrls: [],
      unclaimedKeys: [],
      orphanBlobs: [],
    };
  }

  const r2KeySet = new Set(input.objects.map((o) => o.key));
  const allKeysByBucket = new Map<string, ReadonlySet<string>>(
    input.allR2KeysByBucket ?? [],
  );
  allKeysByBucket.set(input.bucket, r2KeySet);

  const danglingDbRefs: AuditFinding[] = [];
  let danglingDbCount = 0;
  const danglingContentUrls: AuditFinding[] = [];
  let danglingUrlCount = 0;
  const legacyContentUrls: AuditFinding[] = [];
  let legacyUrlCount = 0;
  const unclaimedKeys: string[] = [];
  let unclaimedCount = 0;
  const orphanBlobs: AuditOrphanBlob[] = [];
  let orphanCount = 0;
  let orphanBytes = 0;

  // 1. Check DB -> R2 (dangling DB refs) for each rule
  for (const spec of bucketSpecs) {
    if (spec.ownership.kind === "staticAssets") continue;
    // Skip warm-only DB->R2 check when timeSeriesArchive tiers old objects to a cold bucket
    if (
      spec.ownership.kind === "timeSeriesArchive" &&
      spec.ownership.coldBucket
    ) {
      continue;
    }
    const dbKeys = input.dbKeysByRule.get(spec.id);
    if (!dbKeys) continue;
    for (const key of dbKeys) {
      // Only check keys belonging to this rule's prefix (child rules handle sub-prefixes)
      if (spec.prefix !== "" && !key.startsWith(spec.prefix)) continue;
      if (matchPrefixRule(bucketSpecs, input.bucket, key)?.id !== spec.id) {
        continue;
      }
      if (!r2KeySet.has(key)) {
        danglingDbCount++;
        if (danglingDbRefs.length < maxSamples) {
          danglingDbRefs.push({
            ruleId: spec.id,
            locator: `${input.bucket}:${spec.id}`,
            target: key.slice(0, 160),
            reason: "missing_in_r2",
          });
        }
      }
    }
  }

  // 2. Check R2 -> DB (unclaimed keys, sidecars, segmentRef, and orphan blobs)
  for (const obj of input.objects) {
    const spec = matchPrefixRule(bucketSpecs, input.bucket, obj.key);
    if (!spec) {
      unclaimedCount++;
      if (unclaimedKeys.length < maxSamples) {
        unclaimedKeys.push(obj.key.slice(0, 160));
      }
      continue;
    }

    if (spec.ownership.kind === "staticAssets") continue;

    const graceHours = input.graceHoursOverride ?? spec.graceHours;
    const uploadedMs = Date.parse(obj.uploaded);
    const isPastGrace =
      !Number.isFinite(uploadedMs) ||
      nowMs - uploadedMs >= graceHours * 3_600_000;

    // Check segmentRef (e.g. jack/ref/<boardId>/... must reference an existing ref_boards.id)
    if (spec.ownership.kind === "tracked" && spec.ownership.segmentRef) {
      const validSegs = input.segmentRefValuesByRule?.get(spec.id);
      if (validSegs) {
        const rest = obj.key.slice(spec.prefix.length);
        const firstSeg = rest.split("/")[0] ?? "";
        if (firstSeg && !validSegs.has(firstSeg)) {
          if (isPastGrace) {
            orphanCount++;
            orphanBytes += obj.size;
            if (orphanBlobs.length < maxSamples) {
              orphanBlobs.push({
                ruleId: spec.id,
                key: obj.key.slice(0, 160),
                size: obj.size,
                uploaded: obj.uploaded,
                reason: "invalid_segment_ref",
              });
            }
          }
          continue;
        }
      }
    }

    const dbKeys = input.dbKeysByRule.get(spec.id);
    if (dbKeys?.has(obj.key)) continue;

    // Check sidecars (e.g. artbin *.preview.png, *.thumbnail.webp, .bsp -> .artbin-bsp.json)
    if (
      spec.ownership.kind === "tracked" &&
      spec.ownership.sidecars.length > 0 &&
      dbKeys
    ) {
      const parentCandidates = deriveSidecarParentKeys(
        obj.key,
        spec.ownership.sidecars,
      );
      if (parentCandidates.some((p) => dbKeys.has(p))) continue;
    }

    if (isPastGrace) {
      orphanCount++;
      orphanBytes += obj.size;
      if (orphanBlobs.length < maxSamples) {
        orphanBlobs.push({
          ruleId: spec.id,
          key: obj.key.slice(0, 160),
          size: obj.size,
          uploaded: obj.uploaded,
          reason: "unreferenced",
        });
      }
    }
  }

  // 3. Check content URLs (canonical & legacy & R2 existence)
  for (const row of input.contentRows ?? []) {
    const locator = `${row.orbInstance}:${row.tableName}:${row.pk}:${row.colName}`;
    for (const ref of row.refs) {
      if (ref.kind === "obsidian") {
        // Resolve ![[filename]] directly against the current site's bucket/prefix
        const mapping = input.siteBuckets?.get(row.siteId) ?? {
          bucketName: input.bucket,
          keyPrefix: `${row.siteId}/`,
        };
        const targetKeys = allKeysByBucket.get(mapping.bucketName);
        if (targetKeys) {
          const decoded = decodePathSegments(ref.value);
          if (
            !hasKeyWithSanitizeFallback(targetKeys, mapping.keyPrefix, decoded)
          ) {
            danglingUrlCount++;
            if (danglingContentUrls.length < maxSamples) {
              danglingContentUrls.push({
                ruleId: row.ruleId,
                locator,
                target: `![[${ref.value}]]`.slice(0, 160),
                reason: `missing_in_${mapping.bucketName}`,
              });
            }
          }
        }
        continue;
      }

      const cleaned = cleanUrlToken(ref.value);
      // Canonical `/asset/site/<targetSite>/<rest>` (including cross-site refs!)
      if (cleaned.startsWith("/asset/site/")) {
        const rest = cleaned.slice("/asset/site/".length);
        const slash = rest.indexOf("/");
        if (slash === -1) {
          danglingUrlCount++;
          if (danglingContentUrls.length < maxSamples) {
            danglingContentUrls.push({
              ruleId: row.ruleId,
              locator,
              target: cleaned.slice(0, 160),
              reason: "malformed_asset_site_url",
            });
          }
          continue;
        }
        const targetSiteId = rest.slice(0, slash);
        const decodedRest = decodePathSegments(rest.slice(slash + 1));
        const mapping = input.siteBuckets?.get(targetSiteId);
        if (!mapping) continue; // unknown external site
        const targetKeys = allKeysByBucket.get(mapping.bucketName);
        if (!targetKeys) continue; // bucket not loaded in this run
        if (
          !hasKeyWithSanitizeFallback(
            targetKeys,
            mapping.keyPrefix,
            decodedRest,
          )
        ) {
          danglingUrlCount++;
          if (danglingContentUrls.length < maxSamples) {
            danglingContentUrls.push({
              ruleId: row.ruleId,
              locator,
              target: cleaned.slice(0, 160),
              reason: `missing_in_${mapping.bucketName}`,
            });
          }
        }
        continue;
      }

      // Check forbidden legacy prefixes (e.g. `/asset/` without `/asset/site/`, `/previews/`)
      const isForbidden = row.forbiddenLegacyPrefixes.some((pfx) =>
        cleaned.startsWith(pfx),
      );
      if (isForbidden) {
        legacyUrlCount++;
        if (legacyContentUrls.length < maxSamples) {
          legacyContentUrls.push({
            ruleId: row.ruleId,
            locator,
            target: cleaned.slice(0, 160),
            reason: `expected_${row.canonicalPrefix}`,
          });
        }
      }
    }
  }

  const hasDrift =
    danglingDbCount > 0 ||
    danglingUrlCount > 0 ||
    legacyUrlCount > 0 ||
    unclaimedCount > 0;

  return {
    bucket: input.bucket,
    status: hasDrift ? "drift" : "ok",
    r2Objects: input.objects.length,
    r2Bytes,
    r2Truncated: false,
    dbTruncated: false,
    graceHours: defaultGraceHours,
    danglingDbCount,
    danglingUrlCount,
    legacyUrlCount,
    unclaimedCount,
    orphanCount,
    orphanBytes,
    danglingDbRefs,
    danglingContentUrls,
    legacyContentUrls,
    unclaimedKeys,
    orphanBlobs,
  };
}
