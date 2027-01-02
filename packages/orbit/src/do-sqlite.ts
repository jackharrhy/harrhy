import { is, SQL } from "drizzle-orm";
import {
  drizzle,
  type DrizzleSqliteDODatabase,
} from "drizzle-orm/durable-sqlite";
import {
  getTableConfig,
  SQLiteSyncDialect,
  SQLiteTable,
  type SQLiteColumn,
} from "drizzle-orm/sqlite-core";

import { escapeLikePattern } from "./std.ts";

const sqliteDialect = new SQLiteSyncDialect();

export { escapeLikePattern };

export interface DurableSqlCursor {
  readonly columnNames: string[];
  readonly rowsRead: number;
  readonly rowsWritten: number;
  raw(): IterableIterator<unknown[]>;
  toArray(): Array<Record<string, unknown>>;
  [Symbol.iterator](): IterableIterator<Record<string, unknown>>;
}

export interface DurableSqlStorage {
  exec(query: string, ...bindings: unknown[]): DurableSqlCursor;
}

export interface NodeSqliteStatement {
  all(...params: unknown[]): Array<Record<string, unknown>>;
  run(...params: unknown[]): {
    changes: number | bigint;
    lastInsertRowid: number | bigint;
  };
  columns?(): Array<{ name: string }>;
}

export interface NodeSqliteDatabase {
  prepare(sql: string): NodeSqliteStatement;
  exec(sql: string): unknown;
}

export type SqlWriteVerb = "INSERT" | "UPDATE" | "DELETE";

export interface SqlWriteInfo {
  readonly verb: SqlWriteVerb;
  readonly table: string;
}

export interface NodeSqlStorageOptions {
  readonly onSqlWrite?: (info: SqlWriteInfo) => void;
}

export type OrbStorageInput =
  | DurableSqlStorage
  | { readonly sql: DurableSqlStorage }
  | NodeSqliteDatabase;

const READER_SQL_RE = /^\s*(SELECT|PRAGMA|WITH|EXPLAIN)\b/i;
const RETURNING_RE = /\bRETURNING\b/i;
const INSERT_PREFIX_RE = /^(?:INSERT(?:\s+OR\s+\w+)?|REPLACE)\s+INTO\s+/i;
const UPDATE_PREFIX_RE = /^UPDATE(?:\s+OR\s+\w+)?\s+/i;
const DELETE_PREFIX_RE = /^DELETE\s+FROM\s+/i;

function stripLeadingSqlTrivia(sql: string): string {
  return sql.replace(/^(?:\s|--[^\r\n]*(?:\r?\n|$)|\/\*[\s\S]*?\*\/)+/, "");
}

function parseLeadingSqlIdent(
  src: string,
): { ident: string; rest: string } | null {
  const s = src.trimStart();
  if (s.startsWith('"')) {
    let i = 1;
    let out = "";
    while (i < s.length) {
      if (s[i] === '"') {
        if (s[i + 1] === '"') {
          out += '"';
          i += 2;
          continue;
        }
        return { ident: out, rest: s.slice(i + 1) };
      }
      out += s[i];
      i += 1;
    }
    return null;
  }
  if (s.startsWith("`")) {
    const end = s.indexOf("`", 1);
    return end === -1
      ? null
      : { ident: s.slice(1, end), rest: s.slice(end + 1) };
  }
  if (s.startsWith("[")) {
    const end = s.indexOf("]", 1);
    return end === -1
      ? null
      : { ident: s.slice(1, end), rest: s.slice(end + 1) };
  }
  const match = /^([A-Za-z_][\w$]*)/.exec(s);
  return match ? { ident: match[1]!, rest: s.slice(match[0].length) } : null;
}

function parseSqlTargetTable(afterVerb: string): string | null {
  const first = parseLeadingSqlIdent(afterVerb);
  if (!first) return null;
  const afterFirst = first.rest.trimStart();
  if (afterFirst.startsWith(".")) {
    const second = parseLeadingSqlIdent(afterFirst.slice(1));
    return second ? second.ident : null;
  }
  return first.ident;
}

function parseSqlWrite(statement: string): SqlWriteInfo | null {
  const cleaned = stripLeadingSqlTrivia(statement);
  const ins = INSERT_PREFIX_RE.exec(cleaned);
  if (ins) {
    const table = parseSqlTargetTable(cleaned.slice(ins[0].length));
    return table ? { verb: "INSERT", table } : null;
  }
  const upd = UPDATE_PREFIX_RE.exec(cleaned);
  if (upd) {
    const table = parseSqlTargetTable(cleaned.slice(upd[0].length));
    return table ? { verb: "UPDATE", table } : null;
  }
  const del = DELETE_PREFIX_RE.exec(cleaned);
  if (del) {
    const table = parseSqlTargetTable(cleaned.slice(del[0].length));
    return table ? { verb: "DELETE", table } : null;
  }
  return null;
}

