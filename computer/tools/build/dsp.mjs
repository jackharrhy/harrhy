// Compile cart-owned signal kernels and package them with the normal baker.
import { compileSignal, stockApps } from "./native.ts";
import { execFileSync } from "node:child_process";
import {
  cpSync,
  copyFileSync,
  existsSync,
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
// Reviewed stock kernels already run together in the linked native host.
// Mutable state belongs to the frame. Asset loaders own a whole heap.
const stock = new Set(stockApps().map((id) => resolve("carts", id)));
const out = resolve(process.env.COMPUTER_OUT || "hosts/web/apps");
mkdirSync(out, { recursive: true });
for (const cart of carts) {
  const path = resolve(cart, "dsp.wasm");
  const shared =
    stock.has(resolve(cart)) && !existsSync(join(cart, "dsp/asset.odin"));
  compileSignal(cart, path, instanceSafe || shared);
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
