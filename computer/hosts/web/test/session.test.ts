import { expect, test } from "vitest";
import {
  INPUT,
  READ,
  packet,
  request,
  sessionCore,
  sessionInputs,
  sessionMap,
  sessionMount,
} from "../src/session.ts";

test("inherited system names are scoped to the receiving graph", () => {
  const child = sessionCore();
  const sibling = sessionCore();
  const alias = "mnt/theme/active.fgs1";
  const name = "lib/theme/bond.fgs1";
  const bytes = new TextEncoder();
  function push(value: string) {
    const b = bytes.encode(value);
    const at = child.wire_transfer(b.length);
    new Uint8Array(child.memory.buffer, at, b.length).set(b);
  }
  push(name);
  expect(child.wire_library()).toBe(1);
  push(alias + "sys/audio");
  expect(child.wire_inherit(alias.length)).toBe(0);
  push(alias + name);
  expect(child.wire_inherit(alias.length)).toBe(1);
  const size = child.wire_aliases();
  const at = child.wire_transfer(size);
  expect(
    new TextDecoder().decode(new Uint8Array(child.memory.buffer, at, size)),
  ).toBe(alias + "\0" + name + "\0");
  expect(sibling.wire_aliases()).toBe(0);
});

test("room launch preserves a zero seed, the viewer and the authority marker", () => {
  const core = sessionCore();
  const offset = core.room_launch(3, 2, 0, 6619, 1);
  const bytes = new Uint8Array(core.memory.buffer, offset, core.launch_size());
  const expected = new Uint8Array(56);
  expected.set(new TextEncoder().encode("CJL1"));
  const view = new DataView(expected.buffer);
  view.setUint32(4, 3, true);
  view.setUint32(8, 2, true);
  view.setUint32(16, 6619, true);
  expected.set([1, 1], 20);
  expect(bytes).toEqual(expected);
});

test("verifies the server's initial room attachment before replay", async () => {
  const data = new Uint8Array([42, 33, 99, 0]);
  const ticket = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  const socket = {
    async send(bytes: ArrayBuffer) {
      const view = new DataView(bytes);
      expect(view.getUint32(4, true)).toBe(2);
      expect(view.getUint32(24, true)).toBe(0x464d4e54);
      expect(view.getUint32(32, true)).toBe(1);
    },
    async read(size: number) {
      return size === data.length
        ? data.buffer
        : packet(READ, {
            action: 0x464d4e54,
            subject: 1,
            argument: data.length,
            ticket,
          });
    },
  };
  expect(await sessionMount(socket, 2, 1)).toEqual(data);
  data[0] ^= 1;
  await expect(sessionMount(socket, 2, 1)).rejects.toThrow("digest mismatch");
});

test("reads the authority map and routes journal attachments to the matching document", async () => {
  const name = "relay_island_with_a_name_spanning_two_rows";
  const data = Uint8Array.from({ length: 4096 + 49 }, (_, i) => i);
  let response: ArrayBuffer;
  const socket = {
    async read(length: number) {
      if (length === data.length) return data.buffer;
      return response;
    },
    async send(bytes: ArrayBuffer) {
      const width = packet(READ).byteLength;
      expect(bytes.byteLength % width).toBe(0);
      response = new ArrayBuffer(bytes.byteLength);
      const output = new Uint8Array(response);
      for (let at = 0; at < bytes.byteLength; at += width) {
        const row = new DataView(bytes, at, width);
        const action = row.getUint32(24, true);
        const subject = row.getUint32(32, true);
        const tick = Number(row.getBigUint64(16, true));
        if (action === 0x46445231) {
          expect(row.getUint32(28, true)).toBe(0x314e4950);
          expect(tick).toBe(42);
          response = packet(READ, { tick });
          return;
        }
        const map = action === 0x464d4150;
        if (!map) {
          expect(action).toBe(0x46474154);
          expect(row.getBigUint64(8, true)).toBe(42n);
          expect(row.getUint32(28, true)).toBe(data.length);
          const ticket = new Uint8Array(
            await crypto.subtle.digest("SHA-256", data),
          );
          response = packet(READ, {
            action,
            seq: 42,
            argument: data.length,
            ticket,
          });
          return;
        }
        const source = new TextEncoder().encode(name);
        const ticket = source.slice(subject, subject + 32);
        output.set(
          new Uint8Array(
            packet(READ, { subject, ticket, argument: source.length }),
          ),
          at,
        );
      }
    },
  };
  expect(await sessionMap(socket, 2)).toBe(name);
  for (const [action, path] of [
    [15, "mnt/net/finish"],
    [16, "mnt/net/studio"],
  ] as const) {
    const inputs = await sessionInputs(socket, 2, {
      player: 1,
      seq: 1,
      tick: 42,
      action,
      argument: data.length,
      subject: 0,
      revision: 0,
      kind: INPUT,
      status: 0,
      digest: "",
      bytes: new Uint8Array(32),
    });
    expect(inputs[1]).toEqual({ type: "vfs_mount", path, bytes: data });
  }
});

