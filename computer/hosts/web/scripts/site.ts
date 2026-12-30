import { build } from "vite";
import { resolve } from "node:path";

const outDir = process.argv[2];
if (!outDir) throw Error("expected a release site directory");
await build({
  configFile: false,
  publicDir: false,
  build: {
    outDir,
    emptyOutDir: false,
    rolldownOptions: {
      input: {
        telemetry: resolve("../app/public/telemetry_client.ts"),
        hacky: resolve("../app/public/hacky.ts"),
        workbench: resolve("../board/src/board.css"),
        board: resolve("../board/src/board.ts"),
        app: resolve("../app/public/app.css"),
      },
      output: {
        entryFileNames: "[name].js",
        assetFileNames: "[name][extname]",
      },
    },
  },
});
