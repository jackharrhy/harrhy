import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { cpus } from "node:os";
import { join, resolve } from "node:path";

const [play, walk, go, odin, display, out] = process.argv.slice(2);
assert(out, "bench.mjs PLAY WALK GO ODIN DISPLAY OUTPUT");
mkdirSync(out, { recursive: true });
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const digest = (file) => sha(readFileSync(file));
const report = {
  platform: process.platform,
  arch: process.arch,
  cpu: cpus()[0].model,
  artifacts: {},
  warmup: 16,
  ticks: 192,
  rounds: 4,
  hosts: {},
};
for (const [key, path] of Object.entries({
  go,
  odin,
  display,
  walk,
  cart: join(play, "stitch.wasm"),
  validator: join(play, "host_validator.wasm"),
  library: join(play, "system.fgs1"),
})) {
  report.artifacts[key] = digest(path);
}
const times = { go: [], odin: [] };
const captures = {};
let reference;
for (let round = 0; round < report.rounds; round++) {
  for (const name of round % 2 ? ["odin", "go"] : ["go", "odin"]) {
    const path = join(out, name + ".tx");
    const args = [play, walk, path];
    if (name === "go") args.unshift("--cart");
    const text = execFileSync(resolve(name === "go" ? go : odin), args, {
      encoding: "utf8",
      timeout: 180000,
    });
    writeFileSync(join(out, name + round + ".txt"), text);
    const rows = text
      .trim()
      .split(/\r?\n/)
      .map((row) => row.split(" "));
    assert.equal(rows.length, report.ticks);
    const trace = rows.map(([tick, ns, size, input, output], i) => {
      assert.equal(Number(tick), i);
      assert(Number(ns) > 0 && Number(size) >= 0);
      assert.match(input, /^[0-9a-f]{64}$/);
      assert.match(output, /^[0-9a-f]{64}$/);
      if (i >= report.warmup) times[name].push(Number(ns) / 1e6);
      return [size, input, output];
    });
    reference ??= trace;
    assert.deepEqual(trace, reference, name + " round " + round + " differs");
    const bytes = readFileSync(path);
    let cursor = 0;
    for (const [size, , hash] of trace.slice(0, 16)) {
      assert.equal(bytes.readUInt32LE(cursor), Number(size));
      cursor += 4;
      assert.equal(sha(bytes.subarray(cursor, cursor + Number(size))), hash);
      cursor += Number(size);
    }
    assert.equal(cursor, bytes.length);
    captures[name] = bytes;
  }
}
report.trace = sha(JSON.stringify(reference));
for (const [name, values] of Object.entries(times)) {
  const pixels = join(out, name + ".bgra");
  execFileSync(resolve(display), [join(play, "stitch.wasm"), pixels], {
    input: captures[name],
    timeout: 60000,
  });
  values.sort((a, b) => a - b);
  const p = (q) => values[Math.ceil(q * values.length) - 1];
  report.hosts[name] = {
    samples: values.length,
    p50: p(0.5),
    p95: p(0.95),
    p99: p(0.99),
    max: p(1),
    pixels: digest(pixels),
  };
}
assert.equal(report.hosts.go.pixels, report.hosts.odin.pixels);
writeFileSync(join(out, "result.json"), JSON.stringify(report, null, 2) + "\n");
console.log(report.trace, report.hosts);
