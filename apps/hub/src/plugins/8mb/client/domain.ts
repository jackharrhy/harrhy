import type { AudioMode, Crop, Metadata } from "./types.ts";

export const MIB = 1024 * 1024;
export const WASM_INPUT_LIMIT = 2 * 1024 ** 3;
export const DEFAULT_LIMIT = 8_000_000;

export function formatMegabytes(bytes: number): string {
  return `${(bytes / 1e6).toFixed(2)} MB`;
}

export function evenPixels(n: number): number {
  return Math.max(0, Math.floor((Number.isFinite(n) ? n : 0) / 2) * 2);
}

export function clampCrop(
  crop: Crop,
  mediaWidth: number,
  mediaHeight: number,
): Crop {
  const maxLeft = Math.max(0, evenPixels(mediaWidth) - 2);
  const maxTop = Math.max(0, evenPixels(mediaHeight) - 2);
  const left = Math.min(maxLeft, evenPixels(crop.left));
  const top = Math.min(maxTop, evenPixels(crop.top));
  const maxWidth = Math.max(2, Math.floor((mediaWidth - left) / 2) * 2);
  const maxHeight = Math.max(2, Math.floor((mediaHeight - top) / 2) * 2);
  return {
    left,
    top,
    width: Math.max(2, Math.min(evenPixels(crop.width), maxWidth)),
    height: Math.max(2, Math.min(evenPixels(crop.height), maxHeight)),
  };
}

export function fittedPreviewRect(
  containerWidth: number,
  containerHeight: number,
  mediaWidth: number,
  mediaHeight: number,
): { left: number; top: number; scale: number } {
  if (
    containerWidth <= 0 ||
    containerHeight <= 0 ||
    mediaWidth <= 0 ||
    mediaHeight <= 0
  ) {
    return { left: 0, top: 0, scale: 1 };
  }
  const scale = Math.min(
    containerWidth / mediaWidth,
    containerHeight / mediaHeight,
  );
  return {
    left: (containerWidth - mediaWidth * scale) / 2,
    top: (containerHeight - mediaHeight * scale) / 2,
    scale,
  };
}

export function conversionAdvice(fileSize: number): string {
  return fileSize >= WASM_INPUT_LIMIT
    ? "This file is too large for browser FFmpeg. Use desktop HandBrake or FFmpeg."
    : "Try FFmpeg in Advanced.";
}

export async function supportedVideoBitrate(
  requested: number,
  supports: (bitrate: number) => Promise<boolean>,
): Promise<number | null> {
  if (await supports(requested)) return requested;
  let upper = requested;
  let lower = Math.floor(requested / 2);
  while (lower >= 10000 && !(await supports(lower))) {
    upper = lower;
    lower = Math.floor(lower / 2);
  }
  if (lower < 10000) return null;
  for (let i = 0; i < 6; i++) {
    const middle = Math.floor((lower + upper) / 2);
    if (await supports(middle)) lower = middle;
    else upper = middle;
  }
  return lower;
}

export function calibratedVideoBitrate(
  bitrate: number,
  size: number,
  limit: number,
  audioBytes: number,
): number | null {
  if (size < limit * 0.6 || size >= limit * 0.88) return null;
  const ratio = (limit * 0.96 - audioBytes) / Math.max(1, size - audioBytes);
  return Math.floor(bitrate * Math.min(1.5, ratio));
}

export function encoderRateStalled(
  previous: { bitrate: number; size: number } | undefined,
  bitrate: number,
  size: number,
): boolean {
  return Boolean(
    previous && bitrate < previous.bitrate * 0.8 && size > previous.size * 0.95,
  );
}

export function videoBudget(
  targetMiB: number,
  duration: number,
  audioBytes: number,
): { bytes: number; bitrate: number } {
  if (
    ![targetMiB, duration, audioBytes].every(Number.isFinite) ||
    targetMiB <= 0 ||
    duration <= 0 ||
    audioBytes < 0
  ) {
    throw new Error("Enter a positive size and a valid clip range.");
  }
  const bytes = Math.floor(targetMiB * MIB);
  const video = ((bytes * 0.94 - audioBytes) * 8) / duration;
  if (video < 10000) {
    throw new Error(
      "The audio and clip length exceed this size budget. Increase the target size, shorten the clip, or compress/remove audio.",
    );
  }
  return { bytes, bitrate: Math.floor(video) };
}

