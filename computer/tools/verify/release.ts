// Hash the whole published tree, including workers, shader sources and paged data.
// boot.json identifies the game cartridge, not all the files that deliver it.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import type { ValidatorExports } from "../../hosts/web/src/abi.ts";
import { openMedia, parseFgs1Mount } from "../../hosts/web/src/machine.ts";

const sha = (data: Uint8Array | string) =>
  createHash("sha256").update(data).digest("hex");

function inventory(dir: string) {
  const files = new Map<string, string>();
  for (const file of readdirSync(dir, {
    recursive: true,
    withFileTypes: true,
  })) {
    if (file.isDirectory()) continue;
    assert(file.isFile(), "Unexpected link or special file: " + file.name);
    const path = join(file.parentPath, file.name);
    const name = relative(dir, path).split(sep).join("/");
    const bytes = readFileSync(path);
    if (name.endsWith(".wasm"))
      assert(WebAssembly.validate(bytes), "Invalid Wasm: " + name);
    files.set(name, sha(bytes));
  }
  const boot = JSON.parse(readFileSync(join(dir, "boot.json"), "utf8"));
  const index = readFileSync(join(dir, "game.index"));
  assert.equal(files.get("game.index"), boot.index_sha256, "game.index");
  assert.equal(
    files.get("game.wasm"),
    index.subarray(32, 64).toString("hex"),
    "game.wasm",
  );
  assert.equal(
    index.subarray(0, 32).toString("hex"),
    boot.release_sha256,
    "World release",
  );
  // Ask the real browser reader to authenticate every leaf, including cold mips.
  const bytes = readFileSync(join(dir, "game.pack"));
  const pack = openMedia(
    index.subarray(64, 112),
    "game.pack",
    (_, at, count, total) => {
      assert.equal(BigInt(bytes.length), total, "game.pack extent");
      return bytes.subarray(Number(at), Number(at) + count);
    },
  );
  const page = BigInt(index.readUInt32LE(68));
  const probe = new Uint8Array(1);
  for (let at = 0n; at < pack.size; at += page)
    assert.equal(pack.read(at, probe), 1, "game.pack page " + at);
  const required = new Set([
    "apps/displays.wasm",
    "boot.json",
    "game.index",
    "game.wasm",
    "game.pack",
  ]);
  for (const row of readFileSync("hosts/web/files.tsv", "utf8")
    .trim()
    .split(/\r?\n/))
    required.add(row.split("\t")[0]);
  for (const cart of [
    boot,
    boot.projection,
    boot.desktop,
    ...boot.projection.apps,
    ...boot.desktop.apps,
  ]) {
    assert(files.has(cart.cart_path), "Missing cart: " + cart.cart_path);
    assert.equal(files.get(cart.cart_path), cart.cart_sha256, cart.cart_path);
    required.add(cart.cart_path);
  }
  assert.deepEqual(
    new Set(files.keys()),
    required,
    "Incomplete or unexpected release files",
  );
  return files;
}

// Compare the linked player's generated limits and room bytes with the
// verified cartridge before compiling any target-specific code.
async function checkStage(dir: string, stage: string) {
  const packed = readFileSync(join(dir, "game.pack"));
  const index = readFileSync(join(dir, "game.index"));
  const validator = await WebAssembly.instantiate(
    readFileSync(join(dir, "host_validator.wasm")),
    {},
  );
  const mount = parseFgs1Mount(
    index.subarray(112),
    validator.instance.exports as unknown as ValidatorExports,
  );
  const rooms = readdirSync(join(stage, "assets"))
    .filter((name) => name.endsWith(".fbr"))
    .map((name) => "assets/" + name);
  const shipped = Array.from(mount.keys()).filter(
    (name) => name.startsWith("assets/") && name.endsWith(".fbr"),
  );
  assert(shipped.length, "No rooms in World cartridge");
  assert.deepEqual(rooms.toSorted(), shipped.toSorted(), "Native room list");
  for (const name of ["config/profile.odin", ...rooms]) {
    const span = mount.get(name.startsWith("config/") ? "src/" + name : name);
    assert(span && span.length === 8, "Missing " + name);
    const entry = Buffer.from(span);
    const start = entry.readUInt32LE(0);
    const end = start + entry.readUInt32LE(4);
    assert(
      BigInt(end) <= index.readBigUInt64LE(72),
      "Invalid span for " + name,
    );
    assert(
      packed.subarray(start, end).equals(readFileSync(join(stage, name))),
      "Native bake differs for " + name,
    );
  }
}

const [first, second, flag, stage, ...extra] = process.argv.slice(2);
if (
  !first ||
  (flag !== undefined &&
    (flag !== "--check-stage" ||
      !stage ||
      !second ||
      !/^[0-9a-f]{64}$/.test(second) ||
      extra.length))
)
  throw Error(
    "Usage: node tools/verify/release.ts PLAY [OTHER_PLAY | SHA256 [--check-stage STAGED_CART]]",
  );
const a = inventory(first);
const list = Array.from(a.keys())
  .toSorted()
  .map((name) => [name, a.get(name)]);
const digest = sha(JSON.stringify(list));
if (second) {
  if (/^[0-9a-f]{64}$/.test(second))
    assert.equal(digest, second, "Transferred release");
  else {
    const b = inventory(second);
    const differences = [...new Set([...a.keys(), ...b.keys()])].filter(
      (name) => a.get(name) !== b.get(name),
    );
    assert.deepEqual(
      differences,
      [],
      "Non-reproducible release files: " + differences.join(", "),
    );
  }
}
if (stage) await checkStage(first, stage);
console.log(`${digest}  ${a.size} files`);
