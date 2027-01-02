// Paired hardware runs. Only the experimental Dis child lacks an executor validator.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const [prepared, dest, stock, candidate, baselineHost] = process.argv.slice(2);
const dis = process.env.CJ_COMPARE_DIS === "1";
assert(
  prepared && dest && stock,
  "bench.mjs PREPARED NEW_OUTPUT STOCK_WASM [CANDIDATE_WASM [BASELINE_ODIN]]",
);
mkdirSync(dest);
const exe = process.platform === "win32" ? ".exe" : "";
const at = (path) => resolve(dest, path);
if (dis) mkdirSync(at("dis"));
for (const f of [
  "go" + exe,
  "odin" + exe,
  "display" + exe,
  ...(process.platform === "win32" ? ["dxcompiler.dll", "dxil.dll"] : []),
  ...(dis ? ["o.emu" + exe, "dis/orbit.dis"] : []),
  "system.fgs1",
  "host_validator.wasm",
  "stitch.wasm",
])
  copyFileSync(resolve(prepared, f), at(f));
const driver = resolve(import.meta.dirname, "../run-pane.ts");
const results = [];
const configs = [
  ...(dis ? [["Dis", null, "--dis"]] : []),
  ...[
    [stock, "stock"],
    [candidate, "candidate"],
  ].flatMap(([path, label]) =>
    path ? ["", "--v8", "--inline"].map((mode) => [label, path, mode]) : [],
  ),
];
const order = ["odin", "go"].flatMap((host) =>
  configs.map(([label, path, mode]) => ({ host, label, path, mode })),
);
const hash = (f) =>
  createHash("sha256")
    .update(readFileSync(at(f)))
    .digest("hex");
for (let round = 0; round < 3; round++) {
  const tests =
    round === 1
      ? order.toReversed()
      : round === 2
        ? [...order.slice(3), ...order.slice(0, 3)]
        : order;
  for (const { host, label, path, mode } of tests) {
    if (path) copyFileSync(path, at("orbit.wasm"));
    if (baselineHost && host === "odin") {
      const source =
        label === "stock" ? baselineHost : resolve(prepared, "odin" + exe);
      copyFileSync(source, at("odin" + exe));
    }
    const trial = spawnSync(
      process.execPath,
      [driver, dest, host, ...(mode ? [mode] : [])],
      {
        encoding: "utf8",
        timeout: 90000,
        env: { ...process.env, DIS_JIT: "1" },
      },
    );
    process.stderr.write(trial.stderr || "");
    process.stdout.write(trial.stdout || "");
    if (trial.error) throw trial.error;
    assert.equal(trial.status, 0);
    const r = JSON.parse(readFileSync(at(host + ".json"), "utf8"));
    assert(
      r.launch === 1 &&
        r.inside &&
        r.outside &&
        r.release &&
        r.us.submit.n === 240,
    );
    const timing = /child_ns (\d+) (\d+) (\d+)/.exec(trial.stderr);
    if (timing) {
      const [, count, step, validation] = timing.map(Number);
      assert.equal(count, r.us.child.n);
      r.us.meanStep = step / count / 1000;
      r.us.meanValidation = validation / count / 1000;
    }
    const pictures = ["-before.bgra", "-after.bgra"].map((s) => hash(host + s));
    assert.notEqual(pictures[0], pictures[1]);
    if (results.length) {
      assert.deepEqual(r.hashes, results[0].hashes);
      assert.deepEqual(pictures, results[0].pictures);
    }
    results.push({ ...r, pictures, round, label });
  }
}
writeFileSync(at("comparison.json"), JSON.stringify(results, null, 2) + "\n");
