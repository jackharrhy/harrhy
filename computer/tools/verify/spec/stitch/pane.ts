import assert from "node:assert/strict";
import { readFileSync, writeFileSync, rmSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
const root = resolve(process.env.CJ_PANE_ROOT || "target/probe/pane");
const hash = (file: string) =>
  createHash("sha256")
    .update(readFileSync(resolve(root, file)))
    .digest("hex");
const report = resolve(root, "pane-results.json");
rmSync(report, { force: true });
const moduleHash = hash("orbit.wasm");
const selected = (image: Buffer, y: number) =>
  image[(y * 960 + 852) * 4 + 1]! > 180;
const runs = Number(process.env.CJ_PANE_ROUNDS ?? 1);
assert(Number.isSafeInteger(runs) && runs > 0);
const results = [];
for (let r = 0; r < runs; r++) {
  for (const host of r % 2 ? ["go", "odin"] : ["odin", "go"]) {
    execFileSync(
      process.execPath,
      [resolve(import.meta.dirname, "run-pane.ts"), root, host],
      { stdio: "inherit", timeout: 90000 },
    );
    assert.equal(hash("orbit.wasm"), moduleHash);
    const result = JSON.parse(
      readFileSync(resolve(root, host + ".json"), "utf8"),
    );
    const { launch, inside, outside, release } = result;
    assert.equal(result.artifacts["orbit.wasm"], moduleHash);
    assert.equal(result.artifacts["stitch.wasm"], hash("stitch.wasm"));
    assert.equal(result.engine, host === "go" ? "wazero" : "Wasmtime");
    results.push(result);
    assert.equal(launch, 1);
    assert(inside && outside && release);
    // Frames 10 and 250 have identical oscillator phase. Check the actual
    // selected pads as well as the drawing, independent of the desktop cursor.
    const pixels = (phase: string) =>
      readFileSync(resolve(root, host + "-" + phase + ".bgra"));
    const before = pixels("before"),
      after = pixels("after");
    for (const image of [before, after])
      assert.equal(image.length, 960 * 600 * 4);
    assert.deepEqual(
      [280, 348, 405].map((y) => selected(before, y)),
      [true, false, false],
    );
    assert.deepEqual(
      [280, 348, 405].map((y) => selected(after, y)),
      [false, false, true],
    );
    let changed = 0;
    for (let y = 110; y < 550; y++)
      for (let x = 60; x < 630; x++) {
        const off = (y * 960 + x) * 4;
        if (before.readUInt32LE(off) !== after.readUInt32LE(off)) changed++;
      }
    assert(changed > 1000, "curve did not respond to selection");
  }
  for (const filename of [".rx", ".tx", ".root", "-before.bgra", "-after.bgra"])
    assert.equal(hash("odin" + filename), hash("go" + filename), filename);
}
// A bad child frame must never make it to the display queue.
for (const [length, bytes] of [
  [1048577, 0],
  [64, 31],
] as const) {
  const input = Buffer.alloc(8 + bytes);
  input.writeUInt32LE(length, 4);
  const reject = spawnSync(
    resolve(root, process.platform === "win32" ? "display.exe" : "display"),
    ["stitch.wasm", "rejected.bgra"],
    { cwd: root, env: { ...process.env, CJ_PANE: "1" }, input, timeout: 15000 },
  );
  assert.equal(reject.status, 2, reject.stderr?.toString());
  assert.equal(reject.stdout.length, 0, "acknowledged malformed input");
}
for (const result of results)
  assert.deepEqual(result.hashes, results[0].hashes);
writeFileSync(
  report,
  JSON.stringify({ moduleHash, rounds: runs, results }, null, 2) + "\n",
);
