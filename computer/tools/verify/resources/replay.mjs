// Exercise the native participant against a disposable, private World room.
// Read a local fixture or generate test bytes. Never execute received data.
import { spawn } from "node:child_process";
import {
  externalPublisher,
  interruptible,
  indexRecording,
  replay,
} from "./replay-path.mjs";
import { once } from "node:events";
import { createHash, randomBytes } from "node:crypto";
import {
  createReadStream,
  readFileSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
  statSync,
} from "node:fs";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import assert from "node:assert/strict";

const [build, file, offset = "0", suffix] = process.argv.slice(2);
const first = Number(offset);
assert.ok(Number.isSafeInteger(first) && first >= 0);
const root = resolve(build, "release");
const remote = process.env.REPLAY_SSH;
if (remote) {
  assert.ok(!suffix);
  assert.match(remote, /^[a-zA-Z0-9][a-zA-Z0-9._-]+$/);
  assert.ok(
    !file && !first && process.env.COMPUTER_QUIC_BIND,
    "remote check only supports generated test bytes",
  );
}
const live = process.env.REPLAY_LIVE;
const reject = live === "wrong-key";
if (live)
  assert.ok(
    (live === "1" || reject) &&
      !remote &&
      !suffix &&
      !first &&
      !process.env.REPLAY_PUBLISHER,
  );
const tmp = mkdtempSync(resolve("target/replay-"));
const input = file || tmp + "/pattern";
if (!file)
  writeFileSync(
    input,
    Buffer.from(Array.from({ length: 500003 }, (_, i) => i % 241)),
  );
const size = statSync(input).size;
const begin = first * 32768;
assert.ok(begin <= size);
const disconnect = process.env.REPLAY_DISCONNECT === "1";
if (disconnect) assert.ok(!remote && size - begin >= 8 * 32768);
let link;

const peers = [];
const start = (bin, args, env = {}, stderr = "inherit") => {
  const p = spawn(bin, args, {
    stdio: ["pipe", "pipe", stderr, "pipe"],
    timeout: 60000,
    env: { ...process.env, ...env },
  });
  peers.push(p);
  p.result = once(p, "exit").then(([code]) => code);
  return p;
};
const host = start(
  root + "/native/player",
  ["serve", "--map", "workshop", "--players", "2"],
  {
    COMPUTER_DATA_DIR: tmp + "/room",
    COMPUTER_ROOM_ID: "",
    COMPUTER_QUIC_BIND: remote ? process.env.COMPUTER_QUIC_BIND : "",
    COMPUTER_PROJECT_DIR: resolve(build, "world"),
    COMPUTER_ENGINE_DIR: resolve("engine"),
  },
);
try {
  const tickets = [];
  for await (const line of createInterface({ input: host.stdout })) {
    const path = line.match(/--join "([^"]+)"/)?.[1];
    if (path) tickets.push(path);
    if (tickets.length === 2) break;
  }
  assert.equal(tickets.length, 2);
  host.stdout.resume();
  const pin = root + "/analysis/aot/game.pin";
  const command = externalPublisher(tickets[0], pin, 2);
  if (command) assert.ok(!remote && !first && !suffix);
  const key = tmp + "/publisher.key",
    wrong = tmp + "/wrong.key";
  if (live) writeFileSync(key, randomBytes(32), { mode: 0o600, flag: "wx" });
  if (reject)
    writeFileSync(wrong, randomBytes(32), { mode: 0o600, flag: "wx" });
  const tx = command
    ? start(command[0], command.slice(1))
    : start(replay, [
        "send",
        tickets[0],
        pin,
        "2",
        live ? "-" : input,
        ...(disconnect || live ? ["--resume"] : []),
        ...(live ? ["--live-key", key] : []),
      ]);
  tx.stdout.resume();
  if (live) {
    tx.stdin.on("error", () => {});
    createReadStream(input).pipe(tx.stdin);
  }
  if (remote) {
    const program = readFileSync(
      new URL("./replay-web.mjs", import.meta.url),
      "base64",
    );
    const rx = start("ssh", [
      "-o",
      "BatchMode=yes",
      remote,
      'cd "$HOME/repos/personal/harrhy" && node --input-type=module -e "$(printf %s ' +
        program +
        ' | base64 --decode)"',
    ]);
    const modules = Object.fromEntries(
      ["session.js", "session.wasm", "transport.js"].map((moduleName) => [
        moduleName,
        readFileSync(root + "/native/play/" + moduleName, "base64"),
      ]),
    );
    rx.stdin.end(
      JSON.stringify({
        modules,
        invite: readFileSync(tickets[1], "utf8"),
        size,
      }),
    );
    rx.stdout.pipe(process.stdout);
    assert.deepEqual(await Promise.all([tx.result, rx.result]), [0, 0]);
  } else {
    const actual = createHash("sha256"),
      expected = createHash("sha256");
    const startTime = performance.now();
    if (begin)
      for await (const chunk of createReadStream(input, { end: begin - 1 }))
        actual.update(chunk);
    let manifest;
    if (disconnect) {
      link = await interruptible(tickets[1]);
      if (!live) manifest = indexRecording(input, tmp);
    }
    const direct = suffix && !disconnect;
    const rx = start(
      replay,
      [
        "receive",
        link?.route ?? tickets[1],
        pin,
        "1",
        offset,
        direct ? suffix : "-",
        ...(live
          ? ["--live-key", reject ? wrong : key]
          : disconnect
            ? [manifest]
            : []),
      ],
      {},
      reject ? "pipe" : "inherit",
    );
    let diagnostic = "";
    if (reject) rx.stderr.on("data", (b) => (diagnostic += b));
    rx.stdout.resume();
    if (direct) assert.equal(await rx.result, 0);
    if (suffix && !direct)
      writeFileSync(suffix, new Uint8Array(), { mode: 0o600, flag: "wx" });
    let received = 0;
    const transfer = direct ? createReadStream(suffix) : rx.stdio[3];
    for await (const chunk of transfer) {
      actual.update(chunk);
      received += chunk.length;
      if (received >= 2 * 32768) link?.drop();
      if (suffix && !direct) writeFileSync(suffix, chunk, { flag: "a" });
    }
    if (reject) {
      assert.equal(await rx.result, 1);
      assert.match(diagnostic, /invalid live replay page/);
      assert.equal(received, 0);
      console.log("PASS rejected wrong live key before output");
    } else {
      const codes = await Promise.all([tx.result, rx.result]);
      assert.deepEqual(codes, [0, 0]);
      link?.verify();
      assert.equal(received, size - begin);
      for await (const chunk of createReadStream(input)) expected.update(chunk);
      assert.equal(actual.digest("hex"), expected.digest("hex"));
      console.log("PASS QUIC replay", {
        size,
        received,
        first,
        disconnect,
        ms: Math.round(performance.now() - startTime),
      });
    }
  }
} finally {
  link?.close();
  for (const p of peers) p.kill();
  await Promise.allSettled(peers.map((p) => p.result));
  rmSync(tmp, { recursive: true, force: true });
}
