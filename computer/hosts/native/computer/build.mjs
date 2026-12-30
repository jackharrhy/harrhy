// Build one native player. Runtime descriptions are never build inputs.
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { manifest } from "../../../tools/build/native.ts";
import { resolve, join } from "node:path";

const out = resolve("target/desktop");
mkdirSync(out, { recursive: true });
const dir = mkdtempSync(join(out, ".build-"));
try {
  manifest(join(dir, "registry"), process.argv.slice(2));
  const exe = join(out, process.platform === "win32" ? "player.exe" : "player");
  execFileSync(
    process.execPath,
    ["hosts/native/play/build.mjs", "--computer", dir, exe],
    { stdio: "inherit" },
  );
  execFileSync(process.execPath, ["hosts/native/computer/runtime.mjs"], {
    stdio: "inherit",
  });
  console.log(exe);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
