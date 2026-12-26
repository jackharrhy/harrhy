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

export class OrbAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OrbAuthError";
  }
}

export class OrbValidationError extends Error {
  readonly issues: readonly StandardSchemaV1.Issue[];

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
    super(summary || "Invalid input");
    this.name = "OrbValidationError";
    this.issues = issues;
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
