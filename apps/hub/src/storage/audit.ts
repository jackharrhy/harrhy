/**
 * Hub-side R2 bucket ownership & referential integrity auditor.
 *
 * Uses the Lean-generated `BUCKET_PREFIX_SPECS` (`@harrhy/spec/bucket-layout`)
 * and the shared pure evaluator (`@harrhy/orbit/bucket-audit`) to audit
 * Hub-bound R2 buckets against live Orb SQLite tables.
 *
 * Strictly read-only: only `head`/`list` R2 operations and `allowWrite: false`
 * SQL queries derived from generated Lean constants are ever executed.
 */

import {
  applyKeyTransform,
  evaluateBucketAudit,
  extractChromeJsonAssetRefs,
  extractMarkdownAssetRefs,
  extractRefBoardAssetRefs,
  type AuditBucketObject,
  type BucketAuditReport,
  type BucketAuditSummary,
  type ContentRowInput,
  type ReadOnlyBucketLike,
  type SiteBucketMapping,
} from "@harrhy/orbit/bucket-audit";
import type { IrBucketPrefixSpec, IrOrbTarget } from "@harrhy/orbit/codegen";
import {
  BUCKET_PREFIX_SPECS,
  DAILY_AUDIT_BUCKETS,
} from "@harrhy/spec/bucket-layout";
import type { HubEnv } from "../env.ts";
import { runHubOrbOperationLog } from "../logging.ts";
import { resolveHubBucket } from "../routers/orbs-rpc.ts";
import {
  getArtbinOrbStub,
  getCameraStub,
  getFourmOrbStub,
  getHarbourOrbStub,
  getMarineStub,
  getTransitStub,
  getWeatherStub,
} from "../orb-bindings.gen.ts";

const MAX_IN_WORKER_R2_KEYS = 10_000;
const MAX_DURATION_MS = 8_000;
const SQL_PAGE_SIZE = 1_000;
const MAX_GRACE_HOURS = 8_760;

export class StorageDriftError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StorageDriftError";
  }
}

export interface HubBucketAuditOptions {
  /** Audit a single bucket (defaults to `DAILY_AUDIT_BUCKETS`). */
  readonly bucket?: string;
  /** Optional grace window override in hours, clamped to `[0, 8760]`. */
  readonly graceHoursOverride?: number;
  /** Override current timestamp (for deterministic tests). */
  readonly nowMs?: number;
  /** Override specs (for unit tests). */
  readonly specs?: readonly IrBucketPrefixSpec[];
}

interface SqlInspectableStub {
  inspect(query: {
    kind: "sql";
    sql: string;
    params?: readonly (string | number | boolean | null)[];
    limit?: number;
    allowWrite?: boolean;
  }): Promise<{
    columns?: readonly string[];
    rows?: readonly unknown[];
    truncated?: boolean;
  }>;
}

function quoteIdent(ident: string): string {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(ident)) {
    throw new Error(`Unsafe SQL identifier in bucket spec: ${ident}`);
  }
  return `"${ident}"`;
}

function clampGraceHours(value: number | undefined): number | undefined {
  if (value === undefined) return undefined;
  if (!Number.isFinite(value)) return undefined;
  return Math.max(0, Math.min(MAX_GRACE_HOURS, Math.trunc(value)));
}

