import assert from "node:assert/strict";
import { test } from "node:test";
import {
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

test("resolveWvMapEntry maps World BSP aliases cleanly", () => {
  assert.equal(resolveWvMapEntry(null, "hall").id, "hall");
  assert.equal(resolveWvMapEntry("pool-hall", "hall").id, "hall");
  assert.equal(resolveWvMapEntry("surf.bsp", "hall").kind, "bsp");
  assert.equal(resolveWvMapEntry("surf_arena", "hall").id, "surf");
  assert.equal(resolveWvMapEntry("garden", "hall").id, "systems-garden");
  assert.equal(
    resolveWvMapEntry("systems-garden", "hall").url,
    "/maps/systems-garden.bsp",
  );
  assert.equal(resolveWvMapEntry(null, "street").id, "hall");
});

test("parseWvParityOptions resolves ws override, sauce preset, and player name", () => {
  const opts = parseWvParityOptions(
    "?renderer=wv&map=systems-garden&sauce=modern&ws=ws://127.0.0.1:7778&name=jack",
    "hall",
  );
  assert.equal(opts.enabled, true);
  assert.equal(opts.map.id, "systems-garden");
  assert.equal(opts.sauce, "modern");
  assert.equal(opts.wsUrl, "ws://127.0.0.1:7778/");
  assert.equal(opts.playerName, "jack");

  const invalidWs = parseWvParityOptions("?renderer=wv&ws=http://bad", "surf");
  assert.equal(invalidWs.wsUrl, null);
  assert.equal(invalidWs.map.id, "surf");
  assert.equal(invalidWs.sauce, "90s");
});
