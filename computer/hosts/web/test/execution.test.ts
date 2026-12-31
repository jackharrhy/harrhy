import { deflateSync } from "node:zlib";
import { expect, test } from "vitest";
import { readReply, privateHost } from "../src/execution.ts";

function stream(words: number[], payload?: Uint8Array) {
  const header = new DataView(new ArrayBuffer(24));
  words.forEach((n, i) => header.setUint32(4 * i, n, true));
  let initial = true;
  return {
    async read(n: number) {
      if (initial) {
        initial = false;
        expect(n).toBe(24);
        return header.buffer;
      }
      if (!payload || n !== payload.length) throw Error("unexpected body read");
      return new Uint8Array(payload).buffer;
    },
  };
}

test("compressed commands and growing, shrinking or unchanged checkpoints", async () => {
  const original = new Uint8Array([1, 2, 3, 4]);
  const tx = new Uint8Array(1024).fill(17);
  const wire = deflateSync(tx);
  const reply = await readReply(
    stream(
      [9, wire.length, 2, tx.length, 2, 2],
      new Uint8Array([...wire, 6, 7]),
    ),
    9,
    original,
    1024,
  );
  expect(reply.tx).toEqual(tx);
  expect([...reply.slab]).toEqual([1, 2, 6, 7, 3, 4]);
  const shrink = await readReply(
    stream([10, 0, 0, 0, 2, 2]),
    10,
    reply.slab,
    1024,
  );
  expect(shrink.slab).toEqual(original);
  const raw = await readReply(
    stream([11, 1, 0, 1, 4, 0], new Uint8Array([9])),
    11,
    shrink.slab,
    1024,
  );
  expect([...raw.tx]).toEqual([9]);
  expect([...raw.slab]).toEqual([1, 2, 3, 4]);
});

test("bad dimensions and sequence are rejected before reading the body", async () => {
  for (const words of [
    [7, 1, 1, 1, 0, 0],
    [8, 1, 1, 17, 0, 0],
    [8, 2, 1, 1, 0, 0],
    [8, 1, 1, 1, 3, 2],
    [8, 1, 16, 1, 1, 0],
    [8, 0, 1, 1, 0, 0],
  ]) {
    await expect(
      readReply(stream(words), 8, new Uint8Array(4), 16),
    ).rejects.toThrow("invalid executor reply");
  }
  await expect(
    readReply(stream([8, 0, 0, 0, 1, 0]), 8, undefined, 16),
  ).rejects.toThrow("invalid executor reply");
});

test("compressed output must match the declared command size exactly", async () => {
  const wire = deflateSync(new Uint8Array(256));
  for (const length of [255, 257]) {
    await expect(
      readReply(
        stream([8, wire.length, 0, length, 1, 0], wire),
        8,
        new Uint8Array(1),
        512,
      ),
    ).rejects.toThrow();
  }
});

test("a grant cannot redirect the viewer through a hostname, port or path", () => {
  for (const ip of [
    "127.0.0.1",
    "10.0.1.2",
    "192.168.1.1",
    "172.16.0.1",
    "100.100.5.6",
  ])
    expect(privateHost(ip)).toBe(true);
  for (const ip of [
    "",
    "localhost",
    "192.168.0.1:1",
    "10.1.1.1/",
    "10.0.0.01",
    "10.1.1.256",
    "8.8.8.8",
    "0.0.0.0",
    "172.32.0.1",
    "100.128.0.1",
  ])
    expect(privateHost(ip)).toBe(false);
});
