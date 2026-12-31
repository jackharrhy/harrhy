// Spawn a real World clock and player. Only the disposable map's spawn
// points differ from the Workshop, to put everyone at the wall.
import { spawn } from "node:child_process";
import { once } from "node:events";
import {
  cpSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  existsSync,
  unlinkSync,
} from "node:fs";
import { resolve, dirname } from "node:path";
import { createInterface } from "node:readline";
const [player, folder, address] = process.argv.slice(2);
const dir = resolve(folder),
  project = dir + "/project";
mkdirSync(dir, { mode: 0o700 });
cpSync(resolve("../games/world"), project, { recursive: true });
const map = project + "/data/maps/workshop/map.fmap";
let seat = 0;
writeFileSync(
  map,
  readFileSync(map, "utf8").replace(
    /role = "player" pos = vec3\([^)]+\)/g,
    () => 'role = "player" pos = vec3(' + (seat++ - 1) * 1.2 + ",0,-3.8)",
  ),
);
function launch(profile, args) {
  return spawn(resolve(player), args, {
    timeout: 180000,
    stdio: ["ignore", "pipe", "inherit"],
    env: {
      ...process.env,
      COMPUTER_PROJECT_DIR: project,
      COMPUTER_ENGINE_DIR: resolve("engine"),
      COMPUTER_DATA_DIR: dir + "/" + profile,
      COMPUTER_ROOM_ID: "",
      COMPUTER_QUIC_BIND: address || "",
      COMPUTER_STITCH_MOVIE: profile === "mac" ? process.env.STITCH_MOVIE : "",
      COMPUTER_TEST_MOVIE: process.env.VIDEO_MODE === "cinema" ? "1" : "0",
      COMPUTER_STITCH_IMAGE: process.env.VIDEO_MODE === "cinema" ? "2" : "3",
      COMPUTER_STITCH_AUDIO: process.env.VIDEO_MODE === "cinema" ? "2" : "1",
      COMPUTER_STITCH_SHARE: profile === "mac" ? "prism" : "",
    },
  });
}
const server = launch("server", [
  "serve",
  "--map",
  "workshop",
  "--players",
  "3",
]);
const browser = process.argv.includes("--browser");
const names = ["newport", "mac", "windows"];
const tickets = [];
try {
  for await (const line of createInterface({ input: server.stdout })) {
    const file = line.match(/--join "([^"]+)"/)?.[1];
    if (!file) continue;
    const name = names[tickets.length];
    tickets.push(file);
    if (browser || name !== "mac")
      writeFileSync(dir + "/" + name + ".invite", readFileSync(file), {
        mode: 0o600,
      });
    if (tickets.length === 3) break;
  }
  server.stdout.on("data", (chunk) => {
    for (const line of String(chunk).split("\n"))
      if (line.startsWith("Stitch track")) console.log(line);
  });
  if (tickets.length !== 3) throw Error("room failed");
  console.log("World invitations ready");
  if (address)
    for (let i = 0; i < 600 && !existsSync(dir + "/start"); i++)
      await new Promise((r) => setTimeout(r, 100));
  if (browser) {
    const client = spawn(
      process.execPath,
      [
        resolve(dirname(player), "peer.mjs"),
        "mac",
        process.env.VIDEO_MODE || "auto",
        "--client",
      ],
      { cwd: dir, stdio: "inherit", timeout: 105000 },
    );
    const [code] = await once(client, "exit");
    process.exitCode = code ?? 1;
  } else {
    const frames = Number(process.env.FRAMES || 1800);
    const client = launch("mac", [
      "play",
      "--join",
      tickets[1],
      "--headless",
      "--resolution",
      "1600x900",
      "--quit-after",
      String(frames),
      "--key-at",
      "90=8,1",
      "--key-at",
      "93=8,0",
      ...[45, 215, 600, 865, 1100, 1410, frames - 100]
        .filter((t, i, a) => t > 0 && t < frames && a.indexOf(t) === i)
        .toSorted((a, b) => a - b)
        .flatMap((t) => ["--capture-at", t + "=" + dir + "/mac-" + t]),
    ]);
    client.stdout.pipe(process.stdout);
    const [code, signal] = await once(client, "exit");
    if (signal) console.error("Native client exited with", signal);
    process.exitCode = code ?? 1;
  }
} finally {
  server.kill();
  for (const name of names) {
    const path = dir + "/" + name + ".invite";
    if (existsSync(path)) unlinkSync(path);
  }
}
