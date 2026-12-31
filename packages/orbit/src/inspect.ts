/**
 * Inspection of any Orb's storage, for infra.harrhy.xyz and `harrhy orb`:
 * table row counts, size, alarm and KV state, paged rows, and hardened ad-hoc
 * SQL queries (read-only by default, explicit DML-only write opt-in with
 * dry-run rollback and OrbRuntime view cache invalidation).
 * Installed as an `inspect` RPC method on every Orb class so no Orb writes its own.
 */

export type ScalarParam = string | number | boolean | null;

export type InspectQuery =
  | { kind: "summary" }
  | { kind: "rows"; table: string; offset: number; limit: number }
  | {
      kind: "sql";
      sql: string;
      params?: ScalarParam[];
      limit?: number;
      allowWrite?: boolean;
      dryRun?: boolean;
    };

export interface OrbSummary {
  sizeBytes: number;
  alarmAt: number | null;
  tables: { name: string; rows: number }[];
  kv: { key: string; value: unknown }[];
}

export interface TableRows {
  table: string;
  columns: string[];
  rows: unknown[][];
  total: number;
  offset: number;
  limit: number;
}

export interface SqlInspectResult {
  columns: string[];
  rows: unknown[][];
  rowsRead: number;
  rowsWritten: number;
  truncated: boolean;
  dryRun: boolean;
  durationMs: number;
}

export class InspectSqlError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "InspectSqlError";
    this.status = status;
  }
}

/** The parts of a Durable Object's storage this reads (structural, so it needs no Workers types). */
interface InspectCursor {
  toArray(): Record<string, unknown>[];
  one(): Record<string, unknown>;
  raw(): Iterable<unknown[]>;
  readonly columnNames: string[];
  readonly rowsRead?: number;
  readonly rowsWritten?: number;
}
interface InspectSql {
  exec(query: string, ...bindings: unknown[]): InspectCursor;
  readonly databaseSize: number;
}
export interface InspectableState {
  storage: {
    sql: InspectSql;
    list(options: { limit: number }): Promise<Map<string, unknown>>;
    getAlarm(): Promise<number | null>;
    transactionSync?<T>(closure: () => T): T;
  };
}

const MAX_ROWS = 200;
const MAX_SQL_LIMIT = 1_000;
const DEFAULT_SQL_LIMIT = 200;
const MAX_SQL_LENGTH = 16 * 1024;
const MAX_SQL_PARAMS = 64;
const MAX_SQL_PARAMS_BYTES = 256 * 1024;
const MAX_SQL_OUTPUT_BYTES = 2 * 1024 * 1024;
const KV_LIMIT = 200;

interface SqlToken {
  kind: "word" | "string" | "ident" | "number" | "param" | "punct";
  raw: string;
  upper: string;
}

const UNCONDITIONAL_FORBIDDEN_WORDS = new Set([
  "ATTACH",
  "DETACH",
  "VACUUM",
  "REINDEX",
  "LOAD_EXTENSION",
  "FTS3_TOKENIZER",
  "ZEROBLOB",
  "RANDOMBLOB",
]);

const READ_ONLY_FORBIDDEN_WORDS = new Set([
  "INSERT",
  "UPDATE",
  "DELETE",
  "REPLACE",
  "DROP",
  "ALTER",
  "CREATE",
  "TRUNCATE",
  "MERGE",
  "RETURNING",
  "BEGIN",
  "COMMIT",
  "END",
  "ROLLBACK",
  "SAVEPOINT",
  "RELEASE",
  "ANALYZE",
]);

const WRITE_FORBIDDEN_WORDS = new Set([
  "DROP",
  "ALTER",
  "CREATE",
  "TRUNCATE",
  "PRAGMA",
  "BEGIN",
  "COMMIT",
  "END",
  "ROLLBACK",
  "SAVEPOINT",
  "RELEASE",
  "ANALYZE",
]);

const ALLOWED_READ_PRAGMAS = new Set([
  "TABLE_INFO",
  "TABLE_XINFO",
  "TABLE_LIST",
  "INDEX_LIST",
  "INDEX_INFO",
  "INDEX_XINFO",
  "FOREIGN_KEY_LIST",
]);

