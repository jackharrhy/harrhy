import type { OrbEvalTarget } from "@harrhy/orbit/eval";
import { API_ORIGIN } from "../brand.ts";
import {
  createCodeModeMcpHandler,
  type CodeModeEndpointEntry,
  type CodeModeMcpResponse,
  type McpAuthContext,
} from "../shared/codemode-mcp.ts";
import { PUBLIC_API_GROUPS } from "./docs.ts";
import type { TypedResponse } from "./http-cache.ts";

export type { McpAuthContext };

const PUBLIC_API_CODE_MODE_ENDPOINTS: readonly CodeModeEndpointEntry[] =
  PUBLIC_API_GROUPS.filter((g) => g.id !== "mcp").flatMap((g) =>
    g.endpoints
      .filter((e): e is typeof e & { method: "GET" } => e.method === "GET")
      .map((e) => ({
        domain: g.id,
        domainTitle: g.title,
        domainDescription: g.description,
        sourcePath: g.sourcePath,
        id: e.id,
        method: "GET" as const,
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
        responseType: e.responseType,
      })),
  );

export interface PublicApiMcpOptions {
  readonly dispatchGet: (request: Request) => Promise<Response>;
  /**
   * Optional OAuth/Bearer auth resolver. Any failure or unauthenticated result
   * falls back gracefully to `{ mode: "public" }`.
   */
  readonly resolveAuth?: (request: Request) => Promise<McpAuthContext>;
  /** Loads Orb eval targets accessible to the caller (public, user, or operator). */
  readonly loadOrbTargets?: (
    auth: McpAuthContext,
    filterOrbs?: string[],
  ) => Promise<readonly OrbEvalTarget[]>;
}

export function createPublicApiMcpHandler(opts: PublicApiMcpOptions) {
  const handler = createCodeModeMcpHandler({
    serverName: "api-harrhy-xyz",
    origin: API_ORIGIN,
    catalogSeed: PUBLIC_API_CODE_MODE_ENDPOINTS.map((e) => [
      e.method,
      e.path,
      e.responseType,
    ]),
    sourceRepo: "https://github.com/jackharrhy/harrhy",
    stabilityNote:
      "Do not rely on this API shape; assume it will change without notice. For anything important, copy the implementation from the repo.",
    endpoints: PUBLIC_API_CODE_MODE_ENDPOINTS,
    dispatchGet: opts.dispatchGet,
    resolveAuth: opts.resolveAuth,
    loadOrbTargets: opts.loadOrbTargets,
  });

  return {
    fetch(request: Request): Promise<TypedResponse<CodeModeMcpResponse>> {
      return handler.fetch(request) as Promise<
        TypedResponse<CodeModeMcpResponse>
      >;
    },
  };
}
