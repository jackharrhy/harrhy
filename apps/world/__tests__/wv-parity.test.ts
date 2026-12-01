import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  extractValveMapTextures,
  isWvParityRenderer,
  parseWvParityOptions,
  resolveWvMapEntry,
} from "../app/wv-parity-config.ts";

test("isWvParityRenderer detects ?renderer=wv without affecting default Three.js", () => {
  assert.equal(isWvParityRenderer(""), false);
  assert.equal(isWvParityRenderer("?room=hall"), false);
  assert.equal(isWvParityRenderer("?renderer=three"), false);
  assert.equal(isWvParityRenderer("?renderer=wv"), true);
  assert.equal(isWvParityRenderer("?room=surf&renderer=wv"), true);
});

test("resolveWvMapEntry maps BSP and Footbag .map aliases cleanly", () => {
  assert.equal(resolveWvMapEntry(null, "hall").id, "hall");
  assert.equal(resolveWvMapEntry("surf.bsp", "hall").kind, "bsp");
  assert.equal(resolveWvMapEntry("alley_yard", "hall").kind, "map");
  assert.equal(resolveWvMapEntry("alley", "hall").unitsPerMetre, 32);
  assert.equal(resolveWvMapEntry("arena-test", "hall").id, "arena_test");
  assert.equal(
    resolveWvMapEntry("dev_map", "hall").url,
    "/assets/footbag/maps/dev_map.map",
  );
});

test("parseWvParityOptions resolves ws override, sauce preset, and player name", () => {
  const opts = parseWvParityOptions(
    "?renderer=wv&map=alley_yard&sauce=90s&ws=ws://127.0.0.1:7778&name=jack",
    "hall",
  );
  assert.equal(opts.enabled, true);
  assert.equal(opts.map.id, "alley_yard");
  assert.equal(opts.sauce, "90s");
  assert.equal(opts.wsUrl, "ws://127.0.0.1:7778/");
  assert.equal(opts.playerName, "jack");

  const invalidWs = parseWvParityOptions("?renderer=wv&ws=http://bad", "surf");
  assert.equal(invalidWs.wsUrl, null);
  assert.equal(invalidWs.map.id, "surf");
  assert.equal(invalidWs.sauce, "90s");
});

test("extractValveMapTextures extracts non-tool PNG keys from alley_yard.map", () => {
  const src = readFileSync(
    new URL("../public/assets/footbag/maps/alley_yard.map", import.meta.url),
    "utf8",
  );
  const textures = extractValveMapTextures(src);
  assert.ok(textures.includes("urban/asphalt_dark"));
  assert.ok(textures.includes("urban/concrete_wall"));
  assert.ok(
    !textures.some(
      (t) => t.endsWith("clip") || t.endsWith("skip") || t.endsWith("skybox"),
    ),
  );
});
