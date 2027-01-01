// Select the standard WebGPU ABI in an isolated Odin vendor collection.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  readFileSync,
  symlinkSync,
  existsSync,
  writeFileSync,
  lstatSync,
  readlinkSync,
  unlinkSync,
} from "node:fs";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";

import { target } from "../../build/target.ts";
const { dawn, lib, dependencies } = target;
const run = (file, args) =>
  execFileSync(file, args, { encoding: "utf8" }).trim();
const sha = (data) => createHash("sha256").update(data).digest("hex");
const dir = resolve("target/migration/dawn");
const vendor = join(dir, "vendor");
const pkg = join(vendor, "wgpu");
const release = dawn.url.split("/").at(-1).slice(0, -7);
const archive = join(dir, "dawn.tar.gz");
mkdirSync(pkg, { recursive: true });
if (!existsSync(archive)) run("curl", ["-fsSL", dawn.url, "-o", archive]);
assert.equal(sha(readFileSync(archive)), dawn.sha256);
run("tar", ["-xf", archive, "-C", dir]);
const compiler = process.env.COMPUTER_ODIN || "odin";
const odin = join(run(compiler, ["root"]), "vendor");
for (const name of [
  "darwin",
  "stb",
  "sdl3",
  "vulkan",
  "x11",
  "windows",
  "directx",
]) {
  const dest = join(vendor, name),
    src = join(odin, name);
  const current = lstatSync(dest, { throwIfNoEntry: false });
  if (current) {
    if (
      !current.isSymbolicLink() ||
      resolve(vendor, readlinkSync(dest)) === resolve(src)
    )
      continue;
    // A compiler upgrade can leave a valid link to the previous vendor tree.
    unlinkSync(dest);
  }
  symlinkSync(src, dest, process.platform === "win32" ? "junction" : "dir");
}
const source = readFileSync(join(odin, "wgpu/wgpu.odin"), "utf8").replaceAll(
  "\r\n",
  "\n",
);
assert.equal(
  sha(source),
  "6416f45d487223a55477d6f6629e622eda30ddf82402931f3810b764ff83b968",
  "review Odin binding changes against Dawn headers",
);
const abi = source.slice(source.indexOf("ARRAY_LAYER_COUNT_UNDEFINED"));
const create = abi.indexOf('CreateInstance :: proc "c"');
const standard =
  abi.slice(0, abi.indexOf("when ODIN_OS != .JS", create)) +
  abi.slice(abi.indexOf("return RawCreateInstance(descriptor)", create));
const libraries = ["../../" + release + "/" + lib, ...dependencies];
writeFileSync(
  join(pkg, "wgpu.odin"),
  'package wgpu\nimport "base:intrinsics"\n@(export) foreign import libwgpu {\n' +
    libraries.map((l) => JSON.stringify(l) + ",").join("\n") +
    "\n}\n" +
    standard,
);
console.log("Dawn", release, "Odin", run(compiler, ["version"]));
