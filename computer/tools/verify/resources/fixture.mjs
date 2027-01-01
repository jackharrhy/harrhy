// Both the baked player and the live authority must select the media graph.
import { cpSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { selectProjection } from "../network/projection.mjs";

const root = resolve(process.argv[2]);
mkdirSync(root, { mode: 0o700 });
const project = root + "/world";
cpSync("../games/world", project, { recursive: true });
for (const [file, key] of [
  ["program/game.kv3", "stitch_project"],
  ["data/maps/workshop/map.fmap", 'kind = "workspace" canvas'],
]) {
  const path = project + "/" + file;
  writeFileSync(path, selectProjection(readFileSync(path, "utf8"), key));
}
execFileSync(
  resolve(
    process.platform === "win32" ? "target/computer.exe" : "target/computer",
  ),
  ["native", root + "/release", project],
  { stdio: "inherit" },
);
