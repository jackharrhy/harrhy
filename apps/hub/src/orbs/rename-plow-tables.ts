import type { DurableSqlStorage } from "@harrhy/orbit";
import { getTableConfig, SQLiteTable } from "drizzle-orm/sqlite-core";
import { is } from "drizzle-orm";

/**
 * One-off (Dec 2026): these Orbs dropped their `plow_` prefix, tables included.
 * Renames `plow_<name>` to `<name>` in place and drops the old `idx_plow_*`
 * indexes (schema sync recreates them under the new names). Must run before
 * the store syncs its schema. Delete this file and its calls once production
 * has migrated.
 */
export function renamePlowTables(
  sql: DurableSqlStorage,
  schema: Record<string, unknown>,
): void {
  const exists = (name: string) =>
    sql
      .exec(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
        name,
      )
      .toArray().length > 0;
  for (const table of Object.values(schema)) {
    if (!is(table, SQLiteTable)) continue;
    const name = getTableConfig(table).name;
    const old = `plow_${name}`;
    if (!exists(old) || exists(name)) continue;
    sql.exec(`ALTER TABLE "${old}" RENAME TO "${name}"`);
    const stale = sql
      .exec(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = ? AND name LIKE 'idx_plow_%'",
        name,
      )
      .toArray();
    for (const row of stale) sql.exec(`DROP INDEX "${String(row.name)}"`);
  }
}
