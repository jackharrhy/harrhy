import { stripTypeScriptTypes } from "node:module";
import { chromium } from "playwright-core";
import { readFileSync, readdirSync } from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
const folder = "target/graph-tests";
const browser = await chromium.launch({ channel: "chrome", headless: true });
const host = stripTypeScriptTypes(
  readFileSync("hosts/web/src/programs.ts", "utf8"),
);
const meshShader = readFileSync("core/shaders/gen/mesh.wgsl", "utf8");
const programPath = "/programs.js";
const server = createServer((req, res) => {
  if (req.url !== programPath) return res.end("ok");
  res.setHeader("Content-Type", "text/javascript");
  res.end(host);
});
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const page = await browser.newPage();
  await page.goto("http://127.0.0.1:" + server.address().port);
  const files = readdirSync(folder).filter((f) => /\.[123]$/.test(f));
  if (files.length !== 24) throw Error("Run graphs.mjs first");
  const sources = files.map((f) => [f, readFileSync(folder + "/" + f, "utf8")]);
  console.log(
    await page.evaluate(
      async ({ shaders, mesh, moduleURL }) => {
        const adapter = await navigator.gpu.requestAdapter();
        const device = await adapter.requestDevice();
        const { programDevice } = await import(moduleURL);
        const gpu = programDevice(device, "bgra8unorm", mesh);
        for (const [label, code] of shaders) {
          device.pushErrorScope("validation");
          const inputs = label.endsWith(".1") ? 0 : 131072;
          const pipeline = await gpu.compile({ code, label, inputs });
          pipeline.select("rgba16float", "depth32float", 64);
          const validation = await device.popErrorScope();
          if (validation) throw Error(label + " " + validation.message);
        }
        return [
          adapter.info.vendor,
          shaders.length,
          "preview, receiver and 4x MSAA programs compiled",
        ];
      },
      { shaders: sources, mesh: meshShader, moduleURL: programPath },
    ),
  );
} finally {
  server.close();
  await browser.close();
}
