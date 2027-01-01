import type { ChipExports } from "./abi.ts";
export type ChipMessage =
  | { type: "clock"; origin: number; audioOrigin: number }
  | { type: "locate"; attenuation: number; output?: number; epoch?: number }
  | { type: "chip"; module: WebAssembly.Module }
  | {
      type: "patch";
      nodes: Uint32Array<ArrayBuffer>;
      links: Uint32Array<ArrayBuffer>;
      modules: WebAssembly.Module[];
      assets?: (Uint8Array | undefined)[];
    }
  | { type: "monitor"; pressure: number; adaptive?: boolean }
  | { type: "midi"; word: number; stamp?: number; audioMs?: number }
  | {
      type: "typing";
      code: number;
      state: number;
      mods: number;
      stamp?: number;
      audioMs?: number;
    };
type Store = { api: WebAssembly.Exports; addr: number; packet: Uint32Array };
export class AudioChip {
  stores = new Map<WebAssembly.Module, Store>();
  chip?: ChipExports;
  nodes = new Uint32Array();
  samples?: Float32Array;
  links = new Uint32Array();
  modules: WebAssembly.Module[] = [];
  assets?: (Uint8Array | undefined)[];
  handles = new Map<
    number,
    {
      store: Store;
      port: number;
      epoch: number;
      standby: boolean;
      batch?: Uint32Array;
      sharedBatch?: Uint32Array;
      run: (n: number) => number;
      memory: WebAssembly.Memory;
      close?: () => void;
      shared?: Uint32Array;
      prefix?: Uint32Array;
      header?: Uint32Array;
      traceFree: boolean;
    }
  >();
  nextHandle = 1;
  loadError: unknown;

