// Exercise the production loader without a window, device, or saved profile.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { manifest } from "../../build/native.ts";

const stage = mkdtempSync("tools/verify/song/.run-");
try {
  copyFileSync("tools/verify/song/main.odin", stage + "/main.odin");
  manifest(
    stage,
    ["carts/song", "carts/sequencer", "carts/oscilloscope", "carts/speakers"],
    "main",
  );
  const lib = resolve(
    "target/migration/wasm/" + (process.platform === "linux" ? "lib64" : "lib"),
  );
  const linker =
    process.platform === "win32"
      ? "/LIBPATH:" + lib
      : (process.platform === "darwin" ? "-fuse-ld=/usr/bin/ld " : "") +
        "-L" +
        lib +
        " -Wl,-rpath," +
        lib;
  const exe = stage + "/verify" + (process.platform === "win32" ? ".exe" : "");
  execFileSync(
    process.env.COMPUTER_ODIN ?? "odin",
    [
      "build",
      stage,
      "-o:speed",
      "-vet",
      "-strict-style",
      "-collection:source=" + resolve("."),
      "-collection:shared=shared",
      "-collection:computer=sdk/odin",
      "-extra-linker-flags:" + linker,
      "-out:" + exe,
    ],
    { stdio: "inherit" },
  );
  execFileSync(exe, process.argv.slice(2), { stdio: "inherit" });
} finally {
  rmSync(stage, { recursive: true, force: true });
}
