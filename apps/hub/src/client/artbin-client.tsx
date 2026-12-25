import { createRoot } from "remix/component";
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

function readIslandProps(element: HTMLElement): Record<string, unknown> {
  const script = element.querySelector<HTMLScriptElement>(
    'script[type="application/json"]',
  );
  const raw = script?.textContent ?? element.dataset.props;
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch (cause) {
    console.error("Artbin island: invalid JSON props", cause);
    return {};
  }
}

export function mountArtbinIslands(root: ParentNode = document): void {
  const hosts = root.querySelectorAll<HTMLElement>("[data-artbin-island]");
  for (const host of hosts) {
    if (host.dataset.artbinMounted === "1") continue;
    const kind = host.dataset.artbinIsland?.trim().toLowerCase();
    const props = readIslandProps(host);

    if (kind === "bsp-viewer" || kind === "bspviewer") {
      host.dataset.artbinMounted = "1";
      createRoot(host).render(
        <BspViewer {...(props as unknown as BspViewerProps)} />,
      );
    } else if (kind === "model-viewer" || kind === "modelviewer") {
      host.dataset.artbinMounted = "1";
      createRoot(host).render(
        <ModelViewer {...(props as unknown as ModelViewerProps)} />,
      );
    } else if (kind === "infinite-files" || kind === "infinitefiles") {
      host.dataset.artbinMounted = "1";
      createRoot(host).render(
        <InfiniteFiles {...(props as unknown as InfiniteFilesProps)} />,
      );
    }
  }
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener(
      "DOMContentLoaded",
      () => mountArtbinIslands(document),
      { once: true },
    );
  } else {
    mountArtbinIslands(document);
  }
}
