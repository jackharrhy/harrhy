import assert from "node:assert/strict";
import { test } from "node:test";
import {
  parseWvParityOptions,
  resolveWorldMapId,
  resolveWvMapEntry,
} from "../app/wv-parity-config.ts";

test("resolveWorldMapId resolves canonical ids and aliases", () => {
  assert.equal(resolveWorldMapId("hall"), "hall");
  assert.equal(resolveWorldMapId("pool-hall"), "hall");
  assert.equal(resolveWorldMapId("surf.bsp"), "surf");
  assert.equal(resolveWorldMapId("surf_arena"), "surf");
  assert.equal(resolveWorldMapId("garden"), "systems-garden");
  assert.equal(resolveWorldMapId("systems-garden.bsp"), "systems-garden");
  assert.equal(resolveWorldMapId("unknown"), null);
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
});

test("parseWvParityOptions resolves ws override, sauce preset, and player name", () => {
  const opts = parseWvParityOptions(
    "?map=systems-garden&sauce=modern&ws=ws://127.0.0.1:7778&name=jack",
    "hall",
  );
  assert.equal(opts.map.id, "systems-garden");
  assert.equal(opts.sauce, "modern");
  assert.equal(opts.wsUrl, "ws://127.0.0.1:7778/");
  assert.equal(opts.playerName, "jack");

  const invalidWs = parseWvParityOptions("?ws=http://bad", "surf");
  assert.equal(invalidWs.wsUrl, null);
  assert.equal(invalidWs.map.id, "surf");
  assert.equal(invalidWs.sauce, "90s");
});
