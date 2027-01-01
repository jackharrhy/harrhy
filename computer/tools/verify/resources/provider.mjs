// Private Workshop with one publishing native participant and a Chrome viewer.
// Feed a paced CJP1 producer on stdin, or use the moving test bars below.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import {
  cpSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  symlinkSync,
  rmSync,
} from "node:fs";
import { resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import assert from "node:assert/strict";

const [build, output, mode = "bars"] = process.argv.slice(2);
const dir = resolve(output);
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
    timeout: 100000,
    stdio: [
      pub ? (mode === "stdin" ? "inherit" : "pipe") : "ignore",
      "pipe",
      "inherit",
    ],
    env: {
      ...process.env,
      COMPUTER_ROOM_ID: "",
      COMPUTER_QUIC_BIND: "",
      COMPUTER_DATA_DIR: dir + "/" + name,
      COMPUTER_PROJECT_DIR: project,
      COMPUTER_ENGINE_DIR: resolve("engine"),
      COMPUTER_STITCH_PROVIDER: pub ? "stdin" : "",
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
  "2",
]);
const tickets = [];
try {
  for await (const line of createInterface({ input: server.stdout })) {
    const file = line.match(/--join "([^"]+)"/)?.[1];
    if (file) tickets.push(file);
    if (tickets.length === 2) break;
  }
  assert.equal(tickets.length, 2);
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
    "--headless",
    "--resolution",
    "960x540",
    "--key-at",
    "90=8,1",
    "--key-at",
    "93=8,0",
    "--quit-after",
    "20000",
  ]);
  pub.stdout.on("data", (buf) => {
    for (const line of String(buf).split("\n"))
      if (/provider|duplex|fault|error/i.test(line))
        console.log(line.slice(0, 150));
  });
  const peer = spawn(
    process.execPath,
    ["peer.mjs", "observer", "provider", "--client"],
    { cwd: dir, stdio: ["ignore", "inherit", "inherit"], timeout: 75000 },
  );
  children.push(peer);
  if (mode === "bars") {
    pub.stdin.on("error", () => {});
    bars(pub.stdin).catch(() => {});
  }
  const [code] = await once(peer, "exit");
  assert.equal(code, 0);
} finally {
  for (const p of children.reverse()) p.kill();
  rmSync(dir + "/observer.invite", { force: true });
  rmSync(dir + "/server", { recursive: true, force: true });
}

async function bars(out) {
  for (let i = 0; i < 4000 && !out.destroyed; i++) {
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