function resolveOrbStubForAudit(
  env: HubEnv,
  orbNodeId: string,
  target: IrOrbTarget,
): { instance: string; stub: SqlInspectableStub } | null {
  if (orbNodeId === "do:AuthStoreOrbObject") {
    throw new Error("AuthStoreOrbObject is never auditable");
  }
  if (target.kind !== "instance") return null;

  switch (orbNodeId) {
    case "do:SiteOrbObject": {
      const id = env.SITE_ORBS.idFromName(target.name);
      return {
        instance: target.name,
        stub: env.SITE_ORBS.get(id) as unknown as SqlInspectableStub,
      };
    }
    case "do:RefBoardOrbObject": {
      const id = env.PLUGIN_ORBS.idFromName(target.name);
      return {
        instance: target.name,
        stub: env.PLUGIN_ORBS.get(id) as unknown as SqlInspectableStub,
      };
    }
    case "do:HarbourOrbObject":
      return {
        instance: target.name,
        stub: getHarbourOrbStub(env) as unknown as SqlInspectableStub,
      };
    case "do:FourmOrbObject":
      return {
        instance: target.name,
        stub: getFourmOrbStub(env) as unknown as SqlInspectableStub,
      };
    case "do:ArtbinOrbObject":
      return {
        instance: target.name,
        stub: getArtbinOrbStub(env) as unknown as SqlInspectableStub,
      };
    case "do:CameraOrbObject":
      return {
        instance: target.name,
        stub: getCameraStub(env) as unknown as SqlInspectableStub,
      };
    case "do:WeatherOrbObject":
      return {
        instance: target.name,
        stub: getWeatherStub(env) as unknown as SqlInspectableStub,
      };
    case "do:TransitOrbObject":
      return {
        instance: target.name,
        stub: getTransitStub(env) as unknown as SqlInspectableStub,
      };
    case "do:MarineOrbObject":
      return {
        instance: target.name,
        stub: getMarineStub(env) as unknown as SqlInspectableStub,
      };
    default:
      return null;
  }
}

function normalizeSqlRows(res: {
  columns?: readonly string[];
  rows?: readonly unknown[];
}): Record<string, unknown>[] {
  const rows = res.rows ?? [];
  if (
    rows.length > 0 &&
    Array.isArray(rows[0]) &&
    Array.isArray(res.columns)
  ) {
    return (rows as readonly unknown[][]).map((arr) => {
      const obj: Record<string, unknown> = {};
      for (let i = 0; i < res.columns!.length; i++) {
        obj[res.columns![i]!] = arr[i];
      }
      return obj;
    });
  }
  return rows as Record<string, unknown>[];
}

/**
 * Deterministically cursor-paginates all non-empty string values in a single
 * column so `MAX_SQL_LIMIT = 1000` never silently truncates audit sets.
 */
async function fetchAllDistinctColumnValues(
  stub: SqlInspectableStub,
  tableName: string,
  colName: string,
  deadlineMs: number,
): Promise<{ values: Set<string>; truncated: boolean }> {
  const tbl = quoteIdent(tableName);
  const col = quoteIdent(colName);
  const values = new Set<string>();
  let cursor = "";

  while (true) {
    if (Date.now() > deadlineMs) {
      return { values, truncated: true };
    }
    const res = await stub.inspect({
      kind: "sql",
      sql: `SELECT DISTINCT ${col} AS val FROM ${tbl} WHERE ${col} IS NOT NULL AND ${col} != '' AND ${col} > ? ORDER BY ${col} ASC LIMIT ${SQL_PAGE_SIZE}`,
      params: [cursor],
      limit: SQL_PAGE_SIZE,
      allowWrite: false,
    });
    const rows = normalizeSqlRows(res);
    if (rows.length === 0) break;
    let lastVal = cursor;
    for (const r of rows) {
      const v = typeof r.val === "string" ? r.val : String(r.val ?? "");
      if (v) {
        values.add(v);
        lastVal = v;
      }
    }
    if (!res.truncated && rows.length < SQL_PAGE_SIZE) break;
    if (lastVal === cursor) break;
    cursor = lastVal;
  }

  return { values, truncated: false };
}

