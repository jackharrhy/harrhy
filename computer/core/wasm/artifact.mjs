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