export function computeVideoBitrateLabel(params: {
  meta: Metadata | undefined;
  trimStart: number;
  trimEnd: number;
  targetMb: number;
  audioMode: AudioMode;
  resolution: string;
}): string {
  const { meta, trimStart, trimEnd, targetMb, audioMode, resolution } = params;
  if (!meta) return "-";
  const duration = trimEnd - trimStart;
  const audioRate = meta.audioCodec
    ? audioMode === "keep"
      ? meta.audioBitrate
      : audioMode === "mute"
        ? 0
        : resolution === "auto"
          ? automaticAudioBitrate(targetMb * 1e6, duration)
          : 128000
    : 0;
  try {
    const budget = videoBudget(
      (targetMb * 1e6) / MIB,
      duration,
      (audioRate * duration) / 8,
    );
    return `${Math.round(budget.bitrate / 1000).toLocaleString()} kb/s${audioMode === "keep" ? " ≈" : ""}`;
  } catch {
    return "Increase size or trim";
  }
}

export function parseCommand(
  command: string,
  inputPath: string,
): { args: string[]; output: string } {
  const args: string[] = [];
  let token = "";
  let quote = "";
  let escaped = false;
  let started = false;
  for (const char of command.trim()) {
    if (escaped) {
      token += char;
      escaped = false;
      started = true;
    } else if (char === "\\" && quote !== "'") {
      escaped = true;
      started = true;
    } else if (quote) {
      if (char === quote) quote = "";
      else token += char;
    } else if (char === '"' || char === "'") {
      quote = char;
      started = true;
    } else if (/\s/.test(char)) {
      if (started) {
        args.push(token);
        token = "";
        started = false;
      }
    } else {
      token += char;
      started = true;
    }
  }
  if (quote || escaped) {
    throw new Error("Close the quotes or finish the escape in your command.");
  }
  if (started) args.push(token);
  if (args[0] === "ffmpeg") args.shift();
  if (!args.length) {
    throw new Error("Enter FFmpeg arguments and an output filename.");
  }
  const replaced = args.map((x) => (x === "input.ext" ? inputPath : x));
  if (!replaced.includes("-i")) replaced.unshift("-i", inputPath);
  const output = replaced.at(-1);
  if (
    !output ||
    output.startsWith("-") ||
    output.includes("/") ||
    output === "input.ext" ||
    !/^[\w .-]+\.[a-z0-9]+$/i.test(output)
  ) {
    throw new Error(
      "End the command with a simple output filename, such as output.mp4.",
    );
  }
  return { args: replaced, output };
}

export function timeLabel(seconds: number): string {
  const s = Math.max(0, seconds || 0);
  return `${Math.floor(s / 60)}:${Math.floor(s % 60)
    .toString()
    .padStart(2, "0")}`;
}

export function formatPlayheadTime(seconds: number): string {
  const clamped = Math.max(0, seconds || 0);
  const hundredths = Math.floor((clamped % 1) * 100)
    .toString()
    .padStart(2, "0");
  return `${timeLabel(clamped)}.${hundredths}`;
}

export function fitDimensions(
  width: number,
  height: number,
  scale: number,
): { width: number; height: number } {
  return {
    width: Math.max(2, Math.floor((width * Math.min(1, scale)) / 2) * 2),
    height: Math.max(2, Math.floor((height * Math.min(1, scale)) / 2) * 2),
  };
}

export function automaticDimensions(
  width: number,
  height: number,
  bitrate: number,
  fps?: number,
): { width: number; height: number } {
  const pixels = bitrate / (Math.max(15, Math.min(60, fps || 30)) * 0.07);
  return fitDimensions(
    width,
    height,
    Math.min(
      1,
      1920 / Math.max(width, height),
      Math.sqrt(pixels / (width * height)),
    ),
  );
}

export function smallerDimensions(
  width: number,
  height: number,
  ratio = 0.75,
): { width: number; height: number } | null {
  if (Math.min(width, height) <= 96) return null;
  return fitDimensions(
    width,
    height,
    Math.max(96 / Math.min(width, height), Math.min(0.8, ratio)),
  );
}

export function automaticAudioBitrate(limit: number, duration: number): number {
  return Math.min(
    128000,
    Math.max(
      16000,
      Math.floor((((limit * 8) / duration) * 0.16) / 1000) * 1000,
    ),
  );
}
