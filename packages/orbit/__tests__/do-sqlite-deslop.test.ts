import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { sql } from "drizzle-orm";
import { check, index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import {
  createNodeSqlStorage,
  createOrbDrizzle,
  escapeLikePattern,
  syncDrizzleSchema,
} from "../src/do-sqlite.ts";

test("syncDrizzleSchema emits STRICT tables and named unqualified CHECK constraints that enforce on INSERT", () => {
  const raw = new DatabaseSync(":memory:");
  const storage = createNodeSqlStorage(raw);

  const items = sqliteTable(
    "items",
    {
      id: text("id").primaryKey().notNull(),
      status: text("status")
        .$type<"draft" | "published">()
        .notNull()
        .default("draft"),
      title: text("title").notNull(),
      count: integer("count").notNull().default(0),
    },
    (table) => [
      index("idx_items_status").on(table.status),
      check("chk_items_status_enum", sql`${table.status} IN ('draft', 'published')`),
      check(
        "chk_items_title_not_blank",
        sql`trim(${table.title}, ' ' || char(9) || char(10) || char(13)) <> ''`,
      ),
    ],
  );

  syncDrizzleSchema(storage, { items });
  const db = createOrbDrizzle(storage, { items });

  // Valid insert succeeds (proves CHECK uses unqualified column names, not "items"."status"!)
  db.insert(items).values({ id: "i1", status: "published", title: "Hello", count: 3 }).run();

  // Invalid enum value rejected by named SQL CHECK constraint
  assert.throws(
    () =>
      storage.exec(
        `INSERT INTO "items" ("id", "status", "title", "count") VALUES ('i2', 'bogus', 'Ok', 1)`,
      ),
    /chk_items_status_enum|CHECK constraint failed/,
  );

  // Whitespace-only title (tabs + newlines + spaces) rejected by named SQL CHECK constraint
  assert.throws(
    () =>
      db.insert(items).values({ id: "i3", status: "draft", title: " \t\r\n ", count: 1 }).run(),
    /chk_items_title_not_blank|CHECK constraint failed/,
  );

  // SQLite STRICT rejects text or fractional float in INTEGER column
  assert.throws(
    () =>
      storage.exec(
        `INSERT INTO "items" ("id", "status", "title", "count") VALUES ('i4', 'draft', 'Ok', 'abc')`,
      ),
    /cannot store TEXT value in INTEGER column/,
  );
  assert.throws(
    () =>
      storage.exec(
        `INSERT INTO "items" ("id", "status", "title", "count") VALUES ('i5', 'draft', 'Ok', 1.5)`,
      ),
    /cannot store REAL value in INTEGER column/,
  );

  // Index exists in PRAGMA index_list
  const indexes = storage.exec(`PRAGMA index_list("items")`).toArray();
  assert.ok(indexes.some((r) => r.name === "idx_items_status"));
});

test("escapeLikePattern escapes backslash, percent, and underscore for SQLite LIKE ESCAPE", () => {
  assert.equal(escapeLikePattern("orb.plow_source.100%\\x"), "orb.plow\\_source.100\\%\\\\x");
});
