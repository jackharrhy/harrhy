import { and, asc, eq, gte, lt } from "drizzle-orm";
import { sqliteTable, text } from "drizzle-orm/sqlite-core";
import {
  createOrbDrizzle,
  resolveOrbSqlStorage,
  syncDrizzleSchema,
  type OrbStorageInput,
} from "./do-sqlite.ts";

/**
 * Portable SQLite key-value persistence interface shared by Cloudflare
 * Durable Object `ctx.storage.sql` and Node `node:sqlite` test stores.
 */
export interface OrbitKVStore {
  get(key: string): string | null;
  put(key: string, value: string): void;
  del(key: string): void;
  list(prefix: string): Array<{ key: string; value: string }>;
}

const orbitKv = sqliteTable("orbit_kv", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

const kvSchema = { orbitKv };

export class DurableObjectKVStore implements OrbitKVStore {
  private readonly db;

  constructor(storage: OrbStorageInput) {
    const sql = resolveOrbSqlStorage(storage);
    syncDrizzleSchema(sql, kvSchema);
    this.db = createOrbDrizzle(sql, kvSchema);
  }

  get(key: string): string | null {
    const row = this.db
      .select({ value: orbitKv.value })
      .from(orbitKv)
      .where(eq(orbitKv.key, key))
      .get();
    return row ? row.value : null;
  }

  put(key: string, value: string): void {
    this.db
      .insert(orbitKv)
      .values({ key, value })
      .onConflictDoUpdate({
        target: orbitKv.key,
        set: { value },
      })
      .run();
  }

  del(key: string): void {
    this.db.delete(orbitKv).where(eq(orbitKv.key, key)).run();
  }

  list(prefix: string): Array<{ key: string; value: string }> {
    return this.db
      .select({ key: orbitKv.key, value: orbitKv.value })
      .from(orbitKv)
      .where(and(gte(orbitKv.key, prefix), lt(orbitKv.key, `${prefix}\uffff`)))
      .orderBy(asc(orbitKv.key))
      .all();
  }
}
