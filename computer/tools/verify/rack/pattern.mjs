// Give this the standalone Ensemble play directory and a local diagnostic
// .fur from tools/song/furnace/levels.mjs. The check only uses a loopback tab.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { realpathSync } from "node:fs";
import { chromium } from "../../../hosts/web/node_modules/playwright-core/index.mjs";
import { serve } from "../../../hosts/web/scripts/serve.ts";
import { measureOutput } from "./output-meter.mjs";

const [root, file] = process.argv.slice(2);
const http = createServer(serve(realpathSync(root)));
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
    window.Worker = class extends Worker {
      constructor(...args) {
        super(...args);
        this.addEventListener("message", ({ data }) => {
          if (!(data.controls?.[0] & 0x80000000) || !data.checkpoint) return;
          const b = new Uint8Array(data.checkpoint).slice(72);
          const text = new TextDecoder().decode(b.subarray(12, 48));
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
  const click = (x, y) => page.mouse.click(x, y, { delay: 110 });
  await click(322, 505);
  await page.waitForFunction(() => window.changes.at(-1)?.[0] === "Untitled");
  const cdp = await page.context().newCDPSession(page);
  for (const type of ["dragEnter", "dragOver", "drop"]) {
    await cdp.send("Input.dispatchDragEvent", {
      type,
      x: 600,
      y: 380,
      data: { files: [realpathSync(file)], items: [], dragOperationsMask: 1 },
    });
  }
  await page.waitForFunction(() => window.changes.at(-1)?.[0] === "Pulse lab");
  await page.waitForFunction(() => window.level?.() > 0);
  const serial = () => page.evaluate(() => window.changes.at(-1)[1]);
  let state = await serial();
  for (const [tab, x, y] of [
    [316, 105, 300],
    [495, 112, 313],
    [132, 111, 309],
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
  assert.deepEqual(errors, []);
  console.log(
    "Created a pattern, imported a module and edited all three views with live output",
  );
} finally {
  await browser.close();
  http.close();
}
