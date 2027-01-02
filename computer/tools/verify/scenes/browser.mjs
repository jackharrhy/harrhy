import { createServer } from "node:http";
import { createRequire } from "node:module";
const req = createRequire(
  new URL("../../../hosts/web/package.json", import.meta.url),
);

const { chromium } = req("playwright-core");
const sirv = req("sirv");
req("node:fs").mkdirSync("shots", { recursive: true });
const serve = sirv(process.argv[2], { dev: true });
const server = createServer((q, r) => {
  if (q.url === "/favicon.ico") {
    r.writeHead(204);
    r.end();
    return;
  }
  r.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  r.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
  r.setHeader("Accept-Ranges", "bytes");
  serve(q, r);
});
await new Promise((y) => server.listen(0, "127.0.0.1", y));
const browser = await chromium.launch({
  executablePath:
    process.env.CHROME ||
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  headless: !process.env.HEADED,
  chromiumSandbox: true,
  args: [
    "--enable-unsafe-webgpu",
    "--ignore-gpu-blocklist",
    ...(process.platform === "linux"
      ? [
          "--enable-features=Vulkan",
          "--use-angle=vulkan",
          "--disable-vulkan-surface",
        ]
      : []),
  ],
});
try {
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  p.on("console", (m) => console.log(m.type(), m.text().slice(0, 500)));
  p.on("pageerror", (m) => console.log("error", m.message.slice(0, 500)));
  p.on("response", (r) => {
    if (r.status() >= 400) console.log(r.status(), r.url());
  });
  await p.addInitScript((inspection) => {
    window.marks = [];
    window.dimensions = [];
    const views = new WeakMap(),
      view = GPUTexture.prototype.createView,
      pass = GPUCommandEncoder.prototype.beginRenderPass;
    GPUTexture.prototype.createView = function (...args) {
      const v = view.apply(this, args);
      views.set(v, this);
      return v;
    };
    GPUCommandEncoder.prototype.beginRenderPass = function (desc) {
      const tex = views.get(desc.colorAttachments?.[0]?.view);
      if (tex?.format === "rgba16float" && tex.sampleCount === 4)
        window.dimensions.push([tex.width, tex.height]);
      return pass.call(this, desc);
    };
    const c = GPUCanvasContext.prototype,
      t = c.getCurrentTexture;
    c.getCurrentTexture = function (...args) {
      const tex = t.apply(this, args);
      window.marks.push(performance.now());
      window.pan?.();
      return tex;
    };
    window.indirect = 0;
    let copies = [];
    if (inspection) {
      // One-shot verification readback, never part of a performance sample.

      const create = GPUDevice.prototype.createBuffer;
      GPUDevice.prototype.createBuffer = function (desc) {
        if (desc.usage & GPUBufferUsage.INDIRECT)
          desc = { ...desc, usage: desc.usage | GPUBufferUsage.COPY_SRC };
        const b = create.call(this, desc);
        if (desc.usage & GPUBufferUsage.INDIRECT) b.deviceForTest = this;
        return b;
      };

      const submit = GPUQueue.prototype.submit;
      GPUQueue.prototype.submit = function (commands) {
        const items = copies;
        copies = [];
        if (!window.arm || !items.length) return submit.call(this, commands);
        window.arm = false;
        window.bufferCount = new Set(items.map(([buffer]) => buffer)).size;
        console.log(
          "validated",
          items.length,
          "indirect draws using",
          window.bufferCount,
          "command buffers",
        );
        const device = items[0][0].deviceForTest;
        const out = device.createBuffer({
          size: items.length * 20,
          usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
        });
        const enc = device.createCommandEncoder();
        items.forEach(([b, offset], i) =>
          enc.copyBufferToBuffer(b, offset, out, i * 20, 20),
        );
        submit.call(this, [...commands, enc.finish()]);
        out.mapAsync(GPUMapMode.READ).then(() => {
          const a = new Uint32Array(out.getMappedRange());
          window.draws = items.map((_, i) => [a[i * 5], a[i * 5 + 1]]);
          out.unmap();
          out.destroy();
        });
      };
    }
    const r = GPURenderPassEncoder.prototype,
      d = r.drawIndexedIndirect;
    r.drawIndexedIndirect = function (...args) {
      window.indirect++;
      if (inspection && window.arm) copies.push(args);
      return d.apply(this, args);
    };
  }, process.argv.includes("--verify-cull"));
  const scene = process.argv[3];
  await p.route("**/boot.json*", async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    json.start_map = scene;
    await route.fulfill({ response, json });
  });
  await p.goto("http://127.0.0.1:" + server.address().port + "/");
  console.log(
    await p.evaluate(async () => {
      let a = await navigator.gpu.requestAdapter({
        powerPreference: "high-performance",
      });
      return a ? [a.info.vendor, a.info.architecture, ...a.features] : null;
    }),
  );
  await p.waitForFunction(
    () =>
      window.marks.length >= 25 || document.body.innerText.includes("HALTED"),
    null,
    { timeout: 40000 },
  );
  const command = async (text) => {
    await p.keyboard.press("Backquote", { delay: 45 });
    await p.waitForTimeout(250);
    await p.keyboard.type(text, { delay: 28 });
    await p.keyboard.press("Enter", { delay: 60 });
    await p.waitForTimeout(240);
    await p.keyboard.press("Backquote", { delay: 50 });
    await p.waitForTimeout(350);
  };
  await p.locator("canvas").focus();
  for (const key of ["Escape", "Enter", "ArrowUp", "Enter", "Escape"]) {
    await p.keyboard.press(key, { delay: 55 });
    await p.waitForTimeout(150);
  }
  if (scene === "workshop") await command("angles 0 -18");
  else {
    await command("noclip");
    await command(
      scene === "chess" ? "setpos 0 3.8 6.0 0 -31" : "setpos -9 1.1 0 -90 15",
    );
  }
  if (process.argv.includes("--verify-cull")) {
    const triangles = [];
    for (const view of ["front", "away", "return"]) {
      if (view === "away")
        await command(
          scene === "chess" ? "setpos 0 3.8 6 180 25" : "setpos -9 1.1 0 90 20",
        );
      if (view === "return")
        await command(
          scene === "chess" ? "setpos 0 3.8 6 0 -31" : "setpos -9 1.1 0 -90 15",
        );
      await p.waitForTimeout(340);
      await p.evaluate(() => {
        window.draws = null;
        window.arm = true;
      });
      await p.waitForFunction(() => !!window.draws, null, { timeout: 5000 });
      const [a, buffers] = await p.evaluate(() => [
        window.draws,
        window.bufferCount,
      ]);
      if (scene === "chess" && a.length === 20 && buffers !== 1)
        throw Error(
          "expected a single validation buffer for the chess fixture",
        );
      triangles.push(a.reduce((t, d) => t + (d[0] * d[1]) / 3, 0));
      console.log(
        view,
        "instances",
        a.reduce((t, d) => t + d[1], 0),
        "triangles",
        a.reduce((t, d) => t + (d[0] * d[1]) / 3, 0),
        JSON.stringify(a),
      );
      await p.screenshot({ path: "shots/" + scene + "-" + view + ".png" });
    }
    if (scene === "chess" && triangles.join(",") !== "1499072,0,1499072")
      throw Error("unexpected visible geometry " + triangles);
  } else {
    const sweep = process.argv.includes("--sweep");
    const both = process.argv.includes("--both");
    if (both) {
      await command("r_shadow_filter 3");
      await command("r_depth_receiver 1");
    }
    await p.waitForTimeout(700);
    if (sweep) {
      await p.evaluate((room) => {
        const canvas = document.querySelector("canvas");
        const rect = canvas.getBoundingClientRect();
        let x = rect.left + rect.width / 2,
          y = rect.top + rect.height / 2;
        function post(kind, buttons, dx = 0, dy = 0) {
          x += (dx * rect.width) / 1440;
          y += (dy * rect.height) / 900;
          canvas.dispatchEvent(
            new PointerEvent(kind, {
              pointerId: 25,
              button: 0,
              buttons,
              clientX: x,
              clientY: y,
              movementX: dx,
              movementY: dy,
            }),
          );
        }
        post("pointerdown", 1);
        post("pointerup", 0);
        window.sweepIndex = 0;
        window.startPan = () => {
          window.pan = () => {
            const i = window.sweepIndex++;
            const sign = i < 25 || i >= 75 ? 1 : -1;
            post(
              "pointermove",
              0,
              sign * (room === "workshop" ? 3 : 2),
              room === "workshop" && i % 2 === 0 ? sign : 0,
            );
            if (i === 99) window.pan = null;
          };
        };
      }, scene);
      await p.waitForTimeout(200);
    }
    const before = await p.evaluate(() => {
      window.startPan?.();
      dimensions.length = 0;
      return [marks.length, indirect];
    });
    await p.waitForFunction(
      (n) =>
        marks.length >= n + 100 || document.body.innerText.includes("HALTED"),
      before[0],
      { timeout: 25000 },
    );
    const stats = await p.evaluate(([n, start]) => {
      const a = marks.slice(n, n + 100);
      const dt = a
        .slice(1)
        .map((v, i) => v - a[i])
        .toSorted((left, right) => left - right);
      return {
        targets: [...new Set(dimensions.map((d) => d.join("x")))],
        ms: [dt[49], dt[94]],
        indirect: indirect - start,
        fault: document.body.innerText.slice(0, 115),
        frames: a.length,
      };
    }, before);
    console.log(scene, JSON.stringify(stats));
    if (
      stats.targets.length !== 1 ||
      stats.targets[0] !== "1440x900" ||
      stats.frames !== 100 ||
      stats.indirect <= 0 ||
      stats.fault.includes("HALTED")
    )
      throw Error("expected 100 frames and the requested draw path");
    if (sweep) {
      const count = await p.evaluate(() => window.sweepIndex);
      if (count !== 100) throw Error("incomplete pan " + count);
      console.log("pan events", count);
    }
    const name = sweep
      ? "web-" + scene + "-" + (both ? "both" : "full")
      : scene;
    await p.screenshot({ path: "shots/" + name + ".png", timeout: 8000 });
  }
} finally {
  await browser.close();
  server.close();
}
