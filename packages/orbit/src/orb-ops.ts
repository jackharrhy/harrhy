import { eq, getTableColumns, getTableName, isTable } from "drizzle-orm";
import type { SQLiteColumn, SQLiteTable } from "drizzle-orm/sqlite-core";
import type { OrbContext, OrbMethodDef, OrbSchema } from "./orb.ts";
import type { RebacModel, RebacStore } from "./rebac.ts";
import { OrbAuthError } from "./types.ts";

export type OrbOperationKind = "upsert" | "delete" | "custom";

export interface OrbOperationSpec {
  readonly name: string;
  readonly group?: string;
  readonly description?: string;
  readonly kind: OrbOperationKind;
  readonly table?: string;
  readonly pk?: string;
  readonly lockedCols?: readonly string[];
  readonly scopeCol?: string;
  readonly guard: { readonly objectType: string; readonly relation: string };
  readonly writes: readonly string[];
  readonly invalidates?: readonly string[];
  readonly audits: boolean;
}

export interface OrbOperationHook<
  TPrincipal = unknown,
  TViewName extends string = string,
  TEnv = unknown,
  TSchema extends OrbSchema = any,
> {
  /** Runs before PK lookup & guard check so default IDs or normalized fields can be derived. */
  prepare?: (
    ctx: OrbContext<TPrincipal, TViewName, TEnv, TSchema>,
    input: Record<string, unknown>,
  ) => Record<string, unknown>;
  before?: (
    ctx: OrbContext<TPrincipal, TViewName, TEnv, TSchema>,
    input: Record<string, unknown>,
    existing: Record<string, unknown> | null,
  ) => Promise<Record<string, unknown> | void> | Record<string, unknown> | void;
  after?: (
    ctx: OrbContext<TPrincipal, TViewName, TEnv, TSchema>,
    input: Record<string, unknown>,
    result: unknown,
    existing: Record<string, unknown> | null,
  ) => Promise<void> | void;
}

export interface OrbOperationAuditEvent {
  readonly actorDid: string;
  readonly action: string;
  readonly entityKind: string;
  readonly entityId: string;
  readonly scopeType: string;
  readonly scopeId: string;
  readonly before: Record<string, unknown> | null;
  readonly after: Record<string, unknown> | null;
}

export interface OrbOperationsConfig<
  TPrincipal = unknown,
  TViewName extends string = string,
  TEnv = unknown,
  TSchema extends OrbSchema = any,
> {
  readonly rebac?: RebacModel;
  readonly systemId?: string;
  readonly resolveActorDid?: (principal: TPrincipal) => string | null;
  readonly operations?: Record<string, OrbOperationSpec>;
  readonly hooks?: Record<
    string,
    OrbOperationHook<TPrincipal, TViewName, TEnv, TSchema>
  >;
  readonly onAudit?: (
    ctx: OrbContext<TPrincipal, TViewName, TEnv, TSchema>,
    event: OrbOperationAuditEvent,
  ) => void;
}

/**
 * Thrown when an `upsert` operation attempts to modify a Lean-locked column
 * (e.g. `jobs.job_status`, which is exclusively governed by `HarbourJob` state machine)
 * on an existing row.
 */
export class OrbLockedColumnError extends Error {
  readonly table: string;
  readonly column: string;

  constructor(table: string, column: string) {
    super(
      `Cannot overwrite locked column '${table}.${column}' via upsert; use its dedicated state-machine operation`,
    );
    this.name = "OrbLockedColumnError";
    this.table = table;
    this.column = column;
  }
}

function defaultResolveActorDid(principal: unknown): string | null {
  if (typeof principal === "string" && principal.length > 0) {
    return principal;
  }
  if (principal && typeof principal === "object") {
    const record = principal as Record<string, unknown>;
    if (typeof record.did === "string" && record.did.length > 0) {
      return record.did;
    }
    if (typeof record.actorDid === "string" && record.actorDid.length > 0) {
      return record.actorDid;
    }
  }
  return null;
}

function findDrizzleTable(
  schema: OrbSchema,
  sqlTableName: string,
): SQLiteTable | null {
  for (const value of Object.values(schema)) {
    if (isTable(value) && getTableName(value) === sqlTableName) {
      return value as SQLiteTable;
    }
  }
  return null;
}

function findColumnBySqlName(
  table: SQLiteTable,
  sqlColName: string,
): { propKey: string; column: SQLiteColumn } | null {
  const cols = getTableColumns(table);
  for (const [propKey, col] of Object.entries(cols)) {
    if (col.name === sqlColName || propKey === sqlColName) {
      return { propKey, column: col };
    }
  }
  return null;
}

