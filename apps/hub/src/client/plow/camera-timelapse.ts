/**
 * Instant browser MP4 timelapse builder for archived camera frames.
 *
 * - For H.264 keyframes (`video/h264`, NTV): ZERO re-encoding! Feeds AVCC
 *   packets directly into `mediabunny` `EncodedVideoPacketSource("avc")`.
 * - For JPEG frames (`image/jpeg`, 511 NL & City): decodes each JPEG to an
 *   offscreen canvas and encodes via `CanvasSource` + WebCodecs.
 */
import {
  BufferTarget,
  CanvasSource,
  EncodedPacket,
  EncodedVideoPacketSource,
  getFirstEncodableVideoCodec,
  Mp4OutputFormat,
  Output,
  QUALITY_HIGH,
} from "mediabunny";
import type { ArchiveFrameItem } from "./camera-coverage.ts";
import { fetchKeyframeBytes, parseAnnexBKeyframe } from "./h264-viewer.tsx";

export interface TimelapseCallbacks {
  onStatus(message: string): void;
  onProgress(progress: number | null): void;
}

function triggerDownload(blob: Blob, filename: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}

/**
 * Builds and downloads an MP4 timelapse from the selected archive frames.
 */
export async function exportCameraTimelapse(
  cameraSlug: string,
  frames: readonly ArchiveFrameItem[],
  fps: number,
  callbacks: TimelapseCallbacks,
  signal?: AbortSignal,
): Promise<void> {
  if (frames.length === 0) {
    callbacks.onStatus("No frames match the selected range.");
    return;
  }
  const safeFps = Math.max(1, Math.min(60, Math.round(fps)));
  const isH264 = frames.every((f) => f.content_type === "video/h264");
  callbacks.onProgress(0);

  if (isH264) {
    await exportZeroReencodeH264(
      cameraSlug,
      frames,
      safeFps,
      callbacks,
      signal,
    );
  } else {
    await exportJpegTimelapse(cameraSlug, frames, safeFps, callbacks, signal);
  }
}

async function exportZeroReencodeH264(
  cameraSlug: string,
  frames: readonly ArchiveFrameItem[],
  fps: number,
  callbacks: TimelapseCallbacks,
  signal?: AbortSignal,
): Promise<void> {
  callbacks.onStatus(
    `Muxing ${frames.length} H.264 keyframes (zero re-encode)…`,
  );
  const target = new BufferTarget();
  const output = new Output({
    format: new Mp4OutputFormat({ fastStart: "in-memory" }),
    target,
  });
  const source = new EncodedVideoPacketSource("avc");
  output.addVideoTrack(source, { frameRate: fps });

  try {
    await output.start();
    let written = 0;
    const frameDur = 1 / fps;

    for (let i = 0; i < frames.length; i++) {
      if (signal?.aborted) throw new Error("Cancelled");
      const frame = frames[i]!;
      const raw = await fetchKeyframeBytes(frame.url, signal);
      const parsed = parseAnnexBKeyframe(raw);
      if (!parsed) continue;

      const packet = new EncodedPacket(
        parsed.avccPayload,
        "key",
        written * frameDur,
        frameDur,
      );
      await source.add(
        packet,
        written === 0
          ? {
              decoderConfig: {
                codec: parsed.codec,
                codedWidth: parsed.width,
                codedHeight: parsed.height,
                description: parsed.avcC,
              },
            }
          : undefined,
      );
      written += 1;
      if (i % 4 === 0 || i === frames.length - 1) {
        callbacks.onProgress((i + 1) / frames.length);
      }
    }

    if (written === 0) {
      throw new Error("No valid H.264 keyframes could be read.");
    }
    source.close();
    await output.finalize();

    const blob = new Blob([target.buffer!], { type: "video/mp4" });
    const firstDate = new Date(frames[0]!.at).toISOString().slice(0, 10);
    triggerDownload(blob, `${cameraSlug}-timelapse-${firstDate}.mp4`);
    callbacks.onStatus(
      `Saved ${(blob.size / 1_048_576).toFixed(2)} MB (${written} frames, zero re-encode).`,
    );
  } catch (err) {
    await output.cancel().catch(() => undefined);
    callbacks.onStatus(`Timelapse failed: ${(err as Error).message}`);
  } finally {
    callbacks.onProgress(null);
  }
}

async function exportJpegTimelapse(
  cameraSlug: string,
  frames: readonly ArchiveFrameItem[],
  fps: number,
  callbacks: TimelapseCallbacks,
  signal?: AbortSignal,
): Promise<void> {
  if (typeof VideoEncoder === "undefined") {
    callbacks.onStatus(
      "This browser can't encode JPEG timelapses. Try Chrome, Edge, or Safari 16.4+.",
    );
    callbacks.onProgress(null);
    return;
  }

  callbacks.onStatus(`Loading first frame…`);
  const firstRes = await fetch(frames[0]!.url, { signal });
  if (!firstRes.ok) {
    callbacks.onStatus("Could not load first camera frame.");
    callbacks.onProgress(null);
    return;
  }
  const firstBitmap = await createImageBitmap(await firstRes.blob());
  // Even dimensions required by H.264/AVC encoders.
  const width = firstBitmap.width & ~1 || 640;
  const height = firstBitmap.height & ~1 || 480;

  const codec = await getFirstEncodableVideoCodec(["avc", "vp9", "av1"], {
    width,
    height,
  });
  if (!codec) {
    firstBitmap.close();
    callbacks.onStatus("No supported video encoder found.");
    callbacks.onProgress(null);
    return;
  }

  callbacks.onStatus(`Encoding ${frames.length} frames…`);
  const target = new BufferTarget();
  const output = new Output({
    format: new Mp4OutputFormat({ fastStart: "in-memory" }),
    target,
  });
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d")!;
  const source = new CanvasSource(canvas, { codec, bitrate: QUALITY_HIGH });
  output.addVideoTrack(source, { frameRate: fps });

  try {
    await output.start();
    const frameDur = 1 / fps;
    let written = 0;

    for (let i = 0; i < frames.length; i++) {
      if (signal?.aborted) throw new Error("Cancelled");
      let bmp: ImageBitmap | null = null;
      if (i === 0) {
        bmp = firstBitmap;
      } else {
        const res = await fetch(frames[i]!.url, { signal }).catch(() => null);
        if (res?.ok) {
          bmp = await createImageBitmap(await res.blob()).catch(() => null);
        }
      }
      if (!bmp) continue;
      ctx.drawImage(bmp, 0, 0, width, height);
      bmp.close();
      await source.add(written * frameDur, frameDur);
      written += 1;
      if (i % 4 === 0 || i === frames.length - 1) {
        callbacks.onProgress((i + 1) / frames.length);
      }
    }

    source.close();
    await output.finalize();
    const blob = new Blob([target.buffer!], { type: "video/mp4" });
    const firstDate = new Date(frames[0]!.at).toISOString().slice(0, 10);
    triggerDownload(blob, `${cameraSlug}-timelapse-${firstDate}.mp4`);
    callbacks.onStatus(
      `Saved ${(blob.size / 1_048_576).toFixed(2)} MB (${written} frames, ${codec.toUpperCase()}).`,
    );
  } catch (err) {
    await output.cancel().catch(() => undefined);
    callbacks.onStatus(`Timelapse failed: ${(err as Error).message}`);
  } finally {
    callbacks.onProgress(null);
  }
}
