// Run in a directory containing archived baseline.wasm, sample.pat1 and
// the seven current kernels named <cart>.wasm. No sound device required.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const bytes = readFileSync("sample.pat1");
const chips = ["sn76489", "aypsg", "dmgapu"];
const drivers = ["sn_voice", "ay_voice", "gb_voice"];
function open(name, knobs = 0) {
  const m = new WebAssembly.Module(readFileSync(name + ".wasm"));
  const { exports: a } = new WebAssembly.Instance(m);
  const base = a.setup();
  const info = new Uint32Array(a.memory.buffer, base, 5).slice();
  if (name === "sequencer" || name === "baseline") {
    const ptr = a.reserve_asset(72 + bytes.length);
    const asset = new Uint8Array(a.memory.buffer, ptr, bytes.length + 72);
    asset.set(Buffer.from("FGS1"));
    asset.set(bytes, 72);
    if (name === "baseline") {
      asset.set(Buffer.from("FUR1"), 72);
      for (let j = 81; j < 84; j++)
        if (asset[j]) asset[j] = (asset[j] >> 4) + 1;
    }
    assert.equal(a.bind_asset(), 1);
  }
  const words = new Uint32Array(a.memory.buffer, info[4], 136);
  words.set([256, knobs]);
  const planes = Array.from(
    { length: info[1] + info[2] },
    (_, i) => new Float32Array(a.memory.buffer, info[4] + 544 + 1024 * i, 256),
  );
  const out = planes.slice(info[1]);
  return (frame, input) => {
    if (input) planes[0].set(input);
    if (!knobs) {
      words[3] = 0x314b4c43;
      words[4] = frame + 1;
    }
    if (a.process(128) !== 1) throw Error("processor failed " + name);
    return out;
  };
}
function rack(split) {
  const src = open(split ? "sequencer" : "baseline");
  const voices = split ? drivers.map((name) => open(name, 50 + 50 * 256)) : [];
  const apus = chips.map((name) => open(name, 80 + 50 * 256));
  const data = [];
  return (frame) => {
    const events = src(frame);
    for (let i = 0; i < 3; i++) {
      const registers = split ? voices[i](frame, events[i])[0] : events[i];
      data[i] = registers;
      data[3 + i] = apus[i](frame, registers)[0];
    }
    return data;
  };
}
const a = rack(false),
  b = rack(true);
let energy = 0;
for (let i = 0; i < 4900; i++) {
  const frame = i < 4801 ? i * 128 : (i * 7391) % 614400;
  const x = a(frame),
    y = b(frame);
  for (let j = 0; j < 6; j++) {
    if (
      !Buffer.from(x[j].buffer, x[j].byteOffset, 1024).equals(
        Buffer.from(y[j].buffer, y[j].byteOffset, 1024),
      )
    ) {
      const k = x[j].findIndex((v, l) => v !== y[j][l]);
      throw Error(JSON.stringify({ frame, j, k, old: x[j][k], next: y[j][k] }));
    }
    if (j >= 3) for (const v of x[j]) energy += v * v;
  }
}
assert(energy > 0);
console.log(
  "4900 x 128 frames identical on all three register buses and stereo outputs",
  energy,
);
const times = [[], []];
for (let i = 0; i < 6000; i++) {
  for (const j of [i % 2, 1 - (i % 2)]) {
    const run = j === 0 ? a : b;
    const t = process.hrtime.bigint();
    run(i * 128);
    times[j].push(Number(process.hrtime.bigint() - t) / 1000);
  }
}
for (const [j, t] of times.entries()) {
  t.sort((left, right) => left - right);
  console.log(
    j ? "split" : "baseline",
    "us per 128 frames",
    JSON.stringify({ p50: t[3000], p95: t[5700], p99: t[5940], max: t.at(-1) }),
  );
}
