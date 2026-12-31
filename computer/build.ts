// Bootstrap the Odin driver and build from sources in this checkout.
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  existsSync,
  mkdtempSync,
  renameSync,
  rmSync,
  readFileSync,
} from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { combinedDesktop, desktopApps } from "./tools/build/native.ts";

const [job = "native", output = "target/world", project = "../games/world"] =
  process.argv.slice(2);
if (!["docs", "tools", "native", "web", "desktop"].includes(job))
  throw Error(
    "Usage: node build.ts [docs|tools|native|web|desktop] [output] [project]",
  );
process.chdir(fileURLToPath(new URL(".", import.meta.url)));
const run = (exe: string, ...args: string[]) =>
  execFileSync(exe, args, { stdio: "inherit" });
const node = (...args: string[]) => run(process.execPath, ...args);
const driver = resolve(
  process.platform === "win32" ? "target/computer.exe" : "target/computer",
);
mkdirSync("target", { recursive: true });
if (job === "docs") {
  await import("./tools/build/docs.ts");
  process.exit(0);
}
run(
  process.env.COMPUTER_ODIN || "odin",
  "build",
  "tools/build",
  "-out:" + driver,
  ...(process.platform === "darwin"
    ? ["-extra-linker-flags:-fuse-ld=/usr/bin/ld"]
    : []),
);
run(
  process.env.COMPUTER_ODIN || "odin",
  "run",
  "tools/mapgen",
  "-out:target/mapgen" + (process.platform === "win32" ? ".exe" : ""),
  ...(process.platform === "darwin"
    ? ["-extra-linker-flags:-fuse-ld=/usr/bin/ld"]
    : []),
  "--",
  "--check",
);
run(driver, "bake", "target/tools");
run(driver, "sdk", "target/sdk");
if (job !== "tools") {
  node("tools/resources/build.mjs");
  run(driver, "firmware", "hosts/web");
  const apps =
    job === "desktop"
      ? desktopApps()
      : execFileSync(driver, ["catalog", project], { encoding: "utf8" })
          .trim()
          .split(/\s+/)
          .filter(Boolean);
  const standardCount = apps.length;
  const sources = (
    job === "native" && combinedDesktop ? desktopApps() : apps
  ).map((id) => "carts/" + id);
  node(
    "tools/build/dsp.mjs",
    ...sources.filter((dir) => existsSync(dir + "/dsp")),
  );
  if (job === "desktop") {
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
  if (job === "desktop") run(driver, "programs", "hosts/web", "--desktop");
  // Native and web both publish the host gallery alongside the room.
  else
    run(
      driver,
      "programs",
      "hosts/web",
      ...new Set(["stitch", "displays", ...apps]),
    );
  node("tools/build/fields.mjs");
  if (job === "desktop") {
    // Stage a complete catalog so removing the optional starter never
    // leaves its old modules available to a later desktop.
    mkdirSync("target/desktop", { recursive: true });
    const stage = mkdtempSync("target/desktop/.catalog-");
    const play = "target/desktop/play";
    try {
      // The standalone desktop can host World. Never put the game inside
      // its own wall's catalog or point the wall at a private app folder.
      const cart = stage + "/cart";
      run(
        resolve(
          process.platform === "win32"
            ? "target/tools/bake.exe"
            : "target/tools/bake",
        ),
        "../games/world",
        cart,
        "--wasm",
      );
      const library = resolve(stage, "library");
      mkdirSync(library);
      for (const id of apps)
        copyFileSync(
          "hosts/web/apps/" + id + ".wasm",
          library + "/" + id + ".wasm",
        );
      copyFileSync(cart + "/target/world.wasm", library + "/world.wasm");
      execFileSync(driver, ["desktop", stage + "/play", ...apps, "world"], {
        stdio: "inherit",
        env: {
          ...process.env,
          COMPUTER_DESKTOP_APPS: library,
          COMPUTER_WORKSPACE_APPS: readFileSync(
            cart + "/workspace.txt",
            "utf8",
          ),
        },
      });
      node(
        "hosts/native/computer/install.mjs",
        "world",
        cart,
        library + "/world.wasm",
        "--physics",
        "--events",
      );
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
    node(
      "hosts/native/computer/catalog.ts",
      play,
      "target/desktop",
      "--desktop",
      ...apps.slice(standardCount),
    );
  } else {
    if (!existsSync(resolve(project, "game.fproj")))
      throw Error("Expected game.fproj in " + project);
    run(driver, job, resolve(output), resolve(project));
  }
}
