import type { StandardSchemaV1 } from "@standard-schema/spec";
import type { Sink } from "./watch.ts";

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonObject | JsonArray;
export interface JsonObject {
  [key: string]: JsonValue;
}
export type JsonArray = JsonValue[];

export type OrbRole = "viewer" | "editor" | "owner";

const ROLE_RANK: Record<OrbRole, number> = {
  viewer: 1,
  editor: 2,
  owner: 3,
};

export function hasRole(actual: OrbRole, required: OrbRole): boolean {
  return ROLE_RANK[actual] >= ROLE_RANK[required];
}

export type OrbErrorCode =
  | "invalid_input"
  | "unauthenticated"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "precondition_failed"
  | "payload_too_large"
  | "locked_column"
  | "unknown_operation"
  | "unavailable"
  | "internal";

const STATUS_TO_CODE: Readonly<Record<number, OrbErrorCode>> = {
  400: "invalid_input",
  401: "unauthenticated",
  403: "forbidden",
  404: "not_found",
  409: "conflict",
  412: "precondition_failed",
  413: "payload_too_large",
  422: "invalid_input",
  503: "unavailable",
};

const CODE_TO_STATUS: Readonly<Record<OrbErrorCode, number>> = {
  invalid_input: 400,
  unauthenticated: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  precondition_failed: 412,
  payload_too_large: 413,
  locked_column: 400,
  unknown_operation: 404,
  unavailable: 503,
  internal: 500,
};

export class OrbError extends Error {
  readonly code: OrbErrorCode;
  readonly status: number;
  readonly issues?: readonly StandardSchemaV1.Issue[];

  constructor(
    code: OrbErrorCode,
    message: string,
    options?: {
      readonly status?: number;
      readonly issues?: readonly StandardSchemaV1.Issue[];
    },
  ) {
    super(message);
    this.name = "OrbError";
    this.code = code;
    this.status = options?.status ?? CODE_TO_STATUS[code];
    if (options?.issues) {
      this.issues = options.issues;
    }
  }

  static codeForStatus(status: number): OrbErrorCode {
    return STATUS_TO_CODE[status] ?? (status >= 400 && status < 500 ? "invalid_input" : "internal");
  }

  /**
   * Reconstructs an `OrbError` from local throws AND cross-isolate `workerd`
   * Durable Object RPC errors (where JS Error prototypes are stripped).
   */
  static from(err: unknown): OrbError | null {
    if (err instanceof OrbError) return err;
    if (!err || typeof err !== "object") return null;
    const rec = err as {
      name?: unknown;
      message?: unknown;
      code?: unknown;
      status?: unknown;
      issues?: unknown;
    };
    const msg = typeof rec.message === "string" ? rec.message : "";
    if (
      typeof rec.status === "number" &&
      rec.status >= 400 &&
      rec.status <= 599
    ) {
      const code: OrbErrorCode =
        typeof rec.code === "string" && rec.code in CODE_TO_STATUS
          ? (rec.code as OrbErrorCode)
          : OrbError.codeForStatus(rec.status);
      return new OrbError(code, msg || "Request failed", {
        status: rec.status,
        issues: Array.isArray(rec.issues)
          ? (rec.issues as StandardSchemaV1.Issue[])
          : undefined,
      });
    }
    const name = typeof rec.name === "string" ? rec.name : "";
    if (
      name === "OrbAuthError" ||
      msg.includes("OrbAuthError") ||
      msg.startsWith("Forbidden:") ||
      msg.startsWith("Authentication required") ||
      msg.startsWith("Unauthorized")
    ) {
      const isUnauth =
        msg.startsWith("Authentication required") ||
        msg.startsWith("Unauthorized");
      return new OrbAuthError(msg || "Forbidden", isUnauth ? 401 : 403);
    }
    if (name === "OrbValidationError" || msg.includes("OrbValidationError")) {
      return new OrbError("invalid_input", msg || "Invalid input", {
        status: 400,
      });
    }
    if (
      name === "OrbLockedColumnError" ||
      msg.includes("Cannot overwrite locked column")
    ) {
      return new OrbError("locked_column", msg || "Locked column", {
        status: 400,
      });
    }
    if (
      name === "OrbUnknownOperationError" ||
      msg.startsWith("Unknown operation:")
    ) {
      return new OrbError("unknown_operation", msg || "Unknown operation", {
        status: 404,
      });
    }
    return null;
  }
}

export class OrbAuthError extends OrbError {
  constructor(message: string, status: 401 | 403 = 403) {
    super(status === 401 ? "unauthenticated" : "forbidden", message, {
      status,
    });
    this.name = "OrbAuthError";
  }
}

export class OrbValidationError extends OrbError {
  declare readonly issues: readonly StandardSchemaV1.Issue[];