  // Processor state is private to a pane generation. Only the patch
  // publisher creates them. Wasm code is compiled in the pane worker.
  start: (slot: number, n: number) => void = () => {
    throw Error("No worker pool");
  };
  finish: (slot: number) => void = () => {
    throw Error("No worker pool");
  };
  env = {
    dsp_width: (id: number) => {
      const v = this.handles.get(id);
      return v?.batch ? v.batch.length / v.store.packet.length : 0;
    },
    dsp_start: (slot: number, n: number) => this.start(slot, n),
    dsp_finish: (slot: number) => this.finish(slot),
    dsp_open: (_ctx: number, port: number, epoch: number, shape: number) => {
      for (let i = 0; i < this.nodes.length; i += 10) {
        if (this.nodes[i] !== port || this.nodes[i + 1] !== epoch) continue;
        try {
          const module = this.modules[i / 10];
          const store = this.stores.get(module);
          const api = store?.api ?? new WebAssembly.Instance(module).exports;
          const addr = store?.addr ?? (api.setup as () => number)();
          const state = store ? (api.create_state as () => number)() : 0;
          const memory = api.memory as WebAssembly.Memory;
          const bytes = this.assets?.[i / 10];
          if (bytes || api.bind_asset) {
            if (
              !bytes?.length ||
              store ||
              api.create_state ||
              typeof api.reserve_asset !== "function" ||
              typeof api.bind_asset !== "function"
            ) {
              throw new Error("DSP asset or loader missing");
            }
            const dest =
              (api.reserve_asset as (n: number) => number)(bytes.length) >>> 0;
            if (!dest || dest > memory.buffer.byteLength - bytes.length)
              return 0;
            new Uint8Array(memory.buffer, dest, bytes.length).set(bytes);
            if ((api.bind_asset as () => number)() !== 1)
              throw new Error("DSP rejected asset");
          }
          const info = new Uint32Array(memory.buffer, addr, 5).slice();
          if (
            (info[0] !== 0x32505344 &&
              info[0] !== 0x33505344 &&
              info[0] !== 0x34505344) ||
            typeof api.process !== "function" ||
            info[3]! > memory.buffer.byteLength / 4
          )
            return 0;
          const words = 136 + 256 * (info[1]! + info[2]!);
          const offset = info[4]!;
          let batch: Uint32Array | undefined;
          // Only the primary state of a store owns the batch export.
          const width = Math.min(16, Math.floor((128 * 1024) / (4 * words)));
          if (
            !store &&
            info[0] === 0x34505344 &&
            !info[3] &&
            width > 1 &&
            typeof api.reserve_batch === "function" &&
            typeof api.process_batch === "function"
          ) {
            const ptr = api.reserve_batch(width) >>> 0;
            if (ptr) batch = new Uint32Array(memory.buffer, ptr, words * width);
          }
          const packet = new Uint32Array(memory.buffer, offset, words);
          const descriptor = new Uint32Array(
            this.chip!.memory.buffer,
            shape,
            4,
          );
          descriptor.set(info.subarray(1, 4));
          descriptor[3] = (info[0]! - 0x32505344) >>> 24;
          const id = this.nextHandle++;
          const shared = store ?? { api, addr, packet };
          // A setup allocation may grow Wasm memory and detach earlier views.
          shared.packet = packet;
          if (
            typeof api.create_state === "function" &&
            typeof api.process_state === "function" &&
            typeof api.free_state === "function"
          )
            this.stores.set(module, shared);
          const run = store
            ? (n: number) =>
                (api.process_state as (state: number, n: number) => number)(
                  state,
                  n,
                )
            : (api.process as (n: number) => number);
          const close = store
            ? () => (api.free_state as (state: number) => void)(state)
            : undefined;
          this.handles.set(id, {
            store: shared,
            traceFree: info[3] === 0,
            port,
            epoch,
            batch,
            standby:
              typeof api.can_suspend === "function" && api.can_suspend() === 1,
            run,
            memory,
            close,
          });
          return id;
        } catch (error) {
          this.loadError = error;
          return 0;
        }
      }
      return 0;
    },
    dsp_process: (id: number, p: number, words: number, n: number) => {
      const v = this.handles.get(id);
      if (!v) return 0;
      const packet = v.store.packet;
      try {
        if (packet.length !== words) {
          const batch = v.batch;
          if (
            !batch ||
            words <= 0 ||
            words > batch.length ||
            words % packet.length !== 0
          )
            return 0;
          if (
            v.sharedBatch?.buffer !== this.chip!.memory.buffer ||
            v.sharedBatch.byteOffset !== p ||
            v.sharedBatch.length !== words
          )
            v.sharedBatch = new Uint32Array(this.chip!.memory.buffer, p, words);
          batch.set(v.sharedBatch);
          if (
            (v.store.api.process_batch as (n: number, count: number) => number)(
              n,
              words / packet.length,
            ) !== 1 ||
            v.memory.buffer !== batch.buffer
          )
            return 0;
          v.sharedBatch.set(
            words === batch.length ? batch : batch.subarray(0, words),
          );
          return 1;
        }
        if (
          v.traceFree &&
          (v.header?.buffer !== this.chip!.memory.buffer ||
            v.header.byteOffset !== p)
        )
          v.header = new Uint32Array(this.chip!.memory.buffer, p, 9);
        const header = v.header;
        const used =
          header &&
          header[0]! & 0x10000000 &&
          header[8]! >= 136 &&
          header[8]! < words
            ? header[8]!
            : words;
        if (
          v.shared?.buffer !== this.chip!.memory.buffer ||
          v.shared.byteOffset !== p ||
          v.shared.length !== used ||
          v.prefix?.buffer !== packet.buffer ||
          v.prefix.byteOffset !== packet.byteOffset
        ) {
          v.shared = new Uint32Array(this.chip!.memory.buffer, p, used);
          v.prefix = used === words ? packet : packet.subarray(0, used);
        }
        v.prefix.set(v.shared);
        if (v.run(n) !== 1 || v.memory.buffer !== packet.buffer) return 0;
        v.shared.set(v.prefix);
        return 1;
      } catch {
        return 0;
      }
    },
    dsp_close: (id: number) => {
      this.handles.get(id)?.close?.();
      this.handles.delete(id);
    },
  };

  // Publish between pulls. Packet views are reused until memory grows.
  publish() {
    const dsp = this.chip;
    if (!dsp) return;
    this.loadError = undefined;
    const ptr = dsp.stage(this.nodes.length / 10);
    new Uint32Array(dsp.memory.buffer, ptr, this.nodes.length).set(this.nodes);
    const wires = dsp.stage_links(this.links.length / 4);
    new Uint32Array(dsp.memory.buffer, wires, this.links.length).set(
      this.links,
    );
    // Module identity survives a structured clone inside one message. Rejoin
    // existing stores by the stable port/epoch lease across later publications.
    for (const v of this.handles.values()) {
      if (!v.store.api.create_state) continue;
      for (let i = 0; i < this.nodes.length; i += 10) {
        if (this.nodes[i] === v.port && this.nodes[i + 1] === v.epoch)
          this.stores.set(this.modules[i / 10], v.store);
      }
    }
    const accepted = dsp.publish();
    this.stores.clear();
    this.samples = new Float32Array(dsp.memory.buffer, dsp.pcm_ptr(), 256);
    return !!accepted;
  }

