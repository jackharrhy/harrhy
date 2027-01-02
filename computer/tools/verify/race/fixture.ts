// Generate a disposable World project. Stock World never compiles the fleet.
import assert from "node:assert/strict";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(process.argv[2] ?? "target/track/world");
mkdirSync(resolve(root, ".."), { recursive: true });
mkdirSync(root);
cpSync("../games/world", root, { recursive: true });
cpSync(new URL("./program/", import.meta.url), resolve(root, "program"), {
  recursive: true,
});

function change(file: string, ...edits: [string, string][]) {
  const path = resolve(root, file);
  let text = readFileSync(path, "utf8");
  for (const [key, value] of edits) {
    assert.equal(text.split(key).length, 2, `Expected one ${key} in ${file}`);
    text = text.replace(key, value);
  }
  writeFileSync(path, text);
}

change(
  "program/game.kv3",
  ['stitch_project = "workshop"', 'stitch_project = "pitlane"'],
  [
    'sources = ["entry.odin",',
    'sources = ["entry.odin", "race.odin", "drive.lua",',
  ],
);
change(
  "program/entry.odin",
  ["prepare=prepare_scene", "inspect=race_inspect,prepare=prepare_scene"],
  [
    "loom.installed=false",
    "if !race_meshes(r,vertices[:],indices[:]) {return false}\n    loom.installed=false",
  ],
  [
    "!hardware(r,screen) {return false}",
    "$&\n    if leads.active && !race_draw(r) {return false}",
  ],
);
change("program/leads.odin", [
  "simulate_leads(w,a)",
  "race_step()\n        simulate_leads(w,a)",
]);
change(
  "data/maps/workshop/map.fmap",
  ['canvas = "workshop"', 'canvas = "pitlane"'],
  [
    '{ id = 1 kind = "spawn" role = "player" pos = vec3(0,0,24)',
    `{ id = 9510 kind = "box" mat = "ink" min = vec3(-3.92,0,-2.13) max = vec3(3.92,0.73,2.13) }
        { id = 9511 kind = "light" pos = vec3(-2.6,2.15,0) color = color(1,0.8,0.63,1) energy = 2.4 range = 4 attenuation = 1.4 shadows = false }
        { id = 9512 kind = "light" pos = vec3(2.6,2.15,0) color = color(0.68,0.87,1,1) energy = 2.4 range = 4 attenuation = 1.4 shadows = false }
        { id = 9513 kind = "light" pos = vec3(0,2.04,0) color = color(1,0.96,0.88,1) energy = 1.4 range = 3 attenuation = 1.6 shadows = false }
        { id = 1 kind = "spawn" role = "player" pos = vec3(0,0,3.45)`,
  ],
);
