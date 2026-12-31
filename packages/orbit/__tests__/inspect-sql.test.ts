import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { createNodeSqlStorage } from "../src/do-sqlite.ts";
import {
  InspectSqlError,
  inspectStorage,
  installInspect,
  redactSqlLiterals,
  type InspectableState,
  type SqlInspectResult,
} from "../src/inspect.ts";

function makeState() {
  const db = new DatabaseSync(":memory:");
  const baseSql = createNodeSqlStorage(db);
  const sql = {
    databaseSize: 0,
    exec(query: string, ...bindings: unknown[]) {
      const cur = baseSql.exec(query, ...bindings);
      return {
        columnNames: cur.columnNames,
        rowsRead: cur.rowsRead,
        rowsWritten: cur.rowsWritten,
        toArray: () => cur.toArray(),
        one: () => cur.toArray()[0]!,
        raw: () => cur.raw(),
      };
    },
  };
  const close = () => db.close();
  sql.exec(
    "CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT NOT NULL, note TEXT)",
  );
  sql.exec(
    "INSERT INTO items (id, name, note) VALUES (1, 'alpha', 'a;b'), (2, 'beta', 'DELETE'), (3, 'gamma', 'ok')",
  );
  sql.exec("CREATE TABLE audit_log (id INTEGER PRIMARY KEY, entry TEXT)");
  sql.exec("INSERT INTO audit_log (id, entry) VALUES (1, 'created')");
  sql.exec("CREATE TABLE orbit_audit_log (id INTEGER PRIMARY KEY, entry TEXT)");
  sql.exec(
    "CREATE TABLE _orbit_migrations (id INTEGER PRIMARY KEY, name TEXT)",
  );

  const ctx: InspectableState = {
    storage: {
      sql,
      async list() {
        return new Map();
      },
      async getAlarm() {
        return null;
      },
    },
  };
  return { ctx, sql, close };
}

test("read-only SQL allows SELECT, WITH, EXPLAIN, allowlisted PRAGMA, and semicolons inside string literals", async () => {
  const { ctx, close } = makeState();
  try {
    const res = (await inspectStorage(ctx, {
      kind: "sql",
      sql: "SELECT id, name FROM items WHERE note = 'a;b' OR note = 'DELETE'; -- trailing comment",
    })) as SqlInspectResult;
    assert.deepEqual(res.columns, ["id", "name"]);
    assert.deepEqual(res.rows, [
      [1, "alpha"],
      [2, "beta"],
    ]);
    assert.equal(res.truncated, false);
    assert.equal(res.rowsWritten, 0);

    const paramRes = (await inspectStorage(ctx, {
      kind: "sql",
      sql: "SELECT name FROM items WHERE id = ?",
      params: [3],
    })) as SqlInspectResult;
    assert.deepEqual(paramRes.rows, [["gamma"]]);

    const cteRes = (await inspectStorage(ctx, {
      kind: "sql",
      sql: "WITH subset AS (SELECT id, name FROM items WHERE id <= 2) SELECT name FROM subset ORDER BY id",
    })) as SqlInspectResult;
    assert.deepEqual(cteRes.rows, [["alpha"], ["beta"]]);

    const pragmaRes = (await inspectStorage(ctx, {
      kind: "sql",
      sql: "PRAGMA table_info('items')",
    })) as SqlInspectResult;
    assert.ok(pragmaRes.rows.length >= 3);
  } finally {
    close();
  }
});

test("read-only SQL blocks CTE write bypasses (WITH ... DELETE/UPDATE/INSERT/REPLACE)", async () => {
  const { ctx, sql, close } = makeState();
  try {
    const attacks = [
      "WITH x AS (SELECT id FROM items) DELETE FROM items WHERE id IN (SELECT id FROM x)",
      "WITH x AS (SELECT 1 AS id) UPDATE items SET name = 'pwn' WHERE id IN (SELECT id FROM x)",
      "WITH x AS (SELECT 99 AS id) INSERT INTO items (id, name) SELECT id, 'pwn' FROM x",
      "WITH x AS (SELECT 1 AS id) REPLACE INTO items (id, name) SELECT id, 'pwn' FROM x",
      "EXPLAIN DELETE FROM items",
      "/* leading comment */ DELETE FROM items",
      "-- line comment\nUPDATE items SET name = 'pwn'",
    ];
    for (const q of attacks) {
      await assert.rejects(
        () => inspectStorage(ctx, { kind: "sql", sql: q }),
        (err: unknown) => err instanceof InspectSqlError && err.status === 403,
        `expected rejection for: ${q}`,
      );
    }
    const count = sql.exec("SELECT count(*) AS n FROM items").one().n;
    assert.equal(Number(count), 3);
  } finally {
    close();
  }
});

test("blocks multi-statement chains in both read and write modes", async () => {
  const { ctx, sql, close } = makeState();
  try {
    const attacks = [
      { sql: "SELECT 1; DROP TABLE items", allowWrite: false },
      { sql: "SELECT 'a;b'; DELETE FROM items", allowWrite: false },
      {
        sql: "UPDATE items SET name = 'x;y' WHERE id = 1; DELETE FROM items",
        allowWrite: true,
      },
      { sql: "SELECT 'unclosed", allowWrite: false },
      { sql: "/* unclosed comment SELECT 1", allowWrite: false },
    ];
    for (const { sql: q, allowWrite } of attacks) {
      await assert.rejects(
        () => inspectStorage(ctx, { kind: "sql", sql: q, allowWrite }),
        (err: unknown) => err instanceof InspectSqlError && err.status === 400,
        `expected 400 for: ${q}`,
      );
    }
    assert.equal(
      Number(sql.exec("SELECT count(*) AS n FROM items").one().n),
      3,
    );
  } finally {
    close();
  }
});

