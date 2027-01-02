import { readFileSync } from "node:fs";
import { chromium } from "playwright-core";

const shader = readFileSync(
  new URL("../../../core/shaders/gen/indirect.wgsl", import.meta.url),
  "utf8",
);
const browser = await chromium.launch({
  executablePath:
    process.env.CHROME ||
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  chromiumSandbox: true,
  args: ["--enable-unsafe-webgpu", "--ignore-gpu-blocklist"],
});
try {
  const page = await browser.newPage();
  await page.route("http://localhost/", (r) =>
    r.fulfill({
      body: "<title>Indirect validation</title>",
      contentType: "text/html",
    }),
  );
  await page.goto("http://localhost/");
  const result = await page.evaluate(async (code) => {
    const adapter = await navigator.gpu.requestAdapter();
    const device = await adapter.requestDevice();
    device.pushErrorScope("validation");
    const pipeline = await device.createComputePipelineAsync({
      layout: "auto",
      compute: {
        module: device.createShaderModule({ code }),
        entryPoint: "prepare",
      },
    });
    const U = GPUBufferUsage;
    function makeBuffer(usage, data) {
      const b = device.createBuffer({
        size: data.byteLength,
        usage,
        mappedAtCreation: true,
      });
      new Uint32Array(b.getMappedRange()).set(data);
      b.unmap();
      return b;
    }
    for (const n of [2, 20, 63, 64]) {
      const limits = new Uint32Array([0, 0, 0, 0xffffffff, 0, n, 0, 0]);
      const args = new Uint32Array(128).fill(0xffffffff);
      const slots = new Uint32Array(64 * 64);
      for (let i = 0; i < 64; i++) {
        const word = 127 - 2 * i;
        slots.set([word, 10 + i, 12 + i * 3], 64 * i);
        args[word] = [0, 3, 10 + i, 0xffffffff][i % 4];
      }
      const want = slots.slice();
      for (let i = 0; i < n; i++) {
        const instances = Math.min(10 + i, args[slots[i * 64]]);
        want.set([0, 0, 0, 0, 12 + i * 3, instances, 0, 0, 0], i * 64);
      }
      const output = makeBuffer(
        U.STORAGE | U.COPY_SRC | U.INDIRECT | U.UNIFORM,
        slots,
      );
      const entries = [
        makeBuffer(U.UNIFORM, limits),
        makeBuffer(U.STORAGE, args),
        output,
      ].map((buffer, binding) => ({ binding, resource: { buffer } }));
      const group = device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries,
      });
      const read = device.createBuffer({
        size: slots.byteLength,
        usage: U.COPY_DST | U.MAP_READ,
      });
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      pass.dispatchWorkgroups(1);
      pass.end();
      encoder.copyBufferToBuffer(output, 0, read, 0, slots.byteLength);
      device.queue.submit([encoder.finish()]);
      await read.mapAsync(GPUMapMode.READ);
      const got = new Uint32Array(read.getMappedRange());
      const bad = want.findIndex((v, i) => got[i] !== v);
      if (bad >= 0)
        throw Error(
          "group " +
            n +
            ", word " +
            bad +
            " expected " +
            want[bad] +
            " got " +
            got[bad],
        );
      read.unmap();
    }
    const err = await device.popErrorScope();
    if (err) throw Error(err.message);
    device.destroy();
    return [
      adapter.info.vendor,
      adapter.info.architecture,
      "Count clamping and guard words passed for 2, 20, 63 and 64 slots",
    ];
  }, shader);
  console.log(...result);
} finally {
  await browser.close();
}
