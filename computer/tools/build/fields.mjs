// Build the same graph and Bento compiler used by the native presenter.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";

const dir = mkdtempSync("target/fields-");
const bento = "core/shaders/bento";
const skd = bento + "/vendor/shokado/src/lib";
const includes = [skd + "/shokado", skd + "/bento"];
const sources = [...includes, bento + "/c"].flatMap((d) =>
  readdirSync(d)
    .filter((f) => f.endsWith(".c"))
    .toSorted()
    .map((f) => join(d, f)),
);
const run = (cmd, args) => execFileSync(cmd, args, { stdio: "inherit" });
try {
  // Native and web must agree on the stock DAG used to produce the GPU pages.
  run(process.env.COMPUTER_ODIN || "odin", [
    "run",
    "tools/field_rows",
    "-out:" + join(dir, process.platform === "win32" ? "rows.exe" : "rows"),
    ...(process.platform === "darwin"
      ? ["-extra-linker-flags:-fuse-ld=/usr/bin/ld"]
      : []),
    "--",
    "--check",
  ]);
  run(process.env.COMPUTER_ODIN || "odin", [
    "build",
    "hosts/web/fields",
    "-source-code-locations:filename",
    "-target:wasi_wasm32",
    "-build-mode:obj",
    "-no-entry-point",
    "-o:speed",
    "-out:" + dir + "/field.o",
  ]);
  run(join(process.env.WASI_SDK_PATH || "target/wasi-sdk", "bin", "clang"), [
    "-O2",
    "-DNDEBUG",
    "-std=c11",
    ...includes.map((d) => "-I" + d),
    "-mexec-model=reactor",
    "-Wl,-z,stack-size=8388608",
    "-Wl,--export=malloc",
    "-Wl,--export=compile_field",
    "-Wl,--export=compile_mesh",
    dir + "/field.o",
    ...sources,
    "-o",
    dir + "/fields.wasm",
  ]);
  renameSync(dir + "/fields.wasm", "hosts/web/fields.wasm");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
