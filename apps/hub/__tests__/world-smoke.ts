// Real Hub handlers with an ephemeral HTTPS listener and a loopback-only room.
// Run in apps/hub using node --import remix/node-tsx __tests__/world-smoke.ts PLAYER.
import { spawn, execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:https";
import { dirname, resolve } from "node:path";
import { createInterface } from "node:readline";
import { once } from "node:events";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { DatabaseSync } from "node:sqlite";
import { createNodeSqlStorage } from "@harrhy/orbit";
import { createHubContext } from "../src/context.ts";
import type { HubEnv } from "../src/env.ts";
import { worldMembershipStore } from "../src/orbs/world-membership.ts";
import { HUB_APPS } from "../src/routers/app-registry.tsx";

const dir = mkdtempSync(resolve("../../computer/target/hub-"));
const secret = randomBytes(32).toString("hex");
// Exercise both Hub apps with normal password login and host-only cookies.
// Substitute only the local PDS accounts and Durable Object storage.
const db = new DatabaseSync(dir + "/membership.sqlite");
const kv = new Map<string, string>();
const accounts = { owner: "did:plc:owner", artist: "did:plc:artist" };
const access = worldMembershipStore(createNodeSqlStorage(db), {
  WORLD_WORKSHOP_OWNER_DID: accounts.owner,
});
const store = {
  worldMembership: access,
  kvGet: (key: string) => kv.get(key) ?? null,
  kvPut: (key: string, value: string) => kv.set(key, value),
  kvDel: (key: string) => kv.delete(key),
  async devPdsSession(handle: string, password: string) {
    const did = accounts[handle.split(".")[0] as keyof typeof accounts];
    if (!did || password !== secret)
      return { ok: false, error: "Invalid test login" };
    return {
      ok: true,
      session: {
        did,
        handle,
        accessJwt: "local",
        refreshJwt: "local",
        pdsUrl: "https://pds.harrhy.localhost",
        isLocal: true,
      },
    };
  },
};
const env = {
  WORLD_QUIC_HOST: "127.0.0.1",
  WORLD_LOCAL_SECRET: secret,
  ORBIT_SESSION_SECRET: secret,
  ORBIT_DEV_LOCAL_PDS: "1",
  ORBIT_HANDLE_DOMAIN: "harrhy.localhost",
  AUTH_STORE: { getByName: () => store },
} as unknown as HubEnv;
const rooms: ReturnType<typeof spawn>[] = [];
let browser, server;
let origin: string;
declare global {
  interface Window {
    live: number;
    revision: number;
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
        const url = new URL(req.url!, "https://" + req.headers.host);
        const body: Buffer[] = [];
        for await (const chunk of req) body.push(chunk);
        const request = new Request(url, {
          method: req.method,
          body: body.length ? Buffer.concat(body) : undefined,
          headers: req.headers as HeadersInit,
        });
        const app = url.hostname === "auth.harrhy.localhost" ? "auth" : "world";
        const result = await HUB_APPS[app].handle({
          hub: createHubContext(env),
          log: { set() {} },
          url,
          request,
        });
        res.writeHead(result.status, {
          ...Object.fromEntries(result.headers),
          "set-cookie": result.headers.getSetCookie(),
        });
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
  cpSync(resolve("../../games/world"), dir + "/project", { recursive: true });
  const mapFile = dir + "/project/data/maps/workshop/map.fmap";
  const original = readFileSync(mapFile, "utf8");
  let workshopCertificate = "";
  for (const map of ["workshop", "loft"]) {
    const key = map === "workshop" ? "WORLD_LOCAL_PORT" : "WORLD_LOFT_PORT";
    const room = spawn(
      resolve(process.argv[2]),
      ["serve", "--map", map, "--players", "3", "--quit-after", "9000"],
      {
        stdio: ["ignore", "pipe", "inherit"],
        cwd: resolve("../../computer"),
        env: {
          ...process.env,
          COMPUTER_PROJECT_DIR: dir + "/project",
          COMPUTER_ENGINE_DIR: resolve("../../computer/engine"),
          COMPUTER_DATA_DIR: dir,
          COMPUTER_ROOM_ID: map,
          COMPUTER_PUBLIC_ORIGIN: origin,
          COMPUTER_ROOM_SECRET: secret,
          COMPUTER_GUEST_SEATS: "3",
        },
      },
    );
    rooms.push(room);
    for await (const line of createInterface({ input: room.stdout })) {
      const m = line.match(/local session http:\/\/127\.0\.0\.1:(\d+)/);
      if (m) env[key] = m[1];
      const invitation = line.match(/--join "([^"]+)"/)?.[1];
      if (invitation) {
        if (map === "workshop")
          workshopCertificate = resolve(dirname(invitation), "room.crt");
        break;
      }
    }
    assert(env[key]);
  }
  browser = await chromium.launch({
    channel: "chrome",
    executablePath: process.env.COMPUTER_CHROME,
    args: [
      "--enable-unsafe-webgpu",
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
      "--mute-audio",
      "--host-resolver-rules=MAP *.harrhy.localhost 127.0.0.1",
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
                window.revision = view.getUint32(20, true);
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
        // Clear the barrel before crossing the rotunda to the Loft jamb.
        if (room === "loft") {
          await page.keyboard.down("w");
          try {
            await page.waitForFunction(
              (seat) => window.bodies[seat - 1][3] < 3,
              player,
              { timeout: 15000 },
            );
          } finally {
            await page.keyboard.up("w");
          }
          await page.keyboard.down("a");
          try {
            await page.waitForFunction(
              (seat) => window.bodies[seat - 1][1] <= -3.9,
              player,
              { timeout: 6000 },
            );
          } finally {
            await page.keyboard.up("a");
          }
        }
        const [yaw, x, , z] = await page.evaluate(
          (seat) => window.bodies[seat - 1],
          player,
        );
        const dx = (room === "loft" ? -4.65 : 0) - x;
        const dz = (room === "loft" ? -4.35 : -4.4) - z;
        const forward = -dx * Math.sin(yaw) - dz * Math.cos(yaw);
        const right = dx * Math.cos(yaw) - dz * Math.sin(yaw);
        const key =
          Math.abs(right) > Math.abs(forward)
            ? right > 0
              ? "d"
              : "a"
            : forward > 0
              ? "w"
              : "s";
        await page.keyboard.down(key);
        try {
          await page.waitForURL("**/play/?room=" + room, {
            waitUntil: "commit",
            timeout: 16000,
          });
        } catch (error) {
          console.log(
            "Stopped",
            player,
            page.url(),
            errors,
            await page
              .evaluate(() => [
                window.problem,
                window.bodies,
                document.body.innerText.slice(0, 100),
              ])
              .catch(() => "navigating"),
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
  const owner = await browser.newPage({ ignoreHTTPSErrors: true });
  const artist = pages[0].page;
  const button = (page: typeof owner, name: string) =>
    page.getByRole("button", { name, exact: true }).click({ timeout: 4000 });
  async function login(page: typeof owner, username: string) {
    await page.goto(origin);
    await page.getByText("Sign in to Harrhy").click({ timeout: 4000 });
    await page
      .locator('input[name="username"]:visible')
      .fill(username, { timeout: 4000 });
    await page.locator('input[name="password"]:visible').fill(secret);
    await page.locator('input[name="password"]:visible').press("Enter");
    await page
      .getByText("Signed in as", { exact: false })
      .waitFor({ timeout: 6000 });
    assert(
      (await page.context().cookies(origin)).some(
        (c) => c.httpOnly && c.secure && c.name === "__Host-harrhy_session",
      ),
    );
  }
  await login(artist, "artist");
  await button(artist, "Request to edit");
  await login(owner, "owner");
  await owner
    .locator("form")
    .filter({ has: owner.locator('input[value="did:plc:artist"]') })
    .getByRole("button", { name: "Invite to edit" })
    .click({ timeout: 4000 });
  await artist.reload();
  await button(artist, "Accept invitation");
  const grant = artist.waitForResponse((r) => r.url().endsWith("/join/grant"));
  await artist.getByText("Edit workshop").click({ timeout: 4000 });
  const signed = await grant;
  assert.equal((await signed.json()).guest, false);
  await artist.waitForFunction(() => window.live >= 10, null, {
    timeout: 10000,
  });
  // A third participant joins through the same Hub as the two browsers.
  // Use a clean cookie jar. Sharing the artist's context would grant edits.
  const anonymous = await browser.newContext({ ignoreHTTPSErrors: true });
  const headers = signed.request().headers();
  const res = await anonymous.request.post(origin + "/join/grant", {
    headers: {
      Origin: origin,
      "X-Room": "workshop",
      "X-Build": headers["x-build"],
      "X-Protocol": headers["x-protocol"],
      "X-Travel": "join",
    },
  });
  assert.equal(res.status(), 200);
  const { guest, host, port, player, ticket, certificate } = await res.json();
  assert.equal(guest, true);
  assert.equal(host, env.WORLD_QUIC_HOST);
  assert.equal(port, Number(env.WORLD_LOCAL_PORT));
  cpSync(workshopCertificate, dir + "/room.crt");
  const invite = dir + "/visitor.invite";
  writeFileSync(
    invite,
    `https://${host}:${port}/room#join=${player}.${ticket}.${certificate}`,
    {
      mode: 0o600,
    },
  );
  const observer = spawn(
    resolve(process.argv[2]),
    [
      "play",
      "--join",
      invite,
      "--headless",
      "--resolution",
      "640x400",
      "--capture-at",
      "420=" + dir + "/edited.bgra",
      "--quit-after",
      "1500",
    ],
    {
      cwd: resolve("../../computer"),
      stdio: ["ignore", "pipe", "inherit"],
      env: {
        ...process.env,
        COMPUTER_PROJECT_DIR: dir + "/project",
        COMPUTER_ENGINE_DIR: resolve("../../computer/engine"),
        COMPUTER_DATA_DIR: dir + "/observer",
      },
    },
  );
  rooms.push(observer);
  let receipt = "";
  observer.stdout.on("data", (chunk) => {
    receipt += chunk;
  });
  await artist.getByText(/3 here/).waitFor({ timeout: 10000 });
  // Presence starts at admission. Wait for the native journal to catch up
  // before issuing an edit that the visitor must see live.
  async function waitForNative(line: string) {
    const deadline = Date.now() + 20000;
    while (
      !receipt.includes(line) &&
      observer.exitCode === null &&
      Date.now() < deadline
    ) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert(receipt.includes(line), receipt);
  }
  await waitForNative("live at tick");
  const initialRevision = await artist.evaluate(() => window.revision);
  // Aim down at the continuous deck, clear of the wall-mounted display.
  await artist.mouse.move(540, 180);
  await artist.mouse.move(540, 510, { steps: 4 });
  await artist.keyboard.press("Shift+e");
  await artist.keyboard.press("Shift+ArrowUp");
  await artist.waitForFunction(
    (revision) => window.revision > revision,
    initialRevision,
    { timeout: 12000 },
  );
  await artist.keyboard.press("Control+s");
  await artist.waitForFunction(
    (t) => window.live > t + 12,
    await artist.evaluate(() => window.live),
    { timeout: 4000 },
  );
  assert.notEqual(
    readFileSync(mapFile, "utf8") === original,
    true,
    "browser editor did not save a change",
  );
  console.log("Invited browser editor moved and saved a brush");
  const nextRenew = () =>
    artist.waitForResponse(
      (r) => r.request().headers()["x-travel"] === "renew",
      { timeout: 15000 },
    );
  assert.equal((await nextRenew()).status(), 204);
  const revision = await artist.evaluate(() => window.revision);
  assert(revision > initialRevision);
  await waitForNative("revision " + revision + " presence [1, 1, 1]");
  assert.equal(readFileSync(dir + "/edited.bgra").length, 640 * 400 * 4);
  console.log("Native visitor rendered the browser edit at revision", revision);
  await owner.reload();
  await button(owner, "Revoke access");
  const saved = readFileSync(mapFile, "utf8");
  await artist.keyboard.press("Shift+ArrowUp");
  await artist.keyboard.press("Control+s");
  await artist.getByText(/Visitor mode/).waitFor({ timeout: 5000 });
  await artist.keyboard.press("w");
  await artist.waitForFunction(
    (t) => window.live > t + 10,
    await artist.evaluate(() => window.live),
    { timeout: 4000 },
  );
  assert.equal(await artist.evaluate(() => window.problem), undefined);
  assert.equal(await artist.evaluate(() => window.revision), revision);
  await artist.getByText(/3 here/).waitFor({ timeout: 3000 });
  assert(
    readFileSync(mapFile, "utf8") === saved,
    "revoked editor changed the map",
  );
  console.log(
    "Two Harrhy logins, request, invitation, acceptance, live editor renewal and revocation passed",
  );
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
  db.close();
  rmSync(dir, { recursive: true, force: true });
}
