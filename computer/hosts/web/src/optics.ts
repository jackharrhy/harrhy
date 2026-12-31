import type { Bytes } from "./protocol.ts";
type Entry = [number, GPUBindingResource];
type Pipeline = GPUComputePipeline | GPURenderPipeline;
type Variants = (
  descriptor: GPURenderPipelineDescriptor,
) => Promise<GPURenderPipeline[]>;
// WebGPU bindings for the same per-view shader as presenter/optics.rs.
export async function createOptics(
  device: GPUDevice,
  format: GPUTextureFormat,
  code: string,
  mesh: GPURenderPipelineDescriptor,
  meshVariants: Variants,
) {
  const module = device.createShaderModule({ code });
  const compute = (entryPoint: string) =>
    device.createComputePipelineAsync({
      layout: "auto",
      compute: { module, entryPoint },
    });
  const outputPass = (entryPoint: string, target = format) =>
    device.createRenderPipelineAsync({
      layout: "auto",
      vertex: { module, entryPoint: "triangle" },
      fragment: { module, entryPoint, targets: [{ format: target }] },
    });
  // Straight alpha over/add, each with less/always. No depth writes.
  const blends = [4, 8, 20, 24].map((flags) =>
    meshVariants({
      ...mesh,
      depthStencil: {
        ...mesh.depthStencil!,
        depthWriteEnabled: false,
        depthCompare: flags & 16 ? "always" : "less-equal",
      },
      fragment: {
        module,
        entryPoint: "linearBlend",
        targets: [
          {
            format: "rgba16float",
            blend: {
              color: {
                srcFactor: "src-alpha",
                dstFactor: flags & 8 ? "one" : "one-minus-src-alpha",
              },
              alpha: { srcFactor: "zero", dstFactor: "one" },
            },
          },
        ],
      },
    }),
  );
  const [
    meter,
    adapt,
    resolve,
    resolveDepth,
    reduceDepth,
    resolveColor,
    nearestDepth,
    linear,
    ...blended
  ] = await Promise.all([
    compute("meter"),
    compute("adapt"),
    outputPass("resolve"),
    outputPass("resolveDepth"),
    outputPass("reduceDepth", "rgba16float"),
    outputPass("resolveColor", "rgba16float"),
    device.createRenderPipelineAsync({
      layout: "auto",
      vertex: { module, entryPoint: "triangle" },
      fragment: { module, entryPoint: "nearestDepth", targets: [] },
      depthStencil: {
        format: "depth32float",
        depthWriteEnabled: true,
        depthCompare: "always",
      },
    }),
    meshVariants({
      ...mesh,
      fragment: {
        module,
        entryPoint: "linearWorld",
        targets: [{ format: "rgba16float" }],
      },
    }),
    ...blends,
  ]);
  const filter = device.createSampler({
    minFilter: "linear",
    magFilter: "linear",
  });
  function createEye() {
    const params = device.createBuffer({
      size: 80,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    const state = device.createBuffer({
      size: 144,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    const previous = new Uint8Array(16);
    const group = (pipeline: Pipeline, entries: Entry[]) =>
      device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: entries.map(([binding, resource]) => ({ binding, resource })),
      });
    const settings: Entry = [2, { buffer: params }];
    const history: Entry = [1, { buffer: state }];
    const solve = group(adapt, [history, settings]);
    let scene: GPUTexture,
      view: GPUTextureView,
      measure: GPUBindGroup,
      output: GPUBindGroup,
      pipeline: GPURenderPipeline;
    let previousInput: GPUTexture | null,
      previousDepth: GPUTextureView | null | undefined,
      previousColorSamples: GPUTextureView | null;
    let reduced: GPUTexture | null,
      reducedView: GPUTextureView | null,
      reduceGroup: GPUBindGroup | null;
    let nearest: GPUTexture | null,
      nearestView: GPUTextureView | null,
      nearestGroup: GPUBindGroup | null,
      colorResolveGroup: GPUBindGroup | null;
    function resize(
      w: number,
      h: number,
      input: GPUTexture,
      depth: GPUTextureView | null = null,
      samples: number = 1,
      colorSamples: GPUTextureView | null = null,
    ) {
      if (!scene || scene.width !== w || scene.height !== h) {
        scene?.destroy();
        scene = device.createTexture({
          size: [w, h],
          format: "rgba16float",
          usage:
            GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
        });
        view = scene.createView();
        measure = group(meter, [[0, view], history, settings]);
        previousInput = null;
        previousDepth = undefined; // Force depth teardown even when this frame uses no depth effects.
        previousColorSamples = null;
        colorResolveGroup = null;
        reduced?.destroy();
        reduced = reducedView = reduceGroup = null;
      }
      if (previousColorSamples !== colorSamples) {
        colorResolveGroup = colorSamples
          ? group(resolveColor, [[9, colorSamples]])
          : null;
        previousColorSamples = colorSamples;
      }
      if (previousInput !== input || previousDepth !== depth) {
        if (previousDepth !== depth) {
          nearest?.destroy();
          nearest = nearestView = nearestGroup = null;
          if (depth && samples === 4) {
            nearest = device.createTexture({
              size: [w, h],
              format: "depth32float",
              usage:
                GPUTextureUsage.RENDER_ATTACHMENT |
                GPUTextureUsage.TEXTURE_BINDING,
            });
            nearestView = nearest.createView();
            nearestGroup = group(nearestDepth, [[8, depth]]);
          }
        }
        pipeline = depth ? resolveDepth : resolve;
        const entries: Entry[] = [
          [0, view],
          settings,
          [3, { buffer: state }],
          [4, input.createView()],
          [5, filter],
        ];
        if (depth) {
          if (!reduced) {
            reduced = device.createTexture({
              size: [Math.ceil(w / 2), Math.ceil(h / 2)],
              format: "rgba16float",
              usage:
                GPUTextureUsage.RENDER_ATTACHMENT |
                GPUTextureUsage.TEXTURE_BINDING,
            });
            reducedView = reduced.createView();
          }
          if (previousDepth !== depth)
            reduceGroup = group(reduceDepth, [
              [0, view],
              settings,
              [6, nearestView ?? depth],
            ]);
          entries.push([6, nearestView ?? depth], [7, reducedView!]);
        }
        output = group(pipeline, entries);
        previousDepth = depth;
        previousInput = input;
      }
      return view;
    }
    function finish(
      encoder: GPUCommandEncoder,
      target: GPUTextureView,
      root: Bytes,
      timing?: GPUQuerySet,
    ) {
      if (colorResolveGroup)
        draw(encoder, view, resolveColor, colorResolveGroup);
      // Compute slots are keyed by the first 12 and 16 bytes respectively.
      let same = 0;
      while (same < 16 && previous[same] === root[same]) same++;
      previous.set(root.subarray(0, 16));
      device.queue.writeBuffer(params, 0, root);
      if (root[1] && same < 12) {
        encoder.clearBuffer(state, 0, 64);
        const pass = encoder.beginComputePass();
        pass.setPipeline(meter);
        pass.setBindGroup(0, measure);
        pass.dispatchWorkgroups(
          Math.ceil(scene.width / 64),
          Math.ceil(scene.height / 64),
        );
        pass.end();
      }
      if (root[2] && same < 16) {
        const pass = encoder.beginComputePass();
        pass.setPipeline(adapt);
        pass.setBindGroup(0, solve);
        pass.dispatchWorkgroups(1);
        pass.end();
      }
      if (nearestView) {
        const pass = encoder.beginRenderPass({
          colorAttachments: [],
          depthStencilAttachment: {
            view: nearestView,
            depthClearValue: 1,
            depthLoadOp: "clear",
            depthStoreOp: "store",
          },
        });
        pass.setPipeline(nearestDepth);
        pass.setBindGroup(0, nearestGroup);
        pass.draw(3);
        pass.end();
      }
      if (previousDepth) draw(encoder, reducedView!, reduceDepth, reduceGroup!);
      draw(encoder, target, pipeline, output, timing);
    }
    function draw(
      encoder: GPUCommandEncoder,
      target: GPUTextureView,
      program: GPURenderPipeline,
      inputs: GPUBindGroup,
      timing?: GPUQuerySet,
    ) {
      const pass = encoder.beginRenderPass({
        timestampWrites: timing
          ? {
              querySet: timing,
              beginningOfPassWriteIndex: 2,
              endOfPassWriteIndex: 3,
            }
          : undefined,
        colorAttachments: [
          {
            view: target,
            loadOp: "clear",
            storeOp: "store",
            clearValue: [0, 0, 0, 1],
          },
        ],
      });
      pass.setPipeline(program);
      pass.setBindGroup(0, inputs);
      pass.draw(3);
      pass.end();
    }
    function destroy() {
      nearest?.destroy();
      reduced?.destroy();
      scene?.destroy();
      params.destroy();
      state.destroy();
    }
    return { resize, finish, destroy };
  }
  return { linear, blended, createEye };
}
