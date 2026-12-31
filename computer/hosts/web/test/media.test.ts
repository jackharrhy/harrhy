import { createHash } from "node:crypto";
import { test, expect, vi } from "vitest";
import { openMedia } from "../src/machine.ts";
import { FE_ERR_AGAIN, FE_ERR_INVALID } from "../src/abi.ts";
import type { Reader } from "../src/protocol.ts";

function pack(corrupt = false) {
  const hash = (data: Uint8Array) => createHash("sha256").update(data).digest();
  const data = Uint8Array.from({ length: 65536 * 2 + 13 }, (_, i) => i % 251);
  const pages = [
    data.slice(0, 65536),
    data.slice(65536, 131072),
    data.slice(131072),
  ];
  const directory = Buffer.concat(pages.map(hash));
  const pin = new Uint8Array(48);
  const view = new DataView(pin.buffer);
  view.setUint32(0, 0x31524d46, true);
  view.setUint32(4, 65536, true);
  view.setBigUint64(8, BigInt(data.length), true);
  pin.set(hash(directory), 16);
  const sync: Reader = (_file, at, count) => {
    expect(at).toBe(BigInt(data.length));
    expect(count).toBe(directory.length);
    return Uint8Array.from(directory);
  };
  const calls: bigint[] = [];
  sync.asyncRange = async (_file, at, count) => {
    calls.push(at);
    const bytes = data.slice(Number(at), Number(at) + count);
    if (corrupt) bytes[bytes.length - 1] ^= 1;
    return bytes;
  };
  return {
    data,
    calls,
    read: openMedia(pin, "game.pack", sync, true).tryRead!,
  };
}
async function retry(
  read: ReturnType<typeof pack>["read"],
  offset: bigint,
  dst: Uint8Array<ArrayBuffer>,
) {
  return vi.waitUntil(
    () => {
      const n = read(offset, dst);
      return n === FE_ERR_AGAIN ? false : n;
    },
    { interval: 2 },
  );
}

test("deferred ranges coalesce across page boundaries and leave guest memory alone", async () => {
  const { data, calls, read } = pack();
  const abandoned = new Uint8Array(31).fill(39);
  expect(read(65530n, abandoned)).toBe(FE_ERR_AGAIN);
  expect(read(65530n, abandoned)).toBe(FE_ERR_AGAIN);
  const fresh = new Uint8Array(31);
  expect(await retry(read, 65530n, fresh)).toBe(31);
  expect(calls).toEqual([0n]);
  expect(abandoned.every((x) => x === 39)).toBe(true);
  expect(fresh).toEqual(data.slice(65530, 65561));
  expect(read(65537n, fresh)).toBe(31);
  expect(read(BigInt(data.length - 30), fresh)).toBe(FE_ERR_INVALID);
});
test("a bad last leaf cannot publish a partial read or poison another mount", async () => {
  const { read } = pack(true);
  const dst = new Uint8Array(19).fill(42);
  expect(read(131066n, dst)).toBe(FE_ERR_AGAIN);
  expect(await retry(read, 131066n, dst)).toBe(FE_ERR_INVALID);
  expect(dst.every((x) => x === 42)).toBe(true);
  expect(pack().read(131066n, dst)).toBe(FE_ERR_AGAIN);
});

test("read ahead stops at the last page of a mounted entry", async () => {
  const { read, calls, data } = pack();
  const first = new Uint8Array(65536);
  const boundary = 65536n;
  expect(read(0n, first, boundary)).toBe(FE_ERR_AGAIN);
  await vi.waitUntil(() => read(0n, first, boundary) === first.length, {
    interval: 2,
  });
  expect(read(boundary, first, boundary)).toBe(FE_ERR_INVALID);
  expect(read(boundary, first)).toBe(FE_ERR_AGAIN);
  expect(await retry(read, boundary, first)).toBe(first.length);
  const last = new Uint8Array(13);
  expect(read(131072n, last)).toBe(last.length);
  expect(last).toEqual(data.slice(-13));
  expect(calls).toEqual([0n, boundary]);
});
