import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
const fixture = "target/arcade/game";
cpSync("../games/world", fixture, { recursive: true });
const game = fixture + "/program/game.kv3";
writeFileSync(
  game,
  readFileSync(game, "utf8").replace('"ensemble"', '"arcade"'),
);
const sources = "target/arcade/sources";
mkdirSync(sources, { recursive: true });
const archive = sources + "/arcade_machine_01.zip";
if (!existsSync(archive)) {
  execFileSync("curl", [
    "--fail",
    "--location",
    "--silent",
    "--show-error",
    "--remove-on-error",
    "https://www.thebasemesh.com/_files/archives/b36d2d_86f3bc05bbed4e43b635644e1eab8208.zip?dn=arcade_machine_01.zip",
    "-o",
    archive,
  ]);
}
execFileSync("python3", [
  "../games/world/tools/import_workshop.py",
  sources,
  "--arcade",
  fixture + "/data",
]);
const path = fixture + "/data/maps/workshop/map.fmap";
let seat = -1;
// The existing interactive workspace drives the imported glass
// on the imported cabinet. Leave the Workshop rack and projector wired.
const map = readFileSync(path, "utf8")
  .replace('"ensemble"', '"arcade"')
  .replace(
    /role = "player" pos = vec3\([^)]+\)/g,
    () => 'role = "player" pos = vec3(' + seat++ * 0.19 + ",0,-4.6)",
  )
  .replace(/ *\{ id = (9|13) kind = .*\n/g, "")
  // Keep the solid core inside the plinth. A full model AABB occludes the screen.
  .replace(
    /\{ id = 24 kind = "model".*/,
    '{ id = 9200 kind = "box" mat = "ink" min = vec3(-0.4,0,-6.58) max = vec3(0.4,0.89,-5.68) }\n        { id = 14 kind = "model" model = "res://data/models/arcade_machine_01.fbmd" pos = vec3(0,0,-6.03) image = { material = "glass" source = "output/East throw" } actuator = { kind = "workspace" canvas = "arcade" layout_height = 800 } }',
  )
  .replace(/ *\{ id = 14 kind = "print"[^\n]*\n[^\n]*\n/, "");
writeFileSync(path, map);
