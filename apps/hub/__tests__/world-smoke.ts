// Real Hub handlers with an ephemeral HTTPS listener and a loopback-only room.
// Run in apps/hub using node --import remix/node-tsx __tests__/world-smoke.ts PLAYER.
import { spawn, execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:https";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { once } from "node:events";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import type { HubContext } from "../src/context.ts";
import { handleComputerRequest } from "../src/routers/computer.tsx";

const dir = mkdtempSync(resolve("../../computer/target/hub-"));
const secret = randomBytes(32).toString("hex");
const hub = {
  env: { WORLD_LOCAL_SECRET: secret },
  auth: { readSession: async () => null },
} as unknown as HubContext;
const rooms: ReturnType<typeof spawn>[] = [];
let browser, server;
let origin: string;
declare global {
  interface Window {
    live: number;
    problem?: string;
    speech: number;
    bodies: number[][];
  }
}
try {
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-nodes",
      "-newkey",
      "rsa:2048",
      "-days",
      "1",
      "-subj",
      "/CN=world.harrhy.localhost",
      "-keyout",
      "key",
      "-out",
      "cert",
    ],
    { cwd: dir, stdio: "ignore" },
  );
  server = createServer(
    { key: readFileSync(dir + "/key"), cert: readFileSync(dir + "/cert") },
    async (req, res) => {
      try {
        const url = new URL(req.url!, origin);
        const request = new Request(url, {
          method: req.method,
          headers: req.headers as HeadersInit,
        });
        const result = await handleComputerRequest("world", {
          hub,
          url,
          request,
        });
        res.writeHead(result.status, Object.fromEntries(result.headers));
        res.end(new Uint8Array(await result.arrayBuffer()));
      } catch (e) {
        console.error(String(e));
        res.writeHead(500).end();
      }
    },
  );
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  origin =
    "https://world.harrhy.localhost:" +
    (server.address() as { port: number }).port;
  for (const map of ["workshop", "loft"]) {
    const key = map === "workshop" ? "WORLD_LOCAL_PORT" : "WORLD_LOFT_PORT";
    const room = spawn(
      resolve(process.argv[2]),
      ["serve", "--map", map, "--players", "2", "--quit-after", "3000"],
      {
        stdio: ["ignore", "pipe", "inherit"],
        cwd: resolve("../../computer"),
        env: {
          ...process.env,
          COMPUTER_PROJECT_DIR: resolve("../../games/world"),
          COMPUTER_ENGINE_DIR: resolve("../../computer/engine"),
          COMPUTER_DATA_DIR: dir,
          COMPUTER_ROOM_ID: map,
          COMPUTER_PUBLIC_ORIGIN: origin,
          COMPUTER_ROOM_SECRET: secret,
          COMPUTER_GUEST_SEATS: "2",
        },
      },
    );
    rooms.push(room);
    for await (const line of createInterface({ input: room.stdout })) {
      const m = line.match(/local session http:\/\/127\.0\.0\.1:(\d+)/);
      if (m) {
        hub.env[key] = m[1];
        break;
      }
    }
    assert(hub.env[key]);
  }
  browser = await chromium.launch({
    channel: "chrome",
    executablePath: process.env.COMPUTER_CHROME,
    args: [
      "--enable-unsafe-webgpu",
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
      "--mute-audio",
      "--host-resolver-rules=MAP world.harrhy.localhost 127.0.0.1",
    ],
  });
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  const range = await context.request.get(origin + "/play/game.pack", {
    headers: { Range: "bytes=0-3" },
  });
  assert.equal(range.status(), 206);
  assert.equal((await range.body()).length, 4);
  const errors: unknown[] = [];
  const pages = await Promise.all(
    [1, 2].map(async (i) => {
      const page = await context.newPage();
      page.on("response", (r) => {
        if (r.status() >= 400)
          errors.push([r.status(), new URL(r.url()).pathname]);
      });
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("websocket", () => errors.push("unexpected WebSocket"));
      await page.addInitScript(() => {
        window.live = 0;
        window.speech = 0;
        const start = AudioBufferSourceNode.prototype.start;
        AudioBufferSourceNode.prototype.start = function (...args) {
          if (
            this.buffer?.numberOfChannels === 1 &&
            this.buffer.getChannelData(0).some((x) => Math.abs(x) > 0.001)
          )
            window.speech++;
          return start.apply(this, args);
        };
        window.Worker = class extends Worker {
          constructor(...args: ConstructorParameters<typeof Worker>) {
            super(...args);
            this.addEventListener("message", ({ data }) => {
              const row = data.frame?.worldEvents?.find(
                (e: { eventId: number; target: number }) =>
                  e.eventId === 0x31534246 && !e.target,
              );
              if (row) {
                const view = new DataView(
                  row.data.buffer,
                  row.data.byteOffset,
                  row.data.byteLength,
                );
                window.bodies = [56, 96].map((at) =>
                  [-4, 0, 4, 8].map((k) =>
                    Number(view.getFloat32(at + k, true).toFixed(2)),
                  ),
                );
              }
              if (data.error || data.fault)
                window.problem = String(data.error || data.fault);
              if (
                !data.replaying &&
                data.frame?.worldEvents?.some(
                  (e: { eventId: number; target: number }) =>
                    e.eventId === 0x31534246 && !e.target,
                )
              )
                window.live++;
            });
          }
        };
      });
      const grant = page.waitForResponse((response) =>
        response.url().endsWith("/join/grant"),
      );
      await page.goto(origin);
      await page.getByText("Play as guest").click({ timeout: 6000 });
      await page
        .waitForFunction(() => window.live >= 10 || window.problem, null, {
          timeout: 18000,
        })
        .catch(() => {});
      const state = await page.evaluate(() => ({
        live: window.live,
        problem: window.problem,
      }));
      console.log("Visitor", i, state, errors);
      assert(state.live >= 10 && !state.problem);
      return { page, player: (await (await grant).json()).player as number };
    }),
  );
  await pages[1].page.getByText("Join voice").click({ timeout: 3000 });
  await pages[0].page.getByText("Mic off").click({ timeout: 3000 });
  await pages[1].page.waitForFunction(() => window.speech >= 3, null, {
    timeout: 5000,
  });
  console.log(
    "Non-silent mono packets scheduled by listener",
    await pages[1].page.evaluate(() => window.speech),
  );
  for (const room of ["loft", "workshop"]) {
    await Promise.all(
      pages.map(async ({ page, player }) => {
        const bodies = await page.evaluate(() => window.bodies);
        assert.equal(bodies.length, 2);
        const key = Math.cos(bodies[player - 1][0]) < 0 ? "s" : "w";
        await page.keyboard.down(key);
        try {
          await page.waitForURL("**/play/?room=" + room, { timeout: 9000 });
        } catch (error) {
          console.log(
            "Stopped",
            player,
            page.url(),
            errors,
            await page.evaluate(() => [
              window.problem,
              window.bodies,
              document.body.innerText.slice(0, 100),
            ]),
          );
          throw error;
        } finally {
          await page.keyboard.up(key);
        }
        await page.waitForFunction(
          () => window.live >= 8 || window.problem,
          null,
          { timeout: 14000 },
        );
        assert.equal(await page.evaluate(() => window.problem), undefined);
      }),
    );
    console.log("Both visitors arrived in", room);
  }
  assert.deepEqual(errors, []);
  assert.equal(pages.length, 2);
} finally {
  await browser?.close();
  await Promise.all(
    rooms.map(async (room) => {
      if (room.exitCode === null && room.signalCode === null) {
        const done = once(room, "exit");
        room.kill();
        await done;
      }
    }),
  );
  server?.closeAllConnections();
  server?.close();
  rmSync(dir, { recursive: true, force: true });
}
