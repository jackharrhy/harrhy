// bench.mjs stages the compiled browser chip next to this portable runner.
const { AudioChip } = await import(new URL("chip.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { cpus } from "node:os";

const read = (name) => readFileSync(new URL(name, import.meta.url));
const cache = new Map();
function wasm(name) {
  if (!cache.has(name))
    cache.set(name, new WebAssembly.Module(read(name + ".wasm")));
  return cache.get(name);
}
const data = read("score.vgm"),
  levels = read("levels.bin");
const pins = [12, 116, 128].flatMap((offset, p) =>
  data.readUInt32LE(offset) ? [p] : [],
);
const frames = Math.ceil((data.readUInt32LE(24) * 160) / 147);
const levels32 = [0, 4, 8].map((i) => levels.readUInt32LE(i));
const names = ["sn76489", "aypsg", "dmgapu"];
function graph(split) {
  const chip = new AudioChip();
  assert.ok(chip.install({ type: "chip", module: wasm("chip") }));
  const nodes = [],
    links = [],
    modules = [],
    assets = [];
  function add(id, knobs = 0, params = [], asset) {
    const port = modules.length + 1;
    modules.push(wasm(id));
    assets.push(asset);
    nodes.push(
      port,
      1,
      0,
      port,
      +(id === "speakers"),
      256,
      knobs,
      ...[0, 1, 2].map((i) => params[i] ?? 0),
    );
    return port;
  }
  const score = add(
    split ? "score" : "reference",
    75 + (100 << 8),
    levels32,
    data,
  );
  let bus;
  for (const pin of pins) {
    const scope = add("oscilloscope", 50 + (65 << 8));
    if (split) {
      const receiver = add(names[pin], 80 + (50 << 8));
      links.push(score, pins.indexOf(pin), receiver, 0, receiver, 0, scope, 0);
    } else links.push(score, pin, scope, 0);
    if (bus === undefined) bus = scope;
    else {
      const mix = add("sum", 80 + (80 << 8));
      links.push(bus, 0, mix, 0, scope, 0, mix, 1);
      bus = mix;
    }
  }
  links.push(bus, 0, add("speakers", 55), 0);
  const patch = {
    type: "patch",
    nodes: Uint32Array.from(nodes),
    links: Uint32Array.from(links),
    modules,
    assets,
  };
  assert.ok(chip.install(patch), chip.loadError);
  return chip;
}
const reference = graph(false),
  split = graph(true);
let peak = 0,
  error = 0;
const hash = createHash("sha256");
const partial = [1, 127, 15, 113, 64, 64, 128];
for (let i = 0, j = 0; i < frames + 512; j++) {
  const n = partial[j % partial.length];
  reference.chip.pull(n);
  split.chip.pull(n);
  const a = reference.samples,
    b = split.samples;
  for (let k = 0; k < 2 * n; k++) {
    peak = Math.max(peak, Math.abs(a[k]));
    error = Math.max(error, Math.abs(a[k] - b[k]));
    if (!(error <= 1e-6))
      throw Error("frame " + (i + (k >> 1)) + " " + a[k] + " vs " + b[k]);
  }
  hash.update(new Uint8Array(b.buffer, b.byteOffset, n * 8));
  i += n;
}
assert.ok(peak > 0.0001);
console.log(
  JSON.stringify({
    cpu: cpus()[0].model,
    node: process.version,
    platform: process.platform,
    pins,
    frames,
    peak,
    error,
    checksum: hash.digest("hex"),
  }),
);
const runs = [reference.chip, split.chip];
const samples = runs.map(() => new Float64Array(12000));
for (const dsp of runs) for (let i = 0; i < 2000; i++) dsp.pull(128);
for (let pass = 0; pass < 24; pass++) {
  for (const k of pass % 2 ? [1, 0] : [0, 1]) {
    const dsp = runs[k],
      s = samples[k];
    for (let i = pass * 500; i < (pass + 1) * 500; i++) {
      const t = performance.now();
      dsp.pull(128);
      s[i] = (performance.now() - t) * 1000;
    }
  }
}
for (const [i, s] of samples.entries()) {
  s.sort();
  console.log(
    JSON.stringify({
      mode: i ? "nested" : "reference",
      blocks: s.length,
      p50us: s[6000],
      p95us: s[11400],
      p99us: s[11880],
      maxus: s.at(-1),
      misses: s.filter((x) => x >= 128e6 / 48000).length,
    }),
  );
}
