import { currentLog } from "@harrhy/logger";
import { z } from "@harrhy/orbit";
import {
  createEvalBudget,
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
  type McpTelemetryEvent,
  type Tool,
} from "@harrhy/orbit/mcp";
import type { OrbInvokePrincipal, OrbManifest } from "@harrhy/orbit/rpc";

const MCP_INTERNAL_UA = "harrhy-codemode-mcp/3.0 (+https://api.harrhy.xyz/mcp)";
const DISALLOWED_CALL_PATHS = new Set([
  "/",
  "/llms.txt",
  "/notify",
  "/mcp",
  "/.well-known/oauth-protected-resource",
]);
const PUBLIC_MAX_TOTAL_CALLS = 20;
const AUTHED_MAX_TOTAL_CALLS = 100;
const PUBLIC_MAX_TIMEOUT_MS = 15_000;
const AUTHED_MAX_TIMEOUT_MS = 30_000;
const PUBLIC_MAX_OUTPUT_BYTES = 256_000;
const AUTHED_MAX_OUTPUT_BYTES = 1_000_000;
const MAX_API_RESPONSE_BYTES = 2 * 1024 * 1024;

export type McpAuthContext =
  | { readonly mode: "public" }
  | { readonly mode: "user"; readonly did: string; readonly handle?: string }
  | {
      readonly mode: "operator";
      readonly did: string;
      readonly handle?: string;
    };

export interface CodeModeEndpointEntry {
  readonly domain: string;
  readonly domainTitle: string;
  readonly domainDescription: string;
  readonly sourcePath: string;
  readonly id: string;
  readonly method: "GET";
  readonly path: string;
  readonly title: string;
  readonly summary: string;
  readonly binary: boolean;
  readonly params: readonly {
    readonly name: string;
    readonly type: string;
    readonly required: boolean;
    readonly description: string;
  }[];
  readonly responseType: string;
}

export interface CodeModeMcpResponse {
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
      "Optional keyword to filter endpoints or orb operations across paths, names, descriptions, and parameters.",
    ),
  domain: z
    .string()
    .optional()
    .describe("Optional REST domain filter (when REST endpoints are exposed)."),
  orbs: z
    .array(z.string())
    .optional()
    .describe("Optional orb names to include in the generated `orbs` `.d.ts`."),
  intent: mcpIntentField,
});

const executeInputSchema = z.object({
  code: z
    .string()
    .min(1)
    .describe(
      "JavaScript or erasable TypeScript program to run in the confined Code Mode sandbox. Use `orbs.<orb>.<op>(input)` and/or `api.get(path, query?)`, plus `input`. Use `return <value>` to return JSON.",
    ),
  input: z
    .unknown()
    .optional()
    .describe("Optional JSON value bound as top-level `input`."),
  allowWrite: z
    .boolean()
    .optional()
    .describe(
      "Authenticated callers only: allow mutating `orbs` operations (`readOnly: false`). Ignored for public callers; enforced by each Orb's ReBAC/auth.",
    ),
  timeoutMs: z
    .number()
    .optional()
    .describe(
      "Wall-clock timeout in ms (100..15000 public, up to 30000 authenticated; default 8000).",
    ),
  intent: mcpIntentField,
});

const CODE_MODE_TOOL_DEFS = [
  defineTool({
    name: "search",
    description:
      "Code Mode discovery: search available REST endpoints and live Orb operations, returning their real TypeScript declarations for use in `execute`. Public by default; optional OAuth Bearer auth unlocks scoped authenticated Orb operations.",
    annotations: MCP_READ_ONLY_ANNOTATIONS,
    input: searchInputSchema,
  }),
  defineTool({
    name: "execute",
    description:
      "Code Mode execution: run a sandboxed JavaScript or erasable TypeScript program against `orbs` and/or `api.get(path, query?)` in a single round-trip. Read-only by default (`allowWrite: false`); authenticated callers may pass `allowWrite: true` subject to Orb ReBAC. Call `search` first to inspect signatures.",
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
    input: executeInputSchema,
  }),
] as const;

export const CODE_MODE_MCP_TOOLS: readonly Tool[] = CODE_MODE_TOOL_DEFS.map(
  (d) => d.descriptor,
);

function formatZodError(error: z.ZodError): string {
  return (
    error.issues
      .map((i) =>
        i.path.length ? `${i.path.join(".")}: ${i.message}` : i.message,
      )
      .join("; ") || "Invalid arguments"
  );
}

