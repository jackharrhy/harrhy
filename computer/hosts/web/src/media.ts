import { openMovie, matches, opusConfig, movieAudio } from "./movie.ts";
import { channel, openMediaStreams, type MediaPipe } from "./transport.ts";
import type { SessionExports } from "./abi.ts";
import type { gpuDisplay, Shared } from "./gpu.ts";
import {
  visualPlan,
  parameters,
  SIGNAL,
  FILTERED,
  replay,
} from "./visual-stream.ts";

type Preview = ReturnType<
  Awaited<ReturnType<typeof gpuDisplay>>["mediaPreview"]
>;

// The predictor is lossless and each frame is independent. Fall back to
// packed pixels when compression would expand a noisy image.
async function encode(pixels: Uint8Array<ArrayBuffer>) {
  const delta = pixels.slice();
  for (let i = 4; i < pixels.length; i++) delta[i] -= pixels[i - 4];
  const stream = new Blob([delta])
    .stream()
    .pipeThrough(new CompressionStream("deflate"));
  const packed = await new Response(stream).arrayBuffer();
  return packed.byteLength < pixels.byteLength
    ? new Uint8Array(packed)
    : pixels;
}

async function decode(bytes: ArrayBuffer, size: number) {
  if (bytes.byteLength === size) return bytes;
  const dst = new Uint8Array(size);
  let pos = 0;
  const stream = new Blob([bytes])
    .stream()
    .pipeThrough(new DecompressionStream("deflate"));
  await stream.pipeTo(
    new WritableStream({
      write(chunk) {
        if (chunk.length > size - pos) throw Error("Overlong media frame");
        dst.set(chunk, pos);
        pos += chunk.length;
      },
    }),
  );
  if (pos !== size) throw Error("Short media frame");
  for (let i = 4; i < size; i++) dst[i] += dst[i - 4];
  return dst.buffer;
}

// CJRM2 mirrors shared/relay/profile.odin. No cart receives a network handle.
const OFFER = 1,
  REQUEST = 2,
  START = 3,
  MOUNT = 4,
  DATA = 5,
  ACK = 6,
  IDENTIFY = 7,
  HAVE = 8,
  CLOCK = 9,
  OPUS = 32;
const headerSize = 32,
  pixels = 1,
  vp8 = 2;
export function liveEncoder(hz: number) {
  return {
    ...opusConfig,
    bitrate: 96000,
    opus: {
      frameDuration: 1000000 / hz,
      application: hz === 400 ? ("lowdelay" as const) : ("audio" as const),
    },
  };
}

