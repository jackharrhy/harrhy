import { connectTransport } from "./transport.ts";
export { connectTransport };
import type { SessionExports } from "./abi.ts";
import type { Bytes, Frame, HostEvent } from "./protocol.ts";
type Packet = {
  player: number;
  seq: number;
  tick: number;
  action: number;
  argument: number;
  subject: number;
  revision: number;
  ticket: Bytes;
  minor: number;
};
type Reply = Awaited<ReturnType<typeof request>>;
// Native tools import this module directly. Both hosts use the exact Wasm
// built for the browser, including the action map and journal codec.
const here = new URL(import.meta.url);
const wasm = new URL(
  here.pathname.endsWith(".ts") ? "../session.wasm" : "session.wasm",
  here,
);
const fsModule = "node:fs";
const binary: ArrayBuffer | Bytes =
  wasm.protocol === "file:"
    ? new Uint8Array(
        (await import(/* @vite-ignore */ fsModule)).readFileSync(wasm),
      )
    : await (await fetch(wasm)).arrayBuffer();
const compiled = await WebAssembly.compile(binary);
export function sessionCore() {
  return new WebAssembly.Instance(compiled)
    .exports as unknown as SessionExports;
}
// Local routers and projections use sessionCore without sending packets.
// Give the codec its own scratch memory only when a room needs it.
let packets: SessionExports | undefined;
function packetCodec() {
  return (packets ??= sessionCore());
}
const copyPacket = (core: SessionExports) =>
  core.memory.buffer.slice(
    core.packet_ptr(),
    core.packet_ptr() + core.packet_length(),
  );

const JOIN = 0,
  INPUT = 1,
  READ = 2;
const OK = 0,
  VERSION = 2,
  DENIED = 3,
  REPLACED = 4,
  GAP = 5,
  CONFLICT = 6,
  PENDING = 7;
function assert(value: unknown, message: string): asserts value {
  if (!value) throw Error(message);
}
const hex = (bytes: Bytes) =>
  Array.from(bytes, (x) => x.toString(16).padStart(2, "0")).join("");
const delay = () => new Promise((resolve) => setTimeout(resolve, 5));

type Channel = Pick<
  Awaited<ReturnType<typeof connectTransport>>,
  "send" | "read"
>;

// Test harnesses and the player share the same WebTransport reader.
export function snapshots(
  transport: WebTransport,
  generation: bigint,
  accept: (tick: bigint, data: Bytes) => void,
) {
  return datagrams(transport, sessionCore(), generation, undefined, accept);
}

function packet(
  kind: number,
  {
    player = 2,
    seq = 0,
    tick = 0,
    action = 0,
    argument = 0,
    subject = 0,
    revision = 0,
    ticket,
    minor,
  }: Partial<Packet> = {},
) {
  assert(
    Number.isSafeInteger(seq) &&
      seq >= 0 &&
      Number.isSafeInteger(tick) &&
      tick >= 0,
    "bad session cursor",
  );
  const codec = packetCodec();
  const bytes = new Uint8Array(
    codec.memory.buffer,
    codec.digest_ptr(),
    codec.digest_length(),
  );
  bytes.fill(0);
  if (ticket) bytes.set(ticket);
  codec.encode(
    kind,
    player,
    BigInt(seq),
    BigInt(tick),
    action,
    argument,
    subject,
    revision,
  );
  const data = copyPacket(codec);
  if (minor !== undefined) new Uint8Array(data)[1] = minor; // Deliberate version mismatch in compatibility tests.
  return data;
}

function request(
  socket: Channel,
  kind: number,
  fields: Partial<Packet>,
  expected = OK,
) {
  return exchange(socket, kind, packet(kind, fields), expected);
}

function exchange(
  socket: Channel,
  kind: number,
  body: ArrayBuffer,
  expected = OK,
) {
  const reply = socket
    .send(body)
    .then(() => socket.read(packetCodec().packet_length()));
  return reply.then((data) => decodePacket(data, kind, expected));
}

