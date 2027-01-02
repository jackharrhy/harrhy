import type {
  Bytes,
  Frame,
  MeshDraw,
  Program,
  Readback,
  Submitted,
  Surface,
} from "./protocol.ts";
import {
  surface,
  type Buffers,
  type Color,
  type Handles,
  type Images,
  type Sample,
  type Table,
} from "./programs.ts";
import type { Queries } from "./queries.ts";
import type { ViewerQuality } from "./quality.ts";

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
interface Screen {
  quality?: ViewerQuality;
  ctx: GPUCanvasContext;
  fitImage(w: number, h: number): Rect;
  presentRaw(w: number, h: number, paint: (r: Rect) => void): void;
  forgetRaw(): void;
  viewport(): {
    canvasW: number;
    canvasH: number;
    vpW: number;
    vpH: number;
    dpr: number;
  };
}
interface Options {
  clearRgba8?: number;
  benchHandles?: Handles;
  publishPayload?: number;
  onDownload?: (download: Readback) => void;
}
type Mesh = {
  vBuf: GPUBuffer;
  iBuf: GPUBuffer;
  vertexCount: number;
  indexCount: number;
  bg0?: GPUBindGroup | null;
  range?: MeshDraw["indices"];
};
type Layer = {
  texture: GPUTexture;
  view: GPUTextureView;
  buffer?: GPUBuffer;
  group?: GPUBindGroup;
  key?: Bytes | null;
};
type Fixed = { buffer: GPUBuffer; bytes: Bytes; refs: number };
const immutable = new WeakMap<GPUDevice, Set<Fixed>>();
function retainFixed(device: GPUDevice, bytes: Bytes) {
  let cache = immutable.get(device);
  if (!cache) immutable.set(device, (cache = new Set()));
  outer: for (const item of cache) {
    if (item.bytes.length !== bytes.length) continue;
    for (let i = 0; i < bytes.length; i++)
      if (item.bytes[i] !== bytes[i]) continue outer;
    item.refs++;
    return item;
  }
  const buffer = device.createBuffer({
    label: "Slug immutable",
    size: Math.max(64, bytes.length),
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
  });
  if (bytes.length) device.queue.writeBuffer(buffer, 0, bytes);
  const item = { buffer, bytes, refs: 1 };
  cache.add(item);
  return item;
}
function releaseFixed(device: GPUDevice, items?: Fixed[]) {
  for (const item of items ?? [])
    if (--item.refs === 0) {
      immutable.get(device)?.delete(item);
      item.buffer.destroy();
    }
}
type Pool = {
  uBuf: GPUBuffer;
  bg?: GPUBindGroup | null;
  fixed?: Fixed[];
} & Partial<Record<"cBuf" | "bBuf" | "sBuf" | "clBuf" | "iBuf", GPUBuffer>>;
type Slug = NonNullable<Frame["slug"]>;
type Indexed = { tex: GPUTexture; bg: GPUBindGroup; w: number; h: number };
export type Shared = {
  tex: GPUTexture;
  view: GPUTextureView;
  renderView?: GPUTextureView;
  payloadView?: GPUTextureView;
  bgNearest: GPUBindGroup;
  bgLinear: GPUBindGroup;
  w: number;
  h: number;
};
declare global {
  var __fbFailNextPrepare: boolean | undefined;
}

import { frameQueries } from "./queries.ts";
import { programDevice, depthFormats } from "./programs.ts";
import { clipDevice, applyView, samplerTable, imageUsage } from "./clip.ts";
import { createOptics } from "./optics.ts";

// Negotiate once per device. The BIOS sees only capabilities actually enabled.
export async function requestGpuDevice(adapter: GPUAdapter, timing = false) {
  const optional: GPUFeatureName[] = [
    "float32-filterable",
    "float32-blendable",
    "texture-compression-bc",
    "texture-compression-astc",
  ];
  if (timing) optional.push("timestamp-query");
  const requiredFeatures = optional.filter((name) =>
    adapter.features.has(name),
  );
  const { maxTextureDimension2D, maxBufferSize, maxStorageBufferBindingSize } =
    adapter.limits;
  return adapter.requestDevice({
    requiredFeatures,
    requiredLimits: {
      maxTextureDimension2D,
      maxBufferSize,
      maxStorageBufferBindingSize,
    },
  });
}

export function gpuOffer(device: GPUDevice) {
  const gpuFeatures = imageFeatures(device);
  const storageBytes =
    4 *
    Math.floor(
      Math.min(
        0xfffffffc,
        device.limits.maxBufferSize,
        device.limits.maxStorageBufferBindingSize,
      ) / 4,
    );
  const textureEdge = device.limits.maxTextureDimension2D;
  const deviceProfile = [
    device.limits.maxBindGroups,
    device.limits.maxStorageBuffersPerShaderStage,
    device.limits.maxSampledTexturesPerShaderStage,
    device.limits.maxSamplersPerShaderStage,
    device.limits.maxTextureDimension3D,
    device.limits.maxTextureArrayLayers,
    device.limits.minStorageBufferOffsetAlignment,
    device.limits.minUniformBufferOffsetAlignment,
    device.limits.maxComputeWorkgroupStorageSize,
    device.limits.maxComputeInvocationsPerWorkgroup,
    device.limits.maxComputeWorkgroupsPerDimension,
    device.limits.maxComputeWorkgroupSizeX,
    device.limits.maxComputeWorkgroupSizeY,
    device.limits.maxComputeWorkgroupSizeZ,
    device.limits.maxStorageTexturesPerShaderStage,
    device.limits.maxUniformBuffersPerShaderStage,
  ];
  return { gpuFeatures, storageBytes, textureEdge, deviceProfile };
}

export function imageFeatures(device: GPUDevice) {
  const f = device.features;
  return (
    (f.has("float32-filterable") && f.has("float32-blendable") ? 1 : 0) |
    (f.has("texture-compression-bc") ? 2 : 0) |
    (f.has("texture-compression-astc") ? 4 : 0)
  );
}

function fitSlug(
  device: GPUDevice,
  layout: GPUBindGroupLayout,
  pool: Pool,
  slug: Slug,
) {
  const limit =
    4 *
    Math.floor(
      Math.min(
        device.limits.maxStorageBufferBindingSize,
        device.limits.maxBufferSize,
      ) / 4,
    );
  const need = [
    ...slug.privateSizes,
    slug.clipCount * 16,
    slug.instanceCount * 40,
  ];
  const keys = ["cBuf", "bBuf", "sBuf", "clBuf", "iBuf"] as const;
  if (!pool.fixed || slug.fixed) {
    const data = slug.fixed ?? [
      new Uint8Array(),
      new Uint8Array(),
      new Uint8Array(),
    ];
    if (data.some((b) => b.length > limit))
      throw RangeError("Slug immutable buffer exceeds device binding limit");
    const next = data.map((bytes) => retainFixed(device, bytes));
    releaseFixed(device, pool.fixed);
    pool.fixed = next;
    pool.bg = null;
  }
  let encoder;
  for (const [i, key] of keys.entries()) {
    const old = pool[key];
    if (old && old.size >= need[i]) continue;
    if (need[i] > limit)
      throw new RangeError(
        "Slug " + key + " exceeds device binding limit " + limit,
      );
    const size = Math.min(limit, Math.max(64, need[i], old ? 2 * old.size : 0));
    const buffer = device.createBuffer({
      size,
      usage:
        GPUBufferUsage.STORAGE |
        GPUBufferUsage.COPY_SRC |
        GPUBufferUsage.COPY_DST,
    });
    if (old) {
      encoder ??= device.createCommandEncoder();
      encoder.copyBufferToBuffer(old, 0, buffer, 0, old.size);
    }
    pool[key] = buffer;
    pool.bg = null;
  }
  if (encoder) device.queue.submit([encoder.finish()]);
  pool.bg ??= device.createBindGroup({
    layout,
    entries: [
      { binding: 0, resource: { buffer: pool.uBuf, offset: 0, size: 80 } },
      ...keys.map((key, i) => ({
        binding: i + 1,
        resource: { buffer: pool[key]! },
      })),
      ...pool.fixed.map((item, i) => ({
        binding: 6 + i,
        resource: { buffer: item.buffer },
      })),
    ],
  });
  return pool as Required<Pool>;
}

const MAX_DRAW_BATCHES = 32;
const DRAW_INPUT = 1 << 16;
const DRAW_OP_SLUG = 1;
const DRAW_OP_SURFACE = 2;
const UNIFORM_STRIDE = 256;
function clipEdge(e: number, phys: number, log: number) {
  return Math.max(0, Math.min(phys, Math.ceil((e * phys) / log - 0.5))) | 0;
}

function buildCameraMatrix3d(
  cam: NonNullable<Frame["camera"]>,
  w: number,
  h: number,
  out: Float32Array,
) {
  const fovRad = (cam.fovDeg * Math.PI) / 180;
  const s = 1 / Math.tan(fovRad * 0.5);
  const aspect = Math.max(1, w) / Math.max(1, h);
  const nearZ = Math.max(1e-4, cam.nearZ);
  const farZ = Math.max(nearZ + 1e-3, cam.farZ);
  const a = farZ / (nearZ - farZ);

  const hy = cam.yaw * 0.5;
  const hp = cam.pitch * 0.5;
  const hr = cam.roll * 0.5;
  const cy = Math.cos(hy),
    sy = Math.sin(hy);
  const cp = Math.cos(hp),
    sp = Math.sin(hp);
  const cr = Math.cos(hr),
    sr = Math.sin(hr);
  /* q = qYaw * qPitch * qRoll (xyzw) */
  const ypx = cy * sp,
    ypy = sy * cp,
    ypz = -sy * sp,
    ypw = cy * cp;
  const qx = ypx * cr + ypy * sr;
  const qy = ypy * cr - ypx * sr;
  const qz = ypz * cr + ypw * sr;
  const qw = ypw * cr - ypz * sr;
  /* inverse unit quaternion: (-qx, -qy, -qz, qw) */
  const ix = -qx,
    iy = -qy,
    iz = -qz,
    iw = qw;
  const xx = ix * ix,
    yy = iy * iy,
    zz = iz * iz;
  const xy = ix * iy,
    xz = ix * iz,
    yz = iy * iz;
  const wx = iw * ix,
    wy = iw * iy,
    wz = iw * iz;

  const v00 = 1 - 2 * (yy + zz),
    v10 = 2 * (xy + wz),
    v20 = 2 * (xz - wy);
  const v01 = 2 * (xy - wz),
    v11 = 1 - 2 * (xx + zz),
    v21 = 2 * (yz + wx);
  const v02 = 2 * (xz + wy),
    v12 = 2 * (yz - wx),
    v22 = 1 - 2 * (xx + yy);
  const px = cam.pos[0],
    py = cam.pos[1],
    pz = cam.pos[2];
  const tx = -(v00 * px + v01 * py + v02 * pz);
  const ty = -(v10 * px + v11 * py + v12 * pz);
  const tz = -(v20 * px + v21 * py + v22 * pz);

  const sx = s / aspect;
  out[0] = sx * v00;
  out[1] = s * v10;
  out[2] = a * v20;
  out[3] = -v20;
  out[4] = sx * v01;
  out[5] = s * v11;
  out[6] = a * v21;
  out[7] = -v21;
  out[8] = sx * v02;
  out[9] = s * v12;
  out[10] = a * v22;
  out[11] = -v22;
  out[12] = sx * tx;
  out[13] = s * ty;
  out[14] = a * tz + a * nearZ;
  out[15] = -tz;
}

