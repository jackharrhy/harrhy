import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { RpcSession, type RpcTransport } from "capnweb";
import { table, column, eq } from "remix/data-table";
import * as s from "remix/data-schema";
import {
  defineOrb,
  hasRole,
  orbMethod,
  OrbAuthError,
  OrbRuntime,
  watch,
  type OrbEphemeralEntry,
  type OrbRole,
  type OrbSessionApi,
} from "../src/index.ts";

interface TestPrincipal {
  id: string;
  role: OrbRole;
}

const tasks = table({
  name: "tasks",
  columns: {
    id: column.text().primaryKey(),
    title: column.text(),
    done: column.boolean(),
  },
});

const TasksOrb = defineOrb({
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
    addTask: orbMethod(
      s.object({ id: s.string(), title: s.string() }),
      async (ctx, input) => {
        const principal = ctx.principal as TestPrincipal;
        if (!hasRole(principal.role, "editor")) {
          throw new OrbAuthError("Requires editor role");
        }
        await ctx.db.create(tasks, {
          id: input.id,
          title: input.title,
          done: false,
        });
        ctx.invalidate("tasks");
        return { ok: true };
      },
    ),
    toggleTask: orbMethod(
      s.object({ id: s.string(), done: s.boolean() }),
      async (ctx, input) => {
        const principal = ctx.principal as TestPrincipal;
        if (!hasRole(principal.role, "editor")) {
          throw new OrbAuthError("Requires editor role");
        }
        await ctx.db.update(tasks, input.id, { done: input.done });
        ctx.invalidate("tasks");
        return { ok: true };
      },
    ),
  },
});

function createTransportPair(): [RpcTransport, RpcTransport] {
  const queueA: string[] = [];
  const queueB: string[] = [];
  let waitA: ((msg: string) => void) | undefined;
  let waitB: ((msg: string) => void) | undefined;
  let errA: unknown;
  let errB: unknown;
  let rejectA: ((err: unknown) => void) | undefined;
  let rejectB: ((err: unknown) => void) | undefined;

  const transportA: RpcTransport = {
    async send(msg: string) {
      if (errB) throw errB;
      if (waitB) {
        const resolve = waitB;
        waitB = undefined;
        rejectB = undefined;
        resolve(msg);
      } else {
        queueB.push(msg);
      }
    },
    receive(): Promise<string> {
      if (queueA.length > 0) return Promise.resolve(queueA.shift()!);
      if (errA) return Promise.reject(errA);
      return new Promise<string>((resolve, reject) => {
        waitA = resolve;
        rejectA = reject;
      });
    },
    abort(reason: unknown) {
      errB = reason;
      rejectB?.(reason);
      waitB = undefined;
      rejectB = undefined;
    },
  };

  const transportB: RpcTransport = {
    async send(msg: string) {
      if (errA) throw errA;
      if (waitA) {
        const resolve = waitA;
        waitA = undefined;
        rejectA = undefined;
        resolve(msg);
      } else {
        queueA.push(msg);
      }
    },
    receive(): Promise<string> {
      if (queueB.length > 0) return Promise.resolve(queueB.shift()!);
      if (errB) return Promise.reject(errB);
      return new Promise<string>((resolve, reject) => {
        waitB = resolve;
        rejectB = reject;
      });
    },
    abort(reason: unknown) {
      errA = reason;
      rejectA?.(reason);
      waitA = undefined;
      rejectA = undefined;
    },
  };

  return [transportA, transportB];
}

