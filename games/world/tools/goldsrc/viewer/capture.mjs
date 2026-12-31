// Offline stills from the ComputerJack WebGPU presenter. Playwright fulfils
// requests in memory, so no HTTP server, credentials or media are published.
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { chromium } from "playwright-core";
import { build } from "vite";

import { parseArgs } from "node:util";
const {
  values,
  positionals: [shader, cameras, destination, bsp, ...assets],
} = parseArgs({
  options: {
    "xash-lighting": { type: "boolean" },
    "no-pvs": { type: "boolean" },
  },
  allowPositionals: true,
});
const archives = assets.filter((path) => !path.toLowerCase().endsWith(".spr"));
const sprites = assets.filter((path) => path.toLowerCase().endsWith(".spr"));
if (!bsp)
  throw Error(
    "Expected SHADER.wgsl CAMERAS.json NEW_FOLDER MAP.bsp [WAD or SPR ...] [--xash-lighting] [--no-pvs]",
  );
const poses = JSON.parse(readFileSync(cameras, "utf8"));
const root = resolve(import.meta.dirname, "../../../../..");
const width = 2560,
  height = 1440;
const bundle = await build({
  configFile: false,
  logLevel: "error",
  build: {
    lib: {
      entry: join(import.meta.dirname, "preview.ts"),
      formats: ["es"],
      fileName: "preview",
    },
    write: false,
  },
});
const js = (Array.isArray(bundle) ? bundle[0] : bundle).output[0].code;
const files = new Map([
  [
    "/",
    "<!doctype html><style>* { margin:0 } canvas { position:absolute; inset:0 }</style><canvas id='cj'></canvas>",
  ],
  ["/preview.js", js],
  ["/map", readFileSync(bsp)],
  ["/goldsrc.wgsl", readFileSync(shader)],
]);
archives.forEach((path, i) => files.set("/wad/" + i, readFileSync(path)));
const spriteNames = sprites.map((path) => basename(path).toLowerCase());
if (new Set(spriteNames).size !== sprites.length)
  throw Error("Duplicate sprite basename");
sprites.forEach((path, i) => files.set("/sprite/" + i, readFileSync(path)));
for (const name of [
  "surfaces",
  "optics",
  "clip",
  "mesh",
  "compute",
  "storage",
  "linear",
  "grid",
  "mipmap",
  "indirect",
]) {
  const file = name + ".wgsl";
  files.set(
    "/" + file,
    readFileSync(join(root, "computer/core/shaders/gen", file)),
  );
}
mkdirSync(destination);
const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: ["--enable-unsafe-webgpu"],
});
try {
  const page = await browser.newPage({
    viewport: { width, height },
    deviceScaleFactor: 1,
  });
  const origin = "http://localhost:42121";
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (url.origin !== origin || !files.has(path)) return route.abort();
    return route.fulfill({
      contentType:
        path === "/"
          ? "text/html"
          : path.endsWith(".js")
            ? "text/javascript"
            : "application/octet-stream",
      body: files.get(path),
    });
  });
  await page.goto(origin);
  const stats = await page.evaluate(
    async ({ count, names, lighting, pvs }) => {
      const { createPreview } = await import("/preview.js");
      // oxlint-disable-next-line unicorn/consistent-function-scoping -- Playwright serializes this closure into the page.
      const bytes = async (path) =>
        new Uint8Array(await (await fetch(path)).arrayBuffer());
      const spriteImages = new Map(
        await Promise.all(
          names.map(async (name, i) => [name, await bytes("/sprite/" + i)]),
        ),
      );
      const canvas = document.querySelector("#cj");
      canvas.width = innerWidth;
      canvas.height = innerHeight;
      const preview = await createPreview(
        canvas,
        await bytes("/map"),
        await Promise.all(
          Array.from({ length: count }, (_, i) => bytes("/wad/" + i)),
        ),
        (file) => fetch("/" + file).then((r) => r.text()),
        { sprites: spriteImages, lighting },
      );
      window.snap = async (camera, renderer) => {
        const result = await preview.draw(camera, renderer === "lm", 0, pvs);
        await new Promise((r) =>
          requestAnimationFrame(() => requestAnimationFrame(r)),
        );
        return result;
      };
      return { ...preview.stats, lighting, pvs };
    },
    {
      count: archives.length,
      names: spriteNames,
      lighting: values["xash-lighting"] ? "xash" : "computerjack",
      pvs: !values["no-pvs"],
    },
  );
  const views = {};
  for (const [name, camera] of Object.entries(poses)) {
    if (!/^[a-zA-Z0-9_-]+$/.test(name)) throw Error("Invalid view name");
    for (const renderer of ["cj", "lm"]) {
      const result = await page.evaluate(
        (args) => window.snap(...args),
        [camera, renderer],
      );
      if (renderer === "cj") views[name] = result;
      await page.screenshot({
        path: join(destination, name + "-" + renderer + ".png"),
      });
    }
  }
  writeFileSync(
    join(destination, "capture.json"),
    JSON.stringify({ width, height, poses, stats, views }, null, 2),
  );
  console.log(stats);
} finally {
  await browser.close();
}