function resolveScopeId(
  op: OrbOperationSpec,
  input: Record<string, unknown>,
  systemId: string,
): string {
  if (op.guard.objectType === "system") {
    return systemId;
  }
  if (op.scopeCol) {
    const raw = input[op.scopeCol];
    if (typeof raw === "string" && raw.length > 0) {
      return raw;
    }
  }
  return "";
}

function enforceOperationGuard(
  rebac: RebacStore | undefined,
  actorDid: string | null,
  op: OrbOperationSpec,
  input: Record<string, unknown>,
  systemId: string,
  options?: { allowSuperadminFallback?: boolean },
): { actorDid: string; scopeType: string; scopeId: string } {
  if (!actorDid) {
    throw new OrbAuthError(
      `Authentication required for operation '${op.name}'`,
    );
  }
  const scopeId = resolveScopeId(op, input, systemId);
  if (rebac) {
    if (!scopeId) {
      if (
        rebac.check("did", actorDid, op.guard.relation, "system", systemId) ||
        rebac.check("did", actorDid, "superadmin", "system", systemId)
      ) {
        return { actorDid, scopeType: "system", scopeId: systemId };
      }
      throw new OrbAuthError(
        `Missing scope '${op.scopeCol ?? op.guard.objectType}' for operation '${op.name}'`,
      );
    }
    const allowed =
      rebac.check(
        "did",
        actorDid,
        op.guard.relation,
        op.guard.objectType,
        scopeId,
      ) ||
      (Boolean(options?.allowSuperadminFallback) &&
        (rebac.check("did", actorDid, op.guard.relation, "system", systemId) ||
          rebac.check("did", actorDid, "superadmin", "system", systemId)));
    if (!allowed) {
      throw new OrbAuthError(
        `Forbidden: ${actorDid} lacks ${op.guard.relation} on ${op.guard.objectType}:${scopeId} for '${op.name}'`,
      );
    }
  }
  return { actorDid, scopeType: op.guard.objectType, scopeId };
}

function assertNoLockedColumnMutation(
  tableName: string,
  lockedCols: readonly string[] | undefined,
  existing: Record<string, unknown>,
  payload: Record<string, unknown>,
): void {
  if (!lockedCols || lockedCols.length === 0) return;
  for (const col of lockedCols) {
    if (
      Object.hasOwn(payload, col) &&
      payload[col] !== undefined &&
      payload[col] !== existing[col]
    ) {
      throw new OrbLockedColumnError(tableName, col);
    }
  }
}

function buildUpsertMethod<
  TPrincipal,
  TViewName extends string,
  TEnv,
  TSchema extends OrbSchema,
>(
  schema: TSchema,
  op: OrbOperationSpec,
  systemId: string,
  resolveActorDid: (principal: TPrincipal) => string | null,
  hook?: OrbOperationHook<TPrincipal, TViewName, TEnv, TSchema>,
  onAudit?: OrbOperationsConfig<
    TPrincipal,
    TViewName,
    TEnv,
    TSchema
  >["onAudit"],
): OrbMethodDef<
  any,
  Record<string, unknown>,
  TPrincipal,
  TViewName,
  TEnv,
  TSchema