test("OrbRuntime runs migrations, validates RPC, enforces authorize, and delivers Cap'n Web views, presence, and Uint8Array binary frames", async () => {
  const sqlite = new DatabaseSync(":memory:");
  const runtime = new OrbRuntime(sqlite, TasksOrb, {
    pollIntervalMs: 0,
    authorize: (principal: TestPrincipal, action) => {
      if (action.kind === "method" && !action.isPublic) {
        return hasRole(principal.role, "viewer");
      }
      return hasRole(principal.role, "viewer");
    },
  });

  const owner: TestPrincipal = { id: "jack", role: "owner" };
  const viewer: TestPrincipal = { id: "guest", role: "viewer" };

  // Set up an in-memory Cap'n Web session for the viewer
  const [clientTransport, serverTransport] = createTransportPair();
  const serverSession = runtime.createRpcTarget({
    id: "peer-viewer",
    label: "guest",
    principal: viewer,
  });
  const serverRpc = new RpcSession(serverTransport, serverSession.target);
  const clientRpc = new RpcSession<OrbSessionApi>(clientTransport);
  const api = clientRpc.getRemoteMain();

  // Echo binary payloads back to the peer to test Uint8Array roundtrip
  runtime.onBinary((peer, ch, bytes) => {
    runtime.sendBinaryToPeer(peer.id, `echo:${ch}`, bytes);
  });

  const snapshots: Array<Array<{ id: string; title: string; done: boolean }>> =
    [];
  const firstUpdate = Promise.withResolvers<void>();
  const secondUpdate = Promise.withResolvers<void>();

  const viewWatch = watch<unknown>((items) => {
    if (!items || items.length === 0) return;
    const rows = items[0] as Array<{
      id: string;
      title: string;
      done: boolean;
    }>;
    snapshots.push(rows);
    if (snapshots.length === 1) firstUpdate.resolve();
    if (snapshots.length === 2) secondUpdate.resolve();
  });

  await viewWatch.reconnect(
    {
      start: (id, after, sink) => api.watchView("tasks", id, after, sink),
      stop: (id) => api.unwatchView("tasks", id),
    },
    "test:tasks",
  );
  await firstUpdate.promise;
  assert.deepEqual(snapshots[0], []);

  // Viewer cannot mutate via Cap'n Web RPC
  await assert.rejects(async () => {
    await api.call("addTask", { id: "t1", title: "Nope" });
  }, /requires editor role/i);

  // Invalid input fails remix/data-schema validation
  await assert.rejects(() => runtime.callMethod(owner, "addTask", { id: 123 }));

  // Owner mutates -> viewer's Cap'n Web watch channel receives updated snapshot
  await runtime.callMethod(owner, "addTask", { id: "t1", title: "Ship Orb" });
  await secondUpdate.promise;
  assert.equal(snapshots[1]?.[0]?.title, "Ship Orb");

  // Ephemeral presence roundtrip
  const gotPresence = Promise.withResolvers<string>();
  const presenceWatch = watch<OrbEphemeralEntry>((items) => {
    if (!items || items.length === 0) return;
    const found = items.find((p) => p.id === "peer-viewer");
    if (found) gotPresence.resolve((found.payload as { page: string }).page);
  });
  await presenceWatch.reconnect(
    {
      start: (id, after, sink) => api.watchEphemeral(id, after, sink),
      stop: (id) => api.unwatchEphemeral(id),
    },
    "test:ephemeral",
  );
  await api.setEphemeral({ page: "home" });
  assert.equal(await gotPresence.promise, "home");

  // Binary Uint8Array roundtrip over Cap'n Web
  const gotBinary = Promise.withResolvers<{ ch: string; bytes: Uint8Array }>();
  api.attachBinary((ch, bytes) => {
    gotBinary.resolve({ ch, bytes });
  });
  await api.sendBinary("yjs:update:home", new Uint8Array([1, 2, 3, 42]));
  const binResult = await gotBinary.promise;
  assert.equal(binResult.ch, "echo:yjs:update:home");
  assert.deepEqual(Array.from(binResult.bytes), [1, 2, 3, 42]);

  // Toggle task directly and check DB (verifies typed readView + callMethod)
  await runtime.callMethod(owner, "toggleTask", { id: "t1", done: true });
  const typedView = await runtime.readView("tasks");
  assert.equal(typedView[0]?.id, "t1");
  const rows = await runtime.db.findMany(tasks, { where: eq(tasks.id, "t1") });
  assert.ok(rows[0]?.done);

  await viewWatch.dispose();
  await presenceWatch.dispose();
  serverSession.dispose();
  api[Symbol.dispose]();
  void serverRpc;
});

test("OrbRuntime persists view revisions across restarts and invokes aroundCall", async () => {
  const sqlite = new DatabaseSync(":memory:");
  const owner: TestPrincipal = { id: "jack", role: "owner" };
  const calls: string[] = [];

  const runtimeA = new OrbRuntime(sqlite, TasksOrb, {
    pollIntervalMs: 0,
    authorize: (p: TestPrincipal) => hasRole(p.role, "viewer"),
    aroundCall: async (info, next) => {
      calls.push(`${info.via}:${info.method}`);
      return next();
    },
  });
  await runtimeA.callMethod(owner, "addTask", { id: "t1", title: "Before" });
  const revAfterFirst = runtimeA.getViewRevision("tasks");
  assert.equal(revAfterFirst, 2);

  // Simulate DO eviction + restart on the same SQLite database + another write
  const runtimeB = new OrbRuntime(sqlite, TasksOrb, {
    pollIntervalMs: 0,
    authorize: (p: TestPrincipal) => hasRole(p.role, "viewer"),
    aroundCall: async (info, next) => {
      calls.push(`${info.via}:${info.method}`);
      return next();
    },
  });
  await runtimeB.ensureMigrated();
  assert.equal(runtimeB.getViewRevision("tasks"), revAfterFirst);

  await runtimeB.callMethod(owner, "addTask", { id: "t2", title: "After" });
  const revAfterRestart = runtimeB.getViewRevision("tasks");
  assert.equal(revAfterRestart, 3);

  // Reconnecting client holding cursor = 2 must receive the new snapshot (not { kind: "same" })
  const [clientTransport, serverTransport] = createTransportPair();
  const serverSession = runtimeB.createRpcTarget({
    id: "peer-reconn",
    label: "jack",
    principal: owner,
  });
  const serverRpc = new RpcSession(serverTransport, serverSession.target);
  const clientRpc = new RpcSession<OrbSessionApi>(clientTransport);
  const api = clientRpc.getRemoteMain();

  const frames: Array<{ kind: string; at?: number; count?: number }> = [];
  const gotSnapshot = Promise.withResolvers<void>();
  await api.watchView("tasks", "w1", revAfterFirst, async (frame) => {
    frames.push({
      kind: frame.kind,
      at: "at" in frame ? frame.at : undefined,
      count:
        frame.kind === "snapshot" && Array.isArray(frame.items[0])
          ? (frame.items[0] as unknown[]).length
          : undefined,
    });
    gotSnapshot.resolve();
    return "at" in frame ? frame.at : null;
  });
  await gotSnapshot.promise;
  assert.deepEqual(frames, [{ kind: "snapshot", at: 3, count: 2 }]);

  await api.call("toggleTask", { id: "t2", done: true });

  serverSession.dispose();
  api[Symbol.dispose]();
  void serverRpc;
  assert.deepEqual(calls, ["rpc:addTask", "rpc:addTask", "capnweb:toggleTask"]);
});

