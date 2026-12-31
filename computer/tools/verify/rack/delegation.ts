// Run with the mixed projection profile from the browser verification.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createSocket } from "node:dgram";
import { once } from "node:events";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, join, resolve } from "node:path";
import { createInterface } from "node:readline";

const player = resolve(process.argv[2] ?? "target/desktop/player");
const source = process.argv[3] ?? "target/rack/projection-profile.json";
const boot = resolve("tools/verify/rack/projection.kv3");
type Panel = { id: string; port: number; state: number[] };
type Profile = { panels: Panel[] };
const initial: Profile = JSON.parse(readFileSync(source, "utf8"));
function panel(rack: Profile, id: string) {
  const found = rack.panels.find((p) => p.id === id);
  assert(found, id);
  return found;
}

async function verify(drop: boolean) {
  const sandbox = mkdtempSync("target/lease-");
  const profile = join(sandbox, "profile.json");
  const env = { ...process.env, COMPUTER_STITCH_PROFILE: profile };
  const fixture = structuredClone(initial);
  const display = panel(fixture, "displays");
  const offset = display.state.length - 23;
  assert.equal(display.state[offset + 6], 1);
  if (drop) display.state[offset + 6] = 0;
  writeFileSync(profile, JSON.stringify(fixture));
  const socket = createSocket("udp4");
  const host = process.env.LINK_HOST ?? "127.0.0.1";
  socket.bind(0, host);
  await once(socket, "listening");
  const port = socket.address().port;
  socket.close();
  const server = spawn(
    player,
    ["--offer", "displays", String(port), "--bind", host],
    {
      env,
      timeout: 60000,
    },
  );
  const stopped = once(server, "exit");
  let log = "",
    dir = "";
  server.stderr.on("data", (chunk) => (log += chunk));
  try {
    for await (const line of createInterface({ input: server.stdout })) {
      if (line.startsWith("Stitch grant ")) {
        dir = line.slice(13);
        break;
      }
    }
    assert(dir, log);
    const args = ["--boot", boot, "--headless"];
    const wrong = spawnSync(
      player,
      [...args, "12", "--delegate", panel(fixture, "adder").port + "=" + dir],
      { env, encoding: "utf8", timeout: 30000 },
    );
    assert.equal(wrong.status, 1, wrong.stderr);
    assert.match(wrong.stderr, /grant does not match/);
    assert(existsSync(join(dir, "grant.json")));
    if (!drop) {
      const file = join(dir, "grant.json");
      const original = readFileSync(file);
      const wrongLibrary = JSON.parse(original.toString());
      wrongLibrary.library[0] ^= 1;
      writeFileSync(file, JSON.stringify(wrongLibrary));
      writeFileSync(profile, JSON.stringify(fixture));
      const mismatch = spawnSync(
        player,
        [...args, "12", "--delegate", display.port + "=" + dir],
        { env, encoding: "utf8", timeout: 30000 },
      );
      assert.equal(mismatch.status, 1);
      assert.match(mismatch.stderr, /system library mismatch/);
      writeFileSync(file, original);
    }
    writeFileSync(profile, JSON.stringify(fixture));
    const owner = spawn(
      player,
      [...args, drop ? "1800" : "240", "--delegate", display.port + "=" + dir],
      { env, timeout: 40000 },
    );
    const exited = once(owner, "exit");
    let killed = false;
    owner.stdout.on("data", (chunk) => {
      log += chunk;
      if (drop && !killed && log.includes("executor first frame")) {
        killed = true;
        server.kill("SIGKILL");
      }
    });
    owner.stderr.on("data", (chunk) => (log += chunk));
    const [code] = await exited;
    assert.equal(code, 0, log);
    assert.match(log, /executor first frame \d+ bytes [1-9]/);
    assert.match(log, /faults 0/);
    assert(!existsSync(join(dir, "grant.json")));
    const result: Profile = JSON.parse(readFileSync(profile, "utf8"));
    const state = panel(result, "displays").state;
    assert.deepEqual(state.slice(offset + 4), display.state.slice(offset + 4));
    assert.deepEqual(panel(result, "adder"), panel(fixture, "adder"));
    if (drop) {
      assert(killed);
      const committed = Number(
        log.match(/executor offline committed (\d+)/)?.[1],
      );
      const resumed = Number(log.match(/resumed \d+ tick (\d+)/)?.[1]);
      assert(committed > 0 && resumed === committed + 2, log);
      const ticks =
        Buffer.from(state).readUInt32LE(offset) -
        Buffer.from(display.state).readUInt32LE(offset);
      assert(ticks > resumed, log);
      console.log({ committed, resumed, ticks });
    } else {
      assert.doesNotMatch(log, /returning pane/);
      assert.deepEqual(state, display.state);
      const [status] = await stopped;
      assert.equal(status, 0, log);
      console.log("held pane round trip", result.panels.length, "panels");
    }
  } finally {
    if (server.exitCode === null && !server.signalCode) server.kill();
    await stopped;
    if (dir && basename(dir).startsWith("computer-executor-"))
      rmSync(dir, { recursive: true, force: true });
    rmSync(sandbox, { recursive: true, force: true });
  }
}
await verify(false);
await verify(true);
