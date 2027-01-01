import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { crc32 } from "node:zlib";
import { expect, test, vi } from "vitest";
import { boot, loadLibrary } from "../src/machine.ts";
import { FE_SYS_CJ, type BiosExports } from "../src/abi.ts";

test("one host image backs font roles without embedding outlines in applications", async () => {
  const archive = bytes("system.fgs1");
  vi.stubGlobal(
    "fetch",
    async (url: URL) =>
      new Response(url.pathname === "/system.fgs1" ? archive : files.validator),
  );
  try {
    const tree = await loadLibrary("https://computer.invalid/");
    const roles = ["ui", "bold", "italic", "mono", "mono-bold"];
    const sheets = roles.map((role) => {
      const file = tree.get("lib/font/" + role + ".fvec")!;
      expect(file.length).toBeGreaterThan(0);
      expect(tree.get("mnt/font/" + role + ".fvec")).toBe(file);
      return file;
    });
    expect(new Set(sheets.map((f) => f.buffer)).size).toBe(1);
    expect(
      new Set(sheets.map((f) => createHash("sha256").update(f).digest("hex")))
        .size,
    ).toBe(roles.length);
    const rom = tree.get("lib/bitmap/spleen")!;
    expect(rom.length).toBe(95 * 24);
    const unicode = readFileSync("../../sdk/odin/vector/unicode/glyphs.bin");
    expect(tree.get("lib/bitmap/unifont")?.length).toBe(48);
    for (const app of [
      "stitch.wasm",
      "apps/ay_voice.wasm",
      "apps/pattern.wasm",
      "apps/editor.wasm",
      "apps/displays.wasm",
    ]) {
      const code = readFileSync(app);
      expect(code.includes(rom.subarray(0, 95 * 16)), app).toBe(false);
      expect(code.includes(unicode.subarray(0, 4096)), app).toBe(false);
      for (const sheet of sheets) expect(code.includes(sheet), app).toBe(false);
    }
  } finally {
    vi.unstubAllGlobals();
  }
});

const bytes = (file: string) => Uint8Array.from(readFileSync(file));
const cart_path = "apps/adder.wasm";
const cart = bytes(cart_path);
const files = {
  bios: bytes("host_bios.wasm").buffer,
  validator: bytes("host_validator.wasm").buffer,
  cart: cart.buffer,
};
test("validator growth preserves the live resource port in the same host", () => {
  const host = new WebAssembly.Instance(new WebAssembly.Module(files.bios))
    .exports as unknown as BiosExports;
  expect(host.memory_limits(1024, 65536)).toBe(1);
  const n = 48004;
  const port = host.guest_buffer(n);
  expect(port).toBeGreaterThan(0);
  new Uint8Array(host.memory.buffer, port, n).fill(0x55);
  for (const size of [65536, 262144, 1048576]) {
    const stage = host.fgs1_prefix_ptr(size);
    expect(stage).toBeGreaterThan(0);
    expect(stage + size <= port || port + n <= stage).toBe(true);
    const data = new Uint8Array(host.memory.buffer, stage, size);
    data.fill(0xaa);
    expect(
      new Uint8Array(host.memory.buffer, port, n).every((v) => v === 0x55),
    ).toBe(true);
  }
});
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

test("a standalone pane opens resources without a room session", async () => {
  vi.doMock("../src/session.ts", () => {
    throw Error("resource access allocated a separate session");
  });
  try {
    let opened = false;
    const vm = await boot(files, manifest, {
      ...options,
      onSyscall(op, request) {
        if (op === FE_SYS_CJ && request.getUint32(0, true) === 1) opened = true;
      },
    });
    expect(opened).toBe(true);
    expect(vm.tick(input).idle).toBeFalsy();
  } finally {
    vi.doUnmock("../src/session.ts");
  }
});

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
