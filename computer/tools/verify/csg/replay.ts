// Run from computer/ after building target/tools/bake. No renderer or device.
import { execFileSync } from "node:child_process";
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";

const stage = mkdtempSync(resolve("target/csg-"));
const world = resolve(stage, "world");
const cart = resolve(stage, "cart");
const object = resolve(stage, "replay.o");
const exe = resolve(stage, "replay");
const run = (cmd: string, args: string[]) =>
  execFileSync(cmd, args, { stdio: ["ignore", 2, 2] });

try {
  cpSync("../games/world", world, { recursive: true });
  const map = resolve(world, "data/maps/workshop/map.fmap");
  const text = readFileSync(map, "utf8");
  assert(!/\bid\s*=\s*(203|204)\b/.test(text));
  const edited = text.replace(
    /brushes\s*=\s*\[/,
    (m) =>
      // Supply the test bench first so this replay is independent of game furniture.
      m +
      '\n        { id = 204 kind = "box" mat = "cast_in_place" min = vec3(-2,0.5,-1.4) max = vec3(2,0.88,0) }' +
      '\n        { id = 203 kind = "box" csg = "sub" mat = "csg_sub" min = vec3(-0.38,0.6,-1) max = vec3(0.38,1.1,-0.3) }',
  );
  assert.notEqual(text, edited);
  writeFileSync(map, edited);
  run("target/tools/bake", [world, cart]);
  run(process.env.COMPUTER_ODIN ?? "odin", [
    "build",
    "tools/verify/csg",
    "-collection:engine=engine",
    "-collection:shared=shared",
    "-collection:computer=sdk/odin",
    "-collection:direct=" + stage,
    "-build-mode:obj",
    "-use-single-module",
    "-o:speed",
    "-out:" + object,
  ]);
  run("clang", [
    "-O2",
    "-ffp-contract=off",
    "-Wl,-dead_strip",
    "-DFB_NO_LINKED_ROOT",
    "-Isdk",
    object,
    "hosts/native/odin/linked/bridge.c",
    "-o",
    exe,
  ]);
  execFileSync(exe, [resolve(cart, "assets/workshop.fbr")], {
    stdio: "inherit",
  });
  // The replay's generated array sizes depend on its cutter and test bench.
  if (process.env.COMPUTER_KEEP_STAGE === "1")
    cpSync(resolve(cart, "config"), "target/verify/csg/cart/config", {
      recursive: true,
    });
} finally {
  rmSync(stage, { recursive: true, force: true });
}
