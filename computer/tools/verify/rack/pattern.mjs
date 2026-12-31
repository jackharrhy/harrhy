// Give this the standalone Ensemble play directory and a local diagnostic
// .fur from tools/song/furnace/levels.mjs. The check only uses a loopback tab.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync, realpathSync } from "node:fs";
import { chromium } from "../../../hosts/web/node_modules/playwright-core/index.mjs";
import { serve } from "../../../hosts/web/scripts/serve.ts";
import { measureOutput } from "./output-meter.mjs";

const [root, moduleFile, bank = "shared/song/fixture.fsng"] =
  process.argv.slice(2);
const http = createServer(serve(realpathSync(root)));
let bitmapRequests = 0;
http.on("request", (req) => {
  if (req.url === "/system.pack") bitmapRequests++;
});
const browser = await chromium.launch({
  executablePath: process.env.COMPUTER_CHROME,
  channel: process.env.COMPUTER_CHROME ? undefined : "chrome",
  headless: true,
  args: [
    "--enable-unsafe-webgpu",
    "--autoplay-policy=no-user-gesture-required",
  ],
});
try {
  await new Promise((resolve) => http.listen(0, "127.0.0.1", resolve));
  const page = await browser.newPage({
    viewport: { width: 1920, height: 1080 },
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(measureOutput);
  await page.addInitScript(() => {
    window.changes = [];
    window.geometry = { published: 0, written: 0 };
    const write = GPUQueue.prototype.writeBuffer;
    GPUQueue.prototype.writeBuffer = function (buffer, offset, data, ...rest) {
      if (buffer.label === "Slug immutable")
        window.geometry.written += data.byteLength;
      return write.call(this, buffer, offset, data, ...rest);
    };
    window.Worker = class extends Worker {
      constructor(...args) {
        super(...args);
        this.addEventListener("message", ({ data }) => {
          for (const bytes of data.frame?.slug?.fixed ?? [])
            window.geometry.published += bytes.byteLength;
          if (!(data.controls?.[0] & 0x80000000) || !data.checkpoint) return;
          const b = new Uint8Array(data.checkpoint).slice(72);
          const sampled = String.fromCharCode(...b.subarray(0, 4)) === "FBS1";
          if (sampled) window.bank = Array.from(b);
          const text = new TextDecoder().decode(
            sampled ? b.subarray(20, 36) : b.subarray(12, 48),
          );
          window.changes.push([
            text.split("\0")[0],
            data.controls[4],
            b.length,
          ]);
        });
      }
    };
  });
  await page.goto(
    "http://127.0.0.1:" + http.address().port + "/#canvas=ensemble",
  );
  await page.waitForFunction(() => window.changes.length > 0);
  await page.waitForTimeout(1200);
  // A closer view should redraw the panel, keeping its lease, controls and
  // logical dimensions. The click below also checks the inverse transform.
  const panel = () =>
    page.evaluate(() => {
      const s = window.__fbStitchDebug.slots.find(
        (slot) => slot.appId === "pattern",
      );
      return [s.handle, s.epoch, s.w, s.h, s.texW, s.texH];
    });
  const start = await panel();
  assert.equal(
    bitmapRequests,
    0,
    "Ensemble fetched Unicode fallback on startup",
  );
  const geometry = await page.evaluate(() => window.geometry);
  console.log("Ensemble immutable geometry", geometry);
  assert(
    geometry.written > 0 && geometry.written < geometry.published,
    "matching Slug buffers were not reused",
  );
  assert.equal(
    await page.evaluate(
      () =>
        performance
          .getEntriesByType("resource")
          .filter((r) => r.name.endsWith("/system.fgs1")).length,
    ),
    1,
  );
  await page.mouse.move(322, 505);
  await page.keyboard.down("Control");
  for (const direction of [-1, 1]) {
    await page.mouse.wheel(0, 300 * direction);
    await page.waitForFunction(
      ([width, height, closer]) => {
        const s = window.__fbStitchDebug.slots.find(
          (slot) => slot.appId === "pattern",
        );
        return closer
          ? s.texW > width && s.texH > height
          : s.texW === width && s.texH === height;
      },
      [start[4], start[5], direction < 0],
    );
    assert.deepEqual((await panel()).slice(0, 4), start.slice(0, 4));
  }
  await page.keyboard.up("Control");
  const click = (x, y) => page.mouse.click(x, y, { delay: 110 });
  await click(322, 505);
  await page.waitForFunction(() => window.changes.at(-1)?.[0] === "Untitled");
  const cdp = await page.context().newCDPSession(page);
  const drop = async (file) => {
    for (const type of ["dragEnter", "dragOver", "drop"]) {
      await cdp.send("Input.dispatchDragEvent", {
        type,
        x: 600,
        y: 380,
        data: { files: [realpathSync(file)], items: [], dragOperationsMask: 1 },
      });
    }
  };
  await drop(moduleFile);
  await page.waitForFunction(() => window.changes.at(-1)?.[0] === "Pulse lab");
  await page.waitForFunction(() => window.level?.() > 0);
  const serial = () => page.evaluate(() => window.changes.at(-1)[1]);
  let state = await serial();
  for (const [tab, x, y] of [
    [278, 96, 330],
    [444, 96, 340],
    [110, 96, 332],
  ]) {
    await click(tab, 660);
    await page.waitForTimeout(350);
    assert.equal(await serial(), state, "View selection edited the document");
    await click(x, y);
    await page.waitForFunction(
      (last) => window.changes.at(-1)[1] > last,
      state,
    );
    state = await serial();
  }
  await drop(bank);
  await page.waitForFunction(() => window.bank?.length);
  const expected = readFileSync(bank);
  const current = async () =>
    Buffer.from(await page.evaluate(() => window.bank));
  assert.deepEqual(await current(), expected);
  await page.waitForTimeout(450);
  await page.waitForFunction(() => window.level?.() > 0);
  state = await serial();
  await click(220, 344);
  await page.waitForFunction((last) => window.changes.at(-1)[1] > last, state);
  const first = expected.readUInt32LE(52);
  expected[first + 4] = (expected[first + 4] + 1) % 123;
  assert.deepEqual(await current(), expected);
  if (process.env.COMPUTER_PATTERN_CAPTURE)
    await page.screenshot({ path: process.env.COMPUTER_PATTERN_CAPTURE });
  console.log(
    "Edited one pitch and preserved every other byte of the sampled bank",
    expected.length,
  );
  assert.deepEqual(errors, []);
  console.log(
    "Created a pattern, imported a module and edited all three views with live output",
  );
} finally {
  await browser.close();
  http.close();
}
