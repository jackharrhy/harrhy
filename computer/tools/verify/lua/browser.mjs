import {
  checkCookie,
  checkSquares,
  probes,
  start,
  firstBite,
  secondBite,
} from "./cookie.mjs";
// Two isolated Chrome profiles. Read the actual published controls, never write them.
import { once } from "node:events";
import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { readFileSync, mkdtempSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";
const dir = mkdtempSync(resolve("target/arcade/web-"));
console.log(dir);
const server = spawn(
  resolve(process.argv[2] || "target/glass/native/player"),
  ["serve", "--map", "workshop", "--players", "3"],
  {
    stdio: ["ignore", "pipe", "inherit"],
    timeout: 120000,
    env: {
      ...process.env,
      COMPUTER_ENGINE_DIR: resolve("engine"),
      COMPUTER_DATA_DIR: dir + "/server",
      COMPUTER_PROJECT_DIR: resolve("target/arcade/game"),
      COMPUTER_ROOM_ID: "",
    },
  },
);
let browser;
const invitations = [];
async function join(i) {
  const page = await browser.newPage({
    viewport: { width: 1600, height: 900 },
  });
  page.on("pageerror", (e) =>
    console.error(e.name, e.message.split("https:")[0].slice(0, 180)),
  );
  await page.addInitScript(() => {
    window.audit = { draws: 0, errors: [] };
    window.Worker = class extends Worker {
      constructor(...args) {
        super(...args);
        const send = this.postMessage.bind(this);
        this.postMessage = (m, ...rest) => {
          if (m.power) this.cart = m.manifest?.cart_path;
          return send(m, ...rest);
        };
        this.addEventListener("message", ({ data }) => {
          if (data.fields && this.cart?.endsWith("/arcade.wasm"))
            window.audit.board = data.fields[4];
          if (data.projected) window.audit.draws++;
          if (data.frame?.displayFocus != null)
            window.audit.focus = data.frame.displayFocus > 0;
          if (data.error || data.fault)
            window.audit.errors.push(
              String(data.error || data.fault).slice(0, 80),
            );
        });
      }
    };
  });
  await page.goto(readFileSync(invitations[i], "utf8").trim());
  await page.waitForFunction(() => window.audit.draws > 5);
  await page.waitForFunction(() => window.audit.board !== undefined);
  await page.screenshot({ path: dir + "/cabinet-" + i + ".png" });
  await page.keyboard.press("e", { delay: 120 });
  await page.waitForFunction(
    () => window.audit.focus && window.audit.board !== undefined,
  );
  console.log(i, await page.evaluate(() => window.audit));
  return page;
}
async function check(page, n, file, timeout = 8000) {
  await page.waitForFunction((expected) => window.audit.board === expected, n, {
    timeout,
  });
  assert.deepEqual(await page.evaluate(() => window.audit.errors), []);
  const expected =
    n === 0
      ? start
      : n === 0xb6c0
        ? firstBite
        : n === 0x9000
          ? [...start.slice(0, 4), "****** "]
          : secondBite;
  // Acknowledging a field can precede presentation by several frames.
  for (let attempt = 0; ; attempt++) {
    const png = await page.screenshot({ path: dir + "/" + file + ".png" });
    const samples = await page.evaluate(
      async ({ image, points }) => {
        const bitmap = await createImageBitmap(
          new Blob([Uint8Array.fromBase64(image)], { type: "image/png" }),
        );
        const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext(
          "2d",
          { willReadFrequently: true },
        );
        ctx.drawImage(bitmap, 0, 0);
        bitmap.close();
        return points.map(([x, y]) =>
          Array.from(ctx.getImageData(x, y, 1, 1).data),
        );
      },
      { image: png.toString("base64"), points: probes },
    );
    try {
      checkSquares(samples, expected);
      return;
    } catch (error) {
      if (attempt >= 10) throw error;
    }
  }
}
try {
  for await (const line of createInterface({ input: server.stdout })) {
    const file = line.match(/--join "([^"]+)"/)?.[1];
    if (file) invitations.push(file);
    if (invitations.length === 3) break;
  }
  assert.equal(invitations.length, 3);
  browser = await chromium.launch({
    headless: true,
    channel: "chrome",
    args: ["--enable-unsafe-webgpu"],
  });
  let a, b;
  if (process.argv.includes("--mixed")) {
    b = await join(1);
    await check(b, 0, "initial-peer");
    const first = spawn(
      resolve(process.argv[2]),
      [
        "play",
        "--join",
        invitations[0],
        "--headless",
        "--resolution",
        "1600x900",
        "--quit-after",
        "415",
        "--key-at",
        "35=8,1",
        "--key-at",
        "38=8,0",
        "--cursor-at",
        "115=1124,483",
        "--button-at",
        "125=1,1",
        "--button-at",
        "128=0,2",
        "--capture-at",
        "365=" + dir + "/native",
      ],
      {
        timeout: 60000,
        stdio: ["ignore", "ignore", "inherit"],
        env: {
          ...process.env,
          COMPUTER_ENGINE_DIR: resolve("engine"),
          COMPUTER_PROJECT_DIR: resolve("target/arcade/game"),
          COMPUTER_DATA_DIR: dir + "/native-profile",
          COMPUTER_ROOM_ID: "",
        },
      },
    );
    const closed = once(first, "close");
    await check(b, 0xb6c0, "native-move", 35000);
    await b.mouse.click(927, 607, { delay: 120 });
    await check(b, 0x5ac0, "browser-move");
    const [status] = await closed;
    assert.equal(status, 0);
    const pixels = readFileSync(dir + "/native");
    checkCookie(pixels, secondBite);
  } else {
    a = await join(0);
    await check(a, 0, "start");
    await a.mouse.click(1124, 483, { delay: 120 });
    await check(a, 0xb6c0, "first");
    b = await join(1);
    await check(b, 0xb6c0, "late");
    if (a) await a.close();
    await b.mouse.click(927, 607, { delay: 120 });
    await check(b, 0x5ac0, "second");
  }
  const c = await join(2);
  await check(c, 0x5ac0, "restored");
  // Probe the upper left and the lower left after reattaching. This also
  // detects a vertically inverted output or input mapped into a pane title.
  await c.mouse.click(730, 235, { delay: 120 });
  await check(c, 0x15ac0, "poison");
  await c.mouse.click(405, 733, { delay: 120 });
  await check(c, 0, "restart");
  await c.mouse.click(1318, 729, { delay: 120 });
  await check(c, 0x9000, "last-square");
  console.log(
    "Chrome accepted both bites, late join, poison, restart and bottom-right bite",
  );
} finally {
  if (browser) {
    for (const context of browser.contexts())
      for (const page of context.pages()) {
        console.log(await page.evaluate(() => window.audit));
        await page.screenshot({ path: dir + "/last.png" }).catch(() => {});
      }
    await browser.close();
  }
  server.kill();
}
