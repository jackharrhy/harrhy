import type { Submitted, Frame } from "./protocol.ts";
export type Queries = ReturnType<typeof frameQueries>;
// One set per admitted frame. Queries never refer to a previous pane lease.
export function frameQueries(
  device: GPUDevice,
  buffers: Map<number, GPUBuffer>,
  request: Frame["gpuQuery"],
) {
  if (!request) return;
  const { passes, draws, buffer, offset, tag, ticket } = request;
  const timed = passes && device.features.has("timestamp-query");
  // WebGPU allows 4,096 queries per set. Each timed pass takes two.
  const page = 4096;
  const time: GPUQuerySet[] = [];
  if (timed)
    for (let i = 0; i < 2 * passes; i += page) {
      time.push(
        device.createQuerySet({
          type: "timestamp",
          count: Math.min(2 * passes - i, page),
        }),
      );
    }
  const visibility = draws
    ? device.createQuerySet({ type: "occlusion", count: draws })
    : undefined;
  let clock = 0,
    draw = 0;

  function timestamps() {
    if (!timed) return;
    const i = clock;
    clock += 2;
    return {
      querySet: time[Math.floor(i / page)],
      beginningOfPassWriteIndex: i % page,
      endOfPassWriteIndex: (i + 1) % page,
    };
  }
  function begin(pass: GPURenderPassEncoder) {
    if (visibility) pass.beginOcclusionQuery(draw++);
  }
  function end(pass: GPURenderPassEncoder) {
    if (visibility) pass.endOcclusionQuery();
  }

  function finish(encoder: GPUCommandEncoder, submitted: Submitted[]) {
    if (draw !== draws || (timed && clock !== 2 * passes))
      throw Error("GPU query accounting diverged");
    const at = Math.ceil((passes * 16) / 256) * 256;
    const size = at + draws * 8;
    const usage = GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC;
    const result = device.createBuffer({ size, usage });
    if (visibility) {
      encoder.resolveQuerySet(visibility, 0, draws, result, at);
      if (buffer)
        encoder.copyBufferToBuffer(
          result,
          at,
          buffers.get(buffer)!,
          offset,
          8 * draws,
        );
    }
    const staging = tag
      ? device.createBuffer({
          size,
          usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
        })
      : null;
    if (staging && !timed)
      encoder.copyBufferToBuffer(result, 0, staging, 0, size);
    submitted.push(async (send) => {
      visibility?.destroy();
      let bytes = null;
      try {
        if (!staging) return;
        if (timed) {
          // Some tile GPUs expose stale end samples to an immediate resolve.
          // The visibility destination was already written in queue order.
          await device.queue.onSubmittedWorkDone();
          const read = device.createCommandEncoder();
          for (let i = 0; i < clock; i += page) {
            read.resolveQuerySet(
              time[i / page],
              0,
              Math.min(page, clock - i),
              result,
              i * 8,
            );
          }
          read.copyBufferToBuffer(result, 0, staging, 0, size);
          device.queue.submit([read.finish()]);
        }
        await staging.mapAsync(GPUMapMode.READ);
        const raw = new DataView(staging.getMappedRange());
        const out = new DataView(new ArrayBuffer(16 + 8 * (passes + draws)));
        out.setFloat32(0, timed ? 1 : 0, true); // WebGPU returns nanoseconds.
        out.setUint32(4, passes, true);
        out.setUint32(8, draws, true);
        if (timed)
          for (let i = 0; i < passes; ++i) {
            const a = raw.getBigUint64(16 * i, true),
              b = raw.getBigUint64(16 * i + 8, true);
            out.setBigUint64(
              16 + 8 * i,
              a && b >= a && b !== 0xffffffffffffffffn ? b - a : 0n,
              true,
            );
          }
        for (let i = 0; i < draws; ++i) {
          out.setBigUint64(
            16 + 8 * (passes + i),
            raw.getBigUint64(at + 8 * i, true) ? 1n : 0n,
            true,
          );
        }
        bytes = new Uint8Array(out.buffer);
      } catch {
        bytes = null;
      } finally {
        for (const set of time) set.destroy();
        result.destroy();
        staging?.destroy();
      }
      send({ ticket, tag, bytes });
    });
  }
  return { timestamps, visibility, begin, end, finish };
}
