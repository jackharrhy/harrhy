// Stage next to play/ and playwright-core/. Run each peer in a private
// directory containing its individual grant. Only play/ is served over HTTP.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import { chromium } from "./playwright-core/index.mjs";

const name = process.argv[2];
const mode = process.argv[3] || "auto";
const grant = readFileSync(name + ".invite", "utf8").trim();
const invite = new URL(grant);
const port = Number(invite.port);
const html = "http://127.0.0.1:" + port;
const files = new URL("play/", import.meta.url);
const srv = createServer((req, res) => {
  const file = req.url.split("?")[0].slice(1) || "index.html";
  if (!/^(apps\/)?[\w-]+\.[\w]+$/.test(file)) {
    res.writeHead(404).end();
    return;
  }
  try {
    const bytes = readFileSync(new URL(file, files));
    const mime = {
      html: "text/html",
      js: "text/javascript",
      wasm: "application/wasm",
      json: "application/json",
      wgsl: "text/plain",
    };
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || "");
    const from = range ? Number(range[1]) : 0;
    const end = range?.[2]
      ? Math.min(Number(range[2]) + 1, bytes.length)
      : bytes.length;
    if (from >= end) {
      res.writeHead(416).end();
      return;
    }
    res.writeHead(range ? 206 : 200, {
      "Accept-Ranges": "bytes",
      ...(range
        ? {
            "Content-Range":
              "bytes " + from + "-" + (end - 1) + "/" + bytes.length,
          }
        : {}),
      "Content-Type":
        mime[file.split(".").at(-1)] || "application/octet-stream",
      "Content-Length": end - from,
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "require-corp",
    });
    res.end(bytes.subarray(from, end));
  } catch {
    res.writeHead(404).end();
  }
});
let browser;
try {
  if (!process.argv.includes("--client")) {
    srv.listen(port, "127.0.0.1");
    await once(srv, "listening");
  }
  browser = await chromium.launch({
    headless: process.platform !== "linux",
    channel: process.platform === "win32" ? "msedge" : "chrome",
    args: [
      "--enable-unsafe-webgpu",
      ...(process.platform === "linux"
        ? [
            "--enable-features=Vulkan",
            "--use-angle=vulkan",
            "--disable-vulkan-surface",
            "--ignore-gpu-blocklist",
          ]
        : []),
      "--mute-audio",
      "--autoplay-policy=no-user-gesture-required",
    ],
  });
  console.log("browser", browser.version(), mode);
  const page = await browser.newPage({
    viewport: { width: 1600, height: 900 },
    deviceScaleFactor: 1,
  });
  page.on("pageerror", (e) =>
    console.error("error", e.message.replaceAll(grant, "...")),
  );
  page.on("console", (m) => {
    if (m.type() !== "debug" && !m.text().includes("join="))
      console.log(m.text().slice(0, 250));
  });
  page.setDefaultTimeout(90000);
  page.on("response", (r) => {
    if (r.status() >= 400)
      console.log("http", r.status(), new URL(r.url()).pathname);
  });
  await page.addInitScript((peerMode) => {
    window.studyMode = peerMode;
    const proof = (window.proof = {
      received: [[], []],
      peaks: [],
      tones: {},
      during: [],
    });
    // oxlint-disable-next-line unicorn/consistent-function-scoping -- Playwright serializes this closure into the page.
    const digest = (data) => {
      let h = 2166136261;
      for (const b of data) h = Math.imul(h ^ b, 16777619);
      return h >>> 0;
    };
    // Fingerprint the decoded inputs at
    // GPU upload and PCM delivery. Never record invitation bytes.
    // oxlint-disable-next-line unicorn/consistent-function-scoping -- Playwright serializes this closure into the page.
    const frameBytes = () => {
      const m = window.__fbStitchDebug?.media;
      return m?.width * m?.height * 4;
    };
    const upload = GPUQueue.prototype.writeTexture;
    GPUQueue.prototype.writeTexture = function (dst, data, ...rest) {
      if (
        data instanceof Uint8Array &&
        data.byteLength === 256 &&
        [308, 360].includes(data.buffer.byteLength)
      )
        proof.received[0].push(digest(new Uint8Array(data.buffer)));
      if (data instanceof ArrayBuffer && data.byteLength === frameBytes())
        proof.received[0].push(digest(new Uint8Array(data)));
      return upload.call(this, dst, data, ...rest);
    };
    const copy = GPUQueue.prototype.copyExternalImageToTexture;
    GPUQueue.prototype.copyExternalImageToTexture = function (src, dst, size) {
      if (
        src.source instanceof VideoFrame &&
        src.source.codedWidth * src.source.codedHeight * 4 === frameBytes()
      )
        proof.received[0].push(src.source.timestamp);
      return copy.call(this, src, dst, size);
    };
    const post = MessagePort.prototype.postMessage;
    MessagePort.prototype.postMessage = function (data, ...rest) {
      if (data?.type === "pcm" && data.samples?.length === 1920) {
        const pcm = Int16Array.from(data.samples, (v) => v * 32768);
        proof.received[1].push(digest(new Uint8Array(pcm.buffer)));
        if (peerMode === "cinema") {
          const media = window.__fbStitchDebug.media;
          const e = media.epochs[1];
          let crossings = 0;
          for (let j = 2; j < pcm.length; j += 2)
            if (pcm[j] > 0 && pcm[j - 2] <= 0) crossings++;
          const t = (proof.tones[e] ??= {
            start: media.position[1],
            blocks: 0,
            crossings: 0,
            expected: 0,
            wrongTone: 0,
            gaps: 0,
            first: performance.now(),
          });
          if (t.blocks) {
            if (t.end + 20 !== media.position[1]) t.gaps++;
            else if (t.previous <= 0 && pcm[0] > 0) crossings++;
          }
          t.previous = pcm[pcm.length - 2];
          t.last = performance.now();
          t.end = media.position[1];
          t.blocks++;
          t.crossings += crossings;
          const hz = t.end >= 18000 && t.end < 29000 ? 880 : 440;
          t.expected += hz;
          if (Math.abs(crossings * 50 - hz) > 55) t.wrongTone++;
        }
      }
      return post.call(this, data, ...rest);
    };
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (node, ...rest) {
      if (
        node !== this.context.destination ||
        !(this instanceof AudioWorkletNode || this instanceof GainNode)
      )
        return connect.call(this, node, ...rest);
      const analyser = this.context.createAnalyser();
      const i = proof.peaks.push(0) - 1;
      proof.during.push(0);
      connect.call(this, analyser);
      analyser.connect(node);
      const samples = new Float32Array(analyser.fftSize);
      setInterval(() => {
        analyser.getFloatTimeDomainData(samples);
        for (const x of samples) {
          proof.peaks[i] = Math.max(proof.peaks[i], Math.abs(x));
          if (proof.received[1].length > 70)
            proof.during[i] = Math.max(proof.during[i], Math.abs(x));
        }
      }, 40);
      return node;
    };
  }, mode);
  const snap = async (id) =>
    page.screenshot({ path: name + "-" + id + ".png" });
  await page.addInitScript(() => {
    const wall = (window.wall = { frames: 0 });
    window.Worker = class extends Worker {
      constructor(...args) {
        super(...args);
        this.addEventListener("message", ({ data }) => {
          if (data.projected) wall.frames++;
          if (data.frame?.displayFocus != null)
            wall.focus = data.frame.displayFocus > 0;
          if (data.error || data.fault)
            wall.error = String(data.error || data.fault);
        });
      }
    };
  });
  if (mode === "cinema" && name === "windows") await page.waitForTimeout(6500);
  await page.goto(
    html +
      "/" +
      invite.hash +
      (invite.hostname === "127.0.0.1" ? "" : "@" + invite.hostname),
  );
  const summary = () =>
    page.evaluate(() => {
      const d = window.__fbStitchDebug;
      return {
        wall: window.wall,
        media: d?.media,
        nodes: d?.slots.map((s) => [
          s.appId,
          s.terminal,
          s.port,
          s.texW,
          s.texH,
          s.w,
          s.h,
        ]),
        peaks: window.proof.peaks,
        received: window.proof.received.map((a) => a.length),
      };
    });
  try {
    await page.waitForFunction(() => window.wall.frames > 4, null, {
      timeout: 32000,
    });
    await snap("room");
    await page.keyboard.press("e", { delay: 110 });
    await page.waitForFunction(() => window.wall.focus, null, {
      timeout: 10000,
    });
    await page.waitForTimeout(1200);
    console.log("wall", await summary());
    await snap("wall");
    await page.waitForFunction(() => window.__fbStitchDebug?.media?.online);
    console.log("selecting feeds");
    if ((mode === "movie" || mode === "cinema") && process.env.STITCH_MOVIE) {
      await page.evaluate(() => {
        const el = document.createElement("input");
        el.type = "file";
        el.hidden = true;
        el.id = "local-film";
        document.body.append(el);
      });
      await page.locator("#local-film").setInputFiles(process.env.STITCH_MOVIE);
      await page.evaluate(async () => {
        await window.__fbStitchDebug.mountMovie(
          document.querySelector("#local-film").files[0],
        );
        document.querySelector("#local-film").remove();
      });
    }
    if (mode === "cinema") {
      const patch = (cmd) =>
        page.evaluate((command) => window.__fbStitchDebug.patch(command), cmd);

      await page.evaluate(() => window.__fbStitchDebug.select(2, 2));
      if (name === "mac") {
        assert.equal(
          await patch("connect /dev/movie /net/to/room/image"),
          "Ok",
        );
        assert.equal(
          await patch("connect /dev/movie-audio /net/to/room/audio"),
          "Ok",
        );
      }
      if (name === "newport") await page.mouse.click(505, 359, { delay: 120 });
      const captures = [];
      for (const [epoch, target, label] of [
        [1, 0, "start"],
        [2, 20000, "forward"],
        [3, 4000, "back"],
      ]) {
        if (name === "mac") {
          if (epoch === 1)
            await page.waitForFunction(
              () =>
                Object.keys(window.__fbStitchDebug.media.profiles).length === 6,
              null,
              { timeout: 42000 },
            );
          else {
            await page.waitForTimeout(2700);
            assert.equal(await patch("seek /dev/movie " + target), "Ok");
          }
        }
        await page.waitForFunction(
          (generation) => {
            const m = window.__fbStitchDebug.media;
            return (
              m.epochs.every((x) => x === generation) &&
              window.proof.tones[generation]?.blocks >= 22 &&
              window.proof.received[0].length > 3
            );
          },
          epoch,
          { timeout: 45000 },
        );
        if (epoch === 1 && name === "newport") {
          await page.mouse.move(1129, 797);
          await page.mouse.down();
          await page.waitForTimeout(140);
          await page.mouse.move(1267, 496, { steps: 16 });
          await page.waitForTimeout(180);
          await page.mouse.up();
        }
        const reading = await page.evaluate(() => {
          const m = window.__fbStitchDebug.media;
          return {
            matched: m.matched,
            mediaBytes: m.mediaBytes,
            local: m.localUnits,
            pulses: m.pulses,
            pts: m.position,
            epochs: m.epochs,
            counts: m.received,
            source: m.sources,
            tones: window.proof.tones,
            peak: window.proof.peaks,
          };
        });
        console.log("scene", label, JSON.stringify(reading));
        captures.push(reading);
        await snap(label);
      }
      await page.waitForTimeout(800);
      const report = await page.evaluate(() => ({
        media: window.__fbStitchDebug.media,
        tones: window.proof.tones,
        peaks: window.proof.peaks,
        counts: window.proof.received.map((a) => a.length),
        wires: window.__fbStitchDebug.wires.map((w) => [w.srcPort, w.dstPort]),
      }));
      writeFileSync(name + ".json", JSON.stringify({ captures, report }));
      for (const i of [1, 2, 3]) {
        const t = report.tones[i];
        assert.ok(
          t.wrongTone === 0 &&
            Math.abs((t.crossings * 50 - t.expected) / t.blocks) < 12,
        );
        if (i > 1)
          assert.equal(t.gaps, 0, "missing or duplicate post-seek audio");
        if (i > 1)
          assert.ok(Math.abs(t.start - (i === 2 ? 20000 : 4000)) < 500);
      }
      assert.ok(report.peaks.at(-1) > 0.001);
      if (process.env.STITCH_MOVIE) {
        assert.deepEqual(report.media.matched, [true, true]);
        assert.deepEqual(captures[1].mediaBytes, captures[2].mediaBytes);
        assert.ok(report.media.pulses.every((n) => n >= 3));
        assert.ok(report.media.localUnits.every((n) => n >= 20));
      } else {
        assert.deepEqual(report.media.matched, [false, false]);
        assert.ok(report.media.mediaBytes.every((n) => n > 0));
        assert.ok(report.media.mediaBytes[1] < report.counts[1] * 1000);
      }
      assert.ok(report.wires.some(([a, b]) => a === 12 && b === 10));
      for (const c of captures) {
        assert.deepEqual(c.source, [2, 2]);
        assert.ok(Math.abs(c.pts[0] - c.pts[1]) <= 160);
      }
      assert.ok(
        captures[2].counts[0] > captures[1].counts[0] &&
          captures[1].counts[0] > captures[0].counts[0],
      );
      await page.keyboard.press("Escape", { delay: 110 });
      await page.waitForTimeout(1200);
      await snap("projection");
    } else {
      const patches = await page.evaluate((patchName) => {
        const d = window.__fbStitchDebug;
        if (patchName === "newport") d.select(2, 3);
        else if (patchName === "mac") d.select(3, 1);
        else d.select(1, 2);
        d.study?.(window.studyMode === "movie" ? "signal" : window.studyMode);
        console.log(
          "wires",
          JSON.stringify(
            d.wires.map((w) => [w.srcPort, w.dstPort, w.dstSocket]),
          ),
        );
        const slot = d.slots.find(
          (s) =>
            s.appId ===
            (patchName === "newport"
              ? "crt"
              : patchName === "mac" || window.studyMode === "signal"
                ? "prism"
                : "composite"),
        );
        if (!slot && !(window.studyMode === "movie" && patchName === "mac"))
          throw Error(
            "Missing media source for " +
              patchName +
              ". Bake the projection fixture and start the server with its World project.",
          );
        return [
          d.patch(
            window.studyMode === "movie" && patchName === "mac"
              ? "connect /dev/movie /net/to/room/image"
              : "connect /proc/" + slot.port + "/out/image /net/to/room/image",
          ),
          d.patch("connect /dev/mix /net/to/room/audio"),
        ];
      }, name);
      console.log("patch", patches);
      assert.deepEqual(patches, ["Ok", "Ok"]);
      if (name === "newport") await page.mouse.click(505, 359, { delay: 120 });
      await page.waitForFunction(
        () =>
          window.__fbStitchDebug.media.sent[0] >= 8 &&
          window.__fbStitchDebug.media.sent[1] >= 16 &&
          window.__fbStitchDebug.media.received[0] >= 8 &&
          window.proof.received[1].length >= 16,
        null,
        { timeout: 42000 },
      );
      if (name === "newport") {
        await page.mouse.move(1129, 797);
        await page.mouse.down();
        await page.waitForTimeout(140);
        await page.mouse.move(1267, 496, { steps: 16 });
        await page.waitForTimeout(180);
        await page.mouse.up();
      }
      await page.waitForFunction(
        () => {
          const d = window.__fbStitchDebug;
          return d.wires.some(
            (w) =>
              d.slots[w.srcPort]?.terminal === "Room feed" &&
              d.slots[w.dstPort]?.appId === "projector",
          );
        },
        null,
        { timeout: 14000 },
      );
      console.log("Projector follows Room feed");
      await page.waitForTimeout(1200);
      await page.evaluate(() => {
        window.proof.during.fill(0);
        window.proof.start = [...window.__fbStitchDebug.media.received];
        window.proof.sent = [...window.__fbStitchDebug.media.sent];
        window.proof.bytes = window.__fbStitchDebug.media.videoBytes;
        window.proof.meters = structuredClone(
          window.__fbStitchDebug.media.timing,
        );
        window.proof.from = performance.now();
      });
      await page.waitForTimeout(5500);
      await page.evaluate(() => {
        window.proof.elapsed = performance.now() - window.proof.from;
        window.proof.interval = {
          timing: structuredClone(window.__fbStitchDebug.media.timing),
          sent: [...window.__fbStitchDebug.media.sent],
          received: [...window.__fbStitchDebug.media.received],
          bytes: window.__fbStitchDebug.media.videoBytes,
        };
      });
      console.log("live", await summary());
      await snap("feed");
      const meters = await page.evaluate(() => window.proof.during);
      assert.equal(meters[0], 0, "duplicate local monitor");
      assert.ok(meters.at(-1) > 0.001, "silent broadcast");
      console.log(
        "adapter",
        await page.evaluate(async () => {
          const a = await navigator.gpu.requestAdapter();
          return [a.info.vendor, a.info.architecture];
        }),
      );
      writeFileSync(
        name + ".json",
        JSON.stringify(
          await page.evaluate(() => ({
            proof: window.proof,
            media: window.__fbStitchDebug.media,
          })),
        ),
      );
      await page.keyboard.press("Escape", { delay: 110 });
      await page.waitForTimeout(1200);
      await snap("projection");
      await page.waitForTimeout(1800);
    }
    // The server's lifetime follows this browser. Keep it alive while
    // the remote probes leave desktop focus and take their final shot.
    if (name === "mac") await page.waitForTimeout(3500);
  } catch (err) {
    console.error(String(err).replaceAll(grant, "..."));
    throw err;
  } finally {
    await snap("last");
    console.log("end", await summary());
  }
} finally {
  await browser?.close();
  srv.close();
}
