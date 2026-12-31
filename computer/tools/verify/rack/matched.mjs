import { createServer } from "node:http";
import { stripTypeScriptTypes } from "node:module";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { once } from "node:events";
import assert from "node:assert/strict";
// Evaluated in the test worker, with the real mixer and response port in scope.
async function pump(version) {
  if (version > 1) return;
  const dsp = chip.chip,
    args = new URL(location.href).searchParams;
  const n = Number(args.get("n")),
    k = Number(args.get("blocks")),
    warm = Number(args.get("warm"));
  dsp.pull(128);
  for (let i = 0; i < n; i++)
    dsp.midi(0x500090 | ((36 + (i % 64)) << 8) | (i >> 6));
  const samples = new Float32Array(256 * (64 + 4 * 16));
  let results = [];
  const capture = (at) => {
    for (let j = 0; j < 16; j++) {
      dsp.pull(128);
      samples.set(chip.samples, 256 * (at + j));
    }
  };
  for (let j = 0; j < warm; j++) {
    dsp.pull(128);
    if (j < 64) samples.set(chip.samples, 256 * j);
  }
  for (let r = 0; r < 3; r++) {
    let times = new Float64Array(k),
      sum = 0,
      late = 0,
      peak = 0;
    for (let j = 0; j < k; j++) {
      let start = performance.now();
      dsp.pull(128);
      const t = (performance.now() - start) * 1000;
      times[j] = t;
      sum += t;
      if (t > 2666.666) late++;
      for (let i = 0; i < 256; i++)
        peak = Math.max(peak, Math.abs(chip.samples[i]));
    }
    times.sort();
    results.push([
      Math.round(sum / k),
      Math.round(times[k >> 1]),
      Math.round(times[Math.floor(0.99 * k)]),
      late,
      peak,
    ]);
  }
  const active = dsp.voice_load(0);
  capture(64); // Sustained notes after the measured batches.
  const links = patch.links.slice();
  if (links[72] !== 7 || links[73] !== 3)
    throw Error("Unexpected starter wire");
  links[73] = 0;
  patch = { ...patch, links };
  if (!chip.install(patch)) throw Error("Rewire failed");
  await configure(true);
  capture(80);
  for (let i = 0; i < n; i++)
    dsp.midi(0x80 | ((36 + (i % 64)) << 8) | (i >> 6));
  capture(96);
  for (let i = 0; i < 32; i++) dsp.pull(128);
  capture(112);
  port.postMessage({
    samples,
    results,
    lanes: dsp.lanes(),
    active,
  });
}
const read = (p) => readFileSync(p);

// Run after closing the live canvas. Only the browser ring pump is
// replaced, so both hosts render identical unpaced, warmed vectors.
export async function matched(browser, f) {
  const d = "target/rack/matched/";
  mkdirSync(d, { recursive: true });
  writeFileSync(d + "graph.json", JSON.stringify(f));

  const src = (p) =>
    stripTypeScriptTypes(
      read("hosts/web/src/audio-" + p + ".ts").toString(),
    ).replaceAll('.ts";', '.js";');
  const worker = src("worker");
  const start = worker.indexOf("  async function pump");
  const end = worker.indexOf("  async function configure");
  assert.ok(
    start >= 0 && end > start,
    "check the mixer worker pump boundaries",
  );
  const measured = worker.slice(0, start) + String(pump) + worker.slice(end);
  const normal = src("chip");
  const paths = {
    "/": ["text/html", "<title>DSP clocks</title>"],
    "/audio-worker.js": ["text/javascript", measured],
    "/audio-chip.js": ["text/javascript", normal],
    "/chip.wasm": ["application/wasm", read("hosts/web/chip.wasm")],
  };
  for (let i = 0; i < 15; i++)
    paths["/" + i + ".wasm"] = [
      "application/wasm",
      read(
        i === 4
          ? "carts/oscilloscope/dsp.wasm"
          : "target/rack/generated/rack_" + i + "/dsp.wasm",
      ),
    ];
  const server = createServer((req, res) => {
    const key = req.url.split("?")[0];
    const path = paths[key];
    if (!Object.hasOwn(paths, key)) {
      res.writeHead(404).end();
      return;
    }
    res
      .writeHead(200, {
        "Content-Type": path[0],
        "Cross-Origin-Opener-Policy": "same-origin",
        "Cross-Origin-Embedder-Policy": "require-corp",
        "Cache-Control": "no-store",
      })
      .end(path[1]);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    for (const [n, layers] of [
      [64, 1],
      [256, 1],
      [64, 4],
    ]) {
      const width = 3,
        blocks = 224,
        warm = 256;
      const page = await browser.newPage();
      page.on("pageerror", (e) => console.log(String(e).slice(0, 180)));
      await page.goto("http://127.0.0.1:" + server.address().port + "/");
      const result = await page.evaluate(
        async ({
          f: fixture,
          width: laneCount,
          n: voices,
          layers: layerCount,
          blocks: blockCount,
          warm: warmup,
        }) => {
          // oxlint-disable-next-line unicorn/consistent-function-scoping -- Playwright serializes this closure into the page.
          const load = (key) =>
            WebAssembly.compileStreaming(fetch("/" + key + ".wasm"));
          const module = await load("chip");
          const list = await Promise.all(
            Array.from({ length: 15 }, (_, i) => load(i)),
          );
          const nodes = [],
            links = [],
            modules = [];
          for (let layer = 0; layer < layerCount; layer++) {
            nodes.push(
              ...fixture.nodes.map(
                (x, i) =>
                  x +
                  (i % 10 === 0 || i % 10 === 3 || (i % 10 === 2 && x)
                    ? layer * 15
                    : 0),
              ),
            );
            links.push(
              ...fixture.links.map(
                (x, i) => x + (i % 2 === 0 ? layer * 15 : 0),
              ),
            );
            modules.push(...list);
          }
          const w = new Worker(
            "/audio-worker.js?" +
              new URLSearchParams({
                n: voices,
                blocks: blockCount,
                warm: warmup,
              }),
            { type: "module" },
          );
          const { port1, port2 } = new MessageChannel();
          return new Promise((resolve, reject) => {
            const t = setTimeout(() => reject(Error("hung")), 28000);
            w.addEventListener("error", (e) => reject(Error(e.message)));
            port1.addEventListener("message", ({ data }) => {
              clearTimeout(t);
              w.terminate();
              if (!data.samples) reject(Error(JSON.stringify(data)));
              else resolve({ ...data, samples: Array.from(data.samples) });
            });
            port1.start();
            w.postMessage(
              {
                port: port2,
                width: laneCount,
                buffer: new SharedArrayBuffer(4 * (4 + 2 * 128 * 8)),
              },
              [port2],
            );
            port1.postMessage({ type: "chip", module });
            port1.postMessage({
              type: "patch",
              nodes: Uint32Array.from(nodes),
              links: Uint32Array.from(links),
              modules,
            });
          });
        },
        { f, width, n, layers, blocks, warm },
      );
      const { samples, ...stats } = result;
      assert.equal(stats.lanes, width);
      assert.equal(stats.active, n);
      const arg = [width, n, layers, blocks].join(".");
      writeFileSync(
        d + "c" + arg + ".bin",
        Buffer.from(Float32Array.from(samples).buffer),
      );
      writeFileSync(d + "c" + arg + ".json", JSON.stringify(stats));
      console.log(arg, JSON.stringify(stats.results));
      await page.close();
    }
  } finally {
    server.close();
  }
}
