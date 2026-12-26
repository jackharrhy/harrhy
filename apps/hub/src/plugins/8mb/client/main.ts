import { mountDataIslands, runClientBoot } from "@harrhy/orbit/remix";
import { createElement } from "remix/component";
import { executeFfmpegCommand } from "./advanced.ts";
import { EightMbApp } from "./app.tsx";
import { createDiagnostics } from "./diagnostics.ts";
import { DEFAULT_LIMIT } from "./domain.ts";
import { clearLegacyCache } from "./legacy-cache.ts";
import { createPreview } from "./preview.ts";
import { clearStaleExports } from "./storage.ts";
import type { EightMbBrowserRuntime, Metadata } from "./types.ts";

function createBrowserRuntime(): EightMbBrowserRuntime {
  let latestFile: File | undefined;
  let latestMeta: Metadata | undefined;
  const diagnostics = createDiagnostics({
    context: () => ({
      bytes: latestFile?.size,
      container: latestFile
        ? (latestFile.name
            .match(/\.(mp4|mkv|mov|webm)$/i)?.[1]
            ?.toLowerCase() ?? "other")
        : undefined,
      duration: latestMeta?.duration,
      height: latestMeta?.height,
      videoCodec: latestMeta?.videoCodec,
      audioCodec: latestMeta?.audioCodec,
    }),
  });

  return {
    createMediaWorker: () =>
      new Worker(new URL("./media.worker.ts", import.meta.url), {
        type: "module",
      }),
    createPreview,
    runFfmpegCommand: executeFfmpegCommand,
    async removeTemporaryFile(name: string) {
      if (!navigator.storage?.getDirectory) return;
      const dir = await navigator.storage.getDirectory();
      await dir.removeEntry(name).catch(() => {});
    },
    reportDiagnostic({ file, meta, ...event }) {
      latestFile = file;
      latestMeta = meta;
      diagnostics.report(event);
    },
  };
}

runClientBoot(() => {
  void clearLegacyCache();
  void clearStaleExports();
  return mountDataIslands(".eightmb-app-mount", (node) => {
    const rawTarget = Number(node.dataset.defaultTargetMb ?? "");
    const defaultTargetMb =
      Number.isFinite(rawTarget) && rawTarget > 0
        ? rawTarget
        : DEFAULT_LIMIT / 1e6;
    return createElement(EightMbApp, {
      defaultTargetMb,
      runtime: createBrowserRuntime(),
    });
  });
});
