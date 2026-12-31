// Exercise placement with a test-only movable cart in a disposable World.
import { execFileSync } from "node:child_process";
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";

const ext = process.platform === "win32" ? ".exe" : "";
const temp = mkdtempSync(resolve("target/resource-execution-"));
try {
  const project = join(temp, "world");
  const bundle = join(temp, "bundle");
  cpSync(resolve("../games/world"), project, { recursive: true });
  const path = join(project, "program/game.kv3");
  const src = readFileSync(path, "utf8");
  const modified = src.replace(
    /stitch_available\s*=\s*\[([^\]]*)\]/,
    (_, names) =>
      "stitch_available = [" +
      (names.trim() ? names.trim() + ", " : "") +
      '"displays"]',
  );
  if (modified === src) throw Error("Expected a World application catalog");
  writeFileSync(path, modified);
  execFileSync(resolve("target/computer" + ext), ["native", bundle, project], {
    stdio: "inherit",
  });
  execFileSync(
    process.execPath,
    [
      "tools/verify/network/workstation.mjs",
      join(bundle, "native", "player" + ext),
      "--browser",
      "--execution",
    ],
    { stdio: "inherit" },
  );
} finally {
  rmSync(temp, { recursive: true, force: true });
}
