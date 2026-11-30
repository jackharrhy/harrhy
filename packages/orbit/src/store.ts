/**
 * Portable SQLite key-value / table persistence interface shared by Cloudflare
 * Durable Object `ctx.storage.sql` and in-memory test stores.
 */
export interface OrbitKVStore {
  get(key: string): string | null;
  put(key: string, value: string): void;
  del(key: string): void;
  list(prefix: string): Array<{ key: string; value: string }>;
}

export interface DurableSqlStorage {
  exec(
    query: string,
    ...bindings: unknown[]
  ): { toArray(): Array<Record<string, unknown>> };
}

export class DurableObjectKVStore implements OrbitKVStore {
  private readonly sql: DurableSqlStorage;

  constructor(sql: DurableSqlStorage) {
    this.sql = sql;
    this.sql.exec(
      `CREATE TABLE IF NOT EXISTS orbit_kv (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      )`,
    );
  }

  get(key: string): string | null {
    const rows = this.sql
      .exec(`SELECT value FROM orbit_kv WHERE key = ?`, key)
      .toArray();
    const row = rows[0];
    return row && typeof row.value === "string" ? row.value : null;
  }

  put(key: string, value: string): void {
    this.sql.exec(
      `INSERT INTO orbit_kv (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      key,
      value,
    );
  }

  del(key: string): void {
    this.sql.exec(`DELETE FROM orbit_kv WHERE key = ?`, key);
  }

  list(prefix: string): Array<{ key: string; value: string }> {
    const rows = this.sql
      .exec(
        `SELECT key, value FROM orbit_kv WHERE key >= ? AND key < ? ORDER BY key`,
        prefix,
        `${prefix}\uffff`,
      )
      .toArray();
    return rows
      .filter(
        (r): r is { key: string; value: string } =>
          typeof r.key === "string" && typeof r.value === "string",
      )
      .map((r) => ({ key: r.key, value: r.value }));
  }
}

export class MemoryKVStore implements OrbitKVStore {
  private readonly map = new Map<string, string>();

  get(key: string): string | null {
    return this.map.get(key) ?? null;
  }

  put(key: string, value: string): void {
    this.map.set(key, value);
  }

  del(key: string): void {
    this.map.delete(key);
  }

  list(prefix: string): Array<{ key: string; value: string }> {
    const out: Array<{ key: string; value: string }> = [];
    for (const [key, value] of this.map) {
      if (key.startsWith(prefix)) out.push({ key, value });
    }
    out.sort((a, b) => a.key.localeCompare(b.key));
    return out;
  }
}
