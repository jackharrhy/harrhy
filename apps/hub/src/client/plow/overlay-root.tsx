/**
 * One component root for the map's DOM overlays: a layer of its own plus
 * content portalled into containers someone else positions (MapLibre popups).
 * Kept free of MapLibre so it can be tested on its own.
 */
import { createRoot, Portal, type RemixNode } from "remix/component";

export interface OverlayRoot {
  /** Render `node` into the layer. */
  setLayer(node: RemixNode): void;
  /** Render `content` into `container` right away; the returned function unmounts it. */
  portal(container: HTMLElement, content: RemixNode): () => void;
}

export function createOverlayRoot(layer: HTMLElement): OverlayRoot {
  const root = createRoot(layer);
  let layerContent: RemixNode = null;
  const portals = new Map<
    number,
    { container: HTMLElement; content: RemixNode }
  >();
  let nextKey = 0;

  // Flushed synchronously: a popup's content must exist before MapLibre measures it.
  function render() {
    root.render(
      <>
        {layerContent}
        {[...portals].map(([key, { container, content }]) => (
          <Portal key={key} container={container}>
            {content}
          </Portal>
        ))}
      </>,
    );
    root.flush();
  }

  return {
    setLayer(node) {
      layerContent = node;
      render();
    },
    portal(container, content) {
      const key = nextKey++;
      portals.set(key, { container, content });
      render();
      return () => {
        if (portals.delete(key)) render();
      };
    },
  };
}
