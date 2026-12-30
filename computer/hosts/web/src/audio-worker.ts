import {
  AudioChip,
  AudioRing,
  READ,
  WRITE,
  DRY,
  READY,
  type ChipMessage,
} from "./audio-chip.ts";

type Patch = Extract<ChipMessage, { type: "patch" }>;
type Config = { buffer: SharedArrayBuffer; port: MessagePort; width: number; period?: number };
type Replica = {
  module: WebAssembly.Module;
  patch: Patch;
  box: SharedArrayBuffer;
};
const chip = new AudioChip();
const scope = self as unknown as DedicatedWorkerGlobalScope;
type AsyncWait = {
  waitAsync(
    a: Int32Array,
    index: number,
    expected: number,
  ): { async: boolean; value: Promise<string> | string };
};
const wait = (a: Int32Array, value: number) =>
  (Atomics as unknown as AsyncWait).waitAsync(a, 0, value);

function mailbox() {
  const dsp = chip.chip!;
  return new Uint32Array(dsp.memory.buffer, dsp.mail_ptr(), dsp.mail_words());
}

// Each job transfers its word count in both directions. Positive means
// ready for DSP, negative means ready to reduce. Zero parks an idle lane.
class Box {
  flag: Int32Array;
  data: Uint32Array;
  constructor(buffer: SharedArrayBuffer) {
    this.flag = new Int32Array(buffer, 0, 1);
    this.data = new Uint32Array(buffer, 4);
  }
  send(words: Uint32Array, n: number) {
    this.data.set(words.subarray(0, Math.abs(n)));
    Atomics.store(this.flag, 0, n);
    Atomics.notify(this.flag, 0);
  }
}

let replica: Box | undefined;
async function serve(config: Replica) {
  if (!chip.chip) chip.install({ type: "chip", module: config.module }, 1);
  if (!chip.install(config.patch))
    throw chip.loadError ?? Error("Invalid replicated DSP patch");
  const mail = mailbox();
  if (replica) Atomics.notify(replica.flag, 0);
  const box = (replica = new Box(config.box));
  scope.postMessage("ready");
  while (replica === box) {
    const n = Atomics.load(box.flag, 0);
    if (n > 0) {
      mail.set(box.data.subarray(0, n));
      box.send(mail, -chip.chip!.work());
    } else {
      const parked = wait(box.flag, n);
      if (parked.async) await parked.value;
    }
  }
}

