// Test the signed app. The development desktop and World player are separate
// binaries, but Finder and the CLI dispatch both modes through one executable.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { desktopApps } from "../build/native.ts";
import { assertEmptyWorkshop } from "./network/projection.mjs";

const root = resolve(process.argv[2], "Contents");
const player = join(root, "MacOS/ComputerJack");
const scratch = mkdtempSync(resolve("target/package-test-"));
const project = join(scratch, "project");
const run = (...args: string[]) =>
  execFileSync(player, args, {
    encoding: "utf8",
    timeout: 60_000,
    env: {
      ...process.env,
      COMPUTER_PROJECT_DIR: project,
      COMPUTER_DATA_DIR: scratch,
      COMPUTER_ENGINE_DIR: "",
      COMPUTER_STITCH_PROFILE: "",
    },
  });

try {
  cpSync("../games/world", project, { recursive: true });
  const { apps } = JSON.parse(
    readFileSync(join(root, "Resources/play/boot.json"), "utf8"),
  );
  const ids = apps.map(({ id }: { id: string }) => id);
  const boot = join(scratch, "boot.kv3");
  const launch = (route: string) => {
    writeFileSync(boot, `{ program = "stitch" route = "${route}" }`);
    const log = run("desktop", "--boot", boot, "--headless", "36");
    assert.match(log, /native stitch /, route);
    assert.doesNotMatch(log, /faults [1-9]/, route);
    return log;
  };
  for (const id of [...desktopApps(), "world", "stitch"]) {
    assert.ok(ids.includes(id), `Missing desktop program ${id}`);
    const log = launch("/tiles/" + id);
    assert.match(
      log,
      id === "stitch" ? /workspace 0 .*native root true/ : /native panes 1 /,
      id,
    );
  }
  assert.match(
    launch("/canvas/song"),
    /nodes 3 cables 2 processors 3 faults 0 .*native panes 3 native DSP 3/,
  );
  console.log("Packaged Stitch programs and Song Deck graph passed");

  // Reuse one process and let the wall render after returning. Testing either
  // portal on its own misses stale arena slices from the first Workshop visit.
  const trip = run(
    "play",
    "--map",
    "workshop",
    "--exec",
    "setpos -4.6 0 -3.8 0 0",
    "--headless",
    "--resolution",
    "960x600",
    "--quit-after",
    "220",
    "--key-at",
    "32=26,1",
    "--key-at",
    "50=26,0",
    "--key-at",
    "64=26,1",
    "--key-at",
    "187=26,0",
  );
  const views = trip.split("\n").filter((line) => line.startsWith("view "));
  assert.ok(
    views.some((line) => line.includes("[-1, 1.67, 2.5,")),
    "Loft",
  );
  assert.match(views.at(-1) ?? "", /\[0, 1\.67, 24,/, "Workshop return");
  assertEmptyWorkshop(trip);
  console.log("Packaged Workshop → Loft → Workshop and wall restart passed");
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
