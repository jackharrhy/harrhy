import { z } from "@harrhy/orbit";
import {
  createNativeHandler,
  defineTool,
  MCP_READ_ONLY_ANNOTATIONS,
  mcpIntentField,
  mcpJsonResult,
  Server,
} from "@harrhy/orbit/mcp";
import { API_ORIGIN } from "../brand.ts";
import { PUBLIC_API_GROUPS } from "./docs.ts";
import type { TypedResponse } from "./http-cache.ts";

const MCP_INTERNAL_UA = "harrhy-api-mcp/1.0 (+https://api.harrhy.xyz/mcp)";
const DISALLOWED_CALL_PATHS = new Set(["/", "/llms.txt", "/notify", "/mcp"]);

const listEndpointsInputSchema = z.object({
  domain: z
    .string()
    .optional()
    .describe(
      "Optional domain filter (plows, cameras, roads, streets, weather, transit, closures, ferries, nl-events, nl-tides, nl-fuel, nl-council, nl-food-inspections).",
    ),
  intent: mcpIntentField,
});

const callEndpointInputSchema = z.object({
  path: z
    .string()
    .min(1)
    .describe(
      "GET endpoint path starting with '/', e.g. '/weather', '/weather/forecast', '/cameras/nl511%3A6', '/plows/vehicles'.",
    ),
  query: z
    .record(z.string(), z.union([z.string(), z.number(), z.boolean()]))
    .optional()
    .describe(
      "Optional query parameters (e.g. { days: 7, limit: 50, provider: 'gov_nl' }).",
    ),
  intent: mcpIntentField,
});

const PUBLIC_API_MCP_TOOL_DEFS = [
  defineTool({
    name: "list_endpoints",
    description:
      "Discover all public GET endpoints on api.harrhy.xyz across plows, cameras, roads, streets, weather, transit, closures, ferries, and NL civic feeds, along with their parameters.",
    annotations: MCP_READ_ONLY_ANNOTATIONS,
    input: listEndpointsInputSchema,
  }),
  defineTool({
    name: "call_endpoint",
    description:
      "Invoke any public GET JSON/GeoJSON endpoint on api.harrhy.xyz by path and optional query parameters (same validation, pagination, and payloads as REST). Use list_endpoints first to discover paths and params.",
    annotations: MCP_READ_ONLY_ANNOTATIONS,
    input: callEndpointInputSchema,
  }),
] as const;

function formatZodError(error: z.ZodError): string {
  return (
    error.issues
      .map((i) =>
        i.path.length ? `${i.path.join(".")}: ${i.message}` : i.message,
      )
      .join("; ") || "Invalid arguments"
  );
}

function listPublicEndpoints(domain?: string) {
  const filter = domain?.trim().toLowerCase() || null;
  const groups = PUBLIC_API_GROUPS.filter(
    (g) => g.id !== "mcp" && (!filter || g.id === filter),
  );
  return {
    domains: PUBLIC_API_GROUPS.filter((g) => g.id !== "mcp").map((g) => g.id),
    endpoints: groups.flatMap((g) =>
      g.endpoints
        .filter((e) => e.method === "GET")
        .map((e) => ({
          domain: g.id,
          id: e.id,
          method: e.method,
          path: e.path,
          title: e.title,
          summary: e.summary,
          binary: e.example?.kind === "image" || e.id === "camera-frame-bytes",
          params: (e.params ?? []).map((p) => ({
            name: p.name,
            type: p.type,
            required: Boolean(p.required),
            description: p.description,
          })),
        })),
    ),
  };
}

