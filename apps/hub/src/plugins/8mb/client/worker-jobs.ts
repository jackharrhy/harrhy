import { reportClientError } from "../../../client/client-telemetry.ts";
import { diagnosticReason } from "./diagnostics.ts";
import { conversionAdvice, timeLabel } from "./domain.ts";
import type {
  EightMbBrowserRuntime,
  EncodeProgress,
  ExportOptions,
  ExportResult,
  MediaResponse,
  Metadata,
} from "./types.ts";

export interface InspectJobCallbacks {
  runtime: EightMbBrowserRuntime;
  file: File;
  isCurrent: (worker: Worker) => boolean;
  onMetadata: (meta: Metadata) => void;
  onWaveform: (peaks: number[]) => void;
  onWaveformStatus: (text: string) => void;
  onError: (message: string, hasMetadata: boolean) => void;
  onWorkerCrash: () => void;
}

export function startInspectWorker(cb: InspectJobCallbacks): Worker {
  const { runtime, file, isCurrent } = cb;
  const worker = runtime.createMediaWorker();
  let currentMeta: Metadata | undefined;

  worker.addEventListener("error", (event) => {
    if (!isCurrent(worker)) return;
    runtime.reportDiagnostic({
      stage: "inspect",
      outcome: "failed",
      reason: "worker-stopped",
      file,
      meta: currentMeta,
    });
    reportClientError(
      event.error ?? new Error(event.message || "Media inspect worker stopped"),
      { component: "8mb-worker", type: "WorkerError" },
    );
    cb.onWorkerCrash();
  });

  worker.addEventListener("message", (event: MessageEvent<MediaResponse>) => {
    if (!isCurrent(worker)) return;
    const m = event.data;
    if (m.type === "metadata") {
      currentMeta = m.metadata;
      if (!m.metadata.decodable) {
        runtime.reportDiagnostic({
          stage: "inspect",
          outcome: "failed",
          reason: "unsupported-codec",
          file,
          meta: m.metadata,
        });
      }
      cb.onMetadata(m.metadata);
    } else if (m.type === "waveform") {
      cb.onWaveform(m.peaks);
    } else if (m.type === "waveform-status") {
      cb.onWaveformStatus(m.text === "No audio track." ? "" : m.text);
    } else if (m.type === "error") {
      runtime.reportDiagnostic({
        stage: currentMeta ? "waveform" : "inspect",
        outcome: "failed",
        reason: diagnosticReason(m.text),
        file,
        meta: currentMeta,
      });
      cb.onError(m.text, Boolean(currentMeta));
    }
  });

  // oxlint-disable-next-line unicorn/require-post-message-target-origin -- Worker messages have no targetOrigin argument.
  worker.postMessage({ type: "inspect", file });
  return worker;
}

export interface ExportJobCallbacks {
  runtime: EightMbBrowserRuntime;
  file: File;
  meta: Metadata;
  options: ExportOptions;
  targetMb: number;
  isCurrent: (worker: Worker) => boolean;
  getEncoderCanvas: () => HTMLCanvasElement | null;
  onElapsed: (text: string) => void;
  onProgress: (progress: EncodeProgress) => void;
  onEncodingFrame: (time: number) => void;
  onDone: (
    result: ExportResult,
    temporary: string | undefined,
    status: string,
  ) => void;
  onFailed: (errorMessage: string) => void;
  onCancelled: () => void;
}

export function startExportWorker(cb: ExportJobCallbacks): {
  worker: Worker;
  stopTimer: () => void;
} {
  const { runtime, file, meta, options, targetMb, isCurrent } = cb;
  const worker = runtime.createMediaWorker();
  const begun = performance.now();

  const timer = setInterval(() => {
    if (!isCurrent(worker)) return;
    cb.onElapsed(`${timeLabel((performance.now() - begun) / 1000)} elapsed`);
  }, 1000);

  const stopTimer = () => clearInterval(timer);

  const report = (
    outcome: "succeeded" | "failed" | "cancelled",
    reason: string,
  ) =>
    runtime.reportDiagnostic({
      stage: "export",
      outcome,
      reason,
      elapsedSeconds: (performance.now() - begun) / 1000,
      file,
      meta,
    });

  worker.addEventListener("error", (event) => {
    if (!isCurrent(worker)) return;
    stopTimer();
    report("failed", "worker-stopped");
    reportClientError(
      event.error ?? new Error(event.message || "Media export worker stopped"),
      { component: "8mb-worker", type: "WorkerError" },
    );
    cb.onFailed(
      `The export stopped unexpectedly. Please retry. ${event.message}`,
    );
  });

  worker.addEventListener("message", (event: MessageEvent<MediaResponse>) => {
    if (!isCurrent(worker)) return;
    const m = event.data;
    if (m.type === "progress") {
      cb.onProgress({ progress: m.progress, text: m.text });
    } else if (m.type === "encoding-frame") {
      const canvas = cb.getEncoderCanvas();
      if (canvas) {
        canvas.width = m.bitmap.width;
        canvas.height = m.bitmap.height;
        canvas.getContext("2d")?.drawImage(m.bitmap, 0, 0);
      }
      m.bitmap.close();
      cb.onEncodingFrame(m.time);
    } else if (m.type === "done") {
      stopTimer();
      report("succeeded", "none");
      cb.onDone(
        {
          url: URL.createObjectURL(m.blob),
          filename: m.name,
          sizeBytes: m.blob.size,
          width: m.width,
          height: m.height,
        },
        m.temporary,
        m.unchanged ? `Already under ${targetMb} MB.` : "Ready to save.",
      );
    } else if (m.type === "error") {
      stopTimer();
      report("failed", diagnosticReason(m.text));
      cb.onFailed(m.text);
    } else if (m.type === "cancelled") {
      stopTimer();
      report("cancelled", "none");
      cb.onCancelled();
    }
  });

  // oxlint-disable-next-line unicorn/require-post-message-target-origin -- Worker messages have no targetOrigin argument.
  worker.postMessage({ type: "export", file, options });
  return { worker, stopTimer };
}

export function inspectFailureAdvice(fileSize: number): string {
  return `The media worker stopped. ${conversionAdvice(fileSize)}`;
}
