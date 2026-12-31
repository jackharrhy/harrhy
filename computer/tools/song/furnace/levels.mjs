// Original non-musical test. Each lane retriggers a fixed calibration
// pitch at a different interval. Orders deliberately reuse one pattern.
import { writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
const join = (...items) => Buffer.concat(items.map((x) => Buffer.from(x)));
const u16 = (x) => [x & 255, x >> 8];
const u32 = (x) => [...u16(x), ...u16(x >>> 16)];
function float(x) {
  const b = Buffer.alloc(4);
  b.writeFloatLE(x);
  return b;
}
function block(tag, ...items) {
  const b = join(...items);
  return join(tag, u32(b.length), b);
}
const chips = [
  [3, 4],
  [128, 3],
  [4, 4],
];
const channels = 11,
  rows = 32,
  orders = 4;
const song = block(
  "SNG2",
  float(60),
  [1, 1],
  u16(rows),
  u16(orders),
  [4, 16],
  u16(1),
  u16(1),
  [1],
  u16(6),
  Buffer.alloc(30),
  "Levels\0\0",
  Buffer.alloc(orders * channels),
  Buffer.alloc(2 * channels, 1),
  Buffer.alloc(7 * channels),
);
const levels = [15, 15, 13, 11, 8, 6, 4, 3, 11, 9, 7, 6, 5, 4, 3, 2];
const macro = join(u16(8), [0, 16, 8, 255, 0, 1, 0, 1], levels, [255]);
const instrument = block(
  "INS2",
  u16(240),
  u16(0),
  "NA",
  u16(6),
  "Probe\0",
  "MA",
  u16(macro.length),
  macro,
  "EN",
);
const patterns = Array.from({ length: channels }, (_, k) => {
  const cells = [];
  for (let j = 0; j < rows; j++) {
    const gain = 2 + ((j * 7 + k) % 14);
    if (j % (3 + (k % 4)) === 0) cells.push(7, 105 + (k % 3) * 12, 0, gain);
    else cells.push(4, gain);
  }
  return block("PATN", [0, k], u16(0), [0], cells, [255]);
});
const parts = [
  [1, [song]],
  [4, [instrument]],
  [7, patterns],
];
function info(at) {
  return block(
    "INF2",
    "Pulse lab\0Stitch\0",
    Buffer.alloc(6),
    float(440),
    [1],
    float(1),
    u16(channels),
    u16(chips.length),
    ...chips.map(([id, n]) =>
      join(u16(id), u16(n), float(1), float(0), float(0)),
    ),
    u32(0),
    [1],
    ...parts.map(([id, blocks]) =>
      join(
        [id],
        u32(blocks.length),
        ...blocks.map((b) => {
          const ptr = u32(at);
          at += b.length;
          return ptr;
        }),
      ),
    ),
    [0],
  );
}
const file = join(
  "-Furnace module-",
  u16(240),
  u16(0),
  u32(32),
  Buffer.alloc(8),
  info(32 + info(0).length),
  ...parts.flatMap(([, b]) => b),
);
writeFileSync(
  process.argv[2],
  process.argv.includes("--raw") ? file : deflateSync(file),
  { flag: "wx" },
);
