// Private Workshop with one publishing native participant and a Chrome viewer.
// Feed a paced CJP1 producer on stdin, or use the moving test bars below.
import {
  externalPublisher,
  interruptible,
  indexRecording,
  replay,
} from "./replay-path.mjs";
import { pipeline } from "node:stream/promises";
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import {
  cpSync,
  statSync,
  mkdirSync,
  createReadStream,
  readFileSync,
  writeFileSync,
  symlinkSync,
  rmSync,
} from "node:fs";
import { resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import assert from "node:assert/strict";

const disconnect = process.env.REPLAY_DISCONNECT === "1";
let link, meter;
const continuity = process.env.REPLAY_PROVE_GAP === "1";
const [build, proofPath, mode = "bars"] = process.argv.slice(2);
const live = mode === "live";
const late = mode === "late" || live;
const liveTimeout = 45 * 60 * 1000;
if (live)
  assert.ok(
    process.env.REPLAY_PUBLISHER && process.argv[5] === "-",
    "live requires a trusted local publisher and no recording",
  );
const verified = mode === "verified" || late;
// Additional test browsers take their individual invitation over stdin.
// Only the local operator supplies launch commands. No shell interpolation.
const observers = JSON.parse(process.env.COMPUTER_PREVIEW_CLIENTS || "[]");
const pauseMs = Number(process.env.COMPUTER_PROVIDER_PAUSE || 0);
assert.ok(Number.isInteger(pauseMs) && pauseMs >= 0 && pauseMs <= 2000);
if (pauseMs) assert.ok(verified && process.platform !== "win32");
if (continuity)
  assert.ok(disconnect && verified && !live && observers.length > 0);
const slowAudio = process.env.COMPUTER_PREVIEW_STALL === "1";
if (slowAudio) assert.ok(observers.length > 0);
const baseSeats = verified ? 4 : 2;
const seats = baseSeats + observers.length;
const dir = resolve(proofPath);
const native = resolve(build, "release/native");
const exe = native + "/player";
const project = dir + "/world";
mkdirSync(dir, { mode: 0o700 });
cpSync(resolve(build, "world"), project, { recursive: true });
const map = project + "/data/maps/workshop/map.fmap";
let seat = 0;
writeFileSync(
  map,
  readFileSync(map, "utf8").replace(
    /role = "player" pos = vec3\([^)]+\)/g,
    () => 'role = "player" pos = vec3(' + (seat++ - 1) * 1.2 + ",0,-3.8)",
  ),
);
const children = [];
function launch(name, args) {
  const pub = name === "publisher";
  const p = spawn(exe, args, {
    timeout: live ? liveTimeout : 100000,
    stdio: [
      pub ? (mode === "stdin" ? "inherit" : "pipe") : "ignore",
      "pipe",
      "inherit",
    ],
    env: {
      ...process.env,
      COMPUTER_ROOM_ID: "",
      COMPUTER_QUIC_BIND:
        observers.length || process.env.REPLAY_PUBLISHER
          ? process.env.COMPUTER_QUIC_BIND
          : "",
      COMPUTER_DATA_DIR: dir + "/" + name,
      COMPUTER_PROJECT_DIR: project,
      COMPUTER_ENGINE_DIR: resolve("engine"),
      COMPUTER_STITCH_SHARE: "",
      COMPUTER_STITCH_MOVIE: "",
      COMPUTER_STITCH_LOCAL: "",
    },
  });
  children.push(p);
  return p;
}
const server = launch("server", [
  "serve",
  "--map",
  "workshop",
  "--players",
  String(seats),
]);
const tickets = [];
try {
  for await (const line of createInterface({ input: server.stdout })) {
    const file = line.match(/--join "([^"]+)"/)?.[1];
    if (file) tickets.push(file);
    if (tickets.length === seats) break;
  }
  assert.equal(tickets.length, seats);
  server.stdout.resume();
  writeFileSync(dir + "/observer.invite", readFileSync(tickets[1]), {
    mode: 0o600,
  });
  symlinkSync(native + "/play", dir + "/play", "dir");
  symlinkSync(
    resolve("hosts/web/node_modules/playwright-core"),
    dir + "/playwright-core",
    "dir",
  );
  cpSync("tools/verify/resources/peer.mjs", dir + "/peer.mjs");
  const pub = launch("publisher", [
    "play",
    "--join",
    tickets[0],
    "--provider-stdin",
    "--resolution",
    "960x540",
  ]);
  const publisherExit = once(pub, "close");
  let detached;
  let deferred = false,
    dropped = false;
  createInterface({ input: pub.stdout }).on("line", (line) => {
    if (line.startsWith("Stitch provider detached ")) detached = line;
    if (/provider|duplex|delivery|fault|error/i.test(line))
      console.log(line.slice(0, 150));
    if (
      line.startsWith("Stitch delivery " + (baseSeats + 1) + " kind 0 ") &&
      /video deferred [1-9]/.test(line)
    )
      deferred = true;
    if (/drops \[0, [1-9]|audio expired [1-9]/.test(line)) dropped = true;
  });
  // A fresh producer boots the source application before advertising.
  // Start the browser sampling interval at media, not during its boot.
  const ready = Promise.withResolvers();
  if (!live) ready.resolve();
  const checks = observers.map(async ([command, ...args], i) => {
    await ready.promise;
    const child = spawn(command, args, {
      stdio: ["pipe", "pipe", "inherit"],
      timeout: 60000,
    });
    children.push(child);
    const modules = Object.fromEntries(
      ["session.js", "session.wasm", "transport.js", "movie.js"].map((file) => [
        file,
        readFileSync(native + "/play/" + file, "base64"),
      ]),
    );
    child.stdin.on("error", () => {}); // An early exit fails the result check.
    child.stdin.end(
      JSON.stringify({
        modules,
        invite: readFileSync(tickets[baseSeats + i], "utf8"),
        entities: process.env.COMPUTER_PREVIEW_ENTITIES === "1",
        continuity,
        lead: mode === "bars" ? 2000 : 10000,
        preview: slowAudio && i === 0 ? "slow-audio" : true,
      }),
    );
    let output = "";
    child.stdout.on("data", (buf) => {
      output += buf;
    });
    return once(child, "close")
      .then(([code]) => {
        const pass = output
          .split("\n")
          .find((line) => line.startsWith("PASS preview "));
        if (code !== 0 || !pass) return false;
        const report = JSON.parse(pass.slice(pass.indexOf("{")));
        console.log(pass);
        return (
          report.player === baseSeats + i + 1 &&
          report.frames >= 100 &&
          (!continuity || report.afterGap >= 100) &&
          report.packets >= 150 &&
          report.changes >= 10 &&
          report.peak >= 0.001 &&
          Number.isFinite(report.peak)
        );
      })
      .catch((e) => {
        console.error("Preview observer", i, e.message);
        return false;
      });
  });
  const observation = {};
  function observe() {
    const peer = spawn(
      process.execPath,
      [
        "peer.mjs",
        "observer",
        "provider",
        "--client",
        ...(continuity ? ["--recover"] : []),
        ...(late ? ["--late"] : verified ? ["--long"] : []),
      ],
      { cwd: dir, stdio: ["ignore", "inherit", "inherit"], timeout: 75000 },
    );
    children.push(peer);
    observation.result = once(peer, "exit");
  }
  if (!late) observe();
  if (mode === "bars" || mode === "truncated") {
    pub.stdin.on("error", () => {});
    bars(pub.stdin).catch(() => {});
  }

  if (verified) {
    // The decoder receives only indexed bytes or bytes authenticated
    // with a one-use key given to the trusted external publisher.
    const pin = resolve(build, "release/analysis/aot/game.pin");
    const file = process.argv[5];
    const keyPath = resolve(dir, "publisher.key");
    if (live)
      writeFileSync(keyPath, randomBytes(32), { flag: "wx", mode: 0o600 });
    const trust = live ? ["--live-key", keyPath] : [indexRecording(file, dir)];
    const size = live ? undefined : statSync(file).size;
    if (disconnect) link = await interruptible(tickets[3]);
    const run = (args, bin = replay) => {
      const child = spawn(bin, args, {
        stdio: ["pipe", "ignore", "inherit", "pipe"],
        timeout: live ? liveTimeout : 65000,
      });
      children.push(child);
      child.result = once(child, "exit").then(([code]) =>
        assert.equal(code, 0),
      );
      return child;
    };
    if (process.env.REPLAY_METER_IP)
      meter = await interruptible(tickets[2], process.env.REPLAY_METER_IP);
    const command = externalPublisher(meter?.route ?? tickets[2], pin, 4);
    if (live) command.push(...trust);
    const tx = command
      ? run(command.slice(1), command[0])
      : run([
          "send",
          meter?.route ?? tickets[2],
          pin,
          "4",
          "-",
          "--resume",
          "--rate-kbps",
          "4700",
        ]);
    const rx = run([
      "receive",
      link?.route ?? tickets[3],
      pin,
      "3",
      "0",
      "-",
      ...trust,
    ]);
    const adapterTimeout = live ? liveTimeout : 70000;
    const adapter = spawn(process.argv[6], process.argv.slice(7), {
      cwd: dir,
      timeout: adapterTimeout,
      stdio: ["pipe", "pipe", "inherit"],
    });
    children.push(adapter);
    pub.stdin.on("error", () => {});
    adapter.stdout.pipe(pub.stdin);
    const start = performance.now();
    let complete = false;
    let overlapped = false;
    let decoded = 0;
    let paused = false;
    // Suspend just this test's owned producer. The game and both QUIC
    // endpoints keep running while the source clock falls behind.
    let resume;
    const resumeProvider = () => {
      if (resume) {
        clearTimeout(resume);
        resume = undefined;
        adapter.kill("SIGCONT");
      }
    };
    adapter.once("exit", resumeProvider);
    adapter.stdout.on("data", (bytes) => {
      decoded += bytes.length;
      if (live && decoded === bytes.length) ready.resolve();
      if (!continuity && decoded >= 80 * 1024 * 1024) link?.drop();
      if (pauseMs && !paused && decoded >= 80 * 1024 * 1024) {
        paused = adapter.kill("SIGSTOP");
        if (paused) {
          console.log("Paused provider", pauseMs, "ms at", decoded, "bytes");
          resume = setTimeout(resumeProvider, pauseMs);
        }
      }
      if (decoded >= 2 * 1024 * 1024 && !complete) overlapped = true;
      if (late && !observation.result && decoded >= 24 * 1024 * 1024) {
        console.log("Late viewer joining after", decoded, "provider bytes");
        observe();
      }
    });
    async function transmit() {
      if (command) {
        tx.stdin.end();
        return;
      }
      await pipeline(createReadStream(file), tx.stdin);
    }
    async function receive() {
      let received = 0;
      for await (const bytes of rx.stdio[3]) {
        received += bytes.length;
        if (continuity && received >= size / 3) link.drop();
        if (!adapter.stdin.write(bytes)) await once(adapter.stdin, "drain");
      }
      if (live)
        assert.ok(
          received > 0 && overlapped,
          "publisher never reached live playback",
        );
      else assert.equal(received, size);
      link?.verify();
      adapter.stdin.end();
      complete = true;
      console.log(
        "PASS verified room replay",
        received,
        "bytes in",
        Math.round(performance.now() - start),
        "ms",
        { overlapped },
      );
    }
    try {
      await Promise.all([
        tx.result,
        rx.result,
        transmit(),
        receive(),
        once(adapter, "exit").then(([code]) => {
          assert.ok(
            performance.now() - start < adapterTimeout,
            "provider timed out",
          );
          assert.equal(code, 0);
        }),
      ]);
    } finally {
      resumeProvider();
    }
    meter?.verify();
    if (pauseMs) assert.ok(paused, "test never suspended the provider");
  }
  assert.ok(
    (await Promise.all(checks)).every(Boolean),
    "preview verification failed",
  );
  assert.ok(observation.result, "producer never reached late join");
  const [code] = await observation.result;
  assert.equal(code, 0);
  if (mode === "bars" || mode === "truncated") {
    pub.stdin.end(mode === "truncated" ? Buffer.from("CJP") : undefined);
  }
  if (mode !== "stdin") {
    const [exit] = await publisherExit;
    assert.equal(exit, mode === "truncated" ? 1 : 0);
    assert.ok(detached, "provider never detached");
    assert.ok(detached.endsWith("invalid " + (mode === "truncated")));
    if (mode === "bars" || mode === "truncated")
      assert.ok(!dropped, "startup exhausted audio credit");
    console.log("PASS provider exit", exit);
  }
  if (slowAudio) {
    assert.ok(deferred, "no video was deferred during withheld audio credit");
    assert.ok(!dropped, "audio credit expired");
  }
} finally {
  meter?.close();
  link?.close();
  rmSync(resolve(dir, "publisher.key"), { force: true });
  rmSync(resolve(dir, "trusted.sha256"), { force: true });
  for (const p of children.toReversed()) {
    if (p.exitCode !== null || p.signalCode !== null) continue;
    p.stdin?.destroy();
    p.kill();
    // A native decoder may be asleep waiting for an incomplete input frame.
    const stop = setTimeout(() => p.kill("SIGKILL"), 2500);
    p.once("exit", () => clearTimeout(stop));
  }
  await Promise.allSettled(
    children.map((p) =>
      p.exitCode === null && p.signalCode === null
        ? once(p, "exit")
        : Promise.resolve(),
    ),
  );
  rmSync(dir + "/observer.invite", { force: true });
  rmSync(dir + "/server", { recursive: true, force: true });
}

async function bars(out) {
  for (let i = 0; i < 4000 && !out.destroyed && !out.writableEnded; i++) {
    for (const k of i % 2 ? [1] : [0, 1]) {
      const record = Buffer.alloc(24 + (k ? 3840 : 320 * 180 * 4));
      record.write("CJP1");
      [
        k,
        k ? 48000 : 320,
        k ? 2 : 180,
        k ? 50 : 25,
        record.length - 24,
      ].forEach((v, j) => record.writeUInt32LE(v, 4 + j * 4));
      if (k)
        for (let j = 0; j < 960; j++) {
          const v = Math.round(
            2600 * Math.sin((2 * Math.PI * 440 * (960 * i + j)) / 48000),
          );
          record.writeInt16LE(v, 24 + j * 4);
          record.writeInt16LE(v, 26 + j * 4);
        }
      else
        for (let j = 0; j < 320 * 180; j++) {
          const color =
            ((j % 320) + i * 2) % 320 < 160 ? 0xff235ad0 : 0xffd09423;
          record.writeUInt32LE(color, 24 + j * 4);
        }
      if (!out.write(record)) await once(out, "drain");
    }
    await sleep(20);
  }
}
