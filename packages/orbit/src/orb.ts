import type { StandardSchemaV1 } from "@standard-schema/spec";
import {
  newWebSocketRpcSession,
  RpcTarget,
  type RpcSessionOptions,
  type RpcStub,
} from "capnweb";
import type { DrizzleSqliteDODatabase } from "drizzle-orm/durable-sqlite";
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { channel } from "./channel.ts";
import {
  computeCombinedDdlHash,
  createOrbDrizzle,
  resolveOrbSqlStorage,
  syncDrizzleSchema,
  type DurableSqlStorage,
  type OrbStorageInput,
} from "./do-sqlite.ts";
import {
  applyOrbOperationInputValidation,
  compileOrbOperations,
  OrbLockedColumnError,
  type OrbOperationAuditEvent,
  type OrbOperationHook,
  type OrbOperationSpec,
} from "./orb-ops.ts";
import {
  createRebacStore,
  orbitRebacSchema,
  type RebacModel,
  type RebacStore,
} from "./rebac.ts";
import {
  extractInputJsonSchema,
  OrbUnknownOperationError,
  type OrbInvokePrincipal,
  type OrbManifest,
  type OrbOperationDescriptor,
} from "./rpc.ts";
import {
  extractNormalizedActorDid,
  normalizeOrbPrincipal,
  OrbAuthError,
  OrbError,
  OrbValidationError,
  type JsonValue,
  type OrbBinarySink,
  type OrbEphemeralEntry,
  type OrbSessionApi,
} from "./types.ts";
import type { Frame, Sink } from "./watch.ts";

export type OrbSchema = Record<string, unknown>;
export type OrbDatabase<TSchema extends OrbSchema = OrbSchema> =
  DrizzleSqliteDODatabase<TSchema>;

export interface OrbMigration<TSchema extends OrbSchema = OrbSchema> {
  readonly id: string;
  readonly name?: string;
  up(db: OrbDatabase<TSchema>): Promise<void> | void;
}

const orbitRevisions = sqliteTable("_orbit_revisions", {
  name: text("name").primaryKey(),
  rev: integer("rev").notNull(),
});

const orbitMigrations = sqliteTable("_orbit_migrations", {
  id: text("id").primaryKey(),
  name: text("name").notNull().default(""),
  appliedAt: integer("applied_at").notNull(),
});

const internalSchema = { orbitRevisions, orbitMigrations };

export type OrbViewsMap<TSchema extends OrbSchema = any> = Record<
  string,
  (db: OrbDatabase<TSchema>) => unknown
>;

export type OrbViewResult<
  TViews extends OrbViewsMap,
  K extends Extract<keyof TViews, string>,
> = Awaited<ReturnType<TViews[K]>>;

export type OrbInputSchema<
  TInput = unknown,
  TOutput = TInput,
> = StandardSchemaV1<TInput, TOutput>;

type InferSchemaOutput<TSchema extends OrbInputSchema<any, any>> =
  StandardSchemaV1.InferOutput<TSchema>;

export { OrbValidationError };

export async function validateOrbInput<TOutput>(
  schema: OrbInputSchema<any, TOutput>,
  raw: unknown,
): Promise<TOutput> {
  const result = await schema["~standard"].validate(raw);
  if (result.issues) {
    throw new OrbValidationError(result.issues);
  }
  return result.value;
}

export type OrbRpcEnvelope<T = unknown> =
  | { readonly ok: true; readonly status: 200; readonly result: T }
  | {
      readonly ok: false;
      readonly status: number;
      readonly error: string;
      readonly code?: string;
    };

export async function runOrbRpcEnvelope<T>(
  fn: () => Promise<T>,
): Promise<OrbRpcEnvelope<T>> {
  try {
    const result = await fn();
    return { ok: true, status: 200, result };
  } catch (err) {
    const orbErr = OrbError.from(err);
    if (orbErr) {
      return {
        ok: false,
        status: orbErr.status,
        error: orbErr.message,
        code: orbErr.code,
      };
    }
    const message = err instanceof Error ? err.message : String(err);
    if (message.startsWith("Unknown ")) {
      return { ok: false, status: 404, error: message };
    }
    return {
      ok: false,
      status: 500,
      error: "Internal error",
      code: "internal_error",
    };
  }
}

export type OrbViewsOutput<
  TOrb extends OrbDefinition<any, any, any, any, any>,
> = {
  [K in Extract<keyof TOrb["views"], string>]: OrbViewResult<TOrb["views"], K>;
};

type UndefinedKeys<T> = {
  [K in keyof T]-?: undefined extends T[K] ? K : never;
}[keyof T];

type Optionalize<T> =
  T extends Record<string, unknown>
    ? { [K in Exclude<keyof T, UndefinedKeys<T>>]: T[K] } & {
        [K in UndefinedKeys<T>]?: T[K];
      } extends infer O
      ? { [K in keyof O]: O[K] }
      : never
    : T;

export type OrbMethodArg<TMethod> =
  TMethod extends OrbMethodDef<infer TInputSchema, any, any, any, any>
    ? Optionalize<InferSchemaOutput<TInputSchema>>
    : unknown;

export type OrbMethodResult<TMethod> =
  TMethod extends OrbMethodDef<any, infer TResult, any, any, any>
    ? Awaited<TResult>
    : unknown;

export type OrbMethodsContract<
  TOrb extends OrbDefinition<any, any, any, any, any>,
> = {
  [K in Extract<keyof TOrb["methods"], string>]: {
    arg: OrbMethodArg<TOrb["methods"][K]>;
    result: OrbMethodResult<TOrb["methods"][K]>;
  };
};

export interface OrbQueryContext<
  TPrincipal = unknown,
  TEnv = unknown,
  TSchema extends OrbSchema = any,
> {
  readonly db: OrbDatabase<TSchema>;
  readonly principal: TPrincipal;
  readonly env: TEnv;
  readonly rebac?: RebacStore;
}

export interface OrbQueryDef<
  TInputSchema extends OrbInputSchema<any, any> = OrbInputSchema<any, any>,
  TResult = unknown,
  TPrincipal = unknown,
  TEnv = unknown,
  TSchema extends OrbSchema = any,
> {
  /** Allow unauthenticated / anonymous callers (e.g. public directory & MCP reads). */
  public?: boolean;
  /** Human/agent-readable description used by MCP & API discovery. */
  description?: string;
  input: TInputSchema;
  run(
    ctx: OrbQueryContext<TPrincipal, TEnv, TSchema>,
    input: InferSchemaOutput<TInputSchema>,
  ): Promise<TResult> | TResult;
}

export type OrbQueriesMap<TSchema extends OrbSchema = any> = Record<
  string,
  OrbQueryDef<any, any, any, any, TSchema>
>;

export type OrbQueryArg<TQuery> =
  TQuery extends OrbQueryDef<infer TInputSchema, any, any, any>
    ? Optionalize<InferSchemaOutput<TInputSchema>>
    : unknown;

