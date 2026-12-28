import { unsealSession } from "@harrhy/atproto";
import { currentLog } from "@harrhy/logger";
import { jsonResponse } from "@harrhy/orbit/http";
import {
  buildMcpLogFields,
  type McpTelemetryEvent,
  type Tool,
} from "@harrhy/orbit/mcp";
import {
  buildSingletonOrbEvalTarget,
  CODE_MODE_MCP_TOOLS,
  createCodeModeMcpHandler,
  type McpAuthContext,
} from "../../shared/codemode-mcp.ts";
import {
  checkRateLimit,
  clientRateLimitKey,
  rateLimitHeaders,
} from "../../shared/rate-limit.ts";
import {
  HARBOUR_PUBLIC_ORIGIN,
  type HarbourActions,
  type HarbourAuthDeps,
  type HarbourClient,
  type HarbourRouterOptions,
} from "./types.ts";

export const HARBOUR_MCP_AUTH_TOOL_NAMES = new Set<string>();
export const HARBOUR_MCP_TOOLS: readonly Tool[] = CODE_MODE_MCP_TOOLS;

function recordMcpTelemetryToLog(event: McpTelemetryEvent): void {
  currentLog()?.set(
    buildMcpLogFields(event, {
      siteId: "siliconharbour",
      operation: "harbour.mcp",
    }),
  );
}

async function resolveHarbourMcpAuth(
  request: Request,
  auth?: HarbourAuthDeps,
): Promise<McpAuthContext> {
  if (!auth) return { mode: "public" };
  try {
    const rawAuth = request.headers.get("Authorization");
    if (rawAuth === null || !/^Bearer\s+/i.test(rawAuth)) {
      return { mode: "public" };
    }
    const token = rawAuth.replace(/^Bearer\s+/i, "").trim();
    if (!token) return { mode: "public" };
    const encoded = encodeURIComponent(token);
    const synth = new Request(request.url, {
      headers: {
        Cookie: `__Host-harrhy_session=${encoded}; harrhy_session=${encoded}`,
      },
    });
    const bearerSession = await auth.getSession(synth).catch(() => null);
    if (bearerSession?.did) {
      return {
        mode: "user",
        did: bearerSession.did,
        handle: bearerSession.handle,
      };
    }
    const secret = auth.getSessionSecret()?.trim();
    if (secret) {
      const unsealed = await unsealSession(token, secret).catch(() => null);
      if (unsealed?.did) {
        return {
          mode: "user",
          did: unsealed.did,
          handle: unsealed.handle,
        };
      }
    }
    return { mode: "public" };
  } catch {
    return { mode: "public" };
  }
}

export function createMcpActions(
  client: HarbourClient,
  auth?: HarbourAuthDeps,
  options?: HarbourRouterOptions,
): Pick<HarbourActions, "mcp" | "oauthProtectedResource"> {
  const mcpHandler = createCodeModeMcpHandler({
    serverName: "siliconharbour",
    origin: HARBOUR_PUBLIC_ORIGIN,
    catalogSeed: {
      server: "siliconharbour",
      orb: "harbour",
      tools: ["search", "execute"],
    },
    sourceRepo: "https://github.com/jackharrhy/harrhy",
    resolveAuth: (request) => resolveHarbourMcpAuth(request, auth),
    loadOrbTargets: async (authCtx, filterOrbs) => {
      if (
        filterOrbs &&
        filterOrbs.length > 0 &&
        !filterOrbs.includes("harbour")
      ) {
        return [];
      }
      const target = await buildSingletonOrbEvalTarget(
        {
          key: "harbour",
          nodeId: "do:HarbourOrbObject",
          label: "Silicon Harbour",
        },
        client,
        authCtx,
      );
      return target ? [target] : [];
    },
    onTelemetry(event) {
      recordMcpTelemetryToLog(event);
      options?.onMcpTelemetry?.(event);
    },
  });

  return {
    async mcp({ request }) {
      if (request.method === "POST") {
        const limit = checkRateLimit(
          clientRateLimitKey(request, "harbour-mcp"),
          60,
          60_000,
        );
        if (!limit.allowed) {
          const res = jsonResponse(
            {
              error: {
                code: "RateLimited",
                message: `Rate limit exceeded (${limit.limit} requests/min). Retry after ${limit.retryAfterSec}s.`,
              },
            },
            429,
            "no-store",
          );
          const headers = new Headers(res.headers);
          for (const [k, v] of Object.entries(rateLimitHeaders(limit))) {
            headers.set(k, v);
          }
          return new Response(res.body, { status: 429, headers });
        }
        const res = await mcpHandler.fetch(request);
        const headers = new Headers(res.headers);
        for (const [k, v] of Object.entries(rateLimitHeaders(limit))) {
          headers.set(k, v);
        }
        return new Response(res.body, {
          status: res.status,
          statusText: res.statusText,
          headers,
        });
      }
      return mcpHandler.fetch(request);
    },
    oauthProtectedResource({ url }) {
      const origin = url.origin || HARBOUR_PUBLIC_ORIGIN;
      const authOrigin = auth
        ? auth.getAuthOrigin(url)
        : "https://auth.harrhy.xyz";
      return jsonResponse(
        {
          resource: `${origin}/mcp`,
          authorization_servers: [authOrigin],
          bearer_methods_supported: ["header"],
          resource_documentation: `${origin}/api`,
        },
        200,
        "public, max-age=3600",
      );
    },
  };
}
