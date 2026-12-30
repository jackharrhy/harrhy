// Bootstrap the Odin driver and build from sources in this checkout.
import { execFileSync } from "node:child_process";
import { mkdirSync, existsSync } from "node:fs";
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
  run(driver, "programs", "hosts/web");
  node("tools/build/fields.mjs");
  if (job === "desktop") {
    node("tools/verify/wasm/prepare.mjs", "--firmware-only");
    for (const dep of [
      "tools/verify/dawn",
      "core/network/socket",
      "core/network/quic",
    ])
      node(dep + "/prepare.mjs");
    node("hosts/native/computer/build.mjs");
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
