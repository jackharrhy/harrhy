import { execFileSync as run } from "node:child_process";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

if (!process.argv[2]) throw Error("Pass a local desktop directory");
const local = resolve(process.argv[2]);
process.chdir(fileURLToPath(new URL("../", import.meta.url)));
const read = (dir) =>
  JSON.parse(readFileSync(join(dir, "play/boot.json"))).apps;
const stock = read("target/desktop");
const extended = read(local);
const workspace = (apps) => apps.find((a) => a.id === "world").workspace;
assert.deepEqual(workspace(extended), workspace(stock));
const apps = extended
  .filter((a) => !stock.some((s) => s.id === a.id))
  .map((a) => a.id);
assert(apps.length);
const scratch = mkdtempSync(resolve("target/experiments-test-"));
try {
  const path = join(scratch, "check.kv3");
  const player = join(
    local,
    process.platform === "win32" ? "player.exe" : "player",
  );
  for (const id of apps) {
    assert.match(id, /^[a-z0-9_-]+$/);
    writeFileSync(path, `{ program="stitch" route="/tiles/${id}" }`);
    const log = run(player, ["--boot", path, "--headless", "30"], {
      encoding: "utf8",
      timeout: 60000,
      env: {
        ...process.env,
        COMPUTER_DATA_DIR: scratch,
        COMPUTER_STITCH_PROFILE: "",
      },
    });
    assert.match(log, /desktop .*faults 0/, id + " " + log);
    assert.match(log, /native panes 0/, id + " must remain portable");
    console.log("Native", id);
  }
  const groups = [];
  for (let i = 0; i < apps.length; i += 4)
    groups.push(apps.slice(i, i + 4).join(","));
  run(
    process.execPath,
    [
      "tools/verify/rack/desktop.mjs",
      join(local, "play"),
      "target/experiments/proof",
      ...groups,
    ],
    { stdio: "inherit" },
  );
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
