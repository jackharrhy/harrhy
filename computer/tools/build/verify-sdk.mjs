// git archive expands REVISION. A checkout reads its commit directly.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../../", import.meta.url));
const pin = readFileSync(process.argv[2], "utf8").trim();
const stamp = readFileSync(
  new URL("../../REVISION", import.meta.url),
  "utf8",
).trim();
const actual =
  stamp === "$Format:%H$"
    ? execFileSync("git", ["rev-parse", "HEAD"], {
        cwd: root,
        encoding: "utf8",
      }).trim()
    : stamp;
if (!/^[0-9a-f]{40}$/.test(pin) || actual !== pin) {
  throw Error(
    "Computer revision mismatch. Expected " + pin + ", found " + actual,
  );
}
