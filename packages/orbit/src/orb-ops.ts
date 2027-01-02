import { eq, getTableColumns, getTableName, isTable } from "drizzle-orm";
import type { SQLiteColumn, SQLiteTable } from "drizzle-orm/sqlite-core";
import type { SqlWriteInfo } from "./do-sqlite.ts";
import type {
  OrbContext,
  OrbDatabase,
  OrbMethodDef,
  OrbSchema,
} from "./orb.ts";
import type { RebacModel, RebacStore } from "./rebac.ts";
import {
  extractNormalizedActorDid,
  isValidOrbDid,
  normalizeOrbPrincipal,
  OrbAuthError,
  OrbError,
  OrbValidationError,
} from "./types.ts";

const AUTHORIZED_ROW_BRAND: unique symbol = Symbol("orbit.AuthorizedRow");

/**
 * Unforgeable object capability witnessing that `actorDid` satisfied the Zanzibar
 * ReBAC guard on `row`'s persisted scope (`scopeType:scopeId`).
 *
 * Row-mutating and tuple-minting helpers accept `AuthorizedRow<T>` so existing rows
 * cannot be overwritten, deleted, retagged, or linked via caller-supplied scope IDs
 * without authorizing the persisted row itself.
 */
export interface AuthorizedRow<T = Record<string, unknown>> {
  readonly [AUTHORIZED_ROW_BRAND]: true;
  readonly row: T;
  readonly actorDid: string;
  readonly scopeType: string;
  readonly scopeId: string;
}

export interface AuthorizeExistingRowOptions<T = Record<string, unknown>> {
  readonly rebac: RebacStore | undefined;
  readonly actorDid: string | null;
  readonly row: T;
  readonly guard: { readonly objectType: string; readonly relation: string };
  readonly scopeId?: string | null;
  readonly operation?: string;
  readonly systemId?: string;
  /**
   * When true, actors holding `system#<systemFallbackRelation ?? guard.relation>`
   * or `system#superadmin` are also authorized.
   */
  readonly allowSystemFallback?: boolean;
  readonly systemFallbackRelation?: string;
  /**
   * Optional caller-claimed scope assertion: for non-system actors, the row's
   * persisted `scopeId` must be non-empty and match `expectedScopeId`.
   */
  readonly expectedScopeId?: string | null;
}

export function isAuthorizedRow<T = Record<string, unknown>>(
  value: unknown,
): value is AuthorizedRow<T> {
  return Boolean(
    value &&
    typeof value === "object" &&
    (value as Record<symbol, unknown>)[AUTHORIZED_ROW_BRAND] === true,
  );
}

/**
 * Verifies Zanzibar ReBAC authorization against an existing row's persisted scope
 * and mints a frozen `AuthorizedRow<T>` capability token on success.
 */
export function authorizeExistingRow<T>(
  options: AuthorizeExistingRowOptions<T>,
): AuthorizedRow<T> {
  const opName = options.operation ?? "mutation";
  const actorDid =
    typeof options.actorDid === "string" ? options.actorDid.trim() : "";
  if (!actorDid) {
    throw new OrbAuthError(`Authentication required for operation '${opName}'`);
  }
  const systemId = options.systemId ?? "default";
  const persistedScope =
    options.guard.objectType === "system"
      ? systemId
      : typeof options.scopeId === "string"
        ? options.scopeId
        : "";

  if (!options.rebac) {
    return Object.freeze({
      [AUTHORIZED_ROW_BRAND]: true as const,
      row: options.row,
      actorDid,
      scopeType: options.guard.objectType,
      scopeId: persistedScope,
    });
  }

  const fallbackRel = options.systemFallbackRelation ?? options.guard.relation;
  const hasSystemAuth =
    options.rebac.check("did", actorDid, fallbackRel, "system", systemId) ||
    options.rebac.check("did", actorDid, "superadmin", "system", systemId);

  if (!persistedScope) {
    if (hasSystemAuth) {
      return Object.freeze({
        [AUTHORIZED_ROW_BRAND]: true as const,
        row: options.row,
        actorDid,
        scopeType: "system",
        scopeId: systemId,
      });
    }
    throw new OrbAuthError(
      `Missing scope '${options.guard.objectType}' for operation '${opName}'`,
    );
  }

  if (
    options.expectedScopeId !== undefined &&
    !(Boolean(options.allowSystemFallback) && hasSystemAuth)
  ) {
    if (
      !options.expectedScopeId ||
      persistedScope !== options.expectedScopeId
    ) {
      throw new OrbAuthError(
        `Forbidden: row belongs to '${options.guard.objectType}:${persistedScope}', not authorized scope '${options.expectedScopeId ?? ""}' for '${opName}'`,
      );
    }
  }

  const allowed =
    options.rebac.check(
      "did",
      actorDid,
      options.guard.relation,
      options.guard.objectType,
      persistedScope,
    ) ||
    (Boolean(options.allowSystemFallback) && hasSystemAuth);

  if (!allowed) {
    throw new OrbAuthError(
      `Forbidden: ${actorDid} lacks ${options.guard.relation} on ${options.guard.objectType}:${persistedScope} for '${opName}'`,
    );
  }

  return Object.freeze({
    [AUTHORIZED_ROW_BRAND]: true as const,
    row: options.row,
    actorDid,
    scopeType: options.guard.objectType,
    scopeId: persistedScope,
  });
}

