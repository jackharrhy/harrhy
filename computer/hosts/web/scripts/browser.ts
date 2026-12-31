// Check the actual HTML entry and worker graph in both Vite and a static export.
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { createServer as http } from "node:http";
import { mkdirSync } from "node:fs";
import { once } from "node:events";
import { resolve } from "node:path";
import { serve } from "./serve.ts";
import assert from "node:assert/strict";

const bundle = process.env.COMPUTER_WEB_BUNDLE;
if (!bundle)
  throw Error("Set COMPUTER_WEB_BUNDLE to the exported play directory");
const captures = process.env.COMPUTER_WEB_CAPTURES;
if (captures) mkdirSync(captures, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.COMPUTER_CHROME,
  channel: "chrome",
  headless: true,
});
try {
  for (const mode of ["export", "dev"]) {
    const dev =
      mode === "dev"
        ? await createServer({
            server: { host: "127.0.0.1", port: 0 },
            logLevel: "error",
          })
        : null;
    const server: import("node:net").Server =
      dev?.httpServer ?? http(serve(resolve(bundle)));
    try {
      if (dev) await dev.listen();
      else {
        server.listen(0, "127.0.0.1");
        await once(server, "listening");
      }
      const addr: ReturnType<typeof server.address> = server.address();
      assert(addr && typeof addr === "object");
      const page = await browser.newPage({
        viewport: { width: 800, height: 500 },
      });
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("console", (msg) => {
        if (msg.type() === "error" && !msg.text().includes("404"))
          errors.push(msg.text());
      });
      page.on("response", (res) => {
        if (res.status() >= 400 && !res.url().endsWith("favicon.ico"))
          errors.push(res.url() + " " + res.status());
      });
      await page.addInitScript(() => {
        const old = GPUCanvasContext.prototype.getCurrentTexture;
        GPUCanvasContext.prototype.getCurrentTexture = function () {
          document.body.dataset.frames = String(
            Number(document.body.dataset.frames ?? 0) + 1,
          );
          return old.call(this);
        };
      });
      const ready = page.waitForEvent("console", {
        predicate: (msg) =>
          msg.text().includes("Computer ready:") ||
          msg.text().includes("Computer fault:"),
        timeout: 20000,
      });
      await page.goto("http://127.0.0.1:" + addr.port + "/");
      try {
        const boot = await ready;
        assert.match(boot.text(), /ready:/);
        const first = await page.evaluate(() =>
          Number(document.body.dataset.frames ?? 0),
        );
        await page.waitForFunction(
          (start) => Number(document.body.dataset.frames) > start + 2,
          first,
          {
            timeout: 10000,
          },
        );
        await page.evaluate(async (isDev) => {
          const path = (id: string) =>
            isDev ? "src/" + id + ".ts" : id + ".js";
          const audio = new OfflineAudioContext(2, 128, 48000);
          await audio.audioWorklet.addModule(path("audio-worklet"));
          const sink = new AudioWorkletNode(audio, "fb-host-audio-sink", {
            numberOfInputs: 0,
            outputChannelCount: [2],
          });
          sink.connect(audio.destination);
          await audio.startRendering();
          const module = await WebAssembly.compile(
            await (await fetch("fields.wasm")).arrayBuffer(),
          );
          const worker = new Worker(path("fields"), { type: "module" });
          try {
            await new Promise<void>((done, reject) => {
              const timer = setTimeout(
                () => reject(Error("Field worker timeout")),
                5000,
              );
              worker.addEventListener("message", ({ data }) => {
                clearTimeout(timer);
                if (!data.code?.length)
                  reject(Error(data.error ?? "No material program"));
                else done();
              });
              worker.addEventListener("error", (e) => reject(Error(e.message)));
              worker.postMessage({
                module,
                target: 1,
                rows: [0, 1, 2].map(() => new Uint8Array()),
              });
            });
          } finally {
            worker.terminate();
          }
        }, mode === "dev");
        if (captures)
          await page.screenshot({ path: resolve(captures, mode + ".png") });
        await page.goto("http://127.0.0.1:" + addr.port + "/displays.html");
        await page.waitForFunction(
          () =>
            ["Live", "Stopped"].includes(
              document.querySelector("#state")!.textContent!,
            ),
          undefined,
          { timeout: 12000 },
        );
        assert.equal(await page.locator("#fault").textContent(), "");
        await page.click("#pause");
        await page.waitForFunction(
          () => document.querySelector("#state")!.textContent === "Held",
        );
        const panel = page.locator("canvas");
        for (const name of ["scope", "mixer", "mill", "tracker"]) {
          await page.click("#" + name);
          await page.waitForSelector("#" + name + "[aria-pressed=true]");
          const png = await panel.screenshot();
          // Backface culling can produce a clear frame even when all commands were accepted.
          const luminous = await page.evaluate(async (bytes) => {
            const bitmap = await createImageBitmap(
              new Blob([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))]),
            );
            const ctx = new OffscreenCanvas(
              bitmap.width,
              bitmap.height,
            ).getContext("2d")!;
            ctx.drawImage(bitmap, 0, 0);
            const data = ctx.getImageData(
              0,
              0,
              bitmap.width,
              bitmap.height,
            ).data;
            let count = 0;
            for (let i = 0; i < data.length; i += 4)
              if (data[i + 1] > 150 && data[i + 1] > data[i] + 40) count++;
            return count;
          }, png.toString("base64"));
          assert(luminous > 50, name + " emitted no lit pixels");
          if (captures)
            await page.screenshot({
              path: resolve(captures, mode + "-" + name + ".png"),
            });
        }
        const before = await panel.screenshot();
        const bounds = (await panel.boundingBox())!;
        await panel.click({
          position: {
            x: (bounds.width * 120) / 768,
            y: (bounds.height * 90) / 384,
          },
        });
        assert(
          !before.equals(await panel.screenshot()),
          "a held pad must toggle on click",
        );
        await page.selectOption("select", "3");
        assert.equal(await panel.getAttribute("width"), "2304");
        await page.click("#reset");
        await page.click("#pause");
        await page.waitForFunction(
          () => document.querySelector("#state")!.textContent === "Live",
        );
        assert.equal(await page.locator("#fault").textContent(), "");
        assert.deepEqual(errors, []);
        console.log(
          mode,
          boot.text(),
          "canvas, audio, fields and four interactive display studies passed",
        );
      } finally {
        if (errors.length) console.error(errors.slice(0, 6));
        await page.close();
      }
    } finally {
      if (dev) await dev.close();
      else {
        server.close();
      }
    }
  }
} finally {
  await browser.close();
}
