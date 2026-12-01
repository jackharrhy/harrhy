import { defineConfig } from "vite";

export default defineConfig({
  publicDir: "public",
  build: {
    outDir: "dist/client",
    emptyOutDir: true,
    rollupOptions: {
      input: {
        "space-client": "src/client/space-client.ts",
        "garden-client": "src/client/garden-client.ts",
        "site-editor-client": "src/client/site-editor-client.ts",
        "world-fleet-client": "src/client/world-fleet-client.ts",
        "eightmb-client": "src/plugins/8mb/client/main.ts",
      },
      output: {
        entryFileNames: "assets/[name].js",
        chunkFileNames: "assets/[name]-[hash].js",
      },
    },
  },
});
