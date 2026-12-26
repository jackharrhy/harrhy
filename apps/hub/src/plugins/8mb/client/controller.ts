import { diagnosticReason } from "./diagnostics.ts";
import {
  conversionAdvice,
  DEFAULT_LIMIT,
  evenPixels,
  formatMegabytes,
  MIB,
  timeLabel,
} from "./domain.ts";
import type {
  AudioMode,
  Crop,
  EightMbBrowserRuntime,
  EncodeProgress,
  ExportFormat,
  ExportOptions,
  ExportResult,
  Metadata,
  PreviewController,
  PreviewSurfaceMode,
} from "./types.ts";
import {
  inspectFailureAdvice,
  startExportWorker,
  startInspectWorker,
} from "./worker-jobs.ts";

function formatTrimNumber(seconds: number): string {
  return String(Number(seconds.toFixed(3)));
}

export interface EightMbState {
  file: File | undefined;
  meta: Metadata | undefined;
  inspectFailed: boolean;
  busy: boolean;
  activeKind: "edit" | "advanced";
  cancelCoolingDown: boolean;
  errorMessage: string;
  jobStatus: string;
  elapsedText: string;
  waveformStatus: string;
  peaks: number[];
  previewMode: PreviewSurfaceMode;
  playhead: number;
  trimStart: number;
  trimEnd: number;
  startInput: string;
  endInput: string;
  targetInput: string;
  format: ExportFormat;
  audioMode: AudioMode;
  resolution: string;
  fps: string;
  cropActive: boolean;
  crop: Crop | undefined;
  encodeProgress: EncodeProgress | null;
  encodingFrameTime: number | null;
  result: ExportResult | null;
}