const PROTECTED_WRITE_TABLES = new Set([
  "audit_log",
  "orbit_audit_log",
  "_orbit_migrations",
]);

/**
 * Tokenize a SQLite statement, stripping whitespace and comments while
 * preserving quoted strings and quoted identifiers accurately.
 */
export function tokenizeSql(input: string): SqlToken[] {
  const tokens: SqlToken[] = [];
  const len = input.length;
  let i = 0;

  while (i < len) {
    const ch = input[i]!;

    // Whitespace
    if (ch <= " ") {
      i++;
      continue;
    }

    // Line comment: -- ...
    if (ch === "-" && input[i + 1] === "-") {
      i += 2;
      while (i < len && input[i] !== "\n") i++;
      continue;
    }

    // Block comment: /* ... */
    if (ch === "/" && input[i + 1] === "*") {
      i += 2;
      let closed = false;
      while (i + 1 < len) {
        if (input[i] === "*" && input[i + 1] === "/") {
          i += 2;
          closed = true;
          break;
        }
        i++;
      }
      if (!closed) {
        throw new InspectSqlError(400, "Unclosed block comment in SQL");
      }
      continue;
    }

    // Blob literal: X'...' / x'...'
    if ((ch === "X" || ch === "x") && input[i + 1] === "'") {
      const start = i;
      i += 2;
      let closed = false;
      while (i < len) {
        if (input[i] === "'") {
          i++;
          closed = true;
          break;
        }
        i++;
      }
      if (!closed) {
        throw new InspectSqlError(400, "Unclosed blob literal in SQL");
      }
      const raw = input.slice(start, i);
      tokens.push({ kind: "string", raw, upper: raw.toUpperCase() });
      continue;
    }

    // Single-quoted string literal ('...' with '' escape)
    if (ch === "'") {
      const start = i;
      i++;
      let closed = false;
      while (i < len) {
        if (input[i] === "'") {
          if (input[i + 1] === "'") {
            i += 2;
            continue;
          }
          i++;
          closed = true;
          break;
        }
        i++;
      }
      if (!closed) {
        throw new InspectSqlError(400, "Unclosed string literal in SQL");
      }
      const raw = input.slice(start, i);
      tokens.push({ kind: "string", raw, upper: raw.toUpperCase() });
      continue;
    }

    // Quoted identifiers: "...", `...`, [...]
    if (ch === '"' || ch === "`" || ch === "[") {
      const closeCh = ch === "[" ? "]" : ch;
      const start = i;
      i++;
      let closed = false;
      while (i < len) {
        if (input[i] === closeCh) {
          if (closeCh !== "]" && input[i + 1] === closeCh) {
            i += 2;
            continue;
          }
          i++;
          closed = true;
          break;
        }
        i++;
      }
      if (!closed) {
        throw new InspectSqlError(400, "Unclosed quoted identifier in SQL");
      }
      const raw = input.slice(start, i);
      const inner = raw.slice(1, -1).replaceAll(closeCh + closeCh, closeCh);
      tokens.push({ kind: "ident", raw: inner, upper: inner.toUpperCase() });
      continue;
    }

    // Positional parameter: ? or ?NNN
    if (ch === "?") {
      const start = i;
      i++;
      while (i < len && input[i]! >= "0" && input[i]! <= "9") i++;
      const raw = input.slice(start, i);
      tokens.push({ kind: "param", raw, upper: raw });
      continue;
    }

    // Named parameters (:foo, @foo, $foo) — rejected (DO sql.exec is positional-only)
    if (
      (ch === ":" || ch === "@" || ch === "$") &&
      i + 1 < len &&
      /[A-Za-z_]/.test(input[i + 1]!)
    ) {
      throw new InspectSqlError(
        400,
        "Named SQL parameters are not supported; use positional '?' parameters",
      );
    }

    // Numbers
    if (ch >= "0" && ch <= "9") {
      const start = i;
      i++;
      while (i < len && /[0-9a-fA-FxX._]/.test(input[i]!)) i++;
      const raw = input.slice(start, i);
      tokens.push({ kind: "number", raw, upper: raw.toUpperCase() });
      continue;
    }

    // Bare identifier / keyword
    if (/[A-Za-z_]/.test(ch)) {
      const start = i;
      i++;
      while (i < len && /[A-Za-z0-9_$]/.test(input[i]!)) i++;
      const raw = input.slice(start, i);
      tokens.push({ kind: "word", raw, upper: raw.toUpperCase() });
      continue;
    }

    // Punctuation
    tokens.push({ kind: "punct", raw: ch, upper: ch });
    i++;
  }

  return tokens;
}

