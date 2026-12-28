import { execFileSync } from "node:child_process";
import { parseArgs } from "node:util";
import { newHttpBatchRpcSession, type RpcStub } from "@harrhy/orbit/rpc";
import { getInfraUrl, getSessionToken, loadConfig } from "../config.ts";
import {
  parseDurationMs,
  printJson,
  printTable,
  truncate,
  wantsJson,
} from "../format.ts";

type ErrorIssueStatus = "open" | "acknowledged" | "resolved" | "ignored";

interface ErrorIssueSampleTrace {
  trace_id: string;
  ts: number;
  route: string;
  http_status: number | null;
}

interface ErrorIssueRow {
  fingerprint: string;
  status: ErrorIssueStatus;
  service: string;
  event_kind: string;
  operation: string;
  error_type: string;
  normalized_message: string;
  sample_message: string;
  sample_traces: ErrorIssueSampleTrace[];
  occurrence_count: number;
  regression_count: number;
  first_seen_at: number;
  last_seen_at: number;
  resolved_at: number | null;
  resolved_commit: string | null;
  updated_at: number;
}

interface ErrorIssueNoteRow {
  id: string;
  fingerprint: string;
  kind: "note" | "status" | "regression" | "compact";
  body: string;
  commit_sha: string | null;
  author_did: string;
  created_at: number;
}

interface ErrorIssueListResult {
  issues: ErrorIssueRow[];
  counts: Record<ErrorIssueStatus, number>;
}

interface ErrorIssueDetailResult {
  issue: ErrorIssueRow | null;
  notes: ErrorIssueNoteRow[];
}

interface TriageIssueResult {
  issue: ErrorIssueRow;
  compactedEvents: number;
  keptSampleEvents: number;
}

interface BulkTriageResult {
  matched: number;
  fingerprints: string[];
  compactedEvents: number;
  keptSampleEvents: number;
}

interface BackfillIssuesResult {
  scannedEvents: number;
  issuesTouched: number;
}

interface InfraRpcClient {
  queryEvents(filters?: {
    service?: string;
    outcome?: string;
    siteId?: string;
    q?: string;
    sinceMs?: number;
    minDurationMs?: number;
    sort?: "recent" | "slow";
    limit?: number;
  }): Promise<TelemetryEventRow[]>;
  getTrace(traceId: string): Promise<{ events?: TelemetryEventRow[] }>;
  getAnalytics(params?: { siteId?: string; days?: number }): Promise<unknown>;
  getTopology(params?: { window?: string }): Promise<unknown>;
  getBudget(): Promise<unknown>;
  setSourcePolicy(input: { service: string; gear: string }): Promise<unknown>;
  listIssues(filters?: {
    status?: ErrorIssueStatus | "all";
    service?: string;
    q?: string;
    limit?: number;
  }): Promise<ErrorIssueListResult>;
  getIssue(fingerprint: string): Promise<ErrorIssueDetailResult>;
  triageIssue(input: {
    fingerprint: string;
    status: ErrorIssueStatus;
    note?: string;
    commitSha?: string;
    compact?: boolean;
  }): Promise<TriageIssueResult>;
  bulkTriageIssues(input: {
    match?: string;
    service?: string;
    operation?: string;
    status: "acknowledged" | "resolved" | "ignored";
    note?: string;
    commitSha?: string;
    compact?: boolean;
  }): Promise<BulkTriageResult>;
  addIssueNote(input: {
    fingerprint: string;
    body: string;
    commitSha?: string;
  }): Promise<ErrorIssueNoteRow>;
  backfillIssues(sinceMs?: number): Promise<BackfillIssuesResult>;
}

function openInfraRpc(): RpcStub<InfraRpcClient> {
  const cfg = loadConfig();
  const token = getSessionToken(cfg);
  if (!token) {
    process.stderr.write("Not signed in. Run `harrhy login`.\n");
    process.exit(3);
  }
  const base = getInfraUrl(cfg);
  return newHttpBatchRpcSession<InfraRpcClient>(
    new Request(`${base}/rpc`, {
      headers: { Authorization: `Bearer ${token}` },
    }),
  );
}

