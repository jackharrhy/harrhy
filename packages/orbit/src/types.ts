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
