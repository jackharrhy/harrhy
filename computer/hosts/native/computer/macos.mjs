// Local development bundle. Finder and the CLI use the same native host.
import { execFileSync as run } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";

const [, , output, native] = process.argv;
if (process.platform !== "darwin" || !output?.endsWith(".app") || !native)
  throw Error(
    "Usage on macOS: node hosts/native/computer/macos.mjs OUTPUT.app WORLD_NATIVE",
  );
const dest = resolve(output);
if (existsSync(dest)) throw Error("Choose a new destination");
const stage = mkdtempSync(join(dirname(dest), ".computer-"));
const app = join(stage, "ComputerJack.app");
const root = join(app, "Contents");
const resources = join(root, "Resources");
const exe = join(root, "MacOS/ComputerJack");
const frameworks = join(root, "Frameworks");
const sign = (file) => run("codesign", ["--force", "--sign", "-", file]);
try {
  mkdirSync(dirname(exe), { recursive: true });
  mkdirSync(frameworks);
  run(process.execPath, ["hosts/native/computer/package.mjs", resources], {
    stdio: "inherit",
  });
  copyFileSync("hosts/native/computer/camera.plist", join(root, "Info.plist"));
  const icons = join(stage, "ComputerJack.iconset");
  mkdirSync(icons);
  run("swift", ["hosts/native/computer/icon.swift", icons]);
  run("iconutil", [
    "-c",
    "icns",
    icons,
    "-o",
    join(resources, "ComputerJack.icns"),
  ]);
  copyFileSync(join(native, "player"), exe);
  const play = join(native, "play");
  // Never combine an older World wall with a newer installed Stitch catalog.
  for (const { id } of [
    ...JSON.parse(readFileSync(join(resources, "play/boot.json"))).apps,
    { id: "stitch" },
  ]) {
    const file = id + ".wasm";
    const cart = readFileSync(join(resources, "programs", file));
    if (
      !cart.equals(
        readFileSync(join(play, id === "stitch" ? "" : "apps", file)),
      )
    )
      throw Error(
        "Rebuild both targets before packaging. Mismatched cart " + id,
      );
  }
  cpSync(play, join(resources, "World/play"), { recursive: true });
  const materials = join(resources, "World/engine/data/materials");
  mkdirSync(materials, { recursive: true });
  if (existsSync("engine/data/materials"))
    cpSync("engine/data/materials", materials, { recursive: true });
  writeFileSync(join(resources, "author-root"), resolve("../games/world"));

  // Resolve the exact libraries used at link time and remove build-tree paths.
  const paths = run("otool", ["-l", exe], { encoding: "utf8" });
  const rpath = paths.match(
    /cmd LC_RPATH\s+cmdsize \d+\s+path (.+?) \(offset/,
  )[1];
  const sdl = paths.match(/name (\/.*\/libSDL3\.0\.dylib) \(offset/)[1];
  for (const [file, from] of [
    ["libwasmedge.0.dylib", join(rpath, "libwasmedge.0.dylib")],
    ["libSDL3.0.dylib", sdl],
  ]) {
    const copy = join(frameworks, file);
    copyFileSync(from, copy);
    sign(copy);
  }
  run("install_name_tool", [
    "-rpath",
    rpath,
    "@executable_path/../Frameworks",
    "-change",
    sdl,
    "@rpath/libSDL3.0.dylib",
    exe,
  ]);
  sign(app);
  run("codesign", ["--verify", "--strict", "--deep", app]);
  renameSync(app, dest);
} finally {
  rmSync(stage, { recursive: true, force: true });
}