function notifySqlWrite(
  statement: string,
  onSqlWrite: ((info: SqlWriteInfo) => void) | undefined,
): void {
  if (!onSqlWrite) return;
  const info = parseSqlWrite(statement);
  if (info) {
    onSqlWrite(info);
  }
}

function isDurableSqlStorage(value: unknown): value is DurableSqlStorage {
  return (
    Boolean(value) &&
    typeof value === "object" &&
    typeof (value as DurableSqlStorage).exec === "function" &&
    typeof (value as NodeSqliteDatabase).prepare !== "function"
  );
}

function isStorageWrapper(
  value: unknown,
): value is { readonly sql: DurableSqlStorage } {
  return (
    Boolean(value) &&
    typeof value === "object" &&
    "sql" in (value as object) &&
    isDurableSqlStorage((value as { sql?: unknown }).sql)
  );
}

/**
 * Wraps Node 26's built-in `node:sqlite` `DatabaseSync` in the Cloudflare
 * Durable Object `SqlStorage` interface so `drizzle-orm/durable-sqlite` runs
 * identically in both `workerd` Durable Objects and Node unit tests.
 */
function splitTopLevelSqlStatements(sql: string): string[] {
  const out: string[] = [];
  let start = 0;
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i]!;
    if (inSingle) {
      if (ch === "'") {
        if (sql[i + 1] === "'") i++;
        else inSingle = false;
      }
      continue;
    }
    if (inDouble) {
      if (ch === '"') {
        if (sql[i + 1] === '"') i++;
        else inDouble = false;
      }
      continue;
    }
    if (ch === "-" && sql[i + 1] === "-") {
      i += 2;
      while (i < sql.length && sql[i] !== "\n") i++;
      continue;
    }
    if (ch === "/" && sql[i + 1] === "*") {
      i += 2;
      while (i + 1 < sql.length && !(sql[i] === "*" && sql[i + 1] === "/")) i++;
      i++;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
    } else if (ch === '"') {
      inDouble = true;
    } else if (ch === ";") {
      const part = sql.slice(start, i).trim();
      if (part) out.push(part);
      start = i + 1;
    }
  }
  const tail = sql.slice(start).trim();
  if (tail && !/^--[^\n]*$/.test(tail)) out.push(tail);
  return out;
}

export function createNodeSqlStorage(
  db: NodeSqliteDatabase,
  options?: NodeSqlStorageOptions,
): DurableSqlStorage {
  db.exec("PRAGMA foreign_keys = ON");
  return {
    exec(query: string, ...bindings: unknown[]): DurableSqlCursor {
      const trimmed = query.trim();
      if (bindings.length === 0 && trimmed.includes(";")) {
        const statements = splitTopLevelSqlStatements(trimmed);
        if (statements.length > 1) {
          for (const statement of statements) {
            notifySqlWrite(statement, options?.onSqlWrite);
          }
          db.exec(query);
          return makeCursor([], [], 0, 0);
        }
      }
      notifySqlWrite(trimmed, options?.onSqlWrite);
      const stmt = db.prepare(query);
      const isReader =
        READER_SQL_RE.test(trimmed) || RETURNING_RE.test(trimmed);
      if (isReader) {
        const rows = stmt.all(...bindings).map((row) => ({ ...row }));
        const columnNames =
          stmt.columns?.().map((c) => c.name) ??
          (rows[0] ? Object.keys(rows[0]) : []);
        return makeCursor(columnNames, rows, rows.length, 0);
      }
      const res = stmt.run(...bindings);
      return makeCursor([], [], 0, Number(res.changes ?? 0));
    },
  };
}

function makeCursor(
  columnNames: string[],
  rows: Array<Record<string, unknown>>,
  rowsRead: number,
  rowsWritten: number,
): DurableSqlCursor {
  return {
    columnNames,
    rowsRead,
    rowsWritten,
    *raw(): IterableIterator<unknown[]> {
      for (const row of rows) {
        yield columnNames.map((name) => row[name]);
      }
    },
    toArray(): Array<Record<string, unknown>> {
      return rows;
    },
    *[Symbol.iterator](): IterableIterator<Record<string, unknown>> {
      for (const row of rows) {
        yield row;
      }
    },
  };
}

