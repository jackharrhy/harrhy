// Independent byte-stream checks. Sources: stream.fdoc, resources.fdoc, execution.fdoc,
// services.fdoc, stitch.fdoc, cj.gen.h and the verification-only probe/protocol.txt.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";

const [service, mode] = process.argv.slice(2);
if (
  !service ||
  (mode && mode !== "--documents-only") ||
  process.argv.length > 4
)
  throw Error("usage: node blackbox.mjs PATH_TO_SERVICE [--documents-only]");

const invalid = -1,
  absent = -2,
  denied = -3,
  stale = -4,
  conflict = -5,
  unsupported = -6,
  exhausted = -7;
const u16 = (n) => {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(n);
  return b;
};
const u32 = (n) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n);
  return b;
};
const u64 = (n) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(n));
  return b;
};
const bytes = (...parts) =>
  Buffer.concat(
    parts.map((p) => (typeof p === "number" ? u32(p) : Buffer.from(p))),
  );
const packet = (op, ...args) => {
  const body = bytes([op], ...args);
  return bytes(body.length, body);
};
const names = "clock\nhello\nnotes\n";
let passed = 0,
  failed = 0,
  requests = 0;

const patch = (b, offset, value) => {
  const copy = Buffer.from(b);
  copy.writeUInt32LE(value, offset);
  return copy;
};

const endpoint = (dir, rate, mask) => [dir, 1, 48000, 2, rate, mask];

async function run(name, test, probe = false) {
  const child = spawn(resolve(service), probe ? ["--probe"] : [], {
    stdio: ["pipe", "pipe", "inherit"],
  });
  const exited = new Promise((res, rej) => {
    child.once("error", rej);
    child.once("close", (code, signal) => res(signal ?? code));
  });
  // The peer may close its input as soon as an invalid header arrives.
  child.stdin.on("error", () => {});
  const chunks = child.stdout[Symbol.asyncIterator]();
  let pending = Buffer.alloc(0),
    step = "startup",
    timer;
  async function take(n) {
    while (pending.length < n) {
      const { value, done } = await chunks.next();
      assert(!done, "early EOF");
      pending = bytes(pending, value);
    }
    const result = pending.subarray(0, n);
    pending = pending.subarray(n);
    return result;
  }
  async function reply(status, expected) {
    requests++;
    const len = (await take(4)).readUInt32LE();
    assert(len >= 4 && len <= 4100, "invalid reply length " + len);
    const data = await take(len);
    assert.equal(data.readInt32LE(), status);
    const result = data.subarray(4);
    if (expected !== null) assert.deepEqual(result, bytes(expected));
    return result;
  }
  function call(op, args = [], status = 0, result = []) {
    step =
      "op " +
      op +
      " " +
      packet(op, ...args)
        .subarray(5, 45)
        .toString("hex");
    child.stdin.write(packet(op, ...args));
    return reply(status, result);
  }
  const used = new Set();
  async function fresh(op, ...args) {
    const out = await call(op, args, 0, null);
    assert.equal(out.length, 4);
    const id = out.readUInt32LE();
    assert(id && !used.has(id), "invalid or reused ID " + id);
    used.add(id);
    return id;
  }
  const open = (path, mask) => fresh(2, u16(mask), path);
  const stat = (id, size, rev, mask) =>
    call(3, [id], 0, bytes(u64(size), u64(rev), u16(mask), u16(0), 0));
  const read = async (id, offset, count, expected) => {
    let left = bytes(expected);
    do {
      const got = await call(4, [id, u64(offset), count], 0, null);
      assert(
        got.length <= left.length && (got.length || !left.length),
        "read length or progress",
      );
      assert.deepEqual(got, left.subarray(0, got.length));
      left = left.subarray(got.length);
      offset += got.length;
      count -= got.length;
      assert(count >= 0);
    } while (left.length);
  };
  const write = (id, rev, data, status) =>
    call(5, [id, u64(rev), data], status);
  const changed = (id, flag) => call(6, [id], 0, [flag]);
  const close = (id) => call(7, [id]);
  async function exercise() {
    const waitForClose = await test({
      call,
      fresh,
      open,
      stat,
      read,
      write,
      changed,
      close,
      reply,
      input: child.stdin,
    });
    step = "closing stream";
    if (!waitForClose) child.stdin.end();
    assert.equal(pending.length, 0, "trailing output");
    assert((await chunks.next()).done, "unexpected reply");
    assert.equal(await exited, 0);
  }
  try {
    await Promise.race([
      exercise(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error("timeout")), 6000);
      }),
    ]);
    console.log("ok", name);
    passed++;
  } catch (err) {
    console.error("FAIL", name, step, String(err.stack ?? err).slice(0, 1200));
    failed++;
  } finally {
    clearTimeout(timer);
    child.stdin.destroy();
    if (child.exitCode === null && !child.signalCode) child.kill("SIGKILL");
    await exited.catch(() => {});
  }
}