export type OrbQueryResult<TQuery> =
  TQuery extends OrbQueryDef<any, infer TResult, any, any>
    ? Awaited<TResult>
    : unknown;

export function orbQuery<
  TInputSchema extends OrbInputSchema<any, any>,
  TResult = unknown,
  TPrincipal = unknown,
  TEnv = unknown,
  TSchema extends OrbSchema = any,
>(
  input: TInputSchema,
  run: (
    ctx: OrbQueryContext<TPrincipal, TEnv, TSchema>,
    input: InferSchemaOutput<TInputSchema>,
  ) => Promise<TResult> | TResult,
  options?: { public?: boolean; description?: string },
): OrbQueryDef<TInputSchema, TResult, TPrincipal, TEnv, TSchema> {
  return {
    input,
    run,
    public: options?.public,
    description: options?.description,
  };
}

export function createOrbQuery<
  TPrincipal = unknown,
  TEnv = unknown,
  TSchema extends OrbSchema = any,
>() {
  return function typedOrbQuery<
    TInputSchema extends OrbInputSchema<any, any>,
    TResult = unknown,
  >(
    input: TInputSchema,
    run: (
      ctx: OrbQueryContext<TPrincipal, TEnv, TSchema>,
      input: InferSchemaOutput<TInputSchema>,
    ) => Promise<TResult> | TResult,
    options?: { public?: boolean; description?: string },
  ): OrbQueryDef<TInputSchema, TResult, TPrincipal, TEnv, TSchema> {
    return {
      input,
      run,
      public: options?.public,
      description: options?.description,
    };
  };
}

export interface OrbContext<
  TPrincipal = unknown,
  TViewName extends string = string,
  TEnv = unknown,
  TSchema extends OrbSchema = any,
> {
  readonly db: OrbDatabase<TSchema>;
  readonly principal: TPrincipal;
  readonly env: TEnv;
  readonly rebac?: RebacStore;
  invalidate(...viewNames: TViewName[]): void;
}

export interface OrbMethodDef<
  TInputSchema extends OrbInputSchema<any, any> = OrbInputSchema<any, any>,
  TResult = unknown,
  TPrincipal = unknown,
  TViewName extends string = string,
  TEnv = unknown,
  TSchema extends OrbSchema = any,
> {
  /** Allow unauthenticated / non-member callers (e.g. public form submissions). */
  public?: boolean;
  /** Human/agent-readable description used by MCP & API discovery. */
  description?: string;
  input?: TInputSchema;
  run(
    ctx: OrbContext<TPrincipal, TViewName, TEnv, TSchema>,
    input: InferSchemaOutput<TInputSchema>,
  ): Promise<TResult> | TResult;
}

export function orbMethod<
  TInputSchema extends OrbInputSchema<any, any>,
  TResult = unknown,
  TPrincipal = unknown,
  TViewName extends string = string,
  TEnv = unknown,
  TSchema extends OrbSchema = any,
>(
  input: TInputSchema,
  run: (
    ctx: OrbContext<TPrincipal, TViewName, TEnv, TSchema>,
    input: InferSchemaOutput<TInputSchema>,
  ) => Promise<TResult> | TResult,
  options?: { public?: boolean; description?: string },
): OrbMethodDef<TInputSchema, TResult, TPrincipal, TViewName, TEnv, TSchema> {
  return {
    input,
    run,
    public: options?.public,
    description: options?.description,
  };
}

/**
 * Creates a pre-typed `orbMethod` helper bound to an Orb's `TPrincipal`, `TViewName`,
 * `TEnv`, and `TSchema` so method handlers never need `ctx.principal as ...` or
 * `ctx.env as ...` casts.
 */
export function createOrbMethod<
  TPrincipal = unknown,
  TViewName extends string = string,
  TEnv = unknown,
  TSchema extends OrbSchema = any,
>() {
  return function typedOrbMethod<
    TInputSchema extends OrbInputSchema<any, any>,
    TResult = unknown,
  >(
    input: TInputSchema,
    run: (
      ctx: OrbContext<TPrincipal, TViewName, TEnv, TSchema>,
      input: InferSchemaOutput<TInputSchema>,
    ) => Promise<TResult> | TResult,
    options?: { public?: boolean; description?: string },
  ): OrbMethodDef<TInputSchema, TResult, TPrincipal, TViewName, TEnv, TSchema> {
    return {
      input,
      run,
      public: options?.public,
      description: options?.description,
    };
  };
}

export type OrbReadPolicy =
  | { readonly kind: "public" }
  | { readonly kind: "authenticated" }
  | { readonly kind: "operator" }
  | {
      readonly kind: "capability";
      readonly objectType: string;
      readonly relation: string;
      readonly objectId?: string;
    };

export interface OrbReadPolicyContext {
  readonly principal: unknown;
  readonly rebac?: RebacStore;
  readonly systemId?: string;
  readonly operatorDid?: string | null;
  readonly isOperator?: (principal: unknown, actorDid: string) => boolean;
  readonly resolveActorDid?: (principal: unknown) => string | null;
  readonly targetName?: string;
}