// One accumulator per grant. A queued PCM packet owns its bytes until ACK.
export class AudioPacket {
  private block: Int16Array<ArrayBuffer> | undefined;
  private pos = 0;
  constructor(samples: number) {
    this.length = samples;
  }
  private readonly length: number;
  push(slice: Int16Array<ArrayBuffer>) {
    if (slice.length === this.length) return slice;
    this.block ??= new Int16Array(this.length);
    this.block.set(slice, this.pos);
    this.pos += slice.length;
    if (this.pos < this.length) return;
    const packet = this.block;
    this.block = undefined;
    this.pos = 0;
    return packet;
  }
}
function header(
  op: number,
  k: number,
  peer = 0,
  grant = 0,
  profile: number[] = [],
  payload?: Uint8Array,
) {
  const b = new ArrayBuffer(headerSize + (payload?.length ?? 0));
  const v = new DataView(b);
  [op, k, peer, grant, ...profile].forEach((x, i) =>
    v.setUint32(i * 4, x, true),
  );
  if (payload) new Uint8Array(b, headerSize).set(payload);
  return b;
}
// Advance along the negotiated time line. Missed deadlines coalesce into
// a single capture. Resetting to "now" halves the rate at 55 on 60 Hz.
export function advanceDeadline(next: number, now: number, hz: number) {
  const period = 1000 / hz;
  if (!Number.isFinite(next)) return now + period;
  return next + (1 + Math.floor((now + 0.5 - next) / period)) * period;
}
export function sampleCapture(
  p: { since: number; count: number; total: number; staged: boolean },
  now: number,
  age: number,
  budget: number,
) {
  if (!p.count) p.since = now;
  p.total += age;
  p.count++;
  if (now - p.since < 1000) return false;
  p.staged = p.total > budget * p.count;
  p.count = p.total = 0;
  return p.staged;
}
type Sender = {
  id: number;
  k: number;
  w: number;
  h: number;
  hz: number;
  codec: number;
  pending: number;
  credit: number;
  delayed: Uint8Array[];
  encoding: Set<number>;
  due: number;
  stamps: number[];
  movie?: Awaited<ReturnType<typeof openMovie>>;
  cursor?: number;
  floor?: number;
  waiting?: boolean;
  local?: boolean;
  epoch?: number;
  previous?: Uint8Array;
  busy: number;
  submitted?: number;
  pacing: { since: number; count: number; total: number; staged: boolean };
  started?: boolean;
  preview?: Preview;
  encoder?: VideoEncoder;
  audioEncoder?: AudioEncoder;
  audioFrames?: number;
  audioPacket?: AudioPacket;
};
export function resourceRoom(
  pipe: MediaPipe,
  createPreview: (w: number, h: number) => Preview,
  core: SessionExports,
  dirty: () => void,
  pane: (port: number) =>
    | {
        handle: number;
        texW: number;
        texH: number;
        w: number;
        h: number;
        publishedLive: boolean;
        epoch: number;
      }
    | undefined,
  all: Parameters<typeof replay>[1],
  upstream: Parameters<typeof visualPlan>[2],
  createTarget: Parameters<typeof replay>[0],
  mixer: () => AudioWorkletNode | null,
  ownsMixer: boolean,
  muteLocal: (mute: boolean) => void,
) {
  let preview: Preview | undefined, decoder: VideoDecoder | undefined;
  let signalSend = false,
    signalReceive = true;
  let player: ReturnType<typeof replay> | undefined,
    rendered: Shared | undefined;
  const plan = () => visualPlan(all()[output], all(), upstream);
  let adaptive = true,
    pipeline = false;
  const staged = (t: Sender) => pipeline || t.pacing.staged;
  let cpuCapture = false,
    cpuUpload = false;
  let movie: Sender["movie"],
    publishingMovie = false,
    soundtrack = false;
  const timing = {
    switches: 0,
    compressed: 0,
    duplicates: 0,
    replays: 0,
    signals: 0,
    ticks: 0,
    blocked: 0,
    busy: 0,
    cpuCapture: 0,
    canvas: 0,
    external: 0,
    cpuUpload: 0,
    readMs: 0,
    encodeMs: 0,
    ackMs: 0,
    acks: 0,
    decodeMs: 0,
  };
  const stats = {
    timing,
    width: 0,
    height: 0,
    hz: 0,
    codec: "",
    name: "",
    online: false,
    offer: 0,
    want: 0,
    active: 0,
    peers: {} as Record<number, number>,
    sources: [0, 0],
    sent: [0, 0],
    received: [0, 0],
    dropped: [0, 0],
    videoBytes: 0,
    tapDrops: 0,
    mediaBytes: [0, 0],
    localUnits: [0, 0],
    pulses: [0, 0],
    matched: [false, false],
    epochs: [0, 0],
    position: [0, 0],
    lastPCM: 0,
    profiles: {} as Record<number, number[]>,
  };
  const stream = channel(pipe);
  const tracks = new Map<number, Sender>();
  const grants = [0, 0],
    last = ["", "", "", ""];
  let opus: ReturnType<typeof movieAudio> | undefined,
    canEncodeOpus = false,
    canOpus = false;
  let shortEncoder = false,
    receiveFrames = 960;
  function audioOffer(local: boolean) {
    const supportsOpus = local ? canEncodeOpus : canOpus;
    const ptr = core.wire_audio(
      +supportsOpus,
      Number(!local || !supportsOpus || shortEncoder),
    );
    return Array.from(new Uint32Array(core.memory.buffer, ptr, 4));
  }
  const identities: (Uint8Array | undefined)[] = [];
  const localBusy = [false, false];
  const localFrames = new Set<number>();
  function answer(k: number) {
    const id = identities[k];
    if (!id || !grants[k]) return;
    stats.matched[k] = !!movie && matches(movie.id, id);
    core.wire_movie_follow(k, 0, 0, 0);
    send(header(HAVE, k, 0, grants[k], [Number(stats.matched[k])]));
  }
  function playPCM(samples: Float32Array, ms: number, epoch: number) {
    if (!speaker || !(stats.want & 2)) return;
    if (stats.epochs[1] !== epoch) speaker.port.postMessage({ type: "reset" });
    stats.epochs[1] = epoch;
    stats.position[1] = ms;
    speaker.port.postMessage({ type: "pcm", samples, channels: 2 }, [
      samples.buffer,
    ]);
    stats.received[1]++;
    stats.lastPCM = performance.now();
  }
  async function playLocal(k: number, now: number) {
    const file = movie,
      id = grants[k];
    if (!file || !stats.matched[k] || localBusy[k] || !id) return;
    localBusy[k] = true;
    try {
      for (;;) {
        const unit = await file.read(k, 0, 0, 0, now, true);
        if (!unit || file !== movie || grants[k] !== id || !stats.matched[k])
          break;
        if (k) {
          opus?.push(unit.bytes.buffer, unit.ms, unit.epoch, unit.discard);
        } else if (decoder?.state === "configured") {
          stats.epochs[0] = unit.epoch;
          stats.position[0] = unit.ms;
          const timestamp = Math.round(performance.now() * 1000);
          localFrames.add(timestamp);
          decoder.decode(
            new EncodedVideoChunk({ type: "key", timestamp, data: unit.bytes }),
          );
        }
        stats.localUnits[k]++;
        if (!k) break;
      }
    } catch (e) {
      if (id === grants[k] && file === movie) {
        console.warn("Local playback unavailable", String(e));
        stats.matched[k] = false;
        send(header(HAVE, k, 0, id, [0]));
      }
    } finally {
      localBusy[k] = false;
    }
  }
  let tap: AudioWorkletNode | undefined, speaker: AudioWorkletNode | undefined;
  let input = -1,
    output = -1,
    socket = 0,
    visible = false,
    formats = pixels;
  let displayHz = 0,
    lastFrame = 0;
  const intervals: number[] = [];
  function send(b: ArrayBuffer) {
    void stream.send(b).catch(() => stream.close());
  }
  function post(
    t: Sender,
    data: Uint8Array,
    key = false,
    block = 0,
    epoch = 0,
  ) {
    if (!stats.online || !tracks.has(t.id) || !(stats.offer & (1 << t.k)))
      return;
    if (t.pending >= t.credit) {
      if (t.k === 1) {
        if (t.delayed.length >= t.credit) {
          t.delayed.shift();
          stats.dropped[1]++;
        }
        t.delayed.push(data);
        return;
      }
      stats.dropped[t.k]++;
      return;
    }
    if (!t.k) {
      stats.videoBytes += data.length;
      t.stamps.push(performance.now());
    }
    t.pending++;
    stats.sent[t.k]++;
    send(
      header(
        DATA,
        t.k,
        0,
        t.id,
        [data.length, Number(key), block, epoch],
        data,
      ),
    );
  }
  const stopTap = () => {
    if (!tap) return;
    tap.port.onmessage = null;
    mixer()?.disconnect(tap);
    tap.disconnect();
    tap = undefined;
  };
  const stopSpeaker = () => {
    speaker?.disconnect();
    speaker = undefined;
  };
  function sendMix(t: Sender, block: Int16Array<ArrayBuffer>) {
    if (t.codec !== OPUS) {
      post(t, new Uint8Array(block.buffer));
      return;
    }
    if (!canEncodeOpus) return;
    const disable = (error: unknown) => {
      if (tracks.get(t.id) !== t) return;
      console.warn("Stitch Opus encoder unavailable", String(error));
      if (t.hz === 400) shortEncoder = false;
      else canEncodeOpus = false;
      sync();
    };
    try {
      if (!t.audioEncoder) {
        t.audioEncoder = new AudioEncoder({
          output(chunk) {
            if (tracks.get(t.id) !== t || soundtrack) return;
            const packet = new Uint8Array(chunk.byteLength);
            chunk.copyTo(packet);
            post(t, packet);
          },
          error: disable,
        });
        t.audioEncoder.configure(liveEncoder(t.hz));
        t.audioFrames = 0;
      }
      const timestamp = t.audioFrames! * (1000000 / t.hz);
      t.audioFrames!++;
      if (t.audioEncoder.encodeQueueSize >= t.credit) {
        stats.dropped[1]++;
        return;
      }
      const audioFrame = new AudioData({
        format: "s16",
        sampleRate: 48000,
        numberOfChannels: 2,
        numberOfFrames: block.length / 2,
        timestamp,
        data: block,
      });
      try {
        t.audioEncoder.encode(audioFrame);
      } finally {
        audioFrame.close();
      }
    } catch (error) {
      disable(error);
    }
  }
  function refreshAudio() {
    const node = mixer();
    if (soundtrack || !(stats.active & stats.offer & 2)) stopTap();
    if (!(stats.want & 2)) stopSpeaker();
    if (!node) return;
    if (
      node.context.sampleRate === 48000 &&
      !soundtrack &&
      !tap &&
      stats.active & stats.offer & 2
    ) {
      tap = new AudioWorkletNode(node.context, "stitch-mix-tap", {
        numberOfInputs: 1,
        numberOfOutputs: 0,
      });
      tap.port.onmessage = ({
        data,
      }: {
        data: { block: Int16Array<ArrayBuffer>; dropped: number };
      }) => {
        stats.tapDrops += data.dropped;
        for (const t of tracks.values()) {
          if (t.k !== 1 || t.movie || core.wire_media(8)) continue;
          t.audioPacket ??= new AudioPacket(96000 / t.hz);
          const packet = t.audioPacket.push(data.block);
          if (packet) sendMix(t, packet);
        }
        tap?.port.postMessage(true);
      };
      node.connect(tap);
    }
    if (!speaker && grants[1] && stats.want & 2) {
      speaker = new AudioWorkletNode(node.context, "fb-host-audio-sink", {
        numberOfInputs: 0,
        outputChannelCount: [2],
      });
      speaker.connect(node.context.destination);
    }
  }
  function sync() {
    if (!stats.online) return;
    output = core.wire_media(0);
    publishingMovie = !!movie && !!core.wire_media(7);
    soundtrack = !!movie && !!core.wire_media(8);
    const next = core.wire_media(2);
    if (next !== input) visible = false;
    input = next;
    socket = core.wire_media(4);
    stats.offer =
      Number(output >= 0 || publishingMovie) +
      (ownsMixer || soundtrack ? 2 * core.wire_media(1) : 0);
    stats.want = Number(input >= 0) + 2 * core.wire_media(3);
    const outgoing = signalSend && output >= 0 ? (plan()?.codec ?? 0) : 0;
    for (const op of [OFFER, REQUEST]) {
      const local = op === OFFER;
      const slot = pane(local ? output : input);
      const w = local ? slot?.texW : slot?.w,
        h = local ? slot?.texH : slot?.h;
      for (let k = 0; k < 2; k++) {
        const peer = local ? 0 : core.wire_media(5 + k) >>> 0;
        if (!local) stats.sources[k] = peer;
        const enabled = (local ? stats.offer : stats.want) & (1 << k);
        const p = !enabled
          ? []
          : k
            ? local && soundtrack && movie
              ? [48000, 2, 50, movie.sound]
              : audioOffer(local)
            : local && publishingMovie && movie
              ? [movie.w, movie.h, movie.hz, movie.format]
              : w && h && displayHz
                ? [
                    w,
                    h,
                    displayHz,
                    core.wire_formats(
                      formats & vp8 ? 1 : 0,
                      Number(local ? signalSend : signalReceive),
                      Number(!local),
                      outgoing,
                    ),
                  ]
                : [];
        const index = local ? k : 2 + k;
        const signature = [peer, ...p].join("/");
        if (last[index] !== signature) {
          last[index] = signature;
          send(header(op, k, peer, 0, p));
        }
      }
    }
    refreshAudio();
  }
  // Local operator commands use the same revision, permissions and graph
  // validation as the Stitch terminal. No automatic publication on join.
  function patch(command: string) {
    if (!stats.online) throw Error("No live resource stream");
    const cmd = new TextEncoder().encode(command);
    const ptr = core.wire_command(cmd.length + 8);
    if (!ptr) throw Error("Cannot allocate patch");
    const mem = new Uint8Array(core.memory.buffer);
    mem.copyWithin(ptr, core.wire_image(), core.wire_image() + 8);
    mem.set(cmd, ptr + 8);
    const n = core.wire_submit(1);
    const reply = new TextDecoder().decode(
      new Uint8Array(core.memory.buffer, core.wire_reply(), n),
    );
    dirty();
    return reply;
  }
  function remove(id: number) {
    const t = tracks.get(id);
    if (!t) return;
    tracks.delete(id);
    delete stats.profiles[id];
    if (t.audioEncoder?.state === "configured") t.audioEncoder.close();
    if (t.encoder?.state === "configured") t.encoder.close();
    if (!t.busy) t.preview?.destroy();
  }
  function fallback(e: unknown) {
    console.warn("Stitch VP8 unavailable", String(e));
    formats = pixels;
    sync();
  }
  async function frame(t: Sender, now: number) {
    if (t.movie) {
      const file = t.movie;
      if (file !== movie || t.waiting || !core.wire_media(7 + t.k)) return;
      if (t.local) {
        if (core.wire_movie_pulse(t.epoch ?? 0, t.cursor ?? 0, now)) {
          t.epoch = core.wire_movie_info(3);
          t.cursor = core.wire_movie_info(13);
          send(header(CLOCK, t.k, 0, t.id, [t.cursor, 0, 0, t.epoch]));
        }
        return;
      }
      t.busy++;
      try {
        do {
          const unit = await file.read(
            t.k,
            t.epoch ?? 0,
            t.cursor ?? 0,
            t.floor ?? 0,
            now,
          );
          if (
            !unit ||
            file !== movie ||
            !core.wire_media(7 + t.k) ||
            tracks.get(t.id) !== t
          )
            return;
          t.epoch = unit.epoch;
          t.cursor = unit.next;
          t.floor = unit.floor;
          post(t, unit.bytes, !t.k || unit.discard, unit.ms + 1, unit.epoch);
          if (!t.k) timing.compressed++;
        } while (t.k && t.pending < t.credit);
      } catch (e) {
        t.due = Infinity;
        console.warn("Movie stopped", String(e));
      } finally {
        t.busy--;
      }
      return;
    }
    const slot = pane(output);
    if (!slot?.publishedLive || !stats.online || !tracks.has(t.id)) return;
    const { handle, epoch } = slot;
    t.busy++;
    t.due = advanceDeadline(t.due, now, t.hz);
    try {
      if (t.codec === SIGNAL || t.codec === FILTERED) {
        const source = plan();
        if (!source || source.codec !== t.codec) return;
        const packet = await parameters(source);
        if (pane(output)?.epoch === epoch && signalSend) {
          if (t.previous?.every((v, i) => v === packet[i])) {
            timing.duplicates++;
            return;
          }
          t.previous = packet;
          post(t, packet);
          timing.signals++;
        }
        return;
      }
      t.preview ??= createPreview(t.w, t.h);
      const start = performance.now();
      let captured: VideoFrame | undefined;
      if (t.codec === vp8 && !cpuCapture && !staged(t)) {
        try {
          captured = t.preview.capture(handle, Math.round(now * 1000));
        } catch (e) {
          cpuCapture = true;
          console.warn("Canvas capture unavailable", String(e));
        }
      }
      const raw = captured
        ? undefined
        : await t.preview.read(
            handle,
            staged(t) && t.codec === vp8 ? Math.round(now * 1000) : undefined,
          );
      const mapped = raw && !(raw instanceof Uint8Array);
      const bytes = raw instanceof Uint8Array ? raw : undefined;
      if (mapped) captured = raw;
      if (now <= (t.submitted ?? -Infinity)) {
        captured?.close();
        stats.dropped[0]++;
        return;
      }
      if (
        (!bytes && !captured) ||
        pane(output)?.epoch !== epoch ||
        !tracks.has(t.id)
      ) {
        captured?.close();
        return;
      }
      timing.readMs += performance.now() - start;
      if (captured && !mapped) timing.canvas++;
      else timing.cpuCapture++;
      if (t.codec === vp8) {
        if (!t.encoder) {
          t.encoder = new VideoEncoder({
            output(chunk) {
              // Realtime encoders can skip frames. Resolve all submitted
              // timestamps through this output in low-delay order.
              for (const stamp of t.encoding)
                if (stamp <= chunk.timestamp) t.encoding.delete(stamp);
              const age = performance.now() - chunk.timestamp / 1000;
              timing.encodeMs += age;
              // Some browser encoders synchronously download canvas frames.
              // Try staging only after a full second over the grant's budget.
              if (
                adaptive &&
                !t.pacing.staged &&
                !cpuCapture &&
                sampleCapture(
                  t.pacing,
                  performance.now(),
                  age,
                  (t.credit * 1000) / t.hz,
                )
              )
                timing.switches++;
              const data = new Uint8Array(chunk.byteLength);
              chunk.copyTo(data);
              if (data.length > t.w * t.h * 4) {
                fallback("expanded keyframe");
                return;
              }
              post(t, data, chunk.type === "key");
            },
            error: fallback,
          });
          t.encoder.configure({
            codec: "vp8",
            width: t.w,
            height: t.h,
            framerate: t.hz,
            latencyMode: "realtime",
            bitrate: Math.ceil(t.w * t.h * t.hz * 0.3),
          });
        }
        const f =
          captured ??
          new VideoFrame(bytes!, {
            format: "RGBA",
            codedWidth: t.w,
            codedHeight: t.h,
            timestamp: Math.round(now * 1000),
          });
        try {
          t.submitted = now;
          t.encoder.encode(f, { keyFrame: !t.started });
          t.started = true;
          t.encoding.add(f.timestamp);
          // Flush only if the codec consumes the entire credit window.
          if (t.encoding.size === t.credit) {
            await t.encoder.flush();
            t.encoding.clear();
          }
        } finally {
          f.close();
        }
      } else {
        const data = await encode(bytes!);
        if (pane(output)?.epoch === epoch) post(t, data);
      }
    } finally {
      t.busy--;
      if (!t.busy && !tracks.has(t.id)) t.preview?.destroy();
    }
  }
  let timer = 0;
  function tick(now: number) {
    if (!stats.online) return;
    timer = requestAnimationFrame(tick);
    timing.ticks++;
    // Startup stalls distort the mean permanently. Estimate the actual
    // refresh interval from the median of the first positive deltas.
    if (!displayHz && lastFrame && now > lastFrame) {
      intervals.push(now - lastFrame);
      if (intervals.length === 13) {
        intervals.sort((a, b) => a - b);
        displayHz = Math.max(1, Math.round(1000 / intervals[6]));
      }
    }
    lastFrame = now;
    if (movie) {
      core.wire_movie_tick(now);
      void playLocal(0, now);
      void playLocal(1, now);
    }
    sync();
    muteLocal(!!speaker);
    for (const t of tracks.values()) {
      if ((t.k && !t.movie) || !(stats.offer & (1 << t.k)) || now + 0.5 < t.due)
        continue;
      if (t.busy && (!staged(t) || t.movie || t.codec !== vp8)) {
        timing.busy++;
        continue;
      }
      if (t.busy + t.pending + t.encoding.size >= t.credit) {
        timing.blocked++;
        continue;
      }
      void frame(t, now).catch(
        (e) =>
          tracks.has(t.id) && (t.codec === vp8 ? fallback(e) : stream.close()),
      );
    }
  }
  function ack(k: number, id: number) {
    if (stats.online && id === grants[k]) send(header(ACK, k, 0, id));
  }
  function display(id: number, b: ArrayBuffer, local = false) {
    if (!stats.online || id !== grants[0]) return;
    if (input >= 0) {
      preview?.write(b);
      visible = true;
      stats.received[0]++;
    }
    if (!local) ack(0, id);
  }
  async function join() {
    try {
      canOpus =
        typeof AudioDecoder !== "undefined" &&
        !!(await AudioDecoder.isConfigSupported(opusConfig)).supported;
    } catch {
      canOpus = false;
    }
    try {
      canEncodeOpus =
        typeof AudioEncoder !== "undefined" &&
        !!(await AudioEncoder.isConfigSupported(liveEncoder(50))).supported;
    } catch {
      canEncodeOpus = false;
    }
    if (canEncodeOpus) {
      try {
        const probe = await AudioEncoder.isConfigSupported(liveEncoder(400));
        const config = probe.config as ReturnType<typeof liveEncoder>;
        shortEncoder =
          !!probe.supported && config?.opus?.frameDuration === 2500;
      } catch {
        shortEncoder = false;
      }
    }
    if (
      typeof VideoEncoder !== "undefined" &&
      typeof VideoDecoder !== "undefined"
    ) {
      try {
        if (
          (
            await VideoEncoder.isConfigSupported({
              codec: "vp8",
              width: 640,
              height: 360,
              latencyMode: "realtime",
            })
          ).supported &&
          (await VideoDecoder.isConfigSupported({ codec: "vp8" })).supported
        )
          formats |= vp8;
      } catch {
        formats = pixels;
      }
    }
    const { peer, sound } = await openMediaStreams(stream, pipe.audio);
    try {
      const names = new TextEncoder().encode("roomroom");
      const ptr = core.wire_transfer(names.length);
      new Uint8Array(core.memory.buffer, ptr, names.length).set(names);
      if (!core.wire_room(4)) throw Error("Invalid resource names");
      stats.name = "player" + peer;
      stats.online = true;
      dirty();
      timer = requestAnimationFrame(tick);
      if (!sound) return await receive(stream, false);
      await Promise.race([receive(stream, false), receive(sound, true)]);
    } finally {
      sound?.close();
    }
  }
  async function receive(
    source: ReturnType<typeof channel>,
    audioOnly: boolean,
  ) {
    let first = true;
    let delivery = Promise.resolve();
    for (;;) {
      const view = new DataView(await source.read(headerSize));
      const [op, k, peer, id, w, h, hz, codec] = Array.from(
        { length: 8 },
        (_, i) => view.getUint32(i * 4, true),
      );
      if (
        k > 1 ||
        (audioOnly && (k !== 1 || ![MOUNT, DATA, IDENTIFY, CLOCK].includes(op)))
      )
        throw Error("Invalid track");
      if (op === OFFER) {
        const bits =
          ((stats.peers[peer] || 0) & ~(1 << k)) | (Number(!!w) << k);
        if (bits) stats.peers[peer] = bits;
        else delete stats.peers[peer];
        core.wire_offer(peer, bits);
        dirty();
        continue;
      }
      if (op === IDENTIFY) {
        const digest = new Uint8Array(await source.read(32));
        if (id === grants[k]) {
          identities[k] = digest;
          answer(k);
        }
        continue;
      }
      if (op === HAVE) {
        const t = tracks.get(id);
        if (t?.movie) {
          t.waiting = false;
          t.local = !!w;
          t.cursor = t.floor = t.epoch = 0;
        }
        continue;
      }
      if (op === CLOCK) {
        if (id === grants[k] && stats.matched[k]) {
          core.wire_movie_follow(k, codec, w, performance.now());
          stats.pulses[k]++;
        }
        continue;
      }
      if (
        k &&
        (op === START || op === MOUNT) &&
        (w || h || hz || codec) &&
        !core.wire_audio_grant(w, h, hz, codec)
      )
        throw Error("Invalid audio grant");
      if (op === START) {
        remove(id);
        if (w) {
          tracks.set(id, {
            id,
            k,
            w,
            h,
            hz,
            codec,
            pacing: { since: 0, count: 0, total: 0, staged: false },
            pending: 0,
            movie: k
              ? soundtrack
                ? movie
                : undefined
              : !k &&
                  publishingMovie &&
                  movie &&
                  codec === vp8 &&
                  w === movie.w &&
                  h === movie.h &&
                  hz <= movie.hz
                ? movie
                : undefined,
            credit: core.wire_window(k, w, h, hz),
            delayed: [],
            encoding: new Set<number>(),
            busy: 0,
            due: -Infinity,
            stamps: [],
          });
          const t = tracks.get(id)!;
          if (t.movie) {
            t.waiting = true;
            send(header(IDENTIFY, k, 0, id, [], t.movie.id));
          }
          stats.profiles[id] = [peer, k, w, h, hz, codec];
        }
        stats.active = 0;
        for (const t of tracks.values()) stats.active |= 1 << t.k;
        refreshAudio();
        continue;
      }
      if (op === MOUNT) {
        grants[k] = w ? id : 0;
        identities[k] = undefined;
        stats.matched[k] = false;
        core.wire_movie_follow(k, 0, 0, 0);
        stats.epochs[k] = stats.position[k] = 0;
        if (k) {
          receiveFrames = w ? w / hz : 960;
          opus?.close();
          opus =
            w && codec === OPUS
              ? movieAudio(
                  playPCM,
                  (e) => {
                    console.warn("Opus failed", String(e));
                    stream.close();
                  },
                  receiveFrames,
                )
              : undefined;
          stopSpeaker();
          stats.lastPCM = 0;
          refreshAudio();
          continue;
        }
        visible = false;
        player?.destroy();
        player = undefined;
        rendered = undefined;
        preview?.destroy();
        preview = undefined;
        localFrames.clear();
        if (decoder?.state === "configured") decoder.close();
        decoder = undefined;
        if (!w) continue;
        Object.assign(stats, {
          width: w,
          height: h,
          hz,
          codec:
            codec === vp8
              ? "vp8"
              : codec === SIGNAL
                ? "signal"
                : codec === FILTERED
                  ? "filtered"
                  : "delta",
        });
        if (codec === SIGNAL || codec === FILTERED) {
          if (!signalReceive) throw Error("Unexpected visual track");
          player = replay(createTarget, all, w, h, codec);
          continue;
        }
        preview = createPreview(w, h);
        if (codec === vp8) {
          first = true;
          decoder = new VideoDecoder({
            output(f) {
              if (id !== grants[0]) {
                f.close();
                return;
              }
              if (f.codedWidth !== w || f.codedHeight !== h) {
                f.close();
                fallback("Unexpected size");
                return;
              }
              const local = localFrames.delete(f.timestamp);
              timing.decodeMs += performance.now() - f.timestamp / 1000;
              if (!cpuUpload && preview) {
                try {
                  preview.upload(f);
                  timing.external++;
                  f.close();
                  visible = true;
                  stats.received[0]++;
                  if (!local) ack(0, id);
                  return;
                } catch (e) {
                  cpuUpload = true;
                  console.warn("External upload unavailable", String(e));
                }
              }
              timing.cpuUpload++;
              const dst = new ArrayBuffer(w * h * 4);
              delivery = delivery
                .then(async () => {
                  try {
                    await f.copyTo(dst, { format: "RGBA" });
                    display(id, dst, local);
                  } finally {
                    f.close();
                  }
                })
                .catch(fallback);
            },
            error: fallback,
          });
          decoder.configure({
            codec: "vp8",
            codedWidth: w,
            codedHeight: h,
            optimizeForLatency: true,
          });
        }
        continue;
      }
      if (op === ACK) {
        const t = tracks.get(id);
        if (t && t.pending) {
          t.pending--;
          if (!t.k) {
            timing.acks++;
            timing.ackMs += performance.now() - t.stamps.shift()!;
          }
          if (t.delayed.length && !core.wire_media(8))
            post(t, t.delayed.shift()!);
        }
        continue;
      }
      if (
        op !== DATA ||
        !id ||
        id !== grants[k] ||
        !w ||
        (k
          ? opus
            ? w > 1275
            : w !== 4 * receiveFrames
          : w > stats.width * stats.height * 4)
      )
        throw Error("Invalid payload");
      const bytes = await source.read(w);
      stats.mediaBytes[k] += w;
      if (hz && codec && !k) {
        stats.epochs[k] = codec;
        stats.position[k] = hz - 1;
      }
      if (!k) {
        if (player) {
          const target = player;
          delivery = delivery
            .then(async () => {
              if (id !== grants[0] || !signalReceive) return;
              const renderedFrame = await target.render(bytes);
              if (!renderedFrame || id !== grants[0]) return;
              rendered = renderedFrame;
              timing.replays++;
              visible = true;
              stats.received[0]++;
              ack(0, id);
            })
            .catch((e) => {
              if (id !== grants[0]) return;
              console.warn("Visual plan unavailable", String(e));
              signalReceive = false;
              sync();
            });
        } else if (decoder) {
          if (decoder.state !== "configured") continue;
          decoder.decode(
            new EncodedVideoChunk({
              type: first || h ? "key" : "delta",
              timestamp: Math.round(performance.now() * 1000),
              data: bytes,
            }),
          );
          first = false;
        } else {
          const size = stats.width * stats.height * 4;
          delivery = delivery
            .then(async () => display(id, await decode(bytes, size)))
            .catch(() => stream.close());
        }
      } else {
        if (opus) opus.push(bytes, hz ? hz - 1 : 0, codec, !!h);
        else
          playPCM(
            Float32Array.from(new Int16Array(bytes), (v) => v / 32768),
            0,
            0,
          );
        ack(k, id);
      }
    }
  }
  function leave() {
    if (stats.online)
      for (const op of [REQUEST, OFFER])
        for (const k of [0, 1]) send(header(op, k));
  }
  window.addEventListener("pagehide", leave, { once: true });
  void join()
    .catch((e) => console.warn("Stitch resource link closed", String(e)))
    .finally(() => {
      window.removeEventListener("pagehide", leave);
      stats.online = false;
      stats.active = 0;
      visible = false;
      cancelAnimationFrame(timer);
      for (const id of tracks.keys()) remove(id);
      if (decoder?.state === "configured") decoder.close();
      stopTap();
      opus?.close();
      stopSpeaker();
      muteLocal(false);
      stream.close();
      player?.destroy();
      preview?.destroy();
      core.wire_room(0);
      dirty();
    });
  return {
    stats,
    async mountMovie(file?: File) {
      if (!stats.online || (!file && !core.wire_movie(0)))
        throw Error("Cannot mount movie");
      movie = file ? await openMovie(file, core) : undefined;
      answer(0);
      answer(1);
      dirty();
      sync();
    },
    shareSignal(allow: boolean) {
      signalSend = allow;
      sync();
    },
    study(mode: string) {
      adaptive = mode === "auto" || mode === "signal";
      signalSend = mode === "signal";
      signalReceive = mode === "auto" || signalSend;
      pipeline = mode === "pipe";
      cpuCapture = pipeline || mode === "cpu" || mode === "upload";
      cpuUpload = mode === "cpu" || mode === "capture";
    },
    sync,
    patch,
    select(image: number, audio: number) {
      if (!stats.online) throw Error("No room");
      core.wire_select(image, audio);
      dirty();
    },
    sample(port: number) {
      if (visible && input === port && rendered)
        return { socket, sample: rendered };
      if (visible && input === port && preview)
        return { socket, sample: preview.sample };
    },
  };
}
