// Opt-in test executable. Always compile portable inputs from the same local
// sources as the linked factories. Rebuild on every run, with no native cache.
import { execFileSync } from "node:child_process";
import { manifest } from "../../build/native.ts";
import { wasmtimeOdinFlags, wasmtimeSdk } from "../../build/wasmtime.ts";
import { cpSync, mkdtempSync, rmSync, readFileSync } from "node:fs";

const staging = mkdtempSync("target/rack/link-");
const root = staging + "/native";
try {
  cpSync("tools/verify/rack/native", root, { recursive: true });
  const layout = readFileSync("carts/stitch/vcv.kv3", "utf8");
  const ids = Array.from(layout.matchAll(/app = "(\w+)"/g), (m) => m[1]);
  const odin = process.env.COMPUTER_ODIN ?? "odin";
  if (process.platform === "win32")
    cpSync(wasmtimeSdk() + "/lib/wasmtime.dll", "target/rack/wasmtime.dll");
  manifest(
    root,
    ids.map((id) =>
      /^rack_\d+$/.test(id) ? "target/rack/generated/" + id : "carts/" + id,
    ),
    "main",
  );
  const linker = wasmtimeOdinFlags();
  execFileSync(
    odin,
    [
      "build",
      root,
      "-o:speed",
      "-collection:shared=shared",
      "-collection:computer=sdk/odin",
      "-vet",
      "-strict-style",
      "-out:target/rack/compare" + (process.platform === "win32" ? ".exe" : ""),
      "-extra-linker-flags:" + linker,
    ],
    { stdio: "inherit" },
  );
} finally {
  rmSync(staging, { recursive: true, force: true });
}
