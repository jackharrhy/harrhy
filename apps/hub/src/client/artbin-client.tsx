import { createIslandRuntime } from "@harrhy/ui/client";
import type { AppRuntime } from "remix/component";
import { BspViewer } from "./artbin/bsp-viewer.tsx";
import { InfiniteFiles } from "./artbin/infinite-files.tsx";
import { getModelFormat, ModelViewer } from "./artbin/model-viewer.tsx";

export { BspViewer, getModelFormat, InfiniteFiles, ModelViewer };

const ARTBIN_ISLAND_EXPORTS: Record<string, unknown> = {
  BspViewer,
  InfiniteFiles,
  ModelViewer,
};

const CLIENT_ISLAND_MODULES = {
  "/assets/artbin-client.js": async () => ARTBIN_ISLAND_EXPORTS,
  "/assets/ui-islands.js": () => import("./ui-islands.tsx"),
};

const NON_ARTBIN_FRAME_PATH_RE =
  /^\/(?:_auth\/|media\/|api\/|og\.png(?:\/|$))|^\/folder\/.+\/download$|\.(?:rss|xml|ics|txt|json|csv|zip)$/i;

export function startArtbinClient(): AppRuntime {
  return createIslandRuntime({
    modules: CLIENT_ISLAND_MODULES,
    nonFramePathRe: NON_ARTBIN_FRAME_PATH_RE,
  });
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener(
      "DOMContentLoaded",
      () => {
        startArtbinClient();
      },
      { once: true },
    );
  } else {
    startArtbinClient();
  }
}
