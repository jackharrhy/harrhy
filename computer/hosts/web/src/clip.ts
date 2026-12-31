import {
  FE_CMD_TEX_UPLOAD_RGBA8,
  FE_CMD_GPU_IMAGE,
  FE_CMD_GPU_BUFFER,
  FE_CMD_DRAW_DYNAMIC_TRIS,
  FE_CMD_GPU_TARGET,
  FE_CMD_GPU_RUN,
  FE_CMD_GPU_COPY,
} from "./abi.ts";
import type {
  Bytes,
  Frame,
  MeshDraw,
  Run,
  Submitted,
  View,
} from "./protocol.ts";
import type {
  Buffers,
  Color,
  Destination,
  Handles,
  Images,
  Plane,
} from "./programs.ts";
import type { Queries } from "./queries.ts";

type Allocate = (
  w: number,
  h: number,
  levels: number,
  format: GPUTextureFormat,
) => Plane;
type Dispatch = (
  encoder: GPUCommandEncoder,
  images: Images,
  run: Run,
  out: Destination,
  queries: Queries,
) => void;
type Encode = (
  encoder: GPUCommandEncoder,
  w: number,
  h: number,
  draws: MeshDraw[],
  color: Color,
  depth: GPUTextureFormat,
  descriptor: GPURenderPassDescriptor,
  queries: Queries,
  frame: Frame | undefined,
  handles?: Handles,
) => void;
type Binding = { a: Plane; b: Plane; group: GPUBindGroup };
import { compare, depthFormats, viewDimensions } from "./programs.ts";

// Restore defaults on the first unrestricted draw. Skip a stale viewport on resize.
export function applyView(
  pass: GPURenderPassEncoder,
  width: number,
  height: number,
  view: View | null | undefined,
) {
  const [x, y, w, h] = view?.viewport ?? [0, 0, width, height];
  const [a, b, s, t] = view?.scissor ?? [0, 0, width, height];
  if (x + w > width || y + h > height || a >= width || b >= height)
    return false;
  pass.setViewport(x, y, w, h, view?.lo ?? 0, view?.hi ?? 1);
  pass.setScissorRect(a, b, Math.min(s, width - a), Math.min(t, height - b));
  return true;
}

// FE sampler code. The device shares descriptors across every surface.
export function samplerTable(device: GPUDevice) {
  const cache = Array<GPUSampler | undefined>();
  const modes: GPUAddressMode[] = ["clamp-to-edge", "repeat", "mirror-repeat"];
  return (code: number) =>
    (cache[code] ??= device.createSampler({
      ...(code >= 768
        ? {
            compare: compare[code & 7],
            minFilter: code & 8 ? "linear" : "nearest",
            magFilter: code & 8 ? "linear" : "nearest",
          }
        : {
            minFilter: code & 1 ? "linear" : "nearest",
            magFilter: code & 2 ? "linear" : "nearest",
            mipmapFilter: code & 4 ? "linear" : "nearest",
            maxAnisotropy: code & 8 ? 4 : 1,
            addressModeW: modes[code >>> 8],
          }),
      addressModeU: modes[(code >>> 4) & 3],
      addressModeV: modes[(code >>> 6) & 3],
    }));
}

export function imageUsage(format: GPUTextureFormat) {
  const usage =
    GPUTextureUsage.TEXTURE_BINDING |
    GPUTextureUsage.COPY_DST |
    GPUTextureUsage.COPY_SRC;
  if (format.startsWith("bc") || format.startsWith("astc-")) return usage;
  const storage =
    format === "rgba8unorm" ||
    format === "rgba16float" ||
    format === "rgba32float";
  return (
    usage |
    GPUTextureUsage.RENDER_ATTACHMENT |
    (storage ? GPUTextureUsage.STORAGE_BINDING : 0)
  );
}
const depthFormat = (layout: number) =>
  ((layout >>> 14) & 3) === 2 ? "depth16unorm" : "depth32float";

