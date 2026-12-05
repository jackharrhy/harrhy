import {
  createMcpHandler,
  Server,
  specTypeSchemas,
  type CallToolResult,
  type Tool,
  type ToolAnnotations,
} from "@modelcontextprotocol/server";
import type {
  StandardJSONSchemaV1,
  StandardSchemaV1,
} from "@standard-schema/spec";
import { z } from "zod";
import type { OrbRuntime } from "./orb.ts";
import { readRequestBody } from "./request-body.ts";

export { Server, specTypeSchemas } from "@modelcontextprotocol/server";
export type {
  CallToolResult,
  Tool,
  ToolAnnotations,
} from "@modelcontextprotocol/server";

export const MCP_READ_ONLY_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: true,
  idempotentHint: true,
  openWorldHint: false,
};

/** Optional PostHog-style `$mcp_intent` field for agent quality telemetry. */
export const mcpIntentField = z
  .string()
  .optional()
  .describe(
    "Optional brief note on what the user is trying to accomplish (improves tool quality telemetry).",
  );

export interface McpTelemetryEvent {
  readonly method: string;
  readonly tool?: string;
  readonly intent?: string;
  readonly argsKeys?: readonly string[];
  readonly sessionId?: string;
  readonly clientName?: string;
  readonly clientVersion?: string;
  readonly protocolVersion?: string;
  readonly durationMs: number;
  readonly status: number;
  readonly responseBytes: number;
  readonly resultCount?: number;
  readonly isError: boolean;
  readonly errorKind?: string;
}

/**
 * Formats a `McpTelemetryEvent` into flat OTLP wide-event fields ready for
 * `currentLog()?.set(...)`.
 */
export function buildMcpLogFields(
  event: McpTelemetryEvent,
  options: { siteId?: string; operation?: string } = {},
): Record<string, string | number | boolean> {
  const eventKind =
    event.method === "tools/call"
      ? "mcp.tool_call"
      : event.method === "tools/list"
        ? "mcp.tools_list"
        : event.method === "initialize"
          ? "mcp.initialize"
          : "mcp.request";
  return {
    "event.kind": eventKind,
    ...(options.siteId ? { "site.id": options.siteId } : {}),
    operation: options.operation ?? "orb.mcp",
    "mcp.method": event.method,
    ...(event.tool ? { "mcp.tool": event.tool } : {}),
    ...(event.intent ? { "mcp.intent": event.intent } : {}),
    ...(event.argsKeys && event.argsKeys.length > 0
      ? { "mcp.args_keys": event.argsKeys.join(",") }
      : {}),
    ...(event.sessionId ? { "mcp.session_id": event.sessionId } : {}),
    ...(event.clientName ? { "mcp.client": event.clientName } : {}),
    ...(event.clientVersion
      ? { "mcp.client_version": event.clientVersion }
      : {}),
    ...(event.protocolVersion
      ? { "mcp.protocol_version": event.protocolVersion }
      : {}),
    "mcp.duration_ms": event.durationMs,
    "mcp.response_bytes": event.responseBytes,
    ...(event.resultCount !== undefined
      ? { "mcp.result_count": event.resultCount }
      : {}),
    "mcp.is_error": event.isError,
    ...(event.errorKind ? { "mcp.error_kind": event.errorKind } : {}),
  };
}

/** Strips `null`, `undefined`, empty strings, and empty arrays for lean MCP payloads. */
export function compactMcpRecord(
  obj: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === null || v === undefined || v === "") continue;
    if (Array.isArray(v) && v.length === 0) continue;
    out[k] = v;
  }
  return out;
}