test("blocks mutating PRAGMAs, dangerous functions, recursive CTEs without LIMIT, and _cf_* tables", async () => {
  const { ctx, close } = makeState();
  try {
    const blocked = [
      "PRAGMA writable_schema = 1",
      "PRAGMA foreign_keys = OFF",
      "PRAGMA case_sensitive_like = ON",
      "PRAGMA query_only = 0",
      "PRAGMA wal_checkpoint(FULL)",
      "PRAGMA table_info = items",
      "SELECT load_extension('evil.so')",
      "SELECT fts3_tokenizer('x')",
      "SELECT zeroblob(100000000)",
      "SELECT randomblob(100000000)",
      "ATTACH DATABASE ':memory:' AS aux",
      "VACUUM",
      "SELECT * FROM _cf_KV",
      'SELECT * FROM "_cf_KV"',
      "WITH RECURSIVE r(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM r) SELECT count(*) FROM r",
      "SELECT * FROM items WHERE id = :named",
    ];
    for (const q of blocked) {
      await assert.rejects(
        () => inspectStorage(ctx, { kind: "sql", sql: q }),
        (err: unknown) => err instanceof InspectSqlError,
        `expected InspectSqlError for: ${q}`,
      );
    }
  } finally {
    close();
  }
});

test("lazy cursor stops at limit without materializing full table", async () => {
  const { sql, close } = makeState();
  try {
    sql.exec("CREATE TABLE big (id INTEGER PRIMARY KEY, pad TEXT)");
    for (let i = 1; i <= 500; i++) {
      sql.exec("INSERT INTO big (id, pad) VALUES (?, ?)", i, `row-${i}`);
    }
    let yielded = 0;
    const wrappedSql = {
      get databaseSize() {
        return sql.databaseSize;
      },
      exec(query: string, ...bindings: unknown[]) {
        const cur = sql.exec(query, ...bindings);
        return {
          columnNames: cur.columnNames,
          toArray: () => cur.toArray(),
          one: () => cur.one(),
          *raw() {
            for (const row of cur.raw()) {
              yielded++;
              yield row;
            }
          },
        };
      },
    };
    const ctx: InspectableState = {
      storage: {
        sql: wrappedSql,
        async list() {
          return new Map();
        },
        async getAlarm() {
          return null;
        },
      },
    };

    const res = (await inspectStorage(ctx, {
      kind: "sql",
      sql: "SELECT id, pad FROM big ORDER BY id",
      limit: 25,
    })) as SqlInspectResult;
    assert.equal(res.rows.length, 25);
    assert.equal(res.truncated, true);
    assert.equal(yielded, 26);
  } finally {
    close();
  }
});

test("allowWrite enforces DML-only, protects audit/migration tables, supports dryRun rollback, and invalidates view cache", async () => {
  const { ctx, sql, close } = makeState();
  try {
    // DDL still forbidden even with allowWrite: true
    for (const ddl of [
      "DROP TABLE items",
      "ALTER TABLE items ADD COLUMN x TEXT",
      "CREATE TABLE evil (id INT)",
      "PRAGMA foreign_keys = OFF",
    ]) {
      await assert.rejects(
        () => inspectStorage(ctx, { kind: "sql", sql: ddl, allowWrite: true }),
        (err: unknown) => err instanceof InspectSqlError && err.status === 403,
      );
    }

    // Protected audit & migration tables cannot be mutated even with allowWrite: true
    for (const prot of [
      "DELETE FROM audit_log",
      "UPDATE orbit_audit_log SET entry = 'x'",
      "DELETE FROM _orbit_migrations",
    ]) {
      await assert.rejects(
        () => inspectStorage(ctx, { kind: "sql", sql: prot, allowWrite: true }),
        (err: unknown) => err instanceof InspectSqlError && err.status === 403,
      );
    }

    // dryRun rolls back cleanly without persisting changes
    const dry = (await inspectStorage(ctx, {
      kind: "sql",
      sql: "UPDATE items SET name = ? WHERE id = ?",
      params: ["preview-only", 1],
      allowWrite: true,
      dryRun: true,
    })) as SqlInspectResult;
    assert.equal(dry.dryRun, true);
    assert.equal(
      sql.exec("SELECT name FROM items WHERE id = 1").one().name,
      "alpha",
    );

    // Real write persists and triggers runtime.invalidateViews
    const invalidated: string[] = [];
    class FakeOrb {
      ctx = ctx;
      runtime = {
        orb: { views: { summary: {}, detail: {} } },
        invalidateViews(...names: string[]) {
          invalidated.push(...names);
        },
      };
      declare inspect: (q: unknown) => Promise<unknown>;
    }
    installInspect([FakeOrb]);
    const orb = new FakeOrb();
    await orb.inspect({
      kind: "sql",
      sql: "UPDATE items SET name = ? WHERE id = ?",
      params: ["renamed", 1],
      allowWrite: true,
    });
    assert.equal(
      sql.exec("SELECT name FROM items WHERE id = 1").one().name,
      "renamed",
    );
    assert.deepEqual(invalidated, ["summary", "detail"]);
  } finally {
    close();
  }
});

test("redactSqlLiterals scrubs string and blob literals for safe audit logging", () => {
  const scrubbed = redactSqlLiterals(
    "UPDATE users SET email = 'secret@example.com', token = X'deadbeef' WHERE id = ?",
  );
  assert.ok(!scrubbed.includes("secret@example.com"));
  assert.ok(!scrubbed.includes("deadbeef"));
  assert.ok(scrubbed.includes("'?'"));
});