> {
  if (!op.table || !op.pk) {
    throw new Error(
      `Upsert operation '${op.name}' requires both 'table' and 'pk'`,
    );
  }
  const tableName = op.table;
  const pkName = op.pk;
  const table = findDrizzleTable(schema, tableName);
  if (!table) {
    throw new Error(
      `Operation '${op.name}' references unknown table '${tableName}' in Orb schema`,
    );
  }
  const pkEntry = findColumnBySqlName(table, pkName);
  if (!pkEntry) {
    throw new Error(
      `Operation '${op.name}' references unknown primary key '${pkName}' on table '${tableName}'`,
    );
  }

  return {
    async run(ctx, rawInput) {
      let input =
        rawInput && typeof rawInput === "object"
          ? { ...(rawInput as Record<string, unknown>) }
          : {};
      if (hook?.prepare) {
        input = hook.prepare(ctx, input);
      }

      const pkValue = input[pkEntry.propKey] ?? input[pkName];
      if (pkValue === undefined || pkValue === null || pkValue === "") {
        throw new Error(
          `Operation '${op.name}' requires primary key '${pkName}'`,
        );
      }

      const existingRows = ctx.db
        .select()
        .from(table)
        .where(eq(pkEntry.column, pkValue))
        .limit(1)
        .all() as Record<string, unknown>[];
      const existing = existingRows[0] ?? null;

      const actorDid = resolveActorDid(ctx.principal);
      const {
        actorDid: verifiedActor,
        scopeType,
        scopeId,
      } = enforceOperationGuard(ctx.rebac, actorDid, op, input, systemId, {
        allowSuperadminFallback: existing === null,
      });

      if (existing) {
        assertNoLockedColumnMutation(tableName, op.lockedCols, existing, input);
      }

      let payload = input;
      if (hook?.before) {
        const modified = await hook.before(ctx, payload, existing);
        if (modified && typeof modified === "object") {
          payload = modified;
        }
      }

      if (existing) {
        assertNoLockedColumnMutation(
          tableName,
          op.lockedCols,
          existing,
          payload,
        );
      }

      if (existing) {
        const updateSet: Record<string, unknown> = {};
        const lockedSet = new Set(op.lockedCols ?? []);
        for (const [key, val] of Object.entries(payload)) {
          if (key === pkEntry.propKey || key === pkName) continue;
          if (lockedSet.has(key)) continue;
          if (val !== undefined) {
            updateSet[key] = val;
          }
        }
        if (Object.keys(updateSet).length > 0) {
          ctx.db
            .update(table)
            .set(updateSet as never)
            .where(eq(pkEntry.column, pkValue))
            .run();
        }
      } else {
        ctx.db
          .insert(table)
          .values(payload as never)
          .run();
      }

      const afterRows = ctx.db
        .select()
        .from(table)
        .where(eq(pkEntry.column, pkValue))
        .limit(1)
        .all() as Record<string, unknown>[];
      const after = afterRows[0] ?? payload;

      if (hook?.after) {
        await hook.after(ctx, payload, after, existing);
      }

      if (op.audits) {
        if (ctx.rebac) {
          ctx.rebac.appendAudit({
            actorDid: verifiedActor,
            action: op.name,
            entityKind: tableName,
            entityId: String(pkValue),
            scopeType,
            scopeId,
            beforeJson: existing ? JSON.stringify(existing) : null,
            afterJson: JSON.stringify(after),
          });
        }
        onAudit?.(ctx, {
          actorDid: verifiedActor,
          action: op.name,
          entityKind: tableName,
          entityId: String(pkValue),
          scopeType,
          scopeId,
          before: existing,
          after,
        });
      }

      if (op.invalidates && op.invalidates.length > 0) {
        ctx.invalidate(...(op.invalidates as TViewName[]));
      }

      return after;
    },
  };
}

function buildDeleteMethod<
  TPrincipal,
  TViewName extends string,
  TEnv,
  TSchema extends OrbSchema,
>(
  schema: TSchema,
  op: OrbOperationSpec,
  systemId: string,
  resolveActorDid: (principal: TPrincipal) => string | null,
  hook?: OrbOperationHook<TPrincipal, TViewName, TEnv, TSchema>,
  onAudit?: OrbOperationsConfig<
    TPrincipal,
    TViewName,
    TEnv,
    TSchema
  >["onAudit"],
): OrbMethodDef<
  any,
  { deleted: boolean; id: string },
  TPrincipal,
  TViewName,
  TEnv,
  TSchema
> {
  if (!op.table || !op.pk) {
    throw new Error(
      `Delete operation '${op.name}' requires both 'table' and 'pk'`,
    );
  }
  const tableName = op.table;
  const pkName = op.pk;
  const table = findDrizzleTable(schema, tableName);
  if (!table) {
    throw new Error(
      `Operation '${op.name}' references unknown table '${tableName}' in Orb schema`,
    );
  }
  const pkEntry = findColumnBySqlName(table, pkName);
  if (!pkEntry) {
    throw new Error(
      `Operation '${op.name}' references unknown primary key '${pkName}' on table '${tableName}'`,
    );
  }

  return {
    async run(ctx, rawInput) {
      let input =
        rawInput && typeof rawInput === "object"
          ? { ...(rawInput as Record<string, unknown>) }
          : { [pkName]: rawInput };
      if (hook?.prepare) {
        input = hook.prepare(ctx, input);
      }
      const actorDid = resolveActorDid(ctx.principal);
      const {
        actorDid: verifiedActor,
        scopeType,
        scopeId,
      } = enforceOperationGuard(ctx.rebac, actorDid, op, input, systemId);

      const pkValue = input[pkEntry.propKey] ?? input[pkName];
      if (pkValue === undefined || pkValue === null || pkValue === "") {
        throw new Error(
          `Operation '${op.name}' requires primary key '${pkName}'`,
        );
      }

      const existingRows = ctx.db
        .select()
        .from(table)
        .where(eq(pkEntry.column, pkValue))
        .limit(1)
        .all() as Record<string, unknown>[];
      const existing = existingRows[0] ?? null;

      if (hook?.before) {
        await hook.before(ctx, input, existing);
      }

      if (existing) {
        ctx.db.delete(table).where(eq(pkEntry.column, pkValue)).run();
      }

      const result = { deleted: existing !== null, id: String(pkValue) };

      if (hook?.after) {
        await hook.after(ctx, input, result, existing);
      }

      if (op.audits && existing) {
        if (ctx.rebac) {
          ctx.rebac.appendAudit({
            actorDid: verifiedActor,
            action: op.name,
            entityKind: tableName,
            entityId: String(pkValue),
            scopeType,
            scopeId,
            beforeJson: JSON.stringify(existing),
            afterJson: null,
          });
        }
        onAudit?.(ctx, {
          actorDid: verifiedActor,
          action: op.name,
          entityKind: tableName,
          entityId: String(pkValue),
          scopeType,
          scopeId,
          before: existing,
          after: null,
        });
      }

      if (op.invalidates && op.invalidates.length > 0) {
        ctx.invalidate(...(op.invalidates as TViewName[]));
      }

      return result;
    },
  };
}