export type OrbOperationKind = "upsert" | "delete" | "custom";

export interface OrbOwnerTupleSpec {
  readonly objectType: string;
  readonly relation: string;
  readonly subjectType: string;
  readonly subjectCol: string;
}

export type OrbArgRule =
  | { readonly kind: "nonEmptyString" }
  | { readonly kind: "trimmedDid" }
  | {
      readonly kind: "enumValues";
      readonly values: readonly string[];
      readonly optional?: boolean;
      readonly authError?: boolean;
    };

export interface OrbArgRuleEntry {
  readonly field: string;
  readonly rule: OrbArgRule;
}

export interface OrbOperationSpec {
  readonly name: string;
  readonly group?: string;
  readonly description?: string;
  readonly kind: OrbOperationKind;
  readonly table?: string;
  readonly pk?: string;
  readonly lockedCols?: readonly string[];
  readonly scopeCol?: string;
  readonly ownerTuple?: OrbOwnerTupleSpec;
  readonly argRules?: readonly OrbArgRuleEntry[];
  readonly validateInput?: (
    input: Record<string, unknown>,
  ) => Record<string, unknown>;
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
  readonly reason?: string | null;
  readonly before: Record<string, unknown> | null;
  readonly after: Record<string, unknown> | null;
}

const APPEND_ONLY_AUDIT_TABLES = new Set(["audit_log", "orbit_audit_log"]);
const INTERNAL_ORBIT_TABLES = new Set([
  "_orbit_revisions",
  "_orbit_migrations",
]);

/**
 * Verifies at runtime that a SQL write statement executed during `op` conforms
 * to Lean 4's `MutationSpec` invariants:
 * 1. `audit_log` and `orbit_audit_log` are strictly append-only (never `UPDATE` or `DELETE`,
 *    and only inserted when `op.audits` is true or explicitly declared in `op.writes`).
 * 2. Every mutated non-internal table is declared in `op.writes`.
 */
export function assertOrbOperationSqlWrite(
  op: OrbOperationSpec,
  write: SqlWriteInfo,
  appendOnlyTables?: ReadonlySet<string>,
): void {
  if (APPEND_ONLY_AUDIT_TABLES.has(write.table)) {
    if (write.verb !== "INSERT") {
      throw new OrbError(
        "forbidden",
        `Illegal ${write.verb} on append-only audit table '${write.table}' during operation '${op.name}'`,
      );
    }
    if (!op.audits && !op.writes.includes(write.table)) {
      throw new OrbError(
        "forbidden",
        `Unaudited operation '${op.name}' unexpectedly wrote to '${write.table}'`,
      );
    }
    return;
  }
  if (appendOnlyTables?.has(write.table) && write.verb !== "INSERT") {
    throw new OrbError(
      "forbidden",
      `Illegal ${write.verb} on append-only table '${write.table}' during operation '${op.name}'`,
    );
  }
  if (INTERNAL_ORBIT_TABLES.has(write.table)) {
    return;
  }
  if (!op.writes.includes(write.table)) {
    throw new OrbError(
      "forbidden",
      `Operation '${op.name}' (${op.kind}) mutated undeclared table '${write.table}' (${write.verb}); declared writes: [${op.writes.join(", ")}]`,
    );
  }
}

