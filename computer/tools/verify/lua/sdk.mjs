import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
const out = "target/arcade";
mkdirSync(out, { recursive: true });
const sdk = resolve(process.env.WASI_SDK_PATH || "target/wasi-sdk");
const cc = sdk + "/bin/clang";
const builtins = execFileSync(cc, ["--print-libgcc-file-name"], {
  encoding: "utf8",
}).trim();
execFileSync(process.execPath, ["sdk/lua/generate.ts", "--check"]);
execFileSync("clang", [
  "-O2",
  "tools/verify/lua/native.c",
  "-lm",
  "-o",
  out + "/native",
]);
execFileSync(cc, [
  "-Os",
  "-ffunction-sections",
  "-fdata-sections",
  "-c",
  "sdk/lua/cartridge.c",
  "-o",
  out + "/cart.o",
]);
execFileSync(sdk + "/bin/wasm-ld", [
  "--no-entry",
  "--wrap=__wasi_poll_oneoff",
  ...[
    "__wasm_call_ctors",
    "cj_trace",
    "cj_open_game",
    "cj_close_game",
    "cj_frame",
    "malloc",
    "free",
  ].map((x) => "--export=" + x),
  out + "/cart.o",
  sdk + "/share/wasi-sysroot/lib/wasm32-wasip1/libc.a",
  builtins,
  "-o",
  out + "/game.wasm",
]);
function load(path) {
  const m = new WebAssembly.Module(readFileSync(path));
  assert.deepEqual(WebAssembly.Module.imports(m), []);
  return new WebAssembly.Instance(m).exports;
}
const e = load(out + "/game.wasm"),
  src = e.malloc(65536),
  cmd = e.malloc(2048 * 32),
  value = e.malloc(4),
  trace = e.malloc(128 * 4);
function open(script) {
  const bytes = Buffer.from(script);
  assert.ok(bytes.length < 65536);
  new Uint8Array(e.memory.buffer, src, bytes.length).set(bytes);
  return e.cj_open_game(src, bytes.length);
}
function frame(g, v = 0, pressed = 0, x = 0, y = 0, t = 1.25, held = pressed) {
  new Uint32Array(e.memory.buffer, value, 1)[0] = v;
  const count = e.cj_frame(g, cmd, 2048, value, t, x, y, pressed, held, 0);
  assert.ok(count > 0);
  return [count, new Uint32Array(e.memory.buffer, value, 1)[0]];
}

// Exercise the exact example printed in the programmer's manual.
const library = JSON.parse(readFileSync("target/lua-api/library.json", "utf8"));
const example = library.nodes
  .flatMap((node) => node.children ?? [])
  .find((node) => node.name === "code" && node.args === "lua");
assert.ok(example, "Missing indicator example");
const indicator = open(example.children.map((n) => n.text).join(""));
assert.ok(indicator);
let control = 0;
for (const [press, held, expected] of [
  [0, 0, 0],
  [1, 1, 1],
  [0, 1, 1],
  [0, 0, 1],
  [1, 1, 0],
]) {
  const [count, next] = frame(indicator, control, press, 0, 0, 0, held);
  assert.equal(count, 2);
  assert.equal(next, expected);
  const square = new DataView(e.memory.buffer, cmd + 32, 32);
  assert.equal(square.getFloat32(0, true), expected ? 72 : 24);
  assert.equal(square.getUint32(16, true), 0xffce63);
  control = next;
}
e.cj_close_game(indicator);
console.log(
  "Manual indicator: idle, press, hold, release and second press passed",
);
function stats(samples) {
  const sorted = samples.toSorted((a, b) => a - b);
  return [sorted[10], sorted[19]].map((n) => n.toFixed(2)).join("/");
}
for (const name of [
  "game",
  "adder",
  "sum",
  "scope",
  "clock",
  "poster",
  "ball",
]) {
  const file =
    name === "game"
      ? "carts/arcade/game.lua"
      : "sdk/lua/examples/" + name + ".lua";
  const native = execFileSync(out + "/native", [file], { encoding: "utf8" })
    .trim()
    .split(" ")
    .map(Number);
  const script = readFileSync(file, "utf8");
  const g = open(script);
  const count = frame(g)[0];
  assert.equal(count, native.pop());
  const times = [];
  for (let i = -2; i < 21; i++) {
    const start = performance.now();
    for (let j = 0; j < 250; j++)
      e.cj_frame(g, cmd, 2048, value, 1.25, 0, 0, 0, 0, 0);
    if (i >= 0) times.push((performance.now() - start) * 4);
  }
  console.log(name, count, stats(native), stats(times));
  if (name === "game") {
    const vectors = JSON.parse(
      execFileSync("python3", ["-B", "tools/verify/lua/chomp_vectors.py"]),
    );
    assert.equal(vectors.length, 791);
    const fresh = open(script.replace("CHOMP", "Chomp"));
    for (const [initial, moves] of vectors) {
      for (const player of [0, 1 << 15]) {
        for (const [k, expected] of moves.entries()) {
          const state = initial | player;
          const result = frame(
            fresh,
            state,
            1,
            212 + (k % 7) * 39,
            67 + Math.floor(k / 7) * 39,
          )[1];
          assert.equal(
            result,
            expected ^ player,
            "cookie " + state + " square " + k,
          );
        }
      }
    }
    const lost = frame(g, 0, 1, 212, 67)[1];
    assert.equal(frame(fresh, lost, 1, 251, 67)[1], lost);
    assert.equal(frame(fresh, lost, 1, 64, 224)[1], 0);
    assert.equal(frame(fresh, 0, 1, 20, 15)[1], 0);
    console.log(
      "Chomp",
      vectors.length * 2 * 35,
      "moves matched the upstream Python Canvas",
    );
    e.cj_close_game(fresh);
  }
  if (name === "adder") {
    for (let k = 0; k < 9; k++)
      assert.equal(frame(g, 0, 1, 29 + 48 * k, 95)[1], 1 << (8 - k));
  }
  e.cj_close_game(g);
}
const game = "carts/arcade/game.lua";
const native50 = execFileSync(out + "/native", [game, "50"], {
  encoding: "utf8",
})
  .trim()
  .split(" ")
  .map(Number);
