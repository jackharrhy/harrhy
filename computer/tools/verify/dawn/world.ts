// Exercise the delivered player outside the checkout so a development
// installation cannot silently provide missing cartridges or shader assets.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const [directory, digest, capture] = process.argv.slice(2);
if (!directory || !/^[0-9a-f]{64}$/.test(digest))
  throw Error(
    "Usage: node tools/verify/dawn/world.ts PLAYER_DIR PLAY_SHA256 [FRAME.bgra]",
  );
const root = resolve(directory);
execFileSync(
  process.execPath,
  ["tools/verify/release.ts", join(root, "play"), digest],
  { stdio: "inherit" },
);

const backends: Record<string, string> = {
  darwin: "Metal",
  linux: "Vulkan",
  win32: "Dx12",
};
const backend = backends[process.platform];
assert(backend, "Unsupported player platform");
const scratch = mkdtempSync(join(tmpdir(), "world-proof-"));
try {
  const frame = capture ? resolve(capture) : join(scratch, "frame.bgra");
  const log = execFileSync(
    join(root, process.platform === "win32" ? "player.exe" : "player"),
    [
      "--headless",
      "--map",
      "workshop",
      "--resolution",
      "960x540",
      "--quit-after",
      "48",
      "--profile",
      "--capture-bgra",
      frame,
    ],
    {
      cwd: scratch,
      encoding: "utf8",
      timeout: 120_000,
      stdio: ["ignore", "pipe", "inherit"],
      env: {
        ...process.env,
        COMPUTER_ENGINE_DIR: "",
        COMPUTER_PROJECT_DIR: "",
        COMPUTER_STITCH_PROFILE: "",
        COMPUTER_DATA_DIR: scratch,
        SDL_AUDIO_DRIVER: "dummy",
      },
    },
  );
  process.stdout.write(log);
  const boot = log.split("\n").find((line) => line.startsWith("boot native "));
  assert(
    boot?.includes(" workshop ") && boot.includes(" " + backend + " "),
    boot,
  );
  assert.doesNotMatch(
    boot,
    /swiftshader|llvmpipe|software adapter|basic render driver/i,
  );
  const links =
    /stitch linked true native_validator true native_children (\d+) native_dsp (\d+)/.exec(
      log,
    );
  const wall =
    /display [1-9]\d* visible ([1-9]\d*) faults 0 links [1-9]\d* processors ([1-9]\d*)/.exec(
      log,
    );
  assert(links && wall, "Workshop wall or native validation failed");
  assert.equal(links[1], wall[1], "A wall cart fell back to Wasm");
  assert.equal(links[2], wall[2], "A DSP kernel fell back to Wasm");
  const pixels = readFileSync(frame);
  assert.equal(pixels.length, 960 * 540 * 4);
  assert(
    pixels.some((byte, i) => byte !== pixels[i % 4]),
    "Solid frame",
  );
  assert(
    log.includes("BGRA " + createHash("sha256").update(pixels).digest("hex")),
  );
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
