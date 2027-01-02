import { createReadStream, createWriteStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { parseArgs } from "node:util";
import {
  applyKeyTransform,
  evaluateBucketAudit,
  type AuditBucketObject,
  type BucketAuditReport,
  type BucketAuditSummary,
} from "@harrhy/orbit/bucket-audit";
import type { BucketDescriptor, BucketObjectInfo } from "@harrhy/orbit/buckets";
import { formatBytes } from "@harrhy/orbit/std";
import {
  ALL_DECLARED_BUCKETS,
  BUCKET_PREFIX_SPECS,
  DAILY_AUDIT_BUCKETS,
} from "@harrhy/spec/bucket-layout";
import {
  getAuthUrl,
  getInfraUrl,
  getSessionToken,
  loadConfig,
  type HarrhyAuthConfig,
} from "../config.ts";
import { wantsJson } from "../format.ts";
import { withHubOrbsRpc, withInfraOperatorRpc } from "../orb-rpc-client.ts";
import type { OrbIo } from "./orb.ts";

const DEFAULT_IO: OrbIo = {
  stdout: (t) => process.stdout.write(t),
  stderr: (t) => process.stderr.write(t),
};

const USAGE = `Usage: harrhy bucket <command> [options]

Commands:
  list [--json]                                               List all hub & infra buckets
  ls   <bucket> [--prefix P] [--delimiter /] [--limit N] [--cursor C] [--json]
  scan <bucket> --match <regex> [--prefix P] [--limit N] [--all] [--json]
  stat <bucket> <key> [--json]                                Show object metadata
  get  <bucket> <key> [-o <file>]                             Download object to file or stdout
  put  <bucket> <key> <file> [--content-type T] [--json]      Upload file to bucket
  mv   <bucket> <from> <to> [--overwrite] [--json]            Server-side move (copy + verify + delete)
  cp   <bucket> <from> <to> [--overwrite] [--json]            Server-side copy
  rm    <bucket> <key...> [--json]                             Delete one or more objects
  audit [--bucket <name>] [--all] [--grace-hours N] [--json]   Verify R2 buckets against Lean ownership specs
`;

function isInfraBucket(bucketRef: string): boolean {
  const lower = bucketRef.trim().toLowerCase();
  return lower === "harrhy-telemetry" || lower === "telemetry_bucket";
}

function renderObjectsTable(
  objects: readonly BucketObjectInfo[],
  prefixes: readonly string[] = [],
): string {
  const lines: string[] = [];
  for (const p of prefixes) {
    lines.push(`  [dir]  ${p}`);
  }
  if (objects.length === 0 && prefixes.length === 0) {
    return "(empty)\n";
  }
  if (objects.length > 0) {
    const sizeCol = Math.max(
      8,
      ...objects.map((o) => formatBytes(o.size).length),
    );
    for (const o of objects) {
      const sz = formatBytes(o.size).padStart(sizeCol);
      const ct = (o.contentType ?? "-").padEnd(24);
      lines.push(`${sz}  ${ct}  ${o.uploaded.slice(0, 19)}  ${o.key}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

function renderBucketsTable(buckets: readonly BucketDescriptor[]): string {
  if (buckets.length === 0) return "(no buckets)\n";
  const nameCol = Math.max(12, ...buckets.map((b) => b.bucketName.length));
  const bindCol = Math.max(12, ...buckets.map((b) => b.binding.length));
  const lines = [
    `${"BUCKET".padEnd(nameCol)}  ${"BINDING".padEnd(bindCol)}  ${"TIER".padEnd(6)}  ${"WORKER".padEnd(6)}  BOUND`,
  ];
  for (const b of buckets) {
    lines.push(
      `${b.bucketName.padEnd(nameCol)}  ${b.binding.padEnd(bindCol)}  ${b.tier.padEnd(6)}  ${b.worker.padEnd(6)}  ${b.bound ? "yes" : "no"}`,
    );
  }
  return `${lines.join("\n")}\n`;
}

function renderAuditReport(report: BucketAuditReport): string {
  const lines: string[] = [];
  const nameCol = Math.max(
    14,
    ...report.buckets.map((b) => b.bucket.length),
  );
  lines.push(
    `${"BUCKET".padEnd(nameCol)}  ${"STATUS".padEnd(9)}  ${"OBJECTS".padStart(7)}  ${"DANG_DB".padStart(7)}  ${"DANG_URL".padStart(8)}  ${"LEGACY".padStart(6)}  ${"UNCLAIM".padStart(7)}  ${"ORPHANS".padStart(16)}`,
  );
  for (const b of report.buckets) {
    const orphanStr =
      b.orphanCount > 0
        ? `${b.orphanCount} (${formatBytes(b.orphanBytes)})`
        : "0";
    lines.push(
      `${b.bucket.padEnd(nameCol)}  ${b.status.padEnd(9)}  ${String(b.r2Objects).padStart(7)}  ${String(b.danglingDbCount).padStart(7)}  ${String(b.danglingUrlCount).padStart(8)}  ${String(b.legacyUrlCount).padStart(6)}  ${String(b.unclaimedCount).padStart(7)}  ${orphanStr.padStart(16)}`,
    );
  }
  for (const b of report.buckets) {
    const details: string[] = [];
    for (const f of b.danglingDbRefs.slice(0, 10)) {
      details.push(`  [dangling_db]  ${f.locator} -> ${f.target}`);
    }
    for (const f of b.danglingContentUrls.slice(0, 10)) {
      details.push(`  [dangling_url] ${f.locator} -> ${f.target} (${f.reason})`);
    }
    for (const f of b.legacyContentUrls.slice(0, 10)) {
      details.push(`  [legacy_url]   ${f.locator} -> ${f.target} (${f.reason})`);
    }
    for (const k of b.unclaimedKeys.slice(0, 10)) {
      details.push(`  [unclaimed]    ${b.bucket}:${k}`);
    }
    for (const o of b.orphanBlobs.slice(0, 10)) {
      details.push(
        `  [orphan]       ${o.key} (${formatBytes(o.size)}, ${o.reason})`,
      );
    }
    if (details.length > 0) {
      lines.push(`\n${b.bucket}:`);
      lines.push(...details);
    }
  }
  return `${lines.join("\n")}\n`;
}

async function listAllObjectsCli(
  cfg: HarrhyAuthConfig,
  bucket: string,
): Promise<AuditBucketObject[]> {
  const objects: AuditBucketObject[] = [];
  let cursor: string | undefined;
  const infra = isInfraBucket(bucket);
  while (true) {
    const page = infra
      ? await withInfraOperatorRpc(cfg, (rpc) =>
          rpc.bucketObjects(bucket, {
            limit: 1000,
            ...(cursor ? { cursor } : {}),
          }),
        )
      : await withHubOrbsRpc(cfg, (rpc) =>
          rpc.bucketObjects(bucket, {
            limit: 1000,
            ...(cursor ? { cursor } : {}),
          }),
        );
    for (const obj of page.objects) {
      objects.push({
        key: obj.key,
        size: obj.size,
        uploaded: obj.uploaded,
      });
    }
    if (!page.truncated || !page.cursor) break;
    cursor = page.cursor;
  }
  return objects;
}

async function fetchColumnValuesCli(
  cfg: HarrhyAuthConfig,
  orbNodeId: string,
  instance: string,
  tableName: string,
  colName: string,
): Promise<Set<string>> {
  const values = new Set<string>();
  const isInfra = orbNodeId === "do:InfraOrbObject";
  let cursor = "";
  while (true) {
    const query = {
      kind: "sql" as const,
      sql: `SELECT DISTINCT "${colName}" AS val FROM "${tableName}" WHERE "${colName}" IS NOT NULL AND "${colName}" != '' AND "${colName}" > ? ORDER BY "${colName}" ASC LIMIT 1000`,
      params: [cursor],
      limit: 1000,
      allowWrite: false,
    };
    const res = (
      isInfra
        ? await withInfraOperatorRpc(cfg, (rpc) => rpc.inspectOrb(query))
        : await withHubOrbsRpc(cfg, (rpc) =>
            rpc.inspect(orbNodeId, instance, query),
          )
    ) as {
      columns?: readonly string[];
      rows?: readonly unknown[];
      truncated?: boolean;
    };
    const rows = res.rows ?? [];
    if (rows.length === 0) break;
    let lastVal = cursor;
    for (const raw of rows) {
      const v = Array.isArray(raw)
        ? String(raw[0] ?? "")
        : String((raw as Record<string, unknown>).val ?? "");
      if (v) {
        values.add(v);
        lastVal = v;
      }
    }
    if (!res.truncated && rows.length < 1000) break;
    if (lastVal === cursor) break;
    cursor = lastVal;
  }
  return values;
}

async function auditOnDemandBucketCli(
  cfg: HarrhyAuthConfig,
  bucketName: string,
  graceHoursOverride?: number,
): Promise<BucketAuditSummary> {
  const objects = await listAllObjectsCli(cfg, bucketName);
  const bucketSpecs = BUCKET_PREFIX_SPECS.filter(
    (s) => s.bucketName === bucketName,
  );
  const dbKeysByRule = new Map<string, Set<string>>();

  for (const spec of bucketSpecs) {
    if (spec.ownership.kind === "staticAssets") continue;
    const ruleKeys = new Set<string>();
    for (const src of spec.ownership.sources) {
      const instances: string[] =
        src.target.kind === "instance"
          ? [src.target.name]
          : (
              await withHubOrbsRpc(cfg, (rpc) => rpc.list())
            )
              .find((o) => o.nodeId === src.orbNodeId)
              ?.instances.slice() ?? [];
      for (const inst of instances) {
        const vals = await fetchColumnValuesCli(
          cfg,
          src.orbNodeId,
          inst,
          src.tableName,
          src.colName,
        );
        for (const raw of vals) {
          ruleKeys.add(applyKeyTransform(raw, src.transform));
        }
      }
    }
    dbKeysByRule.set(spec.id, ruleKeys);
  }

  return evaluateBucketAudit({
    bucket: bucketName,
    specs: BUCKET_PREFIX_SPECS,
    objects,
    r2Truncated: false,
    dbTruncated: false,
    dbKeysByRule,
    graceHoursOverride,
  });
}

export async function runBucket(
  argv: string[],
  ctx?: { cfg: HarrhyAuthConfig; io: OrbIo },
): Promise<number> {
  const io = ctx?.io ?? DEFAULT_IO;
  const cfg = ctx?.cfg ?? loadConfig();

  const sub = argv[0];
  if (!sub || sub === "-h" || sub === "--help") {
    io.stdout(USAGE);
    return 0;
  }
  const rest = argv.slice(1);

  try {
    if (sub === "list") {
      const { values } = parseArgs({
        args: rest,
        options: { json: { type: "boolean", default: false } },
        allowPositionals: true,
      });
      const [hubBuckets, infraBuckets] = await Promise.all([
        withHubOrbsRpc(cfg, (rpc) => rpc.bucketsList()),
        withInfraOperatorRpc(cfg, (rpc) => rpc.bucketsList()).catch(() => []),
      ]);
      const all = [...hubBuckets, ...infraBuckets];
      if (wantsJson(values.json)) {
        io.stdout(`${JSON.stringify({ buckets: all }, null, 2)}\n`);
      } else {
        io.stdout(renderBucketsTable(all));
      }
      return 0;
    }

    if (sub === "ls") {
      const { values, positionals } = parseArgs({
        args: rest,
        options: {
          prefix: { type: "string" },
          delimiter: { type: "string" },
          limit: { type: "string" },
          cursor: { type: "string" },
          json: { type: "boolean", default: false },
        },
        allowPositionals: true,
      });
      const bucket = positionals[0];
      if (!bucket) {
        io.stderr(
          "Usage: harrhy bucket ls <bucket> [--prefix P] [--delimiter /]\n",
        );
        return 2;
      }
      const opts = {
        prefix: values.prefix,
        delimiter: values.delimiter,
        limit: values.limit ? Number(values.limit) : undefined,
        cursor: values.cursor,
      };
      const res = isInfraBucket(bucket)
        ? await withInfraOperatorRpc(cfg, (rpc) =>
            rpc.bucketObjects(bucket, opts),
          )
        : await withHubOrbsRpc(cfg, (rpc) => rpc.bucketObjects(bucket, opts));
      if (wantsJson(values.json)) {
        io.stdout(`${JSON.stringify(res, null, 2)}\n`);
      } else {
        io.stdout(renderObjectsTable(res.objects, res.prefixes));
        if (res.truncated && res.cursor) {
          io.stderr(`(truncated; next --cursor ${res.cursor})\n`);
        }
      }
      return 0;
    }

    if (sub === "scan") {
      const { values, positionals } = parseArgs({
        args: rest,
        options: {
          match: { type: "string", short: "m" },
          prefix: { type: "string" },
          limit: { type: "string" },
          cursor: { type: "string" },
          all: { type: "boolean", default: false },
          json: { type: "boolean", default: false },
        },
        allowPositionals: true,
      });
      const bucket = positionals[0];
      const match = values.match;
      if (!bucket || !match) {
        io.stderr(
          "Usage: harrhy bucket scan <bucket> --match <regex> [--prefix P] [--all]\n",
        );
        return 2;
      }
      const limit = values.limit ? Number(values.limit) : 200;
      const allObjects: BucketObjectInfo[] = [];
      let scannedKeys = 0;
      let cursor = values.cursor;
      let truncated = false;
      do {
        const opts = { match, prefix: values.prefix, cursor, limit };
        const page = isInfraBucket(bucket)
          ? await withInfraOperatorRpc(cfg, (rpc) =>
              rpc.bucketScan(bucket, opts),
            )
          : await withHubOrbsRpc(cfg, (rpc) => rpc.bucketScan(bucket, opts));
        allObjects.push(...page.objects);
        scannedKeys += page.scannedKeys;
        cursor = page.cursor ?? undefined;
        truncated = page.truncated;
        if (!values.all || allObjects.length >= limit) break;
      } while (truncated && cursor);

      const summary = {
        bucket,
        prefix: values.prefix ?? "",
        match,
        objects: allObjects,
        scannedKeys,
        truncated,
        cursor: cursor ?? null,
      };
      if (wantsJson(values.json)) {
        io.stdout(`${JSON.stringify(summary, null, 2)}\n`);
      } else {
        io.stdout(renderObjectsTable(allObjects));
        io.stderr(
          `Scanned ${scannedKeys} keys, matched ${allObjects.length}${truncated && cursor ? ` (truncated; pass --all or --cursor ${cursor})` : ""}.\n`,
        );
      }
      return 0;
    }

    if (sub === "stat") {
      const { values, positionals } = parseArgs({
        args: rest,
        options: { json: { type: "boolean", default: false } },
        allowPositionals: true,
      });
      const [bucket, key] = positionals;
      if (!bucket || !key) {
        io.stderr("Usage: harrhy bucket stat <bucket> <key>\n");
        return 2;
      }
      const info = isInfraBucket(bucket)
        ? await withInfraOperatorRpc(cfg, (rpc) => rpc.bucketHead(bucket, key))
        : await withHubOrbsRpc(cfg, (rpc) => rpc.bucketHead(bucket, key));
      if (!info) {
        io.stderr(`Not found: ${bucket}/${key}\n`);
        return 1;
      }
      if (wantsJson(values.json)) {
        io.stdout(`${JSON.stringify(info, null, 2)}\n`);
      } else {
        io.stdout(
          `Key:          ${info.key}\nSize:         ${formatBytes(info.size)} (${info.size} bytes)\nContent-Type: ${info.contentType ?? "-"}\nETag:         ${info.etag}\nUploaded:     ${info.uploaded}\n`,
        );
      }
      return 0;
    }

    if (sub === "get") {
      const { values, positionals } = parseArgs({
        args: rest,
        options: { output: { type: "string", short: "o" } },
        allowPositionals: true,
      });
      const [bucket, key] = positionals;
      if (!bucket || !key) {
        io.stderr("Usage: harrhy bucket get <bucket> <key> [-o <file>]\n");
        return 2;
      }
      const token = getSessionToken(cfg);
      if (!token) {
        io.stderr("Not signed in. Run `harrhy login` first.\n");
        return 3;
      }
      const base = isInfraBucket(bucket)
        ? `${getInfraUrl(cfg)}/api/buckets/${encodeURIComponent(bucket)}/object`
        : `${getAuthUrl(cfg)}/api/orbs/buckets/${encodeURIComponent(bucket)}/object`;
      const url = new URL(base);
      url.searchParams.set("key", key);
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok || !res.body) {
        io.stderr(`GET failed (${res.status}): ${await res.text()}\n`);
        return 1;
      }
      const nodeStream = Readable.fromWeb(res.body as never);
      if (values.output) {
        await pipeline(nodeStream, createWriteStream(values.output));
        io.stderr(`Saved ${bucket}/${key} -> ${values.output}\n`);
      } else {
        await pipeline(nodeStream, process.stdout);
      }
      return 0;
    }

    if (sub === "put") {
      const { values, positionals } = parseArgs({
        args: rest,
        options: {
          "content-type": { type: "string" },
          json: { type: "boolean", default: false },
        },
        allowPositionals: true,
      });
      const [bucket, key, filePath] = positionals;
      if (!bucket || !key || !filePath) {
        io.stderr(
          "Usage: harrhy bucket put <bucket> <key> <file> [--content-type T]\n",
        );
        return 2;
      }
      const token = getSessionToken(cfg);
      if (!token) {
        io.stderr("Not signed in. Run `harrhy login` first.\n");
        return 3;
      }
      const st = await stat(filePath);
      const base = isInfraBucket(bucket)
        ? `${getInfraUrl(cfg)}/api/buckets/${encodeURIComponent(bucket)}/object`
        : `${getAuthUrl(cfg)}/api/orbs/buckets/${encodeURIComponent(bucket)}/object`;
      const url = new URL(base);
      url.searchParams.set("key", key);
      const body = Readable.toWeb(createReadStream(filePath)) as ReadableStream;
      const res = await fetch(url, {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": values["content-type"] ?? "application/octet-stream",
          "Content-Length": String(st.size),
        },
        body,
        duplex: "half",
      });
      const text = await res.text();
      if (!res.ok) {
        io.stderr(`PUT failed (${res.status}): ${text}\n`);
        return 1;
      }
      if (wantsJson(values.json)) {
        io.stdout(`${text}\n`);
      } else {
        io.stdout(
          `Uploaded ${filePath} (${formatBytes(st.size)}) -> ${bucket}/${key}\n`,
        );
      }
      return 0;
    }

    if (sub === "mv" || sub === "cp") {
      const { values, positionals } = parseArgs({
        args: rest,
        options: {
          overwrite: { type: "boolean", default: false },
          json: { type: "boolean", default: false },
        },
        allowPositionals: true,
      });
      const [bucket, from, to] = positionals;
      if (!bucket || !from || !to) {
        io.stderr(
          `Usage: harrhy bucket ${sub} <bucket> <from> <to> [--overwrite]\n`,
        );
        return 2;
      }
      const opts = { from, to, overwrite: values.overwrite };
      const res =
        sub === "mv"
          ? isInfraBucket(bucket)
            ? await withInfraOperatorRpc(cfg, (rpc) =>
                rpc.bucketMove(bucket, opts),
              )
            : await withHubOrbsRpc(cfg, (rpc) => rpc.bucketMove(bucket, opts))
          : isInfraBucket(bucket)
            ? await withInfraOperatorRpc(cfg, (rpc) =>
                rpc.bucketCopy(bucket, opts),
              )
            : await withHubOrbsRpc(cfg, (rpc) => rpc.bucketCopy(bucket, opts));
      if (wantsJson(values.json)) {
        io.stdout(`${JSON.stringify(res, null, 2)}\n`);
      } else {
        io.stdout(
          `${sub === "mv" ? "Moved" : "Copied"} ${bucket}/${res.from} -> ${res.to} (${formatBytes(res.size)})\n`,
        );
      }
      return 0;
    }

    if (sub === "rm") {
      const { values, positionals } = parseArgs({
        args: rest,
        options: { json: { type: "boolean", default: false } },
        allowPositionals: true,
      });
      const [bucket, ...keys] = positionals;
      if (!bucket || keys.length === 0) {
        io.stderr("Usage: harrhy bucket rm <bucket> <key...>\n");
        return 2;
      }
      const res = isInfraBucket(bucket)
        ? await withInfraOperatorRpc(cfg, (rpc) =>
            rpc.bucketDelete(bucket, keys),
          )
        : await withHubOrbsRpc(cfg, (rpc) => rpc.bucketDelete(bucket, keys));
      if (wantsJson(values.json)) {
        io.stdout(`${JSON.stringify(res, null, 2)}\n`);
      } else {
        io.stdout(`Deleted ${res.deleted.length} object(s) from ${bucket}.\n`);
      }
      return 0;
    }

    if (sub === "audit") {
      const { values } = parseArgs({
        args: rest,
        options: {
          bucket: { type: "string" },
          all: { type: "boolean", default: false },
          "grace-hours": { type: "string" },
          json: { type: "boolean", default: false },
        },
        allowPositionals: true,
      });
      const graceHoursOverride =
        values["grace-hours"] !== undefined
          ? Number(values["grace-hours"])
          : undefined;
      if (
        graceHoursOverride !== undefined &&
        (!Number.isFinite(graceHoursOverride) || graceHoursOverride < 0)
      ) {
        io.stderr("--grace-hours must be a non-negative number\n");
        return 2;
      }

      const startedMs = Date.now();
      let report: BucketAuditReport;

      if (values.bucket) {
        const needle = values.bucket.trim().toLowerCase();
        const isDaily = DAILY_AUDIT_BUCKETS.some(
          (b) => b.toLowerCase() === needle,
        );
        if (isDaily) {
          report = await withHubOrbsRpc(cfg, (rpc) =>
            rpc.bucketAudit({
              bucket: values.bucket,
              graceHoursOverride,
            }),
          );
        } else {
          const summary = await auditOnDemandBucketCli(
            cfg,
            values.bucket.trim(),
            graceHoursOverride,
          );
          report = {
            auditedAt: new Date().toISOString(),
            durationMs: Date.now() - startedMs,
            status: summary.status,
            buckets: [summary],
          };
        }
      } else if (values.all) {
        const dailyReport = await withHubOrbsRpc(cfg, (rpc) =>
          rpc.bucketAudit({ graceHoursOverride }),
        );
        const onDemandNames = ALL_DECLARED_BUCKETS.map((b) => b.bucketName).filter(
          (name) => !DAILY_AUDIT_BUCKETS.includes(name),
        );
        const extraSummaries: BucketAuditSummary[] = [];
        for (const name of onDemandNames) {
          extraSummaries.push(
            await auditOnDemandBucketCli(cfg, name, graceHoursOverride),
          );
        }
        const allBuckets = [...dailyReport.buckets, ...extraSummaries];
        report = {
          auditedAt: new Date().toISOString(),
          durationMs: Date.now() - startedMs,
          status: allBuckets.some((b) => b.status === "drift")
            ? "drift"
            : allBuckets.some((b) => b.status === "truncated")
              ? "truncated"
              : "ok",
          buckets: allBuckets,
        };
      } else {
        report = await withHubOrbsRpc(cfg, (rpc) =>
          rpc.bucketAudit({ graceHoursOverride }),
        );
      }

      if (wantsJson(values.json)) {
        io.stdout(`${JSON.stringify(report, null, 2)}\n`);
      } else {
        io.stdout(renderAuditReport(report));
      }
      return report.status === "ok" ? 0 : 1;
    }

    io.stderr(`Unknown bucket subcommand: ${sub}\n${USAGE}`);
    return 2;
  } catch (err) {
    io.stderr(
      `Bucket command failed: ${err instanceof Error ? err.message : String(err)}\n`,
    );
    return 1;
  }
}
