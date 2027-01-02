import type { StandardJSONSchemaV1 } from "@standard-schema/spec";
import type { OrbAuthorizeFn } from "./orb.ts";
export {
  newHttpBatchRpcResponse,
  newHttpBatchRpcSession,
  RpcTarget,
  type RpcStub,
} from "capnweb";

export interface OrbOperationDescriptor {
  readonly name: string;
  readonly kind: "query" | "method" | "operation";
  readonly readOnly: boolean;
  readonly public?: boolean;
  readonly description: string;
  readonly group?: string;
  readonly inputSchema: Record<string, unknown>;
}

export interface OrbManifest {
  readonly id: string;
  readonly operations: readonly OrbOperationDescriptor[];
}

export interface OrbInvokePrincipal {
  readonly did: string;
  readonly handle?: string;
  readonly channel?: "ui" | "mcp" | "cli" | "rpc";
}

/**
 * Standard operator-only `OrbRuntime` authorization guard: public queries and
 * views are open, while private queries and all mutating methods/operations
 * require `principal.did === operatorDid`.
 */
export function createOperatorAuthorize(
  operatorDid: string | null | undefined,
): OrbAuthorizeFn {
  const cleanOperator = operatorDid?.trim() || null;
  return (rawPrincipal, action) => {
    const principal = rawPrincipal as OrbInvokePrincipal | null;
    const actorDid = principal?.did?.trim() || null;
    const isOperator = Boolean(cleanOperator && actorDid === cleanOperator);
    if (action.kind === "query") return action.isPublic || isOperator;
    if (action.kind === "view" || action.kind === "connect") return true;
    return isOperator;
  };
}

import { OrbError } from "./types.ts";

export class OrbUnknownOperationError extends OrbError {
  readonly op: string;

  constructor(op: string) {
    super("unknown_operation", `Unknown operation: ${op}`, { status: 404 });
    this.name = "OrbUnknownOperationError";
    this.op = op;
  }
}

function isStandardJsonSchema(
  schema: unknown,
): schema is StandardJSONSchemaV1<unknown, unknown> {
  const std = (schema as { "~standard"?: Record<string, unknown> } | null)?.[
    "~standard"
  ];
  return Boolean(
    std &&
    typeof std === "object" &&
    std.jsonSchema &&
    typeof (std.jsonSchema as Record<string, unknown>).input === "function",
  );
}

/**
 * Extracts a Draft 2020-12 JSON Schema (without `$schema`) from a Standard Schema
 * (`~standard.jsonSchema.input`), falling back to an empty object schema when
 * unavailable.
 */
export function extractInputJsonSchema(
  schema: unknown,
): Record<string, unknown> {
  if (isStandardJsonSchema(schema)) {
    try {
      const raw = schema["~standard"].jsonSchema.input({
        target: "draft-2020-12",
      });
      if (raw && typeof raw === "object" && !Array.isArray(raw)) {
        const { $schema: _dialect, ...rest } = raw as Record<string, unknown>;
        return rest;
      }
    } catch {
      // Fall through to default object schema when unrepresentable
    }
  }
  return { type: "object", properties: {} };
}