/** Standard compact JSON + `structuredContent` MCP tool response. */
export function mcpJsonResult(
  payload: Record<string, unknown>,
  isError = false,
): CallToolResult {
  return {
    ...(isError ? { isError: true } : {}),
    content: [{ type: "text", text: JSON.stringify(payload) }],
    structuredContent: payload,
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function extractResultCount(
  payload: Record<string, unknown>,
): number | undefined {
  if (typeof payload.count === "number" && Number.isFinite(payload.count)) {
    return payload.count;
  }
  if (typeof payload.total === "number" && Number.isFinite(payload.total)) {
    return payload.total;
  }
  if (Array.isArray(payload.items)) {
    return payload.items.length;
  }
  return undefined;
}

function inspectMcpJsonResponse(rawJson: string): {
  isError: boolean;
  errorKind?: string;
  resultCount?: number;
} {
  try {
    const parsed = asRecord(JSON.parse(rawJson));
    if (!parsed) return { isError: false };
    const rpcErr = asRecord(parsed.error);
    if (rpcErr) {
      return {
        isError: true,
        errorKind:
          typeof rpcErr.code === "number"
            ? `jsonrpc_${rpcErr.code}`
            : "jsonrpc_error",
      };
    }
    const result = asRecord(parsed.result);
    if (!result) return { isError: false };
    const isError = result.isError === true;
    const structured = asRecord(result.structuredContent);
    if (structured) {
      return {
        isError,
        ...(isError ? { errorKind: "tool_error" } : {}),
        resultCount: extractResultCount(structured),
      };
    }
    if (Array.isArray(result.content)) {
      const firstText = result.content.find(
        (c) =>
          asRecord(c)?.type === "text" && typeof asRecord(c)?.text === "string",
      );
      const text = asRecord(firstText)?.text;
      if (typeof text === "string") {
        try {
          const inner = asRecord(JSON.parse(text));
          if (inner) {
            return {
              isError,
              ...(isError ? { errorKind: "tool_error" } : {}),
              resultCount: extractResultCount(inner),
            };
          }
        } catch {
          // Plain-text tool output
        }
      }
    }
    if (Array.isArray(result.tools)) {
      return { isError, resultCount: result.tools.length };
    }
    return {
      isError,
      ...(isError ? { errorKind: "tool_error" } : {}),
    };
  } catch {
    return { isError: false };
  }
}

/** SDK-owned modern and stateless legacy transport, with bounded HTTP input and PostHog-style telemetry. */
export function createNativeHandler(
  factory: Parameters<typeof createMcpHandler>[0],
  options: {
    maxRequestBytes: number;
    requestTimeoutMs?: number;
    onTelemetry?: (event: McpTelemetryEvent) => void;
  },
) {
  const handler = createMcpHandler(factory, {
    legacy: "stateless",
    maxRequestBodySize: options.maxRequestBytes,
  });
  return {
    async fetch(request: Request): Promise<Response> {
      const startMs = Date.now();
      let parsedBody: unknown;
      if (request.method === "POST") {
        const body = await readRequestBody(request, {
          maxBytes: options.maxRequestBytes,
          timeoutMs: options.requestTimeoutMs ?? 10_000,
        });
        if (!body.ok) {
          return new Response(
            body.error === "too_large"
              ? "Request body too large"
              : "Invalid request body",
            {
              status: body.error === "too_large" ? 413 : 400,
              headers: { "Cache-Control": "no-store" },
            },
          );
        }
        try {
          parsedBody = JSON.parse(new TextDecoder().decode(body.bytes));
        } catch {
          // Let the SDK produce its normal malformed-JSON response.
        }
        if (Array.isArray(parsedBody)) {
          return new Response("Batch requests are not supported", {
            status: 400,
            headers: { "Cache-Control": "no-store" },
          });
        }
        request = new Request(request, {
          method: "POST",
          body: new Uint8Array(body.bytes),
        });
      }
      const response = await handler.fetch(request, { parsedBody });
      response.headers.set("Cache-Control", "no-store");

      if (options.onTelemetry && request.method === "POST") {
        const rpc = asRecord(parsedBody);
        const method = typeof rpc?.method === "string" ? rpc.method : "unknown";
        const params = asRecord(rpc?.params);
        const tool =
          method === "tools/call" && typeof params?.name === "string"
            ? params.name
            : undefined;
        const args = asRecord(params?.arguments);
        const argsKeys = args ? Object.keys(args).toSorted() : undefined;
        const intent =
          typeof args?.intent === "string" && args.intent.trim()
            ? args.intent.trim().slice(0, 240)
            : undefined;
        const clientInfo = asRecord(params?.clientInfo);
        const clientName =
          typeof clientInfo?.name === "string"
            ? clientInfo.name.slice(0, 120)
            : request.headers.get("User-Agent")?.slice(0, 120) || undefined;
        const clientVersion =
          typeof clientInfo?.version === "string"
            ? clientInfo.version.slice(0, 60)
            : undefined;
        const protocolVersion =
          typeof params?.protocolVersion === "string"
            ? params.protocolVersion
            : request.headers.get("MCP-Protocol-Version") || undefined;
        const sessionId =
          response.headers.get("Mcp-Session-Id") ||
          request.headers.get("Mcp-Session-Id") ||
          undefined;

        const contentType = response.headers.get("Content-Type") ?? "";
        let responseBytes = 0;
        let inspected: {
          isError: boolean;
          errorKind?: string;
          resultCount?: number;
        } = { isError: response.status >= 400 };
        let finalResponse = response;

        if (
          contentType.includes("application/json") ||
          contentType.includes("text/event-stream")
        ) {
          const text = await response.text();
          responseBytes = new TextEncoder().encode(text).byteLength;
          let jsonPayload = text;
          if (contentType.includes("text/event-stream")) {
            const dataLines = text
              .split(/\r?\n/)
              .filter((line) => line.startsWith("data:"))
              .map((line) => line.slice(5).trim())
              .filter(Boolean);
            jsonPayload = dataLines[dataLines.length - 1] ?? "";
          }
          inspected = jsonPayload
            ? inspectMcpJsonResponse(jsonPayload)
            : { isError: response.status >= 400 };
          if (response.status >= 400) {
            inspected = {
              ...inspected,
              isError: true,
              errorKind: inspected.errorKind ?? `http_${response.status}`,
            };
          }
          finalResponse = new Response(text, {
            status: response.status,
            statusText: response.statusText,
            headers: response.headers,
          });
        } else {
          const cl = Number(response.headers.get("Content-Length") ?? "0");
          if (Number.isFinite(cl) && cl > 0) responseBytes = cl;
        }

        try {
          options.onTelemetry({
            method,
            tool,
            intent,
            argsKeys,
            sessionId,
            clientName,
            clientVersion,
            protocolVersion,
            durationMs: Math.max(0, Date.now() - startMs),
            status: finalResponse.status,
            responseBytes,
            resultCount: inspected.resultCount,
            isError: inspected.isError,
            errorKind: inspected.errorKind,
          });
        } catch {
          // Never fail an MCP call due to telemetry hook issues
        }
        return finalResponse;
      }

      return response;
    },
  };
}

export type ToolSchema<Input = unknown, Output = Input> = StandardSchemaV1<
  Input,
  Output
> &
  StandardJSONSchemaV1<Input, Output>;

type OutputSchema = ToolSchema<
  Record<string, unknown>,
  Record<string, unknown>
>;
type ToolResult<Output extends OutputSchema | undefined> =
  Output extends OutputSchema
    ?
        | (CallToolResult & {
            isError?: false;
            structuredContent: StandardSchemaV1.InferInput<Output>;
          })
        | (CallToolResult & { isError: true })
    : CallToolResult;

export interface ToolDefinition<
  Input extends ToolSchema,
  Output extends OutputSchema | undefined = undefined,
> {
  readonly input: Input;
  readonly output: Output;
  readonly descriptor: Tool;
}

/** Declare the same schema used for discovery and typed handler input. */
export function defineTool<
  Input extends ToolSchema,
  Output extends OutputSchema | undefined = undefined,
>(
  definition: Omit<Tool, "inputSchema" | "outputSchema"> & {
    name: Tool["name"];
    input: Input;
    output?: Output;
  },
): ToolDefinition<Input, Output> {
  const { input, output, ...metadata } = definition;
  const { $schema: _inputDialect, ...inputSchema } = input[
    "~standard"
  ].jsonSchema.input({ target: "draft-2020-12" });
  const describedOutput = output?.["~standard"].jsonSchema.output({
    target: "draft-2020-12",
  });
  const outputSchema =
    describedOutput &&
    Object.fromEntries(
      Object.entries(describedOutput).filter(([key]) => key !== "$schema"),
    );
  const descriptor = specTypeSchemas.Tool["~standard"].validate({
    ...metadata,
    inputSchema,
    ...(outputSchema ? { outputSchema } : {}),
  });
  if (descriptor.issues) throw new Error("Invalid MCP tool descriptor");
  return { input, output: output as Output, descriptor: descriptor.value };
}

/** Bind authorized app state in the closure; transport and error policy stay with the app. */
export function bindTool<
  Input extends ToolSchema,
  Output extends OutputSchema | undefined,
>(
  definition: ToolDefinition<Input, Output>,
  handler: (
    input: StandardSchemaV1.InferOutput<Input>,
  ) => ToolResult<Output> | Promise<ToolResult<Output>>,
  options: {
    invalidInput: (issues: readonly StandardSchemaV1.Issue[]) => CallToolResult;
    invalidOutput: (
      issues: readonly StandardSchemaV1.Issue[],
    ) => CallToolResult;
  },
) {
  return async (input: unknown): Promise<CallToolResult> => {
    const parsed = await definition.input["~standard"].validate(input);
    if (parsed.issues) return options.invalidInput(parsed.issues);
    const result = await handler(parsed.value);
    if (!definition.output || result.isError) return result;
    const output = await definition.output["~standard"].validate(
      result.structuredContent,
    );
    if (output.issues) return options.invalidOutput(output.issues);
    return { ...result, structuredContent: output.value };
  };
}

function isJsonSchemaCapable(
  schema: unknown,
): schema is ToolSchema<unknown, unknown> {
  const std = (schema as { "~standard"?: Record<string, unknown> } | null)?.[
    "~standard"
  ];
  return Boolean(
    std &&
    typeof std.validate === "function" &&
    std.jsonSchema &&
    typeof (std.jsonSchema as Record<string, unknown>).input === "function",
  );
}

/**
 * Projects an `OrbRuntime`'s `queries` (and optionally selected `methods`) directly
 * onto a standard `@modelcontextprotocol/server` HTTP handler with Firegoat AX defaults
 * (`readOnlyHint`, optional `intent`, compact JSON) and PostHog-style `onTelemetry`.
 */
export function createOrbMcpHandler<TPrincipal, TEnv = unknown>(
  runtime: OrbRuntime<any, any, any, TPrincipal, any, TEnv, any>,
  options: {
    name?: string;
    version?: string;
    principal:
      | TPrincipal
      | ((request: Request) => TPrincipal | Promise<TPrincipal>);
    env?: TEnv;
    includeMethods?: readonly string[];
    maxRequestBytes?: number;
    onTelemetry?: (event: McpTelemetryEvent) => void;
  },
) {
  const queryEntries = Object.entries(runtime.orb.queries ?? {}) as Array<
    [string, { input?: unknown; description?: string }]
  >;
  const methodAllow = new Set(options.includeMethods ?? []);
  const methodEntries = (
    Object.entries(runtime.orb.methods ?? {}) as Array<
      [string, { input?: unknown; description?: string }]
    >
  ).filter(([name]) => methodAllow.has(name));

  const tools: Tool[] = [];
  for (const [name, def] of queryEntries) {
    if (!isJsonSchemaCapable(def.input)) continue;
    const { $schema: _s, ...rawInputSchema } = def.input[
      "~standard"
    ].jsonSchema.input({ target: "draft-2020-12" });
    const props = {
      ...(rawInputSchema.properties as Record<string, unknown> | undefined),
      intent: {
        type: "string",
        description:
          "Optional brief note on what the user is trying to accomplish (improves tool quality telemetry).",
      },
    };
    const validated = specTypeSchemas.Tool["~standard"].validate({
      name,
      description: def.description ?? `Query ${name} on ${runtime.orb.id}`,
      annotations: MCP_READ_ONLY_ANNOTATIONS,
      inputSchema: { ...rawInputSchema, properties: props },
    });
    if (!validated.issues) tools.push(validated.value);
  }
  for (const [name, def] of methodEntries) {
    if (!def.input || !isJsonSchemaCapable(def.input)) continue;
    const { $schema: _s, ...rawInputSchema } = def.input[
      "~standard"
    ].jsonSchema.input({ target: "draft-2020-12" });
    const props = {
      ...(rawInputSchema.properties as Record<string, unknown> | undefined),
      intent: {
        type: "string",
        description:
          "Optional brief note on what the user is trying to accomplish (improves tool quality telemetry).",
      },
    };
    const validated = specTypeSchemas.Tool["~standard"].validate({
      name,
      description: def.description ?? `Invoke ${name} on ${runtime.orb.id}`,
      inputSchema: { ...rawInputSchema, properties: props },
    });
    if (!validated.issues) tools.push(validated.value);
  }

  return {
    async fetch(request: Request): Promise<Response> {
      const resolvedPrincipal =
        typeof options.principal === "function"
          ? await (
              options.principal as (
                req: Request,
              ) => TPrincipal | Promise<TPrincipal>
            )(request)
          : options.principal;

      const native = createNativeHandler(
        () => {
          const server = new Server(
            {
              name: options.name ?? runtime.orb.id,
              version: options.version ?? "1.0.0",
            },
            { capabilities: { tools: {} } },
          );
          server.setRequestHandler("tools/list", () => ({ tools }));
          server.setRequestHandler("tools/call", async (message) => {
            const toolName = message.params.name;
            const rawArgs = (message.params.arguments ?? {}) as Record<
              string,
              unknown
            >;
            const { intent: _intent, ...args } = rawArgs;
            try {
              if (runtime.orb.queries && toolName in runtime.orb.queries) {
                const res = await runtime.callQuery(
                  resolvedPrincipal,
                  toolName,
                  args,
                  options.env,
                );
                const payload =
                  res && typeof res === "object" && !Array.isArray(res)
                    ? (res as Record<string, unknown>)
                    : Array.isArray(res)
                      ? { items: res, count: res.length }
                      : { result: res };
                return mcpJsonResult(payload);
              }
              if (
                methodAllow.has(toolName) &&
                toolName in runtime.orb.methods
              ) {
                const res = await runtime.callMethod(
                  resolvedPrincipal,
                  toolName,
                  args,
                  options.env,
                );
                const payload =
                  res && typeof res === "object" && !Array.isArray(res)
                    ? (res as Record<string, unknown>)
                    : { result: res };
                return mcpJsonResult(payload);
              }
              return mcpJsonResult(
                {
                  error: `Unknown tool: ${toolName}`,
                  available_tools: tools.map((t) => t.name),
                },
                true,
              );
            } catch (err) {
              return mcpJsonResult(
                {
                  error: err instanceof Error ? err.message : String(err),
                },
                true,
              );
            }
          });
          return server;
        },
        {
          maxRequestBytes: options.maxRequestBytes ?? 256 * 1024,
          onTelemetry: options.onTelemetry,
        },
      );
      return native.fetch(request);
    },
  };
}
