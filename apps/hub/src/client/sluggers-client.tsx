import { createIslandRuntime } from "@harrhy/ui/client";
import type { AppRuntime } from "remix/component";
import { SluggersDraftRoom } from "./sluggers/draft-room.tsx";

export { SluggersDraftRoom };

const SLUGGERS_ISLAND_EXPORTS: Record<string, unknown> = {
  SluggersDraftRoom,
};

const CLIENT_ISLAND_MODULES = {
  "/assets/sluggers-client.js": async () => SLUGGERS_ISLAND_EXPORTS,
  "/assets/ui-islands.js": () => import("./ui-islands.tsx"),
};

const NON_SLUGGERS_FRAME_PATH_RE =
  /^\/(?:_auth\/|fonts|images\/|api\/)|\/draft\/(?:stream|state)$|\.(?:otf|png|jpg|jpeg|webp|svg|json)$/i;

export function startSluggersClient(): AppRuntime {
  return createIslandRuntime({
    modules: CLIENT_ISLAND_MODULES,
    nonFramePathRe: NON_SLUGGERS_FRAME_PATH_RE,
  });
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener(
      "DOMContentLoaded",
      () => {
        startSluggersClient();
      },
      { once: true },
    );
  } else {
    startSluggersClient();
  }
}