interface TelemetryEventRow {
  ts?: number;
  service?: string;
  operation?: string;
  outcome?: string;
  http_status?: number | null;
  http_host?: string | null;
  http_route?: string | null;
  duration_ms?: number | null;
  trace_id?: string;
  error_message?: string | null;
}

function formatTs(ts?: number): string {
  if (!ts) return "";
  return new Date(ts).toISOString().slice(11, 19);
}

function formatDateTime(ts?: number | null): string {
  if (!ts) return "";
  return new Date(ts).toISOString().replace("T", " ").slice(0, 19) + "Z";
}

function formatRelative(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${Math.floor(diffHr / 24)}d ago`;
}

function resolveCommitArg(raw: string | undefined): string | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  if (trimmed.toUpperCase() === "HEAD") {
    try {
      return execFileSync("git", ["rev-parse", "--short", "HEAD"], {
        encoding: "utf8",
      }).trim();
    } catch {
      return undefined;
    }
  }
  return trimmed;
}

function renderEventsTable(events: TelemetryEventRow[]): void {
  printTable(
    ["TIME", "OUTCOME", "STATUS", "MS", "OP", "HOST/ROUTE", "TRACE"],
    events.map((e) => [
      formatTs(e.ts),
      e.outcome ?? "",
      e.http_status != null ? String(e.http_status) : "",
      e.duration_ms != null ? `${Math.round(e.duration_ms)}ms` : "",
      truncate(e.operation ?? "", 26),
      truncate(
        [e.http_host, e.http_route].filter(Boolean).join("") ||
          e.error_message ||
          "",
        36,
      ),
      (e.trace_id ?? "").slice(0, 12),
    ]),
  );
}

function renderIssuesTable(
  res: ErrorIssueListResult,
  requestedStatus: string,
): void {
  const { counts, issues } = res;
  process.stdout.write(
    `Issues: ${counts.open} open · ${counts.acknowledged} ack · ${counts.resolved} resolved · ${counts.ignored} ignored\n`,
  );
  if (issues.length === 0) {
    if (requestedStatus === "open") {
      process.stdout.write("0 open issues — error zero!\n");
    } else {
      process.stdout.write(`No issues with status=${requestedStatus}.\n`);
    }
    return;
  }
  printTable(
    ["ID", "STATUS", "CNT", "LAST", "SERVICE", "OP", "MESSAGE", "COMMIT"],
    issues.map((i) => [
      i.fingerprint,
      i.regression_count > 0 ? `${i.status}!${i.regression_count}` : i.status,
      String(i.occurrence_count),
      formatRelative(i.last_seen_at),
      truncate(i.service, 14),
      truncate(i.operation, 24),
      truncate(i.sample_message || i.normalized_message || i.error_type, 42),
      i.resolved_commit ?? "",
    ]),
  );
}

function renderIssueDetail(detail: ErrorIssueDetailResult): void {
  const { issue, notes } = detail;
  if (!issue) {
    process.stdout.write("Issue not found.\n");
    return;
  }
  process.stdout.write(`${issue.fingerprint}  [${issue.status}]\n`);
  process.stdout.write(
    `Service:     ${issue.service} (${issue.event_kind})  op=${issue.operation}\n`,
  );
  if (issue.error_type) {
    process.stdout.write(`Error type:  ${issue.error_type}\n`);
  }
  process.stdout.write(
    `Occurrences: ${issue.occurrence_count}  regressions=${issue.regression_count}\n`,
  );
  process.stdout.write(
    `Seen:        ${formatDateTime(issue.first_seen_at)} -> ${formatDateTime(issue.last_seen_at)}\n`,
  );
  if (issue.resolved_commit) {
    process.stdout.write(
      `Commit:      ${issue.resolved_commit}  https://github.com/jackharrhy/harrhy/commit/${issue.resolved_commit}\n`,
    );
  }
  if (issue.normalized_message) {
    process.stdout.write(`Normalized:  ${issue.normalized_message}\n`);
  }
  if (
    issue.sample_message &&
    issue.sample_message !== issue.normalized_message
  ) {
    process.stdout.write(`Sample:      ${issue.sample_message}\n`);
  }

  if (issue.sample_traces.length > 0) {
    process.stdout.write("\nSample traces:\n");
    for (const t of issue.sample_traces) {
      const status = t.http_status != null ? ` ${t.http_status}` : "";
      process.stdout.write(
        `  ${t.trace_id}  ${formatDateTime(t.ts)}${status}  ${t.route}\n`,
      );
    }
  }

  if (notes.length > 0) {
    process.stdout.write("\nNotes:\n");
    for (const n of notes) {
      const commit = n.commit_sha ? ` (${n.commit_sha})` : "";
      process.stdout.write(
        `  [${formatDateTime(n.created_at)}] (${n.kind})${commit} ${n.body}\n`,
      );
    }
  }
}

