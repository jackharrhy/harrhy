export type Crop = { left: number; top: number; width: number; height: number };

export type Metadata = {
  duration: number;
  width: number;
  height: number;
  audioCodec: string | null;
  audioBitrate: number;
  videoCodec: string | null;
  decodable: boolean;
};

export type ExportFormat = "mp4" | "webm";
export type AudioMode = "compress" | "keep" | "mute";

export type ExportOptions = {
  start: number;
  end: number;
  /** Worker budget in MiB; the UI converts from decimal MB. */
  target: number;
  format: ExportFormat;
  audio: AudioMode;
  height: number;
  fps: number;
  crop?: Crop;
  automatic?: boolean;
  preview?: boolean;
};

export type MediaRequest =
  | { type: "inspect"; file: File }
  | { type: "export"; file: File; options: ExportOptions }
  | { type: "cancel" }
  | { type: "cleanup"; name: string };

export type MediaResponse =
  | { type: "metadata"; metadata: Metadata }
  | { type: "waveform"; peaks: number[] }
  | { type: "waveform-status"; text: string }
  | { type: "progress"; progress: number; text: string }
  | { type: "encoding-frame"; bitmap: ImageBitmap; time: number }
  | {
      type: "done";
      blob: Blob;
      name: string;
      temporary?: string;
      width?: number;
      height?: number;
      unchanged?: boolean;
    }
  | { type: "error"; text: string }
  | { type: "cancelled" };

export type PreviewSurfaceMode = "none" | "video" | "canvas";

export interface PreviewController {
  load: (next: File) => void;
  seek: (time: number) => Promise<void>;
  play: (start: number, end: number) => Promise<void>;
  pause: () => void;
  dispose: () => void;
}

export interface PreviewInit {
  video: HTMLVideoElement;
  canvas: HTMLCanvasElement;
  reportError: (text: string) => void;
  onPosition: (time: number) => void;
  onModeChange?: (mode: "video" | "canvas") => void;
  signal?: AbortSignal;
}

export interface EncodeProgress {
  progress: number;
  text: string;
}

export interface ExportResult {
  url: string;
  filename: string;
  sizeBytes: number;
  width?: number;
  height?: number;
}

export interface FfmpegOutputResult {
  blob: Blob;
  filename: string;
  mime: string;
  sizeBytes: number;
}

export interface FfmpegRunOptions {
  file: File;
  command: string;
  signal?: AbortSignal;
  onLog: (line: string) => void;
  onStatus: (status: string) => void;
}

type DiagnosticStage = "inspect" | "waveform" | "preview" | "export" | "ffmpeg";
export type DiagnosticOutcome = "succeeded" | "failed" | "cancelled";

export interface EightMbBrowserRuntime {
  createMediaWorker: () => Worker;
  createPreview: (init: PreviewInit) => PreviewController;
  runFfmpegCommand: (options: FfmpegRunOptions) => Promise<FfmpegOutputResult>;
  removeTemporaryFile: (name: string) => Promise<void>;
  reportDiagnostic: (event: {
    stage: DiagnosticStage;
    outcome: DiagnosticOutcome;
    reason: string;
    elapsedSeconds?: number;
    file?: File;
    meta?: Metadata;
  }) => void;
}