function decodePacket(data: ArrayBuffer, kind: number, expected: number) {
  const codec = packetCodec();
  assert(
    data instanceof ArrayBuffer && data.byteLength === codec.packet_length(),
    "bad packet",
  );
  new Uint8Array(codec.memory.buffer, codec.packet_ptr(), data.byteLength).set(
    new Uint8Array(data),
  );
  assert(codec.decode(data.byteLength), "bad packet");
  const status = codec.status();
  assert(
    status === expected ||
      (kind === READ && status === PENDING && expected === OK),
    "unexpected status " + status,
  );
  return decodedReply(codec);
}

// Same ordered, page-sized transfers as server/game/document.odin.
// One stream reader owns the entire batch, including fragmented replies.
async function fieldPage(
  socket: Channel,
  player: number,
  action: number,
  seq: number,
  data: Bytes,
  start: number,
  upload: boolean,
) {
  const codec = packetCodec();
  const row = codec.digest_length(),
    width = codec.packet_length();
  const count = Math.ceil(Math.min(data.length - start, 4096) / row);
  const page = new Uint8Array(count * width);
  for (let i = 0; i < count; i++) {
    const subject = start + i * row;
    const ticket = upload ? data.subarray(subject, subject + row) : undefined;
    page.set(
      new Uint8Array(
        packet(READ, {
          player,
          action,
          seq,
          subject,
          ticket,
          argument: ticket?.length ?? 0,
        }),
      ),
      i * width,
    );
  }
  await socket.send(page.buffer);
  const replies = await socket.read(page.byteLength);
  for (let i = 0; i < count; i++) {
    const result = decodePacket(
      replies.slice(i * width, (i + 1) * width),
      READ,
      OK,
    );
    const off = start + i * row,
      end = Math.min(off + row, data.length);
    assert(
      result.kind === READ &&
        result.status === OK &&
        result.subject === (upload ? end : off),
      "invalid field receipt",
    );
    if (!upload) {
      assert(result.argument === data.length, "inconsistent document length");
      data.set(result.bytes.subarray(0, end - off), off);
    }
  }
  return start + count * row;
}

function decodedReply(core: SessionExports) {
  const status = core.status();
  const seq = Number(core.sequence()),
    tick = Number(core.tick());
  assert(
    Number.isSafeInteger(seq) &&
      Number.isSafeInteger(tick) &&
      seq >= 0 &&
      tick >= 0,
    "invalid cursor",
  );
  const bytes = new Uint8Array(
    core.memory.buffer,
    core.digest_ptr(),
    core.digest_length(),
  ).slice();
  // Wasm i32 exports arrive signed, including opaque u32 identifiers.
  return {
    kind: core.kind(),
    status,
    player: core.player() >>> 0,
    seq,
    tick,
    action: core.action() >>> 0,
    argument: core.argument() >>> 0,
    subject: core.subject() >>> 0,
    revision: core.revision() >>> 0,
    bytes,
    get digest() {
      return hex(bytes);
    },
  };
}

async function close(socket: { close(): void }) {
  socket.close();
}

function command(event: Reply) {
  const codec = packetCodec();
  const ptr = codec.input(
    BigInt(event.tick),
    event.player,
    event.action,
    event.argument,
    event.subject,
    event.revision,
  );
  return new Uint8Array(
    codec.memory.buffer,
    ptr,
    codec.command_length(),
  ).slice();
}

export {
  JOIN,
  INPUT,
  READ,
  OK,
  VERSION,
  DENIED,
  REPLACED,
  GAP,
  CONFLICT,
  PENDING,
  packet,
  request,
  command,
  close,
  delay,
  hex,
};

