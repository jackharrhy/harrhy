import { checkCookie, start, firstBite, secondBite } from "./cookie.mjs";
// Run after building the fixture. Each player gets its own profile and invitation.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { existsSync, mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";
const dir = mkdtempSync(resolve("target/arcade/session-"));
console.log(dir);
const player = resolve(process.argv[2] || "target/glass/native/player");
const launch = (name: string, args: string[]) =>
  spawn(player, args, {
    timeout: 90000,
    stdio: ["ignore", "pipe", "inherit"],
    env: {
      ...process.env,
      COMPUTER_PROJECT_DIR: resolve("target/arcade/game"),
      COMPUTER_ENGINE_DIR: resolve("engine"),
      COMPUTER_ROOM_ID: "",
      COMPUTER_DATA_DIR: dir + "/" + name,
    },
  });
const server = launch("authority", [
  "serve",
  "--map",
  "workshop",
  "--players",
  "2",
]);
const tickets: string[] = [];
try {
  for await (const line of createInterface({ input: server.stdout })) {
    const file = line.match(/--join "([^"]+)"/)?.[1];
    if (file) tickets.push(file);
    if (tickets.length === 2) break;
  }
  assert.equal(tickets.length, 2);
  await Promise.all(
    tickets.map(async (file, i) => {
      // Clients can spend different amounts of time compiling their first pipeline.
      // Join the second player after the first move is visible.
      if (i === 1) {
        const joinedAt = Date.now();
        while (!existsSync(dir + "/0-150")) {
          assert.ok(
            Date.now() - joinedAt < 45000,
            "first client did not render",
          );
          await delay(50);
        }
      }
      const args = [
        "play",
        "--join",
        file,
        "--headless",
        "--resolution",
        "1600x900",
        "--quit-after",
        i ? "250" : "1350",
        "--key-at",
        "35=8,1",
        "--key-at",
        "38=8,0",
      ];
      for (const t of i ? [28, 85, 210] : [28, 70, 150, 1300, 1343])
        args.push("--capture-at", t + "=" + dir + "/" + i + "-" + t);
      const at = i ? 130 : 100;
      args.push(
        "--cursor-at",
        at - 10 + "=" + (process.env["P" + i] ?? (i ? "927,607" : "1124,483")),
        "--button-at",
        at + "=1,1",
        "--button-at",
        at + 3 + "=0,2",
      );
      if (!i) args.push("--key-at", "1310=41,1", "--key-at", "1313=41,0");
      const c = launch("player" + i, args);
      let log = "";
      c.stdout.on("data", (s) => (log += s));
      const [status] = await once(c, "close");
      writeFileSync(dir + "/" + i + ".log", log);
      console.log(i, status, log.slice(-320));
      assert.equal(status, 0);
      assert.match(log, /display [1-9]\d* visible 1 faults 0 links 0/);
      // The cabinet must already show the gold squares before either player
      // focuses it. Booting on E alone also produces a valid focused board.
      const approach = readFileSync(dir + "/" + i + "-28");
      let gold = 0;
      for (let y = 395; y < 520; y++)
        for (let x = 600; x < 1000; x++) {
          const offset = 4 * (y * 1600 + x);
          if (
            approach[offset + 2] > 200 &&
            approach[offset + 1] > 105 &&
            approach[offset + 1] < 230 &&
            approach[offset] < 145
          )
            gold++;
        }
      assert.ok(gold > 400, "cabinet was dark before focus");
      for (const [t, expected] of i
        ? [
            [85, firstBite],
            [210, secondBite],
          ]
        : [
            [70, start],
            [150, firstBite],
            [1300, secondBite],
          ]) {
        checkCookie(readFileSync(dir + "/" + i + "-" + t), expected);
      }
    }),
  );
} finally {
  server.kill();
}
