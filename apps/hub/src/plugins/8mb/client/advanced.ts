import { FFmpeg, FFFSType } from "@ffmpeg/ffmpeg";
import { parseCommand } from "./domain.ts";
import { FfmpegCancelledError, inferOutputMime } from "./saved-commands.ts";
import type { FfmpegOutputResult, FfmpegRunOptions } from "./types.ts";

export async function executeFfmpegCommand({
  file,
  command,
  signal,
  onLog,
  onStatus,
}: FfmpegRunOptions): Promise<FfmpegOutputResult> {
  const ext = file.name.match(/\.([a-z0-9]+)$/i)?.[1] ?? "bin";
  const inputPath = `/source/input.${ext}`;
  const parsed = parseCommand(command, inputPath);

  if (signal?.aborted) {
    throw new FfmpegCancelledError();
  }

  onStatus("Loading FFmpeg…");
  const engine = new FFmpeg();
  let stopped = false;

  const abortListener = () => {
    stopped = true;
    engine.terminate();
  };
  signal?.addEventListener("abort", abortListener, { once: true });

  engine.on("log", ({ message }) => {
    if (!stopped) onLog(message);
  });

  engine.on("progress", ({ progress }) => {
    if (!stopped) {
      const percent = Math.max(0, Math.min(100, Math.round(progress * 100)));
      onStatus(`Processing ${percent}%…`);
    }
  });

  try {
    const threaded =
      typeof crossOriginIsolated !== "undefined" &&
      crossOriginIsolated &&
      typeof SharedArrayBuffer !== "undefined";
    const coreBase = new URL(
      `/_plugins/8mb/runtime/${threaded ? "ffmpeg-mt" : "ffmpeg"}/`,
      location.origin,
    );
    await engine.load({
      coreURL: new URL("ffmpeg-core.js", coreBase).href,
      wasmURL: new URL("ffmpeg-core.wasm", coreBase).href,
      ...(threaded
        ? { workerURL: new URL("ffmpeg-core.worker.js", coreBase).href }
        : {}),
    });
    if (stopped || signal?.aborted) throw new FfmpegCancelledError();

    await engine.createDir("/source");
    await engine.mount(
      FFFSType.WORKERFS,
      { blobs: [{ name: `input.${ext}`, data: file }] },
      "/source",
    );
    if (stopped || signal?.aborted) throw new FfmpegCancelledError();

    onStatus("Running command…");
    const code = await engine.exec(["-y", ...parsed.args]);
    if (stopped || signal?.aborted) throw new FfmpegCancelledError();
    if (code !== 0) {
      throw new Error(
        `FFmpeg exited with code ${code}. Check the log and adjust your command.`,
      );
    }

    const data = await engine.readFile(parsed.output);
    if (stopped || signal?.aborted) throw new FfmpegCancelledError();
    if (typeof data === "string") {
      throw new Error("Expected a binary output.");
    }

    const mime = inferOutputMime(parsed.output);
    const bytes = new Uint8Array(data);
    return {
      blob: new Blob([bytes], { type: mime }),
      filename: parsed.output,
      mime,
      sizeBytes: data.length,
    };
  } catch (err) {
    if (stopped || signal?.aborted) {
      throw new FfmpegCancelledError();
    }
    throw err;
  } finally {
    signal?.removeEventListener("abort", abortListener);
    engine.terminate();
  }
}
