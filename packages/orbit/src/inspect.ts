/**
 * Read-only inspection of any Orb's storage, for infra.harrhy.xyz: table row
 * counts, size, alarm and KV state, and paged rows. Installed as an `inspect`
 * RPC method on every Orb class so no Orb writes its own.
 */

export type InspectQuery =
  | { kind: "summary" }
  | { kind: "rows"; table: string; offset: number; limit: number };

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

/** The parts of a Durable Object's storage this reads (structural, so it needs no Workers types). */
interface InspectCursor {
  toArray(): Record<string, unknown>[];
  one(): Record<string, unknown>;
  raw(): Iterable<unknown[]>;
  readonly columnNames: string[];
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
  };
}

const MAX_ROWS = 200;
const KV_LIMIT = 200;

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
  return v;
}

export async function inspectStorage(
  ctx: InspectableState,
  q: InspectQuery,
): Promise<OrbSummary | TableRows> {
  const sql = ctx.storage.sql;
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
  const rows = [...cursor.raw()].map((r) => r.map(cell));
  const total = Number(sql.exec(`SELECT count(*) AS n FROM ${ident}`).one().n);
  return { table: q.table, columns, rows, total, offset, limit };
}

interface WithCtx {
  ctx: InspectableState;
}

/** Give each Orb class a read-only `inspect(query)` RPC method. */
export function installInspect(classes: readonly { prototype: object }[]) {
  for (const cls of classes) {
    Object.defineProperty(cls.prototype, "inspect", {
      value(this: WithCtx, q: InspectQuery) {
        return inspectStorage(this.ctx, q);
      },
      configurable: true,
    });
  }
}