  install(msg: Extract<ChipMessage, { type: "chip" | "patch" }>, width = 0) {
    if (msg.type === "chip") {
      this.chip = new WebAssembly.Instance(msg.module, { env: this.env })
        .exports as unknown as ChipExports;
      this.chip.parallel(width);
    } else {
      this.nodes = msg.nodes;
      this.links = msg.links;
      this.modules = msg.modules;
      this.assets = msg.assets;
    }
    return !this.chip || this.publish();
  }

  control(
    msg: Extract<
      ChipMessage,
      { type: "monitor" | "typing" | "midi" | "locate" | "clock" }
    >,
    port: Pick<MessagePort, "postMessage">,
    stats = {},
    worklet = false,
  ) {
    const dsp = this.chip;
    if (msg.type === "clock") {
      dsp?.align(worklet ? msg.audioOrigin : msg.origin);
      return;
    }
    if (msg.type === "locate") {
      if (msg.output !== undefined && msg.epoch !== undefined)
        dsp?.locate_output(msg.output, msg.epoch, msg.attenuation);
      else dsp?.locate(msg.attenuation);
      return;
    }
    if (msg.type === "midi") {
      dsp?.midi_at(msg.word, (worklet ? msg.audioMs : msg.stamp) ?? 0);
      return;
    }
    if (msg.type === "typing") {
      dsp?.typing_at(
        msg.code,
        msg.state,
        msg.mods,
        (worklet ? msg.audioMs : msg.stamp) ?? 0,
      );
      return;
    }
    if (dsp)
      for (let i = 0; i < this.nodes.length; i += 10) {
        const id = this.nodes[i],
          epoch = this.nodes[i + 1];
        const count = dsp.read_trace(id, epoch);
        if (!count) continue;
        const bytes = new Uint8Array(
          dsp.memory.buffer,
          dsp.trace_ptr(),
          count * 4,
        ).slice();
        port.postMessage({ port: id, epoch, bytes }, [bytes.buffer]);
      }
    port.postMessage({
      type: "done",
      voices: dsp?.voice_load(msg.pressure),
      lanes: dsp?.lanes(),
      peaks: dsp?.protected_frames(),
      ...stats,
    });
  }
}

// Monotonic frame cursors, including wrap. The consumer never waits.
export const READ = 0,
  WRITE = 1,
  DRY = 2,
  READY = 3,
  HEADER = 4;
// READY states. The consumer drains the final buffered samples on standby.
export const ACTIVE = 1,
  DRAINING = 2;
export class AudioRing {
  cursor: Int32Array;
  samples: Float32Array;
  frames: number;
  constructor(buffer: SharedArrayBuffer) {
    this.cursor = new Int32Array(buffer, 0, HEADER);
    this.samples = new Float32Array(buffer, 4 * HEADER);
    this.frames = this.samples.length / 2;
  }
  mix(left: Float32Array, right: Float32Array | null) {
    const state = Atomics.load(this.cursor, READY);
    if (!state) return;
    const read = Atomics.load(this.cursor, READ);
    const count = Math.min(
      left.length,
      (Atomics.load(this.cursor, WRITE) - read) >>> 0,
    );
    for (let i = 0; i < count; i++) {
      const at = (2 * ((read + i) >>> 0)) % this.samples.length;
      left[i] = Math.max(-1, Math.min(1, left[i] + this.samples[at]));
      if (right)
        right[i] = Math.max(-1, Math.min(1, right[i] + this.samples[at + 1]));
    }
    if (state === DRAINING && !count) return;
    if (count < left.length && state === ACTIVE)
      Atomics.add(this.cursor, DRY, left.length - count);
    Atomics.store(this.cursor, READ, read + count);
    Atomics.notify(this.cursor, READ, 1);
  }
}