// The same presenter drives the canvas and autonomous Stitch child targets.
export async function gpuDisplay(
  device: GPUDevice,
  format: GPUTextureFormat,
  read: (file: string) => string | Promise<string>,
  screen?: Screen,
) {
  // Headless callers render exclusively through child targets.
  function canvas() {
    if (!screen) throw Error("Root presentation requires a canvas");
    return screen;
  }
  const [
    wgsl,
    opticsCode,
    clipCode,
    meshCode,
    computeCode,
    storageCode,
    linearCode,
    gridCode,
    mipmapCode,
    indirectCode,
  ] = await Promise.all(
    [
      "surfaces.wgsl",
      "optics.wgsl",
      "clip.wgsl",
      "mesh.wgsl",
      "compute.wgsl",
      "storage.wgsl",
      "linear.wgsl",
      "grid.wgsl",
      "mipmap.wgsl",
      "indirect.wgsl",
    ].map(async (file) => read(file)),
  );
  const module = device.createShaderModule({ code: wgsl });

  /* 1. Unified parametric placement-quad RGBA8 pipeline (POST + legacy op 1 + op 15 COMPOSITE) */
  const rgbaBGL0 = device.createBindGroupLayout({
    entries: [
      {
        binding: 1,
        visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
        buffer: { type: "uniform", hasDynamicOffset: true, minBindingSize: 64 },
      },
    ],
  });
  const rgbaBGL1 = device.createBindGroupLayout({
    entries: [
      {
        binding: 1,
        visibility: GPUShaderStage.FRAGMENT,
        texture: { sampleType: "float", viewDimension: "2d" },
      },
    ],
  });
  const rgbaBGL2 = device.createBindGroupLayout({
    entries: [
      {
        binding: 0,
        visibility: GPUShaderStage.FRAGMENT,
        sampler: { type: "filtering" },
      },
    ],
  });
  const surfaceLayout = device.createPipelineLayout({
    bindGroupLayouts: [rgbaBGL0, rgbaBGL1, rgbaBGL2],
  });
  const surfacePipeline = (
    fragment: GPUShaderModule,
    entryPoint: string,
    label = entryPoint,
  ) =>
    device.createRenderPipelineAsync({
      label,
      layout: surfaceLayout,
      vertex: { module, entryPoint: "rgbaVS" },
      fragment: {
        module: fragment,
        entryPoint,
        targets: [
          {
            format,
            blend: {
              color: {
                srcFactor: "src-alpha",
                dstFactor: "one-minus-src-alpha",
              },
              alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha" },
            },
          },
        ],
      },
      primitive: { topology: "triangle-strip" },
    });
  const rgbaPipeline = await surfacePipeline(module, "rgbaFS");
  // Scope compiled code to this device. Never retain a pane or its resources.
  const libraries = new Set<WeakRef<Table>>();
  async function compilePrograms(sources: Program[], previous: Table) {
    const key = sources.map(({ code, label, inputs }) => ({
      code,
      label,
      inputs,
    }));
    for (const ref of libraries) {
      const cached = ref.deref();
      if (!cached) {
        libraries.delete(ref);
        continue;
      }
      if (
        cached.key?.length === key.length &&
        cached.key.every(
          ({ code, label, inputs }, i) =>
            code === key[i].code &&
            label === key[i].label &&
            inputs === key[i].inputs,
        )
      )
        return cached;
    }
    const table: Table = [{ surface: rgbaPipeline }];
    // A material edit changes one receiver. Keep the other admitted
    // programs on this device, including compute and post-processing.
    for (const [i, program] of key.entries()) {
      const old = previous?.key?.[i];
      const same =
        old &&
        old.code === program.code &&
        old.label === program.label &&
        old.inputs === program.inputs;
      table.push(
        same
          ? previous[i + 1]
          : await programsDevice.compile(program, surfacePipeline),
      );
    }
    if (key.length && typeof WeakRef === "function") {
      table.key = key;
      libraries.add(new WeakRef(table));
    }
    return table;
  }
  let rootPrograms: Table = [{ surface: rgbaPipeline }];
  function blitUniforms() {
    let buffer: GPUBuffer | undefined, group: GPUBindGroup | undefined;
    return {
      reserve(count: number) {
        const size = Math.max(1, count) * UNIFORM_STRIDE;
        if (buffer && buffer.size >= size) return;
        if (size > device.limits.maxBufferSize)
          throw Error("composite uniforms exceed device buffer size");
        const next = device.createBuffer({
          size,
          usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
        });
        group = device.createBindGroup({
          layout: rgbaBGL0,
          entries: [
            { binding: 1, resource: { buffer: next, offset: 0, size: 64 } },
          ],
        });
        buffer?.destroy();
        buffer = next;
      },
      get buffer() {
        return buffer;
      },
      get group() {
        return group;
      },
      destroy() {
        buffer?.destroy();
        buffer = group = undefined;
      },
    };
  }
  const rootBlit = blitUniforms();
  rootBlit.reserve(1);
  // Same two-bit sampler word as FE_CMD_DRAW_INSTANCES. 2D filters
  // already use the clamp half of this table.
  const sampler = samplerTable(device);
  const samplers = [0, 7, 0x50, 0x57].map(sampler);
  const meshFilters = samplers.map((resource) => {
    return device.createBindGroup({
      layout: rgbaBGL2,
      entries: [{ binding: 0, resource }],
    });
  });
  const [nearestSamplerBG, linearSamplerBG] = meshFilters;

  const programsDevice = programDevice(
    device,
    format,
    meshCode,
    computeCode,
    storageCode + linearCode,
    storageCode + gridCode,
    samplers,
    indirectCode,
    sampler,
  );
  let reducer: GPUComputePipeline;
  function generateMips(tex: GPUTexture) {
    reducer ??= device.createComputePipeline({
      layout: "auto",
      compute: {
        module: device.createShaderModule({ code: mipmapCode }),
        entryPoint: "reduce",
      },
    });
    const encoder = device.createCommandEncoder();
    const view = (baseMipLevel: number) =>
      tex.createView({ baseMipLevel, mipLevelCount: 1 });
    for (let level = 1; level < tex.mipLevelCount; level++) {
      const group = device.createBindGroup({
        layout: reducer.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: view(level - 1) },
          { binding: 1, resource: samplers[1] },
          { binding: 2, resource: view(level) },
        ],
      });
      const pass = encoder.beginComputePass();
      pass.setPipeline(reducer);
      pass.setBindGroup(0, group);
      pass.dispatchWorkgroups(
        Math.ceil(Math.max(1, tex.width >> level) / 8),
        Math.ceil(Math.max(1, tex.height >> level) / 8),
      );
      pass.end();
    }
    device.queue.submit([encoder.finish()]);
  }
  function makeRgbaPlane(
    w: number,
    h: number,
    mipLevelCount = 1,
    textureFormat: GPUTextureFormat = "rgba8unorm",
  ) {
    const edge = device.limits.maxTextureDimension2D;
    if (w > edge || h > edge)
      throw new RangeError(`image ${w}x${h} exceeds device edge ${edge}`);
    const srgb =
      textureFormat === "rgba8unorm" || textureFormat === "bgra8unorm";
    const linear = (textureFormat + "-srgb") as GPUTextureFormat;
    const tex = device.createTexture({
      size: [w, h],
      mipLevelCount,
      format: textureFormat,
      viewFormats: srgb ? [linear] : [],
      usage: imageUsage(textureFormat),
    });
    const bind = (resource: GPUTextureView) =>
      device.createBindGroup({
        layout: rgbaBGL1,
        entries: [{ binding: 1, resource }],
      });
    const view = tex.createView();
    const bg = bind(view);
    const bgLinear = srgb
      ? bind(
          tex.createView({
            format: linear,
            usage: GPUTextureUsage.TEXTURE_BINDING,
          }),
        )
      : bg;
    return { tex, view, bg, bgNearest: bg, bgLinear, w, h };
  }
  const postPlane = makeRgbaPlane(320, 240);
  let dynRgbaPlane: ReturnType<typeof makeRgbaPlane> | null = null;

  /* Persistent op 15 surface table, Stage B imported surfaces, and staged prepare allocations */
  const surfaces: Images = new Map();
  const importedSurfaces = new Map<number, Shared>();
  function inputSurface(ref: Handles[number] | undefined): Sample | undefined {
    if (typeof ref !== "object") return importedSurfaces.get(ref ?? 0);
    if (ref.sample) return ref.sample;
    if (ref.roomImage) {
      const image = surfaces.get(ref.roomImage);
      return image?.tex.format === "rgba8unorm"
        ? { view: image.view }
        : undefined;
    }
    const view = importedSurfaces.get(ref.handle)?.payloadView;
    return view ? { view } : undefined;
  }
  const stagedSurfaces: Images = new Map();
  const srgbFormat = (format + "-srgb") as GPUTextureFormat;

  /* 2. Indexed RAMDAC pipeline (FE_CMD_TEX_UPLOAD_INDEXED) */
  const indexedPipeline = await device.createRenderPipelineAsync({
    layout: "auto",
    vertex: { module, entryPoint: "indexedVS" },
    fragment: { module, entryPoint: "indexedFS", targets: [{ format }] },
  });
  const indexedUniformBuf = device.createBuffer({
    size: 80,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  const indexedRamdacBuf = device.createBuffer({
    size: 256 * 4,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
  });
  const indexedGroup0 = device.createBindGroup({
    layout: indexedPipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: indexedUniformBuf } },
      { binding: 4, resource: { buffer: indexedRamdacBuf } },
    ],
  });
  let dynIdxPlane: Indexed | null = null;

  /* 3. Unified 1-draw-call Retina GPU Slug pipeline */
  const slugBGL = device.createBindGroupLayout({
    entries: [
      {
        binding: 0,
        visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
        buffer: { type: "uniform", hasDynamicOffset: true, minBindingSize: 80 },
      },
      {
        binding: 1,
        visibility: GPUShaderStage.FRAGMENT,
        buffer: { type: "read-only-storage", minBindingSize: 8 },
      },
      {
        binding: 2,
        visibility: GPUShaderStage.FRAGMENT,
        buffer: { type: "read-only-storage", minBindingSize: 4 },
      },
      {
        binding: 3,
        visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
        buffer: { type: "read-only-storage", minBindingSize: 32 },
      },
      {
        binding: 4,
        visibility: GPUShaderStage.FRAGMENT,
        buffer: { type: "read-only-storage", minBindingSize: 16 },
      },
      {
        binding: 5,
        visibility: GPUShaderStage.VERTEX,
        buffer: { type: "read-only-storage", minBindingSize: 40 },
      },
      {
        binding: 6,
        visibility: GPUShaderStage.FRAGMENT,
        buffer: { type: "read-only-storage", minBindingSize: 8 },
      },
      {
        binding: 7,
        visibility: GPUShaderStage.FRAGMENT,
        buffer: { type: "read-only-storage", minBindingSize: 4 },
      },
      {
        binding: 8,
        visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
        buffer: { type: "read-only-storage", minBindingSize: 32 },
      },
    ],
  });
  const slugPipeline = await device.createRenderPipelineAsync({
    layout: device.createPipelineLayout({ bindGroupLayouts: [slugBGL] }),
    vertex: { module, entryPoint: "slugVS" },
    fragment: {
      module,
      entryPoint: "slugFS",
      targets: [
        {
          format,
          blend: {
            color: {
              srcFactor: "src-alpha",
              dstFactor: "one-minus-src-alpha",
              operation: "add",
            },
            alpha: {
              srcFactor: "one",
              dstFactor: "one-minus-src-alpha",
              operation: "add",
            },
          },
        },
      ],
    },
    primitive: { topology: "triangle-strip" },
  });

  const slugUniformBuf = device.createBuffer({
    size: MAX_DRAW_BATCHES * UNIFORM_STRIDE,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  const rootSlug: Pool = { uBuf: slugUniformBuf };
  const uniformScratch = new ArrayBuffer(80);
  const uniformF32 = new Float32Array(uniformScratch);
  const uniformU32 = new Uint32Array(uniformScratch);
  const blitScratch = new ArrayBuffer(64);
  const blitF32 = new Float32Array(blitScratch);
  const blitU32 = new Uint32Array(blitScratch);
  const ramdacScratch = new Uint32Array(256);
  const idxUniformScratch = new Uint32Array(20);

  /* 4. 3D Instanced Mesh Pipeline (mesh3dVS/mesh3dFS + Depth32Float + zero-copy DiegeticSurface) */
  const instAlign = Math.max(
    256,
    device.limits.minStorageBufferOffsetAlignment || 256,
  );
  const mesh3dBGL0 = device.createBindGroupLayout({
    entries: [
      {
        binding: 0,
        visibility: GPUShaderStage.VERTEX,
        buffer: { type: "uniform", hasDynamicOffset: true, minBindingSize: 80 },
      },
      {
        binding: 2,
        visibility: GPUShaderStage.VERTEX,
        buffer: { type: "read-only-storage", minBindingSize: 36 },
      },
      {
        binding: 3,
        visibility: GPUShaderStage.VERTEX,
        buffer: {
          type: "read-only-storage",
          hasDynamicOffset: true,
          minBindingSize: 48,
        },
      },
    ],
  });
  const meshDescriptor: GPURenderPipelineDescriptor = {
    layout: device.createPipelineLayout({
      bindGroupLayouts: [mesh3dBGL0, rgbaBGL1, rgbaBGL2],
    }),
    vertex: { module, entryPoint: "mesh3dVS" },
    fragment: { module, entryPoint: "mesh3dFS", targets: [{ format }] },
    primitive: {
      topology: "triangle-list",
      frontFace: "ccw",
      cullMode: "back",
    },
    depthStencil: {
      format: "depth32float",
      depthWriteEnabled: true,
      depthCompare: "less",
    },
  };
  const projectionLayout = device.createBindGroupLayout({
    entries: [
      {
        binding: 0,
        visibility: GPUShaderStage.FRAGMENT,
        buffer: { type: "uniform", minBindingSize: 64 },
      },
      {
        binding: 1,
        visibility: GPUShaderStage.FRAGMENT,
        texture: { sampleType: "depth" },
      },
      {
        binding: 2,
        visibility: GPUShaderStage.FRAGMENT,
        sampler: { type: "comparison" },
      },
    ],
  });
  const compare = device.createSampler({
    compare: "less-equal",
    minFilter: "linear",
    magFilter: "linear",
  });
  const meshVariants = (desc: GPURenderPipelineDescriptor) =>
    Promise.all(
      [1, 4].map((count) =>
        device.createRenderPipelineAsync({ ...desc, multisample: { count } }),
      ),
    );
  const [mesh3dPipeline, optics, raster1, project, projected] =
    await Promise.all([
      meshVariants(meshDescriptor),
      createOptics(device, format, opticsCode, meshDescriptor, meshVariants),
      meshVariants({
        ...meshDescriptor,
        vertex: { module, entryPoint: "mesh1VS" },
        fragment: {
          module,
          entryPoint: "mesh1FS",
          targets: [{ format: "rgba16float" }],
        },
      }),
      device.createRenderPipelineAsync({
        layout: device.createPipelineLayout({ bindGroupLayouts: [mesh3dBGL0] }),
        vertex: { module, entryPoint: "projectVS" },
        depthStencil: meshDescriptor.depthStencil,
      }),
      meshVariants({
        ...meshDescriptor,
        layout: device.createPipelineLayout({
          bindGroupLayouts: [mesh3dBGL0, rgbaBGL1, rgbaBGL2, projectionLayout],
        }),
        vertex: { module, entryPoint: "mesh1VS" },
        fragment: {
          module,
          entryPoint: "mesh1ProjectedFS",
          targets: [{ format: "rgba16float" }],
        },
      }),
    ]);

  function makeSolid1x1BG(r: number, g: number, b: number, a: number) {
    const plane = makeRgbaPlane(1, 1);
    device.queue.writeTexture(
      { texture: plane.tex },
      new Uint8Array([r, g, b, a]),
      { bytesPerRow: 4 },
      [1, 1],
    );
    return plane;
  }
  const white1x1 = makeSolid1x1BG(255, 255, 255, 255);
  const unplugged1x1 = makeSolid1x1BG(15, 15, 15, 255);
  const meshUniformScratch = new ArrayBuffer(96);
  const meshUniformF32 = new Float32Array(meshUniformScratch);
  const meshUniformU32 = new Uint32Array(meshUniformScratch);

  function create3dScene(
    textures: Images,
    programs: () => Table,
    buffers: Buffers,
  ) {
    let eye: ReturnType<typeof optics.createEye> | null = null;
    let has3d = false;
    let depthTex: GPUTexture, depthView: GPUTextureView;
    let sampleTex: GPUTexture | null = null,
      sampleView: GPUTextureView | null = null;
    let hostUniformBuf: GPUBuffer;
    let instBuf: GPUBuffer;
    let camera = {
      pos: [0, 2, 5],
      yaw: 0,
      pitch: -0.35,
      roll: 0,
      fovDeg: 55,
      nearZ: 0.1,
      farZ: 200,
    };
    const meshes = new Map<number, Mesh>();
    textures.set(0, makeSolid1x1BG(255, 255, 255, 255));
    const indexedCache = new Map<
      number,
      { w: number; h: number; indices: Bytes; palette: Bytes }
    >();

    // One storage binding per mesh, with a dynamic offset per draw. The
    // entire binding must fit even at the last offset of a validated frame.
    let bindingBytes = 0;
    function ensureBuffers(draws: MeshDraw[]) {
      const uniforms = (1 + draws.length) * UNIFORM_STRIDE;
      let span = 0,
        last = 0,
        largest = bindingBytes;
      for (const draw of draws) {
        const n = draw.instances.byteLength;
        if (!n) continue;
        last = span;
        span += Math.ceil(n / instAlign) * instAlign;
        largest = Math.max(largest, n);
      }
      if (
        hostUniformBuf?.size >= uniforms &&
        instBuf?.size >= last + largest &&
        largest === bindingBytes
      )
        return;
      if (!hostUniformBuf || hostUniformBuf.size < uniforms) {
        hostUniformBuf?.destroy();
        hostUniformBuf = device.createBuffer({
          size: uniforms,
          usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
        });
      }
      if (!largest) return;
      if (!instBuf || instBuf.size < last + largest) {
        instBuf?.destroy();
        instBuf = device.createBuffer({
          size: last + largest,
          usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
        });
      }
      bindingBytes = largest;
      for (const mesh of meshes.values()) mesh.bg0 = null;
    }

    // Slot zero holds one shared transform. A repeated prefix refers to
    // this scene's last completed projection, independent of camera motion.
    let layer: Layer | null = null;
    function projectLayers(
      encoder: GPUCommandEncoder,
      root: Bytes | null,
      batches: { layerMask: number; m: Mesh; instOff: number; count: number }[],
    ) {
      if (!root) {
        layer?.texture.destroy();
        layer = null;
        return;
      }
      const words = new DataView(root.buffer, root.byteOffset, root.byteLength);
      const side = words.getUint32(4, true),
        mask = words.getUint32(8, true);
      if (layer?.texture.width !== side) {
        layer?.texture.destroy();
        const texture = device.createTexture({
          size: [side, side],
          format: "depth32float",
          usage:
            GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
        });
        layer = { texture, view: texture.createView() };
      }
      if (layer.buffer !== hostUniformBuf) {
        layer.buffer = hostUniformBuf;
        layer.group = device.createBindGroup({
          layout: projectionLayout,
          entries: [
            { binding: 0, resource: { buffer: hostUniformBuf, size: 64 } },
            { binding: 1, resource: layer.view },
            { binding: 2, resource: compare },
          ],
        });
        layer.key = null;
      }
      if (layer.key && layer.key.every((b, i) => b === root[i])) return;
      layer.key = root.slice();
      device.queue.writeBuffer(hostUniformBuf, 0, root.subarray(16));
      const pass = encoder.beginRenderPass({
        colorAttachments: [],
        depthStencilAttachment: {
          view: layer.view,
          depthClearValue: 1,
          depthLoadOp: "clear",
          depthStoreOp: "store",
        },
      });
      pass.setPipeline(project);
      for (const b of batches) {
        if (!(b.layerMask & mask) || !b.m.bg0) continue;
        pass.setBindGroup(0, b.m.bg0, [0, b.instOff]);
        pass.setIndexBuffer(b.m.iBuf, "uint32");
        pass.drawIndexed(b.m.indexCount, b.count);
      }
      pass.end();
    }

    function ensureAttachments(
      w: number,
      h: number,
      count: number,
      colorFormat: GPUTextureFormat,
      depthFormat: GPUTextureFormat,
    ) {
      const size = [w, h];
      const usage = GPUTextureUsage.RENDER_ATTACHMENT;
      const matches = (tex: GPUTexture | null) =>
        tex && tex.width === w && tex.height === h && tex.sampleCount === count;
      if (!matches(depthTex) || depthTex.format !== depthFormat) {
        depthTex?.destroy();
        depthTex = device.createTexture({
          size,
          format: depthFormat,
          sampleCount: count,
          usage:
            depthFormat === "depth32float"
              ? usage | GPUTextureUsage.TEXTURE_BINDING
              : usage,
        });
        depthView = depthTex.createView();
      }
      if (count === 1) {
        sampleTex?.destroy();
        sampleTex = sampleView = null;
      } else if (!matches(sampleTex) || sampleTex?.format !== colorFormat) {
        sampleTex?.destroy();
        const sampleUsage =
          colorFormat === "rgba16float"
            ? usage | GPUTextureUsage.TEXTURE_BINDING
            : usage;
        sampleTex = device.createTexture({
          size,
          format: colorFormat,
          sampleCount: count,
          usage: sampleUsage,
        });
        sampleView = sampleTex.createView();
      }
    }

    function is3dFrame(frame: Frame) {
      return Boolean(
        (has3d && !frame.explicitImages) ||
        (!frame.explicitImages && frame.meshUploads?.length) ||
        (frame.meshDraws && frame.meshDraws.length > 0) ||
        (frame.camera && (frame.gpuWork || !frame.clip?.some((c) => c.meshes))),
      );
    }

    // Queue writes for all passes precede submission. Reserve disjoint
    // uniform and instance ranges once, including the final pane.
    let instCursor = 0,
      batchCursor = 0;
    function applyResources(frame: Frame) {
      has3d = true;
      instCursor = batchCursor = 0;
      const pane = frame.meshDraws || [];
      if (frame.clip?.some((c) => c.meshes)) {
        ensureBuffers(frame.clip.flatMap((c) => c.meshes || []).concat(pane));
      } else if (pane.length || frame.gpuPass) ensureBuffers(pane);
      if (frame.meshUploads && frame.meshUploads.length > 0) {
        for (let i = 0; i < frame.meshUploads.length; i++) {
          const mu = frame.meshUploads[i];
          const prev = meshes.get(mu.id);
          if (!mu.vertexCount) {
            prev?.vBuf.destroy();
            prev?.iBuf.destroy();
            meshes.delete(mu.id);
            continue;
          }
          if (mu.firstVertex != null) {
            if (
              !prev ||
              prev.vertexCount !== mu.vertexCount ||
              prev.indexCount !== mu.indexCount ||
              mu.firstVertex < 0 ||
              !mu.vertices.byteLength ||
              mu.indices.byteLength ||
              mu.vertices.byteLength % 36 ||
              mu.firstVertex + mu.vertices.byteLength / 36 > prev.vertexCount
            )
              throw new Error("mesh range outside allocation");
            device.queue.writeBuffer(
              prev.vBuf,
              mu.firstVertex * 36,
              mu.vertices,
            );
            continue;
          }
          if (
            prev &&
            prev.vertexCount === mu.vertexCount &&
            prev.indexCount === mu.indexCount
          ) {
            device.queue.writeBuffer(prev.vBuf, 0, mu.vertices);
            if (mu.indexCount)
              device.queue.writeBuffer(prev.iBuf, 0, mu.indices);
            continue;
          }
          if (prev) {
            try {
              prev.vBuf.destroy();
              prev.iBuf.destroy();
            } catch {
              /* ignore */
            }
          }
          const vSize = (mu.vertices.byteLength + 3) & ~3;
          const iSize = (mu.indices.byteLength + 3) & ~3;
          const vBuf = device.createBuffer({
            size: Math.max(36, vSize),
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
          });
          const iBuf = device.createBuffer({
            size: Math.max(12, iSize),
            usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
          });
          device.queue.writeBuffer(vBuf, 0, mu.vertices);
          if (mu.indexCount) device.queue.writeBuffer(iBuf, 0, mu.indices);
          meshes.set(mu.id, {
            vBuf,
            iBuf,
            bg0: null,
            vertexCount: mu.vertexCount,
            indexCount: mu.indexCount,
          });
        }
      }
      if (frame.rgbaUploads && frame.rgbaUploads.length > 0) {
        for (let i = 0; i < frame.rgbaUploads.length; i++) {
          const up = frame.rgbaUploads[i];
          let plane = textures.get(up.id);
          const levels = up.mipmaps
            ? 1 + Math.floor(Math.log2(Math.max(up.w, up.h)))
            : 1;
          if (
            up.replace ||
            !plane ||
            plane.w !== up.w ||
            plane.h !== up.h ||
            plane.tex.mipLevelCount !== levels
          ) {
            if (plane) {
              try {
                plane.msaa?.destroy();
                plane.depth?.destroy();
                plane.tex.destroy();
              } catch {
                /* ignore */
              }
            }
            plane = makeRgbaPlane(up.w, up.h, levels);
            textures.set(up.id, plane);
          }
          device.queue.writeTexture(
            { texture: plane.tex },
            up.rgba,
            { bytesPerRow: up.w * 4 },
            [up.w, up.h],
          );
          if (levels > 1) generateMips(plane.tex);
        }
      }
      if (frame.indexedUploads && frame.indexedUploads.length > 0) {
        for (let i = 0; i < frame.indexedUploads.length; i++) {
          const up = frame.indexedUploads[i];
          const px = up.w * up.h;
          let cache = indexedCache.get(up.id);
          const indices =
            up.indices && up.indices.byteLength === px
              ? up.indices
              : cache?.indices;
          const palette =
            up.palette && up.palette.byteLength === 768
              ? up.palette
              : cache?.palette || new Uint8Array(768);
          if (!indices) continue;
          const rgba = new Uint8Array(px * 4);
          for (let p = 0; p < px; p++) {
            const ci = indices[p] * 3;
            rgba[p * 4] = palette[ci];
            rgba[p * 4 + 1] = palette[ci + 1];
            rgba[p * 4 + 2] = palette[ci + 2];
            rgba[p * 4 + 3] = 255;
          }
          let plane = textures.get(up.id);
          if (!plane || plane.w !== up.w || plane.h !== up.h) {
            if (plane) {
              try {
                plane.msaa?.destroy();
                plane.depth?.destroy();
                plane.tex.destroy();
              } catch {
                /* ignore */
              }
            }
            plane = makeRgbaPlane(up.w, up.h);
            textures.set(up.id, plane);
          }
          device.queue.writeTexture(
            { texture: plane.tex },
            rgba,
            { bytesPerRow: up.w * 4 },
            [up.w, up.h],
          );
          indexedCache.set(up.id, {
            w: up.w,
            h: up.h,
            indices: indices.slice(),
            palette: palette.slice(),
          });
        }
      }
      if (frame.camera) {
        camera = frame.camera;
      }
    }

    function encodePass(
      encoder: GPUCommandEncoder,
      targetView: GPUTextureView,
      w: number,
      h: number,
      frame: Frame,
      clearRgba8: number | undefined,
      benchHandles: Handles | undefined,
      queries: Queries,
      timing?: GPUQuerySet,
    ) {
      const samples = (frame.meshDraws?.[0]?.flags ?? 0) & 64 ? 4 : 1;
      const attachment = frame.meshDraws?.[0]?.view?.state;
      const depthFormat = depthFormats[attachment?.pipeline[0] ?? 0];
      ensureAttachments(
        w,
        h,
        samples,
        frame.gpuWork ? "rgba16float" : format,
        depthFormat,
      );
      const depthInput = frame.gpuWork?.[3] === 5 ? depthView : null;
      const input = frame.gpuInput ? textures.get(frame.gpuInput) : white1x1;
      if (!input) throw new Error("missing GPU work input");
      if (frame.gpuWork) eye ??= optics.createEye();
      else if (eye) {
        eye.destroy();
        eye = null;
      }
      const bg = (attachment?.clear ?? clearRgba8 ?? 0xff0f0f0f) >>> 0;
      const clearColor = [
        (bg & 255) / 255,
        ((bg >>> 8) & 255) / 255,
        ((bg >>> 16) & 255) / 255,
        attachment ? (bg >>> 24) / 255 : 1,
      ];
      const karis = Boolean(eye && sampleView);
      const color = eye
        ? eye.resize(
            w,
            h,
            input.tex,
            depthInput,
            samples,
            karis ? sampleView : null,
          )
        : targetView;

      const draws = frame.meshDraws || [];
      encodeMeshes(
        encoder,
        w,
        h,
        draws,
        eye ? "rgba16float" : format,
        depthFormat,
        {
          timestampWrites: timing
            ? {
                querySet: timing,
                beginningOfPassWriteIndex: 0,
                endOfPassWriteIndex: 1,
              }
            : draws.length
              ? queries?.timestamps()
              : undefined,
          occlusionQuerySet: queries?.visibility,
          colorAttachments: [
            {
              view: sampleView ?? color,
              resolveTarget: sampleView && !karis ? color : undefined,
              loadOp: "clear",
              clearValue: clearColor,
              storeOp: sampleView && !karis ? "discard" : "store",
            },
          ],
          depthStencilAttachment: {
            view: depthView,
            depthClearValue: attachment?.clearDepth ?? 1,
            depthLoadOp: "clear",
            depthStoreOp: depthInput ? "store" : "discard",
            ...(depthFormat === "depth24plus-stencil8"
              ? {
                  stencilClearValue: attachment!.clearStencil,
                  stencilLoadOp: "clear",
                  stencilStoreOp: "discard",
                }
              : {}),
          },
        },
        queries,
        frame,
        benchHandles,
      );
      if (eye && frame.gpuWork)
        eye.finish(encoder, targetView, frame.gpuWork, timing);
    }

    function encodeMeshes(
      encoder: GPUCommandEncoder,
      w: number,
      h: number,
      draws: MeshDraw[],
      colorFormat: Color,
      depthFormat: GPUTextureFormat,
      descriptor: GPURenderPassDescriptor,
      queries: Queries,
      frame: Frame | undefined,
      benchHandles: Handles | undefined,
    ) {
      const batchMeta = [];
      let validated: GPUBuffer | undefined;
      let begin = 0,
        end = 0;
      const indirectRows = new Uint32Array(64 * 64);

      buildCameraMatrix3d(camera, w, h, meshUniformF32);
      for (let bi = 0; bi < draws.length; bi++) {
        const b = draws[bi];
        const len = b.instances.byteLength;
        const indices = len ? null : buffers.get(b.meshId);
        const m: Mesh | undefined = len
          ? meshes.get(b.meshId)
          : {
              vBuf: programsDevice.empty,
              iBuf: indices!,
              vertexCount: 0,
              range: b.indices,
              indexCount: b.indices ? b.indices.size / b.indices.width : 0,
            };
        if (!m || !b.count) continue;
        // Projected geometry also feeds the fixed depth-only pipeline,
        // including meshes shaded by a cartridge program in the colour pass.
        if (!b.run || (len && frame?.gpuPass))
          m.bg0 ??= device.createBindGroup({
            layout: mesh3dBGL0,
            entries: [
              {
                binding: 0,
                resource: { buffer: hostUniformBuf, offset: 0, size: 80 },
              },
              { binding: 2, resource: { buffer: m.vBuf } },
              {
                binding: 3,
                resource: { buffer: instBuf, offset: 0, size: bindingBytes },
              },
            ],
          });
        const instOff = instCursor;
        if (len) device.queue.writeBuffer(instBuf, instOff, b.instances);
        instCursor = Math.ceil((instCursor + len) / instAlign) * instAlign;

        meshUniformU32[16] = w >>> 0;
        meshUniformU32[17] = h >>> 0;
        meshUniformU32[18] = m.vertexCount >>> 0;
        meshUniformU32[19] = b.count >>> 0;
        const paramsOff = ++batchCursor * UNIFORM_STRIDE;
        if (b.run) meshUniformF32.set(b.run.args, 20);
        device.queue.writeBuffer(hostUniformBuf, paramsOff, meshUniformScratch);
        const borrowed = (b.flags & DRAW_INPUT) !== 0;
        const source = borrowed
          ? inputSurface(benchHandles?.[b.texId - 1])
          : textures.get(b.texId);
        if (b.run) {
          const albedo =
            borrowed && source
              ? { view: source.renderView ?? source.view }
              : borrowed
                ? unplugged1x1
                : source;
          if (!albedo) throw Error("missing mesh image");
          if (bi >= end && b.run.indirect) {
            begin = bi;
            end = bi;
            const rangeBuffer = b.run.range && buffers.get(b.run.range[0]);
            if (
              rangeBuffer &&
              rangeBuffer.size <= device.limits.maxStorageBufferBindingSize
            ) {
              while (end < draws.length && end - begin < 64) {
                const item = draws[end],
                  run = item.run,
                  mesh = meshes.get(item.meshId);
                if (
                  !run?.indirect ||
                  run.geometry ||
                  run.groups ||
                  run.primitive ||
                  !item.count ||
                  !item.instances.byteLength ||
                  !mesh?.indexCount ||
                  !run.range
                )
                  break;
                const [id, offset, size] = run.range;
                if (
                  buffers.get(id) !== rangeBuffer ||
                  size < 4 ||
                  offset % 4 ||
                  offset + size > rangeBuffer.size
                )
                  break;
                const at = 64 * (end - begin);
                indirectRows[at] = offset / 4;
                indirectRows[at + 1] = item.count;
                indirectRows[at + 2] = mesh.indexCount;
                end++;
              }
              if (end - begin >= 2)
                validated = programsDevice.countBatch(
                  encoder,
                  rangeBuffer,
                  indirectRows.subarray(0, (end - begin) * 64),
                );
              else end = begin;
            }
          }
          const command =
            bi < end
              ? validated!
              : programsDevice.indirect(
                  encoder,
                  buffers,
                  b.run,
                  b.count,
                  m.indexCount,
                  m.vertexCount || 0xffffffff,
                );
          const custom = programsDevice.batch(
            programs(),
            textures,
            buffers,
            colorFormat,
            depthFormat,
            b,
            { buffer: hostUniformBuf, offset: paramsOff, size: 96 },
            m.vBuf,
            len
              ? { buffer: instBuf, offset: instOff, size: len }
              : { buffer: programsDevice.empty },
            albedo,
            command,
            benchHandles?.map(inputSurface),
          );
          batchMeta.push({
            bi,
            m,
            instOff,
            layerMask: b.layerMask,
            count: b.count,
            commandOffset: bi < end ? (bi - begin) * 256 : 0,
            ...custom,
          });
          continue;
        }

        const texBG = borrowed
          ? (source?.bgNearest ?? unplugged1x1.bg)
          : (source?.bg ?? white1x1.bg);
        const program = (b.flags >>> 8) & 255;
        const blend = b.flags & 12;
        if (program > 1 || ((program || blend) && !eye))
          throw new Error("unsupported mesh program");
        const raster = frame?.gpuPass ? projected : raster1;
        const variants = blend
          ? optics.blended[(b.flags >>> 3) & 3]
          : program === 1
            ? raster
            : eye
              ? optics.linear
              : mesh3dPipeline;
        const pipeline = variants[b.flags & 64 ? 1 : 0];
        batchMeta.push({
          bi,
          m,
          instOff,
          paramsOff,
          texBG,
          pipeline,
          layerMask: b.layerMask,
          sampler: meshFilters[b.flags & 3],
          count: b.count,
        });
      }
      if (frame) projectLayers(encoder, frame.gpuPass, batchMeta);
      const pass = encoder.beginRenderPass(descriptor);
      let active = null;
      let changed = false;
      pass.setViewport(0, 0, w, h, 0, 1);
      for (let i = 0; i < batchMeta.length; i++) {
        const bm = batchMeta[i];
        const view = draws[bm.bi].view;
        const records =
          "run" in bm && (bm.run.primitive ?? 0) & 128
            ? bm.run!.geometry![1]
            : 1;
        if ((view || changed) && !applyView(pass, w, h, view)) {
          for (let d = 0; d < records; d++) {
            queries?.begin(pass);
            queries?.end(pass);
          }
          continue;
        }
        changed = !!view;
        if (bm.pipeline !== active) {
          pass.setPipeline(bm.pipeline);
          if (projected.includes(bm.pipeline))
            pass.setBindGroup(3, layer!.group!);
          active = bm.pipeline;
        }
        const state = view?.state;
        if (state?.pipeline[0] === 2) pass.setStencilReference(state.reference);
        if (state && (state.pipeline[16] || state.pipeline.length > 22))
          pass.setBlendConstant(state.constant);
        if ("label" in bm && bm.label) pass.insertDebugMarker(bm.label);
        if ("group" in bm) {
          const plain = !!((bm.run.primitive ?? 0) & 8);
          const [first, count, base] = bm.run.geometry ?? [
            0,
            bm.m.indexCount,
            0,
          ];
          if (!plain) {
            const range = bm.m.range;
            pass.setIndexBuffer(
              bm.m.iBuf,
              range?.width === 2 ? "uint16" : "uint32",
              range?.offset,
              range?.size,
            );
          }
          if (bm.sceneGroup) pass.setBindGroup(1, bm.sceneGroup);
          for (let d = 0; d < records; d++) {
            queries?.begin(pass);
            const slot = bm.commandOffset + d * 256;
            pass.setBindGroup(0, bm.group, [slot]);
            if (bm.command) {
              if (plain) pass.drawIndirect(bm.command, slot + 16);
              else pass.drawIndexedIndirect(bm.command, slot + 16);
            } else if (plain) pass.draw(count, bm.count, first, 0);
            else pass.drawIndexed(count, bm.count, first, base | 0, 0);
            queries?.end(pass);
          }
        } else {
          pass.setBindGroup(0, bm.m.bg0!, [bm.paramsOff, bm.instOff]);
          pass.setBindGroup(1, bm.texBG);
          pass.setBindGroup(2, bm.sampler);
          pass.setIndexBuffer(bm.m.iBuf, "uint32");
          queries?.begin(pass);
          pass.drawIndexed(bm.m.indexCount, bm.count);
          queries?.end(pass);
        }
      }
      pass.end();
    }

    function destroy() {
      layer?.texture.destroy();
      layer = null;
      eye?.destroy();
      eye = null;
      sampleTex?.destroy();
      sampleTex = sampleView = null;
      if (depthTex) {
        try {
          depthTex.destroy();
        } catch {
          /* ignore */
        }
      }
      if (hostUniformBuf) {
        try {
          hostUniformBuf.destroy();
        } catch {
          /* ignore */
        }
      }
      if (instBuf) {
        try {
          instBuf.destroy();
        } catch {
          /* ignore */
        }
      }
      for (const m of meshes.values()) {
        try {
          m.vBuf.destroy();
          m.iBuf.destroy();
        } catch {
          /* ignore */
        }
      }
      meshes.clear();
      indexedCache.clear();
      has3d = false;
    }

    return { is3dFrame, applyResources, encodePass, encodeMeshes, destroy };
  }
  const newClipStream = clipDevice(device, format, clipCode, sampler);
  function createPasses(images: Images, programs: () => Table) {
    const buffers: Buffers = new Map();
    const scene = create3dScene(images, programs, buffers);
    const clip = newClipStream(
      images,
      makeRgbaPlane,
      (encoder, bank, run, out, queries) =>
        programsDevice.dispatch(
          encoder,
          programs(),
          bank,
          buffers,
          run,
          out,
          queries,
        ),
      buffers,
      scene.encodeMeshes,
    );
    return {
      clip,
      scene,
      queries: (frame: Frame) => frameQueries(device, buffers, frame.gpuQuery),
    };
  }
  const {
    clip: rootClip,
    scene: root3d,
    queries: rootQueries,
  } = createPasses(surfaces, () => rootPrograms);

  function writeBlitUniform(
    slot: number,
    ndcX0: number,
    ndcY0: number,
    ndcX1: number,
    ndcY1: number,
    u0: number,
    v0: number,
    u1: number,
    v1: number,
    minU: number,
    minV: number,
    maxU: number,
    maxV: number,
    samplingMode: number,
    args?: Float32Array | null,
  ) {
    blitF32[0] = ndcX0;
    blitF32[1] = ndcY0;
    blitF32[2] = ndcX1;
    blitF32[3] = ndcY1;
    blitF32[4] = u0;
    blitF32[5] = v0;
    blitF32[6] = u1;
    blitF32[7] = v1;
    blitF32[8] = minU;
    blitF32[9] = minV;
    blitF32[10] = maxU;
    blitF32[11] = maxV;
    blitU32[12] = samplingMode >>> 0;
    blitU32[13] = 0;
    blitU32[14] = 0;
    blitU32[15] = 0;
    if (args) blitF32.set(args, 12);
    device.queue.writeBuffer(
      rootBlit.buffer!,
      slot * UNIFORM_STRIDE,
      blitScratch,
    );
  }

  function clearStagedSurfaces() {
    for (const s of stagedSurfaces.values()) {
      try {
        s.tex.destroy();
      } catch {
        /* ignore */
      }
    }
    stagedSurfaces.clear();
  }

  function surfaceAllocator() {
    let warned = false;
    return ({ w, h }: Surface) => {
      if (!warned && Math.max(w, h) > 8192) {
        warned = true;
        console.warn(
          `Computer surface ${w}×${h} exceeds WebGPU's guaranteed 8192-pixel edge. This device supports ${device.limits.maxTextureDimension2D}.`,
        );
      }
      return makeRgbaPlane(w, h);
    };
  }
  const rootSurface = surfaceAllocator();
  function prepare(creates: Surface[]) {
    clearStagedSurfaces();
    if (globalThis.__fbFailNextPrepare) {
      globalThis.__fbFailNextPrepare = false;
      return false;
    }
    if (!creates || creates.length === 0) {
      return true;
    }
    try {
      for (let i = 0; i < creates.length; i++) {
        const cr = creates[i];
        stagedSurfaces.set(cr.handle >>> 0, rootSurface(cr));
      }
      return true;
    } catch (err) {
      console.warn("Host #5 surface prepare failed:", err);
      clearStagedSurfaces();
      return false;
    }
  }

  function drawPost(rgbaBuf: ArrayBuffer) {
    const pixels = new Uint8Array(rgbaBuf);
    device.queue.writeTexture(
      { texture: postPlane.tex },
      pixels,
      { bytesPerRow: 320 * 4 },
      [320, 240],
    );
    writeBlitUniform(
      0,
      -1,
      1,
      1,
      -1,
      0,
      0,
      1,
      1,
      0.5 / 320,
      0.5 / 240,
      319.5 / 320,
      239.5 / 240,
      0,
    );
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: canvas().ctx.getCurrentTexture().createView(),
          loadOp: "clear",
          clearValue: [0.106, 0.106, 0.106, 1],
          storeOp: "store",
        },
      ],
    });
    const { x, y, w, h } = canvas().fitImage(320, 240);
    pass.setPipeline(rgbaPipeline);
    pass.setViewport(x, y, w, h, 0, 1);
    pass.setBindGroup(0, rootBlit.group, [0]);
    pass.setBindGroup(1, postPlane.bg);
    pass.setBindGroup(2, nearestSamplerBG);
    pass.draw(4);
    pass.end();
    device.queue.submit([encoder.finish()]);
  }

  function drawRgbaUpload(up: Frame["rgbaUploads"][number]) {
    if (!dynRgbaPlane || dynRgbaPlane.w !== up.w || dynRgbaPlane.h !== up.h) {
      if (dynRgbaPlane) dynRgbaPlane.tex.destroy();
      dynRgbaPlane = makeRgbaPlane(up.w, up.h);
    }
    device.queue.writeTexture(
      { texture: dynRgbaPlane.tex },
      up.rgba,
      { bytesPerRow: up.w * 4 },
      [up.w, up.h],
    );
    canvas().presentRaw(up.w, up.h, paintRgba);
  }

  function paintRgba({ x, y, w, h }: Rect) {
    const up = dynRgbaPlane!;
    writeBlitUniform(
      0,
      -1,
      1,
      1,
      -1,
      0,
      0,
      1,
      1,
      0.5 / up.w,
      0.5 / up.h,
      (up.w - 0.5) / up.w,
      (up.h - 0.5) / up.h,
      0,
    );
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: canvas().ctx.getCurrentTexture().createView(),
          loadOp: "clear",
          clearValue: [0.106, 0.106, 0.106, 1],
          storeOp: "store",
        },
      ],
    });
    pass.setPipeline(rgbaPipeline);
    pass.setViewport(x, y, w, h, 0, 1);
    pass.setBindGroup(0, rootBlit.group, [0]);
    pass.setBindGroup(1, dynRgbaPlane!.bg);
    pass.setBindGroup(2, nearestSamplerBG);
    pass.draw(4);
    pass.end();
    device.queue.submit([encoder.finish()]);
  }

  function drawIndexedUpload(up: Frame["indexedUploads"][number]) {
    if (!dynIdxPlane || dynIdxPlane.w !== up.w || dynIdxPlane.h !== up.h) {
      if (dynIdxPlane) dynIdxPlane.tex.destroy();
      const tex = device.createTexture({
        size: [up.w, up.h],
        format: "r8uint",
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
      });
      const bg = device.createBindGroup({
        layout: indexedPipeline.getBindGroupLayout(1),
        entries: [{ binding: 0, resource: tex.createView() }],
      });
      dynIdxPlane = { tex, bg, w: up.w, h: up.h };
    }
    if (up.palette && up.palette.byteLength === 768) {
      for (let i = 0; i < 256; i++) {
        const r = up.palette[i * 3];
        const g = up.palette[i * 3 + 1];
        const b = up.palette[i * 3 + 2];
        ramdacScratch[i] = (0xff000000 | (b << 16) | (g << 8) | r) >>> 0;
      }
      device.queue.writeBuffer(indexedRamdacBuf, 0, ramdacScratch);
    }
    idxUniformScratch[16] = up.w;
    idxUniformScratch[17] = up.h;
    device.queue.writeBuffer(indexedUniformBuf, 0, idxUniformScratch);
    device.queue.writeTexture(
      { texture: dynIdxPlane.tex },
      up.indices,
      { bytesPerRow: up.w },
      [up.w, up.h],
    );
    canvas().presentRaw(up.w, up.h, paintIndexed);
  }

  function paintIndexed({ x, y, w, h }: Rect) {
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: canvas().ctx.getCurrentTexture().createView(),
          loadOp: "clear",
          clearValue: [0.106, 0.106, 0.106, 1],
          storeOp: "store",
        },
      ],
    });
    pass.setPipeline(indexedPipeline);
    pass.setViewport(x, y, w, h, 0, 1);
    pass.setBindGroup(0, indexedGroup0);
    pass.setBindGroup(1, dynIdxPlane!.bg);
    pass.draw(3);
    pass.end();
    device.queue.submit([encoder.finish()]);
  }

  type Plane2D = ReturnType<typeof makeRgbaPlane>;
  let scaled: Plane2D | undefined, panel: Plane2D | undefined;
  let revision = 0;

  function place(
    encoder: GPUCommandEncoder,
    view: GPUTextureView,
    src: Plane2D,
    slot: number,
    linear: boolean,
    x = 0,
    y = 0,
    w = 1,
    h = 1,
  ) {
    const u = 0.5 / src.w,
      v = 0.5 / src.h;
    writeBlitUniform(
      slot,
      2 * x - 1,
      1 - 2 * y,
      2 * (x + w) - 1,
      1 - 2 * (y + h),
      0,
      0,
      1,
      1,
      u,
      v,
      1 - u,
      1 - v,
      Number(linear),
    );
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        { view, loadOp: linear ? "clear" : "load", storeOp: "store" },
      ],
    });
    pass.setPipeline(rgbaPipeline);
    pass.setBindGroup(0, rootBlit.group, [slot * UNIFORM_STRIDE]);
    pass.setBindGroup(1, linear ? src.bgLinear : src.bgNearest);
    pass.setBindGroup(2, linear ? linearSamplerBG : nearestSamplerBG);
    pass.draw(4);
    pass.end();
  }

  function drawFrame(frame: Frame, opts: Options = {}) {
    /* 1. Install staged surfaces and issue commit-only writeTexture uploads */
    for (const [handle, surf] of stagedSurfaces.entries()) {
      const prev = surfaces.get(handle);
      if (prev) prev.tex.destroy();
      surfaces.set(handle, surf);
    }
    stagedSurfaces.clear();

    if (frame.surfaceUploads && frame.surfaceUploads.length > 0) {
      for (let i = 0; i < frame.surfaceUploads.length; i++) {
        const u = frame.surfaceUploads[i];
        const surf = surfaces.get(u.handle >>> 0);
        if (!surf) continue;
        device.queue.writeTexture(
          { texture: surf.tex, origin: [u.x, u.y, 0] },
          u.rgba,
          { bytesPerRow: u.w * 4 },
          [u.w, u.h],
        );
      }
    }

    const is3d = root3d.is3dFrame(frame);
    if (is3d || frame.explicitImages) {
      root3d.applyResources(frame);
    }

    /* 2. Upload Slug pool deltas and per-draw uniforms before opening render pass */
    const slug = frame.slug;
    if (slug) {
      const {
        cBuf: curvesBuf,
        bBuf: bandsBuf,
        sBuf: shapesBuf,
        clBuf: clipsBuf,
        iBuf: instancesBuf,
      } = fitSlug(device, slugBGL, rootSlug, slug);
      if (slug.curvesDelta && slug.curvesDelta.byteLength > 0) {
        device.queue.writeBuffer(
          curvesBuf,
          slug.curvesByteOff,
          slug.curvesDelta,
        );
      }
      if (slug.shapesDelta && slug.shapesDelta.byteLength > 0) {
        device.queue.writeBuffer(
          shapesBuf,
          slug.shapesByteOff,
          slug.shapesDelta,
        );
      }
      if (slug.bandsDirDelta && slug.bandsDirDelta.byteLength > 0) {
        device.queue.writeBuffer(
          bandsBuf,
          slug.bandsDirByteOff,
          slug.bandsDirDelta,
        );
      }
      if (slug.bandsPayDelta && slug.bandsPayDelta.byteLength > 0) {
        device.queue.writeBuffer(
          bandsBuf,
          slug.bandsPayByteOff,
          slug.bandsPayDelta,
        );
      }
      if (slug.drawDirty) {
        if (slug.clips && slug.clips.byteLength > 0) {
          device.queue.writeBuffer(clipsBuf, 0, slug.clips);
        }
        if (slug.instances && slug.instances.byteLength > 0) {
          device.queue.writeBuffer(instancesBuf, 0, slug.instances);
        }
      }
    }

    const drawOps = frame.drawOps;
    const composites = frame.composites || [];
    if (is3d || frame.clip?.length || (drawOps && drawOps.length > 0)) {
      canvas().forgetRaw();
      const { canvasW, canvasH, vpW, vpH, dpr } = canvas().viewport();
      const viewer = screen?.quality;
      const world = !!(
        is3d &&
        frame.camera &&
        frame.gpuWork &&
        frame.meshDraws?.length &&
        !frame.gpuQuery
      );
      viewer?.scene(world);
      const quality = world ? viewer : undefined;
      const extra = composites.length;
      rootBlit.reserve(extra + (quality ? 2 : 0));
      if (drawOps && drawOps.length > 0) {
        if (slug && slug.drawDirty && slug.batches.length > 0) {
          const batchCount = Math.min(MAX_DRAW_BATCHES, slug.batches.length);
          for (let bi = 0; bi < batchCount; bi++) {
            const bt = slug.batches[bi];
            let scaleX = dpr;
            let scaleY = dpr;
            if (bt.wMmX10 > 0 && bt.hMmX10 > 0) {
              scaleX = canvasW / (bt.wMmX10 * 0.1);
              scaleY = canvasH / (bt.hMmX10 * 0.1);
            }
            uniformF32[0] = canvasW;
            uniformF32[1] = canvasH;
            uniformF32[2] = scaleX;
            uniformF32[3] = scaleY;
            uniformU32[4] = slug.curveCount;
            uniformU32[5] = slug.bandWords;
            uniformU32[6] = slug.shapeCount;
            uniformU32[7] = slug.clipCount;
            uniformU32[8] = bt.firstInstance + bt.instanceCount;
            uniformU32[9] = bt.paperRgba8 >>> 0;
            uniformU32[10] = slug.fixedShapes;
            uniformU32[11] = 0;
            uniformU32[12] = bt.pens[0] >>> 0;
            uniformU32[13] = bt.pens[1] >>> 0;
            uniformU32[14] = bt.pens[2] >>> 0;
            uniformU32[15] = bt.pens[3] >>> 0;
            uniformU32[16] = bt.pens[4] >>> 0;
            uniformU32[17] = bt.pens[5] >>> 0;
            uniformU32[18] = bt.pens[6] >>> 0;
            uniformU32[19] = bt.pens[7] >>> 0;
            device.queue.writeBuffer(
              slugUniformBuf,
              bi * UNIFORM_STRIDE,
              uniformScratch,
            );
          }
        }

        const compCount = composites.length;
        for (let ci = 0; ci < compCount; ci++) {
          const c = composites[ci];
          const surf = (c.imported ? importedSurfaces : surfaces).get(
            c.handle >>> 0,
          );
          if (!surf) continue;
          const ndcX0 = (c.dstX / vpW) * 2 - 1;
          const ndcY0 = 1 - (c.dstY / vpH) * 2;
          const ndcX1 = ((c.dstX + c.dstW) / vpW) * 2 - 1;
          const ndcY1 = 1 - ((c.dstY + c.dstH) / vpH) * 2;
          const u0 = c.srcX / surf.w;
          const v0 = c.srcY / surf.h;
          const u1 = (c.srcX + c.srcW) / surf.w;
          const v1 = (c.srcY + c.srcH) / surf.h;
          const minU = (c.srcX + 0.5) / surf.w;
          const minV = (c.srcY + 0.5) / surf.h;
          const maxU = (c.srcX + c.srcW - 0.5) / surf.w;
          const maxV = (c.srcY + c.srcH - 0.5) / surf.h;
          writeBlitUniform(
            ci,
            ndcX0,
            ndcY0,
            ndcX1,
            ndcY1,
            u0,
            v0,
            u1,
            v1,
            minU,
            minV,
            maxU,
            maxV,
            c.filter,
            c.args,
          );
        }
      }

      const encoder = device.createCommandEncoder();
      const targetView = canvas().ctx.getCurrentTexture().createView();
      const submitted: Submitted[] = [];
      const queries = rootQueries(frame);
      const clipped =
        frame.clip?.length &&
        rootClip.encode(
          encoder,
          targetView,
          canvasW,
          canvasH,
          frame.clip,
          submitted,
          queries,
          opts.benchHandles,
        );
      if (is3d) {
        const [width, height] = quality?.size(canvasW, canvasH) ?? [
          canvasW,
          canvasH,
        ];
        const clock = quality?.sample();
        if (scaled && (scaled.w !== width || scaled.h !== height)) {
          scaled.tex.destroy();
          scaled = undefined;
        }
        if (width !== canvasW || height !== canvasH)
          scaled ??= makeRgbaPlane(width, height, 1, format);
        root3d.encodePass(
          encoder,
          scaled?.view ?? targetView,
          width,
          height,
          frame,
          opts.clearRgba8,
          opts.benchHandles,
          queries,
          clock?.querySet,
        );
        if (clock) submitted.push(clock.finish(encoder, canvasW, canvasH));
        if (scaled) place(encoder, targetView, scaled, extra, true);
      }
      queries?.finish(encoder, submitted);
      if (drawOps && drawOps.length > 0) {
        let clearColor = [0, 0, 0, 1];
        let shouldClear = !is3d && !clipped;
        if (
          drawOps[0].kind === DRAW_OP_SLUG &&
          slug &&
          slug.batches[drawOps[0].index] &&
          slug.batches[drawOps[0].index].clearToPaper
        ) {
          const firstPaper = slug.batches[drawOps[0].index].paperRgba8 >>> 0;
          clearColor = [
            (firstPaper & 255) / 255,
            ((firstPaper >>> 8) & 255) / 255,
            ((firstPaper >>> 16) & 255) / 255,
            ((firstPaper >>> 24) & 255) / 255,
          ];
          shouldClear = true;
        }

        const pass = encoder.beginRenderPass({
          colorAttachments: [
            {
              view: targetView,
              loadOp: shouldClear ? "clear" : "load",
              clearValue: clearColor,
              storeOp: "store",
            },
          ],
        });

        const compCount = composites.length;
        for (let i = 0; i < drawOps.length; i++) {
          const dop = drawOps[i];
          if (dop.kind === DRAW_OP_SLUG) {
            if (!slug) continue;
            const bi = dop.index;
            if (bi >= MAX_DRAW_BATCHES || bi >= slug.batches.length) continue;
            const bt = slug.batches[bi];
            if (bt.instanceCount === 0) continue;
            pass.setPipeline(slugPipeline);
            pass.setScissorRect(0, 0, canvasW, canvasH);
            pass.setBindGroup(0, rootSlug.bg, [bi * UNIFORM_STRIDE]);
            pass.draw(4, bt.instanceCount, 0, bt.firstInstance);
          } else if (dop.kind === DRAW_OP_SURFACE) {
            const ci = dop.index;
            if (ci >= compCount) continue;
            const c = composites[ci];
            const surf = (c.imported ? importedSurfaces : surfaces).get(
              c.handle >>> 0,
            );
            if (!surf) continue;
            const sx0 = clipEdge(c.clipX, canvasW, vpW);
            const sy0 = clipEdge(c.clipY, canvasH, vpH);
            const sx1 = clipEdge(c.clipX + c.clipW, canvasW, vpW);
            const sy1 = clipEdge(c.clipY + c.clipH, canvasH, vpH);
            if (sx1 > sx0 && sy1 > sy0) {
              pass.setPipeline(surface(rootPrograms, c.program || 0));
              pass.setScissorRect(sx0, sy0, sx1 - sx0, sy1 - sy0);
              pass.setBindGroup(0, rootBlit.group, [ci * UNIFORM_STRIDE]);
              pass.setBindGroup(
                1,
                c.filter === 1 ? surf.bgLinear : surf.bgNearest,
              );
              pass.setBindGroup(
                2,
                c.filter === 1 ? linearSamplerBG : nearestSamplerBG,
              );
              pass.draw(4);
              pass.setScissorRect(0, 0, canvasW, canvasH);
            }
          }
        }
        pass.end();
      }
      const core = quality?.core;
      const layout = core?.quality_layout(vpW, vpH);
      if (core && layout) {
        const [x, y, width, w, h, version] = new Uint32Array(
          core.memory.buffer,
          layout,
          6,
        );
        if (!panel || panel.w !== w || panel.h !== h) {
          panel?.tex.destroy();
          panel = makeRgbaPlane(w, h);
          revision = 0;
        }
        if (revision !== version) {
          const ptr = core.quality_pixels();
          device.queue.writeTexture(
            { texture: panel.tex },
            new Uint8Array(core.memory.buffer, ptr, w * h * 4),
            { bytesPerRow: w * 4 },
            [w, h],
          );
          revision = version;
        }
        place(
          encoder,
          targetView,
          panel,
          extra + 1,
          false,
          x / vpW,
          y / vpH,
          width / vpW,
          Math.max(1, Math.floor((width * h) / w)) / vpH,
        );
      }
      device.queue.submit([encoder.finish()]);
      for (const start of submitted) start(opts.onDownload ?? (() => {}));
    }

    if (
      !is3d &&
      !frame.explicitImages &&
      frame.rgbaUploads &&
      frame.rgbaUploads.length > 0
    ) {
      drawRgbaUpload(frame.rgbaUploads[frame.rgbaUploads.length - 1]);
    }
    if (
      !is3d &&
      !frame.explicitImages &&
      frame.indexedUploads &&
      frame.indexedUploads.length > 0
    ) {
      drawIndexedUpload(frame.indexedUploads[frame.indexedUploads.length - 1]);
    }

    /* 4. Destroy retired surface textures only after GPU submission */
    if (frame.surfaceDestroys && frame.surfaceDestroys.length > 0) {
      for (let i = 0; i < frame.surfaceDestroys.length; i++) {
        const h = frame.surfaceDestroys[i] >>> 0;
        const surf = surfaces.get(h);
        if (surf) {
          surf.tex.destroy();
          surfaces.delete(h);
        }
      }
    }
  }

  function createChildTarget(imports?: ReadonlyMap<number, Shared>) {
    let programs: Table = [{ surface: rgbaPipeline }];
    let fingerprint: Promise<Uint8Array> | undefined;
    let renderTarget: (Shared & { renderView: GPUTextureView }) | null = null;
    let rgbaPlane: Shared | null = null;
    let idxPlane: Indexed | null = null;
    let slugPool: Pool | null = null;
    let idxBufs: { uBuf: GPUBuffer; rBuf: GPUBuffer; g0: GPUBindGroup } | null =
      null;
    const childBlit = blitUniforms();
    let childPostPlane: ReturnType<typeof makeRgbaPlane> | null = null;
    const childSurfaces: Images = new Map();
    const childStaged: Images = new Map();
    const {
      clip: childClip,
      scene: child3d,
      queries: childQueries,
    } = createPasses(childSurfaces, () => programs);
    let activeSurface: Shared | null = null;

    function ensureRenderTarget(w: number, h: number) {
      const tw = Math.max(
        1,
        Math.min(device.limits.maxTextureDimension2D, w | 0),
      );
      const th = Math.max(
        1,
        Math.min(device.limits.maxTextureDimension2D, h | 0),
      );
      if (renderTarget && renderTarget.w === tw && renderTarget.h === th) {
        return renderTarget;
      }
      if (renderTarget) {
        try {
          renderTarget.tex.destroy();
        } catch {
          /* ignore */
        }
      }
      const tex = device.createTexture({
        size: [tw, th],
        format,
        viewFormats: [srgbFormat],
        usage:
          GPUTextureUsage.COPY_SRC |
          GPUTextureUsage.RENDER_ATTACHMENT |
          GPUTextureUsage.TEXTURE_BINDING |
          GPUTextureUsage.COPY_DST,
      });
      const renderView = tex.createView({ format });
      const bgNearest = device.createBindGroup({
        layout: rgbaBGL1,
        entries: [{ binding: 1, resource: tex.createView({ format }) }],
      });
      const bgLinear = device.createBindGroup({
        layout: rgbaBGL1,
        entries: [
          { binding: 1, resource: tex.createView({ format: srgbFormat }) },
        ],
      });
      renderTarget = {
        tex,
        view: renderView,
        renderView,
        bgNearest,
        bgLinear,
        w: tw,
        h: th,
      };
      return renderTarget;
    }

    function ensureRgbaPlane(w: number, h: number) {
      if (rgbaPlane && rgbaPlane.w === w && rgbaPlane.h === h) return rgbaPlane;
      if (rgbaPlane) {
        try {
          rgbaPlane.tex.destroy();
        } catch {
          /* ignore */
        }
      }
      const tex = device.createTexture({
        size: [w, h],
        format: "rgba8unorm",
        viewFormats: ["rgba8unorm-srgb"],
        usage:
          GPUTextureUsage.TEXTURE_BINDING |
          GPUTextureUsage.COPY_DST |
          GPUTextureUsage.COPY_SRC,
      });
      const bgNearest = device.createBindGroup({
        layout: rgbaBGL1,
        entries: [
          { binding: 1, resource: tex.createView({ format: "rgba8unorm" }) },
        ],
      });
      const bgLinear = device.createBindGroup({
        layout: rgbaBGL1,
        entries: [
          {
            binding: 1,
            resource: tex.createView({ format: "rgba8unorm-srgb" }),
          },
        ],
      });
      rgbaPlane = { tex, view: tex.createView(), bgNearest, bgLinear, w, h };
      return rgbaPlane;
    }

    function writeChildBlitUniform(
      slot: number,
      ndcX0: number,
      ndcY0: number,
      ndcX1: number,
      ndcY1: number,
      u0: number,
      v0: number,
      u1: number,
      v1: number,
      minU: number,
      minV: number,
      maxU: number,
      maxV: number,
      samplingMode: number,
      args?: Float32Array | null,
    ) {
      childBlit.reserve(1);
      blitF32[0] = ndcX0;
      blitF32[1] = ndcY0;
      blitF32[2] = ndcX1;
      blitF32[3] = ndcY1;
      blitF32[4] = u0;
      blitF32[5] = v0;
      blitF32[6] = u1;
      blitF32[7] = v1;
      blitF32[8] = minU;
      blitF32[9] = minV;
      blitF32[10] = maxU;
      blitF32[11] = maxV;
      blitU32[12] = samplingMode >>> 0;
      blitU32[13] = 0;
      blitU32[14] = 0;
      blitU32[15] = 0;
      if (args) blitF32.set(args, 12);
      device.queue.writeBuffer(
        childBlit.buffer!,
        slot * UNIFORM_STRIDE,
        blitScratch,
      );
    }

    function ensureSlugPool() {
      if (slugPool) return slugPool;
      const uBuf = device.createBuffer({
        size: MAX_DRAW_BATCHES * UNIFORM_STRIDE,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
      slugPool = { uBuf };
      return slugPool;
    }

    function ensureIdxBufs() {
      if (idxBufs) return idxBufs;
      const uBuf = device.createBuffer({
        size: 80,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
      const rBuf = device.createBuffer({
        size: 256 * 4,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      });
      const g0 = device.createBindGroup({
        layout: indexedPipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: uBuf } },
          { binding: 4, resource: { buffer: rBuf } },
        ],
      });
      idxBufs = { uBuf, rBuf, g0 };
      return idxBufs;
    }

    function clearChildStaged() {
      for (const s of childStaged.values()) {
        try {
          s.tex.destroy();
        } catch {
          /* ignore */
        }
      }
      childStaged.clear();
    }

    const childSurface = surfaceAllocator();
    function prepareSurfaces(creates: Surface[]) {
      clearChildStaged();
      if (!creates || creates.length === 0) return true;
      try {
        for (let i = 0; i < creates.length; i++) {
          const cr = creates[i];
          childStaged.set(cr.handle >>> 0, childSurface(cr));
        }
        return true;
      } catch {
        clearChildStaged();
        return false;
      }
    }

    function postFrame(rgbaBuf: ArrayBuffer) {
      if (!childPostPlane) {
        childPostPlane = makeRgbaPlane(320, 240);
      }
      device.queue.writeTexture(
        { texture: childPostPlane.tex },
        new Uint8Array(rgbaBuf),
        { bytesPerRow: 320 * 4 },
        [320, 240],
      );
      return blit(childPostPlane.bg, 320, 240);
    }
    function blit(
      source: GPUBindGroup,
      w: number,
      h: number,
      sampling = nearestSamplerBG,
    ) {
      const rt = ensureRenderTarget(w, h);
      blitInto(source, w, h, sampling, rt.renderView);
      activeSurface = rt;
      return rt;
    }
    function blitInto(
      source: GPUBindGroup,
      w: number,
      h: number,
      sampling: GPUBindGroup,
      destination: GPUTextureView,
    ) {
      writeChildBlitUniform(
        0,
        -1,
        1,
        1,
        -1,
        0,
        0,
        1,
        1,
        0.5 / w,
        0.5 / h,
        1 - 0.5 / w,
        1 - 0.5 / h,
        0,
      );
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginRenderPass({
        colorAttachments: [
          {
            view: destination,
            loadOp: "clear",
            clearValue: [0.106, 0.106, 0.106, 1],
            storeOp: "store",
          },
        ],
      });
      pass.setPipeline(rgbaPipeline);
      pass.setBindGroup(0, childBlit.group, [0]);
      pass.setBindGroup(1, source);
      pass.setBindGroup(2, sampling);
      pass.draw(4);
      pass.end();
      device.queue.submit([encoder.finish()]);
    }

    function renderFrame(
      frame: Frame,
      logW: number,
      logH: number,
      curDpr: number,
      opts: Options = {},
    ) {
      for (const [h, s] of childStaged.entries()) {
        const prev = childSurfaces.get(h);
        if (prev) prev.tex.destroy();
        childSurfaces.set(h, s);
      }
      childStaged.clear();

      if (frame.surfaceUploads && frame.surfaceUploads.length > 0) {
        for (let i = 0; i < frame.surfaceUploads.length; i++) {
          const u = frame.surfaceUploads[i];
          const surf = childSurfaces.get(u.handle >>> 0);
          if (!surf) continue;
          device.queue.writeTexture(
            { texture: surf.tex, origin: [u.x, u.y, 0] },
            u.rgba,
            { bytesPerRow: u.w * 4 },
            [u.w, u.h],
          );
        }
      }

      const is3d = child3d.is3dFrame(frame);
      if (is3d || frame.explicitImages) child3d.applyResources(frame);
      // Render the world first. Both 2D and 3D children use the same ordered
      // Slug and surface compositor for the remainder of the frame.
      if (
        !is3d &&
        !frame.explicitImages &&
        frame.rgbaUploads &&
        frame.rgbaUploads.length > 0
      ) {
        const up = frame.rgbaUploads[frame.rgbaUploads.length - 1];
        const plane = ensureRgbaPlane(up.w, up.h);
        device.queue.writeTexture(
          { texture: plane.tex },
          up.rgba,
          { bytesPerRow: up.w * 4 },
          [up.w, up.h],
        );
        activeSurface = plane;
      } else if (
        !is3d &&
        !frame.explicitImages &&
        frame.indexedUploads &&
        frame.indexedUploads.length > 0
      ) {
        const up = frame.indexedUploads[frame.indexedUploads.length - 1];
        const ib = ensureIdxBufs();
        if (!idxPlane || idxPlane.w !== up.w || idxPlane.h !== up.h) {
          if (idxPlane) idxPlane.tex.destroy();
          const tex = device.createTexture({
            size: [up.w, up.h],
            format: "r8uint",
            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
          });
          const bg = device.createBindGroup({
            layout: indexedPipeline.getBindGroupLayout(1),
            entries: [{ binding: 0, resource: tex.createView() }],
          });
          idxPlane = { tex, bg, w: up.w, h: up.h };
        }
        if (up.palette && up.palette.byteLength === 768) {
          for (let i = 0; i < 256; i++) {
            const r = up.palette[i * 3];
            const g = up.palette[i * 3 + 1];
            const b = up.palette[i * 3 + 2];
            ramdacScratch[i] = (0xff000000 | (b << 16) | (g << 8) | r) >>> 0;
          }
          device.queue.writeBuffer(ib.rBuf, 0, ramdacScratch);
        }
        idxUniformScratch[16] = up.w;
        idxUniformScratch[17] = up.h;
        device.queue.writeBuffer(ib.uBuf, 0, idxUniformScratch);
        device.queue.writeTexture(
          { texture: idxPlane.tex },
          up.indices,
          { bytesPerRow: up.w },
          [up.w, up.h],
        );
        const rt = ensureRenderTarget(up.w, up.h);
        const encoder = device.createCommandEncoder();
        const pass = encoder.beginRenderPass({
          colorAttachments: [
            {
              view: rt.renderView,
              loadOp: "clear",
              clearValue: [0.106, 0.106, 0.106, 1],
              storeOp: "store",
            },
          ],
        });
        pass.setPipeline(indexedPipeline);
        pass.setBindGroup(0, ib.g0);
        pass.setBindGroup(1, idxPlane.bg);
        pass.draw(3);
        pass.end();
        device.queue.submit([encoder.finish()]);
        activeSurface = rt;
      } else if (
        is3d ||
        frame.clip?.length ||
        (frame.drawOps && frame.drawOps.length > 0)
      ) {
        const drawOps = frame.drawOps || [];
        const minimum = is3d ? 64 : 1;
        const effDpr = curDpr || 1;
        const rawW = Math.max(minimum, logW * effDpr);
        const rawH = Math.max(minimum, logH * effDpr);
        const fitScale = Math.min(
          1,
          device.limits.maxTextureDimension2D / Math.max(rawW, rawH),
        );
        const physW = Math.max(minimum, Math.round(rawW * fitScale));
        const physH = Math.max(minimum, Math.round(rawH * fitScale));
        const effScale = effDpr * fitScale;
        const rt = ensureRenderTarget(physW, physH);
        const slug = frame.slug;
        const pool = slug
          ? fitSlug(device, slugBGL, ensureSlugPool(), slug)
          : null;
        if (slug && pool) {
          if (slug.curvesDelta && slug.curvesDelta.byteLength > 0) {
            device.queue.writeBuffer(
              pool.cBuf,
              slug.curvesByteOff,
              slug.curvesDelta,
            );
          }
          if (slug.shapesDelta && slug.shapesDelta.byteLength > 0) {
            device.queue.writeBuffer(
              pool.sBuf,
              slug.shapesByteOff,
              slug.shapesDelta,
            );
          }
          if (slug.bandsDirDelta && slug.bandsDirDelta.byteLength > 0) {
            device.queue.writeBuffer(
              pool.bBuf,
              slug.bandsDirByteOff,
              slug.bandsDirDelta,
            );
          }
          if (slug.bandsPayDelta && slug.bandsPayDelta.byteLength > 0) {
            device.queue.writeBuffer(
              pool.bBuf,
              slug.bandsPayByteOff,
              slug.bandsPayDelta,
            );
          }
          if (slug.drawDirty) {
            if (slug.clips && slug.clips.byteLength > 0) {
              device.queue.writeBuffer(pool.clBuf, 0, slug.clips);
            }
            if (slug.instances && slug.instances.byteLength > 0) {
              device.queue.writeBuffer(pool.iBuf, 0, slug.instances);
            }
          }
          if (slug.drawDirty && slug.batches.length > 0) {
            const batchCount = Math.min(MAX_DRAW_BATCHES, slug.batches.length);
            for (let bi = 0; bi < batchCount; bi++) {
              const bt = slug.batches[bi];
              let sx = effScale;
              let sy = effScale;
              if (bt.wMmX10 > 0 && bt.hMmX10 > 0) {
                sx = physW / (bt.wMmX10 * 0.1);
                sy = physH / (bt.hMmX10 * 0.1);
              }
              uniformF32[0] = physW;
              uniformF32[1] = physH;
              uniformF32[2] = sx;
              uniformF32[3] = sy;
              uniformU32[4] = slug.curveCount;
              uniformU32[5] = slug.bandWords;
              uniformU32[6] = slug.shapeCount;
              uniformU32[7] = slug.clipCount;
              uniformU32[8] = bt.firstInstance + bt.instanceCount;
              uniformU32[9] = bt.paperRgba8 >>> 0;
              uniformU32[10] = slug.fixedShapes;
              uniformU32[11] = 0;
              for (let p = 0; p < 8; p++) uniformU32[12 + p] = bt.pens[p] >>> 0;
              device.queue.writeBuffer(
                pool.uBuf,
                bi * UNIFORM_STRIDE,
                uniformScratch,
              );
            }
          }
        }
        const composites = frame.composites || [];
        const compCount = composites.length;
        childBlit.reserve(compCount);
        for (let ci = 0; ci < compCount; ci++) {
          const c = composites[ci];
          const surf = (c.imported ? imports : childSurfaces)?.get(
            c.handle >>> 0,
          );
          if (!surf) continue;
          writeChildBlitUniform(
            ci,
            (c.dstX / logW) * 2 - 1,
            1 - (c.dstY / logH) * 2,
            ((c.dstX + c.dstW) / logW) * 2 - 1,
            1 - ((c.dstY + c.dstH) / logH) * 2,
            c.srcX / surf.w,
            c.srcY / surf.h,
            (c.srcX + c.srcW) / surf.w,
            (c.srcY + c.srcH) / surf.h,
            (c.srcX + 0.5) / surf.w,
            (c.srcY + 0.5) / surf.h,
            (c.srcX + c.srcW - 0.5) / surf.w,
            (c.srcY + c.srcH - 0.5) / surf.h,
            c.filter,
            c.args,
          );
        }
        let clearColor = [0.094, 0.102, 0.118, 1];
        const firstClear =
          drawOps[0]?.kind === DRAW_OP_SLUG &&
          slug &&
          slug.batches[drawOps[0].index] &&
          slug.batches[drawOps[0].index].clearToPaper;
        if (firstClear) {
          const fp = slug.batches[drawOps[0].index].paperRgba8 >>> 0;
          clearColor = [
            (fp & 255) / 255,
            ((fp >>> 8) & 255) / 255,
            ((fp >>> 16) & 255) / 255,
            ((fp >>> 24) & 255) / 255,
          ];
        }
        const encoder = device.createCommandEncoder();
        const submitted: Submitted[] = [];
        const queries = childQueries(frame);
        const clipped =
          frame.clip?.length &&
          childClip.encode(
            encoder,
            rt.renderView,
            physW,
            physH,
            frame.clip,
            submitted,
            queries,
            opts.benchHandles,
          );
        if (is3d) {
          child3d.encodePass(
            encoder,
            rt.renderView,
            physW,
            physH,
            frame,
            opts.clearRgba8,
            opts.benchHandles,
            queries,
          );
        }
        queries?.finish(encoder, submitted);
        if (drawOps.length || (!frame.clip?.length && !is3d)) {
          const pass = encoder.beginRenderPass({
            colorAttachments: [
              {
                view: rt.renderView,
                loadOp: (is3d || clipped) && !firstClear ? "load" : "clear",
                clearValue: clearColor,
                storeOp: "store",
              },
            ],
          });
          for (let i = 0; i < drawOps.length; i++) {
            const dop = drawOps[i];
            if (dop.kind === DRAW_OP_SLUG && slug && pool) {
              const bi = dop.index;
              if (bi >= MAX_DRAW_BATCHES || bi >= slug.batches.length) continue;
              const bt = slug.batches[bi];
              if (bt.instanceCount === 0) continue;
              pass.setPipeline(slugPipeline);
              pass.setScissorRect(0, 0, physW, physH);
              pass.setBindGroup(0, pool.bg, [bi * UNIFORM_STRIDE]);
              pass.draw(4, bt.instanceCount, 0, bt.firstInstance);
            } else if (dop.kind === DRAW_OP_SURFACE) {
              const ci = dop.index;
              if (ci >= composites.length) continue;
              const c = composites[ci];
              const surf = (c.imported ? imports : childSurfaces)?.get(
                c.handle >>> 0,
              );
              if (!surf) continue;
              const sx0 = clipEdge(c.clipX, physW, logW);
              const sy0 = clipEdge(c.clipY, physH, logH);
              const sx1 = clipEdge(c.clipX + c.clipW, physW, logW);
              const sy1 = clipEdge(c.clipY + c.clipH, physH, logH);
              if (sx1 > sx0 && sy1 > sy0) {
                pass.setPipeline(surface(programs, c.program || 0));
                pass.setScissorRect(sx0, sy0, sx1 - sx0, sy1 - sy0);
                pass.setBindGroup(0, childBlit.group, [ci * UNIFORM_STRIDE]);
                pass.setBindGroup(
                  1,
                  c.filter === 1 ? surf.bgLinear : surf.bgNearest,
                );
                pass.setBindGroup(
                  2,
                  c.filter === 1 ? linearSamplerBG : nearestSamplerBG,
                );
                pass.draw(4);
                pass.setScissorRect(0, 0, physW, physH);
              }
            }
          }
          pass.end();
        }
        device.queue.submit([encoder.finish()]);
        for (const start of submitted) start(opts.onDownload ?? (() => {}));
        activeSurface = rt;
      }

      if (frame.surfaceDestroys && frame.surfaceDestroys.length > 0) {
        for (let i = 0; i < frame.surfaceDestroys.length; i++) {
          const h = frame.surfaceDestroys[i] >>> 0;
          const surf = childSurfaces.get(h);
          if (surf) {
            surf.tex.destroy();
            childSurfaces.delete(h);
          }
        }
      }
      if (activeSurface && opts.publishPayload) {
        const image = childSurfaces.get(opts.publishPayload);
        const tex = image?.tex;
        activeSurface.payloadView =
          tex?.format === "rgba8unorm" &&
          tex.dimension === "2d" &&
          tex.depthOrArrayLayers === 1 &&
          tex.sampleCount === 1 &&
          image
            ? image.view
            : undefined;
      }
      return activeSurface;
    }

    function destroy() {
      childClip.destroy();
      child3d.destroy();
      clearChildStaged();
      for (const obj of [renderTarget, rgbaPlane, idxPlane, childPostPlane]) {
        if (obj && obj.tex) {
          try {
            obj.tex.destroy();
          } catch {
            /* ignore */
          }
        }
      }
      if (slugPool) {
        releaseFixed(device, slugPool.fixed);
        for (const b of [
          slugPool.uBuf,
          slugPool.cBuf,
          slugPool.bBuf,
          slugPool.sBuf,
          slugPool.clBuf,
          slugPool.iBuf,
        ]) {
          try {
            b?.destroy();
          } catch {
            /* ignore */
          }
        }
      }
      if (idxBufs) {
        try {
          idxBufs.uBuf.destroy();
          idxBufs.rBuf.destroy();
        } catch {
          /* ignore */
        }
      }
      childBlit.destroy();
      renderTarget = null;
      rgbaPlane = null;
      idxPlane = null;
      childPostPlane = null;
      slugPool = null;
      idxBufs = null;
      activeSurface = null;
    }

    return {
      prepare: prepareSurfaces,
      drawPost: postFrame,
      drawFrame: renderFrame,
      async installPrograms(sources: Program[]) {
        programs = await compilePrograms(sources, programs);
        fingerprint = undefined;
      },
      // Fingerprint the admitted programs, including any live Bento edits.
      shaderKey() {
        return (fingerprint ??= crypto.subtle
          .digest(
            "SHA-256",
            new TextEncoder().encode(JSON.stringify(programs.key)),
          )
          .then((hash) => new Uint8Array(hash)));
      },
      programSources: () => programs.key,
      getSurface: () => activeSurface,
      blit,
      blitInto,
      roomImage(id: number): Sample | undefined {
        const image = childSurfaces.get(id);
        if (image?.tex.format === "rgba8unorm") return { view: image.view };
      },
      destroy,
    };
  }

  function mediaPreview(w: number, h: number, panes = importedSurfaces) {
    const pitch = Math.ceil((w * 4) / 256) * 256;
    if (
      !Number.isSafeInteger(w) ||
      !Number.isSafeInteger(h) ||
      Math.min(w, h) <= 0 ||
      Math.max(w, h) > device.limits.maxTextureDimension2D ||
      pitch * h > device.limits.maxBufferSize
    )
      throw Error("Unsupported room image size");
    let target: ReturnType<typeof createChildTarget> | undefined;
    let incoming: ReturnType<typeof makeRgbaPlane> | undefined;
    const receive = () => (incoming ??= makeRgbaPlane(w, h));
    const pool: GPUBuffer[] = [];
    let gpuSurface: GPUCanvasContext | undefined;
    return {
      get sample() {
        return receive();
      },
      // WebCodecs consumes a canvas or a VideoFrame, never a bare GPUTexture.
      // Render directly to the canvas. The browser chooses the codec transfer.
      capture(handle: number, timestamp: number) {
        const pane = panes.get(handle);
        if (!pane) return;
        if (!gpuSurface) {
          const offscreenCanvas = new OffscreenCanvas(w, h);
          const ctx = offscreenCanvas.getContext("webgpu");
          if (!ctx) throw Error("No WebGPU media canvas");
          ctx.configure({
            device,
            format,
            alphaMode: "opaque",
            usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
          });
          gpuSurface = ctx;
        }
        (target ??= createChildTarget()).blitInto(
          pane.bgNearest,
          w,
          h,
          linearSamplerBG,
          gpuSurface.getCurrentTexture().createView(),
        );
        return new VideoFrame(gpuSurface.canvas, {
          timestamp,
          alpha: "discard",
        });
      },
      upload(frame: VideoFrame) {
        device.queue.copyExternalImageToTexture(
          { source: frame },
          { texture: receive().tex },
          [w, h],
        );
      },
      write(bytes: ArrayBuffer) {
        device.queue.writeTexture(
          { texture: receive().tex },
          bytes,
          { bytesPerRow: w * 4 },
          [w, h],
        );
      },
      async read(handle: number, timestamp?: number) {
        const pane = panes.get(handle);
        if (!pane) return;
        // Reuse one padded staging buffer per in-flight credit. The caller
        // bounds concurrency, including frames waiting for codec output.
        let buffer = pool.find((b) => b.mapState === "unmapped");
        if (!buffer) {
          buffer = device.createBuffer({
            size: pitch * h,
            usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
          });
          pool.push(buffer);
        }
        const tex = (target ??= createChildTarget()).blit(
          pane.bgNearest,
          w,
          h,
          linearSamplerBG,
        ).tex;
        const encoder = device.createCommandEncoder();
        encoder.copyTextureToBuffer(
          { texture: tex },
          { buffer, bytesPerRow: pitch },
          [w, h],
        );
        device.queue.submit([encoder.finish()]);
        await buffer.mapAsync(GPUMapMode.READ);
        const rows = new Uint8Array(buffer.getMappedRange());
        if (timestamp !== undefined) {
          try {
            return new VideoFrame(rows, {
              format: format === "bgra8unorm" ? "BGRA" : "RGBA",
              codedWidth: w,
              codedHeight: h,
              timestamp,
              layout: [{ offset: 0, stride: pitch }],
            });
          } finally {
            buffer.unmap();
          }
        }
        const rgba = new Uint8Array(w * h * 4);
        for (let y = 0; y < h; y++)
          rgba.set(rows.subarray(y * pitch, y * pitch + w * 4), y * w * 4);
        buffer.unmap();
        if (format === "bgra8unorm")
          for (let i = 0; i < rgba.length; i += 4) {
            const b = rgba[i];
            rgba[i] = rgba[i + 2];
            rgba[i + 2] = b;
          }
        return rgba;
      },
      destroy() {
        target?.destroy();
        incoming?.tex.destroy();
        gpuSurface?.unconfigure();
        for (const buffer of pool) buffer.destroy();
      },
    };
  }

  return {
    prepare,
    drawPost,
    drawFrame,
    createChildTarget,
    mediaPreview,
    createCompositorTarget: (imports = importedSurfaces) =>
      createChildTarget(imports),
    async installPrograms(sources: Program[]) {
      rootPrograms = await compilePrograms(sources, rootPrograms);
    },
    bindImportedSurface(handle: number, surf: Shared | null) {
      if (surf) importedSurfaces.set(handle >>> 0, surf);
      else importedSurfaces.delete(handle >>> 0);
    },
    unbindImportedSurface(handle: number) {
      importedSurfaces.delete(handle >>> 0);
    },
  };
}