const pool = Array.from({ length: 50 }, () => open(readFileSync(game, "utf8")));
const times50 = [];
const commands = native50.pop();
for (let i = -2; i < 21; i++) {
  const start = performance.now();
  for (let j = 0; j < 5; j++)
    for (const g of pool) {
      if (e.cj_frame(g, cmd, 2048, value, 1.25, 0, 0, 0, 0, 0) !== commands)
        throw Error("bad draw");
    }
  if (i >= 0) times50.push((performance.now() - start) * 200);
}
console.log("50 games", 50 * commands, stats(native50), stats(times50));
for (const g of pool) e.cj_close_game(g);
function kernel(id) {
  const dsp = load("carts/" + id + "/dsp.wasm");
  const addr = dsp.setup();
  const [magic, inputs, outputs, , packet] = new Uint32Array(
    dsp.memory.buffer,
    addr,
    5,
  );
  assert.equal(magic, 0x32505344);
  assert.equal(outputs, 1);
  const u = new Uint32Array(
    dsp.memory.buffer,
    packet,
    136 + 256 * (inputs + outputs),
  );
  const f = new Float32Array(dsp.memory.buffer, packet, u.length);
  const run = (knobs, ...signals) => {
    u[0] = 256;
    u[1] = knobs;
    signals.forEach((a, i) => f.set(a, 136 + 256 * i));
    assert.equal(dsp.process(128), 1);
    return f.slice(136 + 256 * inputs);
  };
  return { run, u };
}
const mixer = kernel("sum"),
  monitor = kernel("oscilloscope");
const sum = open(readFileSync("sdk/lua/examples/sum.lua")),
  scope = open(readFileSync("sdk/lua/examples/scope.lua"));
const a = Float32Array.from(
  { length: 256 },
  (_, i) => 4 * Math.sin(((i >> 1) * Math.PI) / 32),
);
const b = a.map((x) => -x);
const knobs = frame(sum, 0, 1, 440, 45)[1];
assert.equal(knobs, 100);
const flat = frame(scope);
const old = Buffer.from(new Uint8Array(e.memory.buffer, cmd, flat[0] * 32));
for (let j = 0; j < 64; j++) {
  const pcm = mixer.run(knobs, a, b);
  assert.deepEqual(monitor.run(0, pcm), pcm);
  assert.equal(monitor.u[6], 128);
  if (j === 63) assert.ok(Math.abs(pcm[32] - 2) < 0.01);
}
const samples = new Float32Array(e.memory.buffer, trace, 128);
for (let i = 0; i < 128; i++)
  samples[i] = ((monitor.u[8 + i] << 16) >> 16) / 32767;
e.cj_trace(scope, trace, 128);
frame(scope);
assert.notDeepEqual(
  old,
  Buffer.from(new Uint8Array(e.memory.buffer, cmd, old.length)),
);
e.cj_close_game(sum);
e.cj_close_game(scope);
console.log(
  "Lua controls -> compiled Sum -> compiled Oscilloscope -> Lua trace, 8192 stereo frames",
);
assert.throws(() => open("return {"), WebAssembly.RuntimeError);
