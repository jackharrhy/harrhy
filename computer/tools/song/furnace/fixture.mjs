// Original fixed-frequency level test, using Furnace's documented v69
// INFO/PATR layout. The CLI performs the actual song load and VGM export.
import { writeFileSync } from "node:fs";
const chips = process.argv[3] === "solo" ? [4] : [3, 128, 4];
const channels = chips.reduce((n, id) => n + (id === 128 ? 3 : 4), 0);
const header = Buffer.alloc(32);
header.write("-Furnace module-");
header.writeUInt16LE(69, 16);
header.writeUInt32LE(32, 20);
const name = Buffer.from("Pulse lab\0Stitch\0");
const rows = 64,
  orders = 8;
const pointers = 8 + 24 + 224 + name.length + 4 + 20;
const info = Buffer.alloc(pointers + channels * (4 + orders + 5) + 95);
info.write("INFO");
info.writeUInt32LE(info.length - 8, 4);
info.set([0, 3, 3, 1], 8);
info.writeFloatLE(60, 12);
info.writeUInt16LE(rows, 16);
info.writeUInt16LE(orders, 18);
info.set([4, 16], 20);
info.writeUInt32LE(channels, 28);
info.set(chips, 32);
info.fill(64, 64, 96);
info.set(name, 256);
info.writeFloatLE(440, 256 + name.length);
const columns = pointers + channels * (4 + orders);
info.fill(1, columns, columns + channels * 2);
info.writeFloatLE(1, columns + 5 * channels + 1);
const patterns = Array.from({ length: channels }, (_, k) => {
  const p = Buffer.alloc(16 + rows * 12 + 1);
  info.writeUInt32LE(
    header.length + info.length + k * p.length,
    pointers + 4 * k,
  );
  p.write("PATR");
  p.writeUInt32LE(p.length - 8, 4);
  p.writeUInt16LE(k, 8);
  for (let j = 0; j < rows; j++) {
    const row = [
      j === 0 ? 9 : 0,
      j === 0 ? 3 + (k % 3) : 0,
      -1,
      2 + ((j * 7 + k) % 11),
      -1,
      -1,
    ];
    row.forEach((v, i) => p.writeInt16LE(v, 16 + j * 12 + i * 2));
  }
  return p;
});
writeFileSync(process.argv[2], Buffer.concat([header, info, ...patterns]), {
  flag: "wx",
});