function mix({ port, buffer, width, period = 128 }: Config) {
  const ring = new AudioRing(buffer),
    c = ring.cursor;
  // Cover the device period with at least two quanta so the worker can
  // refill one while the worklet consumes the other. Never discard PCM.
  const minimum = Math.min(ring.frames, Math.max(2, Math.ceil(period / 128)) * 128);
  let lead = minimum, reserve = minimum, lastDry = 0, cleanFrames = 0;
  let module: WebAssembly.Module, patch: Patch;
  let mail: Uint32Array;
  const pool: Worker[] = [];
  const boxes: Box[] = [];
  let capacity = width;
  let generation = 0,
    previousDry = 0,
    parallel = false,
    blocks = 0,
    slow = 0,
    worst = 0,
    busy = 0;
  let failed = false, adaptive = true;
  function fail(error: unknown) {
    if (failed) return;
    failed = true;
    generation++;
    pool.forEach((w) => w.terminate());
    port.postMessage({ type: "failed", error: String(error) });
  }
  chip.start = (slot, n) => {
    parallel = true;
    boxes[slot - 1].send(mail, n);
  };
  chip.finish = (slot) => {
    const box = boxes[slot - 1];
    let n = Atomics.load(box.flag, 0);
    // The coordinator is a dedicated worker. The AudioWorklet only reads.
    if (n > 0) {
      if (Atomics.wait(box.flag, 0, n, 250) === "timed-out")
        throw Error("DSP lane stalled");
      n = Atomics.load(box.flag, 0);
    }
    if (n >= 0) throw Error("Invalid DSP completion");
    mail.set(box.data.subarray(0, -n));
  };

  function renderVector(write: number) {
    const begin = performance.now();
    const queued = (write - Atomics.load(c, READ)) >>> 0;
    chip.chip!.pull_at(128, performance.timeOrigin + begin - Math.max(128, lead - queued) / 48);
    const ms = performance.now() - begin;
    worst = Math.max(ms, worst);
    busy += ms;
    if (ms > 128 / 48) slow++;
    ring.samples.set(chip.samples!, 2 * ((write >>> 0) % ring.frames));
    Atomics.store(c, WRITE, write + 128);
    blocks++;
    return ms;
  }

  async function pump(version: number) {
    const dsp = chip.chip!;
    let burst = 0, windowMs = 0, longest = 0, vectors = 0;
    while (version === generation) {
      const read = Atomics.load(c, READ),
        write = Atomics.load(c, WRITE);
      if (((write - read) >>> 0) + 128 > lead) {
        Atomics.store(c, READY, 1);
        const parked = wait(c, read);
        if (parked.async) {
          await parked.value;
          burst = 0;
        }
        continue;
      }
      const dry = Atomics.load(c, DRY);
      if (dry !== lastDry) {
        lastDry = dry;
        reserve = Math.min(ring.frames, lead + 128);
        lead = reserve;
        cleanFrames = 0;
      } else if (reserve > minimum && (cleanFrames += 128) >= 48000) {
        // After a clean second let a single quantum drain. A temporary
        // stall shouldn't add latency for the rest of the performance.
        reserve -= 128;
        cleanFrames = 0;
      }
      const ms = renderVector(write);
      // A page pressure report may be half a second away. Use one ring
      // of observations and discard its longest vector so a single wakeup
      // hiccup cannot steal a note. Only act if the queue is draining.
      windowMs += ms;
      longest = Math.max(longest, ms);
      if (++vectors * 128 >= ring.frames) {
        const queued = (write + 128 - Atomics.load(c, READ)) >>> 0;
        // Cover measured processing time when polyphony gets expensive.
        // Ignore the longest block, as for the pressure test below.
        const work = (windowMs - longest) / (vectors - 1);
        // A parallel voice batch has an extra worker wake and join on
        // its critical path. Give it a quantum of scheduling headroom.
        const needed = Math.ceil((period + 48 * work) / 128) * 128 + (parallel ? 128 : 0);
        parallel = false;
        lead = Math.max(reserve, Math.min(ring.frames, needed));
        if (adaptive && queued <= lead / 2 &&
            windowMs - longest > 0.94 * (vectors - 1) * 128 / 48) {
          dsp.voice_load(1);
          previousDry = Atomics.load(c, DRY);
        }
        vectors = windowMs = longest = 0;
      }
      // Bound a refill even if an overloaded mixer never catches up. Let
      // MIDI releases, topology edits and pressure reports get serviced.
      if (++burst * 128 > ring.frames) {
        burst = 0;
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
    }
  }

  async function configure(reuse = false) {
    const version = ++generation;
    Atomics.notify(c, READ);
    const dsp = chip.chip!;
    const helpers = Math.min(dsp.lanes(), capacity) - 1;
    while (pool.length > helpers) pool.pop()!.terminate();
    mail = mailbox();
    // Allocate new Wasm heaps one at a time. An ordinary cable change
    // reuses the same panes, so the existing workers can update together.
    function update(i: number) {
      let worker = pool[i];
      if (!worker) {
        worker = new Worker(scope.location.href, {
          type: "module",
          name: "Stitch DSP " + (i + 1),
        });
        worker.onerror = (e) => fail(e.message);
        pool.push(worker);
      }
      if (!boxes[i] || boxes[i].data.length < mail.length)
        boxes[i] = new Box(new SharedArrayBuffer(4 + mail.byteLength));
      const box = boxes[i];
      Atomics.store(box.flag, 0, 0);
      return new Promise<string>((resolve) => {
        worker.onmessage = (e) => resolve(e.data);
        worker.postMessage({ module, patch, box: box.data.buffer });
      });
    }
    function admitted(status: string, index: number) {
      if (status === "ready") return true;
      if (status !== "capacity") throw Error(status);
      // Keep headroom for adding UI panes and larger patches.
      capacity = Math.max(1, index);
      while (pool.length >= capacity) pool.pop()!.terminate();
      console.info("Stitch admitted " + capacity + " DSP lanes within available Wasm memory");
      return false;
    }
    if (reuse && pool.length === helpers) {
      const results = await Promise.all(pool.map((_, i) => update(i)));
      results.every(admitted);
    } else {
      for (let i = 0; i < helpers; i++)
        if (!admitted(await update(i), i)) break;
    }
    boxes.length = pool.length;
    dsp.parallel(1 + pool.length);
    if (!patch.nodes.length) {
      Atomics.store(c, READY, 0);
      Atomics.store(c, WRITE, Atomics.load(c, READ));
      return;
    }
    void pump(version).catch(fail);
  }
  async function message(msg: ChipMessage) {
    if (failed) return;
    if (msg.type === "chip") {
      module = msg.module;
      if (!chip.install(msg, width))
        throw chip.loadError ?? Error("Invalid DSP patch");
      if (patch) await configure();
    } else if (msg.type === "patch") {
      // The workers cannot render during a graph swap. Finish a little
      // extra PCM on the old graph before handing the replicas new ports.
      // The ordinary pump lets this temporary reserve drain afterwards.
      if (chip.chip && patch?.nodes.length && msg.nodes.length) {
        const read = Atomics.load(c, READ);
        // One device request may consume multiple worklet quanta.
        const target = Math.min(ring.frames, lead + Math.ceil(period / 128) * 128);
        for (let write = Atomics.load(c, WRITE);
             ((write - read) >>> 0) + 128 <= target; write += 128)
          renderVector(write);
      }
      const previous = chip.chip?.lanes() ?? 1;
      chip.chip?.parallel(capacity);
      if (!chip.install(msg)) {
        // Staging a rejected patch can still grow the leader's Wasm memory.
        chip.chip?.parallel(previous);
        if (chip.chip) mail = mailbox();
        port.postMessage({
          type: "rejected",
          reason: String(chip.loadError ?? "Invalid patch"),
        });
        return;
      }
      const reuse = patch?.nodes.length === msg.nodes.length &&
        msg.nodes.every((value, i) => i % 10 > 1 || value === patch.nodes[i]);
      patch = msg;
      if (chip.chip) await configure(reuse);
    } else if (msg.type === "monitor") {
      const dry = Atomics.load(c, DRY);
      adaptive = msg.adaptive !== false;
      if (adaptive && msg.pressure !== 0) {
        // A scheduling hiccup grows the ring first. Reclaim voices only
        // for sustained DSP overload (above) or repeated starvation.
        if (dry - previousDry > 128) msg.pressure = 1;
        previousDry = dry;
      }
      if (!adaptive) { previousDry = dry; msg.pressure = 0; }
      chip.control(msg, port, {
        blocks,
        slow,
        worst,
        busy,
        dry,
        read: Atomics.load(c, READ), lead, period,
      });
    } else chip.control(msg, port);
  }
  let pending = Promise.resolve();
  port.onmessage = (e) => {
    pending = pending.then(() => message(e.data)).catch(fail);
  };
}

scope.onmessage = (e: MessageEvent<Config | Replica>) => {
  if ("port" in e.data) mix(e.data);
  else
    void serve(e.data).catch((error) =>
      scope.postMessage(
        error instanceof RangeError ? "capacity" : String(error),
      ),
    );
};
