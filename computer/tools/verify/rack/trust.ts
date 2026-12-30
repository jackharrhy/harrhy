// Exercise installation trust without touching the real desktop or user profile.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";

const dir = mkdtempSync("target/desktop-test-");
try {
  cpSync("target/desktop", dir, { recursive: true });
  const player = resolve(
    dir,
    process.platform === "win32" ? "player.exe" : "player",
  );
  const boot = join(dir, "test.kv3");
  const run = (description: string) => {
    writeFileSync(boot, description);
    const log = execFileSync(player, ["--boot", boot, "--headless", "24"], {
      encoding: "utf8",
      env: { ...process.env, COMPUTER_STITCH_PROFILE: "" },
    });
    console.log(log.trim());
    return log;
  };
  const rack = (expected: number, mode = "auto") => {
    const log = run(
      `{ program="stitch" route="/canvas/rack" executor="${mode}" }`,
    );
    assert.ok(log.includes((mode === "wasm" ? "wasm" : "native") + " stitch "));
    assert.match(log, /desktop nodes 4 cables 3 processors 4 faults 0/);
    assert.ok(log.includes(`native panes ${expected} native DSP ${expected}`));
  };
  for (const id of [
    "adder",
    "displays",
    "finish",
    "sweep",
    "delay",
    "oscilloscope",
    "speakers",
  ]) {
    assert.match(run(`{ program="${id}" }`), new RegExp("native " + id + " "));
  }
  rack(4);
  const wasm = readFileSync(join(dir, "play/apps/sweep.wasm"));
  const key = createHash("sha256").update(wasm).digest("hex");
  const receipt = join(dir, "native", key + ".kv3");
  const text = readFileSync(receipt, "utf8");
  rmSync(receipt);
  rack(3);
  writeFileSync(receipt, text.replace("sweep", "different_cart"));
  rack(3);
  writeFileSync(receipt, text.replace(/[0-9a-f]{64}/, "0".repeat(64)));
  rack(3);
  writeFileSync(receipt, text);
  // Leave the correct receipt in place and corrupt only the private copy.
  const hash = text.match(/[0-9a-f]{64}/)?.[0];
  assert.ok(hash);
  const ext =
    process.platform === "win32"
      ? "dll"
      : process.platform === "darwin"
        ? "dylib"
        : "so";
  const library = join(dir, "native", hash + "." + ext);
  const bytes = readFileSync(library);
  writeFileSync(library, Buffer.concat([bytes, Buffer.from([0])]));
  rack(3);
  writeFileSync(library, bytes);
  rack(0, "wasm");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