async function listBucketObjectsBounded(
  bucket: ReadOnlyBucketLike,
  maxKeys: number,
  deadlineMs: number,
): Promise<{ objects: AuditBucketObject[]; truncated: boolean }> {
  const objects: AuditBucketObject[] = [];
  let cursor: string | undefined;

  while (true) {
    if (Date.now() > deadlineMs || objects.length >= maxKeys) {
      return { objects, truncated: true };
    }
    const remaining = Math.min(1000, maxKeys - objects.length);
    const page = await bucket.list({
      limit: remaining,
      ...(cursor ? { cursor } : {}),
    });
    for (const obj of page.objects) {
      objects.push({
        key: obj.key,
        size: obj.size,
        uploaded:
          obj.uploaded instanceof Date
            ? obj.uploaded.toISOString()
            : String(obj.uploaded),
      });
    }
    if (!page.truncated || !page.cursor) {
      return { objects, truncated: false };
    }
    cursor = page.cursor;
  }
}

function buildSiteBucketMap(
  specs: readonly IrBucketPrefixSpec[],
): Map<string, SiteBucketMapping> {
  const map = new Map<string, SiteBucketMapping>();
  for (const spec of specs) {
    for (const cr of spec.contentRules) {
      if (cr.extractor === "teacmsMarkdown" && cr.extractorScope) {
        map.set(cr.extractorScope, {
          bucketName: spec.bucketName,
          keyPrefix: spec.prefix,
        });
      }
    }
  }
  return map;
}

