// Export the SDK's Spleen ROM for Odin hosts without compiling or embedding
// the C header in each Wasm session. See Spleen-LICENSE.txt.
import { readFileSync, writeFileSync } from "node:fs";
const source = readFileSync(new URL("fb_bios_font.h", import.meta.url), "utf8");
export function spleen(face: "8x16" | "5x8") {
  const rows = face === "8x16" ? 16 : 8;
  const body = source.split("fb_spleen_" + face + "[")[1]?.split("}")[0];
  const bytes = Buffer.from(body?.match(/0x[\da-f]{2}/gi)?.map(Number) ?? []);
  if (bytes.length !== 95 * rows)
    throw Error("Invalid Spleen " + face + " ROM");
  return bytes;
}

if (import.meta.main) {
  const bytes = spleen("8x16");
  const file = new URL("gen/spleen-8x16.bin", import.meta.url);
  if (process.argv.includes("--check")) {
    if (!readFileSync(file).equals(bytes))
      throw Error("Run node sdk/board/font.ts");
  } else writeFileSync(file, bytes);
}
