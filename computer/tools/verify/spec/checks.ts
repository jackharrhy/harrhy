// Each published non-guest requirement has one runnable check. No shell evaluation.
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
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
export const checks = new Map([
  ["host/resources", unit("shared/resource", "namespace_test.odin")],
  ["host/routes", unit("shared/session", "graph_test.odin")],
  ["network/journal", unit("core/network", "manual_test.odin")],
  ["network/formats", unit("server/game", "media_test.odin")],
  ["network/documents", script("tools/verify/spec/stream/client.mjs")],
  ["network/admission", script("tools/verify/network/hosted.mjs")],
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
  if (id === "network/admission") {
    if (!player)
      throw Error("Pass the World player executable after network/admission");
    args.push(player);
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