function wrapDurableSqlWithWriteHook(
  sql: DurableSqlStorage,
  onSqlWrite: (info: SqlWriteInfo) => void,
): DurableSqlStorage {
  return {
    exec(query: string, ...bindings: unknown[]): DurableSqlCursor {
      const trimmed = query.trim();
      if (bindings.length === 0 && trimmed.includes(";")) {
        const statements = splitTopLevelSqlStatements(trimmed);
        if (statements.length > 1) {
          for (const statement of statements) {
            notifySqlWrite(statement, onSqlWrite);
          }
          return sql.exec(query, ...bindings);
        }
      }
      notifySqlWrite(trimmed, onSqlWrite);
      return sql.exec(query, ...bindings);
    },
  };
}

export function resolveOrbSqlStorage(
  input: OrbStorageInput,
  options?: NodeSqlStorageOptions,
): DurableSqlStorage {
  if (isStorageWrapper(input)) {
    return options?.onSqlWrite
      ? wrapDurableSqlWithWriteHook(input.sql, options.onSqlWrite)
      : input.sql;
  }
  if (isDurableSqlStorage(input)) {
    return options?.onSqlWrite
      ? wrapDurableSqlWithWriteHook(input, options.onSqlWrite)
      : input;
  }
  return createNodeSqlStorage(input, options);
}

function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

function formatDefaultLiteral(value: unknown): string | null {
  if (value === null) return "NULL";
  if (typeof value === "string") return `'${value.replace(/'/g, "''")}'`;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "boolean") return value ? "1" : "0";
  if (is(value, SQL)) {
    const expr = sqliteDialect.sqlToQuery(value.inlineParams(), "indexes").sql;
    return expr ? `(${expr})` : null;
  }
  return null;
}

function columnDefinitionSql(
  col: SQLiteColumn,
  hasCompositePk: boolean,
): string {
  const parts: string[] = [quoteIdent(col.name), col.getSQLType()];
  if (col.primary && !hasCompositePk) {
    parts.push("PRIMARY KEY");
    if ((col as unknown as { autoIncrement?: boolean }).autoIncrement) {
      parts.push("AUTOINCREMENT");
    }
  }
  if (col.notNull) parts.push("NOT NULL");
  if (col.isUnique) parts.push("UNIQUE");
  if (col.hasDefault && col.default !== undefined) {
    const literal = formatDefaultLiteral(col.default);
    if (literal !== null) parts.push(`DEFAULT ${literal}`);
  }
  return parts.join(" ");
}

export interface CompiledColumnPlan {
  readonly name: string;
  readonly addColumnSql: string;
}

export interface CompiledTablePlan {
  readonly name: string;
  readonly quotedName: string;
  readonly createSql: string;
  readonly columns: readonly CompiledColumnPlan[];
  readonly indexSqls: readonly string[];
}

export interface CompiledSchemaPlan {
  readonly tables: readonly CompiledTablePlan[];
  readonly ddlHash: number;
}

const compiledSchemaCache = new WeakMap<object, CompiledSchemaPlan>();

/** Deterministic 53-bit positive integer hash (safe in JS & SQLite INTEGER). */
function hashStrings53(parts: readonly string[]): number {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (const s of parts) {
    for (let i = 0; i < s.length; i++) {
      const ch = s.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ 0x1f, 2654435761);
    h2 = Math.imul(h2 ^ 0x1f, 1597334677);
  }
  h1 =
    Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^
    Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 =
    Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^
    Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const hash = 4294967296 * (2097151 & h2) + (h1 >>> 0);
  return hash === 0 ? 1 : hash;
}

/**
 * Compiles a Drizzle `sqliteTable` schema into cached DDL statements and a
 * deterministic 53-bit `ddlHash` (memoized per schema object via `WeakMap`).
 */
