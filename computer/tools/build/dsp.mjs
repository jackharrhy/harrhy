// Compile cart-owned signal kernels and package them with the normal baker.
import { compileSignal } from "./native.ts";
import { execFileSync } from "node:child_process";
import {
  cpSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmSync,
} from "node:fs";
import { resolve, join } from "node:path";
const carts = process.argv.slice(2);
const instanceSafe = carts[0] === "--instance-safe";
if (instanceSafe) carts.shift();
const out = resolve(process.env.COMPUTER_OUT || "hosts/web/apps");
mkdirSync(out, { recursive: true });
for (const cart of carts) {
  const path = resolve(cart, "dsp.wasm");
  compileSignal(cart, path, instanceSafe);
  const dir = mkdtempSync(join(out, ".dsp-"));
  try {
    let source = cart;
    if (resolve(cart) === resolve("carts/song")) {
      // Pack only the selected local asset. Keep the source checkout clean.
      source = join(dir, "source");
      cpSync(cart, source, { recursive: true });
      const file = join(source, "dsp.data");
      copyFileSync(
        process.env.COMPUTER_SONG || "shared/song/fixture.fsng",
        file,
      );
      if (process.env.COMPUTER_SONG) {
        // Check the staged bytes with the same reader the cart uses, before publication.
        execFileSync(
          process.env.COMPUTER_ODIN ?? "odin",
          [
            "run",
            "tools/song",
            "-out:" +
              join(dir, process.platform === "win32" ? "check.exe" : "check"),
            ...(process.platform === "darwin"
              ? ["-extra-linker-flags:-fuse-ld=/usr/bin/ld"]
              : []),
            "--",
            "--check",
            file,
          ],
          { stdio: "inherit" },
        );
      }
    }
    execFileSync(
      process.platform === "win32"
        ? "target/tools/bake.exe"
        : "target/tools/bake",
      ["--program", source, dir],
      { stdio: "inherit" },
    );
    for (const name of readdirSync(join(dir, "target")))
      renameSync(join(dir, "target", name), join(out, name));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
