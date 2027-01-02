import { execFileSync as run } from "node:child_process";
import { join, resolve } from "node:path";
import { wasmtimeOdinFlags, wasmtimeSdk } from "../../tools/build/wasmtime.ts";

export function probe(base) {
  const source = join(base, "assets/blendo_core.wasm");
  const rom = join(base, "roms/blendo_test.fb2");
  const win = process.platform === "win32";
  const output = join(base, "verify" + (win ? ".exe" : ""));
  const flags = wasmtimeOdinFlags();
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
  run(output, [source, rom], {
    stdio: "inherit",
    env: win
      ? {
          ...process.env,
          PATH: resolve(wasmtimeSdk(), "lib") + ";" + process.env.PATH,
        }
      : process.env,
  });
}
