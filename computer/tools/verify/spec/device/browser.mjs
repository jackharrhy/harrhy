// Run alongside a packaged play/ directory. Never ask for microphone access.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import { resolve } from "node:path";
const { chromium } = await import("playwright-core").catch(
  () => import("./playwright-core/index.mjs"),
);
const adapter = readFileSync(
  resolve(process.argv[2] || "play", "audio-devices.js"),
);
const server = createServer((req, res) => {
  if (req.url === "/audio-devices.js") {
    res.setHeader("Content-Type", "application/javascript");
    res.end(adapter);
  } else {
    res.setHeader("Content-Type", "text/html");
    res.end("<!doctype html><title>Local output test</title>");
  }
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
let browser;
try {
  browser = await chromium.launch({
    channel: process.platform === "win32" ? "msedge" : "chrome",
    headless: process.platform !== "linux",
    args: ["--autoplay-policy=no-user-gesture-required"],
  });
  const page = await browser.newPage();
  await page.goto("http://127.0.0.1:" + server.address().port);
  const status = await page.evaluate(async () => {
    const { AudioDevices } = await import("/audio-devices.js");
    const ctx = new AudioContext();
    const devices = new AudioDevices(() => {});
    const silence = ctx.createConstantSource();
    silence.offset.value = 0;
    silence.connect(ctx.destination);
    silence.start();
    await ctx.resume();
    devices.attach(ctx);
    const t = ctx.currentTime;
    await new Promise((r) => setTimeout(r, 500));
    const report = devices.report();
    const view = new DataView(
      report.buffer,
      report.byteOffset,
      report.byteLength,
    );
    const result = {
      state: ctx.state,
      rate: ctx.sampleRate,
      reported: view.getUint32(4, true),
      frames: Math.round((ctx.currentTime - t) * ctx.sampleRate),
      browser: !!(view.getUint32(44, true) & 8),
      reportBytes: report.length,
    };
    devices.close();
    silence.stop();
    await ctx.close();
    return result;
  });
  console.log(browser.version(), status);
  assert.equal(status.rate, status.reported);
  assert.equal(status.state, "running");
  assert(status.browser && status.frames > 0 && status.reportBytes >= 48);
} finally {
  await browser?.close();
  server.close();
}