export function compileDrizzleSchema(
  schema: Record<string, unknown>,
): CompiledSchemaPlan {
  const cached = compiledSchemaCache.get(schema);
  if (cached) return cached;

  const tables: CompiledTablePlan[] = [];
  const hashParts: string[] = [];

  for (const entry of Object.values(schema)) {
    if (!is(entry, SQLiteTable)) continue;
    const cfg = getTableConfig(entry);
    const tableSql = quoteIdent(cfg.name);
    const hasCompositePk = cfg.primaryKeys.length > 0;

    const colDefs = cfg.columns.map((col) =>
      columnDefinitionSql(col, hasCompositePk),
    );
    for (const pk of cfg.primaryKeys) {
      const pkCols = pk.columns.map((c) => quoteIdent(c.name)).join(", ");
      colDefs.push(`PRIMARY KEY (${pkCols})`);
    }
    for (const fk of cfg.foreignKeys) {
      const ref = fk.reference();
      const localCols = ref.columns.map((c) => quoteIdent(c.name)).join(", ");
      const foreignCols = ref.foreignColumns
        .map((c) => quoteIdent(c.name))
        .join(", ");
      const foreignTable = quoteIdent(getTableConfig(ref.foreignTable).name);
      let fkSql = `FOREIGN KEY (${localCols}) REFERENCES ${foreignTable}(${foreignCols})`;
      if (fk.onDelete) fkSql += ` ON DELETE ${fk.onDelete.toUpperCase()}`;
      if (fk.onUpdate) fkSql += ` ON UPDATE ${fk.onUpdate.toUpperCase()}`;
      colDefs.push(fkSql);
    }
    for (const chk of cfg.checks) {
      const expr = sqliteDialect.sqlToQuery(
        chk.value.inlineParams(),
        "indexes",
      ).sql;
      if (expr) {
        colDefs.push(`CONSTRAINT ${quoteIdent(chk.name)} CHECK (${expr})`);
      }
    }

    const createSql = `CREATE TABLE IF NOT EXISTS ${tableSql} (${colDefs.join(", ")}) STRICT`;
    hashParts.push(createSql);

    const columns: CompiledColumnPlan[] = cfg.columns.map((col) => {
      let colSql = columnDefinitionSql(col, true);
      if (col.notNull && !col.hasDefault) {
        const sqlType = col.getSQLType().toLowerCase();
        const fallback =
          sqlType.includes("int") || sqlType.includes("real") ? "0" : "''";
        colSql += ` DEFAULT ${fallback}`;
      }
      return {
        name: col.name,
        addColumnSql: `ALTER TABLE ${tableSql} ADD COLUMN ${colSql}`,
      };
    });

    const indexSqls: string[] = [];
    for (const idx of cfg.indexes) {
      const idxCfg = idx.config;
      const idxCols = idxCfg.columns
        .map((c) => ("name" in c ? quoteIdent(c.name) : ""))
        .filter(Boolean)
        .join(", ");
      if (!idxCols) continue;
      const uniqueSql = idxCfg.unique ? "UNIQUE " : "";
      const idxSql = `CREATE ${uniqueSql}INDEX IF NOT EXISTS ${quoteIdent(idxCfg.name)} ON ${tableSql} (${idxCols})`;
      indexSqls.push(idxSql);
      hashParts.push(idxSql);
    }

    tables.push({
      name: cfg.name,
      quotedName: tableSql,
      createSql,
      columns,
      indexSqls,
    });
  }

  const plan: CompiledSchemaPlan = {
    tables,
    ddlHash: hashStrings53(hashParts),
  };
  compiledSchemaCache.set(schema, plan);
  return plan;
}

export function computeCombinedDdlHash(
  schemas: readonly Record<string, unknown>[],
): number {
  return hashStrings53(
    schemas.map((s) => String(compileDrizzleSchema(s).ddlHash)),
  );
}

/**
 * Synchronizes Drizzle `sqliteTable` definitions to SQLite idempotently:
 * creates missing tables, appends any newly declared columns to pre-existing tables,
 * and ensures all declared indexes exist.
 */
export function syncDrizzleSchema(
  sql: DurableSqlStorage,
  schema: Record<string, unknown>,
): void {
  const plan = compileDrizzleSchema(schema);
  if (plan.tables.length === 0) return;

  const existingTables = new Set<string>();
  const masterRows = sql
    .exec(`SELECT "name" FROM sqlite_master WHERE type = 'table'`)
    .toArray();
  for (const row of masterRows) {
    if (typeof row.name === "string") existingTables.add(row.name);
  }

  for (const tbl of plan.tables) {
    const preExisted = existingTables.has(tbl.name);
    sql.exec(tbl.createSql);

    // Additively reconcile any new columns only on tables that already existed.
    if (preExisted) {
      const existingRows = sql
        .exec(`PRAGMA table_info(${tbl.quotedName})`)
        .toArray();
      const existingNames = new Set(
        existingRows
          .map((r) => (typeof r.name === "string" ? r.name : ""))
          .filter(Boolean),
      );
      for (const col of tbl.columns) {
        if (existingNames.has(col.name)) continue;
        sql.exec(col.addColumnSql);
      }
    }

    for (const idxSql of tbl.indexSqls) {
      sql.exec(idxSql);
    }
  }
}

export function createOrbDrizzle<TSchema extends Record<string, unknown>>(
  sql: DurableSqlStorage,
  schema: TSchema,
): DrizzleSqliteDODatabase<TSchema> {
  return drizzle({ sql } as unknown as Parameters<typeof drizzle>[0], {
    schema,
  });
}
