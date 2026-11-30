import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { table, column, eq } from "remix/data-table";
import * as s from "remix/data-schema";
import {
  defineSpace,
  spaceMethod,
  SchemaSpaceRuntime,
  type SchemaSpaceServerMessage,
} from "../src/index.ts";

const tasks = table({
  name: "tasks",
  columns: {
    id: column.text().primaryKey(),
    title: column.text(),
    done: column.boolean(),
  },
});

const TestSpace = defineSpace({
  id: "harrhy.test.tasks",
  migrations: [
    {
      id: "0001",
      name: "create_tasks",
      up: `CREATE TABLE tasks (id TEXT PRIMARY KEY, title TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0);`,
    },
  ],
  views: {
    tasks: (db) => db.findMany(tasks),
  },
  methods: {
    addTask: spaceMethod(
      s.object({ id: s.string(), title: s.string() }),
      async (ctx, input) => {
        ctx.require("editor");
        await ctx.db.create(tasks, {
          id: input.id,
          title: input.title,
          done: false,
        });
        ctx.invalidate("tasks");
        return { ok: true };
      },
    ),
    toggleTask: spaceMethod(
      s.object({ id: s.string(), done: s.boolean() }),
      async (ctx, input) => {
        ctx.require("editor");
        await ctx.db.update(tasks, input.id, { done: input.done });
        ctx.invalidate("tasks");
        return { ok: true };
      },
    ),
  },
});

test("SchemaSpaceRuntime runs remix/data-table migrations, validates RPC, enforces roles, and broadcasts invalidated views", async () => {
  const sqlite = new DatabaseSync(":memory:");
  const runtime = new SchemaSpaceRuntime(sqlite, TestSpace);

  const owner = { did: "did:plc:jack", handle: "jack.harrhy.xyz" };
  const viewer = { did: "did:plc:guest", handle: "guest.harrhy.xyz" };

  await runtime.create({ id: "ws-1", title: "Test Workspace", owner });
  const invite = await runtime.createInvite(owner, "viewer");
  await runtime.redeemInvite(invite.code, viewer);

  const received: SchemaSpaceServerMessage[] = [];
  await runtime.attachPeer({
    did: viewer.did,
    handle: viewer.handle,
    send: (m) => received.push(m),
  });

  // Initial snapshot has empty tasks view
  assert.equal(received[0]?.type, "snapshot");

  // Viewer cannot mutate
  await assert.rejects(
    () => runtime.callMethod(viewer, "addTask", { id: "t1", title: "Nope" }),
    /requires editor role/i,
  );

  // Invalid input fails remix/data-schema validation
  await assert.rejects(() => runtime.callMethod(owner, "addTask", { id: 123 }));

  // Owner adds a task -> broadcasts updated `tasks` view
  await runtime.callMethod(owner, "addTask", { id: "t1", title: "Ship Orbit" });
  const viewMsg = received.find((m) => m.type === "view" && m.name === "tasks");
  assert.ok(viewMsg && viewMsg.type === "view");
  assert.equal(
    (viewMsg.data as Array<{ title: string }>)[0]?.title,
    "Ship Orbit",
  );

  // Toggle task
  await runtime.callMethod(owner, "toggleTask", { id: "t1", done: true });
  const rows = await runtime.db.findMany(tasks, { where: eq(tasks.id, "t1") });
  assert.ok(rows[0]?.done);
});