/**
 * Redact all string/blob literals from a SQL query for safe audit logging.
 */
export function redactSqlLiterals(input: string): string {
  try {
    const tokens = tokenizeSql(input);
    return tokens
      .map((t) => {
        if (t.kind === "string") return "'?'";
        if (t.kind === "ident") return `"${t.raw.replaceAll('"', '""')}"`;
        return t.raw;
      })
      .join(" ")
      .slice(0, 1024);
  } catch {
    return "<unparseable sql>";
  }
}

function validateScalarParams(params: unknown[] | undefined): ScalarParam[] {
  if (!params || params.length === 0) return [];
  if (!Array.isArray(params)) {
    throw new InspectSqlError(400, "SQL params must be an array");
  }
  if (params.length > MAX_SQL_PARAMS) {
    throw new InspectSqlError(
      400,
      `Too many SQL params (max ${MAX_SQL_PARAMS})`,
    );
  }
  let totalBytes = 0;
  const out: ScalarParam[] = [];
  for (const p of params) {
    if (
      p !== null &&
      typeof p !== "string" &&
      typeof p !== "number" &&
      typeof p !== "boolean"
    ) {
      throw new InspectSqlError(
        400,
        "SQL params must be scalar values (string, number, boolean, or null)",
      );
    }
    if (typeof p === "number" && !Number.isFinite(p)) {
      throw new InspectSqlError(400, "SQL numeric params must be finite");
    }
    totalBytes += typeof p === "string" ? p.length * 2 : 8;
    if (totalBytes > MAX_SQL_PARAMS_BYTES) {
      throw new InspectSqlError(400, "SQL params exceed maximum byte size");
    }
    out.push(p);
  }
  return out;
}

function isProtectedTableName(raw: string): boolean {
  const lower = raw.toLowerCase();
  return PROTECTED_WRITE_TABLES.has(lower) || lower.startsWith("_cf_");
}

function isInternalCfTable(raw: string): boolean {
  return raw.toLowerCase().startsWith("_cf_");
}