test("preserves sequence, tick, action and ticket at their wire offsets", () => {
  const ticket = Uint8Array.from({ length: 32 }, (_, i) => i + 1);
  const bytes = packet(INPUT, {
    player: 7,
    seq: 2 ** 33 + 1,
    tick: 2 ** 34 + 2,
    action: 13,
    argument: 241,
    subject: 11,
    revision: 4,
    ticket,
  });
  const view = new DataView(bytes);
  expect(view.byteLength).toBe(72);
  expect(view.getUint8(2)).toBe(INPUT);
  expect(view.getUint32(4, true)).toBe(7);
  expect(view.getBigUint64(8, true)).toBe(8589934593n);
  expect(view.getBigUint64(16, true)).toBe(17179869186n);
  expect(
    [24, 28, 32, 36].map((offset) => view.getUint32(offset, true)),
  ).toEqual([13, 241, 11, 4]);
  expect(new Uint8Array(bytes, 40)).toEqual(ticket);
});

test("nested graphs import explicit grants and revoke an open file without a new child", () => {
  const parent = sessionCore();
  const child = sessionCore();
  const text = new TextEncoder();
  const id = text.encode("stitch");
  const root = parent.wire_begin(1, id.length);
  new Uint8Array(parent.memory.buffer, root, id.length).set(id);
  parent.wire_slot(0, 9, 2, 0, 0, 0, 0, 0, 0, id.length);
  parent.wire_publish();
  child.wire_publish();
  function command(core: typeof parent, line: string, wall = false) {
    const bytes = text.encode(line);
    const ptr = core.wire_command(8 + bytes.length);
    const revision = new DataView(core.memory.buffer, core.wire_image(), 8);
    new DataView(core.memory.buffer, ptr, 8).setBigUint64(
      0,
      revision.getBigUint64(0, true),
      true,
    );
    new Uint8Array(core.memory.buffer, ptr + 8, bytes.length).set(bytes);
    const n = core.wire_submit(Number(wall));
    const reply = new TextDecoder().decode(
      new Uint8Array(core.memory.buffer, core.wire_reply(), n),
    );
    core.wire_publish();
    return reply;
  }
  function sync() {
    const n = parent.wire_exports(9);
    const src = parent.wire_transfer(n);
    const dst = child.wire_transfer(n);
    new Uint8Array(child.memory.buffer, dst, n).set(
      new Uint8Array(parent.memory.buffer, src, n),
    );
    expect(child.wire_receive()).toBe(1);
    child.wire_publish();
  }
  expect(command(parent, "write /env/style gold", true)).toBe("Denied");
  expect(command(parent, "write /env/style graphite")).toBe("Ok");
  expect(command(parent, "bind /env/style /child/0/theme")).toBe("Ok");
  sync();
  expect(command(child, "cat /env/style")).toBe("Absent");
  expect(command(child, "open /mnt/parent/theme")).toBe("Ok");
  expect(command(child, "read")).toBe("graphite");
  expect(command(parent, "unbind /child/0/theme")).toBe("Ok");
  sync();
  expect(command(child, "read")).toBe("Stale");
});