test("OrbRuntime allows anonymous callers on public methods while protecting private methods", async () => {
  const submissions = table({
    name: "submissions",
    primaryKey: "id",
    columns: {
      id: column.text().primaryKey(),
      body: column.text(),
    },
  });

  const FormOrb = defineOrb({
    id: "test.public-form",
    migrations: [
      {
        id: "0001",
        name: "create_submissions",
        up: `CREATE TABLE IF NOT EXISTS submissions (id TEXT PRIMARY KEY, body TEXT NOT NULL);`,
      },
    ],
    views: {
      all: (db) => db.findMany(submissions),
    },
    methods: {
      submit: orbMethod(
        s.object({ id: s.string(), body: s.string() }),
        async (ctx, input) => {
          await ctx.db.create(submissions, input);
          ctx.invalidate("all");
          return input.id;
        },
        { public: true },
      ),
      remove: orbMethod(s.object({ id: s.string() }), async (ctx, input) => {
        await ctx.db.delete(submissions, input.id);
        ctx.invalidate("all");
      }),
    },
  });

  type FormPrincipal = { kind: "owner" } | { kind: "anon" };
  const runtime = new OrbRuntime(new DatabaseSync(":memory:"), FormOrb, {
    pollIntervalMs: 0,
    authorize: (principal: FormPrincipal, action) => {
      if (action.kind === "method" && action.isPublic) return true;
      return principal.kind === "owner";
    },
  });

  const id = await runtime.callMethod({ kind: "anon" }, "submit", {
    id: "m1",
    body: "Hello!",
  });
  assert.equal(id, "m1");

  await assert.rejects(
    () => runtime.callMethod({ kind: "anon" }, "remove", { id: "m1" }),
    OrbAuthError,
  );

  await runtime.callMethod({ kind: "owner" }, "remove", { id: "m1" });
  const remaining = await runtime.readView("all");
  assert.equal((remaining as unknown[]).length, 0);
});

test("OrbRuntime upgrades legacy SQLite DOs that recorded retired 0000_orbit_core_tables", async () => {
  const sqlite = new DatabaseSync(":memory:");
  const notes = table({
    name: "notes",
    primaryKey: "id",
    columns: {
      id: column.text().primaryKey(),
      body: column.text(),
      tag: column.text(),
    },
  });

  // First simulate an older DO that applied 0000_orbit_core_tables + 0001_create_notes
  const LegacyOrb = defineOrb({
    id: "test.legacy",
    migrations: [
      {
        id: "0000",
        name: "orbit_core_tables",
        up: `CREATE TABLE IF NOT EXISTS _orbit_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);`,
      },
      {
        id: "0001",
        name: "create_notes",
        up: `CREATE TABLE IF NOT EXISTS notes (id TEXT PRIMARY KEY, body TEXT NOT NULL);`,
      },
    ],
    views: {},
    methods: {},
  });
  const legacyRuntime = new OrbRuntime(sqlite, LegacyOrb, {
    pollIntervalMs: 0,
  });
  await legacyRuntime.ensureMigrated();
  sqlite
    .prepare("INSERT INTO notes (id, body) VALUES (?, ?)")
    .run("n1", "hello");

  // Now open the same SQLite DB with the new Orb definition (no 0000, adds 0002)
  const UpgradedOrb = defineOrb({
    id: "test.legacy",
    migrations: [
      {
        id: "0001",
        name: "create_notes",
        up: `CREATE TABLE IF NOT EXISTS notes (id TEXT PRIMARY KEY, body TEXT NOT NULL);`,
      },
      {
        id: "0002",
        name: "add_tag",
        up: `ALTER TABLE notes ADD COLUMN tag TEXT NOT NULL DEFAULT '';`,
      },
    ],
    views: {
      all: (db) => db.findMany(notes),
    },
    methods: {},
  });

  const upgradedRuntime = new OrbRuntime(sqlite, UpgradedOrb, {
    pollIntervalMs: 0,
  });
  const rows = (await upgradedRuntime.readView("all")) as Array<{
    id: string;
    body: string;
    tag: string;
  }>;
  assert.deepEqual(rows, [{ id: "n1", body: "hello", tag: "" }]);
});