function level(img: Plane, index: number) {
  if (img.tex.mipLevelCount === 1) return img.view;
  img.levels ??= [];
  return (img.levels[index] ??= img.tex.createView({
    baseMipLevel: index,
    mipLevelCount: 1,
  }));
}
function sliceView(img: Plane, shape: number, mip: number, usage: number) {
  if (shape >>> 30 === 3) return level(img, mip);
  return img.tex.createView({
    dimension: "2d",
    baseMipLevel: mip,
    mipLevelCount: 1,
    baseArrayLayer: shape & 65535,
    arrayLayerCount: 1,
    usage,
  });
}

// FE clip stream. Pipelines are shared by the device. Every surface owns its
// images, vertex buffer and depth attachment for exactly the life of its lease.
export function clipDevice(
  device: GPUDevice,
  format: GPUTextureFormat,
  code: string,
  sampler = samplerTable(device),
) {
  const module = device.createShaderModule({ code });
  let copyRows: GPUComputePipeline;
  const samplers = [0x53, 0x50, 3, 0].map(sampler);

  const pipelines = new Map<number, GPURenderPipeline>();
  const factors: (GPUBlendFactor[] | null)[] = [
    null,
    ["src-alpha", "one-minus-src-alpha"],
    ["one", "one"],
    ["dst", "zero"],
    ["src-alpha", "one"],
  ];
  const formats: GPUTextureFormat[] = [
    "rgba8unorm",
    "rgba16float",
    "r8unorm",
    "rg8unorm",
    "r16float",
    "rg16float",
    "rgba8unorm-srgb",
    "rgb10a2unorm",
    "rgba32float",
    "bc1-rgba-unorm",
    "bc2-rgba-unorm",
    "bc3-rgba-unorm",
    "bc4-r-unorm",
    "bc5-rg-unorm",
    "bc6h-rgb-float",
    "bc6h-rgb-ufloat",
    "bc7-rgba-unorm",
    "bc1-rgba-unorm-srgb",
    "bc2-rgba-unorm-srgb",
    "bc3-rgba-unorm-srgb",
    "bc7-rgba-unorm-srgb",
    "astc-4x4-unorm",
    "astc-5x4-unorm",
    "astc-5x5-unorm",
    "astc-6x5-unorm",
    "astc-6x6-unorm",
    "astc-8x5-unorm",
    "astc-8x6-unorm",
    "astc-8x8-unorm",
    "astc-10x5-unorm",
    "astc-10x6-unorm",
    "astc-10x8-unorm",
    "astc-10x10-unorm",
    "astc-12x10-unorm",
    "astc-12x12-unorm",
  ];

  function pipeline(
    flags: number,
    offscreen: boolean,
    layout: number,
    depth: boolean,
    volume: boolean,
  ) {
    const alpha = offscreen || !!(flags & 0x4000);
    const state =
      (alpha ? 0x40000000 : 0) |
      (volume ? 0x20000000 : 0) |
      (flags & 255) |
      (offscreen ? 256 : 0) |
      (layout << 10) |
      (depth ? 512 : 0);
    if (pipelines.has(state)) return pipelines.get(state)!;
    const factorsForDraw = factors[(state >>> 5) & 7];
    const blend: GPUBlendState | undefined = factorsForDraw
      ? {
          color: { srcFactor: factorsForDraw[0], dstFactor: factorsForDraw[1] },
          alpha: {
            srcFactor:
              factorsForDraw[0] === "src-alpha" ? "one" : factorsForDraw[0],
            dstFactor: factorsForDraw[1],
          },
        }
      : undefined;
    const p = device.createRenderPipeline({
      label: "FE clip triangles",
      layout: "auto",
      vertex: {
        module,
        entryPoint: "vertex",
        buffers: [
          {
            arrayStride: 36,
            attributes: [
              { shaderLocation: 0, offset: 0, format: "float32x4" },
              { shaderLocation: 1, offset: 16, format: "float32x4" },
              { shaderLocation: 2, offset: 32, format: "unorm8x4" },
            ],
          },
        ],
      },
      fragment: {
        module,
        entryPoint: volume ? "volume_fragment" : "fragment",
        targets: [
          {
            format: offscreen ? formats[layout & 255] : format,
            blend,
            writeMask: alpha ? 15 : 7,
          },
        ],
      },
      multisample: { count: (layout >>> 8) & 63 || 1 },
      depthStencil: depth
        ? {
            format: depthFormat(layout),
            depthWriteEnabled: !!(state & 4),
            depthCompare: (
              ["always", "less-equal", "greater-equal", "equal"] as const
            )[state & 3],
          }
        : undefined,
      primitive: {
        cullMode: state & 8 ? "back" : state & 16 ? "front" : "none",
      },
    });
    pipelines.set(state, p);
    return p;
  }

  return function createStream(
    images: Images = new Map(),
    create?: Allocate,
    dispatch?: Dispatch,
    buffers: Buffers = new Map(),
    encodeMeshes?: Encode,
  ) {
    function allocate(
      w: number,
      h: number,
      textureFormat: GPUTextureFormat = "rgba8unorm",
      mipLevelCount = 1,
      shape = 0,
    ) {
      if (!shape && create) return create(w, h, mipLevelCount, textureFormat);
      const layers = (shape >>> 16) & 16383;
      const tex = device.createTexture({
        size: [w, h, layers || 1],
        dimension: shape >>> 30 === 3 ? "3d" : "2d",
        format: textureFormat,
        mipLevelCount,
        usage: imageUsage(textureFormat),
      });
      const kind = shape >>> 30;
      const dimension = viewDimensions[kind === 2 && layers > 6 ? 4 : kind];
      const view = tex.createView({
        dimension,
        usage: layers && kind !== 3 ? GPUTextureUsage.TEXTURE_BINDING : 0,
      });
      return { tex, view, w, h };
    }
    const depths = new Map<number, GPUTexture>();
    let vertices: GPUBuffer, staging: Bytes | undefined;
    // Cache only bindings used by the last submission. A texture replacement
    // invalidates views even if the cart reused the same numeric ID.
    let bindings = new Map<string, Binding>();
    function upload([id, w, rows, region]: number[], bytes: Bytes) {
      const h = region >>> 16;
      const y = region & 65535;
      let img = images.get(id);
      if (
        img &&
        (region === 0xffffffff || img.tex.width !== w || img.tex.height !== h)
      ) {
        bindings.clear();
        img.msaa?.destroy();
        img.depth?.destroy();
        img.tex.destroy();
        images.delete(id);
        img = undefined;
      }
      if (region === 0xffffffff) return;
      if (!img) images.set(id, (img = allocate(w, h)));
      device.queue.writeTexture(
        { texture: img.tex, origin: [0, y] },
        bytes,
        { bytesPerRow: w * 4 },
        [w, rows],
      );
    }
    const copyImage = (
      id: number,
      pos: number,
      mipLevel: number,
      z: number,
    ): GPUTexelCopyTextureInfo => ({
      texture: images.get(id)!.tex,
      mipLevel,
      origin: [pos & 65535, pos >>> 16, z],
    });

    function transfer(
      encoder: GPUCommandEncoder,
      [
        src,
        dst,
        from,
        to,
        width,
        height,
        srcLevel = 0,
        dstLevel = 0,
        srcZ = 0,
        dstZ = 0,
        depth = 1,
        pixels = 0,
        rowsPerImage = 0,
      ]: number[],
      row: number,
      blockRows: number,
      ticket: number,
      submitted: Submitted[],
    ) {
      const a = buffers.get(src)!,
        b = buffers.get(dst)!;

      const bytesPerRow = pixels
        ? (pixels * row) / width
        : Math.ceil(row / 256) * 256;
      const extent = [width, height, depth];
      rowsPerImage = rowsPerImage
        ? (rowsPerImage * blockRows) / height
        : blockRows;
      if (!dst) {
        const tag = to;
        if (!src) {
          submitted.push(async (send) => {
            const bytes = await device.queue.onSubmittedWorkDone().then(
              () => new Uint8Array(),
              () => null,
            );
            send({ ticket, tag, bytes });
          });
          return;
        }
        const rows = blockRows * depth;
        const pitch = rows === 1 ? Math.ceil(row / 4) * 4 : bytesPerRow;
        const buffer = device.createBuffer({
          size: pitch * rows,
          usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
        });
        if (a) encoder.copyBufferToBuffer(a, from, buffer, 0, row);
        else
          encoder.copyTextureToBuffer(
            copyImage(src, from, srcLevel, srcZ),
            { buffer, bytesPerRow, rowsPerImage },
            extent,
          );
        submitted.push(async (send) => {
          let bytes = null;
          try {
            await buffer.mapAsync(GPUMapMode.READ);
            const mapped = new Uint8Array(buffer.getMappedRange());
            bytes = new Uint8Array(row * rows);
            for (let y = 0; y < rows; ++y)
              bytes.set(mapped.subarray(y * pitch, y * pitch + row), y * row);
          } catch {
            bytes = null;
          } finally {
            buffer.destroy();
          }
          send({ ticket, tag, bytes });
        });
        return;
      }
      if (a && b) {
        encoder.copyBufferToBuffer(a, from, b, to, width * 4);
      } else if (!a && !b) {
        encoder.copyTextureToTexture(
          copyImage(src, from, srcLevel, srcZ),
          copyImage(dst, to, dstLevel, dstZ),
          extent,
        );
      } else {
        const tex = a
          ? copyImage(dst, to, dstLevel, dstZ)
          : copyImage(src, from, srcLevel, srcZ);
        const buffer = a || b!,
          offset = a ? from : to;
        const copy = (layout: GPUTexelCopyBufferInfo, size: GPUExtent3D) => {
          if (a) encoder.copyBufferToTexture(layout, tex, size);
          else encoder.copyTextureToBuffer(tex, layout, size);
        };
        // Preserve caller bytes between rows and layers, even with a legal GPU pitch.
        const gaps =
          b &&
          ((blockRows > 1 && bytesPerRow !== row) ||
            (depth > 1 && (rowsPerImage !== blockRows || bytesPerRow !== row)));
        if (!gaps && bytesPerRow % 256 === 0 && offset % 4 === 0)
          return copy({ buffer, offset, bytesPerRow, rowsPerImage }, extent);
        copyRows ??= device.createComputePipeline({
          layout: "auto",
          compute: { module, entryPoint: "copy_rows" },
        });
        const pitch = Math.ceil(row / 256) * 256;
        const aligned = device.createBuffer({
          size: pitch * blockRows * depth,
          usage:
            GPUBufferUsage.STORAGE |
            GPUBufferUsage.COPY_DST |
            GPUBufferUsage.COPY_SRC,
        });
        const layout = {
          buffer: aligned,
          bytesPerRow: pitch,
          rowsPerImage: blockRows,
        };
        const params = device.createBuffer({
          size: 32,
          usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.UNIFORM,
        });
        const user = [offset, bytesPerRow, rowsPerImage, row],
          gpu = [0, pitch, blockRows, row];
        device.queue.writeBuffer(
          params,
          0,
          new Uint32Array(a ? user.concat(gpu) : gpu.concat(user)),
        );
        const group = device.createBindGroup({
          layout: copyRows.getBindGroupLayout(0),
          entries: [params, a || aligned, b || aligned].map((buf, i) => ({
            binding: 4 + i,
            resource: { buffer: buf },
          })),
        });
        if (b) copy(layout, extent);
        const pass = encoder.beginComputePass();
        pass.setPipeline(copyRows);
        pass.setBindGroup(0, group);
        pass.dispatchWorkgroups(Math.ceil(row / 256), blockRows, depth);
        pass.end();
        if (a) copy(layout, extent);
      }
    }
    function encode(
      encoder: GPUCommandEncoder,
      target: GPUTextureView,
      w: number,
      h: number,
      commands: Frame["clip"],
      submitted: Submitted[],
      queries: Queries,
      benchHandles: Handles | undefined,
    ) {
      let size = 0;
      for (const c of commands) {
        if (c.op === FE_CMD_TEX_UPLOAD_RGBA8) upload(c.words, c.bytes);
        else if (c.op === FE_CMD_GPU_IMAGE) {
          const [
            id,
            textureWidth,
            textureHeight,
            textureFormat,
            levels,
            layers,
          ] = c.words;
          const shape = layers ? (1 << 30) | (layers << 16) : 0;
          images.set(
            id,
            allocate(
              textureWidth,
              textureHeight,
              formats[textureFormat],
              levels,
              shape,
            ),
          );
        } else if (c.op === FE_CMD_GPU_BUFFER) {
          const [id, capacity, offset] = c.words;
          if (!capacity) {
            buffers.get(id)!.destroy();
            buffers.delete(id);
            continue;
          }
          if (!buffers.has(id))
            buffers.set(
              id,
              device.createBuffer({
                size: capacity,
                usage:
                  GPUBufferUsage.STORAGE |
                  GPUBufferUsage.INDEX |
                  GPUBufferUsage.COPY_DST |
                  GPUBufferUsage.COPY_SRC,
              }),
            );
          if (c.bytes.length)
            device.queue.writeBuffer(buffers.get(id)!, offset, c.bytes);
        } else if (c.op === FE_CMD_DRAW_DYNAMIC_TRIS)
          size += c.bytes.byteLength;
      }
      if (
        !size &&
        !commands.some(
          (c) =>
            c.op === FE_CMD_GPU_TARGET ||
            c.op === FE_CMD_GPU_RUN ||
            c.op === FE_CMD_GPU_COPY,
        )
      )
        return false;
      if (!images.has(0))
        upload([0, 1, 1, 65536], new Uint8Array([255, 255, 255, 255]));
      if (size && (!vertices || size > vertices.size)) {
        vertices?.destroy();
        vertices = device.createBuffer({
          size: 2 ** Math.ceil(Math.log2(size)),
          usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
        });
      }
      if (size && (!staging || staging.length < size))
        staging = new Uint8Array(vertices.size);
      let cursor = 0,
        destination = null;
      // Only passes that test or write depth need a depth attachment.
      const depthPasses = new Set<number[] | null>();
      for (const c of commands) {
        if (c.op === FE_CMD_GPU_TARGET) destination = c.words;
        if (c.op !== FE_CMD_DRAW_DYNAMIC_TRIS) continue;
        if (c.words[1] & 7) depthPasses.add(destination);
        staging!.set(c.bytes, cursor);
        cursor += c.bytes.byteLength;
      }
      if (size) device.queue.writeBuffer(vertices, 0, staging!, 0, size);
      const used = new Set<number>(),
        next = new Map<string, Binding>();
      let pass: GPURenderPassEncoder | null = null,
        offscreen = false,
        offset = 0;
      let passWidth = w,
        passHeight = h,
        changed = false;
      let layout = 0,
        depth = false;
      function color(words: number[] | null, clear?: number[]) {
        let [
          id,
          width,
          height,
          load,
          rgba,
          desc = 0,
          shape = 0,
          resolve = 0,
          store,
        ] = words ?? [0, 0, 0, 0, 0xff000000];
        const bindLayout = desc & 65535;
        const retained = bindLayout >>> 14 !== 0;
        const mip = (desc >>> 16) & 15;
        const sampleCount = (bindLayout >>> 8) & 63 || 1;
        const depthOnly = (bindLayout & 255) === 255;
        const fmt = formats[bindLayout & 255];
        let resolveTarget;
        const isOffscreen = id !== 0;
        let view = target;
        let storeOp: GPUStoreOp = "store";
        if (store !== undefined) {
          if (!images.has(id)) {
            if (load) throw Error("uninitialized multisample target");
            const tex = device.createTexture({
              size: [width, height],
              format: fmt,
              sampleCount,
              usage: GPUTextureUsage.RENDER_ATTACHMENT,
            });
            images.set(id, {
              tex,
              view: tex.createView(),
              w: width,
              h: height,
            });
          }
          view = images.get(id)!.view;
          if (resolve) {
            if (!images.has(resolve))
              images.set(resolve, allocate(width, height, fmt));
            const dst = images.get(resolve)!;
            resolveTarget = sliceView(
              dst,
              store >>> 16,
              (store >>> 8) & 255,
              GPUTextureUsage.RENDER_ATTACHMENT,
            );
          }
          const op = store & 255;
          if (op === 1 || op === 2) storeOp = "discard";
        } else if (isOffscreen) {
          if (!images.has(id)) {
            if (load) throw Error("uninitialized GPU target");
            const img: Plane = depthOnly
              ? {
                  w: width,
                  h: height,
                  view: images.get(0)!.view,
                  tex: images.get(0)!.tex,
                }
              : allocate(width, height, fmt, 1 + (desc >>> 20), shape);
            if (sampleCount > 1)
              img.msaa = device.createTexture({
                size: [width, height],
                format: fmt,
                sampleCount,
                usage: GPUTextureUsage.RENDER_ATTACHMENT,
              });
            if (retained) {
              const layers = (shape >>> 16) & 16383;
              const plane = device.createTexture({
                size: [width, height, layers || 1],
                format: depthFormat(bindLayout),
                usage:
                  GPUTextureUsage.RENDER_ATTACHMENT |
                  GPUTextureUsage.TEXTURE_BINDING,
              });
              img.depthView = plane.createView({
                dimension: layers ? "2d-array" : "2d",
              });
              if (depthOnly) img.tex = plane;
              else img.depth = plane;
            }
            images.set(id, img);
          }
          const image = images.get(id)!;
          if (depthOnly) {
            const depthView = shape
              ? sliceView(image, shape, 0, GPUTextureUsage.RENDER_ATTACHMENT)
              : image.depthView;
            return {
              id,
              width,
              height,
              load,
              layout: bindLayout,
              sampleCount,
              retained,
              depthOnly,
              depthView,
            };
          }
          width = Math.max(1, width >>> mip);
          height = Math.max(1, height >>> mip);
          view = shape
            ? sliceView(image, shape, mip, GPUTextureUsage.RENDER_ATTACHMENT)
            : level(image, mip);
          if (image.msaa) {
            resolveTarget = view;
            view = image.msaa.createView();
          }
        } else {
          width = w;
          height = h;
        }
        const clearValue =
          clear ?? [0, 8, 16, 24].map((n) => ((rgba >>> n) & 255) / 255);
        const attachment: GPURenderPassColorAttachment = {
          view,
          resolveTarget,
          depthSlice: shape >>> 30 === 3 ? shape & 65535 : undefined,
          loadOp: load ? "load" : "clear",
          clearValue,
          storeOp,
        };
        return {
          id,
          width,
          height,
          load,
          fmt,
          layout: bindLayout,
          sampleCount,
          retained,
          attachment,
        };
      }
      let pending: ReturnType<typeof color>[] | null = null;
      function begin(
        words: number[] | null,
        clear?: number[],
        meshes?: MeshDraw[] | null,
      ) {
        pass?.end();
        pass = null;
        const output = color(words, clear);
        if (words?.[5] && words[4] === 0x80000000) {
          (pending ??= []).push(output);
          return;
        }
        const colors = pending ? [...pending, output] : [output];
        pending = null;
        const { id, width, height, load, fmt, sampleCount, retained } =
          colors[0];
        offscreen = id !== 0;
        layout = colors[0].layout;
        const state = meshes?.[0]?.view?.state;
        const zFormat = retained
          ? depthFormat(layout)
          : depthFormats[state?.pipeline[0] ?? 0];
        depth = retained || !!meshes || depthPasses.has(words);
        passWidth = width;
        passHeight = height;
        changed = false;
        const key =
          ((width * 65536 + height) * 8 + sampleCount) * 4 +
          (state?.pipeline[0] ?? 0);
        if (depth && !retained) used.add(key);
        if (depth && !retained && !depths.has(key))
          depths.set(
            key,
            device.createTexture({
              size: [width, height],
              sampleCount,
              format: zFormat,
              usage: GPUTextureUsage.RENDER_ATTACHMENT,
            }),
          );
        const descriptor: GPURenderPassDescriptor = {
          timestampWrites: queries?.timestamps(),
          occlusionQuerySet: queries?.visibility,
          colorAttachments: output.depthOnly
            ? []
            : colors.map((c) => c.attachment!),
          depthStencilAttachment: depth
            ? {
                view: retained
                  ? (output.depthView ?? images.get(id)!.depthView!)
                  : depths.get(key)!.createView(),
                depthLoadOp: retained && load ? "load" : "clear",
                depthClearValue: state?.clearDepth ?? 1,
                depthStoreOp: retained ? "store" : "discard",
                ...(zFormat === "depth24plus-stencil8"
                  ? {
                      stencilClearValue: state!.clearStencil,
                      stencilLoadOp: "clear",
                      stencilStoreOp: "discard",
                    }
                  : {}),
              }
            : undefined,
        };
        if (meshes) {
          pass = null;
          const targets = output.depthOnly
            ? []
            : colors.length === 1
              ? fmt!
              : colors.map((c) => c.fmt!);
          encodeMeshes!(
            encoder,
            width,
            height,
            meshes,
            targets,
            zFormat,
            descriptor,
            queries,
            undefined,
            benchHandles,
          );
          return;
        }
        pass = encoder.beginRenderPass(descriptor);
        if (size) pass.setVertexBuffer(0, vertices, 0, size);
        return pass;
      }
      for (const {
        op,
        words,
        bytes,
        run,
        ticket,
        view,
        clear,
        row,
        blockRows,
        meshes,
      } of commands) {
        if (op === FE_CMD_GPU_COPY) {
          pass?.end();
          pass = null;
          transfer(
            encoder,
            words,
            row ?? words[4] * 4,
            blockRows ?? words[5],
            ticket!,
            submitted,
          );
          continue;
        }
        if (op === FE_CMD_GPU_RUN) {
          pass?.end();
          pass = null;
          const [, id, viewportWidth, viewportHeight] = words;
          if (!viewportHeight) {
            dispatch!(
              encoder,
              images,
              run!,
              { buffer: buffers.get(id)!, w: viewportWidth, h: viewportHeight },
              queries,
            );
            continue;
          }
          if (!images.has(id))
            images.set(id, allocate(viewportWidth, viewportHeight));
          const out = images.get(id)!;
          dispatch!(
            encoder,
            images,
            run!,
            out.tex.mipLevelCount > 1 ? { ...out, view: level(out, 0) } : out,
            queries,
          );
          continue;
        }
        if (op === FE_CMD_GPU_TARGET) {
          begin(words, clear, meshes);
          continue;
        }
        if (op !== FE_CMD_DRAW_DYNAMIC_TRIS) continue;
        if (!pass) pass = begin(null) ?? null;
        if (!pass) throw Error("No render target for clip draw");
        const [base, flags, count, second] = words;
        const shape = flags & 0x8000 ? second : 0;
        const volume = shape >>> 30 === 3;
        const first = offset / 36;
        offset += bytes.byteLength;
        const a = images.get(base)!,
          b = images.get(shape ? 0 : second);
        queries?.begin(pass);
        if (
          !a ||
          !b ||
          ((view || changed) && !applyView(pass, passWidth, passHeight, view))
        ) {
          queries?.end(pass);
          continue;
        }
        changed = !!view;
        const p = pipeline(flags, offscreen, layout, depth, volume);
        pass.setPipeline(p);
        const key = `${base}/${second}/${flags & 65535}/${+offscreen}/${layout}/${+depth}`;
        let binding = next.get(key) || bindings.get(key);
        if (!binding || binding.a !== a || binding.b !== b) {
          const select = (flags >>> 10) & 15;
          const source = shape
            ? sliceView(a, shape, select - 1, GPUTextureUsage.TEXTURE_BINDING)
            : select
              ? level(a, select - 1)
              : a.view;
          const entries = [
            { binding: 0, resource: source },
            { binding: 2, resource: samplers[(flags >>> 8) & 3] },
          ];
          if (!volume)
            entries.push(
              { binding: 1, resource: b.view },
              { binding: 3, resource: samplers[0] },
            );
          const group = device.createBindGroup({
            layout: p.getBindGroupLayout(0),
            entries,
          });
          binding = { a, b, group };
        }
        next.set(key, binding);
        pass.setBindGroup(0, binding.group);
        pass.draw(count, 1, first, (flags >>> 16) & 255);
        queries?.end(pass);
      }
      bindings = next;
      pass?.end();
      for (const [k, d] of depths)
        if (!used.has(k)) {
          d.destroy();
          depths.delete(k);
        }
      return true;
    }

    function destroy() {
      for (const { tex, msaa, depth } of images.values()) {
        depth?.destroy();
        msaa?.destroy();
        tex.destroy();
      }
      images.clear();
      for (const buffer of buffers.values()) buffer.destroy();
      buffers.clear();
      bindings.clear();
      staging = undefined;
      vertices?.destroy();
      for (const d of depths.values()) d.destroy();
      depths.clear();
    }
    return { encode, destroy };
  };
}
