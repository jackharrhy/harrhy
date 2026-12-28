import { currentLog } from "@harrhy/logger";
import { z } from "@harrhy/orbit";
import {
  evalOrbsScript,
  Host,
  renderOrbsDts,
  type OrbEvalTarget,
} from "@harrhy/orbit/eval";
import {
  computeMcpCatalogVersion,
  createNativeHandler,
  defineTool,
  MCP_READ_ONLY_ANNOTATIONS,
  mcpErrorResult,
  mcpIntentField,
  mcpJsonResult,
  Server,
} from "@harrhy/orbit/mcp";
import { API_ORIGIN } from "../brand.ts";
import { PUBLIC_API_GROUPS } from "./docs.ts";
import type { TypedResponse } from "./http-cache.ts";

const MCP_INTERNAL_UA = "harrhy-api-mcp/1.0 (+https://api.harrhy.xyz/mcp)";
const DISALLOWED_CALL_PATHS = new Set([
  "/",
  "/llms.txt",
  "/notify",
  "/mcp",
  "/.well-known/oauth-protected-resource",
]);
const PUBLIC_MAX_API_CALLS = 20;
const OPERATOR_MAX_API_CALLS = 100;
const PUBLIC_MAX_TIMEOUT_MS = 15_000;
const OPERATOR_MAX_TIMEOUT_MS = 30_000;
const PUBLIC_MAX_OUTPUT_BYTES = 256_000;
const OPERATOR_MAX_OUTPUT_BYTES = 1_000_000;

export type McpAuthContext =
  | { readonly mode: "public" }
  | { readonly mode: "user"; readonly did: string; readonly handle?: string }
  | {
      readonly mode: "operator";
      readonly did: string;
      readonly handle?: string;
    };

export interface PublicApiMcpResponse {
  jsonrpc: "2.0";
  id: number | string;
  result: {
    content: Array<{ type: "text"; text: string }>;
    structuredContent?: Record<string, unknown>;
    isError?: boolean;
  };
}

const searchInputSchema = z.object({
  query: z
    .string()
    .optional()
    .describe(
      "Optional keyword to filter endpoints across paths, titles, descriptions, and parameters (e.g. 'plows', 'weather', 'tides', 'lat').",
    ),
  domain: z
    .string()
    .optional()
    .describe(
      "Optional domain filter (plows, cameras, roads, streets, weather, transit, closures, ferries, nl-events, nl-tides, nl-fuel, nl-council, nl-food-inspections).",
    ),
  orbs: z
    .array(z.string())
    .optional()
    .describe(
      "When authenticated as operator, optional orb names to include in the generated `orbs` TypeScript declarations.",
    ),
  intent: mcpIntentField,
});

const executeInputSchema = z.object({
  code: z
    .string()
    .min(1)
    .describe(
      "JavaScript or erasable TypeScript program to run in the confined Code Mode sandbox. Has access to `api.get(path, query?)`, `api.endpoints(domain?)`, `input` (and `orbs` when authenticated as operator). Use `return <value>` to return JSON.",
    ),
  input: z
    .unknown()
    .optional()
    .describe("Optional JSON value bound as top-level `input`."),
  allowWrite: z
    .boolean()
    .optional()
    .describe(
      "Operator-only: allow mutating `orbs` operations (`readOnly: false`). Ignored for public callers.",
    ),
  timeoutMs: z
    .number()
    .optional()
    .describe(
      "Wall-clock timeout in ms (100..15000 for public, up to 30000 for operator; default 8000).",
    ),
  intent: mcpIntentField,
});

