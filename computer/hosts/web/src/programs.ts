import type { Bytes, MeshDraw, Program, Run } from "./protocol.ts";
import type { Queries } from "./queries.ts";
export type Entry = [number, GPUBindingResource];
export type Buffers = Map<number, GPUBuffer>;
export interface Sample {
  view: GPUTextureView;
  renderView?: GPUTextureView;
  bgNearest?: GPUBindGroup;
  bg?: GPUBindGroup;
}
export interface Plane extends Sample {
  tex: GPUTexture;
  w: number;
  h: number;
  levels?: GPUTextureView[];
  depthView?: GPUTextureView;
  msaa?: GPUTexture;
  depth?: GPUTexture;
  bgLinear?: GPUBindGroup;
}
export type Images = Map<number, Plane>;
export type Handles = (
  | number
  | { handle: number; field?: Bytes; roomImage?: number; sample?: Sample }
)[];
export type Destination = Plane | { buffer: GPUBuffer; w: number; h: number };
export type Color = GPUTextureFormat | GPUTextureFormat[];
type Variant = { compute: GPUComputePipeline; bindings: GPUBindGroupLayout };
type Kernel = Variant & {
  label: string;
  inputs: number;
  code: string | null;
  variants?: Map<GPUTextureFormat, Variant>;
};
type Mesh = {
  label: string;
  pane: GPURenderPipeline;
  linear: GPURenderPipeline;
  bindings: GPUBindGroupLayout;
  usesScene: boolean;
  select(
    color: Color,
    depth: GPUTextureFormat,
    flags: number,
    primitive: number | undefined,
    pipeline: Bytes | undefined,
    short: boolean,
  ): GPURenderPipeline;
};
type Surface = { surface: GPURenderPipeline };
type Compiled = Surface | Kernel | Mesh;
export type Table = Compiled[] & { key?: Program[] };
type Sampler = (code: number) => GPUSampler;
type BuildSurface = (
  module: GPUShaderModule,
  entry: string,
  label: string,
) => Promise<GPURenderPipeline>;
export function surface(table: Table, id: number) {
  const item = table[id];
  if (!("surface" in item)) throw Error("Expected a surface program");
  return item.surface;
}
// One ABI per stage, one program table per surface lease. The text following
// the driver prelude is the exact function body admitted by the BIOS.
export const viewDimensions: GPUTextureViewDimension[] = [
  "2d",
  "2d-array",
  "cube",
  "3d",
  "cube-array",
];
const depthArray = 5; // FE_VIEW_DEPTH_ARRAY uses the depth binding of the slot.
export const depthFormats: GPUTextureFormat[] = [
  "depth32float",
  "depth16unorm",
  "depth24plus-stencil8",
];
export const compare: GPUCompareFunction[] = [
  "never",
  "less",
  "equal",
  "less-equal",
  "greater",
  "not-equal",
  "greater-equal",
  "always",
];
const stencil: GPUStencilOperation[] = [
  "keep",
  "zero",
  "replace",
  "increment-clamp",
  "decrement-clamp",
  "invert",
  "increment-wrap",
  "decrement-wrap",
];
const factor: GPUBlendFactor[] = [
  "zero",
  "one",
  "src",
  "one-minus-src",
  "dst",
  "one-minus-dst",
  "src-alpha",
  "one-minus-src-alpha",
  "dst-alpha",
  "one-minus-dst-alpha",
  "constant",
  "one-minus-constant",
  "src-alpha-saturated",
];
const operation: (GPUBlendOperation | null)[] = [
  null,
  "add",
  "subtract",
  "reverse-subtract",
  "min",
  "max",
];
const blendComponent = (pair: number, op: number) => ({
  srcFactor: factor[pair & 15],
  dstFactor: factor[pair >>> 4],
  operation: operation[op]!,
});

// The immutable prefix and optional per-colour equations form the state key.
function output(
  s: Bytes | undefined,
  slot: number,
  format: GPUTextureFormat,
  first: GPUColorTargetState,
) {
  if (!slot || !s || s.length === 22) return { ...first, format };
  const i = 22 + (slot - 1) * 4;

  const ops = s[i + 3];
  const blend = ops
    ? {
        color: blendComponent(s[i + 1], ops & 15),
        alpha: blendComponent(s[i + 2], ops >>> 4),
      }
    : undefined;
  return { format, writeMask: s[i], blend };
}

