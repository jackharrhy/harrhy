import type { SessionExports } from "./abi.ts";
import type { HostEvent } from "./protocol.ts";

// This instance belongs to the viewer. It never sees a room packet.
export function viewerQuality(core: SessionExports, device: GPUDevice) {
  let active = false;
  let clock: ReturnType<typeof sceneClock> | undefined;
  let frames = 0;
  return {
    core,
    scene(enabled: boolean) {
      if (!enabled && active) core.quality_hide();
      active = enabled;
    },
    release() {
      if (active) core.quality_release();
    },
    input(ev: HostEvent, w: number, h: number) {
      if (!active) return false;
      if (ev.type === "key") return !!core.quality_key(ev.code, ev.state);
      if (ev.type === "ptr")
        return !!core.quality_pointer(w, h, ev.x, ev.y, ev.kind, ev.buttons);
      return false;
    },
    size(w: number, h: number) {
      const ptr = core.quality_size(w, h);
      return new Uint32Array(core.memory.buffer, ptr, 2);
    },
    sample() {
      if (
        !core.quality_auto() ||
        frames++ % 4 ||
        !device.features.has("timestamp-query")
      )
        return;
      clock ??= sceneClock(device, core);
      if (!clock.busy) return clock;
    },
  };
}

export type ViewerQuality = ReturnType<typeof viewerQuality>;

// One reusable pair of passes and one 32-byte readback. Skip a sample
// whenever a previous map is pending. The render loop never waits for it.
function sceneClock(device: GPUDevice, core: SessionExports) {
  const querySet = device.createQuerySet({ type: "timestamp", count: 4 });
  const resolve = device.createBuffer({
    size: 32,
    usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC,
  });
  const read = device.createBuffer({
    size: 32,
    usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
  });
  return {
    busy: false,
    querySet,
    finish(encoder: GPUCommandEncoder, w: number, h: number) {
      encoder.resolveQuerySet(querySet, 0, 4, resolve, 0);
      encoder.copyBufferToBuffer(resolve, 0, read, 0, 32);
      this.busy = true;
      return async () => {
        try {
          await read.mapAsync(GPUMapMode.READ);
          const t = new BigUint64Array(read.getMappedRange());
          if (t[0] && t[3] > t[0])
            core.quality_sample(w, h, Number(t[3] - t[0]) / 1e6);
        } catch {
          // Device loss is handled by the presenter.
        } finally {
          read.unmap();
          this.busy = false;
        }
      };
    },
  };
}