export function validateSqlQuery(
  rawSql: string,
  rawParams: unknown[] | undefined,
  options: { allowWrite: boolean },
): { sql: string; params: ScalarParam[]; isWrite: boolean } {
  if (typeof rawSql !== "string") {
    throw new InspectSqlError(400, "SQL query must be a string");
  }
  const trimmed = rawSql.trim();
  if (!trimmed) {
    throw new InspectSqlError(400, "SQL query must not be empty");
  }
  if (trimmed.length > MAX_SQL_LENGTH) {
    throw new InspectSqlError(
      400,
      `SQL query exceeds maximum length (${MAX_SQL_LENGTH} bytes)`,
    );
  }

  const params = validateScalarParams(rawParams);
  const tokens = tokenizeSql(trimmed);
  if (tokens.length === 0) {
    throw new InspectSqlError(400, "SQL query must not be empty");
  }

  // Single-statement invariant: `;` allowed only as the final token.
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i]!.kind === "punct" && tokens[i]!.raw === ";") {
      if (i !== tokens.length - 1) {
        throw new InspectSqlError(
          400,
          "Multiple SQL statements are not allowed",
        );
      }
    }
  }
  const effectiveTokens =
    tokens[tokens.length - 1]!.kind === "punct" &&
    tokens[tokens.length - 1]!.raw === ";"
      ? tokens.slice(0, -1)
      : tokens;
  if (effectiveTokens.length === 0) {
    throw new InspectSqlError(400, "SQL query must not be empty");
  }

  // Unconditional denylist (both read-only and write mode).
  for (const tok of effectiveTokens) {
    if (tok.kind === "word" && UNCONDITIONAL_FORBIDDEN_WORDS.has(tok.upper)) {
      throw new InspectSqlError(
        403,
        `SQL keyword/function '${tok.upper}' is forbidden`,
      );
    }
    if (
      (tok.kind === "word" || tok.kind === "ident") &&
      isInternalCfTable(tok.raw)
    ) {
      throw new InspectSqlError(
        403,
        "Access to internal _cf_* tables is forbidden",
      );
    }
  }

  const first = effectiveTokens[0]!;
  if (first.kind !== "word") {
    throw new InspectSqlError(400, "SQL query must start with a keyword");
  }

  if (!options.allowWrite) {
    // Read-only mode: forbid all mutating/DDL/transaction keywords anywhere in non-literal tokens.
    for (const tok of effectiveTokens) {
      if (tok.kind === "word" && READ_ONLY_FORBIDDEN_WORDS.has(tok.upper)) {
        throw new InspectSqlError(
          403,
          `Mutating keyword '${tok.upper}' is not allowed in read-only mode (pass --write)`,
        );
      }
    }

    if (first.upper === "PRAGMA") {
      // Only allow PRAGMA <allowlisted_name>(<ident_or_string>) with no `=`.
      for (const tok of effectiveTokens) {
        if (tok.kind === "punct" && tok.raw === "=") {
          throw new InspectSqlError(403, "PRAGMA assignments are not allowed");
        }
      }
      const nameTok = effectiveTokens[1];
      if (
        !nameTok ||
        nameTok.kind !== "word" ||
        !ALLOWED_READ_PRAGMAS.has(nameTok.upper)
      ) {
        throw new InspectSqlError(
          403,
          `PRAGMA '${nameTok?.raw ?? ""}' is not allowed in read-only mode`,
        );
      }
      // Allow `PRAGMA table_list` (no args) or `PRAGMA table_info('x')` / `PRAGMA table_info("x")` / `PRAGMA table_info(x)`.
      if (effectiveTokens.length !== 2) {
        const validCall =
          effectiveTokens.length === 5 &&
          effectiveTokens[2]!.kind === "punct" &&
          effectiveTokens[2]!.raw === "(" &&
          (effectiveTokens[3]!.kind === "word" ||
            effectiveTokens[3]!.kind === "ident" ||
            effectiveTokens[3]!.kind === "string") &&
          effectiveTokens[4]!.kind === "punct" &&
          effectiveTokens[4]!.raw === ")";
        if (!validCall) {
          throw new InspectSqlError(
            403,
            "Only simple read-only PRAGMA calls like PRAGMA table_info('table') are allowed",
          );
        }
      }
      return { sql: trimmed, params, isWrite: false };
    }

    if (first.upper === "WITH") {
      const hasRecursive = effectiveTokens.some(
        (t) => t.kind === "word" && t.upper === "RECURSIVE",
      );
      const hasLimit = effectiveTokens.some(
        (t) => t.kind === "word" && t.upper === "LIMIT",
      );
      if (hasRecursive && !hasLimit) {
        throw new InspectSqlError(
          400,
          "WITH RECURSIVE queries require an explicit LIMIT clause",
        );
      }
      return { sql: trimmed, params, isWrite: false };
    }

    if (first.upper === "SELECT" || first.upper === "EXPLAIN") {
      return { sql: trimmed, params, isWrite: false };
    }

    throw new InspectSqlError(
      403,
      `Statement starting with '${first.upper}' is not allowed in read-only mode`,
    );
  }

  // Write mode: DML-only (SELECT/WITH/EXPLAIN/INSERT/UPDATE/DELETE/REPLACE).
  for (const tok of effectiveTokens) {
    if (tok.kind === "word" && WRITE_FORBIDDEN_WORDS.has(tok.upper)) {
      throw new InspectSqlError(
        403,
        `DDL/PRAGMA/transaction keyword '${tok.upper}' is forbidden even with --write`,
      );
    }
  }

  const allowedStarts = new Set([
    "SELECT",
    "WITH",
    "EXPLAIN",
    "INSERT",
    "UPDATE",
    "DELETE",
    "REPLACE",
  ]);
  if (!allowedStarts.has(first.upper)) {
    throw new InspectSqlError(
      403,
      `Statement starting with '${first.upper}' is not allowed`,
    );
  }

  const hasDml = effectiveTokens.some(
    (t) =>
      t.kind === "word" &&
      (t.upper === "INSERT" ||
        t.upper === "UPDATE" ||
        t.upper === "DELETE" ||
        t.upper === "REPLACE"),
  );

  // Protect Lean append-only & migration tables from DML writes.
  if (hasDml) {
    for (const tok of effectiveTokens) {
      if (
        (tok.kind === "word" || tok.kind === "ident") &&
        isProtectedTableName(tok.raw)
      ) {
        throw new InspectSqlError(
          403,
          `Table '${tok.raw}' is protected and cannot be modified via inspect SQL`,
        );
      }
    }
  }

  return { sql: trimmed, params, isWrite: hasDml };
}

