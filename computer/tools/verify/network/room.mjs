// Exercise real invitations, the production browser worker and the native
// player without a public listener or a write to a tracked world.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";
import { chromium } from "../../../hosts/web/node_modules/playwright-core/index.mjs";

const exe = resolve(process.argv[2]);
// Extra bodies exercise the same wire format without simulating extra browsers.
const players = Number(process.argv[3] ?? 2);
assert(Number.isSafeInteger(players) && players >= 2);
const tmp = mkdtempSync(resolve("target/room-"));
const env = {
  ...process.env,
  COMPUTER_PROJECT_DIR: resolve(process.argv[4] ?? "../games/world"),
  COMPUTER_ENGINE_DIR: resolve("engine"),
  COMPUTER_DATA_DIR: tmp,
  COMPUTER_ROOM_ID: "",
};
const children = [];
function launch(...args) {
  const child = spawn(exe, args, { env, stdio: ["ignore", "pipe", "inherit"] });
  children.push(child);
  return child;
}
let browser;
try {
  const host = launch(
    "serve",
    "--map",
    "workshop",
    "--players",
    String(players),
    "--quit-after",
    "2400",
  );
  const paths = [];
  for await (const line of createInterface({ input: host.stdout })) {
    const match = line.match(/--join "([^"]+)"/);
    if (match) paths.push(match[1]);
    if (paths.length === players) break;
  }
  assert.equal(paths.length, players);
  browser = await chromium.launch({
    channel: "chrome",
    args: ["--enable-unsafe-webgpu"],
    executablePath: process.env.COMPUTER_CHROME,
  });
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  });
  const errors = [];
  page.on("websocket", () => errors.push("unexpected WebSocket"));
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("response", (r) => {
    if (r.status() >= 400) console.error(r.status(), new URL(r.url()).pathname);
  });
  await page.addInitScript(() => {
    const stats = (window.roomStats = {
      live: 0,
      tick: 0,
      native: 0,
      browser: 0,
    });
    window.Worker = class extends Worker {
      constructor(...args) {
        super(...args);
        this.addEventListener("message", ({ data }) => {
          if (data.error || data.fault)
            stats.error = String(data.error || data.fault);
          const row = data.frame?.worldEvents?.find(
            (e) => e.eventId === 0x31534246 && !e.target,
          );
          if (!row) return;
          const view = new DataView(
            row.data.buffer,
            row.data.byteOffset,
            row.data.byteLength,
          );
          const tick = Number(view.getBigUint64(0, true));
          if (tick !== stats.tick + 1) stats.error = "journal gap at " + tick;
          stats.bodies = view.getUint32(32, true);
          stats.positions = [56, 96].map((at) =>
            [0, 4, 8].map((k) =>
              Number(view.getFloat32(at + k, true).toFixed(2)),
            ),
          );
          stats.revision = view.getUint32(20, true);
          stats.entityTicks = data.entityTicks;
          stats.tick = tick;
          if (!data.replaying) stats.live++;
          if (view.getUint32(12, true) !== 0) return;
          if (view.getUint32(8, true) === 1) stats.native++;
          if (view.getUint32(8, true) === 2) stats.browser++;
        });
      }
    };
  });
  const invite = readFileSync(paths[1], "utf8").trim();
  await page.goto(invite);
  const stats = () => page.evaluate(() => window.roomStats);
  async function until(condition) {
    const deadline = Date.now() + 25000;
    let state;
    while (Date.now() < deadline) {
      state = await stats();
      assert.deepEqual(errors, []);
      assert(!state.error, JSON.stringify(state));
      if (condition(state)) return state;
      await page.waitForTimeout(100);
    }
    throw Error("room stalled " + JSON.stringify(state));
  }
  await until((s) => s.live >= 3);
  const started = performance.now();
  const player = launch(
    "play",
    "--join",
    paths[0],
    "--keys",
    "041a",
    "--headless",
    "--quit-after",
    "160",
  );
  const done = once(player, "exit");
  let output = "",
    joined;
  player.stdout.on("data", (b) => {
    output += b;
    if (!joined && output.includes("live at tick"))
      joined = Math.round(performance.now() - started);
  });
  await until((s) => {
    assert.equal(
      player.exitCode ?? player.signalCode,
      null,
      "native client left before its inputs reached the room\n" + output,
    );
    return s.native >= 2;
  });
  const inputMs = Math.round(performance.now() - started);
  await page.waitForTimeout(350);
  if (process.env.COMPUTER_SCREENSHOT)
    await page.screenshot({ path: process.env.COMPUTER_SCREENSHOT });
  await page.keyboard.down("w");
  await page.waitForTimeout(125);
  await page.keyboard.up("w");
  const overlap = await until((s) => s.native >= 4 && s.browser >= 2);
  assert.equal(player.exitCode, null, "players did not overlap");
  assert.equal((await done)[0], 0, output);
  assert.match(output, /live ticks 160 confirmed 4 sent 4/);
  const received = await stats();
  assert.equal(received.bodies, players);
  assert(received.entityTicks > 0, "browser never advanced from a datagram");
  assert.match(output, /snapshots [1-9]/);
  console.log(
    "World, native and Chrome over QUIC",
    overlap,
    { joinedMs: joined, inputMs },
    output.match(/snapshots [0-9]+/)[0],
  );
} finally {
  await browser?.close();
  for (const child of children.reverse()) {
    if (child.exitCode !== null || child.signalCode) continue;
    const done = once(child, "exit");
    child.kill();
    await done;
  }
  rmSync(tmp, { recursive: true, force: true });
}