function raster(
  s: Bytes | undefined,
  format: GPUTextureFormat,
  flags: number,
): { target: GPUColorTargetState; depthStencil: GPUDepthStencilState } {
  if (s) {
    const component = (i: number) => ({
      srcFactor: factor[s[i]],
      dstFactor: factor[s[i + 1]],
      operation: operation[s[i + 2]]!,
    });
    const face = (i: number) => ({
      compare: compare[s[i]],
      failOp: stencil[s[i + 1]],
      depthFailOp: stencil[s[i + 2]],
      passOp: stencil[s[i + 3]],
    });
    const depthBias = (s[20] << 24) >> 24;
    const depthBiasSlopeScale = ((s[21] << 24) >> 24) * 0.125;
    const depthStencil = {
      format: depthFormats[s[0]],
      depthWriteEnabled: !!s[2],
      depthCompare: compare[s[1]],
      depthBias,
      depthBiasSlopeScale,
    };
    if (s[0] === 2)
      Object.assign(depthStencil, {
        stencilFront: face(4),
        stencilBack: face(8),
        stencilReadMask: s[12],
        stencilWriteMask: s[13],
      });
    const blend = s[16]
      ? { color: component(14), alpha: component(17) }
      : undefined;
    return { target: { format, blend, writeMask: s[3] }, depthStencil };
  }
  const premul = (flags & 12) === 12;
  const blend: GPUBlendState | undefined =
    flags & 12
      ? {
          color: {
            srcFactor: premul ? "one" : "src-alpha",
            dstFactor: (flags & 12) === 8 ? "one" : "one-minus-src-alpha",
          },
          alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha" },
        }
      : undefined;
  return {
    target: { format, blend },
    depthStencil: {
      format: "depth32float",
      depthWriteEnabled: !blend || !!(flags & 32),
      depthCompare: flags & 16 ? "always" : blend ? "less-equal" : "less",
    },
  };
}
function samplers(header: string, inputCount: number) {
  if (inputCount & 8192)
    header = header.replace(
      "var source_filter: sampler;",
      "var source_compare: sampler_comparison;",
    );
  if (inputCount & 16384)
    header = header.replace(
      "var detail_filter: sampler;",
      "var detail_compare: sampler_comparison;",
    );
  return header;
}

const sampled = (
  base: number,
  visibility: number,
  mask: number,
): GPUBindGroupLayoutEntry[] =>
  [0, 1].map((i) => ({
    binding: base + i,
    visibility,
    sampler: { type: mask & (1 << i) ? "comparison" : "filtering" },
  }));

const inputs = (base: number, visibility: number): GPUBindGroupLayoutEntry[] =>
  [base, base + 1, base + 2].map((binding) => ({
    binding,
    visibility,
    buffer: { type: "read-only-storage", minBindingSize: 4 },
  }));

const uniform = (
  visibility: number,
  minBindingSize: number,
): GPUBindGroupLayoutEntry => ({
  binding: 0,
  visibility,
  buffer: { type: "uniform", minBindingSize },
});

const planes = (
  base: number,
  visibility: number,
  a: number,
  b: number,
): GPUBindGroupLayoutEntry[] =>
  [a, b].map((kind, i) => ({
    binding: base + i,
    visibility,
    texture: {
      sampleType: "depth",
      viewDimension: kind === depthArray ? "2d-array" : "2d",
    },
  }));

const image = (binding: number, visibility: number, kind = 0) => ({
  binding,
  visibility,
  texture: { viewDimension: viewDimensions[kind === depthArray ? 0 : kind] },
});

