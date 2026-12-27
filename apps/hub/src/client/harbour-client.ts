import { createIslandRuntime } from "@harrhy/ui/client";
import type { AppRuntime } from "remix/component";

const CLIENT_ISLAND_MODULES = {
  "/assets/harbour-islands.js": () => import("./harbour-islands.tsx"),
  "/assets/ui-islands.js": () => import("./ui-islands.tsx"),
};

const NON_PUBLIC_FRAME_PATH_RE =
  /^\/(?:_auth\/|media\/|manage(?:\/|$)|mcp(?:\/|$)|api\/|rss\/)|\.(?:rss|xml|ics|txt|json|csv)$/i;

export function startHarbourClient(): AppRuntime {
  return createIslandRuntime({
    modules: CLIENT_ISLAND_MODULES,
    nonFramePathRe: NON_PUBLIC_FRAME_PATH_RE,
  });
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener(
      "DOMContentLoaded",
      () => {
        startHarbourClient();
      },
      { once: true },
    );
  } else {
    startHarbourClient();
  }
}
