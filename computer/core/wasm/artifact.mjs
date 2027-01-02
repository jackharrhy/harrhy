import { createHash } from "node:crypto";
import {
  mkdtempSync,
  readFileSync,
  writeFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { dirname, join } from "node:path";
import assert from "node:assert/strict";
export function executable(bytes) {
  const mod = new WebAssembly.Module(bytes);
  const sections = (name) => WebAssembly.Module.customSections(mod, name);
  assert.equal(sections("wasmedge").length, 0);
  const [data] = sections("fb_data");
  if (!data) return bytes;
  // Validate the terminal custom section before separating the immutable archive.
  const name = Buffer.from("\x07fb_data");
  const count = data.byteLength + name.length;
  const leb = [];
  for (let n = count; n; n >>>= 7) leb.push(n >= 128 ? (n & 127) | 128 : n);
  const header = Buffer.concat([Buffer.from([0, ...leb]), name]);
  const at = bytes.length - count - leb.length - 1;
  assert(bytes.subarray(at, at + header.length).equals(header));
  return bytes.subarray(0, at);
}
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
