import {
  createNativeHandler,
  MCP_READ_ONLY_ANNOTATIONS,
  mcpJsonResult,
  Server,
  type Tool,
} from "@harrhy/orbit/mcp";
import { evalOrbsScript, renderOrbsDts } from "@harrhy/orbit/eval";
import type { HubContext } from "../context.ts";
import { resolveOperatorFromBearer } from "./operator.ts";
import { buildHubOrbEvalTargets } from "./orbs-rpc.ts";

const ORBS_MCP_TOOLS: readonly Tool[] = [
  {
    name: "orb_types",
    title: "Inspect Orb TypeScript declarations",
    description:
      "Return generated TypeScript `.d.ts` declarations for the `orbs` global available in `orb_eval`. Pass `orbs` to filter to specific orb names and keep output compact.",
    inputSchema: {
      type: "object",
      properties: {
        orbs: {
          type: "array",
          items: { type: "string" },
          description:
            "Optional list of orb names to include (e.g. ['artbin', 'cameras']). Omit for all Hub Orbs.",
        },
      },
      additionalProperties: false,
    },
    annotations: MCP_READ_ONLY_ANNOTATIONS,
  },
  {
    name: "orb_eval",
    title: "Run sandboxed JS/TS against Hub Orbs",
    description:
      "Execute a confined Psychoscript JavaScript / erasable TypeScript program against live Hub Orbs in a single round-trip. Read-only by default; set `allowWrite: true` to invoke mutating operations. Call `orb_types` first to inspect available orbs and input shapes.",
    inputSchema: {
      type: "object",
      required: ["code"],
      properties: {
        code: {
          type: "string",
          description:
            "JavaScript or erasable TypeScript snippet with access to `orbs` and `input`. Use `return <value>` to return JSON.",
        },
        allowWrite: {
          type: "boolean",
          description:
            "Allow mutating Orb operations (`readOnly: false`). Defaults to false.",
        },
        input: {
          description: "Optional JSON value bound as top-level `input`.",
        },
        timeoutMs: {
          type: "number",
          description: "Wall-clock timeout in ms (100..30000, default 10000).",
        },
      },
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
];

/**
 * Operator-only Code Mode MCP endpoint on `auth.harrhy.xyz/mcp`.
 * Exposes `orb_types` + `orb_eval` backed by the same Psychoscript engine
 * used by `harrhy eval`.
 */
export async function handleOrbsMcp(
  request: Request,
  hub: HubContext,
): Promise<Response> {
  const auth = await resolveOperatorFromBearer(request, hub);
  if (auth.status === "unauthenticated") {
    return Response.json(
      { error: "operator bearer token required" },
      { status: 401 },
    );
  }
  if (auth.status === "forbidden") {
    return Response.json(
      { error: "operator access required" },
      { status: 403 },
    );
  }

  const principal = {
    did: auth.session.did,
    handle: auth.session.handle,
    channel: "mcp" as const,
  };

  const handler = createNativeHandler(
    () => {
      const server = new Server(
        { name: "harrhy-orbs-code-mode", version: "1.0.0" },
        { capabilities: { tools: {} } },
      );

      server.setRequestHandler("tools/list", () => ({
        tools: [...ORBS_MCP_TOOLS],
      }));

      server.setRequestHandler("tools/call", async (req) => {
        const name = req.params.name;
        const args = (req.params.arguments ?? {}) as Record<string, unknown>;

        if (name === "orb_types") {
          const filterOrbs = Array.isArray(args.orbs)
            ? args.orbs.filter((v): v is string => typeof v === "string")
            : undefined;
          const targets = await buildHubOrbEvalTargets(
            hub,
            principal,
            filterOrbs,
          );
          const dts = renderOrbsDts(targets);
          return {
            content: [{ type: "text", text: dts }],
            structuredContent: { types: dts, orbCount: targets.length },
          };
        }

        if (name === "orb_eval") {
          if (typeof args.code !== "string" || !args.code.trim()) {
            return mcpJsonResult(
              { ok: false, error: "code must be a non-empty string" },
              true,
            );
          }
          const targets = await buildHubOrbEvalTargets(hub, principal);
          const result = await evalOrbsScript(args.code, targets, {
            allowWrite: args.allowWrite === true,
            input: args.input,
            timeoutMs:
              typeof args.timeoutMs === "number" ? args.timeoutMs : undefined,
          });
          return mcpJsonResult(
            result as unknown as Record<string, unknown>,
            !result.ok,
          );
        }

        return mcpJsonResult(
          { ok: false, error: `Unknown tool: ${name}` },
          true,
        );
      });

      return server;
    },
    { maxRequestBytes: 256 * 1024 },
  );

  return handler.fetch(request);
}