async function fetchContentRowsForRule(
  env: HubEnv,
  spec: IrBucketPrefixSpec,
  deadlineMs: number,
): Promise<{ rows: ContentRowInput[]; truncated: boolean }> {
  const out: ContentRowInput[] = [];

  for (const cr of spec.contentRules) {
    if (Date.now() > deadlineMs) return { rows: out, truncated: true };
    const resolved = resolveOrbStubForAudit(env, cr.orbNodeId, cr.target);
    if (!resolved) continue;

    if (cr.extractor === "teacmsMarkdown") {
      // site_pages: cursor-paginate by rkey
      const siteId = cr.extractorScope ?? "";
      let cursor = "";
      while (true) {
        if (Date.now() > deadlineMs) return { rows: out, truncated: true };
        const res = await resolved.stub.inspect({
          kind: "sql",
          sql: `SELECT "rkey", "path", "content", "og_image" FROM "site_pages" WHERE "rkey" > ? ORDER BY "rkey" ASC LIMIT ${SQL_PAGE_SIZE}`,
          params: [cursor],
          limit: SQL_PAGE_SIZE,
          allowWrite: false,
        });
        const rows = normalizeSqlRows(res);
        if (rows.length === 0) break;
        let lastRkey = cursor;
        for (const r of rows) {
          const rkey = String(r.rkey ?? "");
          const path = String(r.path ?? rkey);
          lastRkey = rkey;
          const content = typeof r.content === "string" ? r.content : "";
          const mdRefs = extractMarkdownAssetRefs(content);
          if (mdRefs.length > 0) {
            out.push({
              ruleId: spec.id,
              orbInstance: resolved.instance,
              tableName: "site_pages",
              pk: path,
              colName: "content",
              siteId,
              canonicalPrefix: cr.canonicalPrefix,
              forbiddenLegacyPrefixes: cr.forbiddenLegacyPrefixes,
              refs: mdRefs,
            });
          }
          const og = typeof r.og_image === "string" ? r.og_image.trim() : "";
          if (og.startsWith("/")) {
            out.push({
              ruleId: spec.id,
              orbInstance: resolved.instance,
              tableName: "site_pages",
              pk: path,
              colName: "og_image",
              siteId,
              canonicalPrefix: cr.canonicalPrefix,
              forbiddenLegacyPrefixes: cr.forbiddenLegacyPrefixes,
              refs: [{ kind: "url", value: og }],
            });
          }
        }
        if (!res.truncated && rows.length < SQL_PAGE_SIZE) break;
        if (lastRkey === cursor) break;
        cursor = lastRkey;
      }
    } else if (cr.extractor === "teacmsChromeJson") {
      const siteId = cr.extractorScope ?? "";
      const res = await resolved.stub.inspect({
        kind: "sql",
        sql: `SELECT "key", "value" FROM "site_settings" WHERE "key" = 'chrome_json' LIMIT 1`,
        limit: 1,
        allowWrite: false,
      });
      for (const r of normalizeSqlRows(res)) {
        const val = typeof r.value === "string" ? r.value : "";
        const refs = extractChromeJsonAssetRefs(val);
        if (refs.length > 0) {
          out.push({
            ruleId: spec.id,
            orbInstance: resolved.instance,
            tableName: "site_settings",
            pk: "chrome_json",
            colName: "value",
            siteId,
            canonicalPrefix: cr.canonicalPrefix,
            forbiddenLegacyPrefixes: cr.forbiddenLegacyPrefixes,
            refs,
          });
        }
      }
    } else if (cr.extractor === "refBoardUrls") {
      const siteId = cr.extractorScope ?? "";
      if (cr.tableName === "ref_nodes") {
        let cursor = "";
        while (true) {
          if (Date.now() > deadlineMs) return { rows: out, truncated: true };
          const res = await resolved.stub.inspect({
            kind: "sql",
            sql: `SELECT "id", "file", "background", "text", "url" FROM "ref_nodes" WHERE "id" > ? ORDER BY "id" ASC LIMIT ${SQL_PAGE_SIZE}`,
            params: [cursor],
            limit: SQL_PAGE_SIZE,
            allowWrite: false,
          });
          const rows = normalizeSqlRows(res);
          if (rows.length === 0) break;
          let lastId = cursor;
          for (const r of rows) {
            const id = String(r.id ?? "");
            lastId = id;
            for (const col of ["file", "background", "text", "url"] as const) {
              const raw = typeof r[col] === "string" ? r[col] : null;
              const refs = extractRefBoardAssetRefs(raw);
              if (refs.length > 0) {
                out.push({
                  ruleId: spec.id,
                  orbInstance: resolved.instance,
                  tableName: "ref_nodes",
                  pk: id,
                  colName: col,
                  siteId,
                  canonicalPrefix: cr.canonicalPrefix,
                  forbiddenLegacyPrefixes: cr.forbiddenLegacyPrefixes,
                  refs,
                });
              }
            }
          }
          if (!res.truncated && rows.length < SQL_PAGE_SIZE) break;
          if (lastId === cursor) break;
          cursor = lastId;
        }
      } else if (cr.tableName === "ref_link_previews") {
        let cursor = "";
        while (true) {
          if (Date.now() > deadlineMs) return { rows: out, truncated: true };
          const res = await resolved.stub.inspect({
            kind: "sql",
            sql: `SELECT "url", "image_url" FROM "ref_link_previews" WHERE "url" > ? ORDER BY "url" ASC LIMIT ${SQL_PAGE_SIZE}`,
            params: [cursor],
            limit: SQL_PAGE_SIZE,
            allowWrite: false,
          });
          const rows = normalizeSqlRows(res);
          if (rows.length === 0) break;
          let lastUrl = cursor;
          for (const r of rows) {
            const url = String(r.url ?? "");
            lastUrl = url;
            const img = typeof r.image_url === "string" ? r.image_url : null;
            const refs = extractRefBoardAssetRefs(img);
            if (refs.length > 0) {
              out.push({
                ruleId: spec.id,
                orbInstance: resolved.instance,
                tableName: "ref_link_previews",
                pk: url.slice(0, 64),
                colName: "image_url",
                siteId,
                canonicalPrefix: cr.canonicalPrefix,
                forbiddenLegacyPrefixes: cr.forbiddenLegacyPrefixes,
                refs,
              });
            }
          }
          if (!res.truncated && rows.length < SQL_PAGE_SIZE) break;
          if (lastUrl === cursor) break;
          cursor = lastUrl;
        }
      }
    }
  }

  return { rows: out, truncated: false };
}