async function invokePublicGet(
  dispatchGet: (request: Request) => Promise<Response>,
  rawPath: string,
  query?: Record<string, string | number | boolean>,
) {
  const trimmed = rawPath.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) {
    return mcpJsonResult(
      { error: "path must be a relative API path starting with '/'" },
      true,
    );
  }
  let target: URL;
  try {
    target = new URL(trimmed, API_ORIGIN);
  } catch {
    return mcpJsonResult({ error: `Invalid path: ${trimmed}` }, true);
  }
  if (target.origin !== API_ORIGIN) {
    return mcpJsonResult({ error: "External URLs are not allowed" }, true);
  }
  let decodedPathname: string;
  try {
    decodedPathname = decodeURIComponent(target.pathname);
  } catch {
    return mcpJsonResult(
      { error: `Malformed percent-encoding in path: ${trimmed}` },
      true,
    );
  }
  if (
    DISALLOWED_CALL_PATHS.has(target.pathname) ||
    DISALLOWED_CALL_PATHS.has(decodedPathname)
  ) {
    return mcpJsonResult(
      {
        error: `Endpoint '${decodedPathname}' cannot be called via call_endpoint. Use list_endpoints to see callable data endpoints.`,
      },
      true,
    );
  }
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      target.searchParams.set(k, String(v));
    }
  }

  const res = await dispatchGet(
    new Request(target.href, {
      method: "GET",
      headers: {
        "User-Agent": MCP_INTERNAL_UA,
        Accept: "application/json",
      },
    }),
  );

  const contentType = (res.headers.get("Content-Type") ?? "").toLowerCase();
  if (
    !contentType.includes("json") &&
    !contentType.includes("geo+json") &&
    !contentType.includes("text/")
  ) {
    await res.body?.cancel().catch(() => {});
    return mcpJsonResult(
      {
        status: res.status,
        contentType,
        url: target.href,
        note: "Binary response. Fetch directly over HTTP GET with a custom User-Agent.",
      },
      res.status >= 400,
    );
  }

  const text = await res.text();
  try {
    const data: unknown = JSON.parse(text);
    return mcpJsonResult(
      typeof data === "object" && data !== null && !Array.isArray(data)
        ? (data as Record<string, unknown>)
        : { status: res.status, value: data },
      res.status >= 400,
    );
  } catch {
    return mcpJsonResult(
      { status: res.status, contentType, body: text.slice(0, 4000) },
      res.status >= 400,
    );
  }
}

export interface PublicApiMcpOptions {
  readonly dispatchGet: (request: Request) => Promise<Response>;
}

export interface PublicApiMcpResponse {
  readonly jsonrpc: "2.0";
  readonly id: number | string | null;
  readonly result?: {
    readonly content?: Array<{ readonly type: "text"; readonly text: string }>;
    readonly structuredContent?: Record<string, unknown>;
    readonly isError?: boolean;
    readonly tools?: Array<{
      readonly name: string;
      readonly description?: string;
      readonly inputSchema: Record<string, unknown>;
    }>;
  };
  readonly error?: {
    readonly code: number;
    readonly message: string;
  };
}

export function createPublicApiMcpHandler(opts: PublicApiMcpOptions): {
  fetch(request: Request): Promise<TypedResponse<PublicApiMcpResponse>>;
} {
  const handler = createNativeHandler(
    () => {
      const server = new Server(
        { name: "api-harrhy-xyz", version: "1.0.0" },
        { capabilities: { tools: {} } },
      );
      server.setRequestHandler("tools/list", () => ({
        tools: PUBLIC_API_MCP_TOOL_DEFS.map((d) => d.descriptor),
      }));
      server.setRequestHandler("tools/call", async (message) => {
        try {
          const rawArgs = (message.params.arguments ?? {}) as Record<
            string,
            unknown
          >;
          if (message.params.name === "list_endpoints") {
            const parsed = listEndpointsInputSchema.safeParse(rawArgs);
            if (!parsed.success) {
              return mcpJsonResult(
                { error: formatZodError(parsed.error) },
                true,
              );
            }
            return mcpJsonResult(listPublicEndpoints(parsed.data.domain));
          }
          if (message.params.name === "call_endpoint") {
            const parsed = callEndpointInputSchema.safeParse(rawArgs);
            if (!parsed.success) {
              return mcpJsonResult(
                { error: formatZodError(parsed.error) },
                true,
              );
            }
            return await invokePublicGet(
              opts.dispatchGet,
              parsed.data.path,
              parsed.data.query,
            );
          }
          return mcpJsonResult(
            { error: `Unknown tool ${message.params.name}` },
            true,
          );
        } catch (err) {
          return mcpJsonResult(
            {
              error:
                err instanceof Error ? err.message : "Tool execution failed",
            },
            true,
          );
        }
      });
      return server;
    },
    { maxRequestBytes: 64 * 1024 },
  );
  return {
    fetch: (request) =>
      handler.fetch(request) as Promise<TypedResponse<PublicApiMcpResponse>>,
  };
}
