import type { WorldSource } from "@harrhy/worldview-renderer";
import type { BspFormat } from "@harrhy/worldview-renderer/core";
import type { MapsViewElement } from "@harrhy/worldview-renderer/element";
import { clientEntry, css, ref, type Handle } from "remix/component";
import {
  createRenderPerfTracker,
  reportClientError,
} from "../client-telemetry.ts";

const ARTBIN_CLIENT_MODULE_URL = "/assets/artbin-client.js";

const rootStyle = css({ position: "relative", width: "100%" });
const mountStyle = css({ width: "100%" });
const helpStyle = css({
  background: "rgba(7, 16, 12, 0.72)",
  bottom: "0.625rem",
  color: "#d9f4df",
  fontSize: "0.6875rem",
  padding: "0.35rem 0.5rem",
  pointerEvents: "none",
  position: "absolute",
  right: "0.625rem",
});

export type SkyboxSide = "rt" | "bk" | "lf" | "ft" | "up" | "dn";

export type BspViewerProps = {
  bspUrl: string;
  paletteUrl?: string;
  wadUrls?: string[];
  walkabilityUrl?: string;
  format?: BspFormat | null;
  gameAssets?: Record<string, string>;
  skybox?: Partial<Record<SkyboxSide, string>>;
  sprites?: Record<string, string>;
  sounds?: Record<string, string>;
  height?: number;
};

export const BspViewer = clientEntry(
  `${ARTBIN_CLIENT_MODULE_URL}#BspViewer`,
  function BspViewer(handle: Handle<BspViewerProps>) {
    return () => {
      const height = handle.props.height ?? 480;
      return (
        <div mix={rootStyle}>
          <div
            aria-label="Interactive BSP map"
            mix={[
              mountStyle,
              ref((element, signal) => {
                void mountMapsView(element, handle.props, height, signal).catch(
                  (cause: unknown) => {
                    if (signal.aborted) return;
                    console.error("Maps: failed to initialize", cause);
                    reportClientError(cause, {
                      component: "artbin-bsp",
                      source: handle.props.bspUrl,
                    });
                    element.textContent =
                      "The interactive map could not be loaded.";
                    element.setAttribute("role", "alert");
                  },
                );
              }),
            ]}
          />
          <div mix={helpStyle}>
            {handle.props.format === "quake2-bsp38"
              ? "Click to capture · WASD to fly"
              : "Click to capture · WASD to move · V toggles noclip · G toggles navigation"}
          </div>
        </div>
      );
    };
  },
);

async function mountMapsView(
  mount: HTMLElement,
  props: BspViewerProps,
  height: number,
  signal: AbortSignal,
): Promise<void> {
  const initStart = performance.now();
  const { defineMapsViewElement } =
    await import("@harrhy/worldview-renderer/element");
  if (signal.aborted) return;

  defineMapsViewElement();
  const mapsView = document.createElement("tea-map-view") as MapsViewElement;
  mapsView.style.height = `${height}px`;
  mapsView.style.width = "100%";
  mapsView.setAttribute(
    "controls",
    props.format === "quake2-bsp38" ? "fly" : "walk",
  );
  const perfTracker = createRenderPerfTracker({
    engine: "webgpu",
    component: "artbin-bsp",
    canvas: mapsView.shadowRoot?.querySelector("canvas") ?? null,
  });
  mapsView.addEventListener("ready", () => {
    perfTracker.setInitMs(performance.now() - initStart);
    perfTracker.start();
  });
  mapsView.addEventListener("error", (event) => {
    if (signal.aborted) return;
    reportClientError(event.detail.error, {
      component: "artbin-bsp",
      source: props.bspUrl,
    });
  });
  mapsView.source = worldSource(props);
  mapsView.walkabilitySource = props.walkabilityUrl ?? null;
  mapsView.addEventListener("warning", (event) => {
    console.warn("Maps:", event.detail.message);
  });
  mapsView.addEventListener("keydown", (event) => {
    const keyboardEvent = event as KeyboardEvent;
    if (keyboardEvent.code !== "KeyG" || keyboardEvent.repeat) return;
    mapsView.walkabilityVisible = !mapsView.walkabilityVisible;
  });
  mount.appendChild(mapsView);
  signal.addEventListener(
    "abort",
    () => {
      perfTracker.dispose();
      mapsView.remove();
    },
    { once: true },
  );
}

function worldSource(props: BspViewerProps): WorldSource {
  const wadUrls = props.wadUrls ?? [];
  const gameAssets = props.gameAssets ?? {};
  const skybox = props.skybox ?? {};
  const sprites = props.sprites ?? {};
  const sounds = props.sounds ?? {};
  return {
    bsp: props.bspUrl,
    ...(props.paletteUrl ? { palette: props.paletteUrl } : {}),
    ...(wadUrls.length ? { wads: wadUrls } : {}),
    ...(Object.keys(gameAssets).length ? { gameAssets } : {}),
    ...(isCompleteSkybox(skybox) ? { skybox } : {}),
    ...(Object.keys(sprites).length ? { sprites } : {}),
    ...(Object.keys(sounds).length ? { sounds } : {}),
  };
}

function isCompleteSkybox(
  skybox: Partial<Record<SkyboxSide, string>>,
): skybox is Record<SkyboxSide, string> {
  return (["rt", "bk", "lf", "ft", "up", "dn"] as const).every(
    (side) => typeof skybox[side] === "string",
  );
}
