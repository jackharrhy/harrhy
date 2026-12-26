import type { StandardJSONSchemaV1 } from "@standard-schema/spec";
export { newHttpBatchRpcResponse, RpcTarget } from "capnweb";

export interface OrbOperationDescriptor {
  readonly name: string;
  readonly kind: "query" | "method" | "operation";
  readonly readOnly: boolean;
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

export class OrbUnknownOperationError extends Error {
  readonly op: string;

  constructor(op: string) {
    super(`Unknown operation: ${op}`);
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
