import { AudioChip, AudioRing, type ChipMessage } from "./audio-chip.ts";
declare const sampleRate: number;
declare const currentTime: number;
declare abstract class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(
  name: string,
  processor: typeof FbHostAudioSink | typeof Speech | typeof MixTap,
): void;
type Message =
  | ChipMessage
  | { type: "ring"; buffer?: SharedArrayBuffer }
  | { type: "reset" }
  | { type: "pcm"; samples: Float32Array; channels: number };
/*
 * audio-worklet.js - stereo 48 kHz sink for the shared mixer and legacy PCM
 *
 * Accepts transferable interleaved Float32Array PCM chunks (1 or 2 channels at
 * 48000 Hz from FE_CMD_AUDIO_PCM_PUSH), buffers in an 8192-frame stereo ring,
 * and linearly resamples 48000 Hz to AudioContext sampleRate (e.g. 44.1 / 48 kHz).
 */
class FbHostAudioSink extends AudioWorkletProcessor {
  local = new AudioChip();
  ring?: AudioRing;

  cap = 8192;
  mask = this.cap - 1;
  ringL = new Float32Array(this.cap);
  ringR = new Float32Array(this.cap);
  rd = 0;
  wr = 0;
  queued = 0;
  phase = 0;
  target = 1920;
  max = 4800;
  xfade = 64;
  buffering = true;
  lastL = 0;
  lastR = 0;
  step = 48000 / sampleRate;

  constructor() {
    super();
    this.port.addEventListener("message", (ev: MessageEvent<Message>) => {
      const msg = ev.data;
      if (!msg) return;
      if (msg.type === "ring") {
        this.ring = msg.buffer ? new AudioRing(msg.buffer) : undefined;
        return;
      }
      if (msg.type === "chip" || msg.type === "patch") {
        if (!this.local.install(msg))
          this.port.postMessage({
            type: "rejected",
            reason: String(this.local.loadError ?? "Invalid patch"),
          });
        return;
      }
      if (
        msg.type === "clock" ||
        msg.type === "locate" ||
        msg.type === "midi" ||
        msg.type === "typing" ||
        msg.type === "monitor"
      ) {
        this.local.control(msg, this.port, {}, true);
        return;
      }
      if (msg.type === "reset") {
        this.rd = 0;
        this.wr = 0;
        this.queued = 0;
        this.phase = 0;
        this.buffering = true;
        this.lastL = 0;
        this.lastR = 0;
        return;
      }
      if (msg.type !== "pcm" || !msg.samples) return;
      const src = msg.samples;
      const ch = msg.channels === 1 ? 1 : 2;
      const frames = (src.length / ch) | 0;
      for (let i = 0; i < frames; i++) {
        const l = ch === 1 ? src[i] : src[i * 2];
        const r = ch === 1 ? l : src[i * 2 + 1];
        this.ringL[this.wr] = l;
        this.ringR[this.wr] = r;
        this.wr = (this.wr + 1) & this.mask;
        if (this.queued < this.cap) {
          this.queued++;
        } else {
          this.rd = (this.rd + 1) & this.mask;
        }
      }
      if (this.queued > this.max) {
        const drop = this.queued - this.target;
        const oldRd = this.rd;
        const newRd = (this.rd + drop) & this.mask;
        const n = Math.min(this.xfade, this.target);
        for (let i = 0; i < n; i++) {
          const t = i / n;
          const aL = this.ringL[(oldRd + i) & this.mask];
          const bL = this.ringL[(newRd + i) & this.mask];
          const aR = this.ringR[(oldRd + i) & this.mask];
          const bR = this.ringR[(newRd + i) & this.mask];
          this.ringL[(newRd + i) & this.mask] = aL * (1 - t) + bL * t;
          this.ringR[(newRd + i) & this.mask] = aR * (1 - t) + bR * t;
        }
        this.rd = newRd;
        this.queued -= drop;
      }
    });
    this.port.start();
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]) {
    const out = outputs[0];
    if (!out || out.length === 0) return true;
    const outL = out[0];
    const outR = out.length > 1 ? out[1] : null;
    this.mixPCM(outL, outR);
    if (this.ring) {
      this.ring.mix(outL, outR);
      return true;
    }
    const dsp = this.local.chip,
      pcm = this.local.samples;
    if (dsp && pcm) {
      for (let start = 0; start < outL.length; start += 128) {
        const count = Math.min(128, outL.length - start);
        dsp.present(currentTime * 1000 + start / 48);
        dsp.pull_at(count, currentTime * 1000 + (start - count) / 48);
        for (let j = 0; j < count; j++) {
          outL[start + j] = Math.max(
            -1,
            Math.min(1, outL[start + j] + pcm[2 * j]),
          );
          if (outR)
            outR[start + j] = Math.max(
              -1,
              Math.min(1, outR[start + j] + pcm[2 * j + 1]),
            );
        }
      }
    }
    return true;
  }

  mixPCM(outL: Float32Array, outR: Float32Array | null) {
    const len = outL.length;

    if (this.buffering) {
      if (this.queued < this.target) {
        for (let i = 0; i < len; i++) {
          this.lastL *= 0.96;
          this.lastR *= 0.96;
          outL[i] = this.lastL;
          if (outR) outR[i] = this.lastR;
        }
        return true;
      }
      this.buffering = false;
    }

    for (let i = 0; i < len; i++) {
      if (this.queued >= 2) {
        const idx0 = this.rd;
        const idx1 = (this.rd + 1) & this.mask;
        const f = this.phase;
        this.lastL =
          this.ringL[idx0] + (this.ringL[idx1] - this.ringL[idx0]) * f;
        this.lastR =
          this.ringR[idx0] + (this.ringR[idx1] - this.ringR[idx0]) * f;
        outL[i] = this.lastL;
        if (outR) outR[i] = this.lastR;

        this.phase += this.step;
        const adv = this.phase | 0;
        if (adv > 0) {
          this.phase -= adv;
          if (adv >= this.queued) {
            this.rd = (this.rd + this.queued) & this.mask;
            this.queued = 0;
            this.phase = 0;
          } else {
            this.rd = (this.rd + adv) & this.mask;
            this.queued -= adv;
          }
        }
      } else if (this.queued === 1) {
        this.lastL = this.ringL[this.rd];
        this.lastR = this.ringR[this.rd];
        this.rd = (this.rd + 1) & this.mask;
        this.queued = 0;
        this.phase = 0;
        outL[i] = this.lastL;
        if (outR) outR[i] = this.lastR;
      } else {
        this.lastL *= 0.96;
        this.lastR *= 0.96;
        outL[i] = this.lastL;
        if (outR) outR[i] = this.lastR;
        this.buffering = true;
      }
    }
    return true;
  }
}