export async function runInfra(argv: string[]): Promise<number> {
  const [sub, ...rest] = argv;
  if (!sub || sub === "--help" || sub === "-h") {
    process.stdout.write(`Usage: harrhy infra <command> [options]

Commands:
  issues   [--status open|acknowledged|resolved|ignored|all] [--service S] [--q Q] [--limit 50] [--json]
                                                    Grouped error-zero triage queue
  issue    <fingerprint> [--json]                   Issue detail, sample traces & notes
  ack      <fp|--match P|--operation OP> [-m "..."] [--service S] [--json]
                                                    Acknowledge issue(s) with theory/note
  resolve  <fp|--match P|--operation OP> [--commit HEAD|<sha>] [-m "..."] [--compact] [--json]
                                                    Resolve issue(s), link commit, optionally compact raw events
  ignore   <fp|--match P|--operation OP> [-m "..."] [--compact] [--json]
                                                    Ignore known external noise, optionally compact raw events
  reopen   <fp> [-m "..."] [--json]                 Reopen an issue to open status
  note     <fp> -m "..." [--commit HEAD|<sha>] [--json]
                                                    Append investigation note to an issue
  backfill-issues [--since 7d] [--json]             Index existing hot error events into issues
  errors   [--since 1h] [--limit 25] [--json]       Recent raw error/degraded events
  slow     [--min-ms 500] [--since 24h] [--limit 25] Slowest requests & queries
  events   [--service S] [--outcome O] [--q Q] [--since 1h] [--limit 25] [--json]
  trace    <trace_id> [--json]                      Full trace waterfall + notes
  analytics [--site all] [--days 14] [--json]       Pageviews & Web Vitals
  budget   [--json]                                 Ingestion volume & policies
  topology [--window 1h] [--json]                   Live service-to-orb graph
  gear     <service> <sneeze|cruise|eco|shed>       Shift sampling gear
`);
    return 0;
  }

  if (sub === "issues") {
    const { values } = parseArgs({
      args: rest,
      options: {
        status: { type: "string", default: "open" },
        service: { type: "string" },
        q: { type: "string" },
        limit: { type: "string", default: "50" },
        json: { type: "boolean", default: false },
      },
    });
    const statusRaw = (values.status ?? "open").trim().toLowerCase();
    const status = (
      statusRaw === "open" ||
      statusRaw === "acknowledged" ||
      statusRaw === "resolved" ||
      statusRaw === "ignored" ||
      statusRaw === "all"
        ? statusRaw
        : "open"
    ) as ErrorIssueStatus | "all";
    const limit = Number.parseInt(values.limit ?? "50", 10) || 50;
    try {
      const res = await openInfraRpc().listIssues({
        status,
        ...(values.service ? { service: values.service } : {}),
        ...(values.q ? { q: values.q } : {}),
        limit,
      });
      if (wantsJson(values.json)) {
        printJson(res);
      } else {
        renderIssuesTable(res, status);
      }
      return 0;
    } catch (err) {
      process.stderr.write(
        `Telemetry RPC error: ${err instanceof Error ? err.message : String(err)}\n`,
      );
      return 1;
    }
  }

  if (sub === "issue") {
    const { values, positionals } = parseArgs({
      args: rest,
      options: { json: { type: "boolean", default: false } },
      allowPositionals: true,
    });
    const fp = positionals[0]?.trim();
    if (!fp) {
      process.stderr.write("Usage: harrhy infra issue <fingerprint>\n");
      return 2;
    }
    try {
      const detail = await openInfraRpc().getIssue(fp);
      if (wantsJson(values.json)) {
        printJson(detail);
      } else {
        renderIssueDetail(detail);
      }
      return detail.issue ? 0 : 1;
    } catch (err) {
      process.stderr.write(
        `Telemetry RPC error: ${err instanceof Error ? err.message : String(err)}\n`,
      );
      return 1;
    }
  }

  if (
    sub === "ack" ||
    sub === "resolve" ||
    sub === "ignore" ||
    sub === "reopen"
  ) {
    const { values, positionals } = parseArgs({
      args: rest,
      options: {
        message: { type: "string", short: "m" },
        commit: { type: "string", short: "c" },
        match: { type: "string" },
        service: { type: "string" },
        operation: { type: "string" },
        compact: { type: "boolean", default: false },
        json: { type: "boolean", default: false },
      },
      allowPositionals: true,
    });
    const targetStatus: ErrorIssueStatus =
      sub === "ack"
        ? "acknowledged"
        : sub === "resolve"
          ? "resolved"
          : sub === "ignore"
            ? "ignored"
            : "open";
    const fp = positionals[0]?.trim();
    const commitSha = resolveCommitArg(values.commit);
    const hasBulkFilter = Boolean(
      values.match?.trim() ||
      values.service?.trim() ||
      values.operation?.trim(),
    );

    if (!fp && !hasBulkFilter) {
      process.stderr.write(
        `Usage: harrhy infra ${sub} <fingerprint | --match P | --operation OP> [-m "..."]${sub === "resolve" ? " [--commit HEAD|<sha>] [--compact]" : ""}\n`,
      );
      return 2;
    }

    try {
      const rpc = openInfraRpc();
      if (!fp && hasBulkFilter) {
        if (targetStatus === "open") {
          process.stderr.write(
            "Bulk reopen is not supported; pass a specific fingerprint.\n",
          );
          return 2;
        }
        const res = await rpc.bulkTriageIssues({
          status: targetStatus,
          ...(values.match ? { match: values.match } : {}),
          ...(values.service ? { service: values.service } : {}),
          ...(values.operation ? { operation: values.operation } : {}),
          ...(values.message ? { note: values.message } : {}),
          ...(commitSha ? { commitSha } : {}),
          compact: values.compact,
        });
        if (wantsJson(values.json)) {
          printJson(res);
        } else {
          const compactMsg =
            res.compactedEvents > 0
              ? ` (compacted ${res.compactedEvents} raw events -> kept ${res.keptSampleEvents} samples)`
              : "";
          process.stdout.write(
            `Updated ${res.matched} issue(s) -> ${targetStatus}${commitSha ? ` @ ${commitSha}` : ""}${compactMsg}\n`,
          );
          if (res.fingerprints.length > 0) {
            process.stdout.write(`  ${res.fingerprints.join(", ")}\n`);
          }
        }
        return 0;
      }

      const res = await rpc.triageIssue({
        fingerprint: fp!,
        status: targetStatus,
        ...(values.message ? { note: values.message } : {}),
        ...(commitSha ? { commitSha } : {}),
        compact: values.compact,
      });
      if (wantsJson(values.json)) {
        printJson(res);
      } else {
        const compactMsg =
          res.compactedEvents > 0
            ? ` (compacted ${res.compactedEvents} raw events -> kept ${res.keptSampleEvents} samples)`
            : "";
        process.stdout.write(
          `${res.issue.fingerprint} -> ${res.issue.status}${res.issue.resolved_commit ? ` @ ${res.issue.resolved_commit}` : ""}${compactMsg}\n`,
        );
      }
      return 0;
    } catch (err) {
      process.stderr.write(
        `Telemetry RPC error: ${err instanceof Error ? err.message : String(err)}\n`,
      );
      return 1;
    }
  }

  if (sub === "note") {
    const { values, positionals } = parseArgs({
      args: rest,
      options: {
        message: { type: "string", short: "m" },
        commit: { type: "string", short: "c" },
        json: { type: "boolean", default: false },
      },
      allowPositionals: true,
    });
    const fp = positionals[0]?.trim();
    const body =
      values.message?.trim() || positionals.slice(1).join(" ").trim();
    if (!fp || !body) {
      process.stderr.write(
        'Usage: harrhy infra note <fingerprint> -m "investigation note"\n',
      );
      return 2;
    }
    const commitSha = resolveCommitArg(values.commit);
    try {
      const note = await openInfraRpc().addIssueNote({
        fingerprint: fp,
        body,
        ...(commitSha ? { commitSha } : {}),
      });
      if (wantsJson(values.json)) {
        printJson(note);
      } else {
        process.stdout.write(`Added note to ${note.fingerprint}\n`);
      }
      return 0;
    } catch (err) {
      process.stderr.write(
        `Telemetry RPC error: ${err instanceof Error ? err.message : String(err)}\n`,
      );
      return 1;
    }
  }

  if (sub === "backfill-issues") {
    const { values } = parseArgs({
      args: rest,
      options: {
        since: { type: "string" },
        json: { type: "boolean", default: false },
      },
    });
    const sinceMs = values.since
      ? (() => {
          const d = parseDurationMs(values.since);
          return d ? Date.now() - d : undefined;
        })()
      : undefined;
    try {
      const res = await openInfraRpc().backfillIssues(sinceMs);
      if (wantsJson(values.json)) {
        printJson(res);
      } else {
        process.stdout.write(
          `Backfilled ${res.scannedEvents} error events into ${res.issuesTouched} issue(s).\n`,
        );
      }
      return 0;
    } catch (err) {
      process.stderr.write(
        `Telemetry RPC error: ${err instanceof Error ? err.message : String(err)}\n`,
      );
      return 1;
    }
  }

  if (sub === "errors" || sub === "events" || sub === "slow") {
    const { values } = parseArgs({
      args: rest,
      options: {
        service: { type: "string" },
        outcome: { type: "string" },
        site: { type: "string" },
        q: { type: "string" },
        since: { type: "string" },
        "min-ms": { type: "string" },
        limit: { type: "string", default: "25" },
        json: { type: "boolean", default: false },
      },
    });
    const limit = Number.parseInt(values.limit ?? "25", 10) || 25;
    const baseFilters: {
      service?: string;
      siteId?: string;
      q?: string;
      sinceMs?: number;
      minDurationMs?: number;
      sort?: "recent" | "slow";
      limit: number;
    } = { limit };
    if (values.service) baseFilters.service = values.service;
    if (values.site) baseFilters.siteId = values.site;
    if (values.q) baseFilters.q = values.q;
    if (sub === "slow") {
      baseFilters.minDurationMs = Number(values["min-ms"] ?? "500") || 500;
      baseFilters.sort = "slow";
      const ms = parseDurationMs(values.since ?? "24h");
      if (ms) baseFilters.sinceMs = Date.now() - ms;
    } else if (values.since) {
      const ms = parseDurationMs(values.since);
      if (ms) baseFilters.sinceMs = Date.now() - ms;
    }

    const rpc = openInfraRpc();
    try {
      if (sub === "errors" && !values.outcome) {
        // Batched in a single Cap'n Web HTTP POST
        const [errEvents, degEvents] = await Promise.all([
          rpc.queryEvents({ ...baseFilters, outcome: "error" }),
          rpc.queryEvents({ ...baseFilters, outcome: "degraded" }),
        ]);
        const merged = [...errEvents, ...degEvents]
          .toSorted((a, b) => (b.ts ?? 0) - (a.ts ?? 0))
          .slice(0, limit);
        if (wantsJson(values.json)) {
          printJson({ count: merged.length, events: merged });
        } else {
          renderEventsTable(merged);
        }
        return 0;
      }

      const events = await rpc.queryEvents({
        ...baseFilters,
        ...(values.outcome ? { outcome: values.outcome } : {}),
      });
      if (wantsJson(values.json)) {
        printJson({ events });
      } else {
        renderEventsTable(events);
      }
      return 0;
    } catch (err) {
      process.stderr.write(
        `Telemetry RPC error: ${err instanceof Error ? err.message : String(err)}\n`,
      );
      return 1;
    }
  }

  if (sub === "trace") {
    const { values, positionals } = parseArgs({
      args: rest,
      options: { json: { type: "boolean", default: false } },
      allowPositionals: true,
    });
    const traceId = positionals[0]?.trim();
    if (!traceId) {
      process.stderr.write("Usage: harrhy infra trace <trace_id>\n");
      return 2;
    }
    try {
      const detail = await openInfraRpc().getTrace(traceId);
      if (wantsJson(values.json)) {
        printJson(detail);
      } else {
        renderEventsTable(detail.events ?? []);
      }
      return 0;
    } catch (err) {
      process.stderr.write(
        `Telemetry RPC error: ${err instanceof Error ? err.message : String(err)}\n`,
      );
      return 1;
    }
  }

  if (sub === "analytics") {
    const { values } = parseArgs({
      args: rest,
      options: {
        site: { type: "string", default: "all" },
        days: { type: "string", default: "14" },
        json: { type: "boolean", default: false },
      },
    });
    try {
      const data = await openInfraRpc().getAnalytics({
        siteId: values.site ?? "all",
        days: Number(values.days ?? "14") || 14,
      });
      printJson(data);
      return 0;
    } catch (err) {
      process.stderr.write(
        `Telemetry RPC error: ${err instanceof Error ? err.message : String(err)}\n`,
      );
      return 1;
    }
  }

  if (sub === "budget" || sub === "topology") {
    const { values } = parseArgs({
      args: rest,
      options: {
        window: { type: "string", default: "1h" },
        json: { type: "boolean", default: false },
      },
    });
    try {
      const rpc = openInfraRpc();
      const data =
        sub === "topology"
          ? await rpc.getTopology({ window: values.window ?? "1h" })
          : await rpc.getBudget();
      printJson(data);
      return 0;
    } catch (err) {
      process.stderr.write(
        `Telemetry RPC error: ${err instanceof Error ? err.message : String(err)}\n`,
      );
      return 1;
    }
  }

  if (sub === "gear") {
    const { values, positionals } = parseArgs({
      args: rest,
      options: { json: { type: "boolean", default: false } },
      allowPositionals: true,
    });
    const [service, gear] = positionals;
    if (!service || !gear) {
      process.stderr.write(
        "Usage: harrhy infra gear <service> <sneeze|cruise|eco|shed>\n",
      );
      return 2;
    }
    try {
      const policy = await openInfraRpc().setSourcePolicy({ service, gear });
      if (wantsJson(values.json)) {
        printJson({ ok: true, policy });
      } else {
        process.stdout.write(`Shifted ${service} telemetry gear -> ${gear}\n`);
      }
      return 0;
    } catch (err) {
      process.stderr.write(
        `Telemetry RPC error: ${err instanceof Error ? err.message : String(err)}\n`,
      );
      return 1;
    }
  }

  process.stderr.write(`Unknown infra subcommand: ${sub}\n`);
  return 2;
}
