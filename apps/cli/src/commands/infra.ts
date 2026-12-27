import { parseArgs } from "node:util";
import { getInfraUrl, getSessionToken, loadConfig } from "../config.ts";
import {
  parseDurationMs,
  printJson,
  printTable,
  truncate,
  wantsJson,
} from "../format.ts";

async function telFetch(
  path: string,
  init?: RequestInit,
): Promise<{ ok: boolean; status: number; data: unknown }> {
  const cfg = loadConfig();
  const token = getSessionToken(cfg);
  if (!token) {
    process.stderr.write("Not signed in. Run `harrhy login`.\n");
    process.exit(3);
  }
  const base = getInfraUrl(cfg);
  const headers = new Headers(init?.headers);
  headers.set("Authorization", `Bearer ${token}`);
  const res = await fetch(`${base}${path}`, {
    ...init,
    headers,
    signal: AbortSignal.timeout(15_000),
  });
  const text = await res.text();
  let data: unknown = text;
  try {
    data = JSON.parse(text);
  } catch {
    // keep raw text
  }
  return { ok: res.ok, status: res.status, data };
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
    const params = new URLSearchParams();
    if (values.service) params.set("service", values.service);
    if (values.site) params.set("site", values.site);
    if (values.q) params.set("q", values.q);
    params.set("limit", values.limit ?? "25");
    if (sub === "slow") {
      params.set("min_ms", values["min-ms"] ?? "500");
      params.set("sort", "slow");
      const ms = parseDurationMs(values.since ?? "24h");
      if (ms) params.set("since", String(Date.now() - ms));
    } else if (values.since) {
      const ms = parseDurationMs(values.since);
      if (ms) params.set("since", String(Date.now() - ms));
    }

    if (sub === "errors" && !values.outcome) {
      // Fetch both error and degraded events
      const [errRes, degRes] = await Promise.all([
        telFetch(`/api/events?${params.toString()}&outcome=error`),
        telFetch(`/api/events?${params.toString()}&outcome=degraded`),
      ]);
      if (!errRes.ok || !degRes.ok) {
        process.stderr.write(
          `Telemetry error (${errRes.status}/${degRes.status})\n`,
        );
        return 1;
      }
      const errEvents = ((errRes.data as { events?: TelemetryEventRow[] })
        .events ?? []) as TelemetryEventRow[];
      const degEvents = ((degRes.data as { events?: TelemetryEventRow[] })
        .events ?? []) as TelemetryEventRow[];
      const limit = Number.parseInt(values.limit ?? "25", 10) || 25;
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

    if (values.outcome) params.set("outcome", values.outcome);
    const res = await telFetch(`/api/events?${params.toString()}`);
    if (!res.ok) {
      process.stderr.write(`Telemetry HTTP ${res.status}\n`);
      return 1;
    }
    const events = (res.data as { events?: TelemetryEventRow[] }).events ?? [];
    if (wantsJson(values.json)) {
      printJson(res.data);
    } else {
      renderEventsTable(events);
    }
    return 0;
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
    const res = await telFetch(`/api/traces/${encodeURIComponent(traceId)}`);
    if (!res.ok) {
      process.stderr.write(`Telemetry HTTP ${res.status}\n`);
      return 1;
    }
    if (wantsJson(values.json)) {
      printJson(res.data);
    } else {
      const detail = res.data as {
        events?: TelemetryEventRow[];
      };
      renderEventsTable(detail.events ?? []);
    }
    return 0;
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
    const res = await telFetch(
      `/api/analytics?site=${encodeURIComponent(values.site ?? "all")}&days=${encodeURIComponent(values.days ?? "14")}`,
    );
    if (!res.ok) {
      process.stderr.write(`Telemetry HTTP ${res.status}\n`);
      return 1;
    }
    printJson(res.data);
    return 0;
  }

  if (sub === "budget" || sub === "topology") {
    const { values } = parseArgs({
      args: rest,
      options: {
        window: { type: "string", default: "1h" },
        json: { type: "boolean", default: false },
      },
    });
    const path =
      sub === "topology"
        ? `/api/topology?window=${encodeURIComponent(values.window ?? "1h")}`
        : "/api/budget";
    const res = await telFetch(path);
    if (!res.ok) {
      process.stderr.write(`Telemetry HTTP ${res.status}\n`);
      return 1;
    }
    printJson(res.data);
    return 0;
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
    const res = await telFetch("/api/policy", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ service, gear }),
    });
    if (!res.ok) {
      process.stderr.write(`Telemetry HTTP ${res.status}\n`);
      return 1;
    }
    if (wantsJson(values.json)) {
      printJson(res.data);
    } else {
      process.stdout.write(`Shifted ${service} telemetry gear -> ${gear}\n`);
    }
    return 0;
  }

  process.stderr.write(`Unknown tel subcommand: ${sub}\n`);
  return 2;
}
