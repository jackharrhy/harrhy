import type { JsonObject, JsonValue } from "./delta.ts";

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

export type UnitVisibility = "private" | "publishable";

export interface PrivateUnitContext<
  TState extends JsonObject,
  TEphemeral extends JsonValue = JsonValue,
> {
  readonly spaceId: string;
  readonly principal: Principal;
  readonly state: Readonly<TState>;
  readonly rev: number;
  /** Strictly absent on private units so private workspaces can never leak to the public PDS. */
  readonly pds?: undefined;
  require(role: SpaceRole): void;
  tx(mutate: (draft: TState) => void): number;
  emitEphemeral(payload: TEphemeral): void;
}

export interface PublishableUnitContext<
  TState extends JsonObject,
  TEphemeral extends JsonValue = JsonValue,
> {
  readonly spaceId: string;
  readonly principal: Principal;
  readonly state: Readonly<TState>;
  readonly rev: number;
  /** Only granted to explicitly `visibility: "publishable"` units. */
  readonly pds: PdsBridge;
  require(role: SpaceRole): void;
  tx(mutate: (draft: TState) => void): number;
  emitEphemeral(payload: TEphemeral): void;
}

export type UnitContext<
  TState extends JsonObject,
  TEphemeral extends JsonValue = JsonValue,
  TVisibility extends UnitVisibility = "private",
> = TVisibility extends "publishable"
  ? PublishableUnitContext<TState, TEphemeral>
  : PrivateUnitContext<TState, TEphemeral>;

export type UnitMethod<
  TState extends JsonObject,
  TEphemeral extends JsonValue,
  TVisibility extends UnitVisibility = "private",
  TArg = unknown,
  TResult = unknown,
> = (
  ctx: UnitContext<TState, TEphemeral, TVisibility>,
  arg: TArg,
) => TResult | Promise<TResult>;

export interface UnitDefinition<
  TState extends JsonObject = JsonObject,
  TEphemeral extends JsonValue = JsonValue,
  TVisibility extends UnitVisibility = UnitVisibility,
  TMethods extends Record<
    string,
    UnitMethod<TState, TEphemeral, TVisibility, any, any>
  > = Record<string, UnitMethod<TState, TEphemeral, TVisibility, any, any>>,
> {
  readonly nsid: string;
  readonly visibility: TVisibility;
  readonly initialState: () => TState;
  readonly methods: TMethods;
}

/**
 * Declares an Orbit unit. Defaults to `visibility: "private"` (no PDS write
 * capability is ever exposed to the unit). Only units explicitly opting into
 * `visibility: "publishable"` receive a `ctx.pds` handle.
 */
export function defineUnit<
  TState extends JsonObject,
  TEphemeral extends JsonValue = JsonObject,
  TVisibility extends UnitVisibility = "private",
  TMethods extends Record<
    string,
    UnitMethod<TState, TEphemeral, TVisibility, any, any>
  > = Record<string, UnitMethod<TState, TEphemeral, TVisibility, any, any>>,
>(spec: {
  nsid: string;
  visibility?: TVisibility;
  initialState: () => TState;
  methods: TMethods;
}): UnitDefinition<TState, TEphemeral, TVisibility, TMethods> {
  return Object.freeze({
    nsid: spec.nsid,
    visibility: (spec.visibility ?? "private") as TVisibility,
    initialState: spec.initialState,
    methods: spec.methods,
  });
}
