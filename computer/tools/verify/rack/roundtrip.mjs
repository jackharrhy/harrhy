// Chrome edits a cable, then both hosts restore the same private document.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const dir = resolve("target/desktop");
const player = join(
  dir,
  process.platform === "win32" ? "player.exe" : "player",
);
execFileSync(
  process.execPath,
  ["tools/verify/rack/browser.mjs", join(dir, "play"), "--vcv", "--reload"],
  { stdio: "inherit" },
);
const temp = mkdtempSync("target/rack/profile-");
try {
  const path = resolve(temp, "desktop.json");
  const input = readFileSync("target/rack/rewired.json", "utf8");
  writeFileSync(path, input);
  const log = execFileSync(
    player,
    ["--boot", join(dir, "boot.kv3"), "--headless", "30"],
    {
      encoding: "utf8",
      env: { ...process.env, COMPUTER_STITCH_PROFILE: path },
    },
  );
  assert.match(
    log,
    /desktop nodes 15 cables 22 processors \d+ faults 0 armed true restored true/,
  );
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), JSON.parse(input));
  console.log(log.trim(), "\nBrowser to native patch round trip passed");
} finally {
  rmSync(temp, { recursive: true });
}
