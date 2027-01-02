import type { SessionExports } from "./abi.ts";
export async function readRange(file: Blob, at: number, n: number) {
  const data = new Uint8Array(await file.slice(at, at + n).arrayBuffer());
  if (data.length !== n) throw Error("Short movie read");
  return data;
}
export function matches(a: Uint8Array, b: Uint8Array) {
  return a.length === b.length && a.every((v, i) => b[i] === v);
}
export async function openMovie(file: Blob, core: SessionExports) {
  const info = core.wire_movie_info;
  const header = await readRange(file, 0, 24);
  new Uint8Array(core.memory.buffer, core.wire_movie_buffer(), 24).set(header);
  const n = core.wire_movie_length(file.size);
  if (n <= 0) throw Error("Expected prepared CJM2 movie");
  const index = await readRange(file, 0, n);
  const ptr = core.wire_movie_reserve(n);
  if (!ptr) throw Error("Cannot reserve movie index");
  new Uint8Array(core.memory.buffer, ptr, n).set(index);
  if (!core.wire_movie_open(file.size)) throw Error("Invalid CJM2 index");
  const digest = (unit: number) =>
    new Uint8Array(
      core.memory.buffer,
      core.wire_movie_digest(unit),
      32,
    ).slice();
  return {
    w: info(0),
    h: info(1),
    hz: info(2),
    format: info(8),
    sound: info(9),
    id: digest(0),
    async read(
      k: number,
      epoch: number,
      next: number,
      floor: number,
      now: number,
      local = false,
    ) {
      if (!core.wire_movie_next(epoch, next, floor, k, now, Number(local)))
        return;
      const hash = digest(1);
      const unit = {
        epoch: info(12),
        ms: info(5),
        next: info(4),
        floor: info(10),
        discard: !!info(11),
      };
      const bytes = await readRange(file, info(6), info(7));
      if (!local && unit.epoch !== info(3)) return;
      if (
        !matches(
          hash,
          new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
        )
      )
        throw Error("Movie packet hash mismatch");
      return { ...unit, bytes };
    },
  };
}

export const opusConfig = {
  codec: "opus",
  numberOfChannels: 2,
  sampleRate: 48000,
};

// Timestamp metadata stays with each asynchronous decode. Preroll packets
// update Opus state without reaching the audio worklet.
// Chromium occasionally rounds a WebCodecs output timestamp down by 1 µs.
// Decode serials use the grant's packet duration, including short live audio.
export function opusPacket(timestamp: number, duration = 20000) {
  return Math.floor((timestamp + duration / 2) / duration);
}

export function movieAudio(
  output: (pcm: Float32Array, ms: number, epoch: number) => void,
  fail: (e: unknown) => void,
  frames = 960,
) {
  const duration = (frames * 1000) / 48;
  let epoch = 0;
  const pending = new Map<
    number,
    { ms: number; epoch: number; discard: boolean }
  >();
  let serial = 0;
  const decoder = new AudioDecoder({
    output(frame) {
      try {
        const packet = opusPacket(frame.timestamp, duration);
        const meta = pending.get(packet);
        pending.delete(packet);
        if (!meta || meta.discard || meta.epoch !== epoch) return;
        if (
          frame.numberOfChannels !== 2 ||
          frame.numberOfFrames !== frames ||
          frame.sampleRate !== 48000
        ) {
          fail(Error("Unexpected Opus output"));
          return;
        }
        const pcm = new Float32Array(frames * 2);
        frame.copyTo(pcm, { planeIndex: 0, format: "f32" });
        output(pcm, meta.ms, meta.epoch);
      } finally {
        frame.close();
      }
    },
    error: fail,
  });
  return {
    push(bytes: ArrayBuffer, ms: number, seq: number, discard: boolean) {
      if (seq !== epoch || decoder.state === "unconfigured") {
        if (decoder.state === "configured") decoder.reset();
        pending.clear();
        epoch = seq;
        decoder.configure(opusConfig);
      }
      const timestamp = serial * duration;
      pending.set(serial++, { ms, epoch, discard });
      decoder.decode(
        new EncodedAudioChunk({ type: "key", timestamp, data: bytes }),
      );
    },
    close() {
      if (decoder.state !== "closed") decoder.close();
      pending.clear();
    },
  };
}
