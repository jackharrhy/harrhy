import { FE_CMD_GPU_IMAGE, FE_CMD_GPU_BUFFER } from "./abi.ts";
import type { FieldsExports } from "./abi.ts";
import type { Bytes, Frame, Program } from "./protocol.ts";
interface Installer {
  installPrograms(programs: Program[]): Promise<unknown>;
}
type Compile = { module: WebAssembly.Module; target: number; rows: Bytes[] };
// Graphs cross the guest boundary as typed rows. Only the host compiler can
// replace a module, and only after matching the complete base program.
const ROW = 20,
  TAG = 0x31474646,
  LIST = 0x314c4646;
const empty = new Uint8Array();
const same = (a: Bytes, b: Bytes) =>
  a === b || (a.length === b.length && a.every((v, i) => v === b[i]));
const view = (bytes: Bytes) =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

export function compileField(
  module: WebAssembly.Module,
  target: number,
  rows: Bytes[],
) {
  const e = new WebAssembly.Instance(module, {
    wasi_snapshot_preview1: {
      random_get(p: number, n: number) {
        crypto.getRandomValues(new Uint8Array(e.memory.buffer, p, n));
        return 0;
      },
      fd_write: () => 8,
      poll_oneoff() {
        throw Error("Unexpected wait in material compiler");
      },
    },
  }).exports as unknown as FieldsExports;
  e._initialize();
  const mesh = target === -1;
  const args = rows.map((bytes) => {
    if (!bytes.length) return 0;
    if (!mesh && (bytes.length % ROW || view(bytes).getUint32(0, true) !== TAG))
      throw Error("Invalid graph rows");
    const p = e.malloc(bytes.length);
    if (!p) throw Error("Cannot allocate graph rows");
    new Uint8Array(e.memory.buffer, p, bytes.length).set(bytes);
    return p;
  });
  const out = e.malloc(8);
  if (!out) throw Error("Cannot allocate compiler result");
  if (!mesh && rows.length !== 3) throw Error("Expected three material lanes");
  const [a, b, c] = rows.map((r) => r.length / ROW);
  const ok = mesh
    ? e.compile_mesh(args[0], rows[0].length, out)
    : e.compile_field(target, args[0], args[1], args[2], a, b, c, out);
  const [p, n] = new Uint32Array(e.memory.buffer, out, 2);
  const text = new TextDecoder().decode(new Uint8Array(e.memory.buffer, p, n));
  if (!ok || !text) throw Error(text || "Invalid graph list");
  return text;
}

if (
  typeof DedicatedWorkerGlobalScope !== "undefined" &&
  self instanceof DedicatedWorkerGlobalScope
) {
  self.addEventListener(
    "message",
    ({ data: { module, target, rows } }: MessageEvent<Compile>) => {
      try {
        self.postMessage({ code: compileField(module, target, rows) });
      } catch (error) {
        self.postMessage({ error: String(error) });
      }
    },
  );
}

let compiler: Promise<WebAssembly.Module> | undefined;
async function compile(target: number, rows: Bytes[]) {
  compiler ??= fetch(new URL("fields.wasm", document.baseURI))
    .then((r) => r.arrayBuffer())
    .then((bytes) => WebAssembly.compile(bytes))
    .catch((e) => {
      compiler = undefined;
      throw e;
    });
  const module = await compiler;
  const worker = new Worker(import.meta.url, { type: "module" });
  try {
    return await new Promise<string>((resolve, reject) => {
      worker.addEventListener("message", ({ data }) =>
        data.error ? reject(Error(data.error)) : resolve(data.code),
      );
      worker.addEventListener("error", (e) => reject(Error(e.message)));
      worker.postMessage({ module, target, rows });
    });
  } finally {
    worker.terminate();
  }
}

const bases: (Promise<string> | undefined)[] = [];
export class FieldPrograms {
  readonly gpu: Installer;
  readonly programs: Program[];
  readonly stock: Program[];
  readonly payload: number;
  layout = empty;
  linked = [empty, empty, empty];
  active = false;
  constructor(gpu: Installer, programs: Program[], payload = 0) {
    this.gpu = gpu;
    this.programs = programs;
    this.stock = programs.slice();
    this.payload = payload;
  }

  async edit(name: string, bytes: Bytes | null, slot?: number) {
    // The editor cable selects an exact program. Local file drops supply only a basename.
    const index =
      slot ?? this.programs.findIndex((p) => p.label.endsWith("/" + name));
    if (
      !this.stock[index]?.label.endsWith("/" + name) ||
      !name.endsWith(".mesh.bento")
    )
      throw new Error("Unknown program " + name);
    const code = bytes ? await compile(-1, [bytes]) : this.stock[index]!.code;
    const next = this.programs.slice();
    next[index] = { ...next[index], code };
    await this.gpu.installPrograms(next);
    this.programs[index] = next[index];
    console.info(bytes ? "Live Bento" : "Restore Bento", name);
  }

  update(frame: Frame, feeds: (number | { field?: Bytes | null })[] = []) {
    const lane = (i: number) =>
      typeof feeds[i] === "number" ? empty : (feeds[i]?.field ?? empty);
    let rows = [lane(0), lane(1), this.linked[2]];
    if (this.payload) {
      for (const { id, w, h, rgba } of frame.rgbaUploads || []) {
        if (id !== this.payload) continue;
        this.layout = empty;
        if (
          w !== 5 ||
          h < 2 ||
          rgba.length !== h * ROW ||
          view(rgba).getUint32(0, true) !== TAG
        )
          continue;
        this.layout = rgba.slice();
        // Slider values are sampled directly from the last column.
        for (let i = 0; i < rgba.length; i += ROW)
          this.layout.fill(0, i + 16, i + ROW);
      }
      if (
        frame.clip?.some(
          (c) => c.op === FE_CMD_GPU_IMAGE && c.words[0] === this.payload,
        )
      )
        this.layout = empty;
      rows = [this.layout, empty, empty];
    } else {
      for (const c of frame.clip || []) {
        if (c.op !== FE_CMD_GPU_BUFFER || c.words[2] || c.bytes.length < 16)
          continue;
        const d = view(c.bytes);
        if (
          d.getUint32(0, true) !== LIST ||
          d.getUint32(12, true) !== ~LIST >>> 0
        )
          continue;
        const end = d.getUint32(4, true) * 4;
        if (end >= 16 && end <= c.bytes.length && (end - 16) % ROW === 0)
          rows[2] = c.bytes.slice(16, end);
      }
    }
    if (rows.every((bytes, i) => same(bytes, this.linked[i]))) return;
    this.linked = rows;
    return this.link(rows).catch((e) =>
      console.warn("Keeping previous material program", e),
    );
  }

  async link(rows: Bytes[]) {
    const target = this.payload ? 0 : 1;
    if (rows.every((r) => !r.length)) {
      if (this.active) await this.gpu.installPrograms(this.programs);
      this.active = false;
      return;
    }
    const base = await (bases[target] ??= compile(target, [
      empty,
      empty,
      empty,
    ]).catch((e) => {
      bases[target] = undefined;
      throw e;
    }));
    const index = this.programs.findIndex((p) => p.code.trim() === base.trim());
    if (index < 0) return;
    const code = await compile(target, rows);
    const variant = this.programs.slice();
    variant[index] = { ...variant[index], code };
    await this.gpu.installPrograms(variant);
    this.active = true;
  }
}
