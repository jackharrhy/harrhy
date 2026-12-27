import { Download } from "lucide";
import { on, ref, type Handle } from "remix/component";
import { formatMegabytes, timeLabel } from "../domain.ts";
import type { ExportResult, Metadata } from "../types.ts";
import { LucideIcon } from "./lucide-icon.tsx";

export interface ExportPanelProps {
  hasFile: boolean;
  meta: Metadata | undefined;
  busy: boolean;
  canCancelExport: boolean;
  cancelCoolingDown: boolean;
  targetMbLabel: string;
  jobStatus: string;
  elapsedText: string;
  encodingFrameTime: number | null;
  result: ExportResult | null;
  onExport: () => void;
  onCancel: () => void;
  onEncoderCanvasElement: (canvas: HTMLCanvasElement | null) => void;
}

export function ExportPanel(handle: Handle<ExportPanelProps>) {
  return () => {
    const {
      hasFile,
      meta,
      busy,
      canCancelExport,
      cancelCoolingDown,
      targetMbLabel,
      jobStatus,
      elapsedText,
      encodingFrameTime,
      result,
      onExport,
      onCancel,
      onEncoderCanvasElement,
    } = handle.props;

    const exportDisabled = busy || !meta || !meta.decodable;
    const exportButtonClass = result ? "with-icon" : "primary with-icon";

    return (
      <>
        {hasFile ? (
          <div class="export-actions" id="export-actions">
            <button
              id="export"
              type="button"
              class={exportButtonClass}
              disabled={exportDisabled}
              mix={on("click", onExport)}
            >
              <LucideIcon icon={Download} />
              <span id="export-label">{`Make under ${targetMbLabel} MB`}</span>
            </button>
            {canCancelExport ? (
              <button
                id="cancel"
                type="button"
                disabled={cancelCoolingDown}
                mix={on("click", onCancel)}
              >
                Cancel
              </button>
            ) : null}
          </div>
        ) : null}

        {hasFile || jobStatus || elapsedText || encodingFrameTime !== null ? (
          <div class="job-status">
            <p id="status" class="hint" role="status" aria-live="polite">
              {jobStatus}
            </p>
            <output id="elapsed" class="hint" aria-label="Elapsed time">
              {elapsedText}
            </output>
            <div id="encoding-preview" hidden={encodingFrameTime === null}>
              <canvas
                id="encoder-frame"
                role="img"
                width={240}
                height={135}
                aria-label="Frame being encoded"
                mix={ref((node, signal) => {
                  const canvas = node as HTMLCanvasElement;
                  onEncoderCanvasElement(canvas);
                  signal.addEventListener(
                    "abort",
                    () => onEncoderCanvasElement(null),
                    { once: true },
                  );
                })}
              />
              <span id="encoder-time" class="hint">
                {encodingFrameTime !== null
                  ? `Encoding frame · ${timeLabel(encodingFrameTime)}`
                  : ""}
              </span>
            </div>
          </div>
        ) : null}

        {result ? (
          <div id="result">
            <strong id="result-size">
              {`${formatMegabytes(result.sizeBytes)}${result.width ? ` · ${result.width} × ${result.height}` : ""}`}
            </strong>
            <a
              id="download"
              class="button primary"
              href={result.url}
              download={result.filename}
            >
              Save video
            </a>
            <video
              id="result-video"
              src={result.url}
              controls
              playsInline
              aria-label="Exported video"
              mix={ref((node, signal) => {
                const video = node as HTMLVideoElement;
                signal.addEventListener(
                  "abort",
                  () => {
                    video.pause();
                    video.removeAttribute("src");
                    video.load();
                  },
                  { once: true },
                );
              })}
            />
          </div>
        ) : null}
      </>
    );
  };
}
