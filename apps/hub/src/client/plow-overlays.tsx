/**
 * The map's DOM overlays share one component root. Camera windows render into
 * our own layer over the map; popups are portalled into the containers that
 * MapLibre positions, so MapLibre owns where they sit and components own what
 * is in them.
 */
import maplibregl from "maplibre-gl";
import type { RemixNode } from "remix/component";
import { createOverlayRoot } from "./plow-overlay-root.tsx";

const LAYER_CSS = `
.plow-overlays { position: absolute; inset: 0; pointer-events: none; z-index: 3; overflow: hidden; }
`;

export interface Overlays {
  /** Render `node` into the layer over the map. */
  setLayer(node: RemixNode): void;
  /** Open a MapLibre popup showing `content`; it unmounts when the popup closes. */
  popup(
    options: maplibregl.PopupOptions,
    at: maplibregl.LngLatLike,
    content: RemixNode,
  ): maplibregl.Popup;
}

export function mountOverlays(map: maplibregl.Map): Overlays {
  const style = document.createElement("style");
  style.textContent = LAYER_CSS;
  document.head.appendChild(style);

  const layer = document.createElement("div");
  layer.className = "plow-overlays";
  map.getContainer().appendChild(layer);
  const root = createOverlayRoot(layer);

  return {
    setLayer: root.setLayer,
    popup(options, at, content) {
      const container = document.createElement("div");
      const unmount = root.portal(container, content);
      const popup = new maplibregl.Popup(options)
        .setLngLat(at)
        .setDOMContent(container)
        .addTo(map);
      popup.on("close", unmount);
      return popup;
    },
  };
}
