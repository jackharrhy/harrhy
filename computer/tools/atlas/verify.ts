import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  cpSync,
  readFileSync,
  writeFileSync,
  mkdtempSync,
  rmSync,
} from "node:fs";
import { resolve, join } from "node:path";
import { area } from "./survey.ts";

process.chdir(resolve(import.meta.dirname, "../.."));
const player = resolve(
  process.env.ATLAS_PLAYER || "target/world/native/player",
);
const hash = (file: string) =>
  createHash("sha256").update(readFileSync(file)).digest("hex");
const binary = hash(player);
const pack = join(player, "../play/game.pack");
const assets = hash(pack);
assert.equal(area(47.56, -52.71, 320).epsg, 32622);
assert.throws(() => area(89, -45, 320));

// Only edit a disposable project. The source survey and its metadata stay intact.
const tmp = mkdtempSync(resolve("target/atlas test-"));
const project = join(tmp, "project");
const name = process.argv[2] || "water-ready";
assert.match(name, /^[a-zA-Z0-9_-]{1,31}$/);
const map = join(project, "data/maps", name, "map.fmap");
const env = {
  ...process.env,
  COMPUTER_ENGINE_DIR: resolve("engine"),
  COMPUTER_DATA_DIR: tmp,
  COMPUTER_PROJECT_DIR: "",
  COMPUTER_ROOM_ID: "",
};
const run = (label: string, command: string, source = map) => {
  const path = join(tmp, label + ".bgra");
  execFileSync(
    player,
    [
      "play",
      "--map",
      source,
      "--headless",
      "--quit-after",
      "60",
      "--resolution",
      "960x600",
      "--capture-bgra",
      path,
      "--exec",
      command,
    ],
    { env, stdio: "inherit" },
  );
  return hash(path);
};
try {
  cpSync("../games/world", project, { recursive: true });
  cpSync(
    resolve(
      process.env.ATLAS_PROJECT || "target/atlas-world",
      "data/maps",
      name,
    ),
    join(map, ".."),
    { recursive: true },
  );
  const text = () => readFileSync(map, "utf8");
  const glb = readFileSync(join(map, "..", "atlas.glb"));
  assert.equal(glb.toString("ascii", 0, 4), "glTF");
  const model: { materials: { name: string }[]; nodes: unknown[] } = JSON.parse(
    glb.toString("utf8", 20, 20 + glb.readUInt32LE(12)),
  );
  const names = new Set(model.materials.map((m) => m.name));
  assert.equal(names.size, model.materials.length, "Duplicate glTF finishes");
  const brushes = text()
    .split("\n")
    .filter((row) => row.includes('kind = "convex"'));
  assert(brushes.length > 0 && model.nodes.length >= brushes.length);
  for (const row of brushes) {
    const mat = row.match(/ mat = "([^"]+)"/)?.[1];
    assert(mat && names.has(mat), "Missing World finish in Blender export");
  }
  const wall = text()
    .split("\n")
    .find(
      (line) =>
        line.includes('kind = "convex"') &&
        line.includes('name = "Wall-0-') &&
        !line.includes('mat = "jade"'),
    );
  assert(wall, "Choose a survey with buildings");
  const id = wall.match(/id = (\d+)/)?.[1];
  assert(id);
  const initial = run("before", "edit;edit " + id);
  run("edit", "edit;set " + id + " mat jade;save");
  assert.match(text(), new RegExp("id = " + id + ' .* mat = "jade"'));
  assert.notEqual(
    run("reopened", "edit;edit " + id),
    initial,
    "material should change the selected wall",
  );
  const next = join(project, "data/maps/other");
  cpSync(join(map, ".."), next, { recursive: true });
  const other = join(next, "map.fmap");
  writeFileSync(
    other,
    text().replace(
      /role = "player" pos = vec3\([^)]+\)/,
      'role = "player" pos = vec3(0,90,0)',
    ),
  );
  run("control", "getpos");
  run("reference", "getpos", other);
  run("switch", "map other");
  const frame = (label: string) => readFileSync(join(tmp, label + ".bgra"));
  const pixels = frame("switch");
  function distance(label: string) {
    const target = frame(label);
    let error = 0;
    for (let i = 0; i < pixels.length; i += 4)
      error += Math.abs(pixels[i + 1] - target[i + 1]);
    return error / (pixels.length / 4);
  }
  assert(
    distance("reference") < distance("control"),
    "switch must match direct opening of the second map",
  );

  assert.equal(hash(player), binary);
  assert.equal(hash(pack), assets);
  console.log(
    "Verified map open, material save, reopen, switch, and unchanged World player and pack.",
  );
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
