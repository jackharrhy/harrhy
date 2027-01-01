// Rebuild the local registry, then check the actual images given to the browser.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { desktopApps, manifest } from "../../build/native.ts";

const [bundle = "target/desktop/play", expected] = process.argv.slice(2);
const dir = mkdtempSync("target/check-dsp-");
try {
  const apps = desktopApps().filter((id) =>
    existsSync(`carts/${id}/dsp/kernel.odin`),
  );
  assert.ok(apps.length, "No DSP kernels in the desktop catalog");
  manifest(
    dir,
    apps.map((id) => "carts/" + id),
  );
  const catalog = createHash("sha256");
  for (const id of apps) {
    const kernel = readFileSync(`carts/${id}/dsp.wasm`);
    const image = readFileSync(join(bundle, "apps", id + ".wasm"));
    assert.ok(
      image.includes(kernel),
      `${id} does not embed the locally rebuilt kernel`,
    );
    const digest = createHash("sha256").update(kernel).digest("hex");
    console.log(id, digest, kernel.length);
    catalog.update(id + " " + digest + "\n");
  }
  const digest = catalog.digest("hex");
  console.log("catalog", digest, apps.length);
  if (expected)
    assert.equal(
      digest,
      expected,
      "DSP catalog differs from the reference build",
    );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
