/** WebCodecs + Mediabunny MP4 exporter for Replay Studio. */
import {
  BufferTarget,
  CanvasSource,
  getFirstEncodableVideoCodec,
  Mp4OutputFormat,
  Output,
  QUALITY_HIGH,
} from "mediabunny";
import { replayFrameSize } from "../../plow/replay.ts";
import { drawReplayFrame, FPS, type LoadedReplay } from "./replay-render.ts";

export interface ExportReplayCallbacks {
  onStatus(message: string): void;
  onProgress(progress: number | null, videoTime?: number): void;
}

export async function exportReplayMp4(
  r: LoadedReplay,
  callbacks: ExportReplayCallbacks,
): Promise<void> {
  const size = replayFrameSize(r.state.aspect);
  if (typeof VideoEncoder === "undefined") {
    callbacks.onStatus(
      "This browser can't encode video. Try Chrome, Edge, or Safari 16.4+, or share the link instead.",
    );
    return;
  }
  const codec = await getFirstEncodableVideoCodec(["avc", "vp9", "av1"], {
    width: size.width,
    height: size.height,
  });
  if (!codec) {
    callbacks.onStatus(
      "No supported video encoder found. Share the link instead.",
    );
    return;
  }

  callbacks.onProgress(0);
  callbacks.onStatus("Rendering…");

  const target = new BufferTarget();
  const output = new Output({
    format: new Mp4OutputFormat({ fastStart: "in-memory" }),
    target,
  });
  const offscreen = document.createElement("canvas");
  offscreen.width = size.width;
  offscreen.height = size.height;
  const ctx = offscreen.getContext("2d")!;
  const source = new CanvasSource(offscreen, { codec, bitrate: QUALITY_HIGH });
  output.addVideoTrack(source, { frameRate: FPS });

  try {
    await output.start();
    const frames = r.state.lengthSec * FPS;
    for (let i = 0; i <= frames; i++) {
      const vt = i / FPS;
      drawReplayFrame(ctx, r, vt);
      await source.add(vt, 1 / FPS);
      if (i % 15 === 0) {
        callbacks.onProgress(i / frames, vt);
      }
    }
    source.close();
    await output.finalize();
    const blob = new Blob([target.buffer!], { type: "video/mp4" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `where-the-plow-${new Date(r.state.until).toISOString().slice(0, 10)}.mp4`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
    callbacks.onStatus(
      `Saved ${(blob.size / 1_048_576).toFixed(1)} MB (${codec.toUpperCase()}).`,
    );
  } catch (err) {
    await output.cancel().catch(() => undefined);
    callbacks.onStatus(`Export failed: ${(err as Error).message}`);
  } finally {
    callbacks.onProgress(null);
  }
}
