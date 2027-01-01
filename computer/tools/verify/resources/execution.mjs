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
import { selectProjection } from "../network/projection.mjs";

const ext = process.platform === "win32" ? ".exe" : "";
const temp = mkdtempSync(resolve("target/resource-execution-"));
// A sibling of the project shares the normal, content-addressed AOT cache.
const bundle = mkdtempSync(resolve("target/execution-bundle-"));
try {
  const project = join(temp, "world");
  cpSync(resolve("../games/world"), project, { recursive: true });
  const path = join(project, "program/game.kv3");
  const map = join(project, "data/maps/workshop/map.fmap");
  writeFileSync(
    map,
    selectProjection(readFileSync(map, "utf8"), 'kind = "workspace" canvas'),
  );
  const src = selectProjection(readFileSync(path, "utf8"), "stitch_project");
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
  rmSync(bundle, { recursive: true, force: true });
  rmSync(temp, { recursive: true, force: true });
}