test("the freestanding client retains input across Wasm memory growth and clears held keys", () => {
  const a = sessionCore();
  a.begin(2, 0);
  const before = a.memory.buffer.byteLength;
  for (let i = 0; i < 4096; i++) a.key(26, (i + 1) % 2, 0, 12);
  expect(a.memory.buffer.byteLength).toBeGreaterThan(before);
  const read = (i: number) => {
    const next = BigInt(i);
    expect(a.play_step(next)).toBe(a.packet_length());
    const row = new DataView(
      a.memory.buffer,
      a.packet_ptr(),
      a.packet_length(),
    );
    expect(row.getUint8(2)).toBe(INPUT);
    expect(row.getBigUint64(8, true)).toBe(next);
    row.setBigUint64(16, next, true);
    expect(a.play_reply(next)).toBe(0);
    expect(a.play_step(next)).toBe(0);
    return row;
  };
  for (let i = 0; i < 4096; i++) {
    const row = read(i + 1);
    if (row.getUint32(28, true) >>> 16 !== (i + 1) % 2)
      throw Error("out of order");
  }
  a.begin(2, 0);
  a.key(26, 1, 0, 0);
  a.pointer(0, 0, 4, 11, 0, 0);
  a.pointer(0, 0, -5, 7, 0, 0);
  const view = () =>
    new DataView(a.memory.buffer, a.forecast(10, 0), a.forecast_length());
  expect(view().getInt32(0, true)).toBe(-1);
  expect(view().getInt32(4, true)).toBe(18);
  expect(view().getUint32(8, true)).toBe(1);
  a.pointer(4, 0, 0, 0, 0, 0);
  expect(view().getUint32(8, true)).toBe(0);
  expect(view().getUint32(12, true)).toBe(127);
  expect(read(1).getUint32(4, true)).toBe(2);
  expect(read(2).getUint32(24, true)).toBe(12);
  expect(read(3).getUint32(28, true)).toBe(0);
});

test("the session decoder rejects truncated, incompatible and unknown messages", () => {
  const a = sessionCore();
  const p = new Uint8Array(a.memory.buffer, a.packet_ptr(), a.packet_length());
  p.set(new Uint8Array(packet(INPUT)));
  expect(a.decode(p.length)).toBe(1);
  expect(a.decode(p.length - 1)).toBe(0);
  p[1]--;
  expect(a.decode(p.length)).toBe(0);
  p[1]++;
  p[2] = 255;
  expect(a.decode(p.length)).toBe(0);
});

test("preserves the unsigned bit pattern of motion and entity fields", async () => {
  const reply = packet(INPUT, {
    action: 12,
    argument: -75,
    subject: -40,
    revision: 0xffffffff,
  });
  const peer = { send: async () => {}, read: async () => reply };
  const row = await request(peer, INPUT, {});
  expect([row.argument, row.subject, row.revision]).toEqual([
    -75 >>> 0,
    -40 >>> 0,
    0xffffffff,
  ]);
});

test("a split room frame advances the Wasm cursor only after its last missing range", () => {
  const c = sessionCore();
  c.begin(1, 0);
  c.play_start(0n, 1n);
  c.key(26, 1, 0, 0);
  expect(c.play_step(1n)).toBe(c.packet_length());
  const kind = () =>
    new DataView(c.memory.buffer, c.packet_ptr(), c.packet_length()).getUint8(
      2,
    );
  expect(kind()).toBe(READ);
  const players = 48;
  const end = 8 + 40 + 40 * players;
  const body = new Uint8Array(end + 4 + c.packet_length());
  const view = new DataView(body.buffer);
  view.setBigUint64(8, 2n, true);
  view.setUint32(8 + 32, players, true);
  view.setUint32(end, 1, true);
  body.set(new Uint8Array(packet(INPUT, { tick: 2 })), end + 4);
  function page(start: number, stop: number) {
    const bytes = body.subarray(start, stop);
    const size = 36 + bytes.length;
    const ptr = c.datagram_ptr(size);
    const header = new DataView(c.memory.buffer, ptr, size);
    header.setUint32(0, 0x31504246, true);
    header.setBigUint64(4, 7n, true);
    header.setBigUint64(12, 2n, true);
    header.setBigUint64(20, BigInt(body.length), true);
    header.setBigUint64(28, BigInt(start), true);
    new Uint8Array(c.memory.buffer, ptr + 36, bytes.length).set(bytes);
    return c.snapshot(7n);
  }
  expect(page(1024, body.length)).toBe(0n);
  expect(page(1024, body.length)).toBe(0n);
  expect(c.state_length()).toBe(0);
  expect(page(0, 1024)).toBe(2n);
  // The newer snapshot arrived while the reply to the first read was delayed.
  new Uint8Array(c.memory.buffer, c.packet_ptr(), c.packet_length()).set(
    new Uint8Array(packet(INPUT, { tick: 1 })),
  );
  expect(c.play_reply(1n)).toBe(0);
  expect(c.play_step(1n)).toBe(0);
  expect(c.play_edge()).toBe(2n);
  expect(c.play_step(2n)).toBe(0);
  expect(c.play_snapshots()).toBe(1n);
  expect(c.play_mounts()).toBe(1);
  expect(c.play_step(3n)).toBe(c.packet_length());
  expect(kind()).toBe(INPUT);
});
