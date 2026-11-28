import { createNativeHandler, Server, specTypeSchemas } from "@harrhy/mcp";
import { z } from "zod";
import {
  mcpAuthorizationScopes,
  mcpResourceUrl,
  requireMcpAdmin,
} from "./mcp-auth.ts";
import { mcpOperationsByName, mcpToolDescriptions } from "./mcp-operations.ts";
import {
  resolveMcpAuthConfig,
  resolvePublicOrigin,
  ServiceHttpError,
  webError,
} from "./service-http.ts";

const catalog = specTypeSchemas.ListToolsResult["~standard"].validate({
  tools: mcpToolDescriptions,
});
if (catalog.issues) throw new Error("Invalid Worldview MCP catalog");
const toolsResult = catalog.value;

export async function handleMcpRoute(
  request: Request,
  env: Env,
): Promise<Response | null> {
  const { pathname } = new URL(request.url);
  const method = request.method;

  if (
    method === "GET" &&
    pathname === "/.well-known/oauth-protected-resource/mcp"
  ) {
    const config = resolveMcpAuthConfig(request, env);
    if (!config) {
      return webError(503, "Worldview MCP is not configured");
    }
    return new Response(
      JSON.stringify({
        resource: mcpResourceUrl(config),
        authorization_servers: [config.issuer],
        bearer_methods_supported: ["header"],
        scopes_supported: mcpAuthorizationScopes(config),
      }),
      {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "public, max-age=300",
        },
      },
    );
  }

  if (pathname !== "/mcp") return null;

  if (method === "GET") {
    return webError(
      405,
      "MCP SSE streams are not offered",
      new Headers({ Allow: "POST" }),
    );
  }

  if (method !== "POST") {
    return webError(405, "Method not allowed");
  }

  const config = resolveMcpAuthConfig(request, env);
  if (!config) {
    return webError(503, "Worldview MCP is not configured");
  }
  const publicOrigin = resolvePublicOrigin(request, env);
  const origin = request.headers.get("origin");
  if (
    (origin && origin !== publicOrigin) ||
    publicOrigin !== config.publicUrl
  ) {
    return webError(403, "Worldview MCP origin is not allowed");
  }

  const service = env.MAPS_SERVICE.getByName("main");
  let user;
  try {
    user = await requireMcpAdmin(
      request.headers.get("authorization") ?? undefined,
      config,
      service,
    );
  } catch (error) {
    if (!(error instanceof ServiceHttpError)) throw error;
    const headers = new Headers();
    if (error.status === 401) {
      headers.set(
        "WWW-Authenticate",
        `Bearer resource_metadata="${config.publicUrl}/.well-known/oauth-protected-resource/mcp", scope="${mcpAuthorizationScopes(config).join(" ")}"`,
      );
    }
    return webError(error.status, error.message, headers);
  }

  const handler = createNativeHandler(
    () => {
      const server = new Server(
        { name: "tea-maps", version: "0.1.0" },
        { capabilities: { tools: { listChanged: false } } },
      );
      server.setRequestHandler("tools/list", () => toolsResult);
      server.setRequestHandler("tools/call", async (message) => {
        const name = message.params.name;
        const tool = mcpOperationsByName.get(name);
        if (!tool) {
          return {
            content: [{ type: "text", text: `Unknown tool: ${name}` }],
            isError: true,
          };
        }
        try {
          const value = await tool.execute(
            { env, service, publicOrigin: config.publicUrl },
            user,
            message.params.arguments ?? {},
          );
          if (!value || typeof value !== "object" || Array.isArray(value)) {
            throw new Error("Invalid Worldview MCP result");
          }
          return server.projectCallToolResult(
            {
              content: [{ type: "text", text: JSON.stringify(value, null, 2) }],
              structuredContent: value as Record<string, unknown>,
            },
            undefined,
          );
        } catch (error) {
          const expected =
            error instanceof ServiceHttpError || error instanceof z.ZodError;
          if (!expected) console.error("Worldview MCP tool failed", error);
          return {
            content: [
              {
                type: "text",
                text: expected ? error.message : "Tool failed",
              },
            ],
            isError: true,
          };
        }
      });
      return server;
    },
    { maxRequestBytes: 3 * 1024 * 1024 },
  );
  return handler.fetch(request);
}
