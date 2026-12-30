// Node verification tools that launch a bare browser need the same JS as an
// export. Build once per process, even when a suite records multiple carts.
import { execFileSync } from "node:child_process";

let built = false;
export function buildBrowserHost() {
  if (built) return;
  execFileSync(process.execPath, ["scripts/build.mjs"], {
    cwd: new URL("../", import.meta.url),
    stdio: ["ignore", process.stderr, process.stderr],
  });
  built = true;
}
