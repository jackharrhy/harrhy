import { readFileSync } from "node:fs";
import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite";
import { harrhyFormalWatch } from "./vite-plugin-formal.ts";

export default defineConfig({
  publicDir: "public",
  plugins: [harrhyFormalWatch(), cloudflare()],
  environments: {
    client: {
      build: {
        outDir: "dist/client",
        emptyOutDir: true,
        rollupOptions: {
          plugins: [
            {
              name: "shared-ui-fonts",
              generateBundle() {
                for (const file of [
                  "InterVariable.woff2",
                  "InterVariable-Italic.woff2",
                  "ibm-plex-mono-latin.woff2",
                  "Inter-OFL.txt",
                  "IBM-Plex-Mono-OFL.txt",
                ]) {
                  this.emitFile({
                    type: "asset",
                    fileName: `fonts/${file}`,
                    source: readFileSync(
                      new URL(
                        `../../packages/ui/src/fonts/${file}`,
                        import.meta.url,
                      ),
                    ),
                  });
                }
              },
            },
          ],
          preserveEntrySignatures: "exports-only",
          input: {
            "telemetry-beacon": "src/client/telemetry-beacon.ts",
            "api-docs-client": "src/client/api-docs-client.ts",
            "auth-doodle-client": "src/client/auth-doodle-client.ts",
            "garden-client": "src/client/garden-client.ts",
            "site-editor-client": "src/client/site-editor-client.ts",
            "harbour-client": "src/client/harbour-client.ts",
            "harbour-islands": "src/client/harbour-islands.tsx",
            "ui-islands": "src/client/ui-islands.tsx",
            "harbour-manage-client": "src/client/harbour-manage-client.ts",
            "eightmb-client": "src/plugins/8mb/client/main.ts",
            "ref-canvas-client": "src/plugins/ref/client.tsx",
            "ref-thumb-worker": "src/plugins/ref/thumb-worker.ts",
            "fourm-client": "src/client/fourm/app.ts",
            "fourm-codemirror": "src/client/fourm/codemirror.ts",
            "fourm-htmx": "src/client/fourm/htmx.ts",
            "plow-client": "src/client/plow-client.tsx",
            "plow-replay-client": "src/client/plow-replay-client.ts",
            "map-client": "src/client/map-client.tsx",
            "artbin-client": "src/client/artbin-client.tsx",
            "sluggers-client": "src/client/sluggers-client.tsx",
          },
          output: {
            entryFileNames: "assets/[name].js",
            chunkFileNames: "assets/[name]-[hash].js",
          },
        },
      },
    },
  },
});