// The tap is downstream of the local chip only. Received sound never
// re-enters this stream. Drop a block if the UI hasn't consumed the last one.
class MixTap extends AudioWorkletProcessor {
  dropped = 0;
  block = new Int16Array(120 * 2);
  pos = 0;
  pending = 0;
  constructor() {
    super();
    this.port.addEventListener("message", () => {
      this.pending--;
    });
    this.port.start();
  }
  process(inputs: Float32Array[][]) {
    const [l, r = l] = inputs[0];
    if (!l) return true;
    for (let i = 0; i < l.length; i++) {
      this.block[this.pos++] = Math.max(-1, Math.min(1, l[i])) * 32767;
      this.block[this.pos++] = Math.max(-1, Math.min(1, r[i])) * 32767;
      if (this.pos === this.block.length) {
        if (this.pending < 32) {
          this.port.postMessage({ block: this.block, dropped: this.dropped });
          this.dropped = 0;
          this.pending++;
        } else this.dropped++;
        this.pos = 0;
      }
    }
    return true;
  }
}
registerProcessor("stitch-mix-tap", MixTap);
registerProcessor("fb-host-audio-sink", FbHostAudioSink);

// Integrate one 16 kHz sample per three input samples in the 48 kHz graph.
class Speech extends AudioWorkletProcessor {
  frame = new Int16Array(320);
  cursor = 0;
  sum = 0;
  count = 0;
  process(inputs: Float32Array[][]) {
    const channel = inputs[0]?.[0];
    if (!channel) return true;
    for (const value of channel) {
      this.sum += value;
      if (++this.count !== 3) continue;
      this.frame[this.cursor++] = Math.round(
        32767 * Math.max(-1, Math.min(1, this.sum / 3)),
      );
      this.sum = this.count = 0;
      if (this.cursor === this.frame.length) {
        this.port.postMessage(this.frame.buffer, [this.frame.buffer]);
        this.frame = new Int16Array(320);
        this.cursor = 0;
      }
    }
    return true;
  }
}
registerProcessor("fb-speech", Speech);
