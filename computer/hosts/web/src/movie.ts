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

// DATA.hz is the provider's 20 ms source clock plus one. Both ordered
// streams can arrive in bursts. Keep compressed packets until decode is
// due and anchor both to one output clock, independent of packet arrival.
type TimedPacket = { at: number; bytes: ArrayBuffer; key: boolean };
export function spectatorBuffer(leadMs = 10000) {
  if (!Number.isFinite(leadMs) || leadMs < 200 || leadMs > 10000)
    throw Error("Invalid spectator lead");
  const queues: [TimedPacket[], TimedPacket[]] = [[], []];
  const last = [-1, -1];
  let retained = 0;
  let start: number | undefined;
  return {
    admit(kind: 0 | 1, stamp: number, bytes: ArrayBuffer, key = false) {
      const at = stamp - 1;
      const prev = last[kind]!;
      if (
        !Number.isSafeInteger(at) ||
        at < 0 ||
        at > 0xfffffffe ||
        at % 20 ||
        (prev >= 0 && (kind ? at !== prev + 20 : at < prev))
      )
        throw Error("Discontinuous provider clock");
      const queue = queues[kind];
      if (
        !bytes.byteLength ||
        bytes.byteLength > (kind ? 1275 : 32 * 1024 * 1024) ||
        retained + bytes.byteLength > 32 * 1024 * 1024 ||
        queue.length >= 2048 ||
        (queue.length && at - queue[0]!.at > leadMs + 2000)
      )
        throw Error("Spectator queue full or invalid packet");
      queue.push({ at, bytes, key });
      retained += bytes.byteLength;
      last[kind] = at;
    },
    drain(
      nowMs: number,
      emit: (kind: 0 | 1, packet: TimedPacket, deadlineMs: number) => void,
    ) {
      if (start === undefined) {
        const image = queues[0][0],
          audio = queues[1][0];
        if (!image || !audio) return;
        const first = Math.min(image.at, audio.at);
        if (Math.abs(image.at - audio.at) > leadMs)
          throw Error("Unpaired provider tracks");
        start = nowMs + leadMs - first;
      }
      for (const kind of [1, 0] as const) {
        const queue = queues[kind];
        // Decode audio ahead so the audio device owns sub-tick scheduling.
        while (
          queue.length &&
          queue[0]!.at + start <= nowMs + (kind ? 100 : 0)
        ) {
          const packet = queue.shift()!;
          retained -= packet.bytes.byteLength;
          emit(kind, packet, packet.at + start);
        }
      }
    },
    reset() {
      for (const q of queues) q.length = 0;
      last.fill(-1);
      start = undefined;
      retained = 0;
    },
  };
}

// One instance per synchronized subscription. The owner closes the sink
// and decoders on revocation. The sink can be a graph gain or a test mute.
export function timedStereo(
  context: AudioContext,
  sink: AudioNode,
  fail: (e: unknown) => void,
) {
  const active = new Set<AudioBufferSourceNode>();
  return {
    play(pcm: Float32Array, deadlineMs: number) {
      if (deadlineMs / 1000 < context.currentTime) {
        fail(Error("Missed provider audio deadline"));
        return;
      }
      const source = context.createBufferSource();
      const clip = context.createBuffer(2, 960, 48000);
      for (let c = 0; c < 2; c++) {
        const channel = clip.getChannelData(c);
        for (let i = 0; i < 960; i++) channel[i] = pcm[2 * i + c]!;
      }
      source.buffer = clip;
      source.connect(sink);
      active.add(source);
      source.addEventListener("ended", () => active.delete(source), {
        once: true,
      });
      source.start(deadlineMs / 1000);
    },
    close() {
      for (const source of active) source.stop();
      active.clear();
    },
  };
}
