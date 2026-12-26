import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "remix/component";
import { renderToString } from "remix/component/server";
import { createEightMbController } from "../src/plugins/8mb/client/controller.ts";
import {
  clampCrop,
  computeVideoBitrateLabel,
  fittedPreviewRect,
  formatPlayheadTime,
  parseCommand,
} from "../src/plugins/8mb/client/domain.ts";
import {
  DEFAULT_FAVORITES,
  inferOutputMime,
  loadSavedCommands,
  persistSavedCommands,
  renameSavedCommand,
} from "../src/plugins/8mb/client/saved-commands.ts";
import type {
  EightMbBrowserRuntime,
  MediaRequest,
  MediaResponse,
} from "../src/plugins/8mb/client/types.ts";
import { EightMbPublic } from "../src/plugins/8mb/ssr.tsx";
import { createEdgeRouter } from "../src/routers/edge.ts";

class FakeMediaWorker extends EventTarget {
  readonly requests: MediaRequest[] = [];
  terminated = false;

  postMessage(message: MediaRequest): void {
    this.requests.push(message);
  }

  emit(response: MediaResponse): void {
    this.dispatchEvent(new MessageEvent("message", { data: response }));
  }

  terminate(): void {
    this.terminated = true;
  }
}

test("EightMbPublic server-renders Remix 3 workspace shell with SVG icons and custom target", async () => {
  const html = await renderToString(
    createElement(EightMbPublic, { props: { targetMb: "25" } }),
  );

  assert.match(html, /class="[^"]*\beightmb-plugin-root\b[^"]*"/);
  assert.match(html, /class="eightmb-app-mount"/);
  assert.match(html, /data-default-target-mb="25"/);
  assert.match(html, /<main id="main" class="workspace">/);
  assert.match(html, /Drop a video here\./);
  assert.match(html, /Files stay on this device\./);
  assert.match(html, /<svg[^>]*aria-hidden="true"/);
  assert.match(html, /<video id="video"[^>]*hidden/);
  assert.match(html, /<canvas id="frame"[^>]*hidden/);
  assert.match(html, /src="\/assets\/eightmb-client\.js"/);
  assert.doesNotMatch(html, /data-lucide=/);
});

test("domain geometry, time formatting, bitrate budget, and saved command helpers", () => {
  assert.deepEqual(
    clampCrop({ left: 11, top: 7, width: 501, height: 400 }, 320, 240),
    { left: 10, top: 6, width: 310, height: 234 },
  );

  const fitted = fittedPreviewRect(800, 400, 1920, 1080);
  assert.ok(Math.abs(fitted.scale - 400 / 1080) < 1e-6);
  assert.ok(fitted.left > 40);
  assert.equal(fitted.top, 0);

  assert.equal(formatPlayheadTime(65.439), "1:05.43");

  const label = computeVideoBitrateLabel({
    meta: {
      duration: 10,
      width: 1920,
      height: 1080,
      audioCodec: "aac",
      audioBitrate: 128000,
      videoCodec: "avc",
      decodable: true,
    },
    trimStart: 0,
    trimEnd: 10,
    targetMb: 8,
    audioMode: "compress",
    resolution: "auto",
  });
  assert.match(label, /kb\/s$/);

  assert.equal(
    computeVideoBitrateLabel({
      meta: {
        duration: 600,
        width: 1920,
        height: 1080,
        audioCodec: "aac",
        audioBitrate: 320000,
        videoCodec: "avc",
        decodable: true,
      },
      trimStart: 0,
      trimEnd: 600,
      targetMb: 0.2,
      audioMode: "keep",
      resolution: "0",
    }),
    "Increase size or trim",
  );

  const parsed = parseCommand(
    '-vf "fps=12,scale=480:-1" -c:v gif clip.gif',
    "/source/input.mov",
  );
  assert.deepEqual(parsed, {
    args: [
      "-i",
      "/source/input.mov",
      "-vf",
      "fps=12,scale=480:-1",
      "-c:v",
      "gif",
      "clip.gif",
    ],
    output: "clip.gif",
  });
  assert.equal(inferOutputMime("clip.gif"), "image/gif");

  const store = new Map<string, string>();
  const fakeStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
  };
  assert.deepEqual(loadSavedCommands(fakeStorage), DEFAULT_FAVORITES);
  const renamed = renameSavedCommand(
    { ...DEFAULT_FAVORITES },
    "Extract MP3",
    "Podcast MP3",
  );
  assert.deepEqual(Object.keys(renamed), [
    "H.264 video",
    "Podcast MP3",
    "GIF · 10 fps",
  ]);
  assert.equal(persistSavedCommands(renamed, fakeStorage), true);
  assert.deepEqual(loadSavedCommands(fakeStorage), renamed);
});

