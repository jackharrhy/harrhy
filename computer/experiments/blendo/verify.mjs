import { execFileSync as run } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { compile } from "../../core/wasm/aot.mjs";

// Compile the pinned chip locally. Neither the AOT cache nor a local game
// library belongs in a published World or desktop.
export function probe(base) {
  const source = join(base, "assets/blendo_core.wasm");
  const rom = join(base, "roms/blendo_test.fb2");
  const { image } = compile(readFileSync(source));
  const compiled = join(base, "chip.aot");
  writeFileSync(compiled, image);
  const win = process.platform === "win32",
    mac = process.platform === "darwin";
  const lib = resolve(
    "target/migration/wasm",
    process.platform === "linux" ? "lib64" : "lib",
  );
  const output = join(base, "verify" + (win ? ".exe" : ""));
  const flags = win
    ? '"' + join(lib, "wasmedge.lib") + '"'
    : (mac ? "-fuse-ld=/usr/bin/ld " : "") +
      '-L"' +
      lib +
      '" -Wl,-rpath,"' +
      lib +
      '" -lwasmedge';
  run(
    process.env.COMPUTER_ODIN || "odin",
    [
      "build",
      "experiments/blendo",
      "-out:" + output,
      "-define:BOARD_PRESETS=" + resolve("experiments/blendo/presets"),
      "-extra-linker-flags:" + flags,
    ],
    { stdio: "inherit" },
  );
  run(output, [source, compiled, rom], {
    stdio: "inherit",
    env: win
      ? {
          ...process.env,
          PATH: resolve("target/migration/wasm/bin") + ";" + process.env.PATH,
        }
      : process.env,
  });
}
