import type {
  Bytes,
  Machine,
  Manifest,
  Executor,
  Resume,
  Tick,
} from "./protocol.ts";
interface LocationOptions {
  machine: Machine;
  manifest: Manifest;
  base: string;
  targets: Executor[];
  restore: (resume: Resume) => Promise<Machine>;
  receiver: () => Promise<Machine>;
  connect?: typeof endpoint;
}
interface Reply {
  id: number;
  op: string;
  build: string;
  nextTick: number;
  sha: string;
  state: string;
  w: number;
  h: number;
}
// One transaction per child worker. Window geometry, gestures and labels live in Stitch.
// Only private, explicitly granted executors may receive a canonical checkpoint.
import { sha256Hex } from "./machine.ts";

const decoder = new TextDecoder("utf-8", { fatal: true });
function ensure(ok: unknown, message: string): asserts ok {
  if (!ok) throw Error(message);
}
const digest = sha256Hex;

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

function endpoint(base: string, id: string, build: string) {
  ensure(/^[a-z0-9_]{1,16}$/.test(id), "bad endpoint");
  const url = new URL("surface/" + id, base);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  const socket = new WebSocket(url);
  socket.binaryType = "arraybuffer";
  let seq = 0,
    pending: {
      resolve: (data: Bytes) => void;
      reject: (error: Error) => void;
    } | null = null;
  const opened = new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = socket.onclose = () => {
      const error = Error("executor disconnected");
      reject(error);
      pending?.reject(error);
    };
  });
  socket.onmessage = ({ data }) => {
    if (!pending || !(data instanceof ArrayBuffer) || data.byteLength > 4194304)
      socket.close();
    else pending.resolve(new Uint8Array(data));
  };
  async function call(op: string, attrs: object = {}) {
    await opened;
    ensure(!pending, "overlapping requests");
    const id = ++seq;
    const request = JSON.stringify([{ id, op, ...attrs }]);
    ensure(
      new TextEncoder().encode(request).length <= 32768,
      "input budget exceeded",
    );
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const record = await new Promise<Bytes>((resolve, reject) => {
        pending = { resolve, reject };
        timer = setTimeout(() => reject(Error("executor timed out")), 4500);
        socket.send(request);
      });
      const end = record.indexOf(10);
      ensure(end > 0 && end < 1024, "bad reply");
      const info: Reply = JSON.parse(decoder.decode(record.subarray(0, end)));
      const body = record.subarray(end + 1);
      ensure(
        info.id === id &&
          info.op === op &&
          info.build === build &&
          Number.isInteger(info.nextTick) &&
          info.nextTick >= 0 &&
          info.nextTick <= 0xffffffff &&
          info.sha === (await digest(body)),
        "wrong build or corrupt reply",
      );
      socket.send("ack");
      return { ...info, body };
    } finally {
      clearTimeout(timer);
      pending = null;
    }
  }
  return { call, close: () => socket.close() };
}

export function placement({
  machine,
  manifest,
  base,
  targets,
  restore,
  receiver,
  connect = endpoint,
}: LocationOptions) {
  let remote: ReturnType<typeof endpoint> | null = null,
    owner = 0,
    nextTick = 0,
    moving = false;
  const build = manifest.release_sha256 ?? manifest.cart_sha256;
  return {
    get machine() {
      return machine;
    },
    get owner() {
      return owner;
    },
    get remote() {
      return !!remote;
    },
    async scanout(tick: Tick) {
      ensure(remote && !moving, "no running executor");
      const r = await remote.call("tick", {
        events: tick.events || [],
        mods: tick.keyMods,
      });
      nextTick = (nextTick + 1) >>> 0;
      ensure(
        r.state === "running" && r.nextTick === nextTick,
        "nonconsecutive remote tick",
      );
      return r.body.length ? inflateImage(r.body, r.w, r.h) : null;
    },
    async move(to: number) {
      ensure(
        !moving &&
          Number.isInteger(to) &&
          to >= 0 &&
          to !== owner &&
          (!to || targets[to - 1]?.carts.includes(manifest.id)),
        "invalid move",
      );
      moving = true;
      let candidate = null,
        frozen = false,
        retiring = false;
      try {
        if (to) {
          candidate = connect(base, targets[to - 1].id, build);
          const offer = await candidate.call("offer", { build });
          ensure(offer.state === "offered", "not admitted");
        }
        const view = to ? (remote ? machine : await receiver()) : null;
        let slab, n;
        if (remote) {
          const save = await remote.call("freeze");
          ensure(
            save.state === "frozen" && save.nextTick === nextTick,
            "bad boundary",
          );
          frozen = true;
          slab = save.body;
          n = nextTick;
        } else {
          slab = machine.checkpoint();
          n = machine.nextTick;
        }
        ensure(
          slab &&
            slab.length >= 56 &&
            slab.length <= 16384 &&
            new DataView(slab.buffer, slab.byteOffset).getUint32(0, true) ===
              0x31534746,
          "not checkpointable",
        );
        const sha = await digest(slab);
        let fresh = null;
        if (to) {
          const ready = await candidate!.call("prepare", {
            nextTick: n,
            sha,
            data: btoa(String.fromCharCode(...slab)),
            w: manifest.default_w,
            h: manifest.default_h,
          });
          ensure(
            ready.state === "ready" &&
              ready.nextTick === n &&
              ready.sha === sha,
            "restore refused",
          );
        } else {
          fresh = await restore({ slab, nextTick: n });
          ensure(
            fresh.nextTick === n && sha === (await digest(fresh.checkpoint()!)),
            "restore refused",
          );
        }
        // Never resume the old owner after retirement could have taken effect.
        retiring = true;
        if (remote) {
          ensure(
            (await remote.call("retire")).state === "empty",
            "retirement uncertain",
          );
          remote.close();
        }
        machine = fresh || view!;
        if (candidate) {
          const running = await candidate.call("commit");
          ensure(
            running.state === "running" && running.nextTick === n,
            "commit uncertain",
          );
        }
        remote = candidate;
        owner = to;
        nextTick = n;
        return { ok: true, owner, nextTick: n, bytes: slab.length, sha };
      } catch (error) {
        candidate?.close();
        if (retiring) throw error;
        if (frozen)
          ensure(
            (await remote!.call("thaw")).state === "running",
            "cannot thaw",
          );
        return { ok: false, owner };
      } finally {
        moving = false;
      }
    },
  };
}