const PUBLIC_API_MCP_TOOL_DEFS = [
  defineTool({
    name: "search",
    description:
      "Code Mode discovery: search public GET endpoints on api.harrhy.xyz and return their real generated TypeScript response declarations for use in `execute`. Public by default; optional OAuth Bearer auth unlocks live `orbs` declarations for operators.",
    annotations: MCP_READ_ONLY_ANNOTATIONS,
    input: searchInputSchema,
  }),
  defineTool({
    name: "execute",
    description:
      "Code Mode execution: run a sandboxed JavaScript or erasable TypeScript program against `api.get(path, query?)` (and `orbs` when authenticated as operator) in a single round-trip. Chain calls, filter, aggregate, and return only the final JSON value. Call `search` first to inspect paths and TypeScript shapes.",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
    input: executeInputSchema,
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

function listPublicEndpoints(domain?: string, query?: string) {
  const domainFilter = domain?.trim().toLowerCase() || null;
  const needle = query?.trim().toLowerCase() || null;
  const groups = PUBLIC_API_GROUPS.filter(
    (g) => g.id !== "mcp" && (!domainFilter || g.id === domainFilter),
  );
  const endpoints = groups.flatMap((g) =>
    g.endpoints
      .filter((e) => e.method === "GET")
      .filter((e) => {
        if (!needle) return true;
        const hay = [
          g.id,
          g.title,
          g.description,
          e.id,
          e.path,
          e.title,
          e.summary,
          ...(e.params ?? []).flatMap((p) => [p.name, p.description]),
        ]
          .join(" ")
          .toLowerCase();
        return hay.includes(needle);
      })
      .map((e) => ({
        domain: g.id,
        id: e.id,
        method: e.method,
        path: e.path,
        title: e.title,
        summary: e.summary,
        binary: e.example?.kind === "image" || e.id === "camera-frame-bytes",
        sourcePath: g.sourcePath,
        params: (e.params ?? []).map((p) => ({
          name: p.name,
          type: p.type,
          required: Boolean(p.required),
          description: p.description,
        })),
        responseType: e.responseType,
      })),
  );
  return {
    domains: PUBLIC_API_GROUPS.filter((g) => g.id !== "mcp").map((g) => g.id),
    endpoints,
  };
}

function renderApiSdkDts(
  endpoints: ReturnType<typeof listPublicEndpoints>["endpoints"],
): string {
  const lines: string[] = [
    "// Code Mode sandbox globals for api.harrhy.xyz",
    "// Example: const w = await api.get('/weather'); return w.conditions;",
    "",
    "declare const input: unknown;",
    "",
    "declare const api: {",
    "  /** Call any public GET endpoint on api.harrhy.xyz and return parsed JSON (or text/metadata). */",
    "  get(path: string, query?: Record<string, string | number | boolean>): Promise<any>;",
    "  /** Inspect available public endpoints at runtime. */",
    "  endpoints(domain?: string): Array<{ domain: string; path: string; title: string; summary: string }>;",
    "};",
    "",
  ];
  for (const ep of endpoints) {
    lines.push(`// ${ep.method} ${ep.path} — ${ep.title}`);
    lines.push(ep.responseType);
    lines.push("");
  }
  return lines.join("\n").trim();
}

async function fetchPublicGetValue(
  dispatchGet: (request: Request) => Promise<Response>,
  rawPath: string,
  query?: Record<string, unknown>,
): Promise<unknown> {
  const trimmed = rawPath.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) {
    throw Host.fail(
      "InvalidPath",
      "path must be a relative API path starting with '/'",
    );
  }
  let target: URL;
  try {
    target = new URL(trimmed, API_ORIGIN);
  } catch {
    throw Host.fail("InvalidPath", `Invalid path: ${trimmed}`);
  }
  if (target.origin !== API_ORIGIN) {
    throw Host.fail("InvalidPath", "External URLs are not allowed");
  }
  let decodedPathname: string;
  try {
    decodedPathname = decodeURIComponent(target.pathname);
  } catch {
    throw Host.fail(
      "InvalidPath",
      `Malformed percent-encoding in path: ${trimmed}`,
    );
  }
  if (
    DISALLOWED_CALL_PATHS.has(target.pathname) ||
    DISALLOWED_CALL_PATHS.has(decodedPathname) ||
    decodedPathname.startsWith("/.well-known/")
  ) {
    throw Host.fail(
      "DisallowedPath",
      `Endpoint '${decodedPathname}' cannot be called via api.get().`,
    );
  }
  if (query && typeof query === "object" && !Array.isArray(query)) {
    for (const [k, v] of Object.entries(query)) {
      if (v === undefined || v === null) continue;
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
    return {
      status: res.status,
      contentType,
      url: target.href,
      note: "Binary response. Fetch directly over HTTP GET with a custom User-Agent.",
    };
  }

  const text = await res.text();
  try {
    const data: unknown = JSON.parse(text);
    if (res.status >= 400) {
      throw Host.fail(
        `Http${res.status}`,
        typeof data === "object" && data !== null
          ? JSON.stringify(data)
          : String(data),
      );
    }
    return data;
  } catch (err) {
    if (res.status >= 400) {
      throw err instanceof Error
        ? err
        : Host.fail(`Http${res.status}`, text.slice(0, 500));
    }
    return text;
  }
}

export interface PublicApiMcpOptions {
  readonly dispatchGet: (request: Request) => Promise<Response>;
  /**
   * Optional OAuth/Bearer auth resolver. Any failure or unauthenticated result
   * falls back gracefully to `{ mode: "public" }`.
   */
  readonly resolveAuth?: (request: Request) => Promise<McpAuthContext>;
  /** Optional Hub Orb eval target loader, invoked only when `auth.mode === "operator"`. */
  readonly loadOrbTargets?: (
    auth: Extract<McpAuthContext, { mode: "operator" }>,
    filterOrbs?: string[],
  ) => Promise<readonly OrbEvalTarget[]>;
}

const PUBLIC_API_MCP_VERSION = computeMcpCatalogVersion(
  PUBLIC_API_GROUPS.map((g) => ({
    id: g.id,
    endpoints: g.endpoints.map((e) => [e.method, e.path, e.responseType]),
  })),
);

export function createPublicApiMcpHandler(opts: PublicApiMcpOptions) {
  function buildHandlerForAuth(auth: McpAuthContext) {
    const isOperator = auth.mode === "operator";
    return createNativeHandler(
      () => {
        const server = new Server(
          { name: "api-harrhy-xyz", version: PUBLIC_API_MCP_VERSION },
          { capabilities: { tools: {} } },
        );
        server.setRequestHandler("tools/list", () => ({
          tools: PUBLIC_API_MCP_TOOL_DEFS.map((d) => d.descriptor),
        }));
        server.setRequestHandler("tools/call", async (message) => {
          const requestId = crypto.randomUUID();
          currentLog()?.set({ "mcp.request_id": requestId });
          try {
            const rawArgs = (message.params.arguments ?? {}) as Record<
              string,
              unknown
            >;
            if (message.params.name === "search") {
              const parsed = searchInputSchema.safeParse(rawArgs);
              if (!parsed.success) {
                return mcpErrorResult(formatZodError(parsed.error), {
                  requestId,
                });
              }
              const catalog = listPublicEndpoints(
                parsed.data.domain,
                parsed.data.query,
              );
              const apiTypes = renderApiSdkDts(catalog.endpoints);
              let orbsTypes: string | undefined;
              if (isOperator && opts.loadOrbTargets) {
                const targets = await opts.loadOrbTargets(
                  auth,
                  parsed.data.orbs,
                );
                orbsTypes = renderOrbsDts(targets);
              }
              return mcpJsonResult({
                version: PUBLIC_API_MCP_VERSION,
                auth_mode: auth.mode,
                source_repo: "https://github.com/jackharrhy/harrhy",
                stability_note:
                  "Do not rely on this API shape; assume it will change without notice. For anything important, copy the implementation from the repo.",
                domains: catalog.domains,
                count: catalog.endpoints.length,
                endpoints: catalog.endpoints.map(
                  ({ responseType: _rt, ...rest }) => rest,
                ),
                types: orbsTypes ? `${apiTypes}\n\n${orbsTypes}` : apiTypes,
              });
            }

            if (message.params.name === "execute") {
              const parsed = executeInputSchema.safeParse(rawArgs);
              if (!parsed.success) {
                return mcpErrorResult(formatZodError(parsed.error), {
                  requestId,
                });
              }
              let apiCalls = 0;
              const maxApiCalls = isOperator
                ? OPERATOR_MAX_API_CALLS
                : PUBLIC_MAX_API_CALLS;
              const apiGlobal = {
                get: Host.fn(
                  async (args) => {
                    const path = args[0];
                    const query = args[1];
                    if (typeof path !== "string" || !path.trim()) {
                      throw Host.fail(
                        "InvalidArgument",
                        "api.get(path, query?) requires a non-empty path string.",
                      );
                    }
                    apiCalls += 1;
                    if (apiCalls > maxApiCalls) {
                      throw Host.fail(
                        "CallLimitExceeded",
                        `Exceeded max ${maxApiCalls} api.get() calls in one execution.`,
                      );
                    }
                    return await fetchPublicGetValue(
                      opts.dispatchGet,
                      path,
                      query && typeof query === "object"
                        ? (query as Record<string, unknown>)
                        : undefined,
                    );
                  },
                  { type: "async" },
                ),
                endpoints: Host.fn(
                  (args) => {
                    const domain =
                      typeof args[0] === "string" ? args[0] : undefined;
                    return listPublicEndpoints(domain).endpoints.map((e) => ({
                      domain: e.domain,
                      path: e.path,
                      title: e.title,
                      summary: e.summary,
                    }));
                  },
                  { type: "sync" },
                ),
              };

              const orbTargets =
                isOperator && opts.loadOrbTargets
                  ? await opts.loadOrbTargets(auth)
                  : [];

              const requestedTimeout = parsed.data.timeoutMs ?? 8_000;
              const maxTimeout = isOperator
                ? OPERATOR_MAX_TIMEOUT_MS
                : PUBLIC_MAX_TIMEOUT_MS;
              const result = await evalOrbsScript(
                parsed.data.code,
                orbTargets,
                {
                  allowWrite: isOperator && parsed.data.allowWrite === true,
                  input: parsed.data.input,
                  timeoutMs: Math.min(requestedTimeout, maxTimeout),
                  maxOutputBytes: isOperator
                    ? OPERATOR_MAX_OUTPUT_BYTES
                    : PUBLIC_MAX_OUTPUT_BYTES,
                  extraGlobals: { api: apiGlobal },
                },
              );

              return mcpJsonResult(
                {
                  ...result,
                  request_id: requestId,
                  stats: {
                    ...result.stats,
                    apiCalls,
                    authMode: auth.mode,
                  },
                },
                !result.ok,
              );
            }

            return mcpErrorResult(`Unknown tool: ${message.params.name}`, {
              requestId,
              extra: {
                available_tools: PUBLIC_API_MCP_TOOL_DEFS.map(
                  (d) => d.descriptor.name,
                ),
              },
            });
          } catch (err) {
            return mcpErrorResult(
              err instanceof Error ? err.message : "Tool execution failed",
              { requestId },
            );
          }
        });
        return server;
      },
      { maxRequestBytes: 128 * 1024 },
    );
  }

  const publicHandler = buildHandlerForAuth({ mode: "public" });

  return {
    async fetch(
      request: Request,
    ): Promise<TypedResponse<PublicApiMcpResponse>> {
      let auth: McpAuthContext = { mode: "public" };
      if (opts.resolveAuth) {
        try {
          auth = await opts.resolveAuth(request);
        } catch {
          auth = { mode: "public" };
        }
      }
      const handler =
        auth.mode === "public" ? publicHandler : buildHandlerForAuth(auth);
      return handler.fetch(request) as Promise<
        TypedResponse<PublicApiMcpResponse>
      >;
    },
  };
}