test("EightMb controller drives inspect, trim/crop, export, invalidation, and cancellation", async () => {
  const workers: FakeMediaWorker[] = [];
  const removedTempFiles: string[] = [];
  let updates = 0;
  let seekedTo = -1;
  const abort = new AbortController();

  const runtime: EightMbBrowserRuntime = {
    createMediaWorker() {
      const worker = new FakeMediaWorker();
      workers.push(worker);
      return worker as unknown as Worker;
    },
    createPreview() {
      return {
        load() {},
        async seek(time) {
          seekedTo = time;
        },
        async play() {},
        pause() {},
        dispose() {},
      };
    },
    async runFfmpegCommand() {
      return {
        blob: new Blob([new Uint8Array([1, 2, 3])], { type: "video/mp4" }),
        filename: "output.mp4",
        mime: "video/mp4",
        sizeBytes: 3,
      };
    },
    async removeTemporaryFile(name) {
      removedTempFiles.push(name);
    },
    reportDiagnostic() {},
  };

  const controller = createEightMbController({
    defaultTargetMb: 10,
    getRuntime: () => runtime,
    signal: abort.signal,
    onChange: () => {
      updates++;
    },
  });

  controller.setPreviewVideo({} as HTMLVideoElement);
  controller.setPreviewCanvas({} as HTMLCanvasElement);
  assert.equal(controller.getTargetMbLabel(), "10");

  // Rejects empty files
  controller.loadFile(new File([], "empty.mp4", { type: "video/mp4" }));
  assert.equal(
    controller.state.errorMessage,
    "This file is empty. Choose another video.",
  );

  // Loads valid file and dispatches inspect worker
  const sample = new File([new Uint8Array(4096)], "demo.mp4", {
    type: "video/mp4",
  });
  controller.loadFile(sample);
  assert.equal(workers.length, 1);
  assert.equal(workers[0].requests[0]?.type, "inspect");
  assert.match(controller.getFileMeta(), /Reading video…/);

  workers[0].emit({
    type: "metadata",
    metadata: {
      duration: 24.5,
      width: 1280,
      height: 720,
      audioCodec: "aac",
      audioBitrate: 128000,
      videoCodec: "avc",
      decodable: true,
    },
  });
  workers[0].emit({ type: "waveform", peaks: [0.1, 0.5, 0.8] });
  workers[0].emit({ type: "waveform-status", text: "No audio track." });

  assert.equal(controller.state.trimStart, 0);
  assert.equal(controller.state.trimEnd, 24.5);
  assert.equal(controller.state.waveformStatus, "");
  assert.deepEqual(controller.state.peaks, [0.1, 0.5, 0.8]);

  // Clamps trim selection and seeks preview
  controller.applyTrimStart(4, true);
  assert.equal(controller.state.trimStart, 4);
  assert.equal(seekedTo, 4);

  controller.toggleCrop();
  assert.equal(controller.state.cropActive, true);
  assert.deepEqual(controller.state.crop, {
    left: 0,
    top: 0,
    width: 1280,
    height: 720,
  });

  // Starts export job and blocks loading another file while busy
  const exportPromise = controller.startExport();
  await exportPromise;
  assert.equal(workers.length, 2);
  assert.equal(controller.state.busy, true);

  controller.loadFile(sample);
  assert.match(controller.state.errorMessage, /Wait for the current export/);

  workers[1].emit({
    type: "progress",
    progress: 0.5,
    text: "Pass 1 · 1280 × 720 · 50%",
  });
  assert.equal(controller.state.encodeProgress?.progress, 0.5);

  workers[1].emit({
    type: "done",
    blob: new Blob([new Uint8Array(1024)], { type: "video/mp4" }),
    name: "demo-clip.mp4",
    temporary: "8mb-temp.tmp",
    width: 1280,
    height: 720,
  });
  assert.equal(controller.state.busy, false);
  assert.equal(controller.state.result?.filename, "demo-clip.mp4");
  assert.equal(controller.state.jobStatus, "Ready to save.");

  // Changing an export setting invalidates output and cleans up OPFS temp file
  controller.updateSetting("format", "webm");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(controller.state.result, null);
  assert.deepEqual(removedTempFiles, ["8mb-temp.tmp"]);

  // Supports cancelling an in-flight export
  await controller.startExport();
  assert.equal(workers.length, 3);
  controller.cancelExport();
  assert.deepEqual(workers[2].requests.at(-1), { type: "cancel" });
  workers[2].emit({ type: "cancelled" });
  assert.equal(controller.state.busy, false);
  assert.equal(controller.state.jobStatus, "Export cancelled.");
  assert.ok(updates > 5);

  abort.abort();
});

test("createEdgeRouter serves 8mb dedicated worker scripts with COEP require-corp and CORP same-origin", async () => {
  const edge = createEdgeRouter({
    env: {
      ASSETS: {
        fetch: async () =>
          new Response("export {};", {
            status: 200,
            headers: { "Content-Type": "text/javascript; charset=utf-8" },
          }),
      },
    } as never,
  });

  // 1. Worker bundle URLs always receive COEP: require-corp + CORP: same-origin
  for (const path of [
    "/assets/media.worker-CKjJp0ES.js",
    "/assets/worker-BzJKLsK6.js",
  ]) {
    const res = await edge.fetch(new Request(`https://harrhy.xyz${path}`));
    assert.equal(res.status, 200);
    assert.equal(
      res.headers.get("Cross-Origin-Embedder-Policy"),
      "require-corp",
    );
    assert.equal(
      res.headers.get("Cross-Origin-Resource-Policy"),
      "same-origin",
    );
  }

  // 2. Any /assets/* fetched with Sec-Fetch-Dest: worker receives COEP: require-corp
  const byHeader = await edge.fetch(
    new Request("https://harrhy.xyz/assets/custom-chunk.js", {
      headers: { "Sec-Fetch-Dest": "worker" },
    }),
  );
  assert.equal(byHeader.status, 200);
  assert.equal(
    byHeader.headers.get("Cross-Origin-Embedder-Policy"),
    "require-corp",
  );
  assert.equal(
    byHeader.headers.get("Cross-Origin-Resource-Policy"),
    "same-origin",
  );

  // 3. Regular client scripts get CORP: same-origin without forcing COEP
  const regular = await edge.fetch(
    new Request("https://harrhy.xyz/assets/eightmb-client.js", {
      headers: { "Sec-Fetch-Dest": "script" },
    }),
  );
  assert.equal(regular.status, 200);
  assert.equal(regular.headers.get("Cross-Origin-Embedder-Policy"), null);
  assert.equal(
    regular.headers.get("Cross-Origin-Resource-Policy"),
    "same-origin",
  );
});
