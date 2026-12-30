import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { crc32 } from "node:zlib";
import { expect, test } from "vitest";
import { boot } from "../src/machine.ts";

const bytes = (file: string) => Uint8Array.from(readFileSync(file));
const cart_path = "apps/adder.wasm";
const cart = bytes(cart_path);
const files = {
  bios: bytes("host_bios.wasm").buffer,
  validator: bytes("host_validator.wasm").buffer,
  cart: cart.buffer,
};
const manifest = {
  id: "adder",
  cart_path,
  cart_bytes: cart.length,
  cart_sha256: createHash("sha256").update(cart).digest("hex"),
  cart_crc32: crc32(cart),
};
const options = {
  hasWebGpu: false,
  dispW: 480,
  dispH: 320,
  grantedAuthority: 8,
};
const input = { softwareFallback: true };

test("boots firmware and commits a complete software frame without WebGPU", async () => {
  const vm = await boot(files, manifest, options);
  vm.tickPrepare(input);
  const frame = vm.tickCommit(input);
  expect(frame.rgbaUploads).toHaveLength(1);
  const image = frame.rgbaUploads[0];
  expect(image.rgba.length).toBe(image.w * image.h * 4);
  expect(image.rgba.some((v) => v !== 0)).toBe(true);
});

test("a discarded transaction cannot be committed and an unchanged adder goes idle", async () => {
  const vm = await boot(files, manifest, options);
  vm.tickPrepare(input);
  expect(() => vm.tickPrepare(input)).toThrow(/overlapping tickPrepare/);
  vm.tickDiscard();
  expect(() => vm.tickCommit(input)).toThrow(/without active tickPrepare/);
  expect(vm.tickPrepare(input).idle).toBe(true);
});

test("rejects a manifest with the wrong cart length before executing it", async () => {
  await expect(
    boot(files, { ...manifest, cart_bytes: cart.length + 1 }, options),
  ).rejects.toThrow(/cart_bytes mismatch/);
});
