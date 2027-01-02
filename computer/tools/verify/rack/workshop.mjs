// Run from computer/ with a matching player and play/ bundle.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const player = resolve(process.argv[2]);
const out = resolve(process.argv[3]);
mkdirSync(out, { recursive: true });
const env = { ...process.env, COMPUTER_DATA_DIR: out + "/profile" };
const timeReport = (values) => {
  const a = values.toSorted((x, y) => x - y);
  const q = (p) => a[Math.ceil(a.length * p) - 1];
  return { n: a.length, p50: q(0.5), p95: q(0.95), max: q(1) };
};
const events = [];
function click(t, x, y) {
  events.push(
    "--cursor-at",
    t + "=" + x + "," + y,
    "--button-at",
    t + 1 + "=1,1",
    "--button-at",
    t + 2 + "=0,2",
  );
}
click(3, 334, 330);
for (let i = 0; i < 24; i++)
  click(14 + 4 * i, 90 + (i % 16) * 36, 91 + Math.floor(i / 16) * 35);
function run(id, args) {
  const text = execFileSync(
    player,
    ["play", "--headless", "--profile", "--quit-after", "120", ...args],
    { env, encoding: "utf8", timeout: 180000 },
  );
  writeFileSync(out + "/" + id + ".log", text);
  const parse = (key) =>
    JSON.parse(
      text
        .split("\n")
        .find((l) => l.startsWith(key + " "))
        .slice(key.length + 1),
    );
  const steps = parse("tick_poll_submit_ns");
  assert.equal(steps.length, 120);
  if (["wasm", "wasmtime"].includes(env.COMPUTER_EXECUTOR))
    assert.match(text, /boot wasmtime /);

  const active = steps.filter((s) => s[2] > 0);
  assert.equal(active.length, id.startsWith("world") ? 120 : 24);
  const result = {
    boot: text.split("\n").find((l) => l.startsWith("boot ")),
    activeTickUs: timeReport(active.map((s) => s[0] / 1000)),
  };
  if (id.startsWith("world")) {
    if (["wasm", "wasmtime"].includes(env.COMPUTER_EXECUTOR))
      assert.match(text, /compositor wasmtime native_panes 0/);

    assert.match(text, /faults 0/);
    const submit = parse("submit_intervals_us");
    assert.equal(submit.length, 120);
    result.submitUs = timeReport(submit);
  } else {
    const before = readFileSync(out + "/" + id + "-before.bgra"),
      after = readFileSync(out + "/" + id + "-after.bgra");
    assert.equal(before.length, 666 * 540 * 4);
    assert.equal(before.length, after.length);
    let changed = 0;
    for (let i = 0; i < 24; i++) {
      const offset =
        4 * ((91 + Math.floor(i / 16) * 35) * 666 + 90 + (i % 16) * 36);
      if (
        !before
          .subarray(offset - 40, offset + 40)
          .equals(after.subarray(offset - 40, offset + 40))
      )
        changed++;
    }
    assert.equal(changed, 24, "Pattern grid changed cells");
    result.changed = changed;
  }
  console.log(id, JSON.stringify(result));
}
for (let i = 0; i < 3; i++) {
  run("world" + i, [
    "--map",
    "workshop",
    "--quality",
    "high",
    "--resolution",
    "1280x800",
    "--warmup",
    "24",
  ]);
  const id = "pattern" + i;
  run(id, [
    "--cart",
    "pattern",
    "--resolution",
    "666x540",
    "--warmup",
    "12",
    ...events,
    "--capture-at",
    "5=" + out + "/" + id + "-before.bgra",
    "--capture-bgra",
    out + "/" + id + "-after.bgra",
  ]);
}
