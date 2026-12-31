// Online smoke test. Stage only the saved camera metadata. Tile decoding,
// clipping, layout, typography and GPU validation all run in the native cart.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
  rmSync,
} from "node:fs";
import { resolve, join } from "node:path";

process.chdir(resolve(import.meta.dirname, "../.."));
const temp = mkdtempSync(resolve("target/atlas-check-"));
const boot = join(temp, "boot.kv3");
const desktop = process.env.ATLAS_DESKTOP;
const maps = join(temp, "data/maps/test");
try {
  // The SDK supplies the cart's foreign symbols only during a cart build.
  // Test the pure camera without linking a second copy of the host.
  const camera = join(temp, "camera");
  mkdirSync(camera);
  copyFileSync("carts/atlas/camera.odin", join(camera, "camera.odin"));
  copyFileSync(
    "tools/atlas/tests/camera_test.odin",
    join(camera, "camera_test.odin"),
  );
  execFileSync(
    process.env.COMPUTER_ODIN || "odin",
    [
      "test",
      camera,
      "-vet",
      "-strict-style",
      "-out:" +
        join(temp, process.platform === "win32" ? "tests.exe" : "tests"),
      ...(process.platform === "darwin"
        ? ["-extra-linker-flags:-fuse-ld=/usr/bin/ld"]
        : []),
    ],
    { stdio: "inherit" },
  );
  mkdirSync(maps, { recursive: true });
  writeFileSync(boot, '{ program = "stitch" route = "/tiles/atlas" }');
  writeFileSync(join(maps, "map.fmap"), "");
  const frames = new Set<string>();
  for (const [lat, lon, zooms] of [
    [47.56055, -52.7112, [19, 17, 16, 15, 14, 13, 12, 9, 2]],
    [40.742, -73.99, [15]],
    [48.86, 2.34, [15, 14, 13]],
  ] as const) {
    for (const z of zooms) {
      const size =
        4 *
        Math.round(
          (100 * 156543.033928 * Math.cos((lat * Math.PI) / 180)) / 2 ** z,
        );
      writeFileSync(
        join(maps, "survey.json"),
        JSON.stringify({ lat, lon, size }),
      );
      let loaded = false;
      for (const ticks of [1500, 30000, 150000]) {
        const path = join(temp, lat + "-" + z + "-" + ticks);
        const log = execFileSync(
          desktop || resolve("target/desktop/player"),
          [
            ...(desktop ? ["desktop"] : []),
            "--boot",
            boot,
            "--headless",
            String(ticks),
          ],
          {
            env: {
              ...process.env,
              ATLAS_PROJECT: temp,
              COMPUTER_STITCH_PROFILE: "",
              COMPUTER_CAPTURE_BGRA: path,
            },
            timeout: 45000,
            encoding: "utf8",
          },
        );
        assert.match(log, /faults 0 .*native panes 1/);
        const pixels = readFileSync(path);
        assert.equal(pixels.length, 1280 * 800 * 4);
        // Require actual map inks inside the undimmed selection. A valid
        // frame with only the picker chrome used to pass this smoke test.
        const inks = new Set([
          0x344434, 0x493420, 0x413b34, 0x56504b, 0x48423c, 0x706960, 0xae9c86,
        ]);
        let hits = 0;
        for (let y = 220; y < 590; y++)
          for (let x = 300; x < 660; x++) {
            const i = (y * 1280 + x) * 4;
            if (
              inks.has(pixels.readUIntLE(i, 3)) ||
              inks.has((pixels[i] << 16) | (pixels[i + 1] << 8) | pixels[i + 2])
            )
              hits++;
          }
        if (hits < 40) continue;
        const digest = log.match(/BGRA ([a-f0-9]+)/)?.[1];
        assert(digest && !frames.has(digest), "Missing or repeated frame");
        frames.add(digest);
        console.log(lat, lon, z, hits, digest.slice(0, 12));
        loaded = true;
        break;
      }
      assert(loaded, "Missing map at " + [lat, lon, z].join(", "));
    }
  }
} finally {
  rmSync(temp, { recursive: true, force: true });
}
