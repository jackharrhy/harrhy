import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  copyFileSync,
  cpSync,
} from "node:fs";
import { spawn } from "node:child_process";
import { resolve, join } from "node:path";
import { area, survey } from "./survey.ts";
import { exportScene } from "./blender.ts";

const root = resolve(import.meta.dirname, "../..");
process.chdir(root);
const env = process.env;
const exe = process.platform === "win32" ? ".exe" : "";
const work = resolve("target/atlas-data");
const project = resolve(env.ATLAS_PROJECT || "target/atlas-world");
const player = resolve(env.ATLAS_PLAYER || "target/world/native/player" + exe);
const maps = join(project, "data/maps");
function validate(name: string) {
  if (!name || !/^[a-zA-Z0-9_-]{1,31}$/.test(name))
    throw Error(
      "Use a World map ID of up to 31 letters, digits, dashes or underscores",
    );
}
function document(name: string) {
  validate(name);
  return join(maps, name, "map.fmap");
}
function start(path: string, args: string[], extra: NodeJS.ProcessEnv = {}) {
  const proc = spawn(path, args, {
    env: { ...env, ...extra },
    stdio: "inherit",
  });
  return new Promise<void>((ok, fail) => {
    proc.once("error", fail);
    proc.once("exit", (code, signal) =>
      code === 0 ? ok() : fail(Error(path + " exited " + (signal || code))),
    );
  });
}
function open(name: string) {
  const path = document(name);
  if (!existsSync(path)) throw Error("Missing " + path);
  return start(player, ["play", "--map", path], {
    COMPUTER_ENGINE_DIR: resolve("engine"),
    COMPUTER_ROOM_ID: "",
  });
}
async function cook(name: string, folder: string) {
  const path = document(name);
  if (existsSync(join(maps, name)))
    throw Error("Map already exists. Choose another name to preserve edits.");
  if (!env.ATLAS_PROJECT) {
    mkdirSync(maps, { recursive: true });
    for (const dir of ["data/materials", "data/defs", "program"])
      cpSync(resolve("../games/world", dir), join(project, dir), {
        recursive: true,
        force: false,
      });
    if (!existsSync(join(project, "game.fproj")))
      copyFileSync("../games/world/game.fproj", join(project, "game.fproj"));
  }
  if (!existsSync(join(project, "game.fproj")))
    throw Error("Expected a World project at " + project);
  mkdirSync(maps, { recursive: true });
  const scratch = mkdtempSync(join(maps, ".atlas-"));
  const mac = process.platform === "darwin";
  const windows = process.platform === "win32";
  const library = (id: string) => {
    const file = windows ? id + ".dll" : "lib" + id + (mac ? ".dylib" : ".so");
    for (const base of [
      "target/atlas-libs",
      ...(mac ? ["/opt/homebrew/lib", "/usr/local/lib"] : []),
    ])
      if (existsSync(resolve(base, file))) return resolve(base, file);
    return file;
  };
  const local: NodeJS.ProcessEnv = {};
  if (!env.ATLAS_GDAL && existsSync("target/atlas-libs/gdal_data")) {
    local.GDAL_DATA = resolve("target/atlas-libs/gdal_data");
    local.PROJ_DATA = resolve("target/atlas-libs/proj_data");
  }
  const native = resolve("target/tools/atlas" + exe);
  const file = (id: string) => join(folder, id);
  const ground = file("dtm.tif");
  try {
    await start(
      native,
      [
        env.ATLAS_GDAL || library("gdal"),
        ground,
        existsSync(file("dsm.tif")) ? file("dsm.tif") : ground,
        file("map.osm"),
        file("site"),
        resolve("tools/atlas/osmconf.ini"),
        file("buildings.geojson"),
        env.ATLAS_GEOS || library("geos_c"),
        scratch,
        name,
        project,
      ],
      local,
    );
    const metadata = JSON.parse(String(readFileSync(file("survey.json"))));
    copyFileSync(file("survey.json"), join(scratch, "survey.json"));
    exportScene(folder, metadata.sources, join(scratch, "atlas.glb"));
    renameSync(scratch, join(maps, name));
    console.log(path + "\n" + join(maps, name, "atlas.glb"));
    return path;
  } finally {
    if (existsSync(scratch)) rmSync(scratch, { recursive: true, force: true });
  }
}
async function generate(name: string, lat: number, lon: number, size: number) {
  validate(name);
  if (existsSync(join(maps, name)))
    throw Error("Map already exists. Use open or choose a new ID.");
  const a = area(lat, lon, size);
  mkdirSync(work, { recursive: true });
  const dir = mkdtempSync(join(work, name + "-"));
  console.log("Survey", dir);
  await survey(dir, a);
  const path = await cook(name, dir);
  return { path, dir };
}

const [action, name, ...args] = process.argv.slice(2);
switch (action) {
  case "build":
    mkdirSync("target/tools", { recursive: true });
    await start(env.COMPUTER_ODIN || "odin", [
      "build",
      "tools/atlas",
      "-collection:engine=engine",
      "-collection:shared=shared",
      "-out:target/tools/atlas" + exe,
      "-o:speed",
      "-vet",
      "-strict-style",
      ...(process.platform === "darwin"
        ? ["-extra-linker-flags:-fuse-ld=/usr/bin/ld"]
        : []),
    ]);
    break;
  case "survey":
    await generate(name, Number(args[0]), Number(args[1]), Number(args[2]));
    break;
  case "import": {
    validate(name);
    if (existsSync(join(maps, name)))
      throw Error("Map already exists. Choose another name to preserve edits.");
    const origin = resolve(args[0]);
    mkdirSync(work, { recursive: true });
    const dir = mkdtempSync(join(work, name + "-"));
    for (const item of [
      "survey.json",
      "dtm.tif",
      "dsm.tif",
      "map.osm",
      "buildings.geojson",
    ]) {
      if (item === "dsm.tif" && !existsSync(join(origin, item))) continue;
      copyFileSync(join(origin, item), join(dir, item));
    }
    await cook(name, dir);
    break;
  }
  case "open":
    await open(name);
    break;
  case "stitch": {
    const { panel } = await import("./panel.ts");
    await panel(generate, open, maps);
    break;
  }
  default:
    throw Error(
      "Use build | survey NAME LAT LON METRES | import NAME DIRECTORY | open NAME | stitch",
    );
}
