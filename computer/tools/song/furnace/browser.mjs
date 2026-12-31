// Exercise the three-chip fixture in the real Stitch canvas at a fixed viewport.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { resolve } from "node:path";
import { chromium } from "../../../hosts/web/node_modules/playwright-core/index.mjs";
import { serve } from "../../../hosts/web/scripts/serve.ts";
import { measureOutput } from "../../verify/rack/output-meter.mjs";
const project = resolve(process.argv[2]);
const server = createServer(serve(resolve(project, "play"))).listen(
  0,
  "127.0.0.1",
);
await once(server, "listening");
const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: [
    "--enable-unsafe-webgpu",
    "--autoplay-policy=no-user-gesture-required",
  ],
});
try {
  const page = await browser.newPage({
    viewport: { width: 1740, height: 970 },
    deviceScaleFactor: 1.5,
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (/fault:|DSP rejected/.test(m.text())) errors.push(m.text());
  });
  await page.addInitScript(measureOutput);
  await page.goto(
    "http://127.0.0.1:" +
      server.address().port +
      "/?profile=verify#canvas=song",
  );
  const click = (x, y) => page.mouse.click(x, y, { delay: 120 });
  const capture = async (name, links = 11) => {
    await page.mouse.move(820, 882);
    await page.waitForFunction(
      (n) => window.__fbStitchDebug?.wires?.length === n,
      links,
      { timeout: 8000 },
    );
    await page.waitForTimeout(700);
    const state = await page.evaluate(() => ({
      level: window.level?.(),
      pins: window.__fbStitchDebug.wires
        .filter((w) => w.srcPort === 0)
        .map((w) => w.srcPin)
        .toSorted((a, b) => a - b),
    }));
    assert.deepEqual(state.pins, links === 11 ? [11, 27, 43] : [11, 43]);
    if (name === "paused") assert.equal(state.level, 0);
    else if (name !== "start") assert.ok(state.level > 0);
    console.log(name, state);
    await page.screenshot({ path: resolve(project, name + ".png") });
  };
  await capture("start");
  await click(261, 586);
  await page.waitForFunction(() => window.level?.() > 0.001, null, {
    timeout: 5000,
  });
  await capture("live");
  await click(1374, 426);
  await capture("fold");
  await click(1374, 426);
  await click(521, 558);
  await capture("muted");
  await click(521, 558);
  await page.mouse.move(388, 500);
  await page.waitForTimeout(420);
  await click(388, 500);
  await capture("unplug", 10);
  await page.mouse.move(330, 504);
  await page.mouse.down();
  await page.mouse.move(424, 500, { steps: 12 });
  await page.waitForTimeout(130);
  await page.mouse.up();
  await capture("rewired");
  await click(261, 586);
  await capture("paused");
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  server.close();
}