// One ticket binds the browser to one seat. Only the worker sees the ticket.
// Feed ordered commands and verify the world before handing frames to the GPU.
// Authority names and immutable journal payloads use the same 32-byte reply rows.
async function readRows(
  socket: Channel,
  player: number,
  action: number,
  seq = 0,
  length?: number,
) {
  if (length === 0) return new Uint8Array();
  if (length !== undefined) {
    const data = new Uint8Array(length);
    for (let off = 0; off < length;)
      off = await fieldPage(socket, player, action, seq, data, off, false);
    return data;
  }
  const read = (subject: number) =>
    request(socket, READ, { player, action, seq, subject });
  const first = await read(0);
  assert(first.subject === 0, "invalid document size");
  const bytes = new Uint8Array(first.argument);
  for (let off = 0; off < bytes.length; off += 32) {
    const part = off ? await read(off) : first;
    assert(
      part.kind === READ &&
        part.status === OK &&
        part.subject === off &&
        part.argument === bytes.length,
      "missing document row",
    );
    const chunk = part.bytes;
    bytes.set(chunk.subarray(0, bytes.length - off), off);
  }
  return bytes;
}

export async function sessionMap(socket: Channel, player: number) {
  const bytes = await readRows(socket, player, 0x464d4150);
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

// A validated read header is followed by one binary frame on the same seat.
// Both files are from the start of the journal, even after a shared save.
export async function sessionMount(
  socket: Channel,
  player: number,
  subject: 0 | 1,
) {
  const action = 0x464d4e54;
  const header = await request(socket, READ, { player, action, subject });
  assert(
    header.kind === READ &&
      header.status === OK &&
      header.action === action &&
      header.subject === subject &&
      header.argument > 0,
    "missing initial room data",
  );
  return verifiedAttachment(socket, header);
}

async function verifiedAttachment(socket: Channel, header: Reply) {
  const data = await attachment(socket, header.argument);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  assert(
    header.bytes.every((x, i) => x === hash[i]),
    "room attachment digest mismatch",
  );
  return data;
}

async function attachment(socket: Channel, length: number) {
  const data = await socket.read(length);
  assert(
    data instanceof ArrayBuffer && data.byteLength === length,
    "incomplete room data",
  );
  return new Uint8Array(data);
}

async function admission(
  room: string,
  build: string,
  reserve = false,
  renew?: number,
) {
  assert(location.protocol === "https:", "Hosted rooms require HTTPS");
  const response = await fetch("/join/grant", {
    method: "POST",
    cache: "no-store",
    redirect: "error",
    headers: {
      "X-Room": room,
      "X-Build": build,
      "X-Protocol": "0." + packetCodec().minor(),
      "X-Travel": renew ? "renew" : reserve ? "reserve" : "join",
      ...(renew ? { "X-Player": String(renew) } : {}),
    },
    signal: AbortSignal.timeout(4000),
  });
  if (!response.ok) {
    const detail = await response.json().catch(() => null);
    throw Error(detail?.error || "Room unavailable. Return to /join.");
  }
  return response.text();
}

function decodeGrant(raw: string) {
  const {
    player,
    ticket,
    guest,
    portals,
    port,
    certificate,
    host = location.hostname,
  } = JSON.parse(raw);
  assert(
    Number.isInteger(port) &&
      port > 0 &&
      port <= 65535 &&
      /^[0-9a-f]{64}$/.test(certificate),
    "Invalid room endpoint",
  );
  assert(
    typeof host === "string" && /^[a-z0-9.-]+$/i.test(host),
    "Invalid room host",
  );
  return {
    host,
    invite: player + "." + ticket + "." + certificate,
    port,
    guest: guest !== false,
    portals: new Map<string, string>(Object.entries(portals)),
  };
}

// One reader and writer per connection. Wasm owns packet validation,
// ordering and acknowledgments. The page sees PCM and a speaker ID only.
async function datagrams(
  transport: WebTransport,
  core: SessionExports,
  generation: bigint,
  voice?: MessagePort,
  accept?: (tick: bigint, data: Bytes) => void,
) {
  const writer = transport.datagrams.writable.getWriter();
  const reader = transport.datagrams.readable.getReader();
  const send = (ptr: number, length: number) => {
    if (length && (writer.desiredSize ?? 0) > 0)
      void writer
        .write(new Uint8Array(core.memory.buffer, ptr, length).slice())
        .catch(() => {});
  };
  const stage = (data: Uint8Array) => {
    const ptr = core.datagram_ptr(data.byteLength);
    if (!ptr) return false;
    new Uint8Array(core.memory.buffer, ptr, data.byteLength).set(data);
    return true;
  };
  if (voice) {
    voice.addEventListener("message", ({ data }: MessageEvent<ArrayBuffer>) => {
      if (!data.byteLength || stage(new Uint8Array(data)))
        send(core.voice_ptr(), core.voice_encode(data.byteLength));
    });
    voice.start();
  }
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!stage(value)) continue;
      const tick = core.snapshot(generation);
      if (tick) {
        send(core.feedback_ptr(), core.feedback_length());
        accept?.(
          tick,
          new Uint8Array(
            core.memory.buffer,
            core.state_ptr(),
            core.state_length(),
          ).slice(),
        );
      } else if (voice) {
        const id = core.voice_decode();
        if (!id) continue;
        const pcm = new Float32Array(
          core.memory.buffer,
          core.audio_ptr(),
          core.audio_count(),
        ).slice();
        voice.postMessage({ id, pcm, rate: core.audio_rate() }, [pcm.buffer]);
      }
    }
  } finally {
    voice?.close();
    reader.releaseLock();
    writer.releaseLock();
  }
}

