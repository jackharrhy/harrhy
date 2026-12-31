import type { gpuDisplay, Shared } from "./gpu.ts";
import type { Frame } from "./protocol.ts";

type Target = ReturnType<
  Awaited<ReturnType<typeof gpuDisplay>>["createChildTarget"]
>;
type Visual = {
  port: number;
  app: { id: string } | null;
  gpu: Target | object | null;
  visual?: { mesh: Frame["meshUploads"]; frame: Frame };
};
export const SIGNAL = 4,
  FILTERED = 8;
const bins = 256,
  record = 52;

function pass(s?: Visual) {
  const f = s?.visual?.frame;
  const gpu = s?.gpu;
  if (
    !gpu ||
    !("shaderKey" in gpu) ||
    !f ||
    f.meshDraws.length !== 1 ||
    !s.visual
  )
    return;
  const draw = f.meshDraws[0];
  if (!draw.run || draw.count !== 1 || f.clip.length || f.drawOps?.length)
    return;
  const sources = gpu.programSources();
  if (!sources) return;
  return {
    sources,
    key: gpu.shaderKey(),
    quad: s.visual.mesh,
    frame: f,
    draw,
    run: draw.run,
  };
}
type Pass = NonNullable<ReturnType<typeof pass>>;

// Only the visualizer study opts in. Its spectrum row includes waveform
// samples, so permission to view ordinary pixels is insufficient.
export function visualPlan(
  s: Visual | undefined,
  slots: Visual[],
  upstream: (port: number) => number | undefined,
) {
  const filter = s?.app?.id === "crt";
  const src = filter ? slots[upstream(s.port) ?? -1] : s;
  if (src?.app?.id !== "prism") return;
  const a = pass(src),
    b = filter ? pass(s) : undefined;
  if (!a || (filter && !b)) return;
  const row = a.frame.rgbaUploads[0];
  if (row?.w !== 64 || row.h !== 1 || row.rgba.byteLength !== bins) return;
  return { codec: filter ? FILTERED : SIGNAL, passes: b ? [a, b] : [a], row };
}
export async function parameters(
  plan: NonNullable<ReturnType<typeof visualPlan>>,
) {
  const bytes = new Uint8Array(bins + plan.passes.length * record);
  const view = new DataView(bytes.buffer);
  bytes.set(plan.row.rgba);
  for (const [i, p] of plan.passes.entries()) {
    const base = bins + i * record;
    bytes.set(await p.key, base);
    view.setUint32(base + 32, p.run.program, true);
    p.run.args.forEach((a, j) => view.setFloat32(base + 36 + 4 * j, a, true));
  }
  return bytes;
}
export function unpack(data: ArrayBuffer, codec: number) {
  const count = codec === SIGNAL ? 1 : codec === FILTERED ? 2 : 0;
  if (!count || data.byteLength !== bins + count * record)
    throw Error("Invalid visual plan size");
  const view = new DataView(data);
  return Array.from({ length: count }, (_, i) => {
    const base = bins + i * record;
    const key = new Uint8Array(data, base, 32);
    const program = view.getUint32(base + 32, true);
    const args = Array.from({ length: 4 }, (_argument, j) =>
      view.getFloat32(base + 36 + 4 * j, true),
    );
    if (!program || !args.every(Number.isFinite))
      throw Error("Invalid visual parameters");
    return { key, program, args };
  });
}

// Reuse local validated quad templates and pipelines. Nothing executable,
// no mesh handles, bindings or texture dimensions arrive over the wire.
export function replay(
  create: () => Target,
  slots: () => Visual[],
  w: number,
  h: number,
  codec: number,
) {
  const targets: Target[] = [];
  const installed: Pass["key"][] = [];
  let closed = false;
  return {
    destroy() {
      closed = true;
      for (const target of targets) target.destroy();
    },
    async render(data: ArrayBuffer) {
      let image: Shared | null = null;
      for (const [i, input] of unpack(data, codec).entries()) {
        const p = pass(
          slots().find((s) => s.app?.id === (i ? "crt" : "prism")),
        );
        if (!p || input.program > p.sources.length)
          throw Error("Missing visualizer");
        const hash = await p.key;
        if (!input.key.every((b, j) => b === hash[j]))
          throw Error("Shader revision differs");
        if (closed) return;
        const target = (targets[i] ??= create());
        const fresh = installed[i] !== p.key;
        if (fresh) {
          await target.installPrograms(p.sources);
          if (closed) return;
          installed[i] = p.key;
        }
        const run = { ...p.run, args: input.args, program: input.program };
        const frame = {
          ...p.frame,
          meshUploads: fresh ? p.quad : [],
          meshDraws: [{ ...p.draw, run }],
          rgbaUploads: i
            ? []
            : [
                {
                  ...p.frame.rgbaUploads[0],
                  rgba: new Uint8Array(data, 0, bins),
                },
              ],
        };
        image = target.drawFrame(frame, w, h, 1, {
          benchHandles: image ? [{ handle: 0, sample: image }] : [],
        });
        if (!image) throw Error("Empty visual output");
      }
      return image;
    },
  };
}
