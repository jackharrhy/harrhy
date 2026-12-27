import { FileDropzone } from "@harrhy/ui/interactive";
import { Film } from "lucide";
import { on, ref, type Handle } from "remix/component";
import { clampCrop, fittedPreviewRect } from "../domain.ts";
import type { Crop, Metadata, PreviewSurfaceMode } from "../types.ts";
import { LucideIcon } from "./lucide-icon.tsx";

export interface PreviewStageProps {
  hasFile: boolean;
  busy: boolean;
  previewMode: PreviewSurfaceMode;
  meta: Metadata | undefined;
  cropActive: boolean;
  crop: Crop | undefined;
  onOpenFile: () => void;
  onDropFile: (file: File) => void;
  onChangeCrop: (next: Crop) => void;
  onVideoElement: (el: HTMLVideoElement | null) => void;
  onCanvasElement: (el: HTMLCanvasElement | null) => void;
}

export function PreviewStage(handle: Handle<PreviewStageProps>) {
  let stageEl: HTMLDivElement | null = null;
  let stageSize = { width: 0, height: 0 };
  let cropOrigin: { x: number; y: number } | undefined;

  function resolvePoint(event: PointerEvent): { x: number; y: number } | null {
    const { meta } = handle.props;
    if (!meta || !stageEl) return null;
    const rect = stageEl.getBoundingClientRect();
    const fitted = fittedPreviewRect(
      rect.width,
      rect.height,
      meta.width,
      meta.height,
    );
    const rawX = (event.clientX - rect.left - fitted.left) / fitted.scale;
    const rawY = (event.clientY - rect.top - fitted.top) / fitted.scale;
    return {
      x: Math.max(0, Math.min(meta.width - 2, Math.floor(rawX / 2) * 2)),
      y: Math.max(0, Math.min(meta.height - 2, Math.floor(rawY / 2) * 2)),
    };
  }

  return () => {
    const {
      hasFile,
      busy,
      previewMode,
      meta,
      cropActive,
      crop,
      onOpenFile,
      onDropFile,
      onChangeCrop,
      onVideoElement,
      onCanvasElement,
    } = handle.props;

    let cropBoxStyle: Record<string, string> | undefined;
    if (cropActive && meta && crop) {
      const width = stageSize.width || stageEl?.clientWidth || 0;
      const height = stageSize.height || stageEl?.clientHeight || 0;
      const fitted = fittedPreviewRect(width, height, meta.width, meta.height);
      cropBoxStyle = {
        left: `${fitted.left + crop.left * fitted.scale}px`,
        top: `${fitted.top + crop.top * fitted.scale}px`,
        width: `${crop.width * fitted.scale}px`,
        height: `${crop.height * fitted.scale}px`,
      };
    }

    return (
      <FileDropzone
        id="preview"
        class="preview"
        dragOverClass="dragover"
        onFiles={(files) => {
          if (files[0]) onDropFile(files[0]);
        }}
        mix={ref((node, signal) => {
          const el = node as HTMLDivElement;
          stageEl = el;
          const initialRect = el.getBoundingClientRect();
          stageSize = {
            width: initialRect.width,
            height: initialRect.height,
          };
          if (typeof ResizeObserver !== "undefined") {
            const observer = new ResizeObserver((entries) => {
              const entry = entries[0];
              if (!entry) return;
              const nextWidth = entry.contentRect.width;
              const nextHeight = entry.contentRect.height;
              if (
                nextWidth !== stageSize.width ||
                nextHeight !== stageSize.height
              ) {
                stageSize = { width: nextWidth, height: nextHeight };
                if (handle.props.cropActive) {
                  handle.update();
                }
              }
            });
            observer.observe(el);
            signal.addEventListener(
              "abort",
              () => {
                observer.disconnect();
                if (stageEl === el) stageEl = null;
              },
              { once: true },
            );
          }
        })}
      >
        {!hasFile ? (
          <div id="empty" class="empty-state">
            <LucideIcon icon={Film} class="film-icon" />
            <p>Drop a video here.</p>
            <button
              id="empty-choose"
              type="button"
              class="primary"
              aria-describedby="empty-hint"
              mix={on("click", onOpenFile)}
            >
              Open video
            </button>
            <span id="empty-hint" class="hint">
              Files stay on this device.
            </span>
          </div>
        ) : null}

        <video
          id="video"
          playsInline
          controls
          hidden={previewMode !== "video"}
          aria-label="Source video preview"
          mix={ref((node, signal) => {
            const video = node as HTMLVideoElement;
            onVideoElement(video);
            signal.addEventListener("abort", () => onVideoElement(null), {
              once: true,
            });
          })}
        />

        <canvas
          id="frame"
          role="img"
          hidden={previewMode !== "canvas"}
          aria-label="Source frame preview"
          mix={ref((node, signal) => {
            const canvas = node as HTMLCanvasElement;
            onCanvasElement(canvas);
            signal.addEventListener("abort", () => onCanvasElement(null), {
              once: true,
            });
          })}
        />

        {cropActive && meta && crop ? (
          <div
            id="crop-overlay"
            mix={[
              on("pointerdown", (event) => {
                if (busy || !handle.props.meta) return;
                const point = resolvePoint(event);
                if (!point) return;
                cropOrigin = point;
                event.currentTarget.setPointerCapture(event.pointerId);
                event.preventDefault();
              }),
              on("pointermove", (event) => {
                const currentMeta = handle.props.meta;
                if (!cropOrigin || !currentMeta) return;
                const point = resolvePoint(event);
                if (!point) return;
                const next = clampCrop(
                  {
                    left: Math.min(point.x, cropOrigin.x),
                    top: Math.min(point.y, cropOrigin.y),
                    width: Math.max(2, Math.abs(point.x - cropOrigin.x)),
                    height: Math.max(2, Math.abs(point.y - cropOrigin.y)),
                  },
                  currentMeta.width,
                  currentMeta.height,
                );
                onChangeCrop(next);
              }),
              on("pointerup", () => {
                cropOrigin = undefined;
              }),
              on("pointercancel", () => {
                cropOrigin = undefined;
              }),
            ]}
          >
            <div
              id="crop-box"
              tabIndex={0}
              role="group"
              aria-label="Crop selection. Use numeric crop fields to adjust precisely."
              style={cropBoxStyle}
            />
          </div>
        ) : null}
      </FileDropzone>
    );
  };
}
