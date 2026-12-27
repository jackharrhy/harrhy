import { on, ref, type Handle } from "remix/component";
import { formatPlayheadTime, timeLabel } from "../domain.ts";
import type { EncodeProgress, Metadata } from "../types.ts";

export interface TrimTimelineProps {
  meta: Metadata;
  peaks: readonly number[];
  waveformStatus: string;
  trimStart: number;
  trimEnd: number;
  playhead: number;
  busy: boolean;
  encodeProgress: EncodeProgress | null;
  onScrub: (time: number) => void;
  onTrimStartChange: (nextStart: number) => void;
  onTrimEndChange: (nextEnd: number) => void;
}

function paintWaveform(
  canvas: HTMLCanvasElement,
  peaks: readonly number[],
): void {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (width <= 0 || height <= 0) return;
  const dpr =
    typeof window !== "undefined" && window.devicePixelRatio > 0
      ? window.devicePixelRatio
      : 1;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, width, height);
  if (peaks.length === 0) return;

  const muted =
    typeof getComputedStyle === "function"
      ? getComputedStyle(canvas).getPropertyValue("--muted").trim()
      : "";
  ctx.fillStyle = muted || "#78716c";

  let max = 0.05;
  for (const p of peaks) {
    if (p > max) max = p;
  }
  for (let x = 0; x < width; x += 3) {
    const from = Math.floor((x / width) * peaks.length);
    const to = Math.min(
      peaks.length,
      Math.ceil(((x + 3) / width) * peaks.length),
    );
    let peak = 0;
    for (let i = from; i < to; i++) {
      if (peaks[i] > peak) peak = peaks[i];
    }
    const barHeight = Math.max(1, (peak / max) * (height - 14));
    ctx.fillRect(x, (height - barHeight) / 2, 1.5, barHeight);
  }
}

export function TrimTimeline(handle: Handle<TrimTimelineProps>) {
  let waveformCanvas: HTMLCanvasElement | null = null;
  let lastPaintedPeaks: readonly number[] | null = null;
  let scrubbing = false;

  function scrubPointer(timelineEl: HTMLElement, event: PointerEvent): void {
    const { meta, onScrub } = handle.props;
    const rect = timelineEl.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = (event.clientX - rect.left) / rect.width;
    const time = Math.max(0, Math.min(meta.duration, ratio * meta.duration));
    onScrub(time);
  }

  return () => {
    const {
      meta,
      peaks,
      waveformStatus,
      trimStart,
      trimEnd,
      playhead,
      busy,
      encodeProgress,
      onScrub,
      onTrimStartChange,
      onTrimEndChange,
    } = handle.props;

    if (peaks !== lastPaintedPeaks) {
      handle.queueTask(() => {
        if (waveformCanvas) {
          paintWaveform(waveformCanvas, handle.props.peaks);
          lastPaintedPeaks = handle.props.peaks;
        }
      });
    }

    const duration = Math.max(0, trimEnd - trimStart);
    const leftPct = meta.duration > 0 ? (trimStart / meta.duration) * 100 : 0;
    const rightPct =
      meta.duration > 0 ? (1 - trimEnd / meta.duration) * 100 : 0;
    const encodeWidthPct =
      encodeProgress && meta.duration > 0
        ? (duration / meta.duration) * encodeProgress.progress * 100
        : 0;

    return (
      <div class="timeline-section" id="trim-section">
        <div class="section-line">
          <h2>Trim</h2>
          <span id="selection-duration" class="muted">
            {`${duration.toFixed(2)} sec selected`}
          </span>
        </div>

        <div
          id="timeline"
          class="timeline"
          mix={[
            on("pointerdown", (event) => {
              if (
                handle.props.busy ||
                event.target instanceof HTMLInputElement
              ) {
                return;
              }
              scrubbing = true;
              event.currentTarget.setPointerCapture(event.pointerId);
              event.preventDefault();
              scrubPointer(event.currentTarget, event);
            }),
            on("pointermove", (event) => {
              if (scrubbing) {
                scrubPointer(event.currentTarget, event);
              }
            }),
            on("pointerup", () => {
              scrubbing = false;
            }),
            on("pointercancel", () => {
              scrubbing = false;
            }),
          ]}
        >
          <canvas
            id="waveform"
            role="img"
            aria-label="Audio waveform"
            mix={ref((node, signal) => {
              const canvas = node as HTMLCanvasElement;
              waveformCanvas = canvas;
              paintWaveform(canvas, handle.props.peaks);
              lastPaintedPeaks = handle.props.peaks;

              if (typeof ResizeObserver !== "undefined") {
                const observer = new ResizeObserver(() => {
                  paintWaveform(canvas, handle.props.peaks);
                });
                observer.observe(canvas);
                signal.addEventListener(
                  "abort",
                  () => {
                    observer.disconnect();
                    if (waveformCanvas === canvas) waveformCanvas = null;
                  },
                  { once: true },
                );
              }

              if (typeof window !== "undefined" && window.matchMedia) {
                window
                  .matchMedia("(prefers-color-scheme: dark)")
                  .addEventListener(
                    "change",
                    () => paintWaveform(canvas, handle.props.peaks),
                    { signal },
                  );
              }
            })}
          />

          <div
            id="trim-selection"
            class="trim-selection"
            style={{
              left: `${leftPct}%`,
              right: `${rightPct}%`,
            }}
          />

          <input
            id="playhead"
            type="range"
            min="0"
            max={String(meta.duration)}
            step="0.001"
            value={String(playhead)}
            aria-label="Playhead"
            aria-valuetext={formatPlayheadTime(playhead)}
            disabled={busy}
            mix={on("input", (event) => {
              if (!handle.props.busy) {
                onScrub(Number(event.currentTarget.value));
              }
            })}
          />

          <input
            id="trim-start"
            type="range"
            min="0"
            max={String(meta.duration)}
            step="0.01"
            value={String(trimStart)}
            aria-label="Trim start"
            aria-valuetext={timeLabel(trimStart)}
            disabled={busy}
            mix={on("input", (event) => {
              onTrimStartChange(Number(event.currentTarget.value));
            })}
          />

          <input
            id="trim-end"
            type="range"
            min="0"
            max={String(meta.duration)}
            step="0.01"
            value={String(trimEnd)}
            aria-label="Trim end"
            aria-valuetext={timeLabel(trimEnd)}
            disabled={busy}
            mix={on("input", (event) => {
              onTrimEndChange(Number(event.currentTarget.value));
            })}
          />

          {encodeProgress ? (
            <div
              id="encode-position"
              class="encode-position"
              role="progressbar"
              aria-label="Encoding position"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(encodeProgress.progress * 100)}
              aria-valuetext={encodeProgress.text}
              style={{
                left: `${leftPct}%`,
                width: `${encodeWidthPct}%`,
              }}
            />
          ) : null}
        </div>

        <div class="time-ruler">
          <span>0:00</span>
          <output id="current-time" for="playhead">
            {formatPlayheadTime(playhead)}
          </output>
          <span id="timeline-end">{timeLabel(meta.duration)}</span>
        </div>

        {waveformStatus ? (
          <p id="waveform-status" class="hint">
            {waveformStatus}
          </p>
        ) : null}
      </div>
    );
  };
}
