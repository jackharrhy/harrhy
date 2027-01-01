import { createHash } from "node:crypto";
import { deflateSync } from "node:zlib";
import { expect, test, vi } from "vitest";
import { placement, readReply, privateHost } from "../src/execution.ts";
import type { Machine } from "../src/protocol.ts";

const connect = vi.hoisted(() => vi.fn());
vi.mock("../src/transport.ts", () => ({ connectTransport: connect }));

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

test("late output from an old stream cannot replace the current tick", async () => {
  const origin = "https://computer.invalid";
  vi.stubGlobal("self", { location: { origin } });
  try {
    const slab = new Uint8Array([4]);
    const digest = [...createHash("sha256").update(slab).digest()];
    const grant = {
      origin,
      id: "displays",
      host: "127.0.0.1",
      port: 3000,
      digest,
      library: digest,
      certificate: digest,
      ticket: digest,
    };
    const machine = {
      cmdCap: 1024,
      nextTick: 7,
      checkpoint: () => slab,
      encodeInput: () => new Uint8Array(1),
      prepareReply: vi.fn(() => ({ idle: true })),
    };
    const vm = machine as unknown as Machine;
    const restore = vi.fn(async () => vm);
    const p = placement(
      vm,
      {
        id: grant.id,
        cart_sha256: Buffer.from(digest).toString("hex"),
        cart_path: "",
        cart_bytes: 1,
        cart_crc32: 0,
      },
      { dispW: 1280, dispH: 800, library: new Map([["lib/data", slab]]) },
      restore,
    );
    let deliver!: (data: ArrayBuffer) => void;
    // Both streams resume tick 7 and can produce a well-formed tick 8.
    for (const old of [true, false]) {
      const ack = stream([7, 0, 1, 0, 0, 0], slab);
      const tick = stream([8, 0, 1, 0, 0, 0], new Uint8Array([6]));
      let reads = 0;
      connect.mockResolvedValueOnce({
        send: async () => {},
        close() {},
        read(n: number) {
          if (++reads <= 2) return ack.read(n);
          if (old && reads === 4) {
            return new Promise<ArrayBuffer>((resolve) => {
              deliver = resolve;
            });
          }
          return tick.read(n);
        },
      });
    }
    expect((await p.move(1, grant)).ok).toBe(true);
    const first = p.prepare({});
    await vi.waitFor(() => expect(deliver).toBeDefined());
    await p.move(0);
    expect((await p.move(1, grant)).ok).toBe(true);
    await p.prepare({});
    deliver(new Uint8Array([5]).buffer);
    expect(await first).toBeUndefined();
    expect(p.checkpoint()).toEqual(new Uint8Array([6]));
    expect(p.remote).toBe(true);
    expect(machine.prepareReply).toHaveBeenCalledTimes(1);
    expect(restore).toHaveBeenCalledTimes(1);
    p.close();
  } finally {
    vi.unstubAllGlobals();
    connect.mockReset();
  }
});
