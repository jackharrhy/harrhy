// Diagnostic for a trusted, import-free Orbit module. The paired display
// and this child each validate the submission, as in the Go host.
import assert from "node:assert/strict";
import { readFileSync, readSync, writeSync } from "node:fs";
import type {
  GuestExports,
  ValidatorExports,
} from "../../../../../hosts/web/src/abi.ts";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export function orbit() {
  const module = new WebAssembly.Module(readFileSync("orbit.wasm"));
  const cart = new WebAssembly.Instance(module)
    .exports as unknown as GuestExports;
  const validator = new WebAssembly.Instance(
    new WebAssembly.Module(readFileSync("host_validator.wasm")),
  ).exports as unknown as ValidatorExports;
  const [bom] = WebAssembly.Module.customSections(module, "footbag.bom");
  assert(bom && bom.byteLength === 144 && validator.memory_limits(4096, 65536));
  new Uint8Array(
    validator.memory.buffer,
    validator.staging_ptr(),
    bom.byteLength,
  ).set(new Uint8Array(bom));
  assert.equal(
    validator.bom_validate_and_provision(
      bom.byteLength,
      cart.memory.buffer.byteLength / 65536,
      65535,
      0x3fffff,
      1,
      960,
      600,
      8,
    ),
    0,
  );
  assert.equal(
    cart.fe_wasm_configure(
      validator.prov_ram_bytes(),
      validator.prov_tx_bytes(),
    ),
    0,
  );
  assert.equal(cart.fe_wasm_init(), 0);
  const src = cart.fe_wasm_tick_in_ptr(),
    dst = cart.fe_wasm_cmd_buf_ptr();
  const cap = cart.fe_wasm_cmd_buf_cap();
  let tick = 0;
  return (rx: Buffer) => {
    assert(
      rx.length <= cart.fe_wasm_tick_in_cap() && rx.readUInt32LE() === tick,
    );
    new Uint8Array(cart.memory.buffer, src, rx.length).set(rx);
    const n = cart.fe_wasm_tick(tick++);
    assert(n > 0 && n <= cap && n <= 1048576 && n % 16 === 0);
    const tx = Buffer.from(cart.memory.buffer, dst, n);
    assert(n <= validator.staging_cap());
    new Uint8Array(validator.memory.buffer, validator.staging_ptr(), n).set(tx);
    const count = validator.tx_prepare(n);
    assert(count >= 0 && validator.tx_commit() === count, "invalid commands");
    return tx;
  };
}
function receive(b: Buffer) {
  for (let i = 0; i < b.length;) {
    const n = readSync(0, b, i, b.length - i, null);
    if (!n && !i) return false;
    assert(n);
    i += n;
  }
  return true;
}
if (resolve(process.argv[1]!) === fileURLToPath(import.meta.url)) {
  const step = orbit(),
    prefix = Buffer.alloc(4);
  while (receive(prefix)) {
    const n = prefix.readUInt32LE();
    assert(n >= 80 && n <= 15440);
    const rx = Buffer.alloc(n);
    assert(receive(rx));
    const child = step(rx);
    prefix.writeUInt32LE(child.length);
    for (const data of [prefix, child])
      for (let i = 0; i < data.length;)
        i += writeSync(1, data, i, data.length - i);
  }
}
