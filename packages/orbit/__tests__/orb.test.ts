import { z } from "zod";
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { RpcSession, type RpcTransport } from "capnweb";
import { eq } from "drizzle-orm";
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import {
  defineOrb,
  hasRole,
  orbMethod,
  orbQuery,
  OrbAuthError,
  OrbRuntime,
  OrbValidationError,
  runOrbRpcEnvelope,
  watch,
  type OrbEphemeralEntry,
  type OrbRole,
  type OrbSessionApi,
} from "../src/index.ts";

interface TestPrincipal {
  id: string;
  role: OrbRole;
}

const tasks = sqliteTable("tasks", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  done: integer("done", { mode: "boolean" }).notNull().default(false),
});

const TasksOrb = defineOrb({
  id: "harrhy.test.tasks",
  schema: { tasks },
  views: {
    tasks: (db) => db.select().from(tasks).all(),
  },
  queries: {
    findTask: orbQuery(
      z.object({ id: z.string() }),
      (ctx, input) =>
        ctx.db.select().from(tasks).where(eq(tasks.id, input.id)).get() ?? null,
      { public: true, description: "Find one task by id" },
    ),
  },
  methods: {
    addTask: orbMethod(
      z.object({ id: z.string(), title: z.string() }),
      async (ctx, input) => {
        const principal = ctx.principal as TestPrincipal;
        if (!hasRole(principal.role, "editor")) {
          throw new OrbAuthError("Requires editor role");
        }
        ctx.db
          .insert(tasks)
          .values({
            id: input.id,
            title: input.title,
            done: false,
          })
          .run();
        ctx.invalidate("tasks");
        return { ok: true };
      },
    ),
    toggleTask: orbMethod(
      z.object({ id: z.string(), done: z.boolean() }),
      async (ctx, input) => {
        const principal = ctx.principal as TestPrincipal;
        if (!hasRole(principal.role, "editor")) {
          throw new OrbAuthError("Requires editor role");
        }
        ctx.db
          .update(tasks)
          .set({ done: input.done })
          .where(eq(tasks.id, input.id))
          .run();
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
  const rows = runtime.db.select().from(tasks).where(eq(tasks.id, "t1")).all();
  assert.ok(rows[0]?.done);

  await viewWatch.dispose();
  await presenceWatch.dispose();
  serverSession.dispose();
  api[Symbol.dispose]();
  serverRpc;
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
  serverRpc;
  assert.deepEqual(calls, ["rpc:addTask", "rpc:addTask", "capnweb:toggleTask"]);
});

test("OrbRuntime allows anonymous callers on public methods while protecting private methods", async () => {
  const submissions = sqliteTable("submissions", {
    id: text("id").primaryKey(),
    body: text("body").notNull(),
  });

  const FormOrb = defineOrb({
    id: "test.public-form",
    schema: { submissions },
    views: {
      all: (db) => db.select().from(submissions).all(),
    },
    methods: {
      submit: orbMethod(
        z.object({ id: z.string(), body: z.string() }),
        async (ctx, input) => {
          ctx.db.insert(submissions).values(input).run();
          ctx.invalidate("all");
          return input.id;
        },
        { public: true },
      ),
      remove: orbMethod(z.object({ id: z.string() }), async (ctx, input) => {
        ctx.db.delete(submissions).where(eq(submissions.id, input.id)).run();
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

test("OrbRuntime additively upgrades existing SQLite tables from Drizzle schema", async () => {
  const sqlite = new DatabaseSync(":memory:");
  const notesV1 = sqliteTable("notes", {
    id: text("id").primaryKey(),
    body: text("body").notNull(),
  });

  const LegacyOrb = defineOrb({
    id: "test.legacy",
    schema: { notes: notesV1 },
    views: {},
    methods: {},
  });
  const legacyRuntime = new OrbRuntime(sqlite, LegacyOrb, {
    pollIntervalMs: 0,
  });
  await legacyRuntime.ensureMigrated();
  legacyRuntime.db.insert(notesV1).values({ id: "n1", body: "hello" }).run();

  const notesV2 = sqliteTable("notes", {
    id: text("id").primaryKey(),
    body: text("body").notNull(),
    tag: text("tag").notNull().default(""),
  });

  const UpgradedOrb = defineOrb({
    id: "test.legacy",
    schema: { notes: notesV2 },
    views: {
      all: (db) => db.select().from(notesV2).all(),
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

test("OrbRuntime callQuery validates Zod v4 input and runOrbRpcEnvelope maps Orb errors", async () => {
  const db = new DatabaseSync(":memory:");
  const runtime = new OrbRuntime(db, TasksOrb, {
    pollIntervalMs: 0,
    authorize: (principal: TestPrincipal, action) => {
      if (action.kind === "query" && action.isPublic) return true;
      return hasRole(principal.role, "editor");
    },
  });

  await runtime.callMethod({ id: "alice", role: "editor" }, "addTask", {
    id: "t1",
    title: "Ship PR A",
  });

  const found = await runtime.callQuery(
    { id: "anon", role: "viewer" },
    "findTask",
    {
      id: "t1",
    },
  );
  assert.equal(found?.title, "Ship PR A");

  const invalid = await runOrbRpcEnvelope(() =>
    runtime.callQuery({ id: "anon", role: "viewer" }, "findTask", {
      id: 123,
    } as unknown as { id: string }),
  );
  assert.equal(invalid.ok, false);
  assert.equal(invalid.status, 400);
  assert.equal(invalid.code, "invalid_input");

  await assert.rejects(
    () =>
      runtime.callQuery({ id: "anon", role: "viewer" }, "findTask", {
        id: 123,
      } as unknown as { id: string }),
    OrbValidationError,
  );

  const forbidden = await runOrbRpcEnvelope(() =>
    runtime.callMethod({ id: "bob", role: "viewer" }, "addTask", {
      id: "t2",
      title: "Nope",
    }),
  );
  assert.equal(forbidden.ok, false);
  assert.equal(forbidden.status, 403);
  assert.equal(forbidden.code, "forbidden");
});

test("OrbRuntime fans one view read per revision out to every subscribed peer", async () => {
  let viewReads = 0;
  const CountingOrb = defineOrb({
    id: "harrhy.test.counting",
    schema: { tasks },
    views: {
      tasks: (db) => {
        viewReads += 1;
        return db.select().from(tasks).all();
      },
    },
    methods: TasksOrb.methods,
  });
  const owner: TestPrincipal = { id: "jack", role: "owner" };
  const runtime = new OrbRuntime(new DatabaseSync(":memory:"), CountingOrb, {
    pollIntervalMs: 0,
  });
  await runtime.callMethod(owner, "addTask", { id: "t1", title: "Ship v1" });

  const peers = Array.from({ length: 25 }, (_, i) => {
    const [clientTransport, serverTransport] = createTransportPair();
    const session = runtime.createRpcTarget({
      id: `peer-${i}`,
      label: "viewer",
      principal: owner,
    });
    const serverRpc = new RpcSession(serverTransport, session.target);
    const api = new RpcSession<OrbSessionApi>(clientTransport).getRemoteMain();
    return { session, serverRpc, api };
  });

  async function collectSnapshots(): Promise<number[]> {
    return Promise.all(
      peers.map(({ api }, i) => {
        const got = Promise.withResolvers<number>();
        void api.watchView("tasks", `w${i}`, null, async (frame) => {
          if (frame.kind === "snapshot") got.resolve(frame.at);
          return "at" in frame ? frame.at : null;
        });
        return got.promise;
      }),
    );
  }

  const before = viewReads;
  const revisions = await collectSnapshots();
  assert.ok(revisions.every((rev) => rev === revisions[0]));
  assert.equal(viewReads - before, 1);

  for (const { session, api, serverRpc } of peers) {
    session.dispose();
    api[Symbol.dispose]();
    serverRpc;
  }
});
