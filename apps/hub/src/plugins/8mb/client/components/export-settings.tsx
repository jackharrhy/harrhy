import { Play } from "lucide";
import { on, type Handle } from "remix/component";
import { computeVideoBitrateLabel } from "../domain.ts";
import type { AudioMode, ExportFormat, Metadata } from "../types.ts";
import { LucideIcon } from "./lucide-icon.tsx";

export interface ExportSettingsProps {
  meta: Metadata | undefined;
  busy: boolean;
  trimStart: number;
  trimEnd: number;
  startInput: string;
  endInput: string;
  targetInput: string;
  format: ExportFormat;
  audioMode: AudioMode;
  resolution: string;
  fps: string;
  onStartInput: (raw: string) => void;
  onStartCommit: () => void;
  onEndInput: (raw: string) => void;
  onEndCommit: () => void;
  onPreviewClip: () => void;
  onTargetInput: (raw: string) => void;
  onFormatChange: (next: ExportFormat) => void;
  onAudioModeChange: (next: AudioMode) => void;
  onResolutionChange: (next: string) => void;
  onFpsChange: (next: string) => void;
}

export function ExportSettings(handle: Handle<ExportSettingsProps>) {
  return () => {
    const {
      meta,
      busy,
      trimStart,
      trimEnd,
      startInput,
      endInput,
      targetInput,
      format,
      audioMode,
      resolution,
      fps,
      onStartInput,
      onStartCommit,
      onEndInput,
      onEndCommit,
      onPreviewClip,
      onTargetInput,
      onFormatChange,
      onAudioModeChange,
      onResolutionChange,
      onFpsChange,
    } = handle.props;

    const trimDisabled = busy || !meta;
    const maxDuration = meta ? String(meta.duration) : undefined;
    const budgetLabel = computeVideoBitrateLabel({
      meta,
      trimStart,
      trimEnd,
      targetMb: Number(targetInput),
      audioMode,
      resolution,
    });

    return (
      <>
        <div class="trim-fields">
          <label>
            Start
            <span class="input-unit">
              <input
                id="start"
                name="start"
                type="number"
                min="0"
                max={maxDuration}
                step="0.01"
                value={startInput}
                disabled={trimDisabled}
                mix={[
                  on("input", (event) => {
                    onStartInput(event.currentTarget.value);
                  }),
                  on("change", onStartCommit),
                ]}
              />
              <span>sec</span>
            </span>
          </label>

          <label>
            End
            <span class="input-unit">
              <input
                id="end"
                name="end"
                type="number"
                min="0"
                max={maxDuration}
                step="0.01"
                value={endInput}
                disabled={trimDisabled}
                mix={[
                  on("input", (event) => {
                    onEndInput(event.currentTarget.value);
                  }),
                  on("change", onEndCommit),
                ]}
              />
              <span>sec</span>
            </span>
          </label>

          <button
            id="preview-clip"
            type="button"
            disabled={trimDisabled}
            class="with-icon"
            mix={on("click", onPreviewClip)}
          >
            <LucideIcon icon={Play} />
            Play selection
          </button>
        </div>

        <fieldset id="settings" disabled={busy}>
          <label>
            Maximum size
            <span class="input-unit">
              <input
                id="target"
                name="target"
                type="number"
                min="0.1"
                max="4096"
                step="0.1"
                value={targetInput}
                mix={on("input", (event) => {
                  onTargetInput(event.currentTarget.value);
                })}
              />
              <span>MB</span>
            </span>
          </label>

          <label
            mix={on("change", (event) => {
              if (event.target instanceof HTMLSelectElement) {
                onFormatChange(event.target.value as ExportFormat);
              }
            })}
          >
            Format
            <select id="format" name="format" value={format}>
              <option value="mp4">MP4 · H.264</option>
              <option value="webm">WebM · VP9</option>
            </select>
          </label>

          <label
            mix={on("change", (event) => {
              if (event.target instanceof HTMLSelectElement) {
                onAudioModeChange(event.target.value as AudioMode);
              }
            })}
          >
            Audio
            <select
              id="audio"
              name="audio"
              value={audioMode}
              disabled={!meta?.audioCodec}
            >
              <option value="compress">Compress</option>
              <option value="keep">Keep original audio</option>
              <option value="mute">Remove audio</option>
            </select>
          </label>

          <label
            mix={on("change", (event) => {
              if (event.target instanceof HTMLSelectElement) {
                onResolutionChange(event.target.value);
              }
            })}
          >
            Resolution
            <select id="height" name="height" value={resolution}>
              <option value="auto">Automatic</option>
              <option value="0">Original</option>
              <option value="1080">1080p</option>
              <option value="720">720p</option>
              <option value="480">480p</option>
            </select>
          </label>

          <label
            mix={on("change", (event) => {
              if (event.target instanceof HTMLSelectElement) {
                onFpsChange(event.target.value);
              }
            })}
          >
            Frame rate
            <select id="fps" name="fps" value={fps}>
              <option value="0">Original</option>
              <option value="60">60 fps</option>
              <option value="30">30 fps</option>
              <option value="24">24 fps</option>
              <option value="15">15 fps</option>
            </select>
          </label>
        </fieldset>

        <dl class="export-summary">
          <div>
            <dt>Video bitrate</dt>
            <dd id="budget">{budgetLabel}</dd>
          </div>
        </dl>
      </>
    );
  };
}
