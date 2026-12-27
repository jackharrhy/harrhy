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

export async function runInfra(argv: string[]): Promise<number> {
  const [sub, ...rest] = argv;
  if (!sub || sub === "--help" || sub === "-h") {
    process.stdout.write(`Usage: harrhy infra <command> [options]

Commands:
  errors   [--since 1h] [--limit 25] [--json]       Recent error/degraded events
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

  process.stderr.write(`Unknown tel subcommand: ${sub}\n`);
  return 2;
}
