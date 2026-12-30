import { Play } from "lucide";
import { on, ref, type Handle } from "remix/component";
import {
  conversionAdvice,
  formatMegabytes,
  parseCommand,
  WASM_INPUT_LIMIT,
} from "../domain.ts";
import { DEFAULT_COMMAND, FfmpegCancelledError } from "../saved-commands.ts";
import type {
  DiagnosticOutcome,
  FfmpegOutputResult,
  FfmpegRunOptions,
} from "../types.ts";
import { LucideIcon } from "./lucide-icon.tsx";
import { SavedCommandsBar } from "./saved-commands-bar.tsx";

export interface AdvancedFfmpegPanelProps {
  file: File | undefined;
  busy: boolean;
  onBusyChange: (busy: boolean) => void;
  onError: (message: string) => void;
  runFfmpegCommand?: (options: FfmpegRunOptions) => Promise<FfmpegOutputResult>;
  onDiagnostic?: (
    outcome: DiagnosticOutcome,
    reason: string,
    elapsedSeconds: number,
  ) => void;
}

interface CommandPreviewOutput {
  url: string;
  filename: string;
  mime: string;
  width: number;
  height: number;
}

export function AdvancedFfmpegPanel(handle: Handle<AdvancedFfmpegPanelProps>) {
  let commandText = DEFAULT_COMMAND;
  let running = false;
  let runAbort: AbortController | null = null;
  let statusText = "";
  let trackedFile: File | undefined;
  let logs = "";
  let logsEl: HTMLPreElement | null = null;
  let output: CommandPreviewOutput | null = null;

  function clearOutput() {
    if (output?.url && typeof URL !== "undefined") {
      URL.revokeObjectURL(output.url);
    }
    output = null;
  }

  handle.signal.addEventListener(
    "abort",
    () => {
      runAbort?.abort();
      runAbort = null;
      clearOutput();
    },
    { once: true },
  );

  async function startCommandRun() {
    const {
      file,
      busy,
      onBusyChange,
      onError,
      runFfmpegCommand,
      onDiagnostic,
    } = handle.props;
    if (!file || busy || !runFfmpegCommand) return;

    onError("");
    if (file.size >= WASM_INPUT_LIMIT) {
      onError(conversionAdvice(file.size));
      return;
    }

    const ext = file.name.match(/\.([a-z0-9]+)$/i)?.[1] ?? "bin";
    try {
      parseCommand(commandText, `/source/input.${ext}`);
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
      return;
    }

    clearOutput();
    logs = "";
    statusText = "Loading FFmpeg…";
    running = true;
    const controller = new AbortController();
    runAbort = controller;
    const begun = performance.now();
    onBusyChange(true);
    handle.update();

    try {
      const result = await runFfmpegCommand({
        file,
        command: commandText,
        signal: controller.signal,
        onLog: (line) => {
          logs = (logs ? `${logs}\n${line}` : line).slice(-60000);
          handle.update();
          handle.queueTask(() => {
            if (logsEl) {
              logsEl.scrollTop = logsEl.scrollHeight;
            }
          });
        },
        onStatus: (nextStatus) => {
          statusText = nextStatus;
          handle.update();
        },
      });

      if (handle.signal.aborted) return;

      output = {
        url: URL.createObjectURL(result.blob),
        filename: result.filename,
        mime: result.mime,
        width: 640,
        height: 360,
      };
      statusText = `Complete - ${formatMegabytes(result.sizeBytes)} - ${result.filename}`;
      onDiagnostic?.("succeeded", "none", (performance.now() - begun) / 1000);
    } catch (err) {
      if (handle.signal.aborted) return;
      const elapsed = (performance.now() - begun) / 1000;
      if (err instanceof FfmpegCancelledError || controller.signal.aborted) {
        statusText = "Command stopped.";
        onDiagnostic?.("cancelled", "none", elapsed);
      } else {
        onError(err instanceof Error ? err.message : String(err));
        statusText = "Command failed. Check the log.";
        onDiagnostic?.("failed", "other", elapsed);
      }
    } finally {
      if (runAbort === controller) runAbort = null;
      running = false;
      onBusyChange(false);
      if (!handle.signal.aborted) handle.update();
    }
  }

  return () => {
    const { file, busy, onError } = handle.props;

    if (file !== trackedFile) {
      trackedFile = file;
      if (!running) {
        statusText = file ? `Input: ${file.name}` : "";
      }
    }

    const oversize = Boolean(file && file.size >= WASM_INPUT_LIMIT);
    const runDisabled = busy || !file || oversize;
    const isImageOutput = Boolean(output?.mime.startsWith("image/"));
    const isVideoOrAudioOutput = Boolean(
      output &&
      !output.mime.startsWith("image/") &&
      output.mime !== "application/octet-stream",
    );

    return (
      <details id="ffmpeg-workspace">
        <summary id="ffmpeg-toggle">FFmpeg command</summary>
        <section id="advanced-panel" aria-label="Advanced FFmpeg workspace">
          <div class="advanced-intro">
            <p class="muted">
              Use <code>input.ext</code> for the selected file. Omit{" "}
              <code>-i</code> to insert it automatically.
            </p>
            <p class="hint">
              Input limit: 2 GiB. Large files may run out of memory.
            </p>
          </div>

          <SavedCommandsBar
            commandText={commandText}
            disabled={running}
            onSelectCommand={(nextCommand) => {
              commandText = nextCommand;
              handle.update();
            }}
            onError={onError}
          />

          <label>
            Command arguments
            <textarea
              id="command"
              name="command"
              spellcheck={false}
              rows={3}
              value={commandText}
              disabled={running}
              mix={on("input", (event) => {
                commandText = event.currentTarget.value;
                handle.update();
              })}
            />
          </label>

          <div class="advanced-actions">
            <button
              id="run-command"
              type="button"
              class="primary with-icon"
              disabled={runDisabled}
              title={
                oversize ? "Browser FFmpeg supports files below 2 GiB." : ""
              }
              mix={on("click", () => void startCommandRun())}
            >
              <LucideIcon icon={Play} />
              Run command
            </button>

            {running ? (
              <button
                id="stop-command"
                type="button"
                mix={on("click", () => runAbort?.abort())}
              >
                Stop
              </button>
            ) : null}

            <span id="advanced-status" role="status" class="hint">
              {statusText}
            </span>
          </div>

          <pre
            id="logs"
            role="log"
            tabIndex={0}
            aria-label="FFmpeg output"
            mix={ref((node, signal) => {
              logsEl = node as HTMLPreElement;
              signal.addEventListener(
                "abort",
                () => {
                  if (logsEl === node) logsEl = null;
                },
                { once: true },
              );
            })}
          >
            {logs}
          </pre>

          {output ? (
            <div id="advanced-result">
              <div class="section-line">
                <h2>Command output</h2>
                <a
                  id="advanced-download"
                  class="button primary"
                  href={output.url}
                  download={output.filename}
                >
                  Save output
                </a>
              </div>

              {isImageOutput ? (
                <img
                  id="advanced-image"
                  src={output.url}
                  alt={`Converted image preview: ${output.filename}`}
                  width={output.width}
                  height={output.height}
                  mix={on("load", (event) => {
                    const img = event.currentTarget;
                    if (
                      output &&
                      img.naturalWidth > 0 &&
                      img.naturalHeight > 0 &&
                      (output.width !== img.naturalWidth ||
                        output.height !== img.naturalHeight)
                    ) {
                      output = {
                        ...output,
                        width: img.naturalWidth,
                        height: img.naturalHeight,
                      };
                      handle.update();
                    }
                  })}
                />
              ) : null}

              {isVideoOrAudioOutput ? (
                <video
                  id="advanced-video"
                  src={output.url}
                  controls
                  playsInline
                  aria-label="Command output preview"
                />
              ) : null}
            </div>
          ) : null}
        </section>
      </details>
    );
  };
}
