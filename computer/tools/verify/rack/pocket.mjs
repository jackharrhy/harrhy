// Run after node tools/build/dsp.mjs carts/tempo carts/steps carts/pocket carts/sum.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

function processor(name, inputs, outputs, ...controls) {
  const mod = new WebAssembly.Module(
    readFileSync("carts/" + name + "/dsp.wasm"),
  );
  assert.deepEqual(WebAssembly.Module.imports(mod), []);
  const e = new WebAssembly.Instance(mod).exports;
  const base = e.setup();
  const info = new Uint32Array(e.memory.buffer, base, 5);
  assert.deepEqual([info[1], info[2]], [inputs, outputs]);
  const packet = new Uint32Array(e.memory.buffer, info[4], 136);
  packet.set([256, ...controls]);
  const channel = (i) =>
    new Float32Array(e.memory.buffer, info[4] + 4 * (136 + i * 256), 256);
  return {
    packet,
    load(bytes) {
      const addr = e.reserve_asset(bytes.length);
      assert(addr);
      new Uint8Array(e.memory.buffer, addr, bytes.length).set(bytes);
      assert.equal(e.bind_asset(), 1);
    },
    run(n, ...sources) {
      assert.equal(sources.length, inputs);
      sources.forEach((data, i) => channel(i).set(data));
      assert.equal(e.process(n), 1);
      return Array.from({ length: outputs }, (_, i) =>
        channel(inputs + i).subarray(0, 2 * n),
      );
    },
  };
}

const clock = processor("tempo", 0, 1, 30);
function makeGrid(banks) {
  const grid = processor("steps", 1, 4);
  const bytes = new Uint8Array(72 + 257);
  const header = new DataView(bytes.buffer);
  const fields = [
    0x31534746,
    1,
    1,
    1,
    bytes.length,
    0x10001,
    1,
    1,
    257,
    1,
    1,
    (257 << 16) | 1,
    0,
    0,
    0x10001,
    1,
    1,
    72,
  ];
  fields.forEach((value, i) => header.setUint32(i * 4, value, true));
  banks.forEach((rows, i) =>
    rows.forEach((row, j) => {
      for (let step = 0; step < 16; step++)
        bytes[72 + 64 * i + 16 * j + step] = (row >>> (2 * step)) & 3;
    }),
  );
  grid.load(bytes);
  return grid;
}
// The signal contract is per frame. A short call must preserve the
// sequencer's cursor, and a stopped clock must release an active key.
const probe = makeGrid([[5]]);
const first = probe.run(2, [1, 0, 1, 0.1])[0];
assert.deepEqual([...first], [-61, Math.fround(0.8), 61, Math.fround(0.8)]);
const next = probe.run(3, [1, 0.2, 2, 0, 0, 0])[0];
assert.deepEqual(
  [...next],
  [61, Math.fround(0.8), -61, Math.fround(0.8), 0, 0],
);
assert.equal(probe.run(1, [2, 0])[0][0], -61);

const grids = [
  makeGrid([[5], [3]]),
  makeGrid([
    [0, 0, 8],
    [0, 3],
  ]),
];
const chips = grids.map(() => processor("pocket", 4, 1, 0x50381e));
const mix = processor("sum", 2, 1, 0x5050);
const peaks = [0, 0];
for (let at = 0; at < 96000;) {
  const n = Math.min(128, 96000 - at);
  const [pulse] = clock.run(n);
  const rows = grids.map((grid) => grid.run(n, pulse));
  const tracks = chips.map((chip, i) => chip.run(n, ...rows[i])[0]);
  const [sum] = mix.run(n, ...tracks);
  for (let j = 0; j < n; j++) {
    const t = at + j;
    assert.equal(pulse[2 * j], 1 + Math.floor(t / 6000));
    if (t === 0 || t === 6000) assert.equal(rows[0][0][2 * j], -61);
    if (t === 5999) assert.equal(rows[0][0][2 * j], 0);
    if (t < 6000) assert.equal(rows[1][2][2 * j], 0);
    if (t === 6000) assert.equal(rows[1][2][2 * j], -44);
    for (let k = 0; k < 2; k++) {
      const x = tracks[k][2 * j];
      assert(Number.isFinite(x) && Math.abs(x) <= 1);
      peaks[k] = Math.max(peaks[k], Math.abs(x));
    }
    assert(Number.isFinite(sum[2 * j]));
  }
  assert.equal(grids[0].packet[5], grids[1].packet[5]);
  at += n;
}
assert(peaks.every((x) => x > 0.001));
assert.equal(clock.run(1)[0][0], 17);
clock.packet[0] = 0;
for (const grid of grids) {
  for (const row of grid.run(128, clock.run(128)[0]))
    assert(row.every((x) => x === 0));
}
console.log({
  peaks,
  clock: "16 steps in 96000 frames, retrigger, wrap and stop passed",
});

