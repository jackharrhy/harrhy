// Observe the real AudioWorklet output before a muted device destination.
import { chromium } from "playwright-core";
import { createServer } from "node:http";
import { serve } from "../../../hosts/web/scripts/serve.ts";
import { resolve } from "node:path";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { once } from "node:events";
import { measureOutput } from "./output-meter.mjs";
import assert from "node:assert/strict";
const server = createServer(
  serve(resolve(process.argv[2] ?? "target/desktop/play")),
);
const pageReads = [];
server.on("request", (req) => {
  if (req.url === "/system.pack" && req.method === "GET")
    pageReads.push(req.headers.range);
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
mkdirSync("target/rack", { recursive: true });
let browser;
const load = (label) => readFileSync("carts/" + label, "utf8");

async function verify() {
  try {
    const channel = process.env.COMPUTER_BROWSER_CHANNEL || "chrome";
    browser = await chromium.launch({
      channel,
      headless: true,
      args: [
        "--use-fake-device-for-media-stream",
        "--use-fake-ui-for-media-stream",
      ],
    });
    console.log(channel, browser.version());
    const coreMidi = process.argv.includes("--core-midi");
    const page = await browser.newPage({
      viewport: { width: 1280, height: 800 },
      deviceScaleFactor: 2,
    });
    const logs = [];
    page.on("console", (m) => logs.push(m.text()));
    page.on("response", (r) => {
      if (r.status() >= 400) console.log(r.status(), r.url());
    });
    page.on("pageerror", (e) => console.log(e.message.slice(0, 160)));
    page.on("console", (m) => {
      if (
        ["error", "warning"].includes(m.type()) ||
        m.text().includes("DSP lanes")
      )
        console.log(m.text().slice(0, 180));
    });
    // Chrome gates even sysex:false behind this grant in a fresh test profile.
    if (coreMidi)
      await page.context().grantPermissions(["midi", "midi-sysex"], {
        origin: "http://127.0.0.1:" + server.address().port,
      });
    await page.addInitScript(measureOutput);
    await page.addInitScript((real) => {
      // Loop a fake input through the actual Web MIDI message handler.
      window.midiDevice = {};
      if (!real)
        Object.defineProperty(navigator, "requestMIDIAccess", {
          configurable: true,
          value: async () => ({
            inputs: new Map([["fixture", window.midiDevice]]),
          }),
        });
      const camera = navigator.mediaDevices.getUserMedia.bind(
        navigator.mediaDevices,
      );
      navigator.mediaDevices.getUserMedia = async (options) => {
        const stream = await camera(options);
        if (options.video) window.track = stream.getVideoTracks()[0];
        return stream;
      };
      const send = MessagePort.prototype.postMessage;
      MessagePort.prototype.postMessage = function (msg, ...args) {
        if (msg?.type === "chip" && window.observe) {
          window.chipPort = this;
          this.addEventListener("message", window.observe);
        }
        if (msg?.type === "patch" && msg.nodes?.length) window.patch = msg;
        if (msg?.type === "monitor" && window.raw) {
          msg.pressure = 0;
          msg.adaptive = false;
        }
        return send.call(this, msg, ...args);
      };
      const connect = AudioWorkletNode.prototype.connect;
      AudioWorkletNode.prototype.connect = function (dest, ...args) {
        if (!(dest instanceof GainNode))
          return connect.call(this, dest, ...args);
        window.trace = 0;
        window.audio = this.context;
        window.testOutput = this;
        window.observe = ({ data }) => {
          if (data.type === "done") {
            window.voices = data.voices;
            window.stats = data;
          }
          if (data.port === 2 && data.bytes?.byteLength === 4)
            window.lit = new Uint32Array(data.bytes.buffer)[0];
          if (
            data.bytes?.byteLength > 4 &&
            data.bytes.subarray(4).some(Boolean)
          )
            window.trace++;
        };
        this.port.addEventListener("message", window.observe);
        return connect.call(this, dest, ...args);
      };
    }, coreMidi);
    const devices = process.argv.includes("--devices")
      ? await import("./verify/devices.mjs")
      : null;
    if (devices) await page.addInitScript(devices.endpoints);
    const song = process.argv.includes("--song");
    const projection = process.argv.includes("--projection");
    const editor = process.argv.includes("--editor");
    const live = editor || process.argv.includes("--live");
    if (editor)
      await page.addInitScript(() => {
        // Observe the browser request without overwriting the user's clipboard.
        Object.defineProperty(navigator, "clipboard", {
          value: {
            writeText: async (text) => {
              window.copied = text;
            },
          },
        });
      });
    const playground = process.argv.includes("--playground");
    const prism = process.argv.includes("--prism");
    const vcv = process.argv.includes("--vcv");
    const serial = process.argv.includes("--serial");
    if (serial)
      await page.route("**/*", async (route) => {
        if (!route.request().isNavigationRequest()) return route.continue();
        const response = await route.fetch();
        const headers = response.headers();
        delete headers["cross-origin-embedder-policy"];
        delete headers["cross-origin-opener-policy"];
        await route.fulfill({ response, headers });
      });
    await page.goto(
      "http://127.0.0.1:" +
        server.address().port +
        "/?profile=verification#canvas=" +
        (projection
          ? "projection"
          : song
            ? "song"
            : vcv
              ? "vcv"
              : live
                ? "live"
                : playground
                  ? "playground"
                  : prism
                    ? "prism"
                    : "rack"),
    );
    assert.equal(await page.evaluate(() => crossOriginIsolated), !serial);
    const shot = async (name) =>
      page.screenshot({
        path: resolve(
          "target/rack/" + (serial ? "serial-" : "") + name + ".png",
        ),
      });
    const visualMode = (mode) =>
      page.waitForFunction(
        (audioMode) => {
          const n = window.patch?.nodes;
          return n?.length === 40 && n[20] === 2 && n[26] >>> 16 === audioMode;
        },
        mode,
        { timeout: 4000 },
      );
    try {
      if (process.argv.includes("--tracker")) {
        await page.waitForFunction(
          () => window.__fbStitchDebug?.wires.length === 3,
        );
        await page.mouse.click(544, 15, { delay: 90 });
        await page.waitForTimeout(650);
        await shot("tracker-routing");
        await page.mouse.click(137, 310, { delay: 90 });
        await page.mouse.click(101, 226, { delay: 90 });
        await page.mouse.click(1125, 572, { delay: 90 });
        await page.waitForTimeout(850);
        await shot("tracker-adapter");
        await page.mouse.click(780, 15, { delay: 90 });
        await page.waitForTimeout(500);
        await shot("tracker-fit");
        await page.mouse.move(1255, 483);
        await page.mouse.down();
        await page.mouse.move(169, 399, { steps: 22 });
        await page.mouse.up();
        const patched = () =>
          page.waitForFunction(
            () => {
              const graph = window.__fbStitchDebug;
              return (
                graph?.wires.length === 3 &&
                graph.wires.some(
                  (w) =>
                    graph.slots[w.srcPort]?.appId === "tracker_out" &&
                    graph.slots[w.dstPort]?.appId === "delay",
                ) &&
                !graph.wires.some(
                  (w) => graph.slots[w.srcPort]?.appId === "sweep",
                )
              );
            },
            null,
            { timeout: 9000 },
          );
        await patched();
        await page.waitForFunction(
          () => window.level?.() > 0.01 && window.trace > 0,
          null,
          { timeout: 6000 },
        );
        await shot("tracker-wired");
        await page.mouse.click(544, 15, { delay: 90 });
        await page.waitForTimeout(600);
        await shot("tracker-playing");
        const saved = await page.waitForFunction(
          () => {
            const key = Object.keys(localStorage).find((k) =>
              k.startsWith("computer/rack/"),
            );
            if (!key) return;
            const raw = localStorage.getItem(key);
            if (JSON.parse(raw).panels.some((p) => p.id === "tracker_out"))
              return raw;
          },
          null,
          { timeout: 8000 },
        );
        writeFileSync(
          "target/rack/tracker-profile.json",
          await saved.jsonValue(),
        );
        await page.reload();
        await patched();
        await page.waitForFunction(
          () => window.patch?.nodes.length === 50 && window.level?.() === 0,
          null,
          { timeout: 6000 },
        );
        await page.waitForTimeout(650);
        await shot("tracker-restored");
        assert.equal(await page.evaluate(() => window.level()), 0);
        console.log(
          "Tracker through Delay and Oscilloscope, Sweep disconnected, restored silent",
        );
        return;
      } else if (projection) {
        await page.waitForFunction(
          () => window.__fbStitchDebug?.wires.length === 10,
          null,
          { timeout: 12000 },
        );
        await page.waitForTimeout(1100);
        await page.mouse.click(69, 266);
        await page.waitForFunction(() => window.level?.() > 0.01, null, {
          timeout: 5500,
        });
        await shot("projection");
        // Grab the title off-centre. Only a correctly anchored card will
        // put the output within reach at the translated coordinates.
        const movePrism = async (x, y, dx, dy) => {
          await page.mouse.move(x, y);
          await page.mouse.down();
          await page.waitForTimeout(90);
          await page.mouse.move(x + dx, y + dy, { steps: 14 });
          await page.mouse.up();
          await page.waitForTimeout(200);
        };
        await movePrism(522, 96, 26, 20);
        // Pull Layer backwards, stopping short of Prism. Then put CRT
        // back. In both directions there must be exactly one assignment.
        for (const [id, y] of [
          ["prism", 234],
          ["crt", 386],
        ]) {
          await page.mouse.move(625, 659);
          await page.mouse.down();
          await page.mouse.move(id === "prism" ? 706 : 680, y, { steps: 15 });
          await page.waitForTimeout(150);
          if (id === "prism") await shot("projection-magnet");
          await page.mouse.up();
          await page.waitForFunction(
            (app) => {
              const { slots, wires } = window.__fbStitchDebug;
              const layer = wires.filter(
                (w) =>
                  slots[w.dstPort]?.appId === "composite" && w.dstSocket === 1,
              );
              return (
                wires.length === 10 &&
                layer.length === 1 &&
                slots[layer[0].srcPort]?.appId === app
              );
            },
            id,
            { timeout: 3500 },
          );
          if (id === "prism") await movePrism(548, 116, -26, -20);
        }
        for (const [index, name] of [
          "curved",
          "manhattan",
          "direct",
          "subway",
        ].entries()) {
          await page.mouse.click(911, 515, { button: "right" });
          await page.waitForTimeout(120);
          await page.mouse.click(979, 533 + (((index + 5) % 4) + 5) * 24);
          await page.waitForTimeout(200);
          await shot("projection-" + name);
        }
        assert.equal(
          await page.evaluate(() => window.track?.readyState),
          undefined,
        );
        await page.mouse.click(1035, 448);
        await page.mouse.click(1080, 15);
        await page.waitForTimeout(600);
        await shot("projection-solo");
        // Leave Solo, open Music beside the running carts, then fit both groups.
        const graph = () =>
          page.evaluate(() => {
            const { slots, wires } = window.__fbStitchDebug;
            return { apps: slots.map((s) => s.appId), wires };
          });
        const running = await graph();
        assert.equal(running.apps.length, 11);
        assert.equal(running.wires.length, 10);
        await page.mouse.click(1080, 15, { delay: 80 });
        await page.mouse.click(544, 15, { delay: 80 });
        await page.waitForFunction(
          () => {
            const key = Object.keys(localStorage).find((k) =>
              k.startsWith("computer/rack/"),
            );
            if (!key) return false;
            // The tracker score precedes the variable-length rack records and footer.
            const { layout } = JSON.parse(localStorage.getItem(key));
            if (layout.length < 16) return false;
            const bytes = new DataView(Uint8Array.from(layout).buffer);
            const scoreEnd =
              layout.length - 12 - bytes.getUint32(layout.length - 8, true);
            return (
              scoreEnd >= 4 &&
              bytes.getUint32(scoreEnd - 4, true) === 0x34435346
            ); // FSC4
          },
          null,
          { timeout: 6000 },
        );
        await page.mouse.click(780, 15, { delay: 80 });
        await page.waitForFunction(() => window.level?.() > 0.01, null, {
          timeout: 5500,
        });
        assert.deepEqual(await graph(), running);
        await shot("projection-tracker");
        // Run a material preview on the same canvas. The first field update
        // replaces the preview target with a texture under the same handle.
        await page.mouse.click(56, 13, { delay: 80 });
        await page.mouse.click(110, 104, { delay: 80 });
        await page.waitForFunction(
          () => window.__fbStitchDebug.slots.some((s) => s.appId === "finish"),
          null,
          { timeout: 6000 },
        );
        await page.waitForTimeout(1000);
        assert.equal((await graph()).apps.length, 12);
        assert.equal((await graph()).wires.length, 10);
        assert(
          !logs.some((line) => line.includes("Computer fault")),
          logs.slice(-4).join("\n"),
        );
        // Load a nested preset next to the live tracker, then fit all groups.
        await page.mouse.click(42, 48, { delay: 80 });
        await page.mouse.click(100, 112, { delay: 80 });
        await page.waitForTimeout(400);
        await shot("projection-finish");
        await page.mouse.click(780, 15, { delay: 80 });
        await page.waitForTimeout(400);
        await shot("projection-materials");
        // Display panes must not freeze the profile of
        // every other cart. Run both, then wait for the actual persisted graph.
        for (const [id, y] of [
          ["adder", 284],
          ["displays", 310],
        ]) {
          await page.mouse.click(56, 13, { delay: 80 });
          await page.mouse.click(110, y, { delay: 80 });
          await page.waitForFunction(
            (appId) =>
              window.__fbStitchDebug.slots.some((s) => s.appId === appId),
            id,
            { timeout: 6000 },
          );
        }
        // Switch the display bench to the sequencer and freeze its clock.
        await page.waitForTimeout(500);
        await page.keyboard.press("Digit3");
        await page.keyboard.press("Space");
        await page.mouse.click(780, 15, { delay: 80 });
        const saved = await page.waitForFunction(
          () => {
            const key = Object.keys(localStorage).find((k) =>
              k.startsWith("computer/rack/"),
            );
            if (!key) return;
            const raw = localStorage.getItem(key);
            const { panels } = JSON.parse(raw);
            const bench = panels.find((p) => p.id === "displays")?.state;
            if (
              panels.length === 14 &&
              bench?.at(-19) === 2 &&
              bench.at(-17) === 1
            )
              return raw;
          },
          null,
          { timeout: 6000 },
        );
        writeFileSync(
          "target/rack/projection-profile.json",
          await saved.jsonValue(),
        );
        const all = await graph();
        await page.reload();
        await page.waitForFunction(
          () =>
            window.__fbStitchDebug?.wires.length === 10 &&
            window.__fbStitchDebug.slots.length === 14,
          null,
          { timeout: 12000 },
        );
        assert.deepEqual((await graph()).apps, all.apps);
        await page.waitForTimeout(500);
        await shot("projection-restored");
        console.log(
          "Projection",
          await page.evaluate(() =>
            window.__fbStitchDebug.slots.map((s) => s.appId),
          ),
        );
        return;
      }
      if (live) {
        const connected = () =>
          page.waitForFunction(
            () => window.__fbStitchDebug?.wires.length === 6,
            null,
            { timeout: 8000 },
          );
        const patched = async (label, src) => {
          await page.waitForFunction(
            ({ label: deviceLabel, src: sourceText }) => {
              const key = Object.keys(localStorage).find((k) =>
                k.startsWith("computer/rack/"),
              );
              const panel =
                key &&
                JSON.parse(localStorage.getItem(key)).panels.find(
                  (p) => p.id === "editor",
                );
              if (!panel) return false;
              const bytes = new Uint8Array(panel.state),
                view = new DataView(bytes.buffer);
              const n = view.getUint32(72, true),
                k = view.getUint32(76 + n, true);
              return (
                new TextDecoder().decode(bytes.slice(80 + n, 80 + n + k)) ===
                  deviceLabel &&
                new TextDecoder().decode(bytes.slice(76, 76 + n)) === sourceText
              );
            },
            { label, src },
            { timeout: 4300 },
          );
          console.log("Verified editor source", label, src.length);
        };

        const orbit = "prism/orbit.mesh.bento",
          ridge = "prism/ridge.mesh.bento";
        const mosh = "datamosh/datamosh.mesh.bento",
          crt = "crt/crt.mesh.bento";
        const paste = async (source) => {
          await page.mouse.click(186, 540);
          await page.waitForFunction(
            () => window.__fbStitchDebug?.audioFocusPort === 4,
            null,
            { timeout: 2500 },
          );
          await page.keyboard.press("Control+a");
          await page.evaluate((scriptText) => {
            const clipboardData = new DataTransfer();
            clipboardData.setData("text/plain", scriptText);
            window.dispatchEvent(
              new ClipboardEvent("paste", { clipboardData, bubbles: true }),
            );
          }, source);
        };
        const plug = async (port, x, y) => {
          await page.mouse.move(560, 566);
          await page.mouse.down();
          await page.mouse.move(x, y, { steps: 20 });
          await page.waitForTimeout(120);
          await page.mouse.up();
          await page.waitForFunction(
            (portId) => {
              const cables = window.__fbStitchDebug?.wires.filter(
                (w) => w.srcPin === 7,
              );
              return cables?.length === 1 && cables[0].dstPort === portId;
            },
            port,
            { timeout: 3000 },
          );
          await connected();
        };
        const compiled = async (label, source) => {
          const msg = "Live Bento " + label.split("/").at(-1);
          const before = logs.length;
          await paste(source);
          await patched(label, source);
          for (let i = 0; i < 50 && !logs.slice(before).includes(msg); i++)
            await page.waitForTimeout(100);
          assert.ok(
            logs.slice(before).includes(msg),
            JSON.stringify(logs.slice(-6)),
          );
          const state = await page.evaluate(() =>
            localStorage.getItem(
              Object.keys(localStorage).find((k) =>
                k.startsWith("computer/rack/"),
              ),
            ),
          );
          writeFileSync(
            "target/rack/edited-" + label.split("/").at(-1) + ".json",
            state,
          );
        };
        await connected();
        await patched(orbit, load(orbit));
        await page.mouse.click(125, 407);
        if (editor) {
          const sample = "Lumière • 東京 • καλώς • 🛰️ • é";
          await paste(sample);
          await patched("", sample);
          await shot("unicode");
          assert.ok(
            pageReads.length,
            "Unicode sample never requested fallback rows",
          );
          assert.ok(
            pageReads.every((range) => range?.startsWith("bytes=")),
            "expected paged reads",
          );
          console.log("Unicode bitmap range requests", pageReads.length);
          await page.keyboard.press("Backspace");
          const stem = sample.slice(0, -2);
          await patched("", stem);
          await page.keyboard.press("Enter");
          await patched("", stem + "\n");
          await page.keyboard.press("Control+z");
          await patched("", stem);
          await page.keyboard.press("Control+z");
          await patched("", sample);
          await page.keyboard.press("Control+Shift+z");
          await patched("", stem);
          await page.keyboard.press("Control+a");
          await page.keyboard.press("Control+c");
          await page.waitForFunction((s) => window.copied === s, stem, {
            timeout: 3500,
          });
          await page.keyboard.press("Control+x");
          await patched("", "");
          await page.keyboard.press("Control+z");
          await patched("", stem);
          await paste("one\ntwo\nthree\n");
          await patched("", "one\ntwo\nthree\n");
          await page.mouse.click(374, 407);
          await page.keyboard.type("gg2dd", { delay: 65 });
          await patched("", "three\n");
          await page.keyboard.type("u");
          await patched("", "one\ntwo\nthree\n");
          await page.keyboard.press("Control+r");
          await patched("", "three\n");
          const safePaste = "ddx 中文 🧑‍🚀";
          await paste(safePaste);
          await patched("", safePaste);
          await page.keyboard.type("gg$x", { delay: 50 });
          await page.keyboard.press("Backspace");
          await patched("", "ddx 中文 ");
          await page.keyboard.type("u");
          await patched("", safePaste);
          await page.keyboard.type("gg2x", { delay: 50 });
          await patched("", "x 中文 🧑‍🚀");
          await page.keyboard.press("Control+r");
          await patched("", "x 中文 🧑‍🚀");
          console.log(
            "UTF-8, undo, redo, clipboard and counted Vim operators passed",
          );
          return;
        }
        await paste("scratch notes");
        await patched("", "scratch notes");
        await page.keyboard.press("Control+f");
        await page.keyboard.type("notes", { delay: 45 });
        await page.keyboard.press("Enter");
        await page.keyboard.type("text", { delay: 40 });
        await patched("", "scratch text");
        await page.mouse.click(125, 407);
        await patched(orbit, load(orbit));
        await page.mouse.click(374, 407);
        await page.keyboard.type("/bend", { delay: 55 });
        await page.waitForTimeout(140);
        await shot("editor-find");
        await page.keyboard.press("Enter");
        await page.keyboard.type("gg0x", { delay: 65 });
        await patched(orbit, load(orbit).slice(1));
        await page.waitForTimeout(600);
        await shot("editor-diagnostic");
        await page.keyboard.type("u");
        await patched(orbit, load(orbit));
        await page.mouse.click(374, 407);
        await compiled(orbit, load(orbit).replace("r-0.54", "r-0.32"));
        await shot("editor-orbit");
        await page.mouse.click(742, 233);
        await patched(ridge, load(ridge));
        const edited = load(ridge).replace("y*17.0", "y*7.0");
        await compiled(ridge, edited);
        await shot("editor-ridge-live");
        await plug(5, 642, 620);
        await patched(mosh, load(mosh));
        await compiled(mosh, load(mosh).replace("pixel.xyz*", "pixel.zyx*"));
        await shot("editor-mosh");
        await plug(6, 978, 620);
        await patched(crt, load(crt));
        await compiled(
          crt,
          load(crt).replace("phosphor*scan", "phosphor.zyx*scan"),
        );
        await shot("editor-crt");
        await plug(2, 641, 306);
        await patched(ridge, edited);
        const profile = await page.evaluate(() =>
          localStorage.getItem(
            Object.keys(localStorage).find((k) =>
              k.startsWith("computer/rack/"),
            ),
          ),
        );
        writeFileSync("target/rack/editor-profile.json", profile);
        const reloadIndex = logs.length;
        await page.reload();
        await connected();
        await patched(ridge, edited);
        await page.mouse.click(79, 326);
        await page.waitForFunction(() => window.level?.() > 0.01, null, {
          timeout: 5000,
        });
        await shot("editor-restored");
        assert.ok(
          logs.slice(reloadIndex).includes("Live Bento ridge.mesh.bento"),
        );
        console.log(logs.slice(-8));
      } else if (playground) {
        await page.waitForTimeout(3000);
        await shot("playground");
        const connected = () =>
          page.waitForFunction(
            () => window.__fbStitchDebug?.wires.length === 5,
            null,
            { timeout: 8000 },
          );
        await connected();
        await page.mouse.click(78, 419);
        await page.waitForFunction(() => window.level?.() > 0.01, null, {
          timeout: 6000,
        });
        await page.mouse.click(204, 598);
        await page.waitForTimeout(1800);
        await connected();
        await shot("camera");
        assert.equal(
          await page.evaluate(() => window.track?.readyState),
          "live",
        );
        await page.mouse.click(204, 598);
        await page.waitForFunction(() => window.track?.readyState === "ended");
        await page.waitForTimeout(1400);
        const state = await page.evaluate(() =>
          localStorage.getItem(
            Object.keys(localStorage).find((k) =>
              k.startsWith("computer/rack/"),
            ),
          ),
        );
        assert.equal(JSON.parse(state).panels.length, 7);
        writeFileSync("target/rack/playground-profile.json", state);
        await page.reload();
        await connected();
        await page.waitForTimeout(1000);
        assert.equal(await page.evaluate(() => !!window.track), false);
        await shot("restored-video");
        console.log("Five cables survived reload");
      } else if (prism) {
        await page.waitForFunction(
          () => window.__fbStitchDebug?.wires.length === 3,
          null,
          { timeout: 12000 },
        );
        await page.waitForTimeout(400);
        await page.mouse.click(84, 547);
        await page.waitForFunction(
          () => window.level?.() > 0.01 && window.trace > 0,
          null,
          { timeout: 6000 },
        );
        await shot("prism");
        const drop = async (text) =>
          page.evaluate((message) => {
            const dataTransfer = new DataTransfer();
            dataTransfer.items.add(new File([message], "orbit.mesh.bento"));
            document
              .querySelector("canvas")
              .dispatchEvent(
                new DragEvent("drop", { dataTransfer, bubbles: true }),
              );
          }, text);
        const source = readFileSync("carts/prism/orbit.mesh.bento", "utf8");
        await drop(source.replace("r-0.54", "r-0.32"));
        await page.waitForTimeout(1400);
        console.log(logs.slice(-5));
        assert.ok(logs.some((l) => l.includes("Live Bento")));
        await shot("prism-live");
        await drop("this is broken");
        await page.waitForTimeout(800);
        assert.ok(logs.some((l) => l.includes("Keeping last good shader")));
        const trace = await page.evaluate(() => window.trace);
        await page.mouse.click(834, 360);
        await visualMode(1);
        await page.mouse.move(810, 400);
        await page.mouse.down();
        await page.mouse.move(941, 492, { steps: 12 });
        await page.mouse.up();
        await page.waitForFunction(
          () => (window.patch.nodes[26] & 65535) !== (50 | (50 << 8)),
        );
        await page.waitForFunction(
          (n) => window.trace > n && window.level() > 0.01,
          trace,
          { timeout: 6000 },
        );
        await shot("prism-ridge");
        console.log(
          "Live stereo monitor and playback across Prism edits passed",
        );
      } else if (song) {
        await page.waitForFunction(
          () => window.__fbStitchDebug?.wires.length === 2,
          null,
          { timeout: 10000 },
        );
        await page.waitForTimeout(500);
        const active = () =>
          page.waitForFunction(
            () => window.level?.() > 0.0001 && window.trace > 0,
            null,
            { timeout: 6000 },
          );
        const quiet = () =>
          page.waitForFunction(() => window.level?.() < 1e-6, null, {
            timeout: 3000,
          });
        const control = (port, enabled) =>
          page.waitForFunction(
            ([portId, isEnabled]) => {
              const n = window.patch?.nodes;
              return (
                n?.length === 30 &&
                n[portId * 10] === portId &&
                !!(n[portId * 10 + 5] & 256) === isEnabled
              );
            },
            [port, enabled],
            { timeout: 4000 },
          );
        const play = async (on = true) => {
          await page.mouse.click(276, 553);
          await control(0, on);
        };
        await play();
        await active();
        await shot("song-playing");
        await play(false);
        await quiet();
        await play();
        await active();
        await page.mouse.click(1120, 533);
        await control(2, false);
        await quiet();
        await page.mouse.click(1120, 533);
        await control(2, true);
        await active();
        await page.mouse.click(99, 552);
        await control(0, false);
        await quiet();
        await shot("song-stopped");
        await play();
        await active();
        await page.waitForTimeout(2350);
        const saved = await page.evaluate(() =>
          localStorage.getItem(
            Object.keys(localStorage).find((k) =>
              k.startsWith("computer/rack/"),
            ),
          ),
        );
        assert.ok(saved);
        writeFileSync("target/rack/song-profile.json", saved);
        await page.reload();
        await page.waitForFunction(
          () => window.__fbStitchDebug?.wires.length === 2,
        );
        await page.waitForTimeout(500);
        await shot("song-restored");

        await page.mouse.click(600, 120);
        await control(0, false);
        await control(2, true);
        await quiet();
        await play();
        await active();
        console.log(
          "Song transport, scope, muted speaker, stop, restart and profile restore passed",
        );
      } else if (vcv) {
        await page.waitForFunction(
          () => window.__fbStitchDebug?.wires.length === 22,
          null,
          { timeout: 25000 },
        );
        await page.waitForTimeout(700);
        if (coreMidi)
          await (await import("./verify/devices.mjs")).coreMidi(page, shot);
        else if (devices) await devices.verify(page, shot);
        else if (process.argv.includes("--edit"))
          await (await import("./edit.mjs")).edit(page);
        else if (process.argv.includes("--matched")) {
          await page.keyboard.press("a");
          await page.waitForFunction(() => window.patch?.links.length === 88);
          const graph = await page.evaluate(() => ({
            nodes: Array.from(window.patch.nodes),
            links: Array.from(window.patch.links),
          }));
          await page.close();
          await (await import("./matched.mjs")).matched(browser, graph);
        } else if (process.argv.includes("--limits"))
          await (await import("./limits.mjs")).sweep(page);
        else {
          await shot("vcv-idle");
          for (const key of ["a", "d", "g"]) await page.keyboard.down(key);
          await page.waitForFunction(
            () => window.level?.() > 0.001 && window.trace > 0,
            null,
            { timeout: 6000 },
          );
          await page.waitForTimeout(750);
          console.log(
            "Rack starter",
            await page.evaluate(() => [
              window.level(),
              window.trace,
              window.__fbStitchDebug.wires,
            ]),
          );
          console.log(
            "held",
            await page.evaluate(() => [window.lit, window.level()]),
          );
          await shot("vcv-live");
          const inputs = await page.evaluate(() => ({
            nodes: Array.from(window.patch.nodes),
            links: Array.from(window.patch.links),
          }));
          const { compare } = await import("./compare.mjs");
          compare(inputs);
          const patch = async (x, y, tx, ty, srcPin) => {
            await page.mouse.move(x, y);
            await page.mouse.down();
            await page.mouse.move(tx, ty, { steps: 10 });
            await page.waitForTimeout(150);
            await page.mouse.up();
            await page.waitForFunction(
              (pin) => {
                const wires = window.__fbStitchDebug.wires;
                return (
                  wires.length === 22 &&
                  wires.some(
                    (w) =>
                      w.srcPort === 7 &&
                      w.srcPin === pin &&
                      w.dstPort === 0 &&
                      w.dstPin === 36 &&
                      w.dstSocket === 2,
                  )
                );
              },
              srcPin,
              { timeout: 4000 },
            );
          };
          // Substitute triangle for pulse on B, then patch backwards to restore it.
          await patch(702, 465, 758, 355, 19);
          await shot("vcv-rewired");
          if (process.argv.includes("--reload")) {
            await page.waitForTimeout(1400);
            await page.reload();
            await page.waitForFunction(
              () =>
                window.__fbStitchDebug?.wires.length === 22 &&
                window.__fbStitchDebug.wires.some(
                  (w) =>
                    w.srcPort === 7 &&
                    w.srcPin === 19 &&
                    w.dstPort === 0 &&
                    w.dstPin === 36,
                ),
            );
            console.log("Rewired patch restored from the local profile");
            await shot("vcv-restored");
            const state = await page.evaluate(() =>
              localStorage.getItem(
                Object.keys(localStorage).find((k) =>
                  k.startsWith("computer/rack/"),
                ),
              ),
            );
            assert.ok(state);
            writeFileSync("target/rack/rewired.json", state);
            return;
          }
          await patch(758, 355, 702, 505, 51);
          console.log("Indexed rewire and reverse drag passed");
          await page.keyboard.down("Space");
          for (const key of ["a", "d", "g"]) await page.keyboard.up(key);
          await page.waitForTimeout(500);
          console.log(
            "sustain",
            await page.evaluate(() => [window.lit, window.level()]),
          );
          assert.equal(await page.evaluate(() => window.lit), 145);
          assert.ok(await page.evaluate(() => window.level() > 0.001));
          await page.keyboard.up("Space");
          await page.waitForTimeout(2500);
          assert.equal(await page.evaluate(() => window.lit), 0);
          assert.ok(await page.evaluate(() => window.level() < 0.001));
          console.log("VCV chord, scope, sustain and release passed");
          await page.keyboard.press("m");
          await page.waitForFunction(
            () => window.midiDevice.onmidimessage != null,
          );
          await page.evaluate(() => {
            for (const key of [61, 66])
              window.midiDevice.onmidimessage({ data: [0x91, key, 110] });
          });
          await page.waitForFunction(
            () => window.lit === 66 && window.level() > 0.001,
            null,
            { timeout: 3000 },
          );
          await page.evaluate(() => window.dispatchEvent(new Event("blur")));
          await page.waitForFunction(
            () => window.lit === 0 && window.level() < 0.00001,
            null,
            { timeout: 3000 },
          );
          console.log("Web MIDI input fixture and blur passed");
          await page.evaluate(() => {
            for (let i = 0; i < 80; i++)
              window.midiDevice.onmidimessage({
                data: [0x90 + (i >> 6), 36 + (i % 64), 80],
              });
          });
          await page.waitForFunction(
            () => window.voices > 64 && window.level() > 0.001,
            null,
            { timeout: 4000 },
          );
          const stats = await page.evaluate(() => window.stats);
          console.log("Web active voices", stats);
          if (serial) assert.equal(stats.lanes, 1);
          else if (await page.evaluate(() => navigator.hardwareConcurrency > 1))
            assert.ok(stats.lanes > 1);
          await page.evaluate(() => window.dispatchEvent(new Event("blur")));
          await page.waitForFunction(
            () => window.voices === 0 && window.level() < 0.00001,
            null,
            { timeout: 4000 },
          );
        }
      } else {
        await page.waitForFunction(
          () => window.__fbStitchDebug?.wires.length === 3,
          null,
          { timeout: 12000 },
        );
        await page.waitForTimeout(400);
        await page.mouse.click(90, 556);
        await page.waitForFunction(
          () => window.level?.() > 0.01 && window.trace > 0,
          null,
          { timeout: 6000 },
        );
        console.log(
          "Live rack",
          await page.evaluate(() => [
            window.level(),
            window.trace,
            window.__fbStitchDebug.slots.map((s) => s.appId),
          ]),
        );
        // Capture the first pulse after it has crossed into the visible history.
        await page.waitForTimeout(80);
        await shot("browser-live");
        await page.mouse.click(845, 341);
        await visualMode(1);
        await page.waitForFunction(
          () => window.level?.() > 0.01 && window.trace > 3,
          null,
          { timeout: 4000 },
        );
        await page.waitForTimeout(100);
        await shot("spectrum");
        await page.mouse.click(845, 341);
        await visualMode(0);
        await page.mouse.click(1162, 492);
        await page.waitForTimeout(350);
        const silent = await page.evaluate(() => window.level());
        assert.ok(
          silent < 1e-6,
          "speaker mute did not silence the output: " + silent,
        );
        await page.mouse.click(1162, 492);
        await page.waitForFunction(() => window.level?.() > 0.01, null, {
          timeout: 3000,
        });
        console.log("Speakers muted and resumed");
        await page.mouse.click(90, 556);
        await page.waitForTimeout(2500);
        const stopped = await page.evaluate(() => window.level());
        assert.ok(stopped < 0.001, "residual after stop " + stopped);
        console.log("Stop, delay tail", stopped);
        await page.mouse.click(90, 556);
        await page.waitForFunction(() => window.level?.() > 0.01, null, {
          timeout: 3000,
        });
        console.log("Restart passed");
        // Off-grid note placement, move without adding, remove, scatter and restore.
        const count = (n) =>
          page.waitForFunction(
            (noteCount) =>
              window.patch?.assets[0]?.byteLength === 80 + 8 * noteCount,
            n,
            { timeout: 5000 },
          );
        const points = () =>
          page.evaluate(() => Array.from(window.patch.assets[0].slice(80)));
        await page.mouse.click(260, 556);
        await count(0);
        for (let i = 0; i < 30; i++) {
          const theta = (i * Math.PI) / 15 + 0.07;
          await page.mouse.click(
            168 + 80 * Math.sin(theta),
            413 - 80 * Math.cos(theta),
          );
          await count(i + 1);
        }
        await count(30);
        const first = await points();
        await page.mouse.move(174, 333);
        await page.mouse.down();
        await page.mouse.move(170, 402, { steps: 7 });
        await page.mouse.up();
        await page.waitForTimeout(400);
        await count(30);
        assert.notDeepEqual(await points(), first);
        await shot("free");
        await page.mouse.click(170, 402);
        await count(29);
        await page.mouse.click(178, 556);
        await page.waitForTimeout(400);
        const after = await points();
        await page.mouse.click(260, 556);
        await count(0);
        await page.mouse.click(260, 556);
        await count(29);
        assert.deepEqual(await points(), after);
        await page.waitForTimeout(1800);
        const state = await page.evaluate(() =>
          localStorage.getItem(
            Object.keys(localStorage).find((k) =>
              k.startsWith("computer/rack/"),
            ),
          ),
        );
        writeFileSync("target/rack/free-profile.json", state);
        await page.reload();
        await page.mouse.click(600, 690);
        await count(29);
        assert.deepEqual(await points(), after);
        console.log(
          "30 points, move, delete, scatter, undo and profile restore passed",
        );
      }
    } catch (err) {
      if (page.isClosed()) throw err;
      console.log(
        await page.evaluate(() => [
          window.__fbStitchDebug,
          window.level?.(),
          window.trace,
          window.stats,
          Array.from(window.patch?.nodes ?? []).slice(0, 30),
        ]),
      );
      await shot("browser-failure");
      throw err;
    }
  } finally {
    await browser?.close();
    server.close();
  }
}
await verify();
