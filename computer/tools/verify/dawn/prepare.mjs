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

const releases = {
  "darwin-arm64": [
    "macos",
    "984be03516fc108935e657d6dbdf998e9183c2317ebc526a50df4afd0c33dfb2",
    "lib/libwebgpu_dawn.a",
    [
      "system:c++",
      ...[
        "CoreFoundation",
        "Foundation",
        "IOSurface",
        "QuartzCore",
        "Cocoa",
        "IOKit",
        "Metal",
      ].map((f) => "system:" + f + ".framework"),
    ],
  ],
  "linux-x64": [
    "ubuntu",
    "494fb97a073638089a12a6b0f0e5597023386c07781cd78b900cf196a8f24ce5",
    "lib64/libwebgpu_dawn.a",
    ["system:stdc++", "system:dl", "system:pthread"],
  ],
  "win32-x64": [
    "windows",
    "04a2b688d6a519cb5933f2b701697d2219d5230c32b1bc33da9662c753dd9b21",
    "lib/webgpu_dawn.lib",
    [
      "system:dxgi.lib",
      "system:d3d12.lib",
      "system:dxguid.lib",
      "system:user32.lib",
      "system:advapi32.lib",
    ],
  ],
};
const platform = process.platform + "-" + process.arch;
assert(releases[platform], "Missing Dawn release for " + platform);
const [os, pin, lib, dependencies] = releases[platform];
const run = (file, args) =>
  execFileSync(file, args, { encoding: "utf8" }).trim();
const sha = (data) => createHash("sha256").update(data).digest("hex");
const dir = resolve("target/migration/dawn");
const vendor = join(dir, "vendor");
const pkg = join(vendor, "wgpu");
const revision = "5f44e9a4bbf8a56a2829486be47347f532fe0df6";
const release = "Dawn-" + revision + "-" + os + "-latest-Release";
const archive = join(dir, "dawn.tar.gz");
mkdirSync(pkg, { recursive: true });
if (!existsSync(archive))
  run("curl", [
    "-fsSL",
    "https://github.com/google/dawn/releases/download/v20261223.164059/" +
      release +
      ".tar.gz",
    "-o",
    archive,
  ]);
assert.equal(sha(readFileSync(archive)), pin);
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
  symlinkSync(src, dest, os === "windows" ? "junction" : "dir");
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
console.log("Dawn", revision, "Odin", run(compiler, ["version"]));