/**
 * Audits one or more Hub R2 buckets in-Worker against their Lean `BUCKET_PREFIX_SPECS`.
 * Defaults to `DAILY_AUDIT_BUCKETS` (`harrhy-media`, `andrew-media`, `luke-media`, `harrhy-fourm`).
 */
export async function auditHubBuckets(
  env: HubEnv,
  options: HubBucketAuditOptions = {},
): Promise<BucketAuditReport> {
  const startedMs = Date.now();
  const nowMs = options.nowMs ?? startedMs;
  const deadlineMs = startedMs + MAX_DURATION_MS;
  const specs = options.specs ?? BUCKET_PREFIX_SPECS;
  const graceHoursOverride = clampGraceHours(options.graceHoursOverride);
  const siteBuckets = buildSiteBucketMap(specs);

  const targetBuckets = options.bucket
    ? [resolveHubBucket(env, options.bucket).descriptor.bucketName]
    : [...DAILY_AUDIT_BUCKETS];

  // Phase 1: list all target buckets first so cross-site `/asset/site/<other>/...` checks work
  const listedByBucket = new Map<
    string,
    { objects: AuditBucketObject[]; truncated: boolean }
  >();
  const allR2KeysByBucket = new Map<string, Set<string>>();

  for (const bucketName of targetBuckets) {
    const { bucket } = resolveHubBucket(env, bucketName);
    const readOnly: ReadOnlyBucketLike = {
      head: (k) => bucket.head(k),
      list: (o) => bucket.list(o),
    };
    const listed = await listBucketObjectsBounded(
      readOnly,
      MAX_IN_WORKER_R2_KEYS,
      deadlineMs,
    );
    listedByBucket.set(bucketName, listed);
    if (!listed.truncated) {
      allR2KeysByBucket.set(
        bucketName,
        new Set(listed.objects.map((o) => o.key)),
      );
    }
  }

  // Phase 2: query owning Orbs & evaluate each bucket
  const summaries: BucketAuditSummary[] = [];

  for (const bucketName of targetBuckets) {
    const listed = listedByBucket.get(bucketName)!;
    const bucketSpecs = specs.filter((s) => s.bucketName === bucketName);
    const dbKeysByRule = new Map<string, Set<string>>();
    const segmentRefValuesByRule = new Map<string, Set<string>>();
    const contentRows: ContentRowInput[] = [];
    let dbTruncated = false;

    if (!listed.truncated) {
      for (const spec of bucketSpecs) {
        if (spec.ownership.kind !== "staticAssets") {
          const ruleKeys = new Set<string>();
          for (const src of spec.ownership.sources) {
            const resolved = resolveOrbStubForAudit(
              env,
              src.orbNodeId,
              src.target,
            );
            if (!resolved) continue;
            const res = await fetchAllDistinctColumnValues(
              resolved.stub,
              src.tableName,
              src.colName,
              deadlineMs,
            );
            if (res.truncated) dbTruncated = true;
            for (const raw of res.values) {
              ruleKeys.add(applyKeyTransform(raw, src.transform));
            }
          }
          dbKeysByRule.set(spec.id, ruleKeys);

          if (spec.ownership.kind === "tracked" && spec.ownership.segmentRef) {
            const sr = spec.ownership.segmentRef;
            const resolved = resolveOrbStubForAudit(
              env,
              sr.orbNodeId,
              sr.target,
            );
            if (resolved) {
              const res = await fetchAllDistinctColumnValues(
                resolved.stub,
                sr.tableName,
                sr.colName,
                deadlineMs,
              );
              if (res.truncated) dbTruncated = true;
              segmentRefValuesByRule.set(spec.id, res.values);
            }
          }
        }

        if (spec.contentRules.length > 0) {
          const cRes = await fetchContentRowsForRule(env, spec, deadlineMs);
          if (cRes.truncated) dbTruncated = true;
          contentRows.push(...cRes.rows);
        }
      }
    }

    summaries.push(
      evaluateBucketAudit({
        bucket: bucketName,
        specs,
        objects: listed.objects,
        r2Truncated: listed.truncated,
        dbTruncated,
        dbKeysByRule,
        segmentRefValuesByRule,
        contentRows,
        siteBuckets,
        allR2KeysByBucket,
        graceHoursOverride,
        nowMs,
      }),
    );
  }

  const overallStatus = summaries.some((b) => b.status === "drift")
    ? "drift"
    : summaries.some((b) => b.status === "truncated")
      ? "truncated"
      : "ok";

  return {
    auditedAt: new Date(nowMs).toISOString(),
    durationMs: Date.now() - startedMs,
    status: overallStatus,
    buckets: summaries,
  };
}

