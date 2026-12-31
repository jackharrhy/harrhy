// Export the SDK's Spleen ROM for Odin hosts without compiling or embedding
// the C header in each Wasm session. See Spleen-LICENSE.txt.
import { readFileSync, writeFileSync } from "node:fs";
const source = readFileSync(new URL("fb_bios_font.h", import.meta.url), "utf8");
const body = source.match(/fb_spleen_8x16\[[^\]]+\]\s*=\s*\{([^}]+)\}/)?.[1];
const bytes = Buffer.from(body?.match(/0x[\da-f]{2}/gi)?.map(Number) ?? []);
if (bytes.length !== 95 * 16) throw Error("Invalid Spleen 8x16 ROM");
const file = new URL("gen/spleen-8x16.bin", import.meta.url);
if (process.argv.includes("--check")) {
  if (!readFileSync(file).equals(bytes))
    throw Error("Run node sdk/board/font.ts");
} else writeFileSync(file, bytes);
