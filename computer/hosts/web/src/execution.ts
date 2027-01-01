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
  await inflateInto(bytes, out.subarray(12));
  return out;
}

async function inflateInto(bytes: Bytes, out: Bytes) {
  const stream = new Blob([bytes])
    .stream()
    .pipeThrough(new DecompressionStream("deflate"))
    .getReader();
  let at = 0;
  for (;;) {
    const { value, done } = await stream.read();
    if (done) break;
    if (value.length > out.length - at) {
      await stream.cancel();
      throw Error("inflated data overflow");
    }
    out.set(value, at);
    at += value.length;
  }
  ensure(at === out.length, "short inflated data");
}

// Same reliable WebTransport stream as the native owner. Only the local
// installation can select a cart. A grant contains no URL or executable.
type Link = Awaited<ReturnType<typeof connectTransport>>;
type Options = Offer & {
  dispW: number;
  dispH: number;
  library?: Map<string, Uint8Array>;
};
const wordBytes = 4;
const packetBytes = 3 * wordBytes;
const helloBytes = 96 + 21 * wordBytes;
function digest(bytes: number[]) {
  ensure(
    Array.isArray(bytes) &&
      bytes.length === 32 &&
      bytes.every((b) => Number.isInteger(b) && b >= 0 && b <= 255),
    "bad executor digest",
  );
  return bytes.map((n) => n.toString(16).padStart(2, "0")).join("");
}

export function privateHost(host: string) {
  if (typeof host !== "string") return false;
  const parts = host.split(".").map(Number);
  if (
    parts.length !== 4 ||
    parts.join(".") !== host ||
    !parts.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)
  )
    return false;
  const [a, b = 0] = parts;
  return (
    host === "127.0.0.1" ||
    a === 10 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127)
  );
}

export function approved(g: ExecutorGrant, m: Manifest) {
  return (
    privateHost(g.host) &&
    g.origin === self.location.origin &&
    Number.isInteger(g.port) &&
    g.port > 0 &&
    g.port <= 65535 &&
    g.id === m.id &&
    digest(g.digest) === m.cart_sha256 &&
    !!digest(g.library) &&
    !!digest(g.ticket) &&
    !!digest(g.certificate)
  );
}

function hello(g: ExecutorGrant, o: Options) {
  const data = new Uint8Array(helloBytes);
  data.set(g.ticket);
  data.set(g.digest, 32);
  data.set(g.library, 64);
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
  words.forEach((n, i) => v.setUint32(96 + i * 4, n ?? 0, true));
  return data.buffer;
}

// Worker views share one FGS1 backing store. Transfer only the launch aliases,
// and only after confirming both hosts installed the same directory.
async function libraryBindings(
  g: ExecutorGrant,
  tree?: Map<string, Uint8Array>,
) {
  const first = tree?.values().next().value;
  ensure(tree && first, "missing executor system library");
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new Uint8Array(first.buffer).slice(),
  );
  ensure(
    digest(g.library) === digest(Array.from(new Uint8Array(hash))),
    "executor system library mismatch",
  );
  const sources = new Map<Uint8Array, string>();
  for (const [name, data] of tree)
    if (name.startsWith("lib/")) sources.set(data, name);
  let text = "";
  for (const [alias, data] of tree) {
    if (!alias.startsWith("mnt/")) continue;
    const name = sources.get(data);
    ensure(name, "unknown system library alias");
    if (alias.startsWith("mnt/font/") && name === "lib/" + alias.slice(4))
      continue;
    text += alias + "\0" + name + "\0";
  }
  return new TextEncoder().encode(text);
}

type Sample = { raw: number; wire: number; patch: number; state: number };