await run(
  "service/stream fragmented and pipelined requests",
  async ({ input, reply }) => {
    const frame = packet(2, u16(1), "/hello");
    for (const cut of [
      frame.subarray(0, 2),
      frame.subarray(2, 6),
      frame.subarray(6),
    ]) {
      input.write(cut);
      await pause(8);
    }
    const id = await reply(0, null);
    assert.equal(id.length, 4);
    assert(id.readUInt32LE());
    input.write(bytes(packet(1), packet(7, id), packet(3, id), packet(1)));
    await reply(0, names);
    await reply(0, []);
    await reply(stale, []);
    await reply(0, names);
  },
);
for (const length of [0, 4110, 0xffffffff]) {
  await run("service/stream reject length " + length, async ({ input }) => {
    input.write(u32(length));
    return true; // No EOF from the client. The server must close on its own.
  });
}
for (const n of [1, 3, 4, 6, 11]) {
  await run("service/stream truncated at " + n, async ({ input }) => {
    input.write(packet(2, u16(1), "notes").subarray(0, n));
  });
}

await run(
  "network/documents names, permissions and lifetime",
  async ({ call, open, stat, read, close }) => {
    await call(1, [], 0, names);
    for (const path of [
      "/",
      "//hello",
      "Hello",
      "/hello/",
      "notes\0",
      "notes\0x",
      "./notes",
      "clock ",
      "fake",
    ])
      await call(2, [u16(1), path], denied);
    for (const mask of [0, 8, 16, 32, 64, 0x8001])
      await call(2, [u16(mask), "notes"], denied);
    for (const path of ["clock", "/hello"])
      await call(2, [u16(3), path], denied);
    const h = await open("hello", 5),
      w = await open("/notes", 2);
    await stat(h, 6, 1, 5);
    await stat(w, 0, 1, 2);
    await read(h, 0, 6, "hello\n");
    await read(h, 1, 2, "el");
    await read(h, 5, 99, "\n");
    await read(h, 0, 0, []);
    await read(h, 6, 10, []);
    for (const offset of [7, 2n ** 32n, 2n ** 64n - 1n]) {
      await call(4, [h, u64(offset), 0], invalid);
      await call(4, [w, u64(offset), 1], denied);
    }
    await call(6, [w], denied);
    await call(5, [h, u64(2), "z"], denied);
    await close(h);
    await close(h);
    await close(0);
    await open("/hello", 5);
    for (const id of [h, 0]) {
      await call(3, [id], stale);
      await call(4, [id, u64(7), 0], stale);
      await call(5, [id, u64(2)], stale);
      await call(6, [id], stale);
    }
  },
);

await run(
  "network/documents invalid requests and eight-open limit",
  async ({ call, open, close, stat }) => {
    for (const op of [0, 8, 16, 255]) await call(op, [], unsupported);
    const h = await open("notes", 7);
    for (const [op, n] of [
      [1, 0],
      [2, 2],
      [3, 4],
      [4, 16],
      [5, 12],
      [6, 4],
      [7, 4],
    ]) {
      if (n)
        await call(
          op,
          [bytes(h, Buffer.alloc(16)).subarray(0, n - 1)],
          invalid,
        );
      if (![2, 5].includes(op))
        await call(op, [n ? bytes(h, Buffer.alloc(n - 3)) : [0]], invalid);
    }
    for (let i = 1; i < 8; i++) await open("hello", 1);
    await call(2, [u16(4), "clock"], exhausted);
    await stat(h, 0, 1, 7);
    await close(h);
    await stat(await open("/clock", 4), 8, 1, 4);
  },
);

await run(
  "concurrent-edits, document-observers and network/documents clock",
  async ({ call, open, stat, read, write, changed }) => {
    const a = await open("notes", 7),
      b = await open("notes", 7),
      c = await open("clock", 5);
    const o = await open("notes", 4),
      h = await open("hello", 4);
    await read(c, 0, 8, u64(1));
    await read(a, 0, 1, []);
    await write(a, 1, []);
    await changed(c, 0);
    const full = Buffer.from(Array.from({ length: 4096 }, (_, i) => i * 17));
    await write(a, 1, full);
    await write(b, 1, full, conflict);
    await write(b, 0x100000002n, "bad", conflict);
    await stat(a, 4096, 2, 7);
    await stat(c, 8, 2, 5);
    await read(b, 0, 4096, full);
    await read(c, 0, 8, u64(2));
    await call(4, [o, u64(0), 1], denied);
    for (const id of [a, b, c, o]) {
      await changed(id, 1);
      await changed(id, 0);
    }
    await write(b, 2, full);
    await write(a, 1, "bad", conflict);
    for (const id of [a, b, c, o]) await changed(id, 0);
    await write(b, 0, "short");
    await read(a, 0, 12, "short");
    const late = await open("notes", 4);
    await changed(late, 0);
    await write(a, 3, full);
    await stat(b, 4096, 4, 7);
    await read(c, 0, 8, u64(4));
    for (const id of [b, o, c, late]) {
      await changed(id, 1);
      await changed(id, 0);
    }
    await changed(h, 0);
    await write(b, 4, []);
    await stat(a, 0, 5, 7);
    await stat(c, 8, 5, 5);
    await read(c, 0, 8, u64(5));
    await read(a, 0, 1, []);
  },
);

