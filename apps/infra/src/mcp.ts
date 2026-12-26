import { z } from "@harrhy/orbit";
import {
  createNativeHandler,
  defineTool,
  MCP_READ_ONLY_ANNOTATIONS,
  mcpIntentField,
  mcpJsonResult,
  Server,
} from "@harrhy/orbit/mcp";
import { getInfraOrbStub, type TelemetryEnv } from "./env.ts";

const WINDOW_MS: Record<"15m" | "1h" | "6h" | "24h" | "7d", number> = {
  "15m": 15 * 60_000,
  "1h": 60 * 60_000,
  "6h": 6 * 60 * 60_000,
  "24h": 24 * 60 * 60_000,
  "7d": 7 * 24 * 60 * 60_000,
};

const TELEMETRY_MCP_TOOLS = [
  defineTool({
    name: "query_events",
    description:
      "Query recent OTLP wide events from @harrhy/infra (filter by service, outcome, site, traceId, text query, or time window).",
    annotations: MCP_READ_ONLY_ANNOTATIONS,
    input: z.object({
      service: z.string().optional().describe("Service name, e.g. 'hub'"),
      outcome: z
        .enum(["ok", "degraded", "error"])
        .optional()
        .describe("Filter by event outcome"),
      traceId: z.string().optional().describe("Filter by exact trace_id"),
      siteId: z
        .string()
        .optional()
        .describe("Filter by site_id, e.g. 'jack', 'plow', 'siliconharbour'"),
      kind: z
        .string()
        .optional()
        .describe(
          "Filter by event_kind, e.g. 'request', 'pageview', 'vitals', 'span', 'job'",
        ),
      q: z
        .string()
        .optional()
        .describe("Substring search across operation, route, host, or error"),
      sinceMinutes: z
        .number()
        .int()
        .positive()
        .max(10080)
        .optional()
        .describe("Only include events from the last N minutes"),
      limit: z
        .number()
        .int()
        .min(1)
        .max(200)
        .optional()
        .describe("Maximum number of events (default 30)"),
      $mcp_intent: mcpIntentField,
    }),
  }),
  defineTool({
    name: "get_trace",
    description:
      "Fetch the full distributed trace waterfall, child spans, and error notes for a specific trace_id (e.g. from a user-reported Ref ID).",
    annotations: MCP_READ_ONLY_ANNOTATIONS,
    input: z.object({
      traceId: z
        .string()
        .trim()
        .min(1)
        .describe("The 32-hex trace_id (or 8+ hex prefix) to inspect"),
      $mcp_intent: mcpIntentField,
    }),
  }),
  defineTool({
    name: "get_analytics",
    description:
      "Fetch privacy-first pageviews, Web Vitals, and top referrers for a site or across all sites.",
    annotations: MCP_READ_ONLY_ANNOTATIONS,
    input: z.object({
      siteId: z.string().optional().describe("Site ID (default 'all')"),
      days: z
        .number()
        .int()
        .min(1)
        .max(90)
        .optional()
        .describe("Number of days (default 14)"),
      $mcp_intent: mcpIntentField,
    }),
  }),
  defineTool({
    name: "get_budget",
    description:
      "Inspect current telemetry ingestion volume, SQLite/R2 storage usage, and per-service gear policies.",
    annotations: MCP_READ_ONLY_ANNOTATIONS,
    input: z.object({
      $mcp_intent: mcpIntentField,
    }),
  }),
  defineTool({
    name: "get_topology",
    description:
      "Inspect live service-to-orb call graph and error rates over a recent time window.",
    annotations: MCP_READ_ONLY_ANNOTATIONS,
    input: z.object({
      window: z
        .enum(["15m", "1h", "6h", "24h", "7d"])
        .optional()
        .describe("Time window (default '1h')"),
      $mcp_intent: mcpIntentField,
    }),
  }),
  defineTool({
    name: "set_gear",
    description:
      "Change a service's telemetry sampling gear ('sneeze', 'cruise', 'eco', or 'shed').",
    input: z.object({
      service: z.string().trim().min(1).describe("Service name, e.g. 'hub'"),
      gear: z
        .enum(["sneeze", "cruise", "eco", "shed"])
        .describe("Target telemetry gear"),
      $mcp_intent: mcpIntentField,
    }),
  }),
] as const;

export function createTelemetryMcpHandler(env: TelemetryEnv) {
  const stub = () => getInfraOrbStub(env);

  return createNativeHandler(
    () => {
      const server = new Server(
        { name: "harrhy-telemetry", version: "0.1.0" },
        { capabilities: { tools: {} } },
      );
      server.setRequestHandler("tools/list", () => ({
        tools: TELEMETRY_MCP_TOOLS.map((t) => t.descriptor),
      }));
      server.setRequestHandler("tools/call", async (message) => {
        const name = message.params.name;
        const rawArgs = (message.params.arguments ?? {}) as Record<
          string,
          unknown
        >;
        try {
          if (name === "query_events") {
            const parsed = TELEMETRY_MCP_TOOLS[0].input.parse(rawArgs);
            const sinceMs = parsed.sinceMinutes
              ? Date.now() - parsed.sinceMinutes * 60_000
              : undefined;
            const events = await stub().queryEvents({
              service: parsed.service,
              outcome: parsed.outcome,
              traceId: parsed.traceId,
              siteId: parsed.siteId,
              kind: parsed.kind,
              q: parsed.q,
              sinceMs,
              limit: parsed.limit ?? 30,
            });
            return mcpJsonResult({ count: events.length, events });
          }
          if (name === "get_trace") {
            const parsed = TELEMETRY_MCP_TOOLS[1].input.parse(rawArgs);
            const detail = await stub().getTrace(parsed.traceId);
            return mcpJsonResult(detail as unknown as Record<string, unknown>);
          }
          if (name === "get_analytics") {
            const parsed = TELEMETRY_MCP_TOOLS[2].input.parse(rawArgs);
            const data = await stub().getAnalytics({
              siteId: parsed.siteId ?? "all",
              days: parsed.days ?? 14,
            });
            return mcpJsonResult(data as unknown as Record<string, unknown>);
          }
          if (name === "get_budget") {
            TELEMETRY_MCP_TOOLS[3].input.parse(rawArgs);
            const budget = await stub().getBudget();
            return mcpJsonResult(budget as unknown as Record<string, unknown>);
          }
          if (name === "get_topology") {
            const parsed = TELEMETRY_MCP_TOOLS[4].input.parse(rawArgs);
            const win = parsed.window ?? "1h";
            const topo = await stub().getTopology({
              sinceMs: Date.now() - WINDOW_MS[win],
            });
            return mcpJsonResult(topo as unknown as Record<string, unknown>);
          }
          if (name === "set_gear") {
            const parsed = TELEMETRY_MCP_TOOLS[5].input.parse(rawArgs);
            const result = await stub().setSourcePolicy({
              service: parsed.service,
              gear: parsed.gear,
            });
            return mcpJsonResult(result as unknown as Record<string, unknown>);
          }
          return mcpJsonResult(
            {
              error: `Unknown tool: ${name}`,
              available_tools: TELEMETRY_MCP_TOOLS.map(
                (t) => t.descriptor.name,
              ),
            },
            true,
          );
        } catch (error) {
          return mcpJsonResult(
            {
              error: error instanceof Error ? error.message : String(error),
            },
            true,
          );
        }
      });
      return server;
    },
    { maxRequestBytes: 64 * 1024 },
  );
}
