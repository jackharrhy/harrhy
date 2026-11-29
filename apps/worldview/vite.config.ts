import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";
import { localFixturesPlugin } from "./scripts/local-fixtures.ts";

const localRoot =
  process.env.HARRHY_MAPS_LOCAL_FIXTURE_ROOT ??
  fileURLToPath(new URL("./local", import.meta.url));
const localPort = Number(process.env.HARRHY_MAPS_LOCAL_FIXTURE_PORT ?? 8793);

export default defineConfig({
  publicDir: false,
  server: { host: "127.0.0.1", port: localPort, strictPort: true },
  plugins: [localFixturesPlugin(localRoot)],
});
