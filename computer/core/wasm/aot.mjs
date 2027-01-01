// Build-host cache. Never populate it from cart archives or wire data.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { cpus } from "node:os";
import { dirname, join } from "node:path";
import assert from "node:assert/strict";
import { executable } from "./artifact.mjs";

import { platform, target, cross } from "../../tools/build/target.ts";
export const pin = target.edge.sha256;
const root = "target/migration/wasm";
const generic = process.env.COMPUTER_RELEASE === "1";
const cpu = generic
  ? "generic"
  : [...new Set(cpus().map((c) => c.model))].toSorted();
export const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");

function read(path) {
  try {
    return readFileSync(path);
  } catch (err) {
    if (err.code !== "ENOENT") throw err;
  }
}

// A single rename publishes a complete record, even with concurrent builders.
export function publish(path, bytes) {
  if (read(path)?.equals(bytes)) return;
  const tmp = mkdtempSync(join(dirname(path), ".publish-"));
  try {
    writeFileSync(join(tmp, "data"), bytes);
    renameSync(join(tmp, "data"), path);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

export function compile(
  raw,
  { validator = false, store = join(root, "objects") } = {},
) {
  const code = executable(raw);
  // Only the exact, build-owned transaction validator runs without fuel.
  if (validator)
    assert(code.equals(readFileSync("hosts/web/host_validator.wasm")));
  const flags = [
    "--interruptible",
    ...(generic ? ["--generic-binary"] : []),
    ...(validator ? [] : ["--enable-gas-measuring"]),
    "--optimize",
    "3",
  ];
  const recipe = sha(JSON.stringify([platform, cpu, pin, flags, sha(code)]));
  const path = join(store, recipe + ".aot");
  const cached = read(path);
  const valid = (image) =>
    image.length > code.length && image.subarray(0, code.length).equals(code);
  if (cached) {
    const image = cached.subarray(64);
    if (
      valid(image) &&
      cached.toString("hex", 0, 32) === recipe &&
      cached.toString("hex", 32, 64) === sha(image)
    )
      return { code, image, recipe, hit: true };
  }
  mkdirSync(store, { recursive: true, mode: 0o700 });
  const tmp = mkdtempSync(join(store, ".compile-"));
  try {
    const input = join(tmp, "source.wasm"),
      output = join(tmp, "image.wasm");
    writeFileSync(input, code);
    const exe = join(
      root,
      "bin",
      platform === "win32-x64" ? "wasmedge.exe" : "wasmedge",
    );
    execFileSync(
      cross ? "wine" : exe,
      [...(cross ? [exe] : []), "compile", ...flags, input, output],
      { stdio: "inherit" },
    );
    const image = readFileSync(output);
    assert(valid(image), "bad compiler output");
    publish(
      path,
      Buffer.concat([Buffer.from(recipe + sha(image), "hex"), image]),
    );
    return { code, image, recipe, hit: false };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