if (!mode) {
  const probe = (name, test) => run(name, test, true);
  await probe("probe fixed argument lengths", async ({ call }) => {
    for (const [op, n] of [
      [17, 48],
      [18, 6],
      [19, 4],
      [20, 4],
      [21, 16],
      [22, 4],
      [23, 4],
    ]) {
      for (const len of [n - 1, n + 1])
        await call(op, [Buffer.alloc(len)], invalid);
    }
  });

  await probe(
    "revocation and delegated observation",
    async ({ call, fresh, open, stat, read, write, changed, close }) => {
      const bind = (h, mask) => fresh(18, h, u16(mask));
      const root = await open("notes", 39);
      const a = await bind(root, 39),
        b = await bind(root, 5);
      const middle = await bind(a, 37),
        leaf = await bind(middle, 5);
      await call(18, [root, u16(0)], denied);
      await call(18, [root, u16(8)], denied);
      await call(18, [b, u16(1)], denied);
      await call(18, [middle, u16(2)], denied);
      await stat(leaf, 0, 1, 5);
      await write(a, 1, "shared");
      await read(b, 0, 8, "shared");
      await read(leaf, 0, 8, "shared");
      await changed(leaf, 1);
      await changed(b, 1);
      await close(middle);
      await write(root, 2, "next");
      await changed(leaf, 1);
      await call(19, [a]);
      const replacement = await bind(root, 7);
      await changed(replacement, 0);
      for (const id of [a, leaf]) {
        await call(3, [id], stale);
        await call(4, [id, u64(99), 1], stale);
        await write(id, 2, "bad", stale);
        await call(6, [id], stale);
        await call(18, [id, u16(1)], stale);
        await close(id);
      }
      await close(root);
      await write(replacement, 3, "survives");
      await changed(b, 1);
      await stat(b, 8, 4, 5);
      await read(b, 0, 8, "survives");
    },
  );

  // Additional cases for ambiguities identified in the independent passes.
  await probe(
    "revoking a published name affects all its opens",
    async ({ call, open, fresh, write, stat }) => {
      await call(2, [u16(1)], denied);
      const clock = await open("clock", 1);
      const a = await open("notes", 39),
        b = await open("notes", 1);
      const child = await fresh(18, a, u16(1));
      await call(19, [clock]);
      await call(1, [], 0, "hello\nnotes\n");
      await write(a, 1, "change");
      await stat(b, 6, 2, 1);
      await call(19, [a]);
      for (const id of [a, b, child]) {
        await call(3, [id], stale);
        await call(19, [id], stale);
      }
      await call(1, [], 0, "hello\n");
      await call(2, [u16(1), "notes"], denied);
    },
  );

  await probe(
    "revocation eight-open accounting",
    async ({ call, fresh, open, close, stat }) => {
      const root = await open("notes", 33);
      const ids = [];
      for (let i = 1; i < 8; i++) ids.push(await fresh(18, root, u16(1)));
      await call(18, [root, u16(1)], exhausted);
      await call(2, [u16(1), "notes"], exhausted);
      await call(19, [ids[0]]);
      await call(18, [root, u16(1)], exhausted);
      await close(ids[0]);
      await stat(await fresh(18, root, u16(1)), 0, 1, 1);
    },
  );

  await probe("tick-input prefix and event boundaries", async ({ call }) => {
    const t = 0xf0123456;
    const short = (d = 1) => bytes(t, 120, 0, d, 1, 0, 0, t, Buffer.alloc(40));
    const ext = (...events) => {
      const data = bytes(...events);
      return bytes(short(), data.length, 0, data);
    };
    const event = (seq, us = 0, data = "ø", tag = 2) => {
      const body = bytes(data);
      return bytes(
        tag,
        body.length,
        us,
        seq,
        body,
        Buffer.alloc((16 - (body.length % 16)) % 16),
      );
    };
    const pointer = (k) => event(1, 0, bytes(Buffer.alloc(24), 1, k), 3);
    const good = (input) => call(16, [input], 0, t);
    const bad = (input) => call(16, [input], invalid);
    for (const d of [1, 5, 30]) await good(short(d));
    for (const d of [0, 31, 0xffffffff]) await bad(short(d));
    for (const i of [8, 16, 20, 24, 28, 32, 36])
      await bad(patch(short(), i, 2));
    for (const i of [56, 60, 64, 68]) await bad(patch(short(), i, 0x7f800000));
    const one = ext(event(1, 3334));
    await good(ext());
    await good(one);
    await good(ext(event(0xffffffff), event(1, 3334)));
    await good(ext(event(1), event(0x80000000)));
    await good(ext(event(1, 0, "a".repeat(64))));
    for (let k = 0; k <= 4; k++) await good(ext(pointer(k)));
    for (const n of [0, 71, 73, 79, 80, 111]) await bad(one.subarray(0, n));
    await bad(bytes(one, [0]));
    await bad(patch(one, 72, 0xffffffff));
    await bad(patch(one, 80, 0x10002));
    await bad(patch(one, 84, 0xffffffff));
    await bad(patch(one, 108, 1));
    await bad(ext(event(1, 3335)));
    await bad(ext(event(0)));
    for (const seq of [2, 1, 0x80000002]) await bad(ext(event(2), event(seq)));
    for (const data of [
      "",
      "a".repeat(65),
      "a\n",
      [0xc0, 0xaf],
      [0x80],
      [0xed, 0xa0, 0x80],
    ])
      await bad(ext(event(1, 0, data)));
    // Additional boundary probes after the independent pass.
    for (const text of ["\u007f", "\u0080", "\u009f"])
      await bad(ext(event(1, 0, text)));
    await good(ext(event(1, 0, "\u00a0")));
    await bad(ext(pointer(5)));
    for (let axis = 0; axis < 6; axis++) {
      await bad(ext(patch(pointer(0), 16 + 4 * axis, 0x7fc00000)));
    }
    await bad(ext(event(1, 0, Buffer.alloc(28), 3)));
    await good(one);
  });

  await probe(
    "media live audio direction, kind, packet rate and format",
    async ({ call }) => {
      for (const a of [50, 400])
        for (const b of [50, 400]) {
          for (const x of [1, 32, 33])
            for (const y of [1, 32, 33]) {
              const args = [...endpoint(1, a, x), ...endpoint(2, b, y)];
              if (!(x & y)) await call(17, args, unsupported);
              else
                await call(
                  17,
                  args,
                  0,
                  bytes(48000, 2, Math.min(a, b), x & y & 32 ? 32 : 1),
                );
            }
        }
      const left = endpoint(1, 400, 33),
        right = endpoint(2, 400, 33);
      await call(17, [...right, ...left], unsupported);
      for (const side of [0, 1]) {
        for (const [index, value] of [
          [0, 2 - side],
          [1, 0],
          [1, 3],
          [2, 44100],
          [3, 1],
          [4, 100],
          [4, 0],
          [5, 0],
          [5, 2],
        ]) {
          const args = [...left, ...right];
          args[side * 6 + index] = value;
          await call(17, args, unsupported);
        }
      }
    },
  );

  await probe(
    "stitch/boundary, stitch/inspection, stitch/replacement and project-views",
    async ({ call, fresh }) => {
      const attach = (instance) => fresh(20, instance);
      const inspect = (id, rev, src) => call(22, [id], 0, bytes(u64(rev), src));
      const route = (id, rev, src, status) =>
        call(21, [id, u64(rev), src], status);
      await call(20, [3], absent);
      await call(22, [0], stale);
      const a = await attach(1),
        b = await attach(1),
        copy = await attach(2);
      await inspect(a, 1, 0);
      await route(a, 0, 1, conflict);
      await route(a, 1, 1);
      await route(b, 2, 1);
      await inspect(b, 2, 1);
      await inspect(copy, 1, 0);
      await route(copy, 1, 2);
      for (const [rev, src, status] of [
        [1, 2, conflict],
        [1, 4, conflict],
        [0x100000002n, 1, conflict],
        [2, 3, unsupported],
        [2, 4, denied],
        [2, 5, absent],
      ]) {
        await route(b, rev, src, status);
        await inspect(a, 2, 1);
      }
      await route(b, 2, 2);
      await inspect(a, 3, 2);
      const late = await attach(1);
      await inspect(late, 3, 2);
      for (const id of [a, b, late]) await call(23, [id]);
      await call(23, [a], stale);
      const next = await attach(1);
      await inspect(next, 3, 2);
      await route(a, 3, 0, stale);
      await call(22, [late], stale);
      await inspect(next, 3, 2);
      await route(next, 3, 0);
      await inspect(next, 4, 0);
      await inspect(copy, 2, 2);
    },
  );
}

console.log(
  passed,
  "groups passed,",
  failed,
  "failed,",
  requests,
  "replies checked",
);
if (failed) process.exitCode = 1;
