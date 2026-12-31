// From computer, run node tools/verify/network/canvas.ts target/workshop/native/player [--bench]
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { resolve } from "node:path";

const player = resolve(process.argv[2]);
const bench = process.argv.includes("--bench");
const dir = mkdtempSync(resolve("target/canvas-"));
const events = [
  "--exec",
  "setpos 0 0 -3.8 0 0",
  "--key-at",
  "25=8,1",
  "--key-at",
  "28=8,0",
];
function cursor(t: number, x: number, y: number) {
  events.push("--cursor-at", `${t}=${Math.round(x)},${Math.round(y)}`);
}
function press(t: number, down: boolean) {
  events.push("--button-at", `${t}=${down ? "1,1" : "0,2"}`);
}
// Draw a point on Sweep, start playback, then drag Prism through the scope.
for (const [t, x, y] of [
  [105, 650, 366],
  [118, 608, 431],
]) {
  cursor(t, x, y);
  press(t + 1, true);
  press(t + 3, false);
}
for (let step = 0; step < 4; step++) {
  const t = 135 + step * 96;
  for (let i = 0; i <= 32; i++) {
    const f = step % 2 ? 1 - i / 32 : i / 32;
    cursor(t + i * 2, 998 + 80 * f, 289 - 158 * f);
    if (!i) press(t + 1, true);
  }
  press(t + 66, false);
}

// Compare intermediate frames too. A stale tile can disappear on mouse-up.
const ticks = bench ? [] : [102, 110, 125, 159, 200, 236, 332, 444, 528];
const reference = new Map<number, string>();
const modes = ["full", "reuse", "tiled"];
// Rotate the starting mode each round. Keep capture readbacks out of timings.
const runs = bench
  ? modes.flatMap((_, i) => [...modes.slice(i), ...modes.slice(0, i)])
  : modes;
try {
  for (const mode of runs) {
    const path = (t: number) => resolve(dir, `${mode}-${t}.bgra`);
    const result = spawnSync(
      player,
      [
        "play",
        "--map",
        "workshop",
        "--headless",
        "--resolution",
        "1920x1080",
        "--profile",
        "--warmup",
        "100",
        "--quit-after",
        "448",
        ...events,
        ...ticks.flatMap((t) => ["--capture-at", `${t}=${path(t)}`]),
      ],
      {
        env: {
          ...process.env,
          COMPUTER_DATA_DIR: resolve(dir, mode),
          COMPUTER_ROOM_ID: "",
          COMPUTER_CANVAS_PROFILE: mode,
        },
        timeout: 180000,
        encoding: "utf8",
      },
    );
    if (result.error) throw result.error;
    const log = result.stdout + "\n" + result.stderr;
    assert.equal(result.status, 0, log.slice(-1000));
    assert.match(log, /visible 12 faults 0 links 10 processors 5/);
    assert.match(log, /panel sweep playing true/);
    assert.match(log, /panel sweep checkpoint 136 /);
    const stats = log.match(/^canvas .+$/m)?.[0];
    assert.ok(stats);
    const count = (key: string) =>
      Number(stats.match(new RegExp(key + " ([0-9]+)"))?.[1]);
    assert.ok(count("offered") > 0);
    if (mode === "full") assert.equal(count("uploaded"), count("offered"));
    else assert.ok(count("uploaded") < count("offered"));
    if (mode === "tiled")
      assert.ok(count("partial") > 0 && count("skipped") > 0);
    if (bench) {
      const sample = log.match(/^submit_intervals_us (\[.*\])/m);
      assert.ok(sample);
      const us: number[] = JSON.parse(sample[1]);
      assert.equal(us.length, 448);
      us.sort((a, b) => a - b);
      const median = (us[us.length / 2 - 1] + us[us.length / 2]) / 2;
      console.log(
        stats,
        "p50_us",
        median,
        "p95_us",
        us[Math.floor(us.length * 0.95)],
      );
      continue;
    }
    for (const tick of ticks) {
      const frame = readFileSync(path(tick));
      assert.equal(frame.length, 1920 * 1080 * 4);
      const digest = createHash("sha256").update(frame).digest("hex");
      if (mode === "full") reference.set(tick, digest);
      else assert.equal(digest, reference.get(tick), `${mode} at tick ${tick}`);
    }
    console.log(stats);
  }
  if (!bench) assert.ok(new Set(reference.values()).size > 1);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
