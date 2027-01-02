// Each published non-guest requirement has one runnable check. No shell evaluation.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const collect = [
  "-collection:shared=shared",
  "-collection:computer=sdk/odin",
  "-collection:engine=engine",
  "-collection:programs=programs",
];
const linker =
  process.platform === "darwin"
    ? [
        "-extra-linker-flags:-fuse-ld=/usr/bin/ld -L" +
          resolve("target/tools") +
          " -L/opt/homebrew/lib",
      ]
    : [];
function unit(path: string, file: string) {
  return {
    source: path + "/" + file,
    argv: [
      "odin",
      "test",
      path,
      ...collect,
      "-strict-style",
      "-vet",
      ...linker,
    ],
  };
}
function script(file: string, ...args: string[]) {
  return { source: file, argv: ["node", file, ...args] };
}
function bridge(file: string) {
  return {
    source: "libstitch/bridge/" + file,
    argv: [
      "odin",
      "test",
      "libstitch/bridge",
      "-strict-style",
      "-vet",
      "-define:ODIN_TEST_THREADS=1",
      "-extra-linker-flags:" +
        (process.platform === "win32"
          ? "/LIBPATH:target/pattern pocket.lib"
          : (process.platform === "darwin" ? "-fuse-ld=/usr/bin/ld " : "") +
            "-L" +
            resolve("target/pattern") +
            " -lpocket"),
    ],
  };
}
const wall = {
  source: "tools/verify/network/two-songs.ts",
  argv: ["node", "tools/verify/network/workstation.mjs"],
};
export const checks = new Map([
  ["pattern/editor", bridge("instruments_test.odin")],
  ["pattern/instruments", bridge("instruments_test.odin")],
  ["pattern/pcm", bridge("instruments_test.odin")],
  ["stitch/inspection", wall],
  ["pattern/identity", unit("sdk/odin/pattern", "identity_test.odin")],
  ["pattern/import", wall],
  ["pattern/performance", bridge("tracks_test.odin")],
  ["pattern/view", bridge("routes_test.odin")],
  ["pattern/tracks", bridge("tracks_test.odin")],
  ["workshop/drop", wall],
  ["workshop/reset", wall],
  ["pattern/reveal", wall],
  ["workshop/device", script("tools/verify/network/workstation.mjs")],
  ["stitch/boundary", unit("shared/project/tests", "document.odin")],
  ["stitch/replacement", unit("shared/documents", "links_test.odin")],
  ["workshop/start", wall],
  ["host/resources", unit("shared/resource", "namespace_test.odin")],
  ["host/routes", unit("shared/session", "graph_test.odin")],
  ["network/journal", unit("core/network", "manual_test.odin")],
  ["network/formats", unit("server/game", "media_test.odin")],
  ["network/documents", script("tools/verify/spec/stream/client.mjs")],
  ["comparison/profiles", script("tools/verify/spec/compare.ts")],
  ["stitch/composition", script("tools/verify/spec/stitch/pane.ts")],
  ["network/admission", script("tools/verify/network/hosted.mjs")],
  ["room/execution", script("tools/verify/resources/execution.mjs")],
  ["room/performances", wall],
  [
    "browser/devices",
    {
      source: "hosts/web/test/audio-devices.test.ts",
      argv: [
        "pnpm",
        "--dir",
        "hosts/web",
        "exec",
        "vitest",
        "run",
        "test/audio-devices.test.ts",
      ],
    },
  ],
  [
    "device/output",
    {
      source: "tools/verify/spec/device/main.odin",
      argv: [
        "odin",
        "run",
        "tools/verify/spec/device",
        ...collect,
        "-define:COMPUTER_PRESENTER=true",
        "-out:target/spec/device",
        ...linker,
      ],
    },
  ],
  ["replay/workshop", script("tools/verify/csg/replay.ts")],
]);

export function needsPlayer(id: string) {
  return (
    id === "workshop/device" ||
    id === "network/admission" ||
    checks.get(id) === wall
  );
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  process.chdir(fileURLToPath(new URL("../../../", import.meta.url)));
  mkdirSync("target/spec", { recursive: true });
  const [id, player] = process.argv.slice(2);
  if (!id) {
    for (const name of checks.keys()) console.log(name);
    process.exit(0);
  }
  const check = checks.get(id);
  if (!check) throw Error("Unknown check " + id);
  const [cmd, ...args] = check.argv;
  if (needsPlayer(id)) {
    if (!player) throw Error("Pass the World player executable after " + id);
    args.push(player);
  }
  if (id === "workshop/device") args.push("--browser", "--hardware");
  if (checks.get(id) === wall) {
    const dir = mkdtempSync(resolve("target/spec/loads-"));
    process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
    execFileSync("python3", ["tools/verify/replay/loads.py", dir]);
    args.push(
      "--browser",
      "--ensemble",
      resolve(dir, "vibrato.xm"),
      "--two-songs",
    );
  }
  execFileSync(
    cmd === "node"
      ? process.execPath
      : cmd === "odin"
        ? process.env.COMPUTER_ODIN || cmd
        : cmd,
    args,
    { stdio: "inherit" },
  );
}
