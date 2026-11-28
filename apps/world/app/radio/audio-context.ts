import { localEpochToAudioTime } from "./audio-timeline.ts";

function isAudioContextPaused(state: string | undefined | null): boolean {
  return state === "suspended" || state === "interrupted";
}

export class RadioAudioContextManager {
  private context: AudioContext | null = null;
  private volumeGain: GainNode | null = null;
  private playbackGate: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private wakeLock: WakeLockSentinel | null = null;
  private connectedMedia = new WeakSet<HTMLMediaElement>();
  private pendingMedia = new Set<HTMLMediaElement>();
  private masterGain = 1;

  isSuspended(): boolean {
    return !this.context || isAudioContextPaused(this.context.state);
  }

  getContext(): AudioContext {
    if (!this.context || this.context.state === "closed") {
      this.context = new AudioContext();
      this.volumeGain = this.context.createGain();
      this.playbackGate = this.context.createGain();
      this.analyser = this.context.createAnalyser();
      this.analyser.fftSize = 1024;
      this.analyser.minDecibels = -90;
      this.analyser.maxDecibels = -24;
      this.analyser.smoothingTimeConstant = 0.78;
      this.volumeGain.gain.value = this.masterGain;
      this.playbackGate.gain.value = 1;
      this.volumeGain.connect(this.playbackGate);
      this.playbackGate.connect(this.analyser);
      this.analyser.connect(this.context.destination);
      for (const el of this.pendingMedia) {
        this.attachElement(el);
      }
      this.pendingMedia.clear();
    }
    return this.context;
  }

  getAnalyser(): AnalyserNode {
    if (!this.analyser) this.getContext();
    return this.analyser!;
  }

  async unlockFromGesture(): Promise<void> {
    const context = this.getContext();
    if (isAudioContextPaused(context.state)) {
      await context.resume().catch(() => {});
    }
    await this.requestWakeLock();
  }

  async resume(): Promise<void> {
    if (!this.context) return;
    if (isAudioContextPaused(this.context.state)) {
      void this.context.resume().catch(() => {});
    }
  }

  setMasterGain(value: number, rampTime = 0.05): void {
    const clamped = Math.max(0, Math.min(1, value));
    this.masterGain = clamped;
    if (!this.context || !this.volumeGain) return;
    const gain = this.volumeGain;
    gain.gain.cancelScheduledValues(this.context.currentTime);
    gain.gain.setValueAtTime(gain.gain.value, this.context.currentTime);
    gain.gain.linearRampToValueAtTime(
      clamped,
      this.context.currentTime + rampTime,
    );
  }

  muteNow(): void {
    if (!this.context || !this.playbackGate) return;
    const gain = this.playbackGate.gain;
    gain.cancelScheduledValues(this.context.currentTime);
    gain.setValueAtTime(0, this.context.currentTime);
  }

  scheduleAudibleAt(localEpochTime: number): number {
    if (!this.context || !this.playbackGate) return 0;
    const audioTime = this.localTimeToAudioTime(localEpochTime);
    const gain = this.playbackGate.gain;
    gain.cancelScheduledValues(audioTime);
    gain.setValueAtTime(0, audioTime);
    gain.linearRampToValueAtTime(1, audioTime + 0.005);
    return audioTime;
  }

  scheduleMuteAt(localEpochTime: number): number {
    if (!this.context || !this.playbackGate) return 0;
    const audioTime = this.localTimeToAudioTime(localEpochTime);
    const gain = this.playbackGate.gain;
    gain.cancelScheduledValues(audioTime);
    gain.setValueAtTime(gain.value, audioTime);
    gain.linearRampToValueAtTime(0, audioTime + 0.005);
    return audioTime;
  }

  outputLatencyMs(): number {
    return this.context ? (this.context.outputLatency ?? 0) * 1000 : 0;
  }

  connectMediaElement(element: HTMLMediaElement): void {
    if (this.connectedMedia.has(element)) return;
    if (!this.context) {
      this.pendingMedia.add(element);
      return;
    }
    this.attachElement(element);
  }

  disconnectMediaElement(element: HTMLMediaElement): void {
    this.pendingMedia.delete(element);
  }

  dispose(): void {
    this.pendingMedia.clear();
    if (this.wakeLock) {
      void this.wakeLock.release().catch(() => {});
      this.wakeLock = null;
    }
    if (this.context && this.context.state !== "closed") {
      void this.context.close().catch(() => {});
    }
    this.context = null;
    this.volumeGain = null;
    this.playbackGate = null;
    this.analyser = null;
  }

  private attachElement(element: HTMLMediaElement): void {
    if (this.connectedMedia.has(element) || !this.context || !this.volumeGain)
      return;
    const source = this.context.createMediaElementSource(element);
    source.connect(this.volumeGain);
    this.connectedMedia.add(element);
  }

  private localTimeToAudioTime(localEpochTime: number): number {
    const context = this.getContext();
    return localEpochToAudioTime(localEpochTime, {
      contextTime: context.currentTime,
      performanceNow: performance.now(),
      timeOrigin: performance.timeOrigin,
      outputLatencySeconds: context.outputLatency ?? 0,
      outputTimestamp: context.getOutputTimestamp?.(),
    });
  }

  private async requestWakeLock(): Promise<void> {
    if (this.wakeLock) return;
    try {
      if ("wakeLock" in navigator) {
        this.wakeLock = await navigator.wakeLock.request("screen");
        this.wakeLock.addEventListener("release", () => {
          this.wakeLock = null;
        });
      }
    } catch {
      // Best effort only.
    }
  }
}