function wrapCustomMethod<
  TPrincipal,
  TViewName extends string,
  TEnv,
  TSchema extends OrbSchema,
>(
  method: OrbMethodDef<any, any, TPrincipal, TViewName, TEnv, TSchema>,
  op: OrbOperationSpec,
  systemId: string,
  resolveActorDid: (principal: TPrincipal) => string | null,
  hook?: OrbOperationHook<TPrincipal, TViewName, TEnv, TSchema>,
): OrbMethodDef<any, any, TPrincipal, TViewName, TEnv, TSchema> {
  return {
    ...method,
    async run(ctx, rawInput) {
      let inputRecord =
        rawInput && typeof rawInput === "object"
          ? { ...(rawInput as Record<string, unknown>) }
          : {};
      if (hook?.prepare) {
        inputRecord = hook.prepare(ctx, inputRecord);
      }
      if (!method.public) {
        const actorDid = resolveActorDid(ctx.principal);
        enforceOperationGuard(ctx.rebac, actorDid, op, inputRecord, systemId);
      }
      if (hook?.before) {
        await hook.before(ctx, inputRecord, null);
      }
      const result = await method.run(ctx, rawInput);
      if (hook?.after) {
        await hook.after(ctx, inputRecord, result, null);
      }
      if (op.invalidates && op.invalidates.length > 0) {
        ctx.invalidate(...(op.invalidates as TViewName[]));
      }
      return result;
    },
  };
}

/**
 * Merges Lean-generated `operations` with user-defined `methods`, auto-synthesizing
 * `upsert`/`delete` handlers and wrapping `custom` handlers with Zanzibar ReBAC guards,
 * `lockedCols` enforcement, hooks, audit logging, and view invalidation.
 */
export function compileOrbOperations<
  TSchema extends OrbSchema,
  TViewName extends string,
  TMethods extends Record<
    string,
    OrbMethodDef<any, any, any, TViewName, any, TSchema>
  >,
>(
  schema: TSchema,
  methods: TMethods,
  config: OrbOperationsConfig<any, TViewName, any, TSchema>,
): TMethods {
  if (!config.operations) return methods;

  const systemId = config.systemId ?? "default";
  const resolveActorDid = config.resolveActorDid ?? defaultResolveActorDid;
  const compiled: Record<
    string,
    OrbMethodDef<any, any, any, TViewName, any, TSchema>
  > = {
    ...methods,
  };

  for (const [opKey, op] of Object.entries(config.operations)) {
    const hook = config.hooks?.[opKey] ?? config.hooks?.[op.name];
    const existingMethod = compiled[opKey] ?? compiled[op.name];

    if (existingMethod) {
      compiled[opKey] = wrapCustomMethod(
        existingMethod,
        op,
        systemId,
        resolveActorDid,
        hook,
      );
      continue;
    }

    if (op.kind === "upsert") {
      compiled[opKey] = buildUpsertMethod(
        schema,
        op,
        systemId,
        resolveActorDid,
        hook,
        config.onAudit,
      );
    } else if (op.kind === "delete") {
      compiled[opKey] = buildDeleteMethod(
        schema,
        op,
        systemId,
        resolveActorDid,
        hook,
        config.onAudit,
      );
    }
  }

  return compiled as TMethods;
}
