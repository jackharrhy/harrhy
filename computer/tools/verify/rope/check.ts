// Run from computer/ after building target/tools/bake.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { resolve } from "node:path";

const stage = mkdtempSync(resolve("target/rope-"));
const object = resolve(stage, "rope.o");
const exe = resolve(stage, "check");
const run = (cmd: string, args: string[]) =>
  execFileSync(cmd, args, { stdio: "inherit" });

try {
  run("target/tools/bake", [resolve("../games/world"), resolve(stage, "cart")]);
  run(process.env.COMPUTER_ODIN ?? "odin", [
    "build",
    "tools/verify/rope",
    "-collection:engine=engine",
    "-collection:shared=shared",
    "-collection:computer=sdk/odin",
    "-collection:direct=" + stage,
    "-build-mode:obj",
    "-use-single-module",
    "-o:speed",
    "-out:" + object,
  ]);
  const src = "sdk/box3d/src";
  run("clang", [
    "-O2",
    "-ffp-contract=off",
    "-ffunction-sections",
    process.platform === "darwin" ? "-Wl,-dead_strip" : "-Wl,--gc-sections",
    "-DFB_NO_LINKED_ROOT",
    "-DBOX3D_DISABLE_SIMD",
    "-DB3_MAX_WORLDS=1",
    "-Isdk",
    "-Isdk/box3d/include",
    object,
    "hosts/native/odin/linked/bridge.c",
    "sdk/box3d/bridge.c",
    ...readdirSync(src)
      .filter((name) => name.endsWith(".c"))
      .map((name) => resolve(src, name)),
    "-o",
    exe,
  ]);
  run(exe, []);
} finally {
  rmSync(stage, { recursive: true, force: true });
}
