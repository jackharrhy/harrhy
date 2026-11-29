#!/usr/bin/env node
/**
 * Bake live WorldAssetCell state from a running local World dev server
 * back into the repo's canonical `apps/world/content/textures.json`.
 */
import { writeFile } from "node:fs/promises";
import { parseTexturePack } from "@harrhy/binblock";

const origin = process.env.HARRHY_WORLD_ORIGIN ?? "http://127.0.0.1:3189";
const res = await fetch(`${origin}/author/state`, { cache: "no-store" });
if (!res.ok) {
  console.error(`Failed to fetch ${origin}/author/state: HTTP ${res.status}`);
  process.exit(1);
}
const state = await res.json();
const pack = parseTexturePack(state.textures);
if (!pack) {
  console.error("Server returned invalid TexturePack v1 schema.");
  process.exit(1);
}
const target = new URL("../content/textures.json", import.meta.url);
await writeFile(target, JSON.stringify(pack, null, 2) + "\n", "utf8");
console.log(
  `Baked ${pack.textures.length} textures from ${origin} -> apps/world/content/textures.json`,
);
