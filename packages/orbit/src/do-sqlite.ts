import type {
  SqliteDatabaseClient,
  SqliteRunResult,
  SqliteStatement,
} from "remix/data-table/sqlite";
import type { DurableSqlStorage } from "./store.ts";

interface DurableSqlCursor {
  toArray(): Array<Record<string, unknown>>;
  rowsWritten?: number;
}

const TX_CONTROL_RE = /^\s*(BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE)\b/i;
const READER_SQL_RE = /^\s*(SELECT|PRAGMA|WITH|EXPLAIN)\b/i;
const RETURNING_RE = /\bRETURNING\b/i;

/**
 * Adapts Durable Object `ctx.storage.sql` to `remix/data-table-sqlite`'s
 * `SqliteDatabaseClient` interface so every Orb runs real `remix/data-table`
 * tables, queries, and versioned migrations on `workerd`, Cloudflare Workers, and Celld.
 *
 * Note: Durable Objects SQLite automatically coalesces writes atomically and
 * forbids raw `BEGIN`/`COMMIT`/`SAVEPOINT` SQL statements, so transaction
 * control statements are treated as no-ops here.
 */
export function createDurableObjectSqliteClient(
  sql: DurableSqlStorage,
): SqliteDatabaseClient {
  const execRaw = (query: string, ...bindings: unknown[]): DurableSqlCursor =>
    sql.exec(query, ...bindings) as DurableSqlCursor;

  return {
    prepare(query: string): SqliteStatement {
      if (TX_CONTROL_RE.test(query)) {
        return {
          all: () => [],
          get: () => undefined,
          run: () => ({ changes: 0, lastInsertRowid: 0 }),
        };
      }
      return {
        reader: READER_SQL_RE.test(query) || RETURNING_RE.test(query),
        all(...values: unknown[]): unknown[] {
          return execRaw(query, ...values).toArray();
        },
        get(...values: unknown[]): unknown {
          return execRaw(query, ...values).toArray()[0];
        },
        run(...values: unknown[]): SqliteRunResult {
          const cursor = execRaw(query, ...values);
          const rows = cursor.toArray();
          const lastRow = rows[rows.length - 1];
          return {
            changes: cursor.rowsWritten ?? rows.length,
            lastInsertRowid: lastRow?.id ?? lastRow?.rowid ?? 0,
          };
        },
      };
    },
    exec(script: string): unknown {
      if (TX_CONTROL_RE.test(script)) return undefined;
      return execRaw(script);
    },
  };
}
