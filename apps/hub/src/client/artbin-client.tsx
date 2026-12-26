import { createIslandRuntime } from "@harrhy/ui/client";
import type { AppRuntime } from "remix/component";
import {
  BspViewer,
  type BspViewerProps,
  type SkyboxSide,
} from "./artbin/bsp-viewer.tsx";
import {
  InfiniteFiles,
  type InfiniteFileItem,
  type InfiniteFilesProps,
  type InfiniteFileTag,
} from "./artbin/infinite-files.tsx";
import {
  getModelFormat,
  ModelViewer,
  type ModelFormat,
  type ModelViewerProps,
} from "./artbin/model-viewer.tsx";

export {
  BspViewer,
  getModelFormat,
  InfiniteFiles,
  ModelViewer,
  type BspViewerProps,
  type InfiniteFileItem,
  type InfiniteFilesProps,
  type InfiniteFileTag,
  type ModelFormat,
  type ModelViewerProps,
  type SkyboxSide,
};

const ARTBIN_ISLAND_EXPORTS: Record<string, unknown> = {
  BspViewer,
  InfiniteFiles,
  ModelViewer,
};

const CLIENT_ISLAND_MODULES = {
  "/assets/artbin-client.js": async () => ARTBIN_ISLAND_EXPORTS,
  "/assets/harbour-islands.js": () => import("./harbour-islands.tsx"),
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
