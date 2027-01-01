// Compile only the matching repository binaries into private test inputs.
// The original cartridge, its BIOS digest and the browser bundle stay portable.
import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  renameSync,
  rmSync,
  readdirSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";

import { compile, publish, pin, sha } from "../../../core/wasm/aot.mjs";
import { target, cross } from "../../build/target.ts";
const root = "target/migration/wasm";
// Pin inputs to this build, even when multiple games build in parallel.
const stage = process.argv
  .find((arg) => arg.startsWith("--board-stage="))
  ?.slice(14);
const out = join(stage || root, "aot");
const cache = stage
  ? join(dirname(dirname(stage)), ".computer-aot")
  : undefined;
mkdirSync(root, { recursive: true });
mkdirSync(out, { recursive: true });
const run = (file, args) => execFileSync(file, args, { stdio: "inherit" });
const tar = join(
  root,
  target.edge.url.endsWith(".zip") ? "edge.zip" : "edge.tar.gz",
);
if (!existsSync(tar)) {
  const download = mkdtempSync(join(root, ".download-"));
  try {
    const file = join(download, "archive");
    run("curl", ["-fsSL", target.edge.url, "-o", file]);
    if (sha(readFileSync(file)) !== pin)
      throw Error("Unexpected WasmEdge 0.18.0 archive");
    renameSync(file, tar);
  } finally {
    rmSync(download, { recursive: true, force: true });
  }
}
if (sha(readFileSync(tar)) !== pin)
  throw Error("Unexpected WasmEdge 0.18.0 archive");
if (cross) run("unzip", ["-qo", tar, "-d", root]);
else run("tar", ["-xf", tar, "-C", root]);
if (
  process.platform === "linux" &&
  !cross &&
  process.env.COMPUTER_RELEASE === "1"
)
  run("patchelf", [
    "--set-interpreter",
    process.env.NIX_DYNAMIC_LINKER,
    join(root, "bin/wasmedge"),
  ]);
if (process.argv.includes("--runtime")) process.exit(0);

const bundle = process.argv
  .find((arg) => arg.startsWith("--bundle="))
  ?.slice(9);
const boards = process.env.COMPUTER_FIRMWARE_DIR || "target/firmware";
const firmware = stage
  ? process.argv
      .filter((arg) => arg.startsWith("--firmware="))
      .map((arg) => {
        const id = arg.slice(11);
        assert(/^[a-z0-9_]+$/.test(id), "invalid firmware id");
        return id + ".wasm";
      })
  : process.argv.includes("--player") || process.argv.includes("--boards")
    ? readdirSync(boards)
        .filter((f) => f.endsWith(".wasm"))
        .toSorted()
    : [];
if (process.argv.includes("--player")) {
  const dir = join(out, "apps");
  mkdirSync(dir, { recursive: true });
  assert(bundle, "A player requires the published game bundle");
  const { projection } = JSON.parse(
    readFileSync(join(bundle, "boot.json"), "utf8"),
  );
  const ids = new Set();
  for (const { id, cart_sha256 } of projection.apps) {
    assert(/^[a-z0-9_]+$/.test(id) && !ids.has(id));
    ids.add(id);
    const name = id + ".wasm";
    const bytes = readFileSync(join(bundle, "apps", name));
    assert.equal(sha(bytes), cart_sha256, "Mismatched room image " + id);
    publish(join(dir, name), bytes);
  }
  for (const name of readdirSync(dir))
    if (name.endsWith(".wasm") && !ids.has(name.slice(0, -5)))
      rmSync(join(dir, name));
  publish(join(dir, "catalog.txt"), Buffer.from([...ids].join("\n") + "\n"));
}
if (stage) {
  mkdirSync(join(stage, "firmware"));
  mkdirSync(join(stage, "compiled"));
} else if (firmware.length) mkdirSync(join(out, "boards"), { recursive: true });
for (const [id, path] of Object.entries({
  ...Object.fromEntries(
    firmware.map((f) => ["boards/" + f.slice(0, -5), join(boards, f)]),
  ),
  ...(bundle
    ? {
        bios: join(bundle, "host_bios.wasm"),
        validator: join(bundle, "host_validator.wasm"),
        game: join(bundle, "game.wasm"),
      }
    : {
        bios: "hosts/web/host_bios.wasm",
        validator: "hosts/web/host_validator.wasm",
        ...(process.argv.includes("--firmware-only")
          ? {}
          : {
              fixture: join(root, "fixture.wasm"),
              game:
                process.argv
                  .find((arg) => arg.startsWith("--game="))
                  ?.slice(7) ?? assert.fail("supply --game or --bundle"),
            }),
      }),
  ...(process.argv.includes("--player")
    ? {
        stitch: join(bundle, "stitch.wasm"),
      }
    : {}),
})) {
  if (
    process.argv.includes("--firmware-only") &&
    !id.startsWith("boards/") &&
    id !== "bios" &&
    id !== "validator"
  )
    continue;
  const raw = readFileSync(path);
  if (id === "stitch") publish(join(out, "stitch.cart.wasm"), raw);
  const start = performance.now();
  const validator =
    id === "validator" &&
    raw.equals(readFileSync("hosts/web/host_validator.wasm"));
  const { code, image, recipe, hit } = compile(raw, {
    validator,
    store: cache,
  });
  if (id.startsWith("boards/"))
    assert(code.equals(raw), "board image has a separate archive");
  if (bundle && id === "game") {
    let identity = createHash("sha256").update(raw).digest();
    if (code.length === raw.length) {
      const manifest = JSON.parse(readFileSync(join(bundle, "boot.json")));
      const index = readFileSync(join(bundle, "game.index"));
      assert(
        sha(index) === manifest.index_sha256 &&
          sha(code) === manifest.cart_sha256 &&
          index.subarray(32, 64).equals(identity) &&
          existsSync(join(bundle, "game.pack")),
        "published game code or index mismatch",
      );
      identity = index.subarray(0, 32);
      assert(
        identity.toString("hex") === manifest.release_sha256,
        "published game identity mismatch",
      );
      writeFileSync(join(out, "game.index"), index);
    } else if (process.argv.includes("--player")) {
      // Standalone workshop cartridges still arrive with an embedded archive.
      const tmp = mkdtempSync(join(out, "split-"));
      try {
        const index = join(tmp, "game.index");
        run(process.env.COMPUTER_ODIN || "odin", [
          "run",
          "tools/cart/split",
          "-o:speed",
          "-out:" +
            join(tmp, process.platform === "win32" ? "split.exe" : "split"),
          "--",
          path,
          join(bundle, "game.pack"),
          index,
        ]);
        assert(
          readFileSync(index).subarray(0, 32).equals(identity),
          "game changed during packaging",
        );
        renameSync(index, join(out, "game.index"));
      } finally {
        rmSync(tmp, { recursive: true, force: true });
      }
    }
    writeFileSync(join(out, "game.pin"), identity);
  }
  const board = stage && id.startsWith("boards/") ? id.slice(7) + ".wasm" : "";
  const input = board
    ? join(stage, "firmware", board)
    : join(out, id + ".input.wasm");
  const output = board
    ? join(stage, "compiled", board)
    : join(out, id + ".wasm");
  publish(input, code);
  publish(output, image);
  const receipt = {
    id,
    recipe,
    code: sha(code),
    native: sha(image),
    bytes: image.length,
  };
  if (!board)
    publish(output + ".json", Buffer.from(JSON.stringify(receipt) + "\n"));
  console.log(
    JSON.stringify({ ...receipt, hit, elapsedMs: performance.now() - start }),
  );
}
