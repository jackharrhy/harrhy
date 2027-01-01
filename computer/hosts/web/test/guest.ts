/// <reference types="@webgpu/types" />
// Run inside Chrome after the cartridge and host validator have committed TX.
export async function checkPicture({ id, hex }: { id: string; hex: string }) {
  const bytes = Uint8Array.from(hex.match(/../g)!, (pair) =>
    parseInt(pair, 16),
  );
  const header = new DataView(bytes.buffer);
  const width = header.getUint32(16, true),
    height = header.getUint32(20, true);
  const pixels = bytes.subarray(64);
  if (
    header.getUint16(0, true) !== 15 ||
    header.getUint16(32, true) !== 15 ||
    header.getUint32(12, true) !== header.getUint32(44, true) ||
    pixels.length !== width * height * 4
  )
    throw Error("bad surface upload");
  if (id === "graphics") {
    const device = await (
      await navigator.gpu.requestAdapter()
    )?.requestDevice();
    if (!device) throw Error("WebGPU unavailable");
    try {
      const size = { width, height };
      const texture = device.createTexture({
        size,
        format: "rgba8unorm",
        usage: GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST,
      });
      device.queue.writeTexture(
        { texture },
        pixels,
        { bytesPerRow: width * 4 },
        size,
      );
      const buffer = device.createBuffer({
        size: 256 * height,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
      });
      const encoder = device.createCommandEncoder();
      encoder.copyTextureToBuffer(
        { texture },
        { buffer, bytesPerRow: 256 },
        size,
      );
      device.queue.submit([encoder.finish()]);
      await buffer.mapAsync(GPUMapMode.READ);
      const data = new Uint8Array(buffer.getMappedRange());
      for (let y = 0; y < height; y++)
        for (let x = 0; x < width * 4; x++)
          if (data[y * 256 + x] !== pixels[y * width * 4 + x])
            throw Error("WebGPU readback mismatch");
      buffer.unmap();
    } finally {
      device.destroy();
    }
    return "WebGPU readback";
  }
  let failure: Error | undefined;
  const error = (e: Error) => {
    failure = e;
  };
  const frames: VideoFrame[] = [];
  const decoder = new VideoDecoder({
    error,
    output: (frame) => frames.push(frame),
  });
  const encoder = new VideoEncoder({
    error,
    output: (chunk) => decoder.decode(chunk),
  });
  try {
    decoder.configure({ codec: "vp8", codedWidth: width, codedHeight: height });
    encoder.configure({
      codec: "vp8",
      width,
      height,
      framerate: 30,
      bitrate: 100000,
      latencyMode: "realtime",
    });
    const frame = new VideoFrame(pixels, {
      format: "RGBA",
      codedWidth: width,
      codedHeight: height,
      timestamp: 0,
    });
    encoder.encode(frame, { keyFrame: true });
    frame.close();
    await encoder.flush();
    await decoder.flush();
    if (failure) throw failure;
    if (frames.length !== 1) throw Error("expected one VP8 frame");
    const decoded = new Uint8Array(pixels.length);
    await frames[0].copyTo(decoded, { format: "RGBA" });
    if (decoded.some((x, i) => Math.abs(x - pixels[i]) >= 24))
      throw Error("VP8 pixel mismatch");
  } finally {
    for (const frame of frames) frame.close();
    if (encoder.state !== "closed") encoder.close();
    if (decoder.state !== "closed") decoder.close();
  }
  return "WebCodecs VP8 round trip";
}
