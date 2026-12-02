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
  assert.equal(resolveWorldMapId("hall.wmap"), "hall");
  assert.equal(resolveWorldMapId("pool"), "hall");
  assert.equal(resolveWorldMapId("unknown"), null);
});

test("resolveWvMapEntry maps World KV3 .wmap aliases cleanly", () => {
  assert.equal(resolveWvMapEntry(null).id, "hall");
  assert.equal(resolveWvMapEntry(null, "hall").id, "hall");
  assert.equal(resolveWvMapEntry("pool-hall", "hall").id, "hall");
  assert.equal(resolveWvMapEntry("hall.wmap", "hall").kind, "wmap");
  assert.equal(resolveWvMapEntry("hall", "hall").unitsPerMetre, 32);
});

test("parseWvParityOptions resolves ws override, sauce preset, and player name", () => {
  const opts = parseWvParityOptions(
    "?map=hall&sauce=modern&ws=ws://127.0.0.1:7778&name=jack",
    "hall",
  );
  assert.equal(opts.map.id, "hall");
  assert.equal(opts.sauce, "modern");
  assert.equal(opts.wsUrl, "ws://127.0.0.1:7778/");
  assert.equal(opts.playerName, "jack");

  const invalidWs = parseWvParityOptions("?ws=http://bad", "hall");
  assert.equal(invalidWs.wsUrl, null);
  assert.equal(invalidWs.map.id, "hall");
  assert.equal(invalidWs.sauce, "90s");
});