export async function join(
  invite: string,
  cart: string,
  hostedRoom?: string,
  reservation?: string,
) {
  let guest = false,
    portals = new Map<string, string>();
  let host = location.hostname,
    port = Number(location.port);
  if (hostedRoom)
    ({ host, invite, guest, portals, port } = decodeGrant(
      reservation ?? (await admission(hostedRoom, cart)),
    ));
  else {
    assert(location.hostname === "127.0.0.1", "invalid local invitation");
    const parts = invite.split("@");
    if (parts.length === 2) {
      assert(
        /^100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}$/.test(
          parts[1],
        ),
        "invalid private room address",
      );
      [invite, host] = parts;
    }
  }
  const match = /^([1-9][0-9]*)\.([0-9a-f]{64})\.([0-9a-f]{64})$/.exec(invite);
  assert(match, "invalid invitation");
  const player = Number(match[1]);
  assert(Number.isSafeInteger(player) && player <= 0xffffffff, "invalid seat");
  const ticket = Uint8Array.from(match[2].match(/../g)!, (x) =>
    parseInt(x, 16),
  );
  const socket = await connectTransport(
    "https://" + host + ":" + port + (hostedRoom ? "/room" : "/session"),
    Uint8Array.from(match[3].match(/../g)!, (x) => parseInt(x, 16)),
  );
  const hello = await request(socket, JOIN, { player, ticket }).catch(
    (error) => {
      socket.close();
      if (hostedRoom)
        throw Error("Room admission failed. Reload or return to /join.");
      throw error;
    },
  );
  assert(
    hello.player === player &&
      hello.argument >= player &&
      hello.digest === cart,
    "wrong game or seat",
  );
  const presence =
    hello.action === 0x50524553 ? new Uint8Array(hello.argument) : null;
  let pollAt = 0,
    roster = -1,
    requestedName = "";
  const names = new Uint8Array(presence ? 32 * presence.length : 0);
  const room = await sessionMap(socket, player);
  const document = await sessionMount(socket, player, 0);
  const preview = await sessionMount(socket, player, 1);
  let trip: { room?: string; reservation?: string; error?: string } | undefined;
  let crossing = false;
  let edge = hello.tick;
  const core = sessionCore();
  const edits: { board: number; bytes: Bytes; serial: number }[] = [];
  let receipt: { board: number; tick: number; serial: number } | undefined;
  core.begin(player, Number(guest));
  const lease = await request(socket, READ, {
    player,
    action: core.state_tag(),
  });
  assert(
    lease.kind === READ &&
      lease.action === core.state_tag() &&
      lease.player === player &&
      lease.seq,
    "missing entity generation",
  );
  const voice = presence ? new MessageChannel() : undefined;
  let renewal: ReturnType<typeof setInterval> | undefined;
  let notifyVisitor = guest;
  function visitor() {
    if (guest) return;
    guest = true;
    notifyVisitor = true;
    clearInterval(renewal);
    core.visitor();
    voice?.port1.postMessage({ type: "visitor" });
  }
  if (hostedRoom && !guest) {
    // The authority enforces expiry even if a suspended tab misses a refresh.
    renewal = setInterval(() => {
      void admission(hostedRoom, cart, false, player).catch(visitor);
    }, 10000);
    const done = () => clearInterval(renewal);
    void socket.transport.closed.then(done, done);
  }
  if (voice)
    assert(core.voice_begin(hello.argument), "voice buffers unavailable");
  void datagrams(socket.transport, core, BigInt(lease.seq), voice?.port1).catch(
    () => socket.close(),
  );
  core.play_start(BigInt(hello.seq), BigInt(edge));
  let tick = 0,
    revision = 0,
    current: Reply | null;
  const pipe =
    !hostedRoom && !lease.argument
      ? await socket.transport.createBidirectionalStream()
      : undefined;
  const audio = pipe && (await socket.transport.createBidirectionalStream());
  return {
    room,
    core,
    resources: pipe && {
      readable: pipe.readable,
      writable: pipe.writable,
      audio: audio && { readable: audio.readable, writable: audio.writable },
    },
    propose(event: Frame["worldEvents"][number]) {
      if (guest || !event.data.length) return;
      const at = core.view_data(event.data.length);
      assert(at, "canvas input allocation failed");
      new Uint8Array(core.memory.buffer, at, event.data.length).set(event.data);
      const size = core.view_propose(event.eventId, event.target);
      assert(size >= 0, "invalid canvas proposal");
      if (size)
        edits.push({
          board: event.target,
          bytes: event.data.slice(-size),
          serial:
            size === event.data.length
              ? 0
              : new DataView(
                  event.data.buffer,
                  event.data.byteOffset,
                ).getUint32(0, true),
        });
    },
    takeReceipt(board: number) {
      if (!receipt || receipt.tick > tick) return;
      const serial = receipt.board === board ? receipt.serial : 0;
      receipt = undefined;
      return serial;
    },
    rename(name: string) {
      if (/^[ -~]{1,32}$/.test(name)) requestedName = name;
    },
    names,
    earshot: voice ? { player, editor: !guest, port: voice.port2 } : undefined,
    get roomOrigin() {
      return core.play_clock(0, 0);
    },
    get entityTicks() {
      return Number(core.play_snapshots());
    },
    takeTrip() {
      const result = trip;
      trip = undefined;
      return result;
    },
    document,
    preview,
    launch: new Uint8Array(
      core.memory.buffer,
      core.room_launch(
        hello.argument,
        player,
        hello.subject,
        hello.revision,
        lease.argument,
      ),
      core.launch_size(),
    ).slice(),
    get replaying() {
      return tick < edge;
    },
    async input(events: HostEvent[], units: number) {
      for (const e of events) {
        if (e.type === "key") core.key(e.code, e.state, e.mods, revision);
        if (e.type === "ptr")
          core.pointer(e.kind, e.buttons, e.dx, e.dy, e.wy, revision);
      }
      const next = tick + 1;
      const cursor = BigInt(next);
      for (;;) {
        const size = core.play_step(cursor);
        assert(size >= 0, "invalid journal order or receipt");
        if (!size) break;
        const edit = core.view_sending() ? edits.shift() : undefined;
        if (core.view_sending()) {
          assert(edit, "missing canvas payload");
          await uploadField(socket, player, edit.bytes);
        }
        const sent = performance.timeOrigin + performance.now();
        await socket.send(copyPacket(core));
        const reply = await socket.read(size);
        new Uint8Array(core.memory.buffer, core.packet_ptr(), size).set(
          new Uint8Array(reply),
        );
        const length = core.play_reply(cursor);
        core.play_clock(sent, performance.timeOrigin + performance.now());
        if (length === -2 && hostedRoom) {
          visitor();
          continue;
        }
        assert(length >= 0, "invalid room response at tick " + next);
        if (edit)
          receipt = {
            board: edit.board,
            serial: edit.serial,
            tick: Number(core.view_receipt()),
          };
        if (length) {
          const data = await attachment(socket, length);
          const dst = core.play_body(data.length);
          assert(dst, "invalid journal length");
          new Uint8Array(core.memory.buffer, dst, data.length).set(data);
        }
      }
      edge = Number(core.play_edge());
      current = decodedReply(core);
      const inputs = await sessionInputs(
        socket,
        player,
        current,
        Boolean(core.play_mounts()),
      );
      if (notifyVisitor) {
        inputs.push({
          type: "vfs_mount",
          path: "mnt/net/visitor",
          bytes: Uint8Array.of(1),
        });
        notifyVisitor = false;
      }
      if (
        presence &&
        (!tick || (next >= edge && performance.now() >= pollAt))
      ) {
        if (requestedName) {
          const encodedTicket = new TextEncoder().encode(requestedName);
          requestedName = "";
          await request(socket, READ, {
            player,
            action: 0x4e414d45,
            subject: player - 1,
            argument: encodedTicket.length,
            ticket: encodedTicket,
          });
        }
        let version = 0;
        for (let i = 0; i < presence.length; i += 32) {
          const row = await request(socket, READ, {
            player,
            action: hello.action,
            subject: i,
          });
          if (!i) version = row.revision;
          if (!i && row.seq && !crossing && hostedRoom) {
            const map = new TextDecoder().decode(
              await readRows(socket, player, 0x5452564c, 0, row.seq),
            );
            const destination = portals.get(map);
            if (!destination || destination === hostedRoom) {
              trip = { error: "This portal is offline." };
            } else {
              // Keep playing until the destination has reserved this visitor a seat.
              crossing = true;
              admission(destination, cart, true)
                .then((seatRequest) => {
                  trip = { room: destination, reservation: seatRequest };
                })
                .catch(() => {
                  crossing = false;
                  trip = { error: "Room unavailable. Step out and try again." };
                });
            }
          }
          assert(
            row.subject === i && row.argument === presence.length,
            "invalid session presence",
          );
          for (let j = 0; j < 32 && i + j < presence.length; j++)
            presence[i + j] = row.bytes[j];
        }
        if (version !== roster) {
          names.fill(0);
          for (let i = 0; i < presence.length; i++) {
            if (!presence[i]) continue;
            const row = await request(socket, READ, {
              player,
              action: 0x4e414d45,
              subject: i,
            });
            names.set(row.bytes, 32 * i);
          }
          inputs.push({
            type: "vfs_mount",
            path: "mnt/net/names",
            bytes: names.slice(),
          });
          inputs.push({
            type: "vfs_mount",
            path: "mnt/net/presence",
            bytes: presence.slice(),
          });
          roster = version;
        }
        pollAt = performance.now() + 250;
      }
      const ptr = core.forecast(units, Number(next < edge));
      const forecast = new Uint8Array(
        core.memory.buffer,
        ptr,
        core.forecast_length(),
      ).slice();
      inputs.push({
        type: "vfs_mount",
        path: "mnt/net/forecast",
        bytes: forecast,
      });
      return [...inputs, ...events];
    },
    async verify(frame: Frame) {
      const rows = frame.worldEvents.filter(
        (e) => e.eventId === 0x31534246 && !e.target,
      );
      assert(rows.length === 1, "missing shared world");
      const data = rows[0].data;
      const digest = new Uint8Array(
        await crypto.subtle.digest("SHA-256", data),
      );
      assert(current, "session has no pending tick");
      assert(
        current.bytes.every((x, i) => x === digest[i]),
        "world diverged on tick " + current.tick,
      );
      revision = new DataView(
        data.buffer,
        data.byteOffset,
        data.byteLength,
      ).getUint32(20, true);
      tick = current.tick;
    },
  };
}

