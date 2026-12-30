// Audition a local Bento shader with the normal cart validator and the
// desktop publisher. The installed cart and native trust receipts stay put.
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
} from "node:fs";
import { join, resolve } from "node:path";

const [first, second] = process.argv.slice(2);
if (!first || process.argv.length > 4)
  throw Error(
    "Usage: node tools/build/prism.ts first.mesh.bento [second.mesh.bento]",
  );
const ext = process.platform === "win32" ? ".exe" : "";
const dest = resolve("target/prism");
const play = join(dest, "play");
mkdirSync(dest, { recursive: true });
const stage = mkdtempSync(join(dest, ".build-"));
try {
  const source = join(stage, "source");
  const apps = join(stage, "target");
  cpSync("carts/prism", source, { recursive: true });
  copyFileSync(first, join(source, "orbit.mesh.bento"));
  if (second) copyFileSync(second, join(source, "ridge.mesh.bento"));
  execFileSync("target/tools/bake" + ext, ["--program", source, stage], {
    stdio: "inherit",
  });
  const rack = ["sweep", "delay", "speakers"];
  for (const id of rack)
    copyFileSync(
      "target/desktop/play/apps/" + id + ".wasm",
      join(apps, id + ".wasm"),
    );
  execFileSync(
    "target/computer" + ext,
    ["desktop", join(stage, "play"), ...rack, "prism"],
    {
      stdio: "inherit",
      env: { ...process.env, COMPUTER_DESKTOP_APPS: apps },
    },
  );
  if (existsSync(play)) renameSync(play, join(stage, "previous"));
  try {
    renameSync(join(stage, "play"), play);
  } catch (error) {
    if (existsSync(join(stage, "previous")))
      renameSync(join(stage, "previous"), play);
    throw error;
  }
  console.log(
    "Prism ready in target/prism/play. Reload /?profile=preview#canvas=prism",
  );
} finally {
  if (existsSync(play) || !existsSync(join(stage, "previous")))
    rmSync(stage, { recursive: true, force: true });
}
