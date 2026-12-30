import { channel } from "./channel.mjs";
// Run against a private clone. Never pass a user's world to the save test.

import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import {
  cpSync,
  readFileSync,
  mkdtempSync,
  mkdirSync,
  rmSync,
  existsSync,
  writeFileSync,
} from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";
import {
  JOIN,
  INPUT,
  READ,
  request,
  publishFinish,
} from "../../../hosts/web/src/session.ts";
const exe = resolve(process.argv[2]);
assert(existsSync(exe), "pass the native player executable");
const tmp = mkdtempSync("target/shared-world-");
const root = resolve(tmp, "project with spaces");
const room = readFileSync("../games/world/program/game.kv3", "utf8").match(
  /\bstart\s*=\s*"([^"]+)"/,
)[1];
const folder = root + "/data/maps/" + room;
const map = folder + "/map.fmap",
  notes = folder + "/notes.kv3";
const read = (f) => readFileSync(f, "utf8");
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const children = [],
  sockets = [];
function launch(args, project = root, stderr = "inherit") {
  const p = spawn(exe, args, {
    env: {
      ...process.env,
      COMPUTER_PROJECT_DIR: project,
      COMPUTER_ENGINE_DIR: resolve("engine"),
      COMPUTER_DATA_DIR: tmp,
    },
    stdio: ["ignore", "pipe", stderr],
  });
  children.push(p);
  return p;
}
try {
  cpSync(resolve("../games/world"), root, { recursive: true });
  // A subtractive pocket in the screen plinth. Move it while a paint layer is live.
  const original = read(map).replace(
    /brushes\s*=\s*\[/,
    (m) =>
      m +
      '\n        { id = 203 kind = "box" csg = "sub" mat = "csg_sub" min = vec3(-0.38,0.45,-6.25) max = vec3(0.38,0.78,-5.55) }',
  );
  writeFileSync(map, original);
  const viewerRoot = resolve(tmp, "viewer");
  cpSync(root, viewerRoot, { recursive: true });
  const viewerFolder = viewerRoot + "/data/maps/" + room;
  const privateMap = original + "\n// private local edit\n";
  writeFileSync(viewerFolder + "/map.fmap", privateMap);
  const invites = [];
  async function start() {
    const server = launch([
      "serve",
      "--map",
      room,
      "--players",
      "2",
      "--quit-after",
      "6000",
    ]);
    invites.length = 0;
    for await (const line of createInterface({ input: server.stdout })) {
      const file = line.match(/--join "([^"]+)"/);
      if (file) invites.push(file[1]);
      if (invites.length === 2) break;
    }
    assert.equal(invites.length, 2);
    return server;
  }
  const server = await start();
  const origin = new URL(read(invites[0]).trim()).origin;
  const manifest = await (await fetch(origin + "/boot.json")).json();
  const head = await fetch(origin + "/game.pack", { method: "HEAD" });
  assert.equal(head.headers.get("accept-ranges"), "bytes");
  const response = await fetch(origin + "/game.pack", {
    headers: { Range: "bytes=0-3" },
  });
  assert.equal(response.status, 206);
  assert.equal(
    response.headers.get("content-range"),
    "bytes 0-3/" + head.headers.get("content-length"),
  );
  assert.equal(await response.text(), "FGS1");
  async function connect(player) {
    const url = new URL(read(invites[player - 1]).trim());
    const s = await channel(invites[player - 1], url);
    sockets.push(s);
    const joined = await request(s, JOIN, {
      player,
      ticket: Buffer.from(url.hash.split(".")[1], "hex"),
    });
    assert.equal(joined.digest, manifest.release_sha256);
    return s;
  }
  let [one, two] = await Promise.all([connect(1), connect(2)]);
  const base = async () =>
    (await request(one, READ, { player: 1, action: 0x46444f43 })).digest;
  const initial = await base();
  async function note(s, player) {
    const data = Buffer.concat([
      Buffer.alloc(69),
      Buffer.from("review " + player),
    ]);
    data.write(room);
    for (let pos = 0; pos < data.length; pos += 32) {
      const ticket = data.subarray(pos, pos + 32);
      await request(s, READ, {
        action: 0x464e4f54,
        player,
        argument: ticket.length,
        subject: pos,
        revision: +(pos + 32 >= data.length),
        ticket,
      });
    }
  }
  await Promise.all([note(one, 1), note(two, 2)]);
  for (const n of [1, 2]) assert(read(notes).includes("seat-" + n));
  assert.equal(read(map), original);
  console.log("two notes, unchanged map");
  const edit = (s, player, seq, argument, revision) =>
    request(s, INPUT, {
      player,
      seq,
      action: 14,
      argument,
      revision,
      subject: 9,
    });
  await edit(one, 1, 1, 263, 0);
  await pause(1500);
  await edit(two, 2, 1, 262, 0);
  await edit(two, 2, 2, 1, 1);
  for (let i = 0; i < 80 && read(map) === original; i++) await pause(100);
  assert(read(map) !== original, "no edit saved");
  const moved = read(map);
  assert.match(moved, /id = 9 .*0\.125/);
  assert.equal(await base(), initial);
  const waitForSave = async (expected) => {
    for (let i = 0; i < 80 && read(map) !== expected; i++) await pause(100);
    assert.equal(read(map), expected);
  };
  await edit(one, 1, 2, 2, 1);
  await pause(500);
  await edit(two, 2, 3, 1, 0);
  await waitForSave(original);
  await edit(two, 2, 4, 3, 0);
  await pause(500);
  await edit(one, 1, 3, 1, 1);
  await waitForSave(moved);
  console.log(
    "Move, stale edit rejection, undo, redo and cross-client save passed",
  );
  // Same typed rows as Stitch. Mix two colours with an artist-painted mask.
  const [, material, choices] = original.match(
    /id = 3 kind = "box" mat = "([^"]+)" finishes = (\[[^\]]+\])/,
  );
  const finishes = JSON.parse(choices);
  const key = Buffer.from(material).reduce(
    (h, c) => Math.imul(h ^ c, 16777619) >>> 0,
    2166136261,
  );
  const rows = [
    [0x31474646, 6, 1, 0, 0],
    [11, 2, 0, 0, 190],
    [6, 3, 4, 5, 0],
    [1, 0, 0, 0, 0xff223388],
    [1, 0, 0, 0, 0xff77ee99],
    [10, 0, 0, 0, 0],
  ];
  const seq = [0, 3, 4];
  const send = (player, action, argument, subject = 0, revision = 0) =>
    request(player === 1 ? one : two, INPUT, {
      player,
      seq: ++seq[player],
      action,
      argument,
      subject,
      revision,
    });
  async function saved(revision, check) {
    await pause(500);
    await send(2, 14, 1, 0, revision);
    for (let i = 0; i < 60; i++) {
      if (check(read(map))) return;
      await pause(100);
    }
    assert.fail("no save at revision " + revision);
  }
  await publishFinish(one, 1, ++seq[1], 1, [3, key, 0, 0], rows);
  await saved(2, (text) => text.includes("finish_graphs"));
  console.log("Shared finish applied");
  await send(1, 12, 0, 285);
  await send(1, 11, 65536 + 264);
  // Scroll from the current floor finish to the first paint tool.
  assert(finishes.includes(material));
  for (const _ of finishes.slice(finishes.indexOf(material))) {
    await send(1, 13, 3, 0xffffffff);
  }
  await send(1, 11, 264);
  await send(1, 13, 1, 1);
  await send(1, 12, 64);
  await send(1, 13, 2, 0);
  await saved(3, (t) => t.includes("finish_strokes"));
  const painted = read(map);
  await send(1, 14, 263, 203, 3);
  await saved(
    4,
    (t) =>
      t !== painted &&
      t.includes("finish_strokes") &&
      t.includes("finish_graphs"),
  );
  await send(2, 14, 2, 0, 4);
  await saved(3, (t) => t === painted);
  console.log("Paint persisted through live CSG cutter motion and undo");
  for (const s of sockets) s.close();
  const viewers = invites.map((file, i) =>
    launch(
      [
        "play",
        "--join",
        file,
        "--headless",
        "--resolution",
        "800x600",
        "--quit-after",
        "18",
        "--keys",
        "00001100002b0028",
        "--text-at",
        "4=client " + (i + 1),
      ],
      viewerRoot,
    ),
  );
  await Promise.all(
    viewers.map(async (p) => {
      p.stdout.pipe(process.stdout, { end: false });
      const [code] = await once(p, "exit");
      assert.equal(code, 0);
    }),
  );
  for (const n of [1, 2]) assert(read(notes).includes("client " + n));
  assert.equal((read(notes).match(/review /g) || []).length, 2);
  assert.equal(read(viewerFolder + "/map.fmap"), privateMap);
  assert(!existsSync(viewerFolder + "/notes.kv3"));
  console.log("two late viewers replayed without duplicating notes");
  const savedHash = (await import("node:crypto"))
    .createHash("sha256")
    .update(readFileSync(map))
    .digest("hex");
  server.kill();
  await once(server, "exit");
  // A project with the same map name cannot pick up another project's Canvas.
  const other = resolve(tmp, "worlds", "other", room);
  mkdirSync(other, { recursive: true });
  writeFileSync(other + "/canvas.scd", "broken");
  const restarted = await start();
  one = await connect(1);
  assert.equal(await base(), savedHash);
  console.log("fresh authority mounted the exact saved document");
  one.close();
  restarted.kill();
  await once(restarted, "exit");
  const descriptor = viewerRoot + "/game.fproj";
  writeFileSync(
    descriptor,
    read(descriptor).replace('id = "world"', 'id = "other"'),
  );
  // Omit --map to exercise the default room. Its own corrupt save must fail closed.
  const broken = launch(
    ["serve", "--players", "2", "--quit-after", "100"],
    viewerRoot,
    "pipe",
  );
  let error = "";
  broken.stderr.on("data", (chunk) => {
    error += chunk;
  });
  broken.stdout.resume();
  const [status] = await once(broken, "exit");
  assert(status > 0, "corrupt Canvas accepted in its own project");
  assert.match(error, /invalid saved Canvas tag/);
  assert.equal(read(other + "/canvas.scd"), "broken");
  console.log("Same-name room isolated across projects");
} finally {
  for (const s of sockets) s.close();
  for (const p of children) if (p.exitCode === null) p.kill();
  rmSync(tmp, { recursive: true, force: true });
}