export function createEightMbController(options: {
  defaultTargetMb?: number;
  getRuntime: () => EightMbBrowserRuntime | undefined;
  signal: AbortSignal;
  onChange: () => void;
}) {
  const { getRuntime, signal, onChange } = options;
  const initialTargetMb =
    typeof options.defaultTargetMb === "number" &&
    Number.isFinite(options.defaultTargetMb) &&
    options.defaultTargetMb > 0
      ? options.defaultTargetMb
      : DEFAULT_LIMIT / 1e6;

  const state: EightMbState = {
    file: undefined,
    meta: undefined,
    inspectFailed: false,
    busy: false,
    activeKind: "edit",
    cancelCoolingDown: false,
    errorMessage: "",
    jobStatus: "",
    elapsedText: "",
    waveformStatus: "",
    peaks: [],
    previewMode: "none",
    playhead: 0,
    trimStart: 0,
    trimEnd: 0,
    startInput: "0",
    endInput: "0",
    targetInput: String(initialTargetMb),
    format: "mp4",
    audioMode: "compress",
    resolution: "auto",
    fps: "0",
    cropActive: false,
    crop: undefined,
    encodeProgress: null,
    encodingFrameTime: null,
    result: null,
  };

  let inspector: Worker | undefined;
  let encoder: Worker | undefined;
  let stopExportTimer: (() => void) | null = null;
  let cancelCooldownTimer: ReturnType<typeof setTimeout> | null = null;
  let temporaryName: string | undefined;
  let previewVideoEl: HTMLVideoElement | null = null;
  let previewCanvasEl: HTMLCanvasElement | null = null;
  let encoderCanvasEl: HTMLCanvasElement | null = null;
  let playback: PreviewController | null = null;

  const notify = () => {
    if (!signal.aborted) onChange();
  };

  async function releaseOutput() {
    if (state.result?.url && typeof URL !== "undefined") {
      URL.revokeObjectURL(state.result.url);
    }
    state.result = null;
    if (temporaryName) {
      const toRemove = temporaryName;
      temporaryName = undefined;
      await getRuntime()?.removeTemporaryFile(toRemove);
    }
  }

  function invalidateOutput() {
    if (state.busy || (!state.result && !temporaryName)) return;
    void releaseOutput().catch(() => {});
    state.jobStatus = "";
    state.elapsedText = "";
  }

  signal.addEventListener(
    "abort",
    () => {
      stopExportTimer?.();
      stopExportTimer = null;
      if (cancelCooldownTimer !== null) clearTimeout(cancelCooldownTimer);
      inspector?.terminate();
      inspector = undefined;
      encoder?.terminate();
      encoder = undefined;
      playback?.dispose();
      playback = null;
      void releaseOutput().catch(() => {});
    },
    { once: true },
  );

  function ensurePlayback(): PreviewController | null {
    if (playback) return playback;
    const runtime = getRuntime();
    if (!runtime || !previewVideoEl || !previewCanvasEl) return null;
    playback = runtime.createPreview({
      video: previewVideoEl,
      canvas: previewCanvasEl,
      signal,
      reportError: (text) => {
        state.errorMessage = text;
        runtime.reportDiagnostic({
          stage: "preview",
          outcome: "failed",
          reason: diagnosticReason(text),
          file: state.file,
          meta: state.meta,
        });
        notify();
      },
      onPosition: (time) => {
        const clamped = Math.max(0, Math.min(state.meta?.duration ?? 0, time));
        if (clamped !== state.playhead) {
          state.playhead = clamped;
          notify();
        }
      },
      onModeChange: (mode) => {
        if (state.previewMode !== mode) {
          state.previewMode = mode;
          notify();
        }
      },
    });
    return playback;
  }

  function loadFile(next: File) {
    const runtime = getRuntime();
    if (state.busy) {
      state.errorMessage =
        "Wait for the current export, or cancel it before opening another file.";
      notify();
      return;
    }
    if (!next.size) {
      state.errorMessage = "This file is empty. Choose another video.";
      notify();
      return;
    }
    if (!runtime) return;

    Object.assign(state, {
      errorMessage: "",
      file: next,
      meta: undefined,
      inspectFailed: false,
      cropActive: false,
      crop: undefined,
      peaks: [],
      playhead: 0,
      trimStart: 0,
      trimEnd: 0,
      startInput: "0",
      endInput: "0",
      waveformStatus: "Reading audio waveform…",
      jobStatus: "Reading video…",
      elapsedText: "",
      encodeProgress: null,
      encodingFrameTime: null,
    });

    void releaseOutput().catch(() => {});
    inspector?.terminate();
    ensurePlayback()?.load(next);
    notify();

    inspector = startInspectWorker({
      runtime,
      file: next,
      isCurrent: (w) => inspector === w && !signal.aborted,
      onMetadata: (metadata) => {
        state.meta = metadata;
        state.trimStart = 0;
        state.trimEnd = Number(metadata.duration.toFixed(3));
        state.startInput = "0";
        state.endInput = metadata.duration.toFixed(3);
        state.playhead = 0;
        state.jobStatus = metadata.decodable
          ? ""
          : `Source codec unavailable in this browser. ${conversionAdvice(next.size)}`;
        notify();
      },
      onWaveform: (peaks) => {
        state.peaks = peaks;
        notify();
      },
      onWaveformStatus: (text) => {
        state.waveformStatus = text;
        notify();
      },
      onError: (message, hasMetadata) => {
        if (hasMetadata) {
          state.waveformStatus = `Waveform unavailable: ${message}`;
        } else {
          state.inspectFailed = true;
          state.errorMessage = message;
          state.jobStatus = conversionAdvice(next.size);
        }
        notify();
      },
      onWorkerCrash: () => {
        state.inspectFailed = true;
        state.errorMessage = inspectFailureAdvice(next.size);
        notify();
      },
    });
  }

  function applyTrimStart(nextStart: number, syncInput: boolean) {
    if (!state.meta || !Number.isFinite(nextStart)) return;
    const bounded = Math.max(0, Math.min(state.meta.duration, nextStart));
    state.trimStart = Math.max(0, Math.min(bounded, state.trimEnd - 0.05));
    if (syncInput) state.startInput = formatTrimNumber(state.trimStart);
    invalidateOutput();
    notify();
    void ensurePlayback()?.seek(state.trimStart);
  }

  function applyTrimEnd(nextEnd: number, syncInput: boolean) {
    if (!state.meta || !Number.isFinite(nextEnd)) return;
    const bounded = Math.max(0, Math.min(state.meta.duration, nextEnd));
    state.trimEnd = Math.min(
      state.meta.duration,
      Math.max(bounded, state.trimStart + 0.05),
    );
    if (syncInput) state.endInput = formatTrimNumber(state.trimEnd);
    invalidateOutput();
    notify();
    void ensurePlayback()?.seek(
      Math.max(state.trimStart, state.trimEnd - 0.05),
    );
  }

  async function startExport() {
    const runtime = getRuntime();
    if (!state.file || !state.meta || state.busy || !runtime) return;
    const currentFile = state.file;
    const currentMeta = state.meta;
    const targetMb = Number(state.targetInput);
    const automatic = state.resolution === "auto";
    const exportOpts: ExportOptions = {
      start: state.trimStart,
      end: state.trimEnd,
      target: (targetMb * 1e6) / MIB,
      format: state.format,
      audio: state.audioMode,
      height: automatic ? 0 : Number(state.resolution),
      fps: Number(state.fps),
      automatic,
      preview: true,
      crop: state.crop,
    };

    if (
      !Number.isFinite(exportOpts.target) ||
      targetMb < 0.1 ||
      targetMb > 4096
    ) {
      state.errorMessage = "Choose a target size between 0.1 and 4096 MB.";
      notify();
      return;
    }

    state.errorMessage = "";
    ensurePlayback()?.pause();
    state.busy = true;
    state.activeKind = "edit";
    notify();

    try {
      await releaseOutput();
    } catch (err) {
      state.busy = false;
      state.errorMessage = `Could not clear the previous export. Reload and try again. ${String(err)}`;
      notify();
      return;
    }

    state.jobStatus = "Preparing export…";
    state.elapsedText = "";
    state.encodingFrameTime = null;
    state.encodeProgress = { progress: 0, text: "Preparing export…" };
    notify();

    stopExportTimer?.();
    encoder?.terminate();
    const finish = () => {
      stopExportTimer = null;
      state.encodeProgress = null;
      state.encodingFrameTime = null;
      state.busy = false;
    };

    const job = startExportWorker({
      runtime,
      file: currentFile,
      meta: currentMeta,
      options: exportOpts,
      targetMb,
      isCurrent: (w) => encoder === w && !signal.aborted,
      getEncoderCanvas: () => encoderCanvasEl,
      onElapsed: (text) => {
        state.elapsedText = text;
        notify();
      },
      onProgress: (progress) => {
        state.jobStatus = progress.text;
        state.encodeProgress = progress;
        notify();
      },
      onEncodingFrame: (time) => {
        state.encodingFrameTime = time;
        notify();
      },
      onDone: (exportResult, temporary, status) => {
        finish();
        temporaryName = temporary;
        state.result = exportResult;
        state.jobStatus = status;
        notify();
      },
      onFailed: (errorMsg) => {
        finish();
        state.errorMessage = errorMsg;
        state.jobStatus = "Export failed.";
        notify();
      },
      onCancelled: () => {
        finish();
        state.jobStatus = "Export cancelled.";
        notify();
      },
    });
    encoder = job.worker;
    stopExportTimer = job.stopTimer;
  }

  return {
    state,
    getFileMeta(): string {
      if (!state.file) return "";
      if (state.meta) {
        return `${state.meta.width} × ${state.meta.height} · ${timeLabel(state.meta.duration)} · ${formatMegabytes(state.file.size)}`;
      }
      return state.inspectFailed
        ? formatMegabytes(state.file.size)
        : `${formatMegabytes(state.file.size)} · Reading video…`;
    },
    getTargetMbLabel(): string {
      const parsed = Number(state.targetInput);
      return state.targetInput.trim() !== "" && Number.isFinite(parsed)
        ? String(parsed)
        : "0";
    },
    setPreviewVideo(el: HTMLVideoElement | null) {
      previewVideoEl = el;
      if (el && previewCanvasEl) ensurePlayback();
    },
    setPreviewCanvas(el: HTMLCanvasElement | null) {
      previewCanvasEl = el;
      if (el && previewVideoEl) ensurePlayback();
    },
    setEncoderCanvas(el: HTMLCanvasElement | null) {
      encoderCanvasEl = el;
    },
    loadFile,
    scrub(time: number) {
      if (!state.busy && state.meta) void ensurePlayback()?.seek(time);
    },
    applyTrimStart,
    applyTrimEnd,
    commitStartInput() {
      state.startInput = formatTrimNumber(state.trimStart);
      notify();
    },
    commitEndInput() {
      state.endInput = formatTrimNumber(state.trimEnd);
      notify();
    },
    previewClip() {
      if (state.meta)
        void ensurePlayback()?.play(state.trimStart, state.trimEnd);
    },
    toggleCrop() {
      if (!state.meta) return;
      invalidateOutput();
      state.cropActive = !state.cropActive;
      ensurePlayback()?.pause();
      if (state.cropActive && !state.crop) {
        state.crop = {
          left: 0,
          top: 0,
          width: Math.max(2, evenPixels(state.meta.width)),
          height: Math.max(2, evenPixels(state.meta.height)),
        };
      }
      notify();
    },
    clearCrop() {
      invalidateOutput();
      state.crop = undefined;
      state.cropActive = false;
      notify();
    },
    setCrop(nextCrop: Crop) {
      invalidateOutput();
      state.crop = nextCrop;
      notify();
    },
    updateSetting<
      K extends "targetInput" | "format" | "audioMode" | "resolution" | "fps",
    >(key: K, value: EightMbState[K]) {
      state[key] = value;
      invalidateOutput();
      notify();
    },
    setAdvancedBusy(nextBusy: boolean) {
      state.busy = nextBusy;
      state.activeKind = nextBusy ? "advanced" : "edit";
      notify();
    },
    setError(msg: string) {
      state.errorMessage = msg;
      notify();
    },
    startExport,
    cancelExport() {
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- Worker messages have no targetOrigin argument.
      encoder?.postMessage({ type: "cancel" });
      state.jobStatus = "Cancelling…";
      state.cancelCoolingDown = true;
      if (cancelCooldownTimer !== null) clearTimeout(cancelCooldownTimer);
      cancelCooldownTimer = setTimeout(() => {
        cancelCooldownTimer = null;
        state.cancelCoolingDown = false;
        notify();
      }, 1000);
      notify();
    },
  };
}
