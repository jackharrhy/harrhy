import {
  createIslandRuntime,
  handOffToDocumentNavigation,
} from "@harrhy/ui/client";
import type { AppRuntime } from "remix/component";
import {
  GARDEN_CLIENT_MODULE_URL,
  GardenMug,
  NowPlaying,
  NowPlayingCard,
  parseNowPlayingTrack,
  type GardenMugProps,
  type NowPlayingProps,
  type NowPlayingTrack,
} from "./garden/islands.tsx";
import { configureMugEngine } from "./garden/mug-engine.ts";
import cuppaModel from "./mug/cuppa.txt?raw";
import PicoCADViewer from "./mug/pico-cad-viewer.js";

export {
  GardenMug,
  NowPlaying,
  NowPlayingCard,
  parseNowPlayingTrack,
  type GardenMugProps,
  type NowPlayingProps,
  type NowPlayingTrack,
};

configureMugEngine({ Viewer: PicoCADViewer, model: cuppaModel });

const CLIENT_ISLAND_MODULES = {
  [GARDEN_CLIENT_MODULE_URL]: async () => ({
    GardenMug,
    NowPlaying,
  }),
};

const NON_GARDEN_FRAME_PATH_RE =
  /^\/(?:_auth\/|auth\/|_plugins\/|_telemetry\/|tools\/|api\/|asset\/|assets\/|healthz(?:\/|$))|\.(?:rss|xml|ics|txt|json|csv)$/i;

export function startGardenClient(): AppRuntime {
  return createIslandRuntime({
    modules: CLIENT_ISLAND_MODULES,
    nonFramePathRe: NON_GARDEN_FRAME_PATH_RE,
    viewTransitions: true,
    inspectFrameResponse(response, finalUrl) {
      const redirectHref = response.headers.get("X-Garden-Redirect");
      if (redirectHref) {
        handOffToDocumentNavigation(redirectHref);
      }

      const needsIsolatedDoc =
        Boolean(response.headers.get("Cross-Origin-Embedder-Policy")) !==
        window.crossOriginIsolated;

      if (
        finalUrl.origin !== window.location.origin ||
        response.headers.get("X-Garden-Layout") === "standalone" ||
        needsIsolatedDoc
      ) {
        handOffToDocumentNavigation(finalUrl.href);
      }
    },
  });
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener(
      "DOMContentLoaded",
      () => {
        startGardenClient();
      },
      { once: true },
    );
  } else {
    startGardenClient();
  }
}
