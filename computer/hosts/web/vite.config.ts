import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { crc32 } from "node:zlib";
import { resolve } from "node:path";
import { defineConfig } from "vite";
import { serve } from "./scripts/serve.ts";

const here = (...parts: string[]) => resolve(import.meta.dirname, ...parts);
const files = readFileSync(here("files.tsv"), "utf8")
  .trim()
  .split("\n")
  .map((row) => row.split("\t")[0]);
const scripts = files.filter((name) => name.endsWith(".js"));
const entries = Object.fromEntries(
  scripts.map((file) => [
    file.slice(0, -3),
    here("src", file.slice(0, -3) + ".ts"),
  ]),
);

export default defineConfig({
  base: "./",
  server: {
    headers: {
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "require-corp",
    },
  },
  resolve: { alias: { "/gallery.js": here("src/gallery.ts") } },
  publicDir: false,
  build: {
    target: "es2023",
    modulePreload: false,
    rolldownOptions: {
      // The offscreen entry is staged only for Stitch-link, outside the browser manifest.
      input: {
        ...entries,
        headless: here("src/headless.ts"),
        index: here("index.html"),
      },
      preserveEntrySignatures: "strict",
      output: {
        preserveModules: true,
        preserveModulesRoot: "src",
        entryFileNames: "[name].js",
        chunkFileNames: "[name].js",
      },
    },
  },
  plugins: [
    {
      name: "computer-host",
      // The entry graph is inspectable before Odin has built the display cart.
      config() {
        const cartridge = readFileSync(here("apps/displays.wasm"));
        return {
          define: {
            __DISPLAY_CART__: JSON.stringify({
              id: "displays",
              cart_path: "apps/displays.wasm",
              cart_sha256: createHash("sha256").update(cartridge).digest("hex"),
              cart_crc32: crc32(cartridge),
              cart_bytes: cartridge.length,
            }),
          },
        };
      },
      writeBundle(_, bundle) {
        const expected = [...scripts, "index.html", "headless.js"].toSorted();
        const actual = Object.keys(bundle).toSorted();
        if (actual.join() !== expected.join()) {
          this.error(
            "Browser assets disagree with files.tsv. Emitted " +
              actual.join(", "),
          );
        }
      },
      configureServer(server) {
        const shaders = serve(here("../../core/shaders/gen"));
        const game = process.env.COMPUTER_WEB_BUNDLE;
        const media = game && serve(resolve(game));
        server.middlewares.use((req, res, next) => {
          const path = req.url?.split("?")[0] ?? "";
          if (path.endsWith(".wgsl") && files.includes(path.slice(1)))
            return shaders(req, res, next);
          if (path === "/apps/displays.wasm") return next();
          if (
            media &&
            /^\/(boot\.json|system\.pack|stitch\.wasm|game\.(index|patch|wasm|pack)|[\da-f]{64}\.fbrom|apps\/[\w.-]+|[\w-]+\.fgs1)$/.test(
              path,
            )
          )
            return media(req, res, next);
          next();
        });
      },
    },
  ],
});
