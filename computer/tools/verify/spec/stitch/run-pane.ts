// Private one-child supervisor. Stitch itself chooses the recipient and
// supplies local coordinates. Only the display receives the paired streams.
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { readFileSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { resolve } from "node:path";
import type { Readable } from "node:stream";
const [root, name, mode] = process.argv.slice(2);
assert(root && (name === "go" || name === "odin"));
process.chdir(root);
const live = mode === "--window";
const v8 = mode === "--v8" || mode === "--inline";
const wasm = mode !== "--dis";
assert(live || v8 || !wasm || mode === undefined);
const inline =
  mode === "--inline" ? (await import("./orbit/v8.ts")).orbit : undefined;
let tick: ((rx: Buffer) => Buffer) | undefined;
const exe = (n: string) =>
  resolve(n + (process.platform === "win32" ? ".exe" : ""));
const env = { ...process.env, CJ_PANE: "1" };
const digest = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const words = (...values: number[]) => {
  const a = Buffer.alloc(values.length * 4);
  values.forEach((v, i) => a.writeUInt32LE(v, i * 4));
  return a;
};
const framed = (data: Buffer) => Buffer.concat([words(data.length), data]);
function reader(stream: Readable) {
  const it = stream[Symbol.asyncIterator]();
  let buf: Buffer = Buffer.alloc(0);
  return async (size: number, eof = false) => {
    while (buf.length < size) {
      const item = await it.next();
      if (item.done && eof && !buf.length) return Buffer.alloc(0);
      assert(!item.done, "incomplete pipe record");
      buf = buf.length ? Buffer.concat([buf, item.value]) : item.value;
    }
    const v = buf.subarray(0, size);
    buf = buf.subarray(size);
    return v;
  };
}
const children = new Set<ReturnType<typeof spawn>>();
function start(cmd: string, args: string[]) {
  const child = spawn(cmd === process.execPath ? cmd : exe(cmd), args, {
    env,
    stdio: ["pipe", "pipe", "inherit"],
  });
  children.add(child);
  const done = once(child, "close");
  child.stdin.on("error", (err) => {
    console.error(cmd, err.message);
  });
  return {
    input: child.stdin,
    read: reader(child.stdout),
    async close() {
      child.stdin.end();
      const [code] = await done;
      children.delete(child);
      assert.equal(code, 0, cmd + " exit");
    },
  };
}
function pointer(x: number, y: number, down: boolean) {
  const b = words(3, 0, 0, 0, 0, 0, 0, down ? 1 : 0, down ? 1 : 2);
  b.writeFloatLE(x, 4);
  b.writeFloatLE(y, 8);
  return b;
}
function event(i: number) {
  if (i === 0) return words(8);
  if (i === 1) return words(5, 960, 600, 100);
  if (i === 2) return words(7, 960, 540);
  if (i === 41 || i === 42) return pointer(790, 406, i === 41);
  if (i === 72 || i === 73) return pointer(346, 15, i === 72);
  return words(0);
}
function stats(input: number[]) {
  const s = input.toSorted((a, b) => a - b);
  return {
    n: s.length,
    p50: s[Math.floor(s.length * 0.5)],
    p95: s[Math.floor(s.length * 0.95)],
  };
}
const jit = wasm ? "0" : (process.env.DIS_JIT ?? "1");
assert(/^[01]$/.test(jit));
const desktop = start(name, [
  ...(name === "go" ? ["--cart"] : []),
  ".",
  "--pane",
  "-",
]);
const display = start("display", [
  "stitch.wasm",
  live ? "--window" : name + "-after.bgra",
]);
let app: ReturnType<typeof start> | undefined;
const trace = {
  rx: createHash("sha256"),
  tx: createHash("sha256"),
  root: createHash("sha256"),
};
const early: Buffer[] = [];
const cpu: number[] = [],
  roundTrip: number[] = [],
  elapsed: number[] = [];
let launch = 0,
  inside = false,
  release = false,
  outside = false,
  seq = 1,
  frame = 0;
const pending: Buffer[] = [];
let first = 0;
const handshake = performance.now();
try {
  const end = live ? Infinity : 250;
  for (let i = 0; i <= end; i++) {
    let record = event(i);
    if (live) {
      const h = await display.read(4, true);
      if (!h.length) break;
      const n = h.readUInt32LE();
      assert(n % 36 === 0 && n <= 96 * 36);
      const queue = await display.read(n);
      for (let j = 0; j < n; j += 36) pending.push(queue.subarray(j, j + 36));
      if (i > 2) record = pending.shift() ?? words(0);
    }
    if (i === 2) assert.equal(launch, 1, "Stitch did not launch the pane");
    const now = performance.now();
    if (i === 11) first = now;
    const input = Buffer.alloc(36);
    record.copy(input);
    desktop.input.write(input);
    const head = await desktop.read(12);
    const size = head.readUInt32LE();
    assert(size <= 8388608);
    const tx = await desktop.read(size);
    if (!live) trace.root.update(tx);
    const records: Buffer[] = [];
    let clicked = false,
      up = false,
      close = false;
    for (let at = 0; at < size;) {
      const kind = tx.readUInt32LE(at),
        n = tx.readUInt32LE(at + 4);
      assert(n <= size - at - 8);
      const b = tx.subarray(at + 8, at + 8 + n);
      at += Math.ceil((8 + n) / 16) * 16;
      assert(at <= size);
      if (kind !== 15) continue;
      const act = b.readUInt32LE(),
        handle = b.readUInt32LE(4),
        arg = b.readUInt32LE(8);
      if (act === 6 && arg === 1) {
        assert.equal(handle, 65537);
        assert.equal(b.readUInt32LE(12), 0);
        assert.equal(++launch, 1);
        if (inline) tick = inline();
        else if (v8)
          app = start(process.execPath, [
            resolve(import.meta.dirname, "./orbit/v8.ts"),
          ]);
        else
          app = wasm
            ? start(name, [
                ...(name === "go" ? ["--cart"] : []),
                ".",
                "--child",
                "orbit.wasm",
              ])
            : start("o.emu", ["-c" + jit, "-r.", "-d", "/dis/orbit.dis"]);
      }
      if (act === 6 && arg === 2 && handle === 65537) close = true;
      if (act !== 4 && act !== 5) continue;
      assert(handle === 65537 && arg === 1 && (app || tick));
      if (act === 5)
        records.push(
          words(
            5,
            16,
            0,
            seq++,
            b.readUInt32LE(12),
            b.readUInt32LE(16),
            b.readUInt32LE(20),
            0,
          ),
        );
      else if (b.readUInt32LE(12) === 3) {
        records.push(
          Buffer.concat([
            words(3, 32, 0, seq++),
            b.subarray(16, 24),
            words(0, 0),
            b.subarray(24, 40),
          ]),
        );
        clicked ||= b.readUInt32LE(36) === 1;
        up ||= b.readUInt32LE(36) === 2;
      }
    }
    if (close && live) break;
    if (i === 41) inside = clicked;
    if (i === 42) release = up;
    if (i === 72) outside = !clicked;
    let child: Buffer = Buffer.alloc(0);
    const started = performance.now();
    if ((app || tick) && i >= 2) {
      const rx = Buffer.concat([
        words(
          frame,
          frame * 5,
          0,
          5,
          1,
          0,
          0,
          frame,
          0,
          0,
          0,
          0,
          0,
          0,
          0,
          0,
          0,
          0,
          0,
          0,
        ),
        ...records,
      ]);
      rx.writeUInt32LE(rx.length - 80, 72);
      if (tick) child = tick(rx);
      else if (app) {
        app.input.write(framed(rx));
        const len = (await app.read(4)).readUInt32LE();
        assert(len <= 1 << 20 && len % 16 === 0);
        child = await app.read(len);
      }
      if (!live && i >= 11)
        roundTrip.push((performance.now() - started) * 1000);
      if (!live) {
        trace.rx.update(rx);
        trace.tx.update(child);
      }
      frame++;
    }
    const pair = Buffer.concat([framed(tx), framed(child)]);
    if (!live && i <= 10) early.push(pair);
    if (!display.input.write(pair)) await once(display.input, "drain");
    if (!live) assert.equal((await display.read(4)).readUInt32LE(), i + 1);
    if (!live && i >= 11) {
      cpu.push(Number(head.readBigUInt64LE(4)) / 1000);
      elapsed.push((performance.now() - now) * 1000);
    }
    if (live)
      await new Promise((r) =>
        setTimeout(r, Math.max(0, 1000 / 60 - (performance.now() - now))),
      );
  }
  const last = performance.now();
  await Promise.all([app?.close(), desktop.close(), display.close()]);
  if (!live) {
    const drainMs = performance.now() - last;
    const acks = execFileSync(
      exe("display"),
      ["stitch.wasm", name + "-before.bgra"],
      {
        input: Buffer.concat(early),
        env,
        timeout: 30000,
      },
    );
    assert.equal(acks.readUInt32LE(40), 11);
    const hashes = {};
    const artifacts = Object.fromEntries(
      [
        exe(name),
        ...(wasm ? [] : [exe("o.emu")]),
        exe("display"),
        "stitch.wasm",
        "system.fgs1",
        "host_validator.wasm",
        wasm ? "orbit.wasm" : "dis/orbit.dis",
      ].map((f) => [f.split(/[\\/]/).pop(), digest(readFileSync(f))]),
    );
    for (const key of ["rx", "tx", "root"] as const) {
      const val = trace[key].digest("hex");
      writeFileSync(name + "." + key, val);
      Object.assign(hashes, { [key]: val });
    }
    const result = {
      host: name,
      platform: process.platform,
      cpu: cpus()[0].model,
      engine: v8
        ? "V8 " + process.versions.v8
        : wasm
          ? name === "go"
            ? "wazero"
            : "Wasmtime"
          : "Dis",
      childValidation: !wasm
        ? "display only"
        : v8 || name === "go"
          ? "wasm"
          : "host",
      transport: inline ? "inline" : "pipe",
      jit: wasm ? undefined : jit,
      launch,
      inside,
      outside,
      release,
      artifacts,
      hashes,
      us: {
        desktop: stats(cpu),
        child: stats(roundTrip),
        submit: stats(elapsed),
      },
      startupMs: first - handshake,
      drainMs,
    };
    console.log(name, result.us);
    writeFileSync(name + ".json", JSON.stringify(result, null, 2) + "\n");
  }
} finally {
  for (const child of children) child.kill();
}
