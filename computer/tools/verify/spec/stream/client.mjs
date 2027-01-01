// Independent client for the ordered document example. No ComputerJack imports.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync } from "node:fs";
import { connect, createServer } from "node:net";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

function reference() {
  const root = fileURLToPath(new URL("../../../../", import.meta.url));
  const dir = resolve(root, "target/spec");
  mkdirSync(dir, { recursive: true });
  const path = resolve(
    dir,
    process.platform === "win32" ? "documents.exe" : "documents",
  );
  execFileSync("clang", [
    "-std=c11",
    "-Wall",
    "-Wextra",
    "-Werror",
    fileURLToPath(new URL("service.c", import.meta.url)),
    "-o",
    path,
  ]);
  return path;
}
const binary = process.argv[2] ? resolve(process.argv[2]) : reference();
const bytes = (...xs) =>
  Buffer.concat(
    xs.map((x) =>
      Buffer.isBuffer(x)
        ? x
        : typeof x === "string"
          ? Buffer.from(x)
          : Buffer.from([x]),
    ),
  );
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
const frame = (...args) => {
  const data = bytes(...args);
  return bytes(u32(data.length), data);
};
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
function service() {
  const child = spawn(binary, [], {
    stdio: ["pipe", "pipe", "inherit"],
    timeout: 10000,
  });
  child.done = once(child, "exit");
  return child;
}
async function exercise(input, output) {
  const incoming = output[Symbol.asyncIterator]();
  let chunk = Buffer.alloc(0);
  async function take(n) {
    while (chunk.length < n) {
      const r = await incoming.next();
      assert(!r.done, "truncated reply");
      chunk = bytes(chunk, r.value);
    }
    const head = chunk.subarray(0, n);
    chunk = chunk.subarray(n);
    return head;
  }
  async function reply(status = 0) {
    const n = (await take(4)).readUInt32LE();
    assert(n >= 4 && n <= 4100);
    const body = await take(n);
    assert.equal(body.readInt32LE(), status);
    if (status) assert.equal(n, 4);
    return body.subarray(4);
  }
  async function ask(status, ...args) {
    input.write(frame(...args));
    return reply(status);
  }
  async function ok(...args) {
    assert.equal((await ask(0, ...args)).length, 0);
  }
  const seen = new Set();
  async function open(mask, path) {
    const token = await ask(0, 2, mask, 0, path);
    assert.equal(token.length, 4);
    const id = token.readUInt32LE();
    assert(id && !seen.has(id));
    seen.add(id);
    return token;
  }
  const list = frame(1);
  for (const b of list) {
    input.write(Buffer.of(b));
    await delay(1);
  }
  assert.equal((await reply()).toString(), "clock\nhello\nnotes\n");
  const reader = await open(5, "notes"),
    clock = await open(5, "/clock"),
    writer = await open(2, "/notes"),
    hello = await open(1, "hello");
  const read = (id, at = 0, n = 0xffffffff) => ask(0, 4, id, u64(at), u32(n));
  assert.equal((await read(hello)).toString(), "hello\n");
  assert.deepEqual(await read(clock), u64(1));
  assert.equal((await read(reader)).length, 0);
  assert.deepEqual(await ask(0, 6, reader), Buffer.of(0));
  assert.equal((await read(hello, 1, 3)).toString(), "ell");
  assert.equal((await read(hello, 6)).length, 0);
  await ask(-1, 4, hello, u64(7), u32(1));
  await ask(-3, 4, writer, u64(0), u32(1));
  await ask(-3, 5, reader, u64(1), "x");
  await ask(-3, 6, hello);
  await ask(-3, 2, 0, 0, "notes");
  await ask(-3, 2, 8, 0, "notes");
  await ask(-3, 2, 1, 0, "missing");
  await ask(-3, 2, 3, 0, "clock");
  await ask(-3, 2, 1, 0);
  await ask(-1, 2, 1);
  for (const name of ["clock", "hello", "../notes", "notes\x00", "//notes"])
    await ask(-3, 2, 2, 0, name);
  input.write(
    bytes(
      frame(5, writer, u64(1), "red"),
      frame(5, writer, u64(1), "red"),
      frame(6, clock),
      frame(6, clock),
    ),
  );
  await reply();
  await reply(-5);
  assert.deepEqual(await reply(), Buffer.of(1));
  assert.deepEqual(await reply(), Buffer.of(0));
  await ok(5, writer, u64(2), "red");
  assert.deepEqual(await read(clock), u64(2));
  assert.deepEqual(await ask(0, 6, clock), Buffer.of(0));
  assert.equal((await read(reader)).toString(), "red");
  assert.deepEqual(
    await ask(0, 3, reader),
    bytes(u64(3), u64(2), u32(5), u32(0)),
  );
  assert.deepEqual(await ask(0, 6, reader), Buffer.of(1));
  const full = Buffer.alloc(4096, 0xac);
  full[1] = 0;
  await ok(5, writer, u64(0), full);
  assert.deepEqual(await read(reader), full);
  await ok(5, writer, u64(3));
  assert.deepEqual(await read(clock), u64(4));
  assert.equal((await read(reader)).length, 0);
  assert.deepEqual(await ask(0, 6, reader), Buffer.of(1));
  assert.deepEqual(await ask(0, 6, reader), Buffer.of(0));
  for (let i = 0; i < 4; i++) await open(1, "hello");
  await ask(-7, 2, 1, 0, "hello");
  await ok(7, reader);
  await ok(7, reader);
  await open(1, "notes");
  await ask(-4, 3, reader);
  await ask(-4, 6, u32(0));
  await ask(-1, 3, writer, 0);
  await ask(-6, 99);
  input.end();
  assert.equal(chunk.length, 0);
  assert((await incoming.next()).done);
}
const child = service();
await exercise(child.stdin, child.stdout);
assert.deepEqual(await child.done, [0, null]);
// The loopback adapter forwards bytes only. Each run gets a fresh namespace.
const server = createServer({ allowHalfOpen: true });
server.listen(0, "127.0.0.1");
await once(server, "listening");
const accepted = once(server, "connection");
const client = connect(server.address().port, "127.0.0.1");
const [socket] = await accepted;
server.close();
const tcp = service();
socket.pipe(tcp.stdin);
tcp.stdout.pipe(socket);
await exercise(client, client);
assert.deepEqual(await tcp.done, [0, null]);
for (const malformed of [
  u32(0),
  u32(4110),
  Buffer.of(1, 0),
  bytes(u32(4), 1),
]) {
  const test = service();
  test.stdin.end(malformed);
  for await (const b of test.stdout)
    assert.fail("invalid request returned " + b.length + " bytes");
  assert.deepEqual(await test.done, [0, null]);
}
console.log(
  "Document service passed on pipes and loopback TCP, including truncated records.",
);
