// Exercise actual editor commits and player movement in a private copy of the
// 512 m MUN survey. No edited files are written into the imported project.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

process.chdir(resolve(import.meta.dirname, "../.."));
const player = resolve(
  process.env.ATLAS_PLAYER || "target/world/native/player",
);
const src = resolve(process.env.ATLAS_PROJECT || "target/atlas-world");
const name = process.argv[2] || "mun-csg";
assert.match(name, /^[a-zA-Z0-9_-]{1,31}$/);
const dest = mkdtempSync(resolve("target/qeii-"));
const project = join(dest, "project");
console.log(dest);
const folder = join("data/maps", name);
cpSync("../games/world", project, { recursive: true });
cpSync(join(src, folder), join(project, folder), { recursive: true });
const path = join(project, folder, "map.fmap");
const text = () => readFileSync(path, "utf8");
if (process.argv.includes("--enamel")) {
  // Four untagged links in the original survey used the edge-aware finish.
  // Bring that workload back only in the disposable replay project.
  const heavy = text().replace(
    /(group = "way-(?:1158839899|115883991[456])" [^\n]*?mat = )"glass"/g,
    '$1"enamel"',
  );
  assert((heavy.match(/mat = "enamel"/g) ?? []).length >= 119);
  writeFileSync(path, heavy);
}
const original = text();
// Identify the north-west wall by survey identity and end point, never by
// document ordinal. The hypothetical door isn't part of OpenStreetMap.
const wall = original
  .split("\n")
  .find(
    (row) =>
      row.includes('group = "relation-9072451"') &&
      row.includes('name = "Wall-0-') &&
      row.includes("vec3(-0.99085,") &&
      row.includes("vec3(-49.92263,"),
  );
assert(wall, "Expected the original 512 m QEII survey");
const wallId = Number(wall.match(/id = (\d+)/)?.[1]);
const cutter =
  Math.max(
    ...Array.from(original.matchAll(/id = (\d+)/g), (m) => Number(m[1])),
  ) + 1;
const pose = "setpos -28.607 -2 -32.528 -140.94 1";
const walk = ["--key-at", "20=26,1", "--key-at", "108=26,0"];
const size = process.env.ATLAS_SIZE || "2560x1600";
function render(
  label: string,
  command: string,
  ticks: number,
  args: string[] = [],
) {
  const bgra = join(dest, label + ".bgra");
  const log = execFileSync(
    player,
    [
      "play",
      "--map",
      path,
      "--headless",
      "--quit-after",
      String(ticks),
      "--exec",
      command,
      "--resolution",
      size,
      ...args,
      "--capture-bgra",
      bgra,
    ],
    {
      encoding: "utf8",
      env: {
        ...process.env,
        COMPUTER_ENGINE_DIR: resolve("engine"),
        COMPUTER_DATA_DIR: dest,
        COMPUTER_ROOM_ID: "",
        COMPUTER_PROJECT_DIR: "",
      },
    },
  );
  writeFileSync(join(dest, label + ".log"), log);
  console.log(label, log.trim().split("\n").slice(-3).join(" "));
  return log;
}
function distance(log: string) {
  const row = Array.from(log.matchAll(/^view .*?\[([^\]]+)\]/gm)).at(-1);
  assert(row);
  const [x, , z] = row[1].split(",").map(Number);
  return (x + 25.45674) * 0.63016421 + (z + 28.64592) * 0.77646189;
}
render("before", pose, 35);
const blocked = distance(render("blocked", pose, 128, walk));
assert(blocked < 0 && blocked > -1, "Closed wall failed to stop the player");
// Hold Q and scroll while facing the diagonal wall, then save via console.
// Its axis-aligned bounds extend well past both sides of the actual wall.
render("finish", pose, 160, [
  "--key-at",
  "15=20,1",
  "--wheel-at",
  "19=0,-1",
  "--capture-at",
  "34=" + join(dest, "picker.bgra"),
  "--key-at",
  "46=20,0",
  "--key-at",
  "88=53,1",
  "--key-at",
  "89=53,0",
  "--text-at",
  "94=save",
  "--key-at",
  "97=40,1",
  "--key-at",
  "98=40,0",
]);
const updated = text();
const changed = wall.replace(
  'mat = "cast_in_place"',
  'mat = "painted_concrete"',
);
assert.notEqual(changed, wall);
assert(
  updated === original.replace(wall, changed),
  "Q should change only the targeted wall",
);
// Stage an additive tool in the disposable fixture. World handles subtraction,
// saving and contact reconstruction when the editor switches the operation.
const scope = process.argv.includes("--unscoped")
  ? ""
  : `csg_targets = [${wallId}] `;
const tool = `  { id = ${cutter} kind = "box" name = "Entrance" mat = "ochre" ${scope}csg = "add" min = vec3(-26.765,-2.46,-29.43) max = vec3(-23.955,0.64,-27.63) rot = vec3(0,39.063,0) }`;
writeFileSync(path, original.replace(/\n \]\n}/, "\n" + tool + "\n ]\n}"));
render("cut", pose + ";edit;set " + cutter + " csg sub;save", 150);
assert(
  text().includes(tool.replace('"add"', '"sub"')),
  "World did not save the cutter",
);
render("after", pose, 35);
const turn = render("inside", pose, 145, [
  ...walk,
  "--button-at",
  "123=1,1",
  "--button-at",
  "124=0,2",
  "--look-at",
  "133=1366,0",
  "--capture-at",
  "56=" + join(dest, "approach.bgra"),
  "--capture-at",
  "66=" + join(dest, "threshold.bgra"),
]);
const inside = distance(turn);
const last = Array.from(turn.matchAll(/^view .*?\[([^\]]+)\]/gm)).at(-1);
assert(
  last && Math.abs(Number(last[1].split(",")[3]) - 0.682) < 0.02,
  "Camera did not turn to face the exit",
);
assert(inside > 3, "Could not walk through the saved opening");
console.log({ wallId, cutter, blocked, inside, path });
