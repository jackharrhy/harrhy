import {
  resolveOrbSqlStorage,
  type DurableSqlStorage,
  type OrbStorageInput,
} from "./do-sqlite.ts";

export type OrbQueueJobStatus = "pending" | "done" | "dead";

export interface OrbQueueJob<T = unknown> {
  readonly id: string;
  readonly type: string;
  readonly payload: T;
  readonly status: OrbQueueJobStatus;
  readonly attempts: number;
  readonly maxAttempts: number;
  readonly runAt: number;
  readonly lastError: string | null;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface OrbQueueOptions {
  readonly tableName?: string;
}

export interface OrbQueueEnqueueInput<T = unknown> {
  readonly type: string;
  readonly payload: T;
  readonly id?: string;
  readonly maxAttempts?: number;
  readonly delayMs?: number;
  readonly now?: number;
}

export interface OrbQueueProcessOptions {
  readonly limit?: number;
  readonly baseBackoffMs?: number;
  readonly maxBackoffMs?: number;
  readonly now?: number;
}

export interface OrbQueueProcessResult {
  readonly processed: number;
  readonly succeeded: number;
  readonly retried: number;
  readonly deadLettered: number;
}

export interface OrbQueueStats {
  readonly pending: number;
  readonly done: number;
  readonly dead: number;
}

export interface OrbQueue {
  enqueue<T>(input: OrbQueueEnqueueInput<T>): string;
  processDue(
    handler: (job: OrbQueueJob) => Promise<void> | void,
    options?: OrbQueueProcessOptions,
  ): Promise<OrbQueueProcessResult>;
  listDead(limit?: number): OrbQueueJob[];
  retryDead(id: string, now?: number): boolean;
  pruneDone(olderThanMs?: number, now?: number): number;
  nextDueAt(): number | null;
  stats(): OrbQueueStats;
}

const DEFAULT_TABLE_NAME = "orbit_queue_jobs";
const DEFAULT_MAX_ATTEMPTS = 5;
const DEFAULT_PROCESS_LIMIT = 25;
const DEFAULT_BASE_BACKOFF_MS = 1_000;
const DEFAULT_MAX_BACKOFF_MS = 3_600_000;
const DEFAULT_PRUNE_OLDER_THAN_MS = 7 * 24 * 60 * 60 * 1000;
const TABLE_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

function quoteIdent(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

function parseJobRow(row: Record<string, unknown>): OrbQueueJob {
  const rawPayload =
    typeof row.payload_json === "string" ? row.payload_json : "null";
  let payload: unknown = null;
  try {
    payload = JSON.parse(rawPayload);
  } catch {
    payload = rawPayload;
  }
  return {
    id: String(row.id),
    type: String(row.type),
    payload,
    status: String(row.status) as OrbQueueJobStatus,
    attempts: Number(row.attempts ?? 0),
    maxAttempts: Number(row.max_attempts ?? DEFAULT_MAX_ATTEMPTS),
    runAt: Number(row.run_at ?? 0),
    lastError: row.last_error == null ? null : String(row.last_error),
    createdAt: Number(row.created_at ?? 0),
    updatedAt: Number(row.updated_at ?? 0),
  };
}

/**
 * Reusable Durable Object SQLite retry queue with exponential backoff and a
 * Dead Letter Queue (DLQ). Lazily creates its table and index on first use.
 */
export function createOrbQueue(
  storage: DurableSqlStorage | OrbStorageInput,
  options: OrbQueueOptions = {},
): OrbQueue {
  const sql = resolveOrbSqlStorage(storage);
  const rawTableName = options.tableName ?? DEFAULT_TABLE_NAME;
  if (!TABLE_NAME_RE.test(rawTableName)) {
    throw new Error(
      `Invalid queue tableName "${rawTableName}": must match ${TABLE_NAME_RE}`,
    );
  }
  const tableSql = quoteIdent(rawTableName);
  const indexSql = quoteIdent(`idx_${rawTableName}_status_run_at`);
  let initialized = false;

  function ensureSchema(): void {
    if (initialized) return;
    sql.exec(
      `CREATE TABLE IF NOT EXISTS ${tableSql} (
        id TEXT PRIMARY KEY NOT NULL,
        type TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('pending', 'done', 'dead')),
        attempts INTEGER NOT NULL,
        max_attempts INTEGER NOT NULL,
        run_at INTEGER NOT NULL,
        last_error TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      ) STRICT`,
    );
    sql.exec(
      `CREATE INDEX IF NOT EXISTS ${indexSql} ON ${tableSql} (status, run_at)`,
    );
    initialized = true;
  }

  function enqueue<T>(input: OrbQueueEnqueueInput<T>): string {
    ensureSchema();
    const id = input.id?.trim() || crypto.randomUUID();
    const ts = input.now ?? Date.now();
    const maxAttempts = Math.max(
      1,
      Math.floor(input.maxAttempts ?? DEFAULT_MAX_ATTEMPTS),
    );
    const delayMs = Math.max(0, Math.floor(input.delayMs ?? 0));
    const runAt = ts + delayMs;
    const payloadJson = JSON.stringify(input.payload ?? null);

    sql.exec(
      `INSERT INTO ${tableSql}
        (id, type, payload_json, status, attempts, max_attempts, run_at, last_error, created_at, updated_at)
       VALUES (?, ?, ?, 'pending', 0, ?, ?, NULL, ?, ?)`,
      id,
      input.type,
      payloadJson,
      maxAttempts,
      runAt,
      ts,
      ts,
    );
    return id;
  }

  async function processDue(
    handler: (job: OrbQueueJob) => Promise<void> | void,
    opts: OrbQueueProcessOptions = {},
  ): Promise<OrbQueueProcessResult> {
    ensureSchema();
    const limit = Math.max(1, Math.floor(opts.limit ?? DEFAULT_PROCESS_LIMIT));
    const baseBackoffMs = Math.max(
      0,
      opts.baseBackoffMs ?? DEFAULT_BASE_BACKOFF_MS,
    );
    const maxBackoffMs = Math.max(
      baseBackoffMs,
      opts.maxBackoffMs ?? DEFAULT_MAX_BACKOFF_MS,
    );
    const ts = opts.now ?? Date.now();

    const rows = sql
      .exec(
        `SELECT id, type, payload_json, status, attempts, max_attempts, run_at, last_error, created_at, updated_at
         FROM ${tableSql}
         WHERE status = 'pending' AND run_at <= ?
         ORDER BY run_at ASC, created_at ASC
         LIMIT ?`,
        ts,
        limit,
      )
      .toArray();

    let processed = 0;
    let succeeded = 0;
    let retried = 0;
    let deadLettered = 0;

    for (const row of rows) {
      const job = parseJobRow(row);
      processed += 1;
      try {
        await handler(job);
        sql.exec(
          `UPDATE ${tableSql}
           SET status = 'done', last_error = NULL, updated_at = ?
           WHERE id = ?`,
          ts,
          job.id,
        );
        succeeded += 1;
      } catch (err) {
        const nextAttempts = job.attempts + 1;
        const message = (
          err instanceof Error ? err.message : String(err)
        ).slice(0, 1000);
        if (nextAttempts >= job.maxAttempts) {
          sql.exec(
            `UPDATE ${tableSql}
             SET status = 'dead', attempts = ?, last_error = ?, updated_at = ?
             WHERE id = ?`,
            nextAttempts,
            message,
            ts,
            job.id,
          );
          deadLettered += 1;
        } else {
          const backoffMs = Math.min(
            maxBackoffMs,
            baseBackoffMs * 2 ** (nextAttempts - 1),
          );
          const nextRunAt = ts + backoffMs;
          sql.exec(
            `UPDATE ${tableSql}
             SET attempts = ?, run_at = ?, last_error = ?, updated_at = ?
             WHERE id = ?`,
            nextAttempts,
            nextRunAt,
            message,
            ts,
            job.id,
          );
          retried += 1;
        }
      }
    }

    return { processed, succeeded, retried, deadLettered };
  }

  function listDead(limit = 50): OrbQueueJob[] {
    ensureSchema();
    const safeLimit = Math.max(1, Math.floor(limit));
    const rows = sql
      .exec(
        `SELECT id, type, payload_json, status, attempts, max_attempts, run_at, last_error, created_at, updated_at
         FROM ${tableSql}
         WHERE status = 'dead'
         ORDER BY updated_at DESC, created_at DESC
         LIMIT ?`,
        safeLimit,
      )
      .toArray();
    return rows.map(parseJobRow);
  }

  function retryDead(id: string, now = Date.now()): boolean {
    ensureSchema();
    const cursor = sql.exec(
      `UPDATE ${tableSql}
       SET status = 'pending', attempts = 0, run_at = ?, last_error = NULL, updated_at = ?
       WHERE id = ? AND status = 'dead'`,
      now,
      now,
      id,
    );
    return cursor.rowsWritten > 0;
  }

  function pruneDone(
    olderThanMs = DEFAULT_PRUNE_OLDER_THAN_MS,
    now = Date.now(),
  ): number {
    ensureSchema();
    const cutoff = now - Math.max(0, olderThanMs);
    const cursor = sql.exec(
      `DELETE FROM ${tableSql}
       WHERE status = 'done' AND updated_at <= ?`,
      cutoff,
    );
    return cursor.rowsWritten;
  }

  function nextDueAt(): number | null {
    ensureSchema();
    const rows = sql
      .exec(
        `SELECT MIN(run_at) AS next_run_at
         FROM ${tableSql}
         WHERE status = 'pending'`,
      )
      .toArray();
    const val = rows[0]?.next_run_at;
    return val === null || val === undefined ? null : Number(val);
  }

  function stats(): OrbQueueStats {
    ensureSchema();
    const rows = sql
      .exec(
        `SELECT status, COUNT(*) AS count
         FROM ${tableSql}
         GROUP BY status`,
      )
      .toArray();
    let pending = 0;
    let done = 0;
    let dead = 0;
    for (const row of rows) {
      const count = Number(row.count ?? 0);
      if (row.status === "pending") pending = count;
      else if (row.status === "done") done = count;
      else if (row.status === "dead") dead = count;
    }
    return { pending, done, dead };
  }

  return {
    enqueue,
    processDue,
    listDead,
    retryDead,
    pruneDone,
    nextDueAt,
    stats,
  };
}
