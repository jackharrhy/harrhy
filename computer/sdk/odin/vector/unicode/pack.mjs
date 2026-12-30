// Input is font/precompiled/unifont_all-16.0.04.hex from GNU Unifont.
// Sorted code point and byte offset pairs followed by the original 8x16
// and 16x16 bitmap rows. Binary search avoids a dense 1.1M-entry table.
import { readFileSync, writeFileSync } from "node:fs";
const records = [];
let offset = 0;
for (const line of readFileSync(0, "ascii").trim().split(/\r?\n/)) {
  const [id, hex] = line.split(":");
  const code = parseInt(id, 16),
    glyph = Buffer.from(hex, "hex");
  if (code < 128 || ![16, 32].includes(glyph.length)) continue;
  if (records.length && records.at(-1).code >= code)
    throw Error("unsorted hex");
  records.push({ code, glyph, offset });
  offset += glyph.length;
}
const table = Buffer.alloc(4 + (records.length + 1) * 8);
table.writeUInt32LE(records.length);
for (const [i, row] of records.entries()) {
  table.writeUInt32LE(row.code, 4 + i * 8);
  table.writeUInt32LE(row.offset, 8 + i * 8);
}
table.writeUInt32LE(offset, 8 + records.length * 8);
writeFileSync(
  new URL("glyphs.bin", import.meta.url),
  Buffer.concat([
    table,
    ...records.map((r) => r.glyph),
    readFileSync(new URL("OFL.txt", import.meta.url)),
  ]),
);
