// Only the locally built catalog can acquire native execution receipts.
// Never sign an override supplied through a game or an external app directory.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [bundle, output, ...extras] = process.argv.slice(2);
const ids = readFileSync("carts/catalog.txt", "utf8").trim().split(/\s+/);
const desktop = extras[0] === "--desktop";
if (desktop) extras.shift();
if (extras.length && !desktop) throw Error("Unexpected native program");
for (const id of [...ids, ...extras, "stitch"]) {
  if (!/^[a-z0-9_-]+$/.test(id)) throw Error("Invalid native program id");
  const stitch = id === "stitch";
  const path = stitch ? "stitch.wasm" : `apps/${id}.wasm`;
  const image = join(bundle, path);
  if (!readFileSync(image).equals(readFileSync(join("hosts/web", path))))
    throw Error(`Native program mismatch for ${id}`);
  execFileSync(
    process.execPath,
    [
      "hosts/native/computer/install.mjs",
      id,
      (extras.includes(id) ? "target/rack/generated/" : "carts/") + id,
      image,
      "sdk/fb_ripple.c",
      "--out=" + output,
      ...(desktop ? [] : ["--receipt-only"]),
      ...(stitch ? ["--events", "carts/stitch/stitch_panes.c"] : []),
    ],
    { stdio: "inherit" },
  );
}
