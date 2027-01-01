// Run from computer/ after building both portable kernels. No device required.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

function open(name, bank) {
  const { exports: api } = new WebAssembly.Instance(
    new WebAssembly.Module(readFileSync("carts/" + name + "/dsp.wasm")),
  );
  const info = api.setup();
  const [, inputs, outputs, , packet] = new Uint32Array(
    api.memory.buffer,
    info,
    5,
  );
  const offset = name === "sequencer" ? 72 : 0;
  const address = api.reserve_asset(offset + bank.length);
  const data = new Uint8Array(api.memory.buffer, address, offset + bank.length);
  if (offset) data.set(Buffer.from("FGS1"));
  data.set(bank, offset);
  assert.equal(api.bind_asset(), 1);
  const words = new Uint32Array(api.memory.buffer, packet, 8);
  const buses = offset
    ? Array.from(
        { length: 3 },
        (_, i) =>
          new Float32Array(
            api.memory.buffer,
            packet + 544 + (inputs + i) * 1024,
            6,
          ),
      )
    : [];
  words.set(offset ? [256, 0, 1, 0x314b4c43, 0] : [256, 100 + 25600, 0, 0, 0]);
  const samples = new Float32Array(
    api.memory.buffer,
    packet + 544 + (inputs + (offset ? 3 : outputs - 1)) * 1024,
    256,
  );
  return (n, frame) => {
    if (offset) words[4] = frame + 1;
    assert.equal(api.process(n), 1);
    if (frame < 2)
      for (const events of buses) {
        assert.equal(events[2], frame === 0 ? 1 : 0);
        if (frame === 0)
          assert.equal(
            events[4],
            255,
            "the first sample must release held chip notes",
          );
      }
    return samples.subarray(0, 2 * n);
  };
}

function compare(file) {
  const bank = readFileSync(file);
  const deck = open("song", bank);
  const pattern = open("sequencer", bank);
  const timings = [[], []];
  let frame = 0,
    energy = 0;
  for (let i = 0; i < 4096; i++) {
    const n = i % 16 === 0 ? 1 : i % 16 === 1 ? 73 : 128;
    const start = performance.now();
    const a = deck(n, frame);
    const mid = performance.now();
    const b = pattern(n, frame);
    const end = performance.now();
    if (i >= 256 && n === 128) {
      timings[0].push((mid - start) * 1000);
      timings[1].push((end - mid) * 1000);
    }
    assert.deepEqual(b, a, "Pattern and Song Deck diverged at frame " + frame);
    for (const value of a) energy += value * value;
    frame += n;
  }
  assert(energy > 0 && Number.isFinite(energy));
  console.log(
    file,
    frame,
    "identical stereo frames, 128-frame p50/p95 µs (Deck, Sequencer)",
    timings.map((series) => {
      series.sort((a, b) => a - b);
      return [0.5, 0.95].map((q) =>
        series[Math.floor(q * series.length)].toFixed(3),
      );
    }),
  );
}
for (const file of ["shared/song/fixture.fsng", ...process.argv.slice(2)])
  compare(file);
