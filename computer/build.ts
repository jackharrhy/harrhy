// Bootstrap the Odin driver and build from sources in this checkout.
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  existsSync,
  mkdtempSync,
  renameSync,
  rmSync,
  readFileSync,
} from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const [job = "native", output = "target/world", project = "../games/world"] =
  process.argv.slice(2);
if (!["tools", "native", "web", "desktop"].includes(job))
  throw Error(
    "Usage: node build.ts [tools|native|web|desktop] [output] [project]",
  );
process.chdir(fileURLToPath(new URL(".", import.meta.url)));
const run = (exe: string, ...args: string[]) =>
  execFileSync(exe, args, { stdio: "inherit" });
const node = (...args: string[]) => run(process.execPath, ...args);
const driver = resolve(
  process.platform === "win32" ? "target/computer.exe" : "target/computer",
);
mkdirSync("target", { recursive: true });
run(
  process.env.COMPUTER_ODIN || "odin",
  "build",
  "tools/build",
  "-out:" + driver,
  ...(process.platform === "darwin"
    ? ["-extra-linker-flags:-fuse-ld=/usr/bin/ld"]
    : []),
);
run(driver, "bake", "target/tools");
run(driver, "sdk", "target/sdk");
if (job !== "tools") {
  run(driver, "firmware", "hosts/web");
  const rack = ["sweep", "delay", "oscilloscope", "speakers", "song", "prism"];
  const apps = [
    "adder",
    "displays",
    "finish",
    ...rack,
    "camera",
    "datamosh",
    "crt",
    "editor",
    "booth",
  ];
  const sources = apps.map((id) => "carts/" + id);
  if (job === "desktop") {
    node("tools/build/dsp.mjs", ...rack.map((id) => "carts/" + id));
    const archive = process.env.COMPUTER_VCV;
    if (archive) {
      node("tools/verify/rack/vcv/import.mjs", archive);
      const imported: string[] = JSON.parse(
        readFileSync("target/rack/apps.json", "utf8"),
      );
      apps.push(...imported);
      sources.push(...imported.map((id) => "target/rack/generated/" + id));
    }
  }
  run(driver, "programs", "hosts/web");
  node("tools/build/fields.mjs");
  if (job === "desktop") {
    // Stage a complete catalog so removing the optional starter never
    // leaves its old modules available to a later desktop.
    mkdirSync("target/desktop", { recursive: true });
    const stage = mkdtempSync("target/desktop/.catalog-");
    const play = "target/desktop/play";
    try {
      run(driver, "desktop", stage + "/play", ...apps);
      if (existsSync(play)) renameSync(play, stage + "/previous");
      try {
        renameSync(stage + "/play", play);
      } catch (error) {
        if (existsSync(stage + "/previous"))
          renameSync(stage + "/previous", play);
        throw error;
      }
    } finally {
      if (existsSync(play) || !existsSync(stage + "/previous"))
        rmSync(stage, { recursive: true });
    }
    node("tools/verify/wasm/prepare.mjs", "--firmware-only");
    for (const dep of [
      "tools/verify/dawn",
      "core/network/socket",
      "core/network/quic",
    ])
      node(dep + "/prepare.mjs");
    node("hosts/native/computer/build.mjs", ...sources);
    for (const [i, id] of apps.entries()) {
      node(
        "hosts/native/computer/install.mjs",
        id,
        sources[i],
        "target/desktop/play/apps/" + id + ".wasm",
        "sdk/fb_ripple.c",
      );
    }
    node(
      "hosts/native/computer/install.mjs",
      "stitch",
      "carts/stitch",
      "hosts/web/stitch.wasm",
      "--events",
      "carts/stitch/stitch_panes.c",
      "sdk/fb_ripple.c",
    );
  } else {
    if (!existsSync(resolve(project, "game.fproj")))
      throw Error("Expected game.fproj in " + project);
    run(driver, job, resolve(output), resolve(project));
  }
}
