import {
  AudioChip,
  AudioRing,
  READ,
  WRITE,
  DRY,
  READY,
  ACTIVE,
  DRAINING,
  type ChipMessage,
} from "./audio-chip.ts";

type Patch = Extract<ChipMessage, { type: "patch" }>;
type Config = {
  buffer: SharedArrayBuffer;
  port: MessagePort;
  width: number;
  period?: number;
};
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

// A helper has no other messages while rendering. Wake it directly for
// each vector and explicitly hand control back to the event loop for edits.
const RECONFIGURE = -0x80000000;
async function serve(config: Replica) {
  if (!chip.chip) chip.install({ type: "chip", module: config.module }, 1);
  if (!chip.install(config.patch))
    throw chip.loadError ?? Error("Invalid replicated DSP patch");
  const mail = mailbox();
  const box = new Box(config.box);
  Atomics.store(box.flag, 0, 0);
  scope.postMessage("ready");
  for (;;) {
    const n = Atomics.load(box.flag, 0);
    if (n === RECONFIGURE) return;
    if (n > 0) {
      mail.set(box.data.subarray(0, n));
      box.send(mail, -chip.chip!.work());
    } else {
      Atomics.wait(box.flag, 0, n);
    }
  }
}

function mix({ port, buffer, width, period = 128 }: Config) {
  const ring = new AudioRing(buffer),
    c = ring.cursor;
  // Cover the device period with at least two quanta so the worker can
  // refill one while the worklet consumes the other. Never discard PCM.
  const minimum = Math.min(
    ring.frames,
    Math.max(2, Math.ceil(period / 128)) * 128,
  );
  const request = Math.ceil(period / 128) * 128;
  let suspendable = false,
    sleeping = false;
  let quiet = 0,
    sleeps = 0,
    pressureCuts = 0;
  let firstInput = Infinity;
  const floor = () =>
    suspendable ? Math.min(ring.frames, minimum + request) : minimum;
  // Coalesce a MIDI chord without depending on platform timer granularity.
  const wake = new MessageChannel();
  wake.port1.addEventListener("message", ({ data: version }) => {
    if (version !== generation || failed) return;
    if (Atomics.load(c, READ) === Atomics.load(c, WRITE))
      Atomics.store(c, READY, 0);
    void pump(version).catch(fail);
  });
  wake.port1.start();
  let lead = minimum,
    reserve = minimum,
    lastDry = 0,
    cleanFrames = 0;
  let module: WebAssembly.Module, patch: Patch;
  let mail: Uint32Array;
  const pool: Worker[] = [];
  const boxes: Box[] = [];
  let capacity = width;
  let generation = 0,
    parallel = false,
    blocks = 0,
    slow = 0,
    worst = 0,
    busy = 0;
  let failed = false,
    adaptive = true;
  function fail(error: unknown) {
    if (failed) return;
    failed = true;
    generation++;
    pool.forEach((w) => w.terminate());
    port.postMessage({ type: "failed", error: String(error) });
  }
  chip.start = (slot, n) => {
    if (!parallel)
      lead = Math.max(
        lead,
        Math.min(ring.frames, floor() + Math.max(request, 256)),
      );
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
    // The queued audio already pays for output lead. Place the earliest
    // live input at the first writable sample, retaining relative timing
    // within this quantum (including short note-on/off pairs).
    const now = performance.timeOrigin + begin;
    const start = Math.min(now, Math.max(now - 128 / 48, firstInput));
    firstInput = Infinity;
    chip.chip!.present(now + ((write - Atomics.load(c, READ)) >>> 0) / 48);
    chip.chip!.pull_at(128, start);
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
    let burst = 0,
      windowMs = 0,
      longest = 0,
      vectors = 0,
      behind = false;
    for (;;) {
      if (version !== generation) break;
      const read = Atomics.load(c, READ),
        write = Atomics.load(c, WRITE);
      if (((write - read) >>> 0) + 128 > lead) {
        // Once an opt-in instrument has gone completely silent, drain its
        // remaining PCM and stop rendering. Input and repatching wake it.
        if (quiet >= lead) {
          Atomics.store(c, READY, DRAINING);
          sleeping = true;
          sleeps++;
          return;
        }
        Atomics.store(c, READY, ACTIVE);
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
      // Cold polyphonic attacks and rewires can wake several workers at
      // once. Cover a measured stall immediately, then drain the extra
      // PCM at the ordinary clean-stream rate. Never grow on serial notes.
      if (parallel) {
        // During cold prefill a busy worker has little spare time to
        // catch up during the first UI frame. Scale that margin by load.
        const starting = Atomics.load(c, READY) === 0;
        const load = Math.min(1, (ms * 48) / 128);
        const margin = Math.max(starting ? (1000 / 60) * load : 0, 2 * ms);
        const cover = Math.min(
          ring.frames,
          floor() + Math.ceil((margin * 48) / 128) * 128,
        );
        if (cover > reserve) {
          reserve = cover;
          lead = Math.max(lead, reserve);
          cleanFrames = 0;
        }
      }
      quiet = suspendable && dsp.idle() ? quiet + 128 : 0;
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
        // its critical path. Cover one extra device request.
        const needed =
          Math.max(floor(), Math.ceil((period + 48 * work) / 128) * 128) +
          (parallel ? Math.max(256, request) : 0);
        parallel = false;
        lead = Math.max(reserve, Math.min(ring.frames, needed));
        const overloaded = adaptive && queued <= lead / 2 && work > 128 / 48;
        if (overloaded && behind) {
          dsp.voice_load(1);
          pressureCuts++;
        }
        behind = overloaded;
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
    sleeping = false;
    quiet = 0;
    suspendable = patch.nodes.length > 0 && chip.handles.size > 0;
    for (const handle of chip.handles.values()) suspendable &&= handle.standby;
    lead = Math.max(lead, floor());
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
        worker.addEventListener("error", (e) => fail(e.message));
        pool.push(worker);
      } else {
        const previous = boxes[i];
        Atomics.store(previous.flag, 0, RECONFIGURE);
        Atomics.notify(previous.flag, 0);
      }
      if (!boxes[i] || boxes[i].data.length < mail.length)
        boxes[i] = new Box(new SharedArrayBuffer(4 + mail.byteLength));
      const box = boxes[i];
      return new Promise<string>((resolve) => {
        worker.addEventListener("message", (e) => resolve(e.data));
        worker.postMessage({ module, patch, box: box.data.buffer });
      });
    }
    function admitted(status: string, index: number) {
      if (status === "ready") return true;
      if (status !== "capacity") throw Error(status);
      // Keep the coordinator and every helper that actually opened the graph.
      capacity = index + 1;
      while (pool.length >= capacity) pool.pop()!.terminate();
      console.info(
        "Stitch admitted " +
          capacity +
          " DSP lanes within available Wasm memory",
      );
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
      if (!sleeping && chip.chip && patch?.nodes.length && msg.nodes.length) {
        // The worklet keeps draining during prefill. A stale read cursor
        // overstates the time left to reconfigure the replicas. Recheck
        // after each block and bound the work even on an overloaded patch.
        const extra =
          chip.chip.voice_load(0) > 1 ? Math.max(2 * request, lead) : request;
        const target = Math.min(ring.frames, lead + extra);
        let write = Atomics.load(c, WRITE);
        for (let filled = 0; filled < target; filled += 128) {
          const queued = (write - Atomics.load(c, READ)) >>> 0;
          if (queued + 128 > target) break;
          renderVector(write);
          write += 128;
        }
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
      const reuse =
        patch?.nodes.length === msg.nodes.length &&
        msg.nodes.every((value, i) => i % 10 > 1 || value === patch.nodes[i]);
      patch = msg;
      if (chip.chip) await configure(reuse);
    } else if (msg.type === "locate" || msg.type === "clock") {
      chip.control(msg, port);
    } else if (msg.type === "monitor") {
      const dry = Atomics.load(c, DRY);
      adaptive = msg.adaptive !== false;
      // A dry ring measures jitter as well as work. Only sustained
      // compute pressure in pump may evict voices on the worker path.
      if (!adaptive || msg.pressure > 0) msg.pressure = 0;
      chip.control(msg, port, {
        blocks,
        slow,
        worst,
        busy,
        dry,
        read: Atomics.load(c, READ),
        lead,
        period,
        sleeps,
        pressureCuts,
      });
    } else {
      if (msg.stamp !== undefined && Number.isFinite(msg.stamp))
        firstInput = Math.min(firstInput, msg.stamp);
      chip.control(msg, port);
      if (sleeping) {
        sleeping = false;
        quiet = 0;
        wake.port2.postMessage(generation);
      }
    }
  }
  let pending = Promise.resolve();
  port.addEventListener("message", (e) => {
    pending = pending.then(() => message(e.data)).catch(fail);
  });
  port.start();
}

scope.addEventListener("message", (e: MessageEvent<Config | Replica>) => {
  if ("port" in e.data) mix(e.data);
  else
    void serve(e.data).catch((error) =>
      scope.postMessage(
        error instanceof RangeError ? "capacity" : String(error),
      ),
    );
});