function filterEndpoints(
  all: readonly CodeModeEndpointEntry[],
  domain?: string,
  query?: string,
): CodeModeEndpointEntry[] {
  const domainFilter = domain?.trim().toLowerCase() || null;
  const needle = query?.trim().toLowerCase() || null;
  return all.filter((e) => {
    if (domainFilter && e.domain.toLowerCase() !== domainFilter) return false;
    if (!needle) return true;
    const hay = [
      e.domain,
      e.domainTitle,
      e.domainDescription,
      e.id,
      e.path,
      e.title,
      e.summary,
      ...e.params.flatMap((p) => [p.name, p.description]),
    ]
      .join(" ")
      .toLowerCase();
    return hay.includes(needle);
  });
}

function renderApiSdkDts(
  origin: string,
  endpoints: readonly CodeModeEndpointEntry[],
): string {
  const lines: string[] = [
    `// Code Mode REST SDK for ${origin}`,
    "declare const api: {",
    `  /** Call any public GET endpoint on ${origin} and return parsed JSON (or text/metadata). */`,
    "  get(path: string, query?: Record<string, string | number | boolean>): Promise<any>;",
    "  /** Inspect available public REST endpoints at runtime. */",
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

function filterOrbTargetsForQuery(
  targets: readonly OrbEvalTarget[],
  query?: string,
): OrbEvalTarget[] {
  const needle = query?.trim().toLowerCase() || null;
  if (!needle) return [...targets];
  return targets
    .map((t) => {
      const orbMatch = `${t.key} ${t.label}`.toLowerCase().includes(needle);
      if (orbMatch) return t;
      const ops = t.manifest.operations.filter((op) =>
        `${op.name} ${op.description} ${op.group ?? ""}`
          .toLowerCase()
          .includes(needle),
      );
      if (ops.length === 0) return null;
      return {
        ...t,
        manifest: { ...t.manifest, operations: ops },
      };
    })
    .filter((t): t is OrbEvalTarget => t !== null);
}

async function readBoundedText(
  res: Response,
  maxBytes: number,
): Promise<string> {
  const contentLength = res.headers.get("Content-Length");
  if (contentLength !== null) {
    const declared = Number(contentLength);
    if (Number.isFinite(declared) && declared > maxBytes) {
      await res.body?.cancel().catch(() => {});
      throw Host.fail(
        "ResponseTooLarge",
        `API response exceeds ${maxBytes} byte limit.`,
      );
    }
  }
  if (!res.body) {
    const text = await res.text();
    if (new TextEncoder().encode(text).byteLength > maxBytes) {
      throw Host.fail(
        "ResponseTooLarge",
        `API response exceeds ${maxBytes} byte limit.`,
      );
    }
    return text;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw Host.fail(
          "ResponseTooLarge",
          `API response exceeds ${maxBytes} byte limit.`,
        );
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}

async function fetchPublicGetValue(
  origin: string,
  dispatchGet: (request: Request) => Promise<Response>,
  rawPath: string,
  query?: Record<string, unknown>,
  forwardedHeaders?: Readonly<Record<string, string>>,
  signal?: AbortSignal,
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
    target = new URL(trimmed, origin);
  } catch {
    throw Host.fail("InvalidPath", `Invalid path: ${trimmed}`);
  }
  if (target.origin !== origin) {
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

  let res: Response;
  try {
    res = await dispatchGet(
      new Request(target.href, {
        method: "GET",
        headers: {
          ...forwardedHeaders,
          "User-Agent": MCP_INTERNAL_UA,
          Accept: "application/json",
        },
        ...(signal ? { signal } : {}),
      }),
    );
  } catch (err) {
    if (
      signal?.aborted ||
      (err instanceof Error &&
        (err.name === "TimeoutError" || err.name === "AbortError"))
    ) {
      throw Host.fail(
        "Timeout",
        `Timeout: api.get('${decodedPathname}') exceeded the remaining execution deadline.`,
        ["Narrow the query or split work into smaller execute calls."],
      );
    }
    throw err;
  }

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

  let text: string;
  try {
    text = await readBoundedText(res, MAX_API_RESPONSE_BYTES);
  } catch (err) {
    if (
      signal?.aborted ||
      (err instanceof Error &&
        (err.name === "TimeoutError" || err.name === "AbortError"))
    ) {
      throw Host.fail(
        "Timeout",
        `Timeout: api.get('${decodedPathname}') exceeded the remaining execution deadline while reading response.`,
        ["Narrow the query or split work into smaller execute calls."],
      );
    }
    throw err;
  }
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

export interface SingletonOrbLike {
  describe?(): OrbManifest;
  describeOrb?(): Promise<OrbManifest>;
  invoke?(
    op: string,
    input: unknown,
    principal: OrbInvokePrincipal | null,
  ): Promise<unknown>;
  invokeOrb?(
    op: string,
    input: unknown,
    principal: OrbInvokePrincipal | null,
  ): Promise<unknown>;
}

/**
 * Wraps any singleton Orb DO stub or in-memory store as a Code Mode
 * `OrbEvalTarget`, automatically restricting public callers to `readOnly` ops
 * and forwarding the caller's DID principal for Orb ReBAC enforcement.
 */
export async function buildSingletonOrbEvalTarget(
  meta: {
    readonly key: string;
    readonly nodeId: string;
    readonly label: string;
  },
  client: SingletonOrbLike,
  auth: McpAuthContext,
): Promise<OrbEvalTarget | null> {
  let rawManifest: OrbManifest | null = null;
  if (typeof client.describeOrb === "function") {
    rawManifest = await client.describeOrb();
  } else if (typeof client.describe === "function") {
    rawManifest = client.describe();
  }
  if (!rawManifest) return null;

  const principal: OrbInvokePrincipal | null =
    auth.mode === "public"
      ? null
      : {
          did: auth.did,
          handle: auth.handle,
          channel: "mcp",
        };

  const manifest: OrbManifest =
    auth.mode === "public"
      ? (() => {
          const publicReadOps = rawManifest.operations.filter(
            (op) => op.readOnly && op.public === true,
          );
          return {
            ...rawManifest,
            operations:
              publicReadOps.length > 0
                ? publicReadOps
                : rawManifest.operations.filter((op) => op.readOnly),
          };
        })()
      : rawManifest;

  return {
    key: meta.key,
    nodeId: meta.nodeId,
    label: meta.label,
    instancing: "singleton",
    defaultInstance: "default",
    instances: ["default"],
    manifest,
    async invoke(_instance, op, input) {
      if (typeof client.invokeOrb === "function") {
        return await client.invokeOrb(op, input, principal);
      }
      if (typeof client.invoke === "function") {
        return await client.invoke(op, input, principal);
      }
      throw new Error(`Orb "${meta.key}" does not expose invoke/invokeOrb`);
    },
  };
}

export interface CodeModeMcpOptions {
  readonly serverName: string;
  readonly origin: string;
  readonly catalogSeed: unknown;
  readonly stabilityNote?: string;
  readonly sourceRepo?: string;
  readonly endpoints?: readonly CodeModeEndpointEntry[];
  readonly dispatchGet?: (request: Request) => Promise<Response>;
  /**
   * Optional OAuth/Bearer auth resolver. Any failure or unauthenticated result
   * falls back gracefully to `{ mode: "public" }`.
   */
  readonly resolveAuth?: (request: Request) => Promise<McpAuthContext>;
  /** Loads Orb eval targets accessible to this caller (public, user, or operator). */
  readonly loadOrbTargets?: (
    auth: McpAuthContext,
    filterOrbs?: string[],
  ) => Promise<readonly OrbEvalTarget[]>;
  readonly onTelemetry?: (event: McpTelemetryEvent) => void;
}

export function createCodeModeMcpHandler(opts: CodeModeMcpOptions) {
  const version = computeMcpCatalogVersion(opts.catalogSeed);
  const allEndpoints = opts.endpoints ?? [];
  const allDomains = [...new Set(allEndpoints.map((e) => e.domain))];

  function buildHandlerForAuth(
    auth: McpAuthContext,
    forwardedHeaders: Readonly<Record<string, string>>,
  ) {
    const isAuthed = auth.mode !== "public";
    return createNativeHandler(
      () => {
        const server = new Server(
          { name: opts.serverName, version },
          { capabilities: { tools: {} } },
        );
        server.setRequestHandler("tools/list", () => ({
          tools: [...CODE_MODE_MCP_TOOLS],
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

              const matchedEndpoints =
                allEndpoints.length > 0
                  ? filterEndpoints(
                      allEndpoints,
                      parsed.data.domain,
                      parsed.data.query,
                    )
                  : [];

              const rawTargets = opts.loadOrbTargets
                ? await opts.loadOrbTargets(auth, parsed.data.orbs)
                : [];
              const matchedTargets = filterOrbTargetsForQuery(
                rawTargets,
                parsed.data.query,
              );

              const dtsParts: string[] = [];
              if (matchedEndpoints.length > 0 && opts.dispatchGet) {
                dtsParts.push(renderApiSdkDts(opts.origin, matchedEndpoints));
              }
              if (matchedTargets.length > 0) {
                dtsParts.push(renderOrbsDts(matchedTargets));
              }

              return mcpJsonResult({
                version,
                auth_mode: auth.mode,
                ...(opts.sourceRepo ? { source_repo: opts.sourceRepo } : {}),
                ...(opts.stabilityNote
                  ? { stability_note: opts.stabilityNote }
                  : {}),
                ...(allDomains.length > 0 ? { domains: allDomains } : {}),
                orbs: matchedTargets.map((t) => ({
                  key: t.key,
                  label: t.label,
                  operations: t.manifest.operations.map((op) => ({
                    name: op.name,
                    readOnly: op.readOnly,
                    description: op.description,
                  })),
                })),
                ...(allEndpoints.length > 0
                  ? {
                      count: matchedEndpoints.length,
                      endpoints: matchedEndpoints.map(
                        ({
                          responseType: _rt,
                          domainTitle: _dt,
                          domainDescription: _dd,
                          ...rest
                        }) => rest,
                      ),
                    }
                  : {}),
                types: dtsParts.join("\n\n"),
              });
            }

            if (message.params.name === "execute") {
              const parsed = executeInputSchema.safeParse(rawArgs);
              if (!parsed.success) {
                return mcpErrorResult(formatZodError(parsed.error), {
                  requestId,
                });
              }

              const requestedTimeout = parsed.data.timeoutMs ?? 8_000;
              const maxTimeout = isAuthed
                ? AUTHED_MAX_TIMEOUT_MS
                : PUBLIC_MAX_TIMEOUT_MS;
              const effectiveTimeoutMs = Math.max(
                100,
                Math.min(requestedTimeout, maxTimeout),
              );
              const maxTotalCalls = isAuthed
                ? AUTHED_MAX_TOTAL_CALLS
                : PUBLIC_MAX_TOTAL_CALLS;
              const hasApi = Boolean(
                opts.dispatchGet && allEndpoints.length > 0,
              );
              const budget = createEvalBudget({
                maxCalls: maxTotalCalls,
                timeoutMs: effectiveTimeoutMs,
                scopeLabel: hasApi ? "orbs + api.get" : "orbs",
              });

              const extraGlobals: Record<string, unknown> = {};
              if (opts.dispatchGet && allEndpoints.length > 0) {
                const dispatch = opts.dispatchGet;
                extraGlobals.api = {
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
                      budget.consumeCall("api");
                      const signal = budget.createAbortSignal();
                      return await fetchPublicGetValue(
                        opts.origin,
                        dispatch,
                        path,
                        query && typeof query === "object"
                          ? (query as Record<string, unknown>)
                          : undefined,
                        forwardedHeaders,
                        signal,
                      );
                    },
                    { type: "async" },
                  ),
                  endpoints: Host.fn(
                    (args) => {
                      const domain =
                        typeof args[0] === "string" ? args[0] : undefined;
                      return filterEndpoints(allEndpoints, domain).map((e) => ({
                        domain: e.domain,
                        path: e.path,
                        title: e.title,
                        summary: e.summary,
                      }));
                    },
                    { type: "sync" },
                  ),
                };
              }

              const orbTargets = opts.loadOrbTargets
                ? await opts.loadOrbTargets(auth)
                : [];

              let result: Awaited<ReturnType<typeof evalOrbsScript>>;
              try {
                result = await evalOrbsScript(parsed.data.code, orbTargets, {
                  allowWrite: isAuthed && parsed.data.allowWrite === true,
                  input: parsed.data.input,
                  timeoutMs: effectiveTimeoutMs,
                  maxOutputBytes: isAuthed
                    ? AUTHED_MAX_OUTPUT_BYTES
                    : PUBLIC_MAX_OUTPUT_BYTES,
                  budget,
                  ...(Object.keys(extraGlobals).length > 0
                    ? { extraGlobals }
                    : {}),
                });
              } finally {
                budget.abort();
              }

              return mcpJsonResult(
                {
                  ...result,
                  request_id: requestId,
                  stats: {
                    ...result.stats,
                    apiCalls: budget.apiCalls,
                    totalCalls: budget.totalCalls,
                    maxTotalCalls: budget.maxCalls,
                    authMode: auth.mode,
                  },
                },
                !result.ok,
              );
            }

            return mcpErrorResult(`Unknown tool: ${message.params.name}`, {
              requestId,
              extra: {
                available_tools: CODE_MODE_MCP_TOOLS.map((t) => t.name),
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
      {
        maxRequestBytes: 256 * 1024,
        onTelemetry: opts.onTelemetry,
      },
    );
  }

  return {
    version,
    async fetch(request: Request): Promise<Response> {
      let auth: McpAuthContext = { mode: "public" };
      if (opts.resolveAuth) {
        try {
          auth = await opts.resolveAuth(request);
        } catch {
          auth = { mode: "public" };
        }
      }
      const forwardedHeaders: Record<string, string> = {};
      const cfIp = request.headers.get("CF-Connecting-IP")?.trim();
      if (cfIp) forwardedHeaders["CF-Connecting-IP"] = cfIp;
      const xff = request.headers.get("X-Forwarded-For")?.trim();
      if (xff) forwardedHeaders["X-Forwarded-For"] = xff;
      const handler = buildHandlerForAuth(auth, forwardedHeaders);
      return handler.fetch(request);
    },
  };
}