function userTables(sql: InspectSql): string[] {
  return sql
    .exec(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name",
    )
    .toArray()
    .map((r) => String(r.name));
}

const quoteIdent = (name: string) => `"${name.replaceAll('"', '""')}"`;

/** Values that survive structured clone and render as text. */
function cell(v: unknown): unknown {
  if (v instanceof ArrayBuffer) return `<${v.byteLength} bytes>`;
  if (ArrayBuffer.isView(v)) return `<${v.byteLength} bytes>`;
  return v;
}

function estimateRowBytes(row: unknown[]): number {
  let bytes = 4;
  for (const v of row) {
    if (typeof v === "string") bytes += v.length * 2 + 4;
    else bytes += 12;
  }
  return bytes;
}

function runWithTransaction<T>(
  storage: InspectableState["storage"],
  fn: () => T,
): T {
  if (typeof storage.transactionSync === "function") {
    return storage.transactionSync(fn);
  }
  // Fallback for node:sqlite test adapters without transactionSync.
  const sp = "_orbit_inspect_sp";
  storage.sql.exec(`SAVEPOINT ${sp}`);
  try {
    const result = fn();
    storage.sql.exec(`RELEASE SAVEPOINT ${sp}`);
    return result;
  } catch (err) {
    try {
      storage.sql.exec(`ROLLBACK TO SAVEPOINT ${sp}`);
      storage.sql.exec(`RELEASE SAVEPOINT ${sp}`);
    } catch {
      // Ignore rollback cleanup failure; rethrow original error.
    }
    throw err;
  }
}

class DryRunRollback extends Error {
  readonly result: SqlInspectResult;
  constructor(result: SqlInspectResult) {
    super("dry-run rollback");
    this.result = result;
  }
}

export interface InspectRuntimeHook {
  onInspectWrite?: () => void;
}