// Confirm the clock divider and each hardware voice without playing audio.
for (let channel = 0; channel < 4; channel++) {
  const chip = processor("pocket", 4, 1, 0x50381e);
  const lanes = Array.from({ length: 4 }, () => new Float32Array(256));
  for (let j = 0; j < 256; j += 2) lanes[channel].set([70, 0.8], j);
  let crossings = 0,
    previous = 0;
  for (let n = 0; n < 75; n++) {
    const [stereo] = chip.run(128, ...lanes);
    assert.equal(chip.packet[5], 1 << channel);
    for (let i = 0; i < stereo.length; i += 2) {
      if (previous <= 0 && stereo[i] > 0) crossings++;
      previous = stereo[i];
    }
  }
  // 200 ms at A4 yields 88 periods, with phase and hardware pitch rounding.
  if (channel < 3) assert(Math.abs(crossings - 88) <= 1);
  else assert(crossings > 0);
  lanes[channel].fill(0);
  chip.run(128, ...lanes);
  assert.equal(chip.packet[5], 0);
}

// Unrelated startup times, one authoritative transport. Exercise fractional
// beats, a mid-loop change of tempo and a wrap of the compact frame stamp.
const join = processor("tempo", 0, 1, 30);
const stamp = (proc, frame, field) => {
  proc.packet.set([field, 0x314b4c43, 1 + (frame % 737280000)], 2);
  return proc.run(128)[0].slice();
};
const edit = 83 * 800;
const newRate = 576;
const bias = 57600 * 256 - 83 * (newRate - 480);
for (const at of [0, 48129, edit, edit + 712, 737279941, 737280069]) {
  const field = at < edit ? 158 : (bias << 8) | 170;
  const reference = stamp(clock, at, field);
  assert.deepEqual(stamp(join, at, field), reference);
  for (let j = 0; j < 128; j++) {
    const t = at + j;
    const phase =
      (Math.min(t, edit) * 480 + Math.max(0, t - edit) * newRate) / 2880000;
    assert.equal(reference[j * 2], 1 + (Math.floor(phase) % 4096));
    assert(Math.abs(reference[j * 2 + 1] - (phase % 1)) < 1e-6);
  }
}
assert(stamp(join, 100000, 30).every((x) => x === 0));

// Queue only the upper bank. The last 64 samples before the downbeat
// and the first 64 after it share a single block.
const late = makeGrid([[5], [3]]);
const crossing = stamp(clock, 95936, 158);
for (const instance of [grids[0], late]) {
  instance.packet[3] = 0x1001;
  const [ch] = instance.run(128, crossing);
  assert.equal(ch[126], 0);
  assert.equal(ch[128], -68);
  assert.equal(instance.packet[5], 65536 + 17);
}
const lower = grids[1].run(128, crossing);
assert(lower[1].every((x) => x === 0));
assert.equal(grids[1].packet[5], 17);
late.packet[3] = 1;
assert.equal(late.run(128, stamp(clock, 192000, 158))[0][0], -68);
console.log(
  "Independent bar launch, mid-block switch and fresh listener passed",
);