// The session owns the peripheral clock. Read only changes to packet pins,
// leaving display and audio delivery independent of the game journal.
// One ordered edit references the completed upload. Incomplete chunks
// never change the room, and a second seat cannot reuse the upload.
export async function publishFinish(
  socket: Channel,
  player: number,
  seq: number,
  revision: number,
  face: number[],
  rows: number[][],
) {
  assert(
    face.length === 4 && rows.length >= 2 && rows.length === rows[0][1],
    "invalid finish",
  );
  const data = new Uint8Array(16 + 20 * rows.length),
    view = new DataView(data.buffer);
  face.forEach((x, i) => view.setUint32(i * 4, x, true));
  rows.forEach((row, i) => {
    assert(row.length === 5, "invalid row");
    row.forEach((x, j) => view.setUint32(16 + 20 * i + j * 4, x, true));
  });
  await uploadField(socket, player, data);
  return request(socket, INPUT, {
    player,
    seq,
    revision,
    action: 15,
    argument: data.length,
  });
}

async function uploadField(socket: Channel, player: number, data: Bytes) {
  for (let off = 0; off < data.length;)
    off = await fieldPage(socket, player, 0x46475550, 0, data, off, true);
}

export async function sessionInputs(
  socket: Channel,
  player: number,
  event: Reply,
  mounts = true,
) {
  const events: HostEvent[] = [
    { type: "vfs_mount", path: "mnt/net/input", bytes: command(event) },
  ];
  if (event.action === 15 || event.action === 16) {
    const action = 0x46474154;
    const header = await request(socket, READ, {
      player,
      action,
      seq: event.tick,
      argument: event.argument,
    });
    assert(
      header.kind === READ &&
        header.status === OK &&
        header.action === action &&
        header.seq === event.tick &&
        header.argument === event.argument &&
        header.argument > 0,
      "invalid journal attachment",
    );
    const bytes = await verifiedAttachment(socket, header);
    events.push({
      type: "vfs_mount",
      path: event.action === 16 ? "mnt/net/studio" : "mnt/net/finish",
      bytes,
    });
  }
  if (!mounts) return events;
  const page = (revision: number, subject: number) =>
    request(socket, READ, {
      player,
      tick: event.tick,
      argument: 0x314e4950,
      revision,
      subject,
      action: !revision && !subject ? 0x46445231 : 0,
    });
  for (let i = 0; ; i++) {
    const first = await page(i, 0);
    assert(
      first.kind === READ && first.tick === event.tick,
      "missing device journal",
    );
    if (!i && (first.seq || first.action)) {
      assert(
        !first.action || first.action === 0x46534156,
        "unexpected document response",
      );
      const preview = first.seq ? await attachment(socket, first.seq) : null;
      events.push({
        type: "document_receipt",
        preview,
        saved: first.action === 0x46534156,
      });
    }
    if (!first.revision) break;
    const size = first.argument;
    assert(
      !size || (size >= 12 && size - 8 <= 16384),
      "invalid packet pin size",
    );
    const data = new Uint8Array(size);
    for (let offset = 0; offset < size; offset += 32) {
      const row = offset ? await page(i, offset) : first;
      assert(
        row.tick === event.tick &&
          row.subject === first.subject &&
          row.argument === size,
        "inconsistent device journal",
      );
      const chunk = row.bytes;
      data.set(chunk.subarray(0, size - offset), offset);
    }
    const path = "mnt/pin/board" + first.subject;
    const header = new Uint8Array(16);
    header.set(data.subarray(0, 8));
    events.push(
      { type: "vfs_mount", path, bytes: size ? header : null },
      {
        type: "vfs_mount",
        path: path + ".tx",
        bytes: size ? data.subarray(8) : null,
      },
    );
    if (i + 1 === first.revision) break;
  }
  return events;
}
