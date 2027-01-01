// Launch an isolated Workshop on this machine. Exit the player to stop its room.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync } from "node:fs";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
const player = resolve(process.argv[2] || "target/glass/native/player");
const dir = mkdtempSync(resolve("target/arcade/play-"));
const launch = (profile, args) =>
  spawn(player, args, {
    stdio: ["ignore", "pipe", "inherit"],
    env: {
      ...process.env,
      COMPUTER_ROOM_ID: "",
      COMPUTER_PROJECT_DIR: resolve("target/arcade/game"),
      COMPUTER_ENGINE_DIR: resolve("engine"),
      COMPUTER_DATA_DIR: dir + "/" + profile,
    },
  });
const server = launch("room", ["serve", "--map", "workshop", "--players", "2"]);
let client;
try {
  for await (const line of createInterface({ input: server.stdout })) {
    const file = line.match(/--join "([^"]+)"/)?.[1];
    if (!file) continue;
    if (!client) {
      client = launch("player", ["play", "--join", file]);
      client.stdout.resume();
    } else {
      console.log("Optional second player invitation file (private) " + file);
      break;
    }
  }
  if (!client) throw Error("Workshop did not start");
  if (client.exitCode === null) await once(client, "close");
  process.exitCode = client.exitCode ?? 1;
} finally {
  server.kill();
}