async function exchange(
  link: Link,
  tick: number,
  payload: Bytes,
  previous: Bytes | undefined,
  capacity: number,
  observe?: (sample: Sample) => void,
  bindings?: Bytes,
) {
  const init = !previous;
  const prefix = bindings?.length ?? 0;
  const buf = new Uint8Array(packetBytes + prefix + payload.length);
  const header = new DataView(buf.buffer);
  header.setUint32(0, tick, true);
  header.setUint32(init ? 8 : 4, payload.length, true);
  if (bindings) {
    header.setUint32(4, prefix, true);
    buf.set(bindings, packetBytes);
  }
  buf.set(payload, packetBytes + prefix);
  await link.send(buf.buffer);
  return readReply(
    link,
    (tick + Number(!init)) >>> 0,
    previous,
    capacity,
    observe,
  );
}

export async function readReply(
  link: Pick<Link, "read">,
  expected: number,
  previous: Bytes | undefined,
  capacity: number,
  observe?: (sample: Sample) => void,
) {
  const data = new DataView(await link.read(24));
  const nextTick = data.getUint32(0, true),
    bytes = data.getUint32(4, true),
    patch = data.getUint32(8, true),
    raw = data.getUint32(12, true),
    prefix = data.getUint32(16, true),
    suffix = data.getUint32(20, true),
    state = prefix + patch + suffix;
  ensure(
    nextTick === expected &&
      bytes <= raw &&
      (bytes === 0) === (raw === 0) &&
      raw <= capacity &&
      prefix + suffix <= (previous?.length ?? 0) &&
      state > 0 &&
      state <= capacity &&
      (previous || !bytes),
    "invalid executor reply",
  );
  const payload =
    bytes + patch
      ? new Uint8Array(await link.read(bytes + patch))
      : new Uint8Array();
  const body = payload.subarray(0, bytes);
  const tx = bytes === raw ? body : new Uint8Array(raw);
  if (bytes !== raw) await inflateInto(body, tx);
  const slab = new Uint8Array(state);
  if (previous) {
    slab.set(previous.subarray(0, prefix));
    slab.set(previous.subarray(previous.length - suffix), prefix + patch);
  }
  slab.set(payload.subarray(bytes), prefix);
  observe?.({ raw, wire: bytes, patch, state });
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
  observe?: (sample: Sample) => void,
) {
  let channel: Link | undefined,
    confirmed: Resume | undefined,
    pending: Resume | undefined,
    closed = false;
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
      closed = true;
      channel?.close();
      channel = undefined;
      pending = undefined;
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
          to === 1 &&
            !closed &&
            !channel &&
            !confirmed &&
            grant &&
            approved(grant, manifest),
          "unapproved move",
        );
        const bindings = await libraryBindings(grant, options.library);
        const slab = machine.checkpoint();
        ensure(slab, "missing checkpoint");
        const nextTick = machine.nextTick;
        link = await connectTransport(
          "https://" + grant.host + ":" + grant.port + "/stitch/3",
          new Uint8Array(grant.certificate),
        );
        ensure(!closed, "executor closed during connection");
        await link.send(hello(grant, options));
        const ack = await within(
          exchange(
            link,
            nextTick,
            slab,
            undefined,
            machine.cmdCap,
            undefined,
            bindings,
          ),
          5000,
        );
        ensure(
          ack.slab.length === slab.length &&
            ack.slab.every((b, i) => b === slab[i]),
          "restore mismatch",
        );
        ensure(!closed && !channel, "executor changed during transfer");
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
      const owner = channel;
      try {
        const rx = machine.encodeInput(input);
        const { tx, slab, nextTick } = await within(
          exchange(
            channel,
            confirmed.nextTick,
            rx,
            confirmed.slab,
            machine.cmdCap,
            observe,
          ),
          1000,
        );
        // Two executors may have started from the same checkpoint and tick.
        // Only the stream which still owns this pane may publish or recover it.
        if (channel !== owner) return;
        const prep = machine.prepareReply(input, tx, slab);
        if (prep.idle)
          confirmed = { nextTick, slab, sequence: machine.sequence };
        else pending = { nextTick, slab, sequence: machine.sequence };
        return prep;
      } catch (error) {
        if (channel !== owner) return;
        console.warn("Stitch resuming locally", error);
        await local();
        if (closed) return;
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
