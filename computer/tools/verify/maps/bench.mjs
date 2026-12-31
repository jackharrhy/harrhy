import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { WASI } from "node:wasi";

const tmp = mkdtempSync("target/maps-");
const run = (cmd, args) => execFileSync(cmd, args, { stdio: "inherit" });
try {
  const args = [
    "build",
    "tools/verify/maps",
    "-collection:engine=engine",
    "-collection:computer=sdk/odin",
    "-o:speed",
    "-build-mode:obj",
    "-use-single-module",
    ...(process.argv[2]
      ? ["-define:WORKSHOP_FBR=" + resolve(process.argv[2])]
      : []),
  ];
  for (const wasm of [false, true]) {
    const obj = join(tmp, "bench.o");
    const exe = join(
      tmp,
      wasm
        ? "bench.wasm"
        : process.platform === "win32"
          ? "bench.exe"
          : "bench",
    );
    run(process.env.COMPUTER_ODIN ?? "odin", [
      ...args,
      "-out:" + obj,
      ...(wasm ? ["-target:wasi_wasm32"] : []),
    ]);
    run(
      wasm
        ? join(process.env.WASI_SDK_PATH || "target/wasi-sdk", "bin", "clang")
        : "clang",
      [
        "-O3",
        obj,
        "sdk/fb_kv3.c",
        "-o",
        exe,
        ...(wasm ? ["-nostdlib", "-Wl,-z,stack-size=1048576"] : []),
      ],
    );
    console.log(wasm ? "Wasm" : "Native");
    if (!wasm) run(exe, []);
    else {
      const wasi = new WASI({ version: "preview1", returnOnExit: true });
      const { instance } = await WebAssembly.instantiate(
        readFileSync(exe),
        wasi.getImportObject(),
      );
      if (wasi.start(instance)) throw Error("Wasm verification failed");
    }
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