function resolveNormalizedReadActorDid(
  ctx: OrbReadPolicyContext,
): string | null {
  const normalized = normalizeOrbPrincipal(ctx.principal);
  if (ctx.resolveActorDid) {
    const raw = ctx.resolveActorDid(normalized);
    if (typeof raw !== "string") return null;
    const trimmed = raw.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  return extractNormalizedActorDid(normalized);
}

/**
 * Evaluates a Lean-verified `OrbReadPolicy` with strict fail-closed semantics:
 * - `public`: allows all callers
 * - `authenticated`: requires a non-empty trimmed DID
 * - `operator`: requires a non-empty trimmed DID matching operator identity
 * - `capability`: requires a non-empty trimmed DID holding `objectType:objectId#relation` in `rebac`
 */
export function evaluateReadPolicy(
  policy: OrbReadPolicy,
  ctx: OrbReadPolicyContext,
): boolean {
  switch (policy.kind) {
    case "public":
      return true;
    case "authenticated":
      return resolveNormalizedReadActorDid(ctx) !== null;
    case "operator": {
      const actorDid = resolveNormalizedReadActorDid(ctx);
      if (!actorDid) return false;
      const normalized = normalizeOrbPrincipal(ctx.principal);
      if (ctx.isOperator) {
        return ctx.isOperator(normalized, actorDid);
      }
      if (ctx.operatorDid !== undefined) {
        const cleanOp = ctx.operatorDid?.trim() || "";
        return cleanOp.length > 0 && actorDid === cleanOp;
      }
      return Boolean(
        normalized &&
        typeof normalized === "object" &&
        (normalized as { isOperator?: unknown }).isOperator === true,
      );
    }
    case "capability": {
      const actorDid = resolveNormalizedReadActorDid(ctx);
      if (!actorDid || !ctx.rebac) return false;
      const targetId = policy.objectId ?? ctx.systemId ?? "default";
      return (
        ctx.rebac.check(
          "did",
          actorDid,
          policy.relation,
          policy.objectType,
          targetId,
        ) ||
        (policy.objectType === "system" &&
          ctx.rebac.check("did", actorDid, "superadmin", "system", targetId))
      );
    }
    default:
      return false;
  }
}

/**
 * Enforces a declarative Lean `OrbReadPolicy`, throwing `OrbAuthError` when denied.
 */
export function enforceReadPolicy(
  policy: OrbReadPolicy,
  ctx: OrbReadPolicyContext,
): void {
  if (evaluateReadPolicy(policy, ctx)) return;
  const label = ctx.targetName ?? "read";
  const actorDid = resolveNormalizedReadActorDid(ctx);
  if (!actorDid) {
    throw new OrbAuthError(`Authentication required for '${label}'`);
  }
  if (policy.kind === "operator") {
    throw new OrbAuthError(
      `Forbidden: operator access required for '${label}'`,
    );
  }
  if (policy.kind === "capability") {
    const targetId = policy.objectId ?? ctx.systemId ?? "default";
    throw new OrbAuthError(
      `Forbidden: ${actorDid} lacks ${policy.relation} on ${policy.objectType}:${targetId} for '${label}'`,
    );
  }
  throw new OrbAuthError(`Unauthorized for '${label}'`);
}

export interface ReadPolicyAuthorizeOptions<TPrincipal = unknown> {
  readonly viewPolicies?: Readonly<Record<string, OrbReadPolicy>>;
  readonly queryPolicies?: Readonly<Record<string, OrbReadPolicy>>;
  readonly getRebac?: () => RebacStore | undefined;
  readonly systemId?: string;
  readonly operatorDid?: string | null;
  readonly isOperator?: (principal: TPrincipal, actorDid: string) => boolean;
  readonly resolveActorDid?: (principal: TPrincipal) => string | null;
  readonly ephemeralPolicy?: OrbReadPolicy;
  readonly binaryPolicy?: OrbReadPolicy;
}

/**
 * Builds an `OrbAuthorizeFn` driven by Lean-emitted `viewPolicies` / `queryPolicies`
 * with fail-closed defaults for undeclared views, ephemeral state, and binary channels.
 */
export function createReadPolicyAuthorize<TPrincipal = unknown>(
  options: ReadPolicyAuthorizeOptions<TPrincipal>,
): OrbAuthorizeFn<TPrincipal> {
  return (rawPrincipal, action) => {
    const principal = normalizeOrbPrincipal(rawPrincipal);
    if (action.kind === "connect") return true;
    const policyCtx: OrbReadPolicyContext = {
      principal,
      rebac: options.getRebac?.(),
      systemId: options.systemId,
      operatorDid: options.operatorDid,
      isOperator: options.isOperator as
        | ((p: unknown, did: string) => boolean)
        | undefined,
      resolveActorDid: options.resolveActorDid as
        | ((p: unknown) => string | null)
        | undefined,
    };
    if (action.kind === "view") {
      const policy =
        options.viewPolicies && Object.hasOwn(options.viewPolicies, action.name)
          ? options.viewPolicies[action.name]
          : undefined;
      return policy ? evaluateReadPolicy(policy, policyCtx) : false;
    }
    if (action.kind === "query") {
      if (options.queryPolicies) {
        const policy = Object.hasOwn(options.queryPolicies, action.name)
          ? options.queryPolicies[action.name]
          : undefined;
        return policy ? evaluateReadPolicy(policy, policyCtx) : false;
      }
      return (
        action.isPublic || resolveNormalizedReadActorDid(policyCtx) !== null
      );
    }
    if (action.kind === "method") {
      if (
        principal &&
        typeof principal === "object" &&
        (principal as { readOnly?: unknown }).readOnly === true
      ) {
        return false;
      }
      return (
        action.isPublic || resolveNormalizedReadActorDid(policyCtx) !== null
      );
    }
    if (action.kind === "ephemeral") {
      return options.ephemeralPolicy
        ? evaluateReadPolicy(options.ephemeralPolicy, policyCtx)
        : false;
    }
    if (action.kind === "binary") {
      return options.binaryPolicy
        ? evaluateReadPolicy(options.binaryPolicy, policyCtx)
        : false;
    }
    return false;
  };
}

export interface OrbDefinition<
  TSchema extends OrbSchema = OrbSchema,
  TViews extends OrbViewsMap<TSchema> = OrbViewsMap<TSchema>,
  TMethods extends Record<
    string,
    OrbMethodDef<any, any, any, Extract<keyof TViews, string>, any, TSchema>
  > = Record<
    string,
    OrbMethodDef<any, any, any, Extract<keyof TViews, string>, any, TSchema>
  >,
  TEphemeral extends JsonValue = JsonValue,
  TQueries extends OrbQueriesMap<TSchema> = OrbQueriesMap<TSchema>,
> {
  readonly id: string;
  readonly schema: TSchema;
  readonly migrations?: readonly OrbMigration<TSchema>[];
  readonly views: TViews;
  readonly queries?: TQueries;
  readonly methods: TMethods;
  readonly rebac?: RebacModel;
  readonly systemId?: string;
  readonly resolveActorDid?: (principal: any) => string | null;
  readonly viewPolicies?: Readonly<Record<string, OrbReadPolicy>>;
  readonly queryPolicies?: Readonly<Record<string, OrbReadPolicy>>;
  readonly operations?: Record<string, OrbOperationSpec>;
  readonly hooks?: Record<
    string,
    OrbOperationHook<any, Extract<keyof TViews, string>, any, TSchema>
  >;
  readonly onAudit?: (
    ctx: OrbContext<any, Extract<keyof TViews, string>, any, TSchema>,
    event: OrbOperationAuditEvent,
  ) => void;
  readonly _ephemeralBrand?: TEphemeral;
}

/**
 * Defines a schema-first `@harrhy/orbit` Orb backed by `drizzle-orm/durable-sqlite`
 * tables, automatic schema sync, optional typed data migrations, optional Lean-verified
 * Zanzibar ReBAC + declarative operations/hooks, Standard Schema (Zod v4) validated
 * queries & RPC methods, and Cap'n Web acknowledged view & ephemeral subscriptions.
 */
export function defineOrb<
  TSchema extends OrbSchema,
  TViews extends OrbViewsMap<TSchema>,
  TMethods extends Record<
    string,
    OrbMethodDef<any, any, any, Extract<keyof TViews, string>, any, TSchema>
  >,
  TEphemeral extends JsonValue = JsonValue,
  TQueries extends OrbQueriesMap<TSchema> = OrbQueriesMap<TSchema>,
>(
  def: Omit<
    OrbDefinition<TSchema, TViews, TMethods, TEphemeral, TQueries>,
    "_ephemeralBrand"
  >,
): OrbDefinition<TSchema, TViews, TMethods, TEphemeral, TQueries> {
  if (!def.operations) {
    return def;
  }
  const compiledMethods = compileOrbOperations(def.schema, def.methods, {
    rebac: def.rebac,
    systemId: def.systemId,
    resolveActorDid: def.resolveActorDid,
    operations: def.operations,
    hooks: def.hooks,
    onAudit: def.onAudit,
  });
  return {
    ...def,
    methods: compiledMethods,
  };
}

export type OrbAuthorizeAction =
  | { kind: "connect" }
  | { kind: "view"; name: string }
  | { kind: "query"; name: string; isPublic: boolean }
  | { kind: "ephemeral" }
  | { kind: "binary"; channel: string }
  | { kind: "method"; name: string; isPublic: boolean };

export type OrbAuthorizeFn<TPrincipal = unknown> = (
  principal: TPrincipal,
  action: OrbAuthorizeAction,
) => boolean | Promise<boolean>;

export interface OrbPeer<TPrincipal = unknown, TEnv = unknown> {
  readonly id: string;
  readonly label: string;
  readonly principal: TPrincipal;
  readonly env?: TEnv;
}

export type OrbCallTransport = "rpc" | "capnweb";

export interface OrbAroundCallInfo<TPrincipal = unknown> {
  readonly method: string;
  readonly principal: TPrincipal;
  readonly via: OrbCallTransport;
  readonly isPublic: boolean;
}

export interface OrbRuntimeOptions<TPrincipal = unknown> {
  authorize?: OrbAuthorizeFn<TPrincipal>;
  operatorDid?: string | null;
  isOperator?: (principal: TPrincipal, actorDid: string) => boolean;
  aroundCall?: <T>(
    info: OrbAroundCallInfo<TPrincipal>,
    next: () => Promise<T>,
  ) => Promise<T>;
  waitUntil?: (promise: Promise<unknown>) => void;
  maxMessageSize?: number;
  maxDepth?: number;
  pollIntervalMs?: number;
}

export type OrbBinaryHandler<TPrincipal = unknown, TEnv = unknown> = (
  peer: OrbPeer<TPrincipal, TEnv>,
  channel: string,
  payload: Uint8Array,
) => Promise<void> | void;

export type OrbDisconnectHandler<TPrincipal = unknown, TEnv = unknown> = (
  peer: OrbPeer<TPrincipal, TEnv>,
) => void;

interface ActivePeerState<TPrincipal, TEnv> {
  peer: OrbPeer<TPrincipal, TEnv>;
  viewChannels: Map<
    string,
    {
      watchId: string;
      viewName: string;
      sub: ReturnType<typeof channel<unknown>>;
      sampled: number;
    }
  >;
  ephemeralChannel?: {
    watchId: string;
    sub: ReturnType<typeof channel<OrbEphemeralEntry>>;
    sampled: number;
  };
  binarySink?: RpcStub<OrbBinarySink>;
  close(): void;
}

const DEFAULT_MAX_MESSAGE_SIZE = 4 * 1024 * 1024;
const DEFAULT_MAX_DEPTH = 32;
const DEFAULT_POLL_INTERVAL_MS = 150;

/**
 * Runtime for a schema-first `@harrhy/orbit` Orb backed by `drizzle-orm/durable-sqlite`
 * and Cap'n Web acknowledged channels (`watch` / `channel`).
 */
export class OrbRuntime<
  TSchema extends OrbSchema = OrbSchema,
  TViews extends OrbViewsMap<TSchema> = OrbViewsMap<TSchema>,
  TMethods extends Record<
    string,
    OrbMethodDef<any, any, any, Extract<keyof TViews, string>, any, TSchema>
  > = Record<
    string,
    OrbMethodDef<any, any, any, Extract<keyof TViews, string>, any, TSchema>
  >,
  TPrincipal = unknown,
  TEphemeral extends JsonValue = JsonValue,
  TEnv = unknown,
  TQueries extends OrbQueriesMap<TSchema> = OrbQueriesMap<TSchema>,
> {
  readonly db: OrbDatabase<TSchema>;
  readonly sql: DurableSqlStorage;
  readonly orb: OrbDefinition<TSchema, TViews, TMethods, TEphemeral, TQueries>;
  readonly rebac?: RebacStore;
  private readonly internalDb: OrbDatabase<typeof internalSchema>;
  private readonly authorizeFn?: OrbAuthorizeFn<TPrincipal>;
  private readonly operatorDid?: string | null;
  private readonly isOperatorFn?: (
    principal: TPrincipal,
    actorDid: string,
  ) => boolean;
  private readonly aroundCallFn?: OrbRuntimeOptions<TPrincipal>["aroundCall"];
  private readonly waitUntilFn?: (promise: Promise<unknown>) => void;
  private readonly maxMessageSize: number;
  private readonly maxDepth: number;
  private readonly pollIntervalMs: number;
  private readonly viewRevisions = new Map<string, number>();
  /** One in-flight/settled read per view revision, shared by every subscribed peer. */
  private readonly viewSnapshots = new Map<
    string,
    { revision: number; value: Promise<unknown> }
  >();
  private readonly ephemeralState = new Map<
    string,
    OrbEphemeralEntry<TEphemeral>
  >();
  private ephemeralRevision = Date.now();
  private readonly activePeers = new Map<
    string,
    ActivePeerState<TPrincipal, TEnv>
  >();
  private readonly binaryHandlers = new Set<
    OrbBinaryHandler<TPrincipal, TEnv>
  >();
  private readonly disconnectHandlers = new Set<
    OrbDisconnectHandler<TPrincipal, TEnv>
  >();
  private migrated = false;
  private migratingPromise: Promise<void> | null = null;

  constructor(
    storage: OrbStorageInput,
    orb: OrbDefinition<TSchema, TViews, TMethods, TEphemeral, TQueries>,
    options?: OrbRuntimeOptions<TPrincipal>,
  ) {
    this.sql = resolveOrbSqlStorage(storage);
    this.orb = orb;
    this.authorizeFn = options?.authorize;
    this.operatorDid = options?.operatorDid;
    this.isOperatorFn = options?.isOperator;
    this.aroundCallFn = options?.aroundCall;
    this.waitUntilFn = options?.waitUntil;
    this.maxMessageSize = options?.maxMessageSize ?? DEFAULT_MAX_MESSAGE_SIZE;
    this.maxDepth = options?.maxDepth ?? DEFAULT_MAX_DEPTH;
    this.pollIntervalMs = options?.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    this.db = createOrbDrizzle(this.sql, orb.schema);
    this.internalDb = createOrbDrizzle(this.sql, internalSchema);
    if (orb.rebac) {
      this.rebac = createRebacStore(
        createOrbDrizzle(this.sql, orbitRebacSchema),
        orb.rebac,
      );
    }
    for (const viewName of Object.keys(orb.views)) {
      this.viewRevisions.set(viewName, 1);
    }
  }

  async ensureMigrated(): Promise<void> {
    if (this.migrated) return;
    if (this.migratingPromise) return this.migratingPromise;
    this.migratingPromise = (async () => {
      const schemas: Record<string, unknown>[] = [internalSchema];
      if (this.orb.rebac) schemas.push(orbitRebacSchema);
      schemas.push(this.orb.schema);
      const ddlHash = computeCombinedDdlHash(schemas);

      let prefetchedRevs: Map<string, number> | null = null;
      try {
        const rows = this.sql
          .exec(`SELECT "name", "rev" FROM "_orbit_revisions"`)
          .toArray();
        const map = new Map<string, number>();
        for (const row of rows) {
          if (typeof row.name === "string" && typeof row.rev === "number") {
            map.set(row.name, row.rev);
          }
        }
        if (map.get("__ddl_hash__") === ddlHash) {
          prefetchedRevs = map;
        }
      } catch {
        // Brand-new DO without _orbit_revisions yet — run full DDL sync below.
      }

      if (!prefetchedRevs) {
        for (const s of schemas) {
          syncDrizzleSchema(this.sql, s);
        }
        this.internalDb
          .insert(orbitRevisions)
          .values({ name: "__ddl_hash__", rev: ddlHash })
          .onConflictDoUpdate({
            target: orbitRevisions.name,
            set: { rev: ddlHash },
          })
          .run();
      }

      await this.runDataMigrations();
      this.loadPersistedViewRevisions(prefetchedRevs);
      this.migrated = true;
    })().finally(() => {
      this.migratingPromise = null;
    });
    return this.migratingPromise;
  }

  private async runDataMigrations(): Promise<void> {
    const migrations = this.orb.migrations;
    if (!migrations || migrations.length === 0) return;
    const applied = new Set(
      this.internalDb
        .select({ id: orbitMigrations.id })
        .from(orbitMigrations)
        .all()
        .map((r) => r.id),
    );
    for (const migration of migrations) {
      if (applied.has(migration.id)) continue;
      await migration.up(this.db);
      this.internalDb
        .insert(orbitMigrations)
        .values({
          id: migration.id,
          name: migration.name ?? "",
          appliedAt: Date.now(),
        })
        .onConflictDoNothing()
        .run();
    }
  }

  private loadPersistedViewRevisions(
    prefetched?: Map<string, number> | null,
  ): void {
    const persisted = prefetched ?? new Map<string, number>();
    if (!prefetched) {
      const rows = this.internalDb.select().from(orbitRevisions).all();
      for (const row of rows) {
        persisted.set(row.name, row.rev);
      }
    }
    for (const viewName of Object.keys(this.orb.views)) {
      const memRev = this.viewRevisions.get(viewName) ?? 1;
      const dbRev = persisted.get(viewName);
      const rev = dbRev !== undefined ? Math.max(memRev, dbRev) : memRev;
      this.viewRevisions.set(viewName, rev);
      if (dbRev === undefined || rev > dbRev) {
        this.internalDb
          .insert(orbitRevisions)
          .values({ name: viewName, rev })
          .onConflictDoUpdate({
            target: orbitRevisions.name,
            set: { rev },
          })
          .run();
      }
    }
  }

  private persistViewRevision(viewName: string, rev: number): void {
    if (!this.migrated) return;
    this.internalDb
      .insert(orbitRevisions)
      .values({ name: viewName, rev })
      .onConflictDoUpdate({
        target: orbitRevisions.name,
        set: { rev },
      })
      .run();
  }

  private schedule(promise: Promise<unknown>): void {
    const guarded = promise.catch(() => {
      // Errors are handled by channel fail callbacks
    });
    if (this.waitUntilFn) {
      this.waitUntilFn(guarded);
    }
  }

  async checkAuthorized(
    rawPrincipal: TPrincipal,
    action: OrbAuthorizeAction,
  ): Promise<void> {
    const principal = normalizeOrbPrincipal(rawPrincipal);
    if (action.kind === "view" && this.orb.viewPolicies) {
      if (!this.migrated && this.orb.rebac) {
        await this.ensureMigrated();
      }
      const policy = Object.hasOwn(this.orb.viewPolicies, action.name)
        ? this.orb.viewPolicies[action.name]
        : undefined;
      if (!policy) {
        throw new OrbAuthError(`Unauthorized for view '${action.name}'`);
      }
      enforceReadPolicy(policy, {
        principal,
        rebac: this.rebac,
        systemId: this.orb.systemId,
        operatorDid: this.operatorDid,
        isOperator: this.isOperatorFn as
          | ((p: unknown, did: string) => boolean)
          | undefined,
        resolveActorDid: this.orb.resolveActorDid,
        targetName: `view:${action.name}`,
      });
    } else if (action.kind === "query" && this.orb.queryPolicies) {
      if (!this.migrated && this.orb.rebac) {
        await this.ensureMigrated();
      }
      const policy = Object.hasOwn(this.orb.queryPolicies, action.name)
        ? this.orb.queryPolicies[action.name]
        : undefined;
      if (!policy) {
        throw new OrbAuthError(`Unauthorized for query '${action.name}'`);
      }
      enforceReadPolicy(policy, {
        principal,
        rebac: this.rebac,
        systemId: this.orb.systemId,
        operatorDid: this.operatorDid,
        isOperator: this.isOperatorFn as
          | ((p: unknown, did: string) => boolean)
          | undefined,
        resolveActorDid: this.orb.resolveActorDid,
        targetName: `query:${action.name}`,
      });
    }
    if (!this.authorizeFn) return;
    const allowed = await this.authorizeFn(principal, action);
    if (!allowed) {
      throw new OrbAuthError(
        action.kind === "method"
          ? `Unauthorized for method '${action.name}'`
          : `Unauthorized for ${action.kind}`,
      );
    }
  }

  onBinary(handler: OrbBinaryHandler<TPrincipal, TEnv>): () => void {
    this.binaryHandlers.add(handler);
    return () => {
      this.binaryHandlers.delete(handler);
    };
  }

  onDisconnect(handler: OrbDisconnectHandler<TPrincipal, TEnv>): () => void {
    this.disconnectHandlers.add(handler);
    return () => {
      this.disconnectHandlers.delete(handler);
    };
  }

  sendBinaryToPeer(
    peerId: string,
    channelName: string,
    payload: Uint8Array,
  ): void {
    const state = this.activePeers.get(peerId);
    if (!state?.binarySink) return;
    this.schedule(Promise.resolve(state.binarySink(channelName, payload)));
  }

  broadcastBinary(
    channelName: string,
    payload: Uint8Array,
    excludePeerId?: string,
  ): void {
    for (const [peerId, state] of this.activePeers) {
      if (peerId === excludePeerId || !state.binarySink) continue;
      this.schedule(Promise.resolve(state.binarySink(channelName, payload)));
    }
  }

  getViewRevision(name: string): number {
    return this.viewRevisions.get(name) ?? 1;
  }

  invalidateViews(...viewNames: string[]): void {
    for (const viewName of viewNames) {
      if (!(viewName in this.orb.views)) continue;
      const nextRev = (this.viewRevisions.get(viewName) ?? 1) + 1;
      this.viewRevisions.set(viewName, nextRev);
      this.persistViewRevision(viewName, nextRev);
      for (const state of this.activePeers.values()) {
        const entry = state.viewChannels.get(viewName);
        if (entry) {
          entry.sampled = nextRev;
          this.schedule(entry.sub.wake());
        }
      }
    }
  }

  private bumpEphemeral(): void {
    this.ephemeralRevision += 1;
    for (const state of this.activePeers.values()) {
      if (state.ephemeralChannel) {
        state.ephemeralChannel.sampled = this.ephemeralRevision;
        this.schedule(state.ephemeralChannel.sub.wake());
      }
    }
  }

  async readView<K extends Extract<keyof TViews, string>>(
    name: K,
    principal?: TPrincipal,
  ): Promise<OrbViewResult<TViews, K>> {
    await this.ensureMigrated();
    if (arguments.length >= 2) {
      await this.checkAuthorized(principal as TPrincipal, {
        kind: "view",
        name,
      });
    }
    const fn = this.orb.views[name];
    if (!fn) throw new Error(`Unknown view: ${name}`);
    return (await fn(this.db)) as OrbViewResult<TViews, K>;
  }

  /**
   * Reads a view once per revision and shares the result across all subscribed peers,
   * so fan-out to N sockets costs one view query instead of N.
   */
  readViewForRevision(name: string, revision: number): Promise<unknown> {
    const cached = this.viewSnapshots.get(name);
    if (cached && cached.revision === revision) return cached.value;
    const value = this.readView(name as Extract<keyof TViews, string>);
    this.viewSnapshots.set(name, { revision, value });
    value.catch(() => {
      if (this.viewSnapshots.get(name)?.value === value) {
        this.viewSnapshots.delete(name);
      }
    });
    return value;
  }

  async readAllViews(): Promise<{
    [K in Extract<keyof TViews, string>]: OrbViewResult<TViews, K>;
  }> {
    await this.ensureMigrated();
    const out: Record<string, unknown> = {};
    for (const [name, fn] of Object.entries(this.orb.views)) {
      out[name] = await fn(this.db);
    }
    return out as {
      [K in Extract<keyof TViews, string>]: OrbViewResult<TViews, K>;
    };
  }

  /**
   * Returns a canonical manifest of every declared query, method, and Lean-compiled
   * operation on this Orb, including Draft 2020-12 JSON Schemas for inputs.
   */
  describe(): OrbManifest {
    const operations: OrbOperationDescriptor[] = [];

    if (this.orb.queries) {
      for (const [name, def] of Object.entries(this.orb.queries)) {
        operations.push({
          name,
          kind: "query",
          readOnly: true,
          public: Boolean(def.public),
          description: def.description ?? `Query ${name} on ${this.orb.id}`,
          inputSchema: extractInputJsonSchema(def.input),
        });
      }
    }

    const declaredOps = this.orb.operations;
    for (const [name, def] of Object.entries(this.orb.methods)) {
      const opSpec =
        declaredOps && Object.hasOwn(declaredOps, name)
          ? declaredOps[name]
          : undefined;
      operations.push({
        name,
        kind: opSpec ? "operation" : "method",
        readOnly: false,
        public: Boolean(def.public),
        description:
          opSpec?.description ??
          def.description ??
          `Invoke ${name} on ${this.orb.id}`,
        ...(opSpec?.group !== undefined ? { group: opSpec.group } : {}),
        inputSchema: extractInputJsonSchema(def.input),
      });
    }

    return {
      id: this.orb.id,
      operations,
    };
  }

  /**
   * Canonical operation dispatcher for UI, MCP, CLI, and HTTP RPC callers.
   *
   * - Strictly allowlists `op` via `Object.hasOwn` against `queries` and `methods`
   *   (rejecting prototype properties like `constructor`, `__proto__`, `toString`).
   * - Default-denies all mutations unless `principal` carries a non-empty `did`.
   */
  async invoke(
    op: string,
    input: unknown,
    rawPrincipal: OrbInvokePrincipal | null,
    env?: TEnv,
  ): Promise<unknown> {
    if (typeof op !== "string") {
      throw new OrbUnknownOperationError(String(op));
    }
    const principal = normalizeOrbPrincipal(rawPrincipal);
    const queries = this.orb.queries;
    const isQuery = Boolean(queries && Object.hasOwn(queries, op));
    const isMethod = Object.hasOwn(this.orb.methods, op);

    if (!isQuery && !isMethod) {
      throw new OrbUnknownOperationError(op);
    }

    if (isQuery) {
      return this.callQuery(principal as TPrincipal, op, input, env);
    }

    if (!principal || typeof principal.did !== "string" || !principal.did) {
      throw new OrbAuthError("Authentication required for Orb mutation");
    }

    return this.callMethod(principal as TPrincipal, op, input, env);
  }

  async callQuery<K extends Extract<keyof TQueries, string>>(
    principal: TPrincipal,
    queryName: K,
    rawArg: OrbQueryArg<TQueries[K]>,
    env?: TEnv,
  ): Promise<OrbQueryResult<TQueries[K]>>;
  async callQuery(
    principal: TPrincipal,
    queryName: string,
    rawArg: unknown,
    env?: TEnv,
  ): Promise<unknown>;
  async callQuery(
    rawPrincipal: TPrincipal,
    queryName: string,
    rawArg: unknown,
    env?: TEnv,
  ): Promise<unknown> {
    const principal = normalizeOrbPrincipal(rawPrincipal);
    const def =
      this.orb.queries && Object.hasOwn(this.orb.queries, queryName)
        ? this.orb.queries[queryName]
        : undefined;
    if (!def) throw new Error(`Unknown query: ${queryName}`);
    const isPublic = Boolean(def.public);

    const exec = async (): Promise<unknown> => {
      await this.ensureMigrated();
      await this.checkAuthorized(principal, {
        kind: "query",
        name: queryName,
        isPublic,
      });
      const parsedArg = await validateOrbInput(def.input, rawArg);
      const ctx: OrbQueryContext<TPrincipal, TEnv, TSchema> = {
        db: this.db,
        principal,
        env: env as TEnv,
        rebac: this.rebac,
      };
      return def.run(ctx, parsedArg);
    };

    if (this.aroundCallFn) {
      return this.aroundCallFn(
        { method: `query:${queryName}`, principal, via: "rpc", isPublic },
        exec,
      );
    }
    return exec();
  }

  async callMethod<K extends Extract<keyof TMethods, string>>(
    principal: TPrincipal,
    methodName: K,
    rawArg: OrbMethodArg<TMethods[K]>,
    env?: TEnv,
  ): Promise<OrbMethodResult<TMethods[K]>>;
  async callMethod(
    principal: TPrincipal,
    methodName: string,
    rawArg: unknown,
    env?: TEnv,
  ): Promise<unknown>;
  async callMethod(
    principal: TPrincipal,
    methodName: string,
    rawArg: unknown,
    env?: TEnv,
  ): Promise<unknown> {
    return this.invokeMethod(principal, methodName, rawArg, env, "rpc");
  }

  private async invokeMethod(
    rawPrincipal: TPrincipal,
    methodName: string,
    rawArg: unknown,
    env: TEnv | undefined,
    via: OrbCallTransport,
  ): Promise<unknown> {
    const principal = normalizeOrbPrincipal(rawPrincipal);
    const def = Object.hasOwn(this.orb.methods, methodName)
      ? this.orb.methods[methodName]
      : undefined;
    if (!def) throw new Error(`Unknown method: ${methodName}`);
    const isPublic = Boolean(def.public);
    const opSpec =
      this.orb.operations && Object.hasOwn(this.orb.operations, methodName)
        ? this.orb.operations[methodName]
        : undefined;

    const exec = async (): Promise<unknown> => {
      await this.ensureMigrated();
      await this.checkAuthorized(principal, {
        kind: "method",
        name: methodName,
        isPublic,
      });

      const preValidatedArg =
        opSpec &&
        (opSpec.validateInput || opSpec.argRules) &&
        rawArg !== null &&
        typeof rawArg === "object" &&
        !Array.isArray(rawArg)
          ? applyOrbOperationInputValidation(
              opSpec,
              rawArg as Record<string, unknown>,
            )
          : rawArg;

      const parsedArg = def.input
        ? await validateOrbInput(def.input, preValidatedArg)
        : preValidatedArg;
      const invalidated = new Set<Extract<keyof TViews, string>>();
      const ctx: OrbContext<TPrincipal, Extract<keyof TViews, string>, TEnv> = {
        db: this.db,
        principal,
        env: env as TEnv,
        rebac: this.rebac,
        invalidate: (...names) => {
          for (const n of names) invalidated.add(n);
        },
      };

      const result = await def.run(ctx, parsedArg);
      if (invalidated.size > 0) {
        this.invalidateViews(...invalidated);
      }
      return result;
    };

    if (this.aroundCallFn) {
      return this.aroundCallFn(
        { method: methodName, principal, via, isPublic },
        exec,
      );
    }
    return exec();
  }

  /**
   * Creates a Cap'n Web `RpcTarget` bound to one authenticated peer session.
   * Can be passed directly to `newWebSocketRpcSession` or an in-memory `RpcSession`.
   */
  createRpcTarget(
    rawPeer: OrbPeer<TPrincipal, TEnv>,
    options?: { onClose?: () => void },
  ): { target: RpcTarget & OrbSessionApi; dispose(): void } {
    const normalizedPrincipal = normalizeOrbPrincipal(rawPeer.principal);
    const peer =
      normalizedPrincipal === rawPeer.principal
        ? rawPeer
        : { ...rawPeer, principal: normalizedPrincipal };
    return buildOrbRpcSession({
      orb: this.orb,
      pollIntervalMs: this.pollIntervalMs,
      activePeers: this.activePeers,
      ephemeralState: this.ephemeralState,
      binaryHandlers: this.binaryHandlers,
      disconnectHandlers: this.disconnectHandlers,
      ensureMigrated: () => this.ensureMigrated(),
      getViewRevision: (name) => this.getViewRevision(name),
      getEphemeralRevision: () => this.ephemeralRevision,
      bumpEphemeral: () => this.bumpEphemeral(),
      schedule: (p) => this.schedule(p),
      checkAuthorized: (principal, action) =>
        this.checkAuthorized(principal, action),
      readView: (name, revision) => this.readViewForRevision(name, revision),
      callMethod: (principal, method, arg, env) =>
        this.invokeMethod(principal, method, arg, env, "capnweb"),
      peer,
      onClose: options?.onClose,
    });
  }

  /**
   * Attaches a standard accepted WebSocket to this Orb via Cap'n Web.
   */
  async acceptWebSocket(
    webSocket: WebSocket,
    rawPeer: OrbPeer<TPrincipal, TEnv>,
    rpcOptions?: RpcSessionOptions,
  ): Promise<{ dispose(): void }> {
    const normalizedPrincipal = normalizeOrbPrincipal(rawPeer.principal);
    const peer =
      normalizedPrincipal === rawPeer.principal
        ? rawPeer
        : { ...rawPeer, principal: normalizedPrincipal };
    await this.checkAuthorized(peer.principal, { kind: "connect" });
    await this.ensureMigrated();
    let root: Disposable | undefined;
    const { target, dispose } = this.createRpcTarget(peer, {
      onClose: () => {
        try {
          if (
            webSocket.readyState === WebSocket.OPEN ||
            webSocket.readyState === WebSocket.CONNECTING
          ) {
            webSocket.close(1000, "Orb session ended");
          }
        } catch {
          // Ignore close errors
        }
        root?.[Symbol.dispose]();
      },
    });
    root = newWebSocketRpcSession(webSocket, target, {
      limits: {
        maxMessageSize: this.maxMessageSize,
        maxDepth: this.maxDepth,
      },
      ...rpcOptions,
    });
    webSocket.addEventListener("close", dispose, { once: true });
    webSocket.addEventListener("error", dispose, { once: true });
    return { dispose };
  }
}

interface OrbSessionHost<TPrincipal, TEphemeral extends JsonValue, TEnv> {
  orb: { readonly views: OrbViewsMap };
  pollIntervalMs: number;
  activePeers: Map<string, ActivePeerState<TPrincipal, TEnv>>;
  ephemeralState: Map<string, OrbEphemeralEntry<TEphemeral>>;
  binaryHandlers: Set<OrbBinaryHandler<TPrincipal, TEnv>>;
  disconnectHandlers: Set<OrbDisconnectHandler<TPrincipal, TEnv>>;
  ensureMigrated(): Promise<void>;
  getViewRevision(name: string): number;
  getEphemeralRevision(): number;
  bumpEphemeral(): void;
  schedule(p: Promise<unknown>): void;
  checkAuthorized(
    principal: TPrincipal,
    action: OrbAuthorizeAction,
  ): Promise<void>;
  readView(name: string, revision: number): Promise<unknown>;
  callMethod(
    principal: TPrincipal,
    method: string,
    arg: unknown,
    env?: TEnv,
  ): Promise<unknown>;
  peer: OrbPeer<TPrincipal, TEnv>;
  onClose?: () => void;
}

function buildOrbRpcSession<TPrincipal, TEphemeral extends JsonValue, TEnv>(
  host: OrbSessionHost<TPrincipal, TEphemeral, TEnv>,
): { target: RpcTarget & OrbSessionApi; dispose(): void } {
  const { peer } = host;
  let closed = false;
  const state: ActivePeerState<TPrincipal, TEnv> = {
    peer,
    viewChannels: new Map(),
    close: () => dispose(),
  };
  host.activePeers.set(peer.id, state);

  const timer =
    host.pollIntervalMs > 0
      ? setInterval(() => {
          if (closed) return;
          const now = Date.now();
          for (const entry of state.viewChannels.values()) {
            if (entry.sub.due && now >= entry.sub.due) {
              dispose();
              return;
            }
            const rev = host.getViewRevision(entry.viewName);
            if (entry.sampled !== rev) {
              entry.sampled = rev;
              host.schedule(entry.sub.wake());
            }
          }
          if (state.ephemeralChannel) {
            if (
              state.ephemeralChannel.sub.due &&
              now >= state.ephemeralChannel.sub.due
            ) {
              dispose();
              return;
            }
            const eRev = host.getEphemeralRevision();
            if (state.ephemeralChannel.sampled !== eRev) {
              state.ephemeralChannel.sampled = eRev;
              host.schedule(state.ephemeralChannel.sub.wake());
            }
          }
        }, host.pollIntervalMs)
      : undefined;
  if (timer && typeof timer === "object" && "unref" in timer) {
    (timer as { unref(): void }).unref();
  }

  function dispose(): void {
    if (closed) return;
    closed = true;
    if (timer !== undefined) clearInterval(timer);
    host.activePeers.delete(peer.id);
    for (const entry of state.viewChannels.values()) {
      entry.sub.stop();
    }
    state.viewChannels.clear();
    if (state.ephemeralChannel) {
      state.ephemeralChannel.sub.stop();
      state.ephemeralChannel = undefined;
    }
    if (state.binarySink) {
      state.binarySink[Symbol.dispose]();
      state.binarySink = undefined;
    }
    if (host.ephemeralState.delete(peer.id)) {
      host.bumpEphemeral();
    }
    for (const handler of host.disconnectHandlers) {
      try {
        handler(peer);
      } catch {
        // Ignore disconnect handler errors
      }
    }
    host.onClose?.();
  }

  class OrbSessionTarget extends RpcTarget implements OrbSessionApi {
    watchView(
      viewName: string,
      watchId: string,
      after: number | null,
      sink: RpcStub<Sink<unknown>>,
    ): Promise<void> {
      if (closed) throw new Error("Orb session closed");
      if (!(viewName in host.orb.views)) {
        throw new Error(`Unknown view: ${viewName}`);
      }
      if (
        typeof watchId !== "string" ||
        watchId.length === 0 ||
        (after !== null && (!Number.isSafeInteger(after) || after < 0))
      ) {
        throw new Error("Invalid view watch");
      }
      const prev = state.viewChannels.get(viewName);
      if (prev) prev.sub.stop();

      const sub = channel<unknown>(
        after,
        sink,
        async (cursor): Promise<{ frame: Frame<unknown> }> => {
          if (closed) throw new Error("Orb session closed");
          await host.ensureMigrated();
          await host.checkAuthorized(peer.principal, {
            kind: "view",
            name: viewName,
          });
          const at = host.getViewRevision(viewName);
          if (cursor !== null && cursor > at) {
            return { frame: { kind: "reset" } };
          }
          if (cursor === at) {
            return { frame: { kind: "same", at } };
          }
          const data = await host.readView(viewName, at);
          return { frame: { kind: "snapshot", at, items: [data] } };
        },
        () => {},
        dispose,
        () => {},
      );
      state.viewChannels.set(viewName, {
        watchId,
        viewName,
        sub,
        sampled: host.getViewRevision(viewName),
      });
      return sub.wake();
    }

    unwatchView(viewName: string, watchId: string): void {
      const entry = state.viewChannels.get(viewName);
      if (entry && entry.watchId === watchId) {
        state.viewChannels.delete(viewName);
        entry.sub.stop();
      }
    }

    watchEphemeral(
      watchId: string,
      after: number | null,
      sink: RpcStub<Sink<OrbEphemeralEntry>>,
    ): Promise<void> {
      if (closed) throw new Error("Orb session closed");
      if (
        typeof watchId !== "string" ||
        watchId.length === 0 ||
        (after !== null && (!Number.isSafeInteger(after) || after < 0))
      ) {
        throw new Error("Invalid ephemeral watch");
      }
      if (state.ephemeralChannel) {
        state.ephemeralChannel.sub.stop();
      }
      const sub = channel<OrbEphemeralEntry>(
        after,
        sink,
        async (cursor): Promise<{ frame: Frame<OrbEphemeralEntry> }> => {
          if (closed) throw new Error("Orb session closed");
          await host.checkAuthorized(peer.principal, {
            kind: "ephemeral",
          });
          const at = host.getEphemeralRevision();
          if (cursor !== null && cursor > at) {
            return { frame: { kind: "reset" } };
          }
          if (cursor === at) {
            return { frame: { kind: "same", at } };
          }
          const items = Array.from(host.ephemeralState.values());
          return { frame: { kind: "snapshot", at, items } };
        },
        () => {},
        dispose,
        () => {},
      );
      state.ephemeralChannel = {
        watchId,
        sub,
        sampled: host.getEphemeralRevision(),
      };
      return sub.wake();
    }

    unwatchEphemeral(watchId: string): void {
      if (state.ephemeralChannel?.watchId === watchId) {
        const sub = state.ephemeralChannel.sub;
        state.ephemeralChannel = undefined;
        sub.stop();
      }
    }

    async setEphemeral(payload: JsonValue): Promise<void> {
      if (closed) return;
      await host.checkAuthorized(peer.principal, { kind: "ephemeral" });
      host.ephemeralState.set(peer.id, {
        id: peer.id,
        label: peer.label,
        payload: payload as TEphemeral,
        at: Date.now(),
      });
      host.bumpEphemeral();
    }

    async call(method: string, arg?: unknown): Promise<unknown> {
      if (closed) throw new Error("Orb session closed");
      return host.callMethod(peer.principal, method, arg, peer.env);
    }

    attachBinary(sink: RpcStub<OrbBinarySink>): void {
      if (closed) return;
      if (state.binarySink) {
        state.binarySink[Symbol.dispose]();
      }
      state.binarySink = sink.dup();
    }

    async sendBinary(channelName: string, payload: Uint8Array): Promise<void> {
      if (closed) return;
      await host.checkAuthorized(peer.principal, {
        kind: "binary",
        channel: channelName,
      });
      const bytes =
        payload instanceof Uint8Array ? payload : new Uint8Array(payload);
      for (const handler of host.binaryHandlers) {
        await handler(peer, channelName, bytes);
      }
    }
  }

  return { target: new OrbSessionTarget(), dispose };
}
