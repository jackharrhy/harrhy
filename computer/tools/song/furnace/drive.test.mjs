// Exercise the public register plane from a second producer without loading
// any score, transport, or reference renderer. Run after bench.mjs staging.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const dir = process.argv[2];
const devices = [
  [
    "sn76489",
    1,
    3579545,
    [
      [0, 0x85],
      [0, 0x11],
      [0, 0x90],
    ],
  ],
  [
    "aypsg",
    2,
    1789773,
    [
      [0, 90],
      [1, 1],
      [7, 62],
      [8, 13],
    ],
  ],
  [
    "dmgapu",
    4,
    4194304,
    [
      [1, 0x80],
      [2, 0xf0],
      [3, 0x40],
      [4, 0x86],
    ],
  ],
];
for (const [name, family, hz, writes] of devices)
  test(name, () => {
    const module = new WebAssembly.Module(
      readFileSync(join(dir, name + ".wasm")),
    );
    function open() {
      const api = new WebAssembly.Instance(module).exports;
      const base = api.setup(),
        info = new Uint32Array(api.memory.buffer, base, 5);
      assert.deepEqual([info[1], info[2]], [1, 1]);
      const head = new Uint32Array(api.memory.buffer, info[4], 136);
      const bus = new Float32Array(api.memory.buffer, info[4] + 544, 256);
      const out = new Float32Array(
        api.memory.buffer,
        info[4] + 544 + 1024,
        256,
      );
      head.set([256, 80 + (50 << 8)]);
      return (events, kind = family, n = 128) => {
        bus.fill(0);
        if (events) {
          bus.set([0x524731, kind, hz, n, 1, 1, events.length, 0]);
          events.forEach(
            ([address, value, offset = 0], i) =>
              (bus[8 + i] = offset * 65536 + address * 256 + value),
          );
        }
        assert.equal(api.process(n), 1);
        return out.slice(0, n * 2);
      };
    }
    const a = open(),
      b = open();
    assert.ok(!a(null).some(Boolean));
    assert.ok(!a(writes, 99).some(Boolean));
    assert.ok(
      !a([
        [1, 0, 2],
        [1, 0, 1],
      ]).some(Boolean),
    );
    const start = [[255, 0]].concat(writes);
    assert.deepEqual(a(start, family, 1), b(start, family, 1));
    // The SN divider starts at zero. Its first edge takes 1024 chip clocks.
    for (let i = 0; i < 2; i++) assert.deepEqual(a([]), b([]));
    const block = a([]);
    assert.ok(block.some((x) => Math.abs(x) > 1e-5));
    assert.deepEqual(b([]), block);
    assert.ok(!a(null).some(Boolean));
    assert.deepEqual(a([]), b([]));
    assert.deepEqual(a([[255, 0]]), open()([[255, 0]]));
    assert.ok(b([]).some((x) => Math.abs(x) > 1e-5));
  });