function extractInputAuditReason(rawInput: unknown): string | null {
  if (!rawInput || typeof rawInput !== "object") return null;
  const candidate = (rawInput as Record<string, unknown>).audit_reason;
  if (typeof candidate !== "string") return null;
  const trimmed = candidate.trim();
  return trimmed.length > 0 ? trimmed : null;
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
 * (e.g. a status column exclusively governed by a verified domain state machine)
 * on an existing row.
 */
export class OrbLockedColumnError extends OrbError {
  readonly table: string;
  readonly column: string;

  constructor(table: string, column: string) {
    super(
      "locked_column",
      `Cannot overwrite locked column '${table}.${column}' via upsert; use its dedicated state-machine operation`,
      { status: 400 },
    );
    this.name = "OrbLockedColumnError";
    this.table = table;
    this.column = column;
  }
}

function defaultResolveActorDid(principal: unknown): string | null {
  return extractNormalizedActorDid(principal);
}

function wrapNormalizedResolveActorDid<TPrincipal>(
  resolver: ((principal: TPrincipal) => string | null) | undefined,
): (principal: TPrincipal) => string | null {
  const base = resolver ?? defaultResolveActorDid;
  return (principal: TPrincipal): string | null => {
    const raw = base(normalizeOrbPrincipal(principal));
    if (typeof raw !== "string") return null;
    const trimmed = raw.trim();
    return trimmed.length > 0 ? trimmed : null;
  };
}

function normalizeContextPrincipal<
  TPrincipal,
  TViewName extends string,
  TEnv,
  TSchema extends OrbSchema,
>(
  ctx: OrbContext<TPrincipal, TViewName, TEnv, TSchema>,
): OrbContext<TPrincipal, TViewName, TEnv, TSchema> {
  const normalized = normalizeOrbPrincipal(ctx.principal);
  return normalized === ctx.principal ? ctx : { ...ctx, principal: normalized };
}

/**
 * Runs the operation's AOT-compiled `validateInput` function (or interprets
 * declarative `argRules` with zero `eval`/`new Function` when constructed in tests)
 * before any guard, hook, or handler executes.
 */
export function applyOrbOperationInputValidation(
  op: OrbOperationSpec,
  input: Record<string, unknown>,
): Record<string, unknown> {
  if (op.validateInput) {
    return op.validateInput(input);
  }
  if (!op.argRules || op.argRules.length === 0) {
    return input;
  }
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new OrbValidationError([
      { message: `Expected object input for '${op.name}'` },
    ]);
  }
  let out = input;
  for (const { field, rule } of op.argRules) {
    const val = out[field];
    if (rule.kind === "nonEmptyString") {
      if (typeof val !== "string") {
        throw new OrbValidationError([
          { path: [field], message: "Expected non-empty string" },
        ]);
      }
      const trimmed = val.trim();
      if (trimmed.length === 0) {
        throw new OrbValidationError([
          { path: [field], message: "Expected non-empty string" },
        ]);
      }
      if (trimmed !== val) {
        if (out === input) out = { ...input };
        out[field] = trimmed;
      }
    } else if (rule.kind === "trimmedDid") {
      if (typeof val !== "string") {
        throw new OrbValidationError([
          { path: [field], message: "Expected valid DID string" },
        ]);
      }
      const trimmed = val.trim();
      if (!isValidOrbDid(trimmed)) {
        throw new OrbValidationError([
          { path: [field], message: `Invalid DID '${trimmed}'` },
        ]);
      }
      if (trimmed !== val) {
        if (out === input) out = { ...input };
        out[field] = trimmed;
      }
    } else if (rule.kind === "enumValues") {
      if (rule.optional && (val === undefined || val === null)) {
        continue;
      }
      if (typeof val !== "string") {
        if (rule.authError) {
          throw new OrbAuthError(
            `Forbidden: unsupported ${field} '${String(val)}' for '${op.name}'`,
          );
        }
        throw new OrbValidationError([
          {
            path: [field],
            message: `Invalid ${field}: expected one of ${rule.values.join(", ")}`,
          },
        ]);
      }
      const candidate = rule.optional ? val.trim() : val;
      if (!rule.values.includes(candidate)) {
        if (rule.authError) {
          throw new OrbAuthError(
            `Forbidden: unsupported ${field} '${candidate}' for '${op.name}'`,
          );
        }
        throw new OrbValidationError([
          {
            path: [field],
            message: `Invalid ${field} '${candidate}': expected one of ${rule.values.join(", ")}`,
          },
        ]);
      }
      if (candidate !== val) {
        if (out === input) out = { ...input };
        out[field] = candidate;
      }
    }
  }
  return out;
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
    if (typeof raw === "number" && Number.isSafeInteger(raw)) {
      return String(raw);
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
  authorized: AuthorizedRow,
  payload: Record<string, unknown>,
): void {
  if (!lockedCols || lockedCols.length === 0) return;
  for (const col of lockedCols) {
    if (
      Object.hasOwn(payload, col) &&
      payload[col] !== undefined &&
      payload[col] !== authorized.row[col]
    ) {
      throw new OrbLockedColumnError(tableName, col);
    }
  }
}

function updateAuthorizedRow<TSchema extends OrbSchema>(
  db: OrbDatabase<TSchema>,
  table: SQLiteTable,
  tableName: string,
  pkEntry: { propKey: string; column: SQLiteColumn },
  pkName: string,
  pkValue: unknown,
  lockedCols: readonly string[] | undefined,
  authorized: AuthorizedRow,
  payload: Record<string, unknown>,
): void {
  assertNoLockedColumnMutation(tableName, lockedCols, authorized, payload);
  const updateSet: Record<string, unknown> = {};
  const lockedSet = new Set(lockedCols ?? []);
  for (const [key, val] of Object.entries(payload)) {
    if (key === pkEntry.propKey || key === pkName) continue;
    if (lockedSet.has(key)) continue;
    if (val !== undefined) {
      updateSet[key] = val;
    }
  }
  if (Object.keys(updateSet).length > 0) {
    db.update(table)
      .set(updateSet as never)
      .where(eq(pkEntry.column, pkValue))
      .run();
  }
}

function deleteAuthorizedRow<TSchema extends OrbSchema>(
  db: OrbDatabase<TSchema>,
  table: SQLiteTable,
  pkColumn: SQLiteColumn,
  pkValue: unknown,
  _authorized: AuthorizedRow,
): void {
  db.delete(table).where(eq(pkColumn, pkValue)).run();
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
  const scopeEntry = op.scopeCol
    ? findColumnBySqlName(table, op.scopeCol)
    : null;
  const ownerSubjEntry = op.ownerTuple
    ? findColumnBySqlName(table, op.ownerTuple.subjectCol)
    : null;
  const hasAuditReasonCol = Boolean(findColumnBySqlName(table, "audit_reason"));

  return {
    async run(rawCtx, rawInput) {
      const ctx = normalizeContextPrincipal(rawCtx);
      const actorDid = resolveActorDid(ctx.principal);
      if (!actorDid) {
        throw new OrbAuthError(
          `Authentication required for operation '${op.name}'`,
        );
      }

      const auditReason = extractInputAuditReason(rawInput);
      let input =
        rawInput && typeof rawInput === "object" && !Array.isArray(rawInput)
          ? { ...(rawInput as Record<string, unknown>) }
          : {};
      if (!hasAuditReasonCol && "audit_reason" in input) {
        delete input.audit_reason;
      }
      input = applyOrbOperationInputValidation(op, input);
      if (hook?.prepare) {
        input = hook.prepare(ctx, input);
        if (!hasAuditReasonCol && "audit_reason" in input) {
          delete input.audit_reason;
        }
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

      const scopePropKey = op.scopeCol
        ? (scopeEntry?.propKey ?? op.scopeCol)
        : null;
      const existingScope =
        existing !== null
          ? op.guard.objectType === "system"
            ? systemId
            : op.scopeCol && scopePropKey
              ? (() => {
                  const raw = existing[scopePropKey] ?? existing[op.scopeCol];
                  if (typeof raw === "string") return raw;
                  if (typeof raw === "number" && Number.isSafeInteger(raw)) {
                    return String(raw);
                  }
                  return "";
                })()
              : ""
          : null;

      let authorizedExisting: AuthorizedRow | null = null;
      let guardResult: { actorDid: string; scopeType: string; scopeId: string };
      if (existing === null) {
        guardResult = enforceOperationGuard(
          ctx.rebac,
          actorDid,
          op,
          input,
          systemId,
          { allowSuperadminFallback: true },
        );
      } else {
        authorizedExisting = authorizeExistingRow({
          rebac: ctx.rebac,
          actorDid,
          row: existing,
          guard: op.guard,
          scopeId: existingScope,
          operation: op.name,
          systemId,
        });
        guardResult = {
          actorDid: authorizedExisting.actorDid,
          scopeType: authorizedExisting.scopeType,
          scopeId: authorizedExisting.scopeId,
        };
        if (op.scopeCol && scopePropKey && existingScope !== null) {
          const hasInputScope =
            Object.hasOwn(input, op.scopeCol) ||
            (scopePropKey !== op.scopeCol &&
              Object.hasOwn(input, scopePropKey));
          const rawInputScope = Object.hasOwn(input, op.scopeCol)
            ? input[op.scopeCol]
            : input[scopePropKey];
          if (hasInputScope && rawInputScope !== undefined) {
            const inputScope =
              typeof rawInputScope === "string" ? rawInputScope : "";
            if (inputScope !== existingScope) {
              guardResult = enforceOperationGuard(
                ctx.rebac,
                actorDid,
                op,
                { ...input, [op.scopeCol]: inputScope },
                systemId,
              );
            }
          }
        }
      }

      if (authorizedExisting) {
        assertNoLockedColumnMutation(
          tableName,
          op.lockedCols,
          authorizedExisting,
          input,
        );
      }

      let payload = input;
      if (hook?.before) {
        const modified = await hook.before(
          ctx,
          payload,
          authorizedExisting ? authorizedExisting.row : null,
        );
        if (modified && typeof modified === "object") {
          payload = modified;
        }
      }

      if (
        authorizedExisting &&
        op.scopeCol &&
        scopePropKey &&
        existingScope !== null
      ) {
        const hasPayloadScope =
          Object.hasOwn(payload, op.scopeCol) ||
          (scopePropKey !== op.scopeCol &&
            Object.hasOwn(payload, scopePropKey));
        const rawPayloadScope = Object.hasOwn(payload, op.scopeCol)
          ? payload[op.scopeCol]
          : payload[scopePropKey];
        if (hasPayloadScope && rawPayloadScope !== undefined) {
          const payloadScope =
            typeof rawPayloadScope === "string" ? rawPayloadScope : "";
          if (payloadScope !== existingScope) {
            guardResult = enforceOperationGuard(
              ctx.rebac,
              actorDid,
              op,
              { ...payload, [op.scopeCol]: payloadScope },
              systemId,
            );
          }
        }
      }

      const { actorDid: verifiedActor, scopeType, scopeId } = guardResult;

      if (authorizedExisting) {
        updateAuthorizedRow(
          ctx.db,
          table,
          tableName,
          pkEntry,
          pkName,
          pkValue,
          op.lockedCols,
          authorizedExisting,
          payload,
        );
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

      if (op.ownerTuple && ctx.rebac) {
        const prevRaw =
          existing !== null
            ? ((ownerSubjEntry
                ? existing[ownerSubjEntry.propKey]
                : undefined) ?? existing[op.ownerTuple.subjectCol])
            : null;
        const prevSubj =
          typeof prevRaw === "string" && prevRaw.length > 0 ? prevRaw : null;
        const nextRaw =
          (ownerSubjEntry ? after[ownerSubjEntry.propKey] : undefined) ??
          after[op.ownerTuple.subjectCol];
        const nextSubj =
          typeof nextRaw === "string" && nextRaw.length > 0 ? nextRaw : null;
        if (prevSubj && prevSubj !== nextSubj) {
          ctx.rebac.revoke({
            objectType: op.ownerTuple.objectType,
            objectId: String(pkValue),
            relation: op.ownerTuple.relation,
            subjectType: op.ownerTuple.subjectType,
            subjectId: prevSubj,
          });
        }
        if (nextSubj) {
          ctx.rebac.grant(
            {
              objectType: op.ownerTuple.objectType,
              objectId: String(pkValue),
              relation: op.ownerTuple.relation,
              subjectType: op.ownerTuple.subjectType,
              subjectId: nextSubj,
            },
            verifiedActor,
          );
        }
      }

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
            reason: auditReason,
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
          reason: auditReason,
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
  const scopeEntry = op.scopeCol
    ? findColumnBySqlName(table, op.scopeCol)
    : null;
  const ownerSubjEntry = op.ownerTuple
    ? findColumnBySqlName(table, op.ownerTuple.subjectCol)
    : null;

  return {
    async run(rawCtx, rawInput) {
      const ctx = normalizeContextPrincipal(rawCtx);
      const actorDid = resolveActorDid(ctx.principal);
      if (!actorDid) {
        throw new OrbAuthError(
          `Authentication required for operation '${op.name}'`,
        );
      }

      const auditReason = extractInputAuditReason(rawInput);
      let input =
        rawInput && typeof rawInput === "object" && !Array.isArray(rawInput)
          ? { ...(rawInput as Record<string, unknown>) }
          : { [pkName]: rawInput };
      input = applyOrbOperationInputValidation(op, input);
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

      let authorizedExisting: AuthorizedRow | null = null;
      let guardResult: { actorDid: string; scopeType: string; scopeId: string };
      if (existing !== null) {
        const scopePropKey = op.scopeCol
          ? (scopeEntry?.propKey ?? op.scopeCol)
          : null;
        const existingScope =
          op.guard.objectType === "system"
            ? systemId
            : op.scopeCol && scopePropKey
              ? (() => {
                  const raw = existing[scopePropKey] ?? existing[op.scopeCol];
                  if (typeof raw === "string") return raw;
                  if (typeof raw === "number" && Number.isSafeInteger(raw)) {
                    return String(raw);
                  }
                  return "";
                })()
              : "";
        authorizedExisting = authorizeExistingRow({
          rebac: ctx.rebac,
          actorDid,
          row: existing,
          guard: op.guard,
          scopeId: existingScope,
          operation: op.name,
          systemId,
        });
        guardResult = {
          actorDid: authorizedExisting.actorDid,
          scopeType: authorizedExisting.scopeType,
          scopeId: authorizedExisting.scopeId,
        };
        if (op.scopeCol && scopePropKey) {
          const hasInputScope =
            Object.hasOwn(input, op.scopeCol) ||
            (scopePropKey !== op.scopeCol &&
              Object.hasOwn(input, scopePropKey));
          const rawInputScope = Object.hasOwn(input, op.scopeCol)
            ? input[op.scopeCol]
            : input[scopePropKey];
          if (hasInputScope && rawInputScope !== undefined) {
            const inputScope =
              typeof rawInputScope === "string" ? rawInputScope : "";
            if (inputScope !== existingScope) {
              enforceOperationGuard(
                ctx.rebac,
                actorDid,
                op,
                { ...input, [op.scopeCol]: inputScope },
                systemId,
              );
            }
          }
        }
      } else {
        guardResult = enforceOperationGuard(
          ctx.rebac,
          actorDid,
          op,
          input,
          systemId,
        );
      }
      const { actorDid: verifiedActor, scopeType, scopeId } = guardResult;

      if (hook?.before) {
        await hook.before(
          ctx,
          input,
          authorizedExisting ? authorizedExisting.row : null,
        );
      }

      if (authorizedExisting) {
        deleteAuthorizedRow(
          ctx.db,
          table,
          pkEntry.column,
          pkValue,
          authorizedExisting,
        );
        if (existing && op.ownerTuple && ctx.rebac) {
          const prevRaw =
            (ownerSubjEntry ? existing[ownerSubjEntry.propKey] : undefined) ??
            existing[op.ownerTuple.subjectCol];
          const prevSubj =
            typeof prevRaw === "string" && prevRaw.length > 0 ? prevRaw : null;
          if (prevSubj) {
            ctx.rebac.revoke({
              objectType: op.ownerTuple.objectType,
              objectId: String(pkValue),
              relation: op.ownerTuple.relation,
              subjectType: op.ownerTuple.subjectType,
              subjectId: prevSubj,
            });
          }
        }
      }

      const result = {
        deleted: authorizedExisting !== null,
        id: String(pkValue),
      };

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
            reason: auditReason,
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
          reason: auditReason,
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
    async run(rawCtx, rawInput) {
      const ctx = normalizeContextPrincipal(rawCtx);
      const actorDid = resolveActorDid(ctx.principal);
      if (!method.public && !actorDid) {
        throw new OrbAuthError(
          `Authentication required for operation '${op.name}'`,
        );
      }
      const isObjectInput = Boolean(
        rawInput && typeof rawInput === "object" && !Array.isArray(rawInput),
      );
      const baseRecord = isObjectInput
        ? { ...(rawInput as Record<string, unknown>) }
        : {};
      const validatedInput = applyOrbOperationInputValidation(op, baseRecord);
      const guardInput = hook?.prepare
        ? hook.prepare(ctx, validatedInput)
        : validatedInput;
      if (!method.public) {
        enforceOperationGuard(ctx.rebac, actorDid, op, guardInput, systemId);
      }
      if (hook?.before) {
        await hook.before(ctx, guardInput, null);
      }
      const result = await method.run(
        ctx,
        isObjectInput ? validatedInput : rawInput,
      );
      if (hook?.after) {
        await hook.after(ctx, guardInput, result, null);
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
  const resolveActorDid = wrapNormalizedResolveActorDid(config.resolveActorDid);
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