/**
 * Formats strictly structured, privacy-safe issue locators (no raw markdown
 * snippets from private drafts) for wide-event telemetry.
 */
function summarizeDriftSamples(summary: BucketAuditSummary): string[] {
  const samples: string[] = [];
  for (const f of summary.danglingDbRefs) {
    if (samples.length >= 5) break;
    samples.push(`dangling_db ${f.locator} -> ${f.target}`.slice(0, 160));
  }
  for (const f of summary.danglingContentUrls) {
    if (samples.length >= 5) break;
    samples.push(`dangling_url ${f.locator} -> ${f.target}`.slice(0, 160));
  }
  for (const f of summary.legacyContentUrls) {
    if (samples.length >= 5) break;
    samples.push(`legacy_url ${f.locator} -> ${f.target}`.slice(0, 160));
  }
  for (const k of summary.unclaimedKeys) {
    if (samples.length >= 5) break;
    samples.push(`unclaimed ${summary.bucket}:${k}`.slice(0, 160));
  }
  return samples;
}

export async function runStorageAuditJob(
  env: HubEnv,
  waitUntil: (promise: Promise<unknown>) => void,
  auditFn: typeof auditHubBuckets = auditHubBuckets,
): Promise<void> {
  const report = await auditFn(env);

  for (const summary of report.buckets) {
    await runHubOrbOperationLog(
      env,
      waitUntil,
      {
        orb: "do:StorageOrbObject",
        op: "audit",
        "bucket.name": summary.bucket,
        "bucket.status": summary.status,
        "bucket.r2_objects": summary.r2Objects,
        "bucket.r2_bytes": summary.r2Bytes,
        "bucket.dangling_db_count": summary.danglingDbCount,
        "bucket.dangling_url_count": summary.danglingUrlCount,
        "bucket.legacy_url_count": summary.legacyUrlCount,
        "bucket.unclaimed_count": summary.unclaimedCount,
        "bucket.orphan_count": summary.orphanCount,
        "bucket.orphan_bytes": summary.orphanBytes,
      },
      async (bucketLog) => {
        const samples = summarizeDriftSamples(summary);
        if (samples.length > 0) {
          bucketLog.set({ "bucket.sample_issues": JSON.stringify(samples) });
        }

        // Report drift or truncation as `outcome: "error"` (via `bucketLog.fail`)
        // WITHOUT throwing, so InfraOrbObject opens/regresses a tracked issue in
        // `harrhy tel issues` while `runSchedule` preserves the 24h cadence.
        if (summary.status === "drift") {
          bucketLog.fail(
            new StorageDriftError(
              `${summary.bucket}: dangling_db=${summary.danglingDbCount} dangling_url=${summary.danglingUrlCount} legacy_url=${summary.legacyUrlCount} unclaimed=${summary.unclaimedCount}`,
            ),
          );
        } else if (summary.status === "truncated") {
          bucketLog.fail(
            new StorageDriftError(
              `${summary.bucket}: audit truncated (r2=${summary.r2Truncated}, db=${summary.dbTruncated})`,
            ),
          );
        }
      },
    );
  }
}
