import { defineConfig } from "vite";

export default defineConfig({
  publicDir: "public",
  build: {
    outDir: "dist/client",
    emptyOutDir: true,
    rollupOptions: {
      input: {
        "garden-client": "src/client/garden-client.ts",
        "site-editor-client": "src/client/site-editor-client.ts",
        "harbour-manage-client": "src/client/harbour-manage-client.ts",
        "eightmb-client": "src/plugins/8mb/client/main.ts",
      },
      output: {
        entryFileNames: "assets/[name].js",
        chunkFileNames: "assets/[name]-[hash].js",
      },
    },
  },
});
