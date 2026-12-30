import type {
  Bytes,
  ExecutorGrant,
  Machine,
  Manifest,
  Offer,
  Resume,
  Tick,
} from "./protocol.ts";
import { connectTransport } from "./transport.ts";

function ensure(ok: unknown, message: string): asserts ok {
  if (!ok) throw Error(message);
}

export async function inflateImage(bytes: Bytes, w: number, h: number) {
  ensure(
    Number.isInteger(w) &&
      w > 0 &&
      w <= 1280 &&
      Number.isInteger(h) &&
      h > 0 &&
      h <= 800,
    "bad extent",
  );
  const out = new Uint8Array(12 + 4 * w * h);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, w, true);
  dv.setUint32(4, h, true);
  const stream = new Blob([bytes])
    .stream()
    .pipeThrough(new DecompressionStream("deflate"))
    .getReader();
  let at = 12;
  for (;;) {
    const { value, done } = await stream.read();
    if (done) break;
    if (value.length > out.length - at) {
      await stream.cancel();
      throw Error("surface overflow");
    }
    out.set(value, at);
    at += value.length;
  }
  ensure(at === out.length, "short surface");
  return out;
}

// Same reliable WebTransport stream as the native owner. Only the local
// installation can select a cart. A grant contains no URL or executable.
type Link = Awaited<ReturnType<typeof connectTransport>>;
type Options = Offer & { dispW: number; dispH: number };
const wordBytes = 4;
const packetBytes = 3 * wordBytes;
const helloBytes = 64 + 21 * wordBytes;
function digest(bytes: number[]) {
  ensure(
    Array.isArray(bytes) &&
      bytes.length === 32 &&
      bytes.every((b) => Number.isInteger(b) && b >= 0 && b <= 255),
    "bad executor digest",
  );
  return bytes.map((n) => n.toString(16).padStart(2, "0")).join("");
}

export function approved(g: ExecutorGrant, m: Manifest) {
  return (
    g.origin === self.location.origin &&
    Number.isInteger(g.port) &&
    g.port > 0 &&
    g.port <= 65535 &&
    g.id === m.id &&
    digest(g.digest) === m.cart_sha256 &&
    !!digest(g.ticket) &&
    !!digest(g.certificate)
  );
}

function hello(g: ExecutorGrant, o: Options) {
  const data = new Uint8Array(helloBytes);
  data.set(g.ticket);
  data.set(g.digest, 32);
  const v = new DataView(data.buffer);
  const words = [
    o.dispW,
    o.dispH,
    o.gpuFeatures,
    o.textureEdge,
    o.storageBytes,
    ...(o.deviceProfile ?? []),
  ];
  ensure(words.length <= 21, "unexpected device profile");
  words.forEach((n, i) => v.setUint32(64 + i * 4, n ?? 0, true));
  return data.buffer;
}

async function exchange(
  link: Link,
  tick: number,
  payload: Bytes,
  init: boolean,
  capacity: number,
) {
  const buf = new Uint8Array(packetBytes + payload.length);
  const header = new DataView(buf.buffer);
  header.setUint32(0, tick, true);
  header.setUint32(init ? 8 : 4, payload.length, true);
  buf.set(payload, packetBytes);
  await link.send(buf.buffer);
  const data = new DataView(await link.read(packetBytes));
  const nextTick = data.getUint32(0, true),
    bytes = data.getUint32(4, true),
    state = data.getUint32(8, true);
  ensure(
    nextTick === (tick + Number(!init)) >>> 0 &&
      bytes <= capacity &&
      state > 0 &&
      state <= capacity &&
      (!init || !bytes),
    "invalid executor reply",
  );
  const tx = new Uint8Array(await link.read(bytes));
  const slab = new Uint8Array(await link.read(state));
  return { nextTick, tx, slab };
}

async function within<T>(job: Promise<T>, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(Error("executor timeout")), ms);
  });
  try {
    return await Promise.race([job, limit]);
  } finally {
    clearTimeout(timer);
  }
}

export function placement(
  machine: Machine,
  manifest: Manifest,
  options: Options,
  restore: (snapshot: Resume) => Promise<Machine>,
) {
  let channel: Link | undefined,
    confirmed: Resume | undefined,
    pending: Resume | undefined;
  async function local() {
    channel?.close();
    channel = undefined;
    if (confirmed) {
      machine = await restore(confirmed);
      confirmed = undefined;
    }
    pending = undefined;
  }
  return {
    close() {
      channel?.close();
      channel = undefined;
    },
    get machine() {
      return machine;
    },
    get remote() {
      return !!channel;
    },
    checkpoint() {
      return confirmed ? confirmed.slab.slice() : machine.checkpoint();
    },
    async move(to: number, grant?: ExecutorGrant) {
      if (!to) {
        await local();
        return { ok: true, owner: 0, nextTick: machine.nextTick };
      }
      let link: Link | undefined;
      try {
        ensure(
          to === 1 && !channel && grant && approved(grant, manifest),
          "unapproved move",
        );
        const slab = machine.checkpoint();
        ensure(slab, "missing checkpoint");
        const nextTick = machine.nextTick;
        link = await connectTransport(
          "https://127.0.0.1:" + grant.port + "/stitch/1",
          new Uint8Array(grant.certificate),
        );
        await link.send(hello(grant, options));
        const ack = await within(
          exchange(link, nextTick, slab, true, machine.cmdCap),
          5000,
        );
        ensure(
          ack.slab.length === slab.length &&
            ack.slab.every((b, i) => b === slab[i]),
          "restore mismatch",
        );
        confirmed = { nextTick, slab, sequence: machine.sequence };
        channel = link;
        return { ok: true, owner: to, nextTick, bytes: slab.length };
      } catch (error) {
        link?.close();
        console.warn("Stitch declined move", error);
        return { ok: false, owner: 0 };
      }
    },
    async prepare(input: Tick) {
      ensure(channel && confirmed && !pending, "invalid delegated tick");
      try {
        const rx = machine.encodeInput(input);
        const { tx, slab, nextTick } = await within(
          exchange(channel, confirmed.nextTick, rx, false, machine.cmdCap),
          1000,
        );
        const prep = machine.prepareReply(input, tx, slab);
        if (prep.idle)
          confirmed = { nextTick, slab, sequence: machine.sequence };
        else pending = { nextTick, slab, sequence: machine.sequence };
        return prep;
      } catch (error) {
        console.warn("Stitch resuming locally", error);
        await local();
        return machine.tickPrepare(input);
      }
    },
    commit() {
      if (pending) {
        confirmed = pending;
        pending = undefined;
      }
    },
    async discard() {
      if (pending) await local();
    },
  };
}