  constructor(issues: readonly StandardSchemaV1.Issue[]) {
    const summary = issues
      .map((issue) => {
        const path = issue.path
          ?.map((seg) =>
            typeof seg === "object" && seg !== null ? seg.key : seg,
          )
          .join(".");
        return path ? `${path}: ${issue.message}` : issue.message;
      })
      .join("; ");
    super("invalid_input", summary || "Invalid input", {
      status: 400,
      issues,
    });
    this.name = "OrbValidationError";
  }
}

/**
 * Pure, zero-allocation ASCII validator for ATProto / W3C DIDs (`did:<method>:<id>`).
 * 100% `workerd`-safe (zero `eval` / `new Function`).
 */
export function isValidOrbDid(value: string): boolean {
  if (!value.startsWith("did:")) return false;
  const secondColon = value.indexOf(":", 4);
  if (secondColon <= 4 || secondColon >= value.length - 1) return false;
  for (let i = 4; i < secondColon; i += 1) {
    const c = value.charCodeAt(i);
    const isLower = c >= 0x61 && c <= 0x7a;
    const isDigit = c >= 0x30 && c <= 0x39;
    if (!isLower && !isDigit) return false;
  }
  for (let i = secondColon + 1; i < value.length; i += 1) {
    const c = value.charCodeAt(i);
    const isLower = c >= 0x61 && c <= 0x7a;
    const isUpper = c >= 0x41 && c <= 0x5a;
    const isDigit = c >= 0x30 && c <= 0x39;
    const isSymbol =
      c === 0x2e || c === 0x5f || c === 0x3a || c === 0x25 || c === 0x2d;
    if (!isLower && !isUpper && !isDigit && !isSymbol) return false;
  }
  return true;
}

/**
 * Normalizes a principal across all Orbit transports by trimming string DIDs
 * (`principal` string, `principal.did`, `principal.actorDid`) while preserving
 * prototypes and extra fields (`readOnly`, `role`, `isOperator`, `toString`, etc.).
 */
export function normalizeOrbPrincipal<TPrincipal>(
  principal: TPrincipal,
): TPrincipal {
  if (typeof principal === "string") {
    const trimmed = principal.trim();
    return (trimmed === principal ? principal : trimmed) as TPrincipal;
  }
  if (principal && typeof principal === "object") {
    const record = principal as Record<string, unknown>;
    let changed = false;
    let nextDid = record.did;
    let nextActorDid = record.actorDid;
    if (typeof record.did === "string") {
      const trimmed = record.did.trim();
      if (trimmed !== record.did) {
        nextDid = trimmed;
        changed = true;
      }
    }
    if (typeof record.actorDid === "string") {
      const trimmed = record.actorDid.trim();
      if (trimmed !== record.actorDid) {
        nextActorDid = trimmed;
        changed = true;
      }
    }
    if (!changed) return principal;
    const clone = Object.assign(
      Object.create(Object.getPrototypeOf(record)),
      record,
    ) as Record<string, unknown>;
    if (typeof record.did === "string") clone.did = nextDid;
    if (typeof record.actorDid === "string") clone.actorDid = nextActorDid;
    return clone as TPrincipal;
  }
  return principal;
}

/**
 * Extracts a trimmed, non-empty actor DID from a principal, or `null` if anonymous.
 */
export function extractNormalizedActorDid(principal: unknown): string | null {
  if (typeof principal === "string") {
    const trimmed = principal.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (principal && typeof principal === "object") {
    const record = principal as Record<string, unknown>;
    if (typeof record.did === "string") {
      const trimmed = record.did.trim();
      return trimmed.length > 0 ? trimmed : null;
    }
    if (typeof record.actorDid === "string") {
      const trimmed = record.actorDid.trim();
      return trimmed.length > 0 ? trimmed : null;
    }
  }
  return null;
}

export interface OrbEphemeralEntry<TEphemeral extends JsonValue = JsonValue> {
  id: string;
  label: string;
  payload: TEphemeral;
  at: number;
}

export type OrbBinarySink = (
  channel: string,
  payload: Uint8Array,
) => Promise<void> | void;

/**
 * Cap'n Web RPC contract exposed by every Orbit Orb WebSocket session.
 */
export interface OrbSessionApi {
  watchView(
    viewName: string,
    watchId: string,
    after: number | null,
    sink: Sink<unknown>,
  ): Promise<void>;
  unwatchView(viewName: string, watchId: string): void;
  watchEphemeral(
    watchId: string,
    after: number | null,
    sink: Sink<OrbEphemeralEntry>,
  ): Promise<void>;
  unwatchEphemeral(watchId: string): void;
  setEphemeral(payload: JsonValue): Promise<void>;
  call(method: string, arg?: unknown): Promise<unknown>;
  attachBinary(sink: OrbBinarySink): void;
  sendBinary(channel: string, payload: Uint8Array): Promise<void>;
}