export async function inspectStorage(
  ctx: InspectableState,
  q: InspectQuery,
  hook?: InspectRuntimeHook,
): Promise<OrbSummary | TableRows | SqlInspectResult> {
  const sql = ctx.storage.sql;
  if (q.kind === "sql") {
    const allowWrite = q.allowWrite === true;
    const dryRun = q.dryRun === true;
    const limit = Math.max(
      1,
      Math.min(
        MAX_SQL_LIMIT,
        Math.trunc(q.limit ?? DEFAULT_SQL_LIMIT) || DEFAULT_SQL_LIMIT,
      ),
    );
    const validated = validateSqlQuery(q.sql, q.params, { allowWrite });
    const startMs = Date.now();

    const execute = (): SqlInspectResult => {
      const cursor = sql.exec(validated.sql, ...validated.params);
      const columns = [...cursor.columnNames];
      const rows: unknown[][] = [];
      let truncated = false;
      let outputBytes = 0;

      for (const rawRow of cursor.raw()) {
        if (rows.length >= limit) {
          truncated = true;
          break;
        }
        const mapped = rawRow.map(cell);
        outputBytes += estimateRowBytes(mapped);
        if (outputBytes > MAX_SQL_OUTPUT_BYTES && rows.length > 0) {
          truncated = true;
          break;
        }
        rows.push(mapped);
      }

      const rowsWritten = cursor.rowsWritten ?? 0;
      const rowsRead = cursor.rowsRead ?? rows.length;
      if (!allowWrite && rowsWritten > 0) {
        throw new InspectSqlError(
          403,
          "Read-only SQL attempted to modify rows; rolled back",
        );
      }

      const result: SqlInspectResult = {
        columns,
        rows,
        rowsRead,
        rowsWritten,
        truncated,
        dryRun,
        durationMs: Math.max(0, Date.now() - startMs),
      };

      if (dryRun) {
        throw new DryRunRollback(result);
      }
      return result;
    };

    try {
      const result = runWithTransaction(ctx.storage, execute);
      if (result.rowsWritten > 0 || (allowWrite && validated.isWrite)) {
        hook?.onInspectWrite?.();
      }
      return result;
    } catch (err) {
      if (err instanceof DryRunRollback) {
        return err.result;
      }
      throw err;
    }
  }

  const tables = userTables(sql);
  if (q.kind === "summary") {
    const kv: { key: string; value: unknown }[] = [];
    for (const [key, value] of await ctx.storage.list({ limit: KV_LIMIT })) {
      kv.push({ key, value: cell(value) });
    }
    return {
      sizeBytes: sql.databaseSize,
      alarmAt: await ctx.storage.getAlarm(),
      tables: tables.map((name) => ({
        name,
        rows: Number(
          sql.exec(`SELECT count(*) AS n FROM ${quoteIdent(name)}`).one().n,
        ),
      })),
      kv,
    };
  }
  // Only names read from sqlite_master reach the query.
  if (!tables.includes(q.table)) throw new Error(`unknown table: ${q.table}`);
  const limit = Math.max(1, Math.min(MAX_ROWS, Math.trunc(q.limit) || 50));
  const offset = Math.max(0, Math.trunc(q.offset) || 0);
  const ident = quoteIdent(q.table);
  // Newest first where the table has a rowid; WITHOUT ROWID tables can't.
  let cursor: InspectCursor;
  try {
    cursor = sql.exec(
      `SELECT * FROM ${ident} ORDER BY rowid DESC LIMIT ? OFFSET ?`,
      limit,
      offset,
    );
  } catch {
    cursor = sql.exec(`SELECT * FROM ${ident} LIMIT ? OFFSET ?`, limit, offset);
  }
  const columns = cursor.columnNames;
  const rows: unknown[][] = [];
  for (const r of cursor.raw()) {
    rows.push(r.map(cell));
  }
  const total = Number(sql.exec(`SELECT count(*) AS n FROM ${ident}`).one().n);
  return { table: q.table, columns, rows, total, offset, limit };
}

interface WithCtx {
  ctx: InspectableState;
  runtime?: {
    orb?: { views?: Record<string, unknown> };
    invalidateViews?: (...names: string[]) => void;
  };
  onInspectWrite?: () => void;
}

/** Give each Orb class an `inspect(query)` RPC method. */
export function installInspect(classes: readonly { prototype: object }[]) {
  for (const cls of classes) {
    Object.defineProperty(cls.prototype, "inspect", {
      value(this: WithCtx, q: InspectQuery) {
        return inspectStorage(this.ctx, q, {
          onInspectWrite: () => {
            this.onInspectWrite?.();
            const rt = this.runtime;
            if (rt?.invalidateViews && rt.orb?.views) {
              const names = Object.keys(rt.orb.views);
              if (names.length > 0) rt.invalidateViews(...names);
            }
          },
        });
      },
      configurable: true,
    });
  }
}