export function programDevice(
  device: GPUDevice,
  format: GPUTextureFormat,
  meshCode: string,
  computeCode: string,
  linearCode: string,
  gridCode: string,
  filters: GPUSampler[],
  indirectCode: string,
  sampler: Sampler,
) {
  const render = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;
  const compute = GPUShaderStage.COMPUTE;

  const emptyDepth = device
    .createTexture({
      size: [1, 1],
      format: "depth32float",
      usage: GPUTextureUsage.TEXTURE_BINDING,
    })
    .createView();
  const empty3d = device
    .createTexture({
      size: [1, 1, 1],
      dimension: "3d",
      format: "rgba8unorm",
      usage: GPUTextureUsage.TEXTURE_BINDING,
    })
    .createView({ dimension: "3d" });
  const empty2dArray = device
    .createTexture({
      size: [1, 1, 1],
      format: "rgba8unorm",
      usage: GPUTextureUsage.TEXTURE_BINDING,
    })
    .createView({ dimension: "2d-array" });
  const sceneCompare = device.createSampler({
    compare: "greater-equal",
    minFilter: "linear",
    magFilter: "linear",
  });
  const sceneLinear = device.createSampler({
    minFilter: "linear",
    magFilter: "linear",
    mipmapFilter: "linear",
  });

  const depthInputs = (base: number, images: Images, run: Run): Entry[] =>
    run.inputs.map((id, i) => [
      base + i,
      images.get(id)?.depthView ?? emptyDepth,
    ]);
  const group = (entries: GPUBindGroupLayoutEntry[]) =>
    device.createBindGroupLayout({ entries });
  const layout = (entry: GPUBindGroupLayout) =>
    device.createPipelineLayout({ bindGroupLayouts: [entry] });

  const zero = device.createBuffer({ size: 4, usage: GPUBufferUsage.STORAGE });
  const zeroDraw = device.createBuffer({
    size: 16,
    usage: GPUBufferUsage.UNIFORM,
  });

  const banks = (base: number, buffers: Buffers, run: Run) => {
    const entries: Entry[] = run.inputs.map((id, i) => [
      base + i,
      { buffer: buffers.get(id) ?? zero },
    ]);
    const [id, offset, size] = run.range ?? [0, 0, 4];
    entries.push([
      base + 2,
      { buffer: id ? buffers.get(id)! : zero, offset, size },
    ]);
    return entries;
  };

  const mesh = (a: number, b: number, mask: number) =>
    group([
      uniform(render, 96),
      {
        binding: 1,
        visibility: render,
        buffer: { type: "uniform", minBindingSize: 16, hasDynamicOffset: true },
      },
      ...[2, 3].map<GPUBindGroupLayoutEntry>((binding) => ({
        binding,
        visibility: render,
        buffer: { type: "read-only-storage" },
      })),
      image(4, render),
      image(5, render, a),
      image(6, render, b),
      { binding: 7, visibility: render, sampler: {} },
      ...inputs(8, render),
      ...planes(11, render, a, b),
      { binding: 13, visibility: render, sampler: { type: "non-filtering" } },
      ...sampled(14, render, mask),
    ]);
  const sceneGroupLayout = group([
    {
      binding: 0,
      visibility: render,
      buffer: { type: "read-only-storage", minBindingSize: 4 },
    },
    {
      binding: 1,
      visibility: render,
      texture: { sampleType: "depth", viewDimension: "2d" },
    },
    { binding: 2, visibility: render, sampler: { type: "comparison" } },
    { binding: 3, visibility: render, texture: { viewDimension: "3d" } },
    { binding: 4, visibility: render, texture: { viewDimension: "2d-array" } },
    { binding: 5, visibility: render, sampler: { type: "filtering" } },
  ]);
  const kernelGroup = (
    a: number,
    b: number,
    mask: number,
    bindingType: Pick<GPUBindGroupLayoutEntry, "storageTexture" | "buffer">,
  ) =>
    group([
      uniform(compute, 32),
      image(1, compute, a),
      image(2, compute, b),
      { binding: 3, visibility: compute, ...bindingType },
      ...inputs(4, compute),
      ...planes(7, compute, a, b),
      ...sampled(9, compute, mask),
      { binding: 11, visibility: compute, sampler: { type: "non-filtering" } },
    ]);
  // One binding per input, even for cubes and volumes. Share layouts by stage and view pair.
  const layouts = new Map<
    string,
    { bindings: GPUBindGroupLayout; layout: GPUPipelineLayout }
  >();
  function pipelineLayout(
    stage: GPUTextureFormat | "mesh" | "storage",
    inputCount: number,
  ) {
    const pair = (inputCount >>> 4) & 63;
    const mask = (inputCount >>> 13) & 3;
    const scene = stage === "mesh" && !!(inputCount & 131072);
    const key = stage + ":" + pair + ":" + mask + ":" + (scene ? 1 : 0);
    if (!layouts.has(key)) {
      const a = pair & 7,
        b = pair >>> 3;
      const bindings =
        stage === "mesh"
          ? mesh(a, b, mask)
          : kernelGroup(
              a,
              b,
              mask,
              stage === "storage"
                ? { buffer: { type: "storage", minBindingSize: 4 } }
                : { storageTexture: { access: "write-only", format: stage } },
            );
      const pipeLayout = scene
        ? device.createPipelineLayout({
            bindGroupLayouts: [bindings, sceneGroupLayout],
          })
        : layout(bindings);
      layouts.set(key, { bindings, layout: pipeLayout });
    }
    return layouts.get(key)!;
  }
  function meshHeader(count: number, code: string, inputCount: number) {
    let header = code.startsWith("struct Pixel {")
      ? meshCode.split("// Legacy mesh interface", 1)[0]
      : meshCode;
    if (count !== 1) {
      const ty = "FeColors" + count;
      const fields = Array.from(
        { length: count },
        (_, i) => `@location(${i}) m${i}: vec4f,`,
      ).join("");
      header =
        `struct ${ty} { ${fields} }\n` +
        header.replaceAll("-> @location(0) vec4f", "-> " + ty);
    }
    if (inputCount & 131072) {
      header +=
        "@group(1) @binding(0) var<storage, read> feSceneLights: array<u32>;\n" +
        "@group(1) @binding(1) var feShadowAtlas: texture_depth_2d;\n" +
        "@group(1) @binding(2) var feShadowCompare: sampler_comparison;\n" +
        "@group(1) @binding(3) var feIrradianceVol: texture_3d<f32>;\n" +
        "@group(1) @binding(4) var feReflections: texture_2d_array<f32>;\n" +
        "@group(1) @binding(5) var feSceneLinear: sampler;\n";
    }
    return header;
  }
  async function compile(
    { code, label, inputs: inputCount }: Program,
    surfacePipeline: BuildSurface,
  ): Promise<Compiled> {
    const isMesh =
      code.startsWith("struct Pixel {") || code.startsWith("fn meshVertex(");
    const isKernel = code.startsWith("fn kernel(");
    const storage = code.startsWith("fn compute(")
      ? linearCode
      : code.startsWith("const feSize = ")
        ? gridCode
        : "";
    const colors = 1 + ((inputCount >>> 10) & 7);
    const prelude =
      storage ||
      (isMesh
        ? meshHeader(colors, code, inputCount)
        : isKernel
          ? computeCode
          : "");
    const module = device.createShaderModule({
      label,
      code: samplers(prelude, inputCount) + "\n" + code,
    });
    if (isKernel || storage) {
      const { layout: bindLayout, bindings } = pipelineLayout(
        storage ? "storage" : "rgba8unorm",
        inputCount,
      );
      const pipeline = await device.createComputePipelineAsync({
        label,
        layout: bindLayout,
        compute: { module, entryPoint: "feKernel" },
      });
      return {
        label,
        inputs: inputCount,
        code: isKernel ? code : null,
        compute: pipeline,
        bindings,
      };
    }
    if (!isMesh)
      return { surface: await surfacePipeline(module, "surfaceFS", label) };
    const meshLayout = pipelineLayout("mesh", inputCount);
    function descriptor(
      targetFormat: Color,
      flags = 0,
      pipeline?: Bytes,
      depth: GPUTextureFormat = "depth32float",
    ): GPURenderPipelineDescriptor {
      const formats = Array.isArray(targetFormat)
        ? targetFormat
        : [targetFormat];
      const { target, depthStencil } = raster(pipeline, formats[0], flags);
      // Blended draws must leave the opaque surface normal in HDR alpha.
      if (!pipeline && targetFormat === "rgba16float" && target.blend)
        target.writeMask = 7;
      if (!pipeline) depthStencil.format = depth;
      const center = flags & 128;
      const mode = flags >>> 16;
      const topology = (
        [
          "triangle-list",
          "triangle-strip",
          "line-list",
          "line-strip",
          "point-list",
        ] as const
      )[mode & 7];
      const cullMode = (["back", "none", "front"] as const)[(mode >>> 4) & 3];
      const frontFace = mode & 64 ? "cw" : "ccw";
      const stripIndexFormat = topology.endsWith("strip")
        ? mode & 256
          ? "uint16"
          : "uint32"
        : undefined;
      const samples = flags & 64 ? 4 : 1;
      return {
        label,
        primitive: { topology, cullMode, frontFace, stripIndexFormat },
        multisample: {
          count: samples,
          alphaToCoverageEnabled: samples > 1 && !!(flags & 1),
        },
        layout: meshLayout.layout,
        vertex: { module, entryPoint: center ? "feVertexCenter" : "feVertex" },
        fragment:
          formats.length === 0
            ? undefined
            : {
                module,
                entryPoint: center ? "fePixelCenter" : "fePixel",
                targets: formats.map((attachmentFormat, i) =>
                  output(pipeline, i, attachmentFormat, target),
                ),
              },
        depthStencil,
      };
    }
    const initial: Color[] =
      colors === 1 ? [format, "rgba16float"] : [Array(colors).fill("r8unorm")];
    const [pane, linearTarget] = await Promise.all(
      initial.map((fmt) => device.createRenderPipelineAsync(descriptor(fmt))),
    );
    const variants = new Map<string, GPURenderPipeline>();
    const usesScene = !!(inputCount & 131072);
    return {
      label,
      pane,
      linear: linearTarget,
      bindings: meshLayout.bindings,
      usesScene,
      select(color, depth, flags, primitive = 0, pipeline, short) {
        const strip = (primitive & 7) === 1 || (primitive & 7) === 3;
        const state =
          (flags & 252) |
          (flags & 131072 ? 1 : 0) |
          ((primitive & 0x77) << 16) |
          (short && strip ? 1 << 24 : 0);
        if (colors === 1 && !state && !pipeline && depth === "depth32float") {
          if (color === format) return pane;
          if (color === "rgba16float") return linearTarget;
        }
        const key = [color, depth, state, pipeline].join(":");
        if (!variants.has(key)) {
          if (variants.size >= 128)
            variants.delete(variants.keys().next().value!);
          variants.set(
            key,
            device.createRenderPipeline(
              descriptor(color, state, pipeline, depth),
            ),
          );
        }
        return variants.get(key)!;
      },
    };
  }
  function bind(bindLayout: GPUBindGroupLayout, entries: Entry[]) {
    return device.createBindGroup({
      layout: bindLayout,
      entries: entries.map(([binding, resource]) => ({ binding, resource })),
    });
  }
  // The GPU converts checked argument ranges into driver-owned commands.
  let prepare: GPUComputePipeline;
  // Each row is private to the host. A guest controls the source count
  // only, never the draw limits or offsets into another allocation.
  function countBatch(
    encoder: GPUCommandEncoder,
    source: GPUBuffer,
    records: Uint32Array,
  ) {
    prepare ??= device.createComputePipeline({
      layout: "auto",
      compute: {
        module: device.createShaderModule({ code: indirectCode }),
        entryPoint: "prepare",
      },
    });
    const params = device.createBuffer({
      size: 32,
      usage: GPUBufferUsage.UNIFORM,
      mappedAtCreation: true,
    });
    new Uint32Array(params.getMappedRange()).set([
      0,
      0,
      0,
      0xffffffff,
      0,
      records.length / 64,
      0,
      0,
    ]);
    params.unmap();
    const command = device.createBuffer({
      size: records.byteLength,
      usage:
        GPUBufferUsage.STORAGE |
        GPUBufferUsage.INDIRECT |
        GPUBufferUsage.UNIFORM,
      mappedAtCreation: true,
    });
    new Uint32Array(command.getMappedRange()).set(records);
    command.unmap();
    const prepareGroup = bind(prepare.getBindGroupLayout(0), [
      [0, { buffer: params }],
      [1, { buffer: source }],
      [2, { buffer: command }],
    ]);
    const pass = encoder.beginComputePass({
      label: "validate instance counts",
    });
    pass.setPipeline(prepare);
    pass.setBindGroup(0, prepareGroup);
    pass.dispatchWorkgroups(1);
    pass.end();
    return command;
  }
  function indirect(
    encoder: GPUCommandEncoder,
    buffers: Buffers,
    run: Run,
    limit: number,
    indices: number,
    vertices = 0,
  ) {
    if (!run.indirect) return null;
    prepare ??= device.createComputePipeline({
      layout: "auto",
      compute: {
        module: device.createShaderModule({ code: indirectCode }),
        entryPoint: "prepare",
      },
    });
    const [start, draws, stride, max] = run.geometry ?? [0, 1, 0, 0];
    const step = (stride || ((run.primitive ?? 0) & 8 ? 16 : 20)) / 4;
    const params = device.createBuffer({
      size: 32,
      usage: GPUBufferUsage.UNIFORM,
      mappedAtCreation: true,
    });
    const limits = run.groups
      ? [run.groups[0], run.groups[1], 0, 1, 0, 1, 0, run.groups[2]]
      : [
          limit,
          indices,
          vertices,
          run.primitive ?? 0,
          start / 4,
          draws,
          step,
          max,
        ];
    new Uint32Array(params.getMappedRange()).set(limits);
    params.unmap();
    const command = device.createBuffer({
      size: vertices ? draws * 256 : 12,
      usage:
        GPUBufferUsage.STORAGE |
        GPUBufferUsage.INDIRECT |
        GPUBufferUsage.UNIFORM,
    });
    const [id, offset, size] = run.range!;
    const prepareGroup = bind(prepare.getBindGroupLayout(0), [
      [0, { buffer: params }],
      [1, { buffer: buffers.get(id)!, offset, size }],
      [2, { buffer: command }],
    ]);
    const pass = encoder.beginComputePass();
    pass.setPipeline(prepare);
    pass.setBindGroup(0, prepareGroup);
    pass.dispatchWorkgroups(Math.ceil(draws / 64));
    pass.end();
    return command;
  }
  function dispatch(
    encoder: GPUCommandEncoder,
    programs: Table,
    images: Images,
    buffers: Buffers,
    run: Run,
    out: Destination,
    queries: Queries,
  ) {
    const program = programs[run.program];
    if (!("compute" in program)) throw Error("Expected a compute program");
    const storage = "tex" in out ? out.tex.format : undefined;
    let variant: Variant = program;
    if (storage === "rgba16float" || storage === "rgba32float") {
      const variants = (program.variants ??= new Map<
        GPUTextureFormat,
        Variant
      >());
      if (!variants.has(storage)) {
        const { label, inputs: inputCount, code } = program;
        const module = device.createShaderModule({
          label,
          code:
            samplers(computeCode, inputCount).replace("rgba8unorm", storage) +
            "\n" +
            code,
        });
        const { layout: bindLayout, bindings } = pipelineLayout(
          storage,
          inputCount,
        );
        const variantPipeline = device.createComputePipeline({
          label,
          layout: bindLayout,
          compute: { module, entryPoint: "feKernel" },
        });
        variants.set(storage, { bindings, compute: variantPipeline });
      }
      variant = variants.get(storage)!;
    }
    const { compute: pipeline, bindings } = variant;
    const root = new ArrayBuffer(32);
    new Float32Array(root).set(run.args);
    const [x, y, z] = run.groups ?? [out.w, out.h, 0];
    new Uint32Array(root).set([x, y, +run.indirect, z], 4);
    const buffer = device.createBuffer({
      size: 32,
      usage: GPUBufferUsage.UNIFORM,
      mappedAtCreation: true,
    });
    new Uint8Array(buffer.getMappedRange()).set(new Uint8Array(root));
    buffer.unmap();
    const [a, b] = run.inputs.map(
      (id) => (images.get(id) ?? images.get(0)!).view,
    );
    const drawGroup = bind(bindings, [
      [0, { buffer }],
      [1, a],
      [2, b],
      [3, "view" in out ? out.view : { buffer: out.buffer }],
      ...banks(4, buffers, run),
      ...depthInputs(7, images, run),
      [9, sampler(run.samplers[0])],
      [10, sampler(run.samplers[1])],
      [11, filters[0]],
    ]);
    const command = indirect(encoder, buffers, run, out.w, 0);
    const pass = encoder.beginComputePass({
      label: program.label,
      timestampWrites: queries?.timestamps(),
    });
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, drawGroup);
    if (command) pass.dispatchWorkgroupsIndirect(command, 0);
    else if (run.groups)
      pass.dispatchWorkgroups(run.groups[0], run.groups[1], run.groups[2]);
    else if (out.h)
      pass.dispatchWorkgroups(Math.ceil(out.w / 8), Math.ceil(out.h / 8));
    else {
      const groups = Math.ceil(out.w / 64),
        rows = Math.ceil(groups / 65535);
      pass.dispatchWorkgroups(Math.ceil(groups / rows), rows);
    }
    pass.end();
  }
  function batch(
    programs: Table,
    images: Images,
    buffers: Buffers,
    color: Color,
    depth: GPUTextureFormat,
    draw: MeshDraw,
    params: GPUBufferBinding,
    vertices: GPUBuffer,
    instances: GPUBufferBinding,
    albedo: Sample,
    command: GPUBuffer | null,
    feeds: (Sample | undefined)[] | undefined,
  ) {
    const run = draw.run!;
    const [a, b] = run.inputs.map((id, i) => {
      if (id && images.has(id)) return images.get(id)!.view;
      return feeds?.[i]?.renderView ?? feeds?.[i]?.view ?? images.get(0)!.view;
    });
    const program = programs[run.program];
    if (!("select" in program)) throw Error("Expected a mesh program");
    const pipeline = program.select(
      color,
      depth,
      draw.flags,
      run.primitive,
      draw.view?.state?.pipeline,
      draw.indices?.width === 2,
    );
    let info = command ?? zeroDraw;
    if (!command && run.geometry?.[3]) {
      info = device.createBuffer({
        size: 16,
        usage: GPUBufferUsage.UNIFORM,
        mappedAtCreation: true,
      });
      new Uint32Array(info.getMappedRange())[0] = run.geometry[3];
      info.unmap();
    }
    const drawGroup = bind(program.bindings, [
      [0, params],
      [1, { buffer: info, size: 16 }],
      [2, { buffer: vertices }],
      [3, instances],
      [4, albedo.view],
      [5, a],
      [6, b],
      [7, filters[draw.flags & 3]],
      ...banks(8, buffers, run),
      ...depthInputs(11, images, run),
      [13, filters[draw.flags & 2]],
      [14, sampler(run.samplers[0])],
      [15, sampler(run.samplers[1])],
    ]);
    let sceneGroup = null;
    if (program.usesScene) {
      const [lBuf, sAtlas, irrVol, reflArr] = draw.sceneLighting ?? [
        0, 0, 0, 0,
      ];
      sceneGroup = bind(sceneGroupLayout, [
        [0, { buffer: (lBuf && buffers.get(lBuf)) || zero }],
        [1, (sAtlas && images.get(sAtlas)?.depthView) || emptyDepth],
        [2, sceneCompare],
        [3, (irrVol && images.get(irrVol)?.view) || empty3d],
        [4, (reflArr && images.get(reflArr)?.view) || empty2dArray],
        [5, sceneLinear],
      ]);
    }
    return {
      label: program.label,
      pipeline,
      group: drawGroup,
      sceneGroup,
      run,
      command,
    };
  }
  // WebGPU requires both storage slots even when the entry point pulls its own vertices.
  const empty = device.createBuffer({
    size: 48,
    usage: GPUBufferUsage.STORAGE,
  });
  return { compile, dispatch, batch, indirect, countBatch, empty };
}
