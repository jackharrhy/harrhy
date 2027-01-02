// One input per 60 Hz tick. The two hosts independently encode the RX rings.
import { writeFileSync } from "node:fs";
const samples = Buffer.alloc(192 * 36);
function event(i, kind, ...args) {
  const at = i * 36;
  samples.writeUInt32LE(kind, at);
  args.forEach((value, j) => {
    const offset = at + (j + 1) * 4;
    if (kind === 3 && j < 6) samples.writeFloatLE(value, offset);
    else samples.writeUInt32LE(value, offset);
  });
}
function click(i, x, y) {
  event(i, 3, x, y, 0, 0, 0, 0, 1, 1);
  event(i + 1, 3, x, y, 0, 0, 0, 0, 0, 2);
}
event(0, 5, 960, 600, 100);
click(4, 39, 245);
click(7, 247, 324);
click(11, 759, 15);
for (let i = 0; i < 3; i++) {
  const t = 16 + 56 * i;
  event(t, 3, 850, 540, 0, 0, 0, 0, 1, 1);
  for (let j = 1; j <= 22; j++)
    event(t + j, 3, 850 - 6 * j, 540 - 3 * j, -6, -3, 0, 0, 1, 0);
  event(t + 23, 3, 718, 474, 0, 0, 0, 0, 0, 2);
  event(t + 24, 3, 480, 300, 0, 0, 0, -18, 0, 3);
  event(t + 26, 1, 43, 1, 0);
  event(t + 27, 1, 43, 0, 0);
  event(t + 28, 5, 832, 540, 100);
  event(t + 40, 5, 960, 600, 100);
  event(t + 42, 3, 480, 300, 0, 0, 0, 18, 0, 3);
}
writeFileSync(process.argv[2], samples);
