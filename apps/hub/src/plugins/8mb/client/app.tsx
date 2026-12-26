import { on, ref, type Handle } from "remix/component";
import { AdvancedFfmpegPanel } from "./components/advanced-ffmpeg-panel.tsx";
import { CropControls } from "./components/crop-controls.tsx";
import { ExportPanel } from "./components/export-panel.tsx";
import { ExportSettings } from "./components/export-settings.tsx";
import { AlertBanner, FileToolbar } from "./components/file-toolbar.tsx";
import { PreviewStage } from "./components/preview-stage.tsx";
import { TrimTimeline } from "./components/trim-timeline.tsx";
import { createEightMbController } from "./controller.ts";
import type { EightMbBrowserRuntime } from "./types.ts";

export interface EightMbAppProps {
  defaultTargetMb?: number;
  runtime?: EightMbBrowserRuntime;
}

export function EightMbApp(handle: Handle<EightMbAppProps>) {
  const controller = createEightMbController({
    defaultTargetMb: handle.props.defaultTargetMb,
    getRuntime: () => handle.props.runtime,
    signal: handle.signal,
    onChange: () => {
      if (!handle.signal.aborted) handle.update();
    },
  });

  let fileInputEl: HTMLInputElement | null = null;
  let registeredBeforeUnload = false;

  const openFilePicker = () => fileInputEl?.click();

  return () => {
    const { runtime } = handle.props;
    const { state } = controller;

    if (!registeredBeforeUnload) {
      handle.queueTask(() => {
        if (registeredBeforeUnload || typeof window === "undefined") return;
        registeredBeforeUnload = true;
        window.addEventListener(
          "beforeunload",
          (event) => {
            if (controller.state.busy) event.preventDefault();
          },
          { signal: handle.signal },
        );
      });
    }

    return (
      <main id="main" class="workspace">
        <h1 class="sr-only">Video compressor</h1>

        <input
          id="file"
          type="file"
          accept="video/*,.mkv,.avi,.wmv,.flv,.ts"
          hidden
          mix={[
            ref((node, signal) => {
              fileInputEl = node as HTMLInputElement;
              signal.addEventListener(
                "abort",
                () => {
                  if (fileInputEl === node) fileInputEl = null;
                },
                { once: true },
              );
            }),
            on("change", (event) => {
              const input = event.currentTarget;
              const chosen = input.files?.[0];
              input.value = "";
              if (chosen) controller.loadFile(chosen);
            }),
          ]}
        />

        {state.file ? (
          <FileToolbar
            filename={state.file.name}
            fileMeta={controller.getFileMeta()}
            busy={state.busy}
            onOpenFile={openFilePicker}
          />
        ) : null}

        <AlertBanner message={state.errorMessage} />

        <section id="edit-panel" aria-label="Video editor">
          <div class="editor">
            <div class="editing">
              <PreviewStage
                hasFile={Boolean(state.file)}
                busy={state.busy}
                previewMode={state.previewMode}
                meta={state.meta}
                cropActive={state.cropActive}
                crop={state.crop}
                onOpenFile={openFilePicker}
                onDropFile={controller.loadFile}
                onChangeCrop={controller.setCrop}
                onVideoElement={controller.setPreviewVideo}
                onCanvasElement={controller.setPreviewCanvas}
              />

              {state.meta ? (
                <TrimTimeline
                  meta={state.meta}
                  peaks={state.peaks}
                  waveformStatus={state.waveformStatus}
                  trimStart={state.trimStart}
                  trimEnd={state.trimEnd}
                  playhead={state.playhead}
                  busy={state.busy}
                  encodeProgress={state.encodeProgress}
                  onScrub={controller.scrub}
                  onTrimStartChange={(nextStart) =>
                    controller.applyTrimStart(nextStart, true)
                  }
                  onTrimEndChange={(nextEnd) =>
                    controller.applyTrimEnd(nextEnd, true)
                  }
                />
              ) : null}

              <ExportPanel
                hasFile={Boolean(state.file)}
                meta={state.meta}
                busy={state.busy}
                canCancelExport={state.busy && state.activeKind === "edit"}
                cancelCoolingDown={state.cancelCoolingDown}
                targetMbLabel={controller.getTargetMbLabel()}
                jobStatus={state.jobStatus}
                elapsedText={state.elapsedText}
                encodingFrameTime={state.encodingFrameTime}
                result={state.result}
                onExport={() => void controller.startExport()}
                onCancel={controller.cancelExport}
                onEncoderCanvasElement={controller.setEncoderCanvas}
              />

              {state.file ? (
                <details id="advanced-settings">
                  <summary id="advanced-tab">Advanced</summary>
                  <div class="advanced-controls">
                    <CropControls
                      meta={state.meta}
                      busy={state.busy}
                      cropActive={state.cropActive}
                      crop={state.crop}
                      onToggleCrop={controller.toggleCrop}
                      onClearCrop={controller.clearCrop}
                      onChangeCrop={controller.setCrop}
                    />

                    <ExportSettings
                      meta={state.meta}
                      busy={state.busy}
                      trimStart={state.trimStart}
                      trimEnd={state.trimEnd}
                      startInput={state.startInput}
                      endInput={state.endInput}
                      targetInput={state.targetInput}
                      format={state.format}
                      audioMode={state.audioMode}
                      resolution={state.resolution}
                      fps={state.fps}
                      onStartInput={(raw) => {
                        state.startInput = raw;
                        const parsed = Number(raw);
                        if (raw.trim() !== "" && Number.isFinite(parsed)) {
                          controller.applyTrimStart(parsed, false);
                        } else {
                          handle.update();
                        }
                      }}
                      onStartCommit={controller.commitStartInput}
                      onEndInput={(raw) => {
                        state.endInput = raw;
                        const parsed = Number(raw);
                        if (raw.trim() !== "" && Number.isFinite(parsed)) {
                          controller.applyTrimEnd(parsed, false);
                        } else {
                          handle.update();
                        }
                      }}
                      onEndCommit={controller.commitEndInput}
                      onPreviewClip={controller.previewClip}
                      onTargetInput={(raw) =>
                        controller.updateSetting("targetInput", raw)
                      }
                      onFormatChange={(next) =>
                        controller.updateSetting("format", next)
                      }
                      onAudioModeChange={(next) =>
                        controller.updateSetting("audioMode", next)
                      }
                      onResolutionChange={(next) =>
                        controller.updateSetting("resolution", next)
                      }
                      onFpsChange={(next) =>
                        controller.updateSetting("fps", next)
                      }
                    />

                    <AdvancedFfmpegPanel
                      file={state.file}
                      busy={state.busy}
                      onBusyChange={controller.setAdvancedBusy}
                      onError={controller.setError}
                      runFfmpegCommand={runtime?.runFfmpegCommand}
                      onDiagnostic={(outcome, reason, elapsedSeconds) => {
                        runtime?.reportDiagnostic({
                          stage: "ffmpeg",
                          outcome,
                          reason,
                          elapsedSeconds,
                          file: state.file,
                          meta: state.meta,
                        });
                      }}
                    />
                  </div>
                </details>
              ) : null}
            </div>
          </div>
        </section>
      </main>
    );
  };
}
