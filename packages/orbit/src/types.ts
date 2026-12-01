export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonObject | JsonArray;
export interface JsonObject {
  [key: string]: JsonValue;
}
export type JsonArray = JsonValue[];

export type SpaceRole = "viewer" | "editor" | "owner";

const ROLE_RANK: Record<SpaceRole, number> = {
  viewer: 1,
  editor: 2,
  owner: 3,
};

export function hasRole(actual: SpaceRole, required: SpaceRole): boolean {
  return ROLE_RANK[actual] >= ROLE_RANK[required];
}

export interface Principal {
  did: string;
  handle: string;
  role: SpaceRole;
}

export interface PdsRecordResult {
  uri: string;
  cid: string;
  rkey: string;
}

export interface PdsBridge {
  putRecord(
    collection: string,
    record: JsonObject,
    rkey?: string,
  ): Promise<PdsRecordResult>;
  listRecords(
    collection: string,
    did?: string,
  ): Promise<Array<{ uri: string; cid: string; value: JsonObject }>>;
  uploadBlob(
    bytes: Uint8Array,
    mimeType: string,
  ): Promise<{ cid: string; mimeType: string; size: number }>;
}

export interface SpaceMember {
  did: string;
  handle: string;
  role: SpaceRole;
  joinedAt: number;
}

export interface SpaceInvite {
  code: string;
  role: SpaceRole;
  createdBy: string;
  createdAt: number;
  maxUses: number;
  uses: number;
}

export interface SpaceMeta {
  id: string;
  title: string;
  unitNsid: string;
  createdAt: number;
  ownerDid: string;
}

export class OrbitAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OrbitAuthError";
  }
}
