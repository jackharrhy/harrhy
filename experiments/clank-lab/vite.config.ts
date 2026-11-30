import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  oxc: { jsx: { runtime: "automatic", importSource: "remix/component" } },
  worker: { format: "es" },
  optimizeDeps: { exclude: ["unkernel"] },
  preview: {
    host: "127.0.0.1",
    strictPort: true,
    port: 18263,
    headers: {
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "require-corp",
      "Content-Security-Policy":
        "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'",
    },
  },
  build: { target: "esnext" },
});
