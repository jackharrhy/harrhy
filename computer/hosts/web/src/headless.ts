// Stitch-link uses the browser's child presenter without a canvas. Only a
// published frame crosses the device boundary. Nested surfaces stay on GPU.
import { gpuDisplay, gpuOffer, requestGpuDevice, type Shared } from "./gpu.ts";
import type { Machine, Tick } from "./protocol.ts";

export async function headless(
  adapter: GPUAdapter,
  read: (name: string) => string,
) {
  const device = await requestGpuDevice(adapter);
  let fault: Error | undefined;
  device.onuncapturederror = ({ error }) => {
    fault ??= Error(error.message);
  };
  device.lost.then((info) => {
    fault ??= Error("GPU lost: " + info.message);
  });
  function check() {
    if (fault) throw fault;
  }
  const display = await gpuDisplay(device, "rgba8unorm", read).catch(
    (error) => {
      device.destroy();
      throw error;
    },
  );
  async function open(
    machine: Machine,
    width: number,
    height: number,
    imports?: ReadonlyMap<number, Shared>,
  ) {
    check();
    const target = display.createChildTarget(imports);
    let buffer: GPUBuffer | undefined;
    try {
      await target.installPrograms(machine.gpuPrograms);
      check();
    } catch (error) {
      target.destroy();
      throw error;
    }

    function draw(input: Tick, reply?: ReturnType<Machine["tickPrepare"]>) {
      check();
      for (const e of input.events ?? []) {
        if (e.type === "viewport") {
          width = e.w;
          height = e.h;
        }
      }
      const prepared = reply ?? machine.tickPrepare(input);
      if (prepared.idle) return null;
      if (!target.prepare(prepared.creates)) {
        machine.tickDiscard();
        throw Error("Could not back guest surfaces");
      }
      const frame = machine.tickCommit();
      const surface = target.drawFrame(frame, width, height, 1, {
        onDownload: machine.completeDownload,
        clearRgba8: 0xff000000,
      });
      return { frame, surface };
    }

    async function pixels(surface: Shared) {
      const { tex, w, h } = surface;
      const row = w * 4;
      const stride = Math.ceil(row / 256) * 256;
      const size = stride * h;
      if (!buffer || buffer.size < size) {
        buffer?.destroy();
        buffer = device.createBuffer({
          size,
          usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
        });
      }
      const encoder = device.createCommandEncoder();
      encoder.copyTextureToBuffer(
        { texture: tex },
        { buffer, bytesPerRow: stride },
        [w, h],
      );
      device.queue.submit([encoder.finish()]);
      await buffer.mapAsync(GPUMapMode.READ, 0, size);
      try {
        check();
        const src = new Uint8Array(buffer.getMappedRange(0, size));
        const rgba = new Uint8Array(row * h);
        if (row === stride) rgba.set(src);
        else
          for (let y = 0; y < h; y++)
            rgba.set(src.subarray(y * stride, y * stride + row), y * row);
        return { w, h, rgba };
      } finally {
        buffer.unmap();
      }
    }

    async function image(input: Tick) {
      const result = draw(input);
      return result?.surface ? pixels(result.surface) : null;
    }

    return {
      draw,
      pixels,
      image,
      close() {
        buffer?.destroy();
        target.destroy();
      },
    };
  }
  return {
    open,
    submitted: () => device.queue.onSubmittedWorkDone(),
    offer: { hasWebGpu: true, ...gpuOffer(device) },
    close() {
      device.destroy();
    },
  };
}
