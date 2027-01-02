import { uid } from "@harrhy/orbit/std";
import { createElement, createRoot } from "remix/component";
import {
  anchorForSide,
  autoSidesForEdge,
  displaySiteName,
  isImageFilePath,
  isPlayableVideoLink,
} from "./canvas.tsx";
import { connectorPath, nodeStyle } from "./geometry.ts";
import { BoardImageLoader } from "./images.ts";
import {
  canonicalPreviewUrlKey,
  cleanLinkUrl,
  fitMediaDimensions,
  lookupLinkPreview,
  resolveCanvasColorCss,
  sanitizePreviewImageUrl,
  type BoardLinkPreview,
  type JsonCanvasDocument,
  type JsonCanvasEdge,
  type JsonCanvasLinkNode,
  type JsonCanvasNode,
} from "./json-canvas.ts";
import {
  BoardOverlays,
  type BoardOverlaysProps,
} from "./overlays/BoardOverlays.tsx";
import { embedForUrl } from "./overlays/embed.ts";
import { attachViewport } from "./viewport.ts";

export interface BoardNodeMove {
  id: string;
  x: number;
  y: number;
  width?: number;
  height?: number;
}

export interface InteractiveBoardCallbacks {
  onMoveNodes?: (moves: BoardNodeMove[]) => Promise<void> | void;
  onUpsertNode?: (
    node: JsonCanvasNode,
    options?: { unfurl?: boolean },
  ) => Promise<void> | void;
  onRefreshLinkPreview?: (
    node: JsonCanvasLinkNode,
  ) => Promise<BoardLinkPreview | null | undefined> | void;
  onDeleteNode?: (nodeId: string) => Promise<void> | void;
  onUpsertEdge?: (edge: JsonCanvasEdge) => Promise<void> | void;
  onDeleteEdge?: (edgeId: string) => Promise<void> | void;
  onUploadFile?: (
    file: File,
    position: { x: number; y: number },
  ) => Promise<JsonCanvasNode | null>;
  onPasteText?: (
    text: string,
    position: { x: number; y: number },
  ) => Promise<void> | void;
  onZoomChange?: (scale: number) => void;
  onConnectModeChange?: (active: boolean) => void;
  onError?: (message: string) => void;
}

export interface InteractiveBoardOptions extends InteractiveBoardCallbacks {
  canvas: JsonCanvasDocument;
  linkPreviews?: Record<string, BoardLinkPreview>;
  wheelMode?: () => "pan" | "zoom";
  overviewUrl?: string;
  onSaveOverview?: (blob: Blob) => Promise<void> | void;
  /** Sync viewport center (x, y, z) and selection (node, edge) with URL query params. */
  syncUrlState?: boolean;
  signal?: AbortSignal;
}

export interface BoardUrlState {
  readonly view: {
    readonly x: number;
    readonly y: number;
    readonly scale: number;
  } | null;
  readonly nodeId: string | null;
  readonly edgeId: string | null;
}

export function parseBoardUrlState(search: string): BoardUrlState {
  const params = new URLSearchParams(search);
  const rawX = params.get("x");
  const rawY = params.get("y");
  const rawZ = params.get("z");
  let view: BoardUrlState["view"] = null;
  if (rawX !== null && rawY !== null && rawZ !== null) {
    const x = Number(rawX);
    const y = Number(rawY);
    const z = Number(rawZ);
    if (
      Number.isFinite(x) &&
      Number.isFinite(y) &&
      Number.isFinite(z) &&
      z > 0
    ) {
      view = { x, y, scale: Math.max(0.1, Math.min(5, z)) };
    }
  }
  const nodeId = params.get("node")?.trim() || null;
  const edgeId = params.get("edge")?.trim() || null;
  return { view, nodeId, edgeId };
}

export function buildBoardUrlSearch(
  currentSearch: string,
  state: {
    readonly x: number;
    readonly y: number;
    readonly scale: number;
    readonly nodeId: string | null;
    readonly edgeId: string | null;
  },
): string {
  const params = new URLSearchParams(currentSearch);
  if (
    Number.isFinite(state.x) &&
    Number.isFinite(state.y) &&
    Number.isFinite(state.scale) &&
    state.scale > 0
  ) {
    params.set("x", String(Math.round(state.x)));
    params.set("y", String(Math.round(state.y)));
    params.set("z", String(Number(state.scale.toFixed(2))));
  }
  if (state.nodeId) params.set("node", state.nodeId);
  else params.delete("node");
  if (state.edgeId) params.set("edge", state.edgeId);
  else params.delete("edge");
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

export interface AddBoardNodeOptions {
  select?: boolean;
  autoSize?: boolean;
  loading?: boolean;
  focusEditor?: boolean;
}

export interface InteractiveBoardHandle {
  fit(): void;
  zoomBy(factor: number): void;
  setConnectMode(active: boolean): void;
  toggleConnectMode(): boolean;
  addNode(node: JsonCanvasNode, options?: boolean | AddBoardNodeOptions): void;
  setNodeLoading(nodeId: string, loading: boolean): void;
  setLinkPreview(
    url: string,
    preview: BoardLinkPreview,
    options?: { autoSize?: boolean },
  ): void;
  centerWorldPoint(): { x: number; y: number };
  findOpenPosition(
    width: number,
    height: number,
    near?: { x: number; y: number },
  ): { x: number; y: number };
  destroy(): void;
}

export function findOpenPlacement(
  existing: Iterable<
    Pick<JsonCanvasNode, "type" | "x" | "y" | "width" | "height">
  >,
  width: number,
  height: number,
  near: { x: number; y: number },
  options?: { gap?: number; clearance?: number; maxRings?: number },
): { x: number; y: number } {
  const gap = options?.gap ?? 28;
  const clearance = options?.clearance ?? 20;
  const maxRings = options?.maxRings ?? 10;
  const stepX = width + gap;
  const stepY = height + gap;
  const obstacles = [...existing].filter((item) => item.type !== "group");

  for (let ring = 0; ring <= maxRings; ring++) {
    const offsets: Array<{ x: number; y: number }> =
      ring === 0
        ? [{ x: 0, y: 0 }]
        : [
            { x: ring, y: 0 },
            { x: -ring, y: 0 },
            { x: 0, y: ring },
            { x: 0, y: -ring },
            { x: ring, y: ring },
            { x: -ring, y: ring },
            { x: ring, y: -ring },
            { x: -ring, y: -ring },
          ];
    for (const offset of offsets) {
      const x = Math.round(near.x - width / 2 + offset.x * stepX);
      const y = Math.round(near.y - height / 2 + offset.y * stepY);
      const fits = obstacles.every(
        (item) =>
          x + width + clearance <= item.x ||
          item.x + item.width + clearance <= x ||
          y + height + clearance <= item.y ||
          item.y + item.height + clearance <= y,
      );
      if (fits) return { x, y };
    }
  }
  return {
    x: Math.round(near.x - width / 2),
    y: Math.round(near.y - height / 2),
  };
}

const SVG_NS = "http://www.w3.org/2000/svg";

function isEditableTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.tagName === "INPUT" ||
      target.tagName === "TEXTAREA" ||
      target.tagName === "SELECT" ||
      target.isContentEditable)
  );
}

function isDefaultLinkBox(node: JsonCanvasNode): boolean {
  return (
    node.type === "link" &&
    ((node.width === 300 && node.height === 180) ||
      (node.width === 320 && node.height === 200))
  );
}

export function computeAutoSizedNodeBounds(
  node: JsonCanvasNode,
  naturalWidth: number,
  naturalHeight: number,
  flagged: boolean,
): { x: number; y: number; width: number; height: number } | null {
  if (node.type !== "link" || naturalWidth <= 0 || naturalHeight <= 0) {
    return null;
  }
  const curRatio = node.width / Math.max(1, node.height);
  const mediaRatio = naturalWidth / naturalHeight;
  const ratioMismatch =
    Math.abs(mediaRatio - curRatio) / Math.max(0.01, curRatio) > 0.06;

  if (!flagged && !(isDefaultLinkBox(node) && ratioMismatch)) {
    return null;
  }
  const fitted = fitMediaDimensions(naturalWidth, naturalHeight);
  if (fitted.width === node.width && fitted.height === node.height) {
    return null;
  }
  const cx = node.x + node.width / 2;
  const cy = node.y + node.height / 2;
  return {
    x: Math.round(cx - fitted.width / 2),
    y: Math.round(cy - fitted.height / 2),
    width: fitted.width,
    height: fitted.height,
  };
}

function isMobileLayout(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(max-width: 820px)").matches
  );
}

function hasDraggedFiles(event: DragEvent): boolean {
  const types = event.dataTransfer?.types;
  return Boolean(types && Array.from(types).includes("Files"));
}

function applyNodeStyle(el: HTMLElement, node: JsonCanvasNode): void {
  const pos = nodeStyle(node);
  el.style.left = pos.left;
  el.style.top = pos.top;
  el.style.width = pos.width;
  el.style.height = pos.height;
  const accent = resolveCanvasColorCss(node.color);
  el.style.borderLeft =
    accent && node.type === "text" ? `4px solid ${accent}` : "";
  el.style.borderColor = accent && node.type === "group" ? accent : "";
}

function createPlayBadgeElement(): HTMLElement {
  const badge = document.createElement("span");
  badge.className = "hb-play-badge";
  badge.setAttribute("aria-hidden", "true");
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("width", "16");
  svg.setAttribute("height", "16");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("fill", "currentColor");
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute(
    "d",
    "M5.2 3.4a.8.8 0 0 1 1.22-.68l6.4 4.6a.8.8 0 0 1 0 1.36l-6.4 4.6A.8.8 0 0 1 5.2 12.6V3.4Z",
  );
  svg.appendChild(path);
  badge.appendChild(svg);
  return badge;
}

function createLinkFallbackBox(
  node: JsonCanvasLinkNode,
  preview: BoardLinkPreview | undefined,
  loading: boolean,
): HTMLElement {
  const site = displaySiteName(node.url, preview?.siteName);
  const playable = isPlayableVideoLink(node.url, preview);
  const box = document.createElement("div");
  box.className = "hb-link-fallback";

  const metaRow = document.createElement("div");
  metaRow.className = "hb-link-meta-row";
  const s = document.createElement("span");
  s.className = "hb-link-site";
  s.textContent = site;
  metaRow.appendChild(s);
  if (playable) {
    const tag = document.createElement("span");
    tag.className = "hb-link-video-tag";
    tag.textContent = "▶ Video";
    metaRow.appendChild(tag);
  }
  box.appendChild(metaRow);

  const t = document.createElement("strong");
  t.className = "hb-link-title";
  t.textContent =
    site === "Twitter"
      ? "Post"
      : preview?.title || node.url.replace(/^https?:\/\//, "");
  box.appendChild(t);

  if (loading) {
    const status = document.createElement("span");
    status.className = "hb-link-loading";
    status.textContent = "Unfurling preview…";
    box.appendChild(status);
  }
  return box;
}

function ensureBoardScaffold(root: HTMLElement): {
  world: HTMLElement;
  nodesLayer: HTMLElement;
  edgesSvg: SVGSVGElement;
  overlaysHost: HTMLElement;
} {
  let world = root.querySelector<HTMLElement>("[data-board-world]");
  if (!world) {
    world = document.createElement("div");
    world.className = "hb-world";
    world.dataset.boardWorld = "";
    root.appendChild(world);
  }

  let edgesSvg = world.querySelector<SVGSVGElement>("[data-board-edges]");
  if (!edgesSvg) {
    edgesSvg = document.createElementNS(SVG_NS, "svg");
    edgesSvg.setAttribute("class", "hb-edges");
    edgesSvg.setAttribute("data-board-edges", "");
    edgesSvg.setAttribute("width", "1");
    edgesSvg.setAttribute("height", "1");
    edgesSvg.setAttribute("aria-hidden", "true");
    const defs = document.createElementNS(SVG_NS, "defs");
    const marker = document.createElementNS(SVG_NS, "marker");
    marker.setAttribute("id", "hb-arrow");
    marker.setAttribute("viewBox", "0 0 10 10");
    marker.setAttribute("refX", "8");
    marker.setAttribute("refY", "5");
    marker.setAttribute("markerWidth", "6");
    marker.setAttribute("markerHeight", "6");
    marker.setAttribute("orient", "auto-start-reverse");
    const arrowPath = document.createElementNS(SVG_NS, "path");
    arrowPath.setAttribute("d", "M 0 1.5 L 10 5 L 0 8.5 z");
    arrowPath.setAttribute("fill", "#78736c");
    marker.appendChild(arrowPath);
    defs.appendChild(marker);
    edgesSvg.appendChild(defs);
    world.appendChild(edgesSvg);
  }

  let nodesLayer = world.querySelector<HTMLElement>("[data-board-nodes]");
  if (!nodesLayer) {
    nodesLayer = document.createElement("div");
    nodesLayer.dataset.boardNodes = "";
    world.appendChild(nodesLayer);
  }

  let overlaysHost = root.querySelector<HTMLElement>("[data-board-overlays]");
  if (!overlaysHost) {
    overlaysHost = document.createElement("div");
    overlaysHost.dataset.boardOverlays = "";
    // Migrate any static non-wrapped overlays if present
    for (const legacy of Array.from(
      root.querySelectorAll(
        ":scope > [data-board-connect-banner], :scope > [data-board-dropzone], :scope > [data-board-inspector]",
      ),
    )) {
      legacy.remove();
    }
    root.appendChild(overlaysHost);
  }

  return { world, nodesLayer, edgesSvg, overlaysHost };
}

export function mountInteractiveBoard(
  root: HTMLElement,
  options: InteractiveBoardOptions,
): InteractiveBoardHandle {
  const { world, nodesLayer, edgesSvg, overlaysHost } =
    ensureBoardScaffold(root);

  const abort = new AbortController();
  const signal = options.signal
    ? AbortSignal.any([abort.signal, options.signal])
    : abort.signal;

  const images = new BoardImageLoader();
  const nodes = new Map<string, JsonCanvasNode>(
    options.canvas.nodes.map((n) => [n.id, { ...n }]),
  );
  const edges = new Map<string, JsonCanvasEdge>(
    options.canvas.edges.map((e) => [e.id, { ...e }]),
  );
  const linkPreviews = new Map<string, BoardLinkPreview>();
  for (const [rawKey, preview] of Object.entries(options.linkPreviews ?? {})) {
    if (!preview) continue;
    const normalized: BoardLinkPreview = {
      ...preview,
      imageUrl: sanitizePreviewImageUrl(preview.imageUrl),
    };
    linkPreviews.set(rawKey, normalized);
    const canonical = canonicalPreviewUrlKey(rawKey);
    if (canonical) linkPreviews.set(canonical, normalized);
    const previewCanonical = canonicalPreviewUrlKey(preview.url);
    if (previewCanonical) linkPreviews.set(previewCanonical, normalized);
  }

  const autoSizeNodeIds = new Set<string>();
  const loadingNodeIds = new Set<string>();

  let selectedNodeId: string | null = null;
  let selectedEdgeId: string | null = null;
  let inspectorOpen = false;
  let focusToken = 0;
  let autoExpandEmbed = false;
  let connectMode = false;
  let connectSourceId: string | null = null;

  const overlayRoot = createRoot(overlaysHost);
  signal.addEventListener(
    "abort",
    () => {
      overlayRoot.dispose();
      images.destroy();
    },
    { once: true },
  );

  let overviewState: "none" | "loading" | "ready" | "missing" =
    options.overviewUrl ? "loading" : "none";
  let overviewImg: HTMLImageElement | null = null;
  let overviewBakeTimer = 0;
  let lastBakedSignature = "";

  function computeMediaBounds(): {
    minX: number;
    minY: number;
    width: number;
    height: number;
    count: number;
  } | null {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let count = 0;
    for (const n of nodes.values()) {
      const isMedia =
        (n.type === "file" && isImageFilePath(n.file)) ||
        (n.type === "link" &&
          Boolean(lookupLinkPreview(linkPreviews, n.url)?.imageUrl));
      if (!isMedia) continue;
      count += 1;
      if (n.x < minX) minX = n.x;
      if (n.y < minY) minY = n.y;
      if (n.x + n.width > maxX) maxX = n.x + n.width;
      if (n.y + n.height > maxY) maxY = n.y + n.height;
    }
    if (count < 2 || !Number.isFinite(minX)) return null;
    const width = Math.max(1, maxX - minX);
    const height = Math.max(1, maxY - minY);
    return { minX, minY, width, height, count };
  }

  function mediaSignature(): string {
    const parts: string[] = [];
    for (const n of nodes.values()) {
      if (
        (n.type === "file" && isImageFilePath(n.file)) ||
        (n.type === "link" &&
          Boolean(lookupLinkPreview(linkPreviews, n.url)?.imageUrl))
      ) {
        parts.push(
          `${n.id}:${Math.round(n.x)},${Math.round(n.y)},${Math.round(n.width)},${Math.round(n.height)}`,
        );
      }
    }
    parts.sort();
    return parts.join("|");
  }

  function positionOverviewLayer(): void {
    if (!overviewImg) return;
    const bounds = computeMediaBounds();
    if (!bounds) {
      overviewImg.style.display = "none";
      return;
    }
    overviewImg.style.display = overviewState === "ready" ? "block" : "none";
    overviewImg.style.left = `${bounds.minX}px`;
    overviewImg.style.top = `${bounds.minY}px`;
    overviewImg.style.width = `${bounds.width}px`;
    overviewImg.style.height = `${bounds.height}px`;
  }

  function scheduleOverviewBake(delayMs = 2400): void {
    if (!options.onSaveOverview || signal.aborted) return;
    window.clearTimeout(overviewBakeTimer);
    overviewBakeTimer = window.setTimeout(() => {
      void bakeOverviewTexture();
    }, delayMs);
  }

  async function bakeOverviewTexture(): Promise<void> {
    if (!options.onSaveOverview || signal.aborted) return;
    const bounds = computeMediaBounds();
    if (!bounds) return;
    const sig = mediaSignature();
    if (sig === lastBakedSignature && overviewState === "ready") return;

    const maxSide = 1600;
    const scale = Math.min(1, maxSide / Math.max(bounds.width, bounds.height));
    const cw = Math.max(1, Math.round(bounds.width * scale));
    const ch = Math.max(1, Math.round(bounds.height * scale));
    const canvasEl = document.createElement("canvas");
    canvasEl.width = cw;
    canvasEl.height = ch;
    const ctx2d = canvasEl.getContext("2d");
    if (!ctx2d) return;

    let drawn = 0;
    for (const child of Array.from(nodesLayer.children)) {
      const el = child as HTMLElement;
      const id = el.dataset.nodeId;
      if (!id) continue;
      const node = nodes.get(id);
      const img = el.querySelector<HTMLImageElement>("img");
      if (!node || !img || !img.complete || img.naturalWidth === 0) continue;
      try {
        const dx = (node.x - bounds.minX) * scale;
        const dy = (node.y - bounds.minY) * scale;
        const dw = node.width * scale;
        const dh = node.height * scale;
        const ar = img.naturalWidth / img.naturalHeight;
        let rw = dw;
        let rh = dw / ar;
        if (rh > dh) {
          rh = dh;
          rw = dh * ar;
        }
        const rx = dx + (dw - rw) / 2;
        const ry = dy + (dh - rh) / 2;
        ctx2d.drawImage(img, rx, ry, rw, rh);
        drawn += 1;
      } catch {
        // Skip cross-origin tainted images silently
      }
    }
    // Never save a half-loaded overview texture; wait until almost all media nodes have decoded.
    if (drawn < Math.max(2, Math.ceil(bounds.count * 0.9))) return;

    const blob = await new Promise<Blob | null>((resolve) => {
      try {
        canvasEl.toBlob((b) => resolve(b), "image/webp", 0.78);
      } catch {
        resolve(null);
      }
    });
    if (!blob || signal.aborted) return;
    lastBakedSignature = sig;
    try {
      await options.onSaveOverview(blob);
    } catch {
      // Best-effort background texture cache
    }
  }

  function scheduleImageLoad(img: HTMLImageElement, src: string): void {
    img.dataset.lazySrc = src;
    scheduleImageDetail();
  }

  let zoomEmitTimer = 0;
  let lastZoomEmitAt = -Infinity;
  let detailTimer = 0;
  let urlSyncTimer = 0;
  signal.addEventListener(
    "abort",
    () => {
      window.clearTimeout(zoomEmitTimer);
      window.clearTimeout(detailTimer);
      window.clearTimeout(overviewBakeTimer);
      window.clearTimeout(urlSyncTimer);
    },
    { once: true },
  );

  function scheduleUrlSync(): void {
    if (
      !options.syncUrlState ||
      typeof window === "undefined" ||
      signal.aborted
    ) {
      return;
    }
    window.clearTimeout(urlSyncTimer);
    urlSyncTimer = window.setTimeout(() => {
      if (signal.aborted || root.clientWidth === 0 || root.clientHeight === 0) {
        return;
      }
      const center = centerWorldPoint();
      const nextSearch = buildBoardUrlSearch(window.location.search, {
        x: center.x,
        y: center.y,
        scale: viewport.camera.scale,
        nodeId: selectedNodeId,
        edgeId: selectedEdgeId,
      });
      if (nextSearch !== window.location.search) {
        window.history.replaceState(
          null,
          "",
          window.location.pathname + nextSearch + window.location.hash,
        );
      }
    }, 220);
  }

  function scheduleZoomNotify(): void {
    if (!options.onZoomChange) return;
    const now = performance.now();
    const remaining = 100 - (now - lastZoomEmitAt);
    if (remaining <= 0) {
      window.clearTimeout(zoomEmitTimer);
      zoomEmitTimer = 0;
      lastZoomEmitAt = now;
      options.onZoomChange(viewport.camera.scale);
    } else if (!zoomEmitTimer) {
      zoomEmitTimer = window.setTimeout(() => {
        zoomEmitTimer = 0;
        lastZoomEmitAt = performance.now();
        options.onZoomChange?.(viewport.camera.scale);
      }, remaining);
    }
  }

  function scheduleImageDetail(): void {
    window.clearTimeout(detailTimer);
    detailTimer = window.setTimeout(() => {
      if (signal.aborted) return;
      const { scale, offsetX, offsetY } = viewport.camera;
      const rect = root.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      const left = (-offsetX - 180) / scale;
      const top = (-offsetY - 180) / scale;
      const right = (rect.width - offsetX + 180) / scale;
      const bottom = (rect.height - offsetY + 180) / scale;
      const highResScale = scale > 1.35;
      const isCompact = isMobileLayout();
      const deferSmallWithOverview = isCompact && overviewState === "ready";
      const minScreenPx = 170;

      for (const child of Array.from(nodesLayer.children)) {
        const el = child as HTMLElement;
        const id = el.dataset.nodeId;
        if (!id) continue;
        const node = nodes.get(id);
        const img = el.querySelector<HTMLImageElement>("img");
        if (!node || !img) continue;
        const visible =
          node.x + node.width >= left &&
          node.x <= right &&
          node.y + node.height >= top &&
          node.y <= bottom;
        const pendingSrc = img.dataset.lazySrc;
        const screenSize = Math.max(node.width, node.height) * scale;
        const shouldLoadNow =
          visible &&
          (!deferSmallWithOverview ||
            selectedNodeId === id ||
            screenSize >= minScreenPx);
        if (pendingSrc && shouldLoadNow) {
          delete img.dataset.lazySrc;
          images.load(img, pendingSrc);
        }
        if (img.dataset.original) {
          images.setDetail(img, highResScale && visible);
        }
      }
    }, 100);
  }

  const viewport = attachViewport(root, world, {
    wheelMode: options.wheelMode ?? (() => "pan"),
    onView: () => {
      scheduleZoomNotify();
      scheduleImageDetail();
      scheduleUrlSync();
    },
    signal,
  });

  function centerWorldPoint(): { x: number; y: number } {
    return viewport.worldPoint({
      x: root.clientWidth / 2,
      y: root.clientHeight / 2,
    });
  }

  function persistNodeBounds(node: JsonCanvasNode): void {
    scheduleOverviewBake();
    if (options.onMoveNodes) {
      void options.onMoveNodes([
        {
          id: node.id,
          x: node.x,
          y: node.y,
          width: node.width,
          height: node.height,
        },
      ]);
    } else {
      void options.onUpsertNode?.(node, { unfurl: false });
    }
  }

  function renderOverlays(): void {
    if (signal.aborted) return;
    const selectedNode = selectedNodeId
      ? (nodes.get(selectedNodeId) ?? null)
      : null;
    const selectedEdge = selectedEdgeId
      ? (edges.get(selectedEdgeId) ?? null)
      : null;
    const selectedPreview =
      selectedNode?.type === "link"
        ? lookupLinkPreview(linkPreviews, selectedNode.url)
        : undefined;
    const selectedLoading = selectedNode
      ? loadingNodeIds.has(selectedNode.id)
      : false;

    const overlayProps: BoardOverlaysProps = {
      connectMode,
      connectHasSource: Boolean(connectSourceId),
      onCancelConnect: () => setConnectMode(false),
      inspectorOpen,
      selectedNode: selectedNode ? { ...selectedNode } : null,
      selectedPreview,
      selectedLoading,
      selectedEdge: selectedEdge ? { ...selectedEdge } : null,
      focusToken,
      autoExpandEmbed,
      canRefreshPreview: Boolean(options.onRefreshLinkPreview),
      onCloseInspector: () => selectNode(null),
      onUpdateNode: (next, commit) => {
        nodes.set(next.id, next);
        renderNodes();
        renderOverlays();
        if (commit) {
          void options.onUpsertNode?.(next, { unfurl: false });
        }
      },
      onChangeLinkUrl: (nodeId, nextUrl) => {
        const cur = nodes.get(nodeId);
        if (!cur || cur.type !== "link" || cur.url === nextUrl) return;
        const next: JsonCanvasLinkNode = { ...cur, url: nextUrl };
        nodes.set(next.id, next);
        autoSizeNodeIds.add(next.id);
        loadingNodeIds.add(next.id);
        const curEl = nodesLayer.querySelector<HTMLElement>(
          `[data-node-id="${CSS.escape(next.id)}"]`,
        );
        if (curEl) {
          const oldImg = curEl.querySelector("img");
          if (oldImg) images.forget(oldImg);
          curEl.replaceWith(createNodeElement(next));
        }
        renderOverlays();
        void Promise.resolve(
          options.onUpsertNode?.(next, { unfurl: true }),
        ).finally(() => {
          if (loadingNodeIds.has(next.id)) {
            setNodeLoading(next.id, false);
          }
        });
      },
      onRefreshPreview: options.onRefreshLinkPreview
        ? async (linkNode) => {
            setNodeLoading(linkNode.id, true);
            try {
              const refreshed = await options.onRefreshLinkPreview?.(linkNode);
              if (refreshed) {
                setLinkPreview(linkNode.url, refreshed, { autoSize: true });
              } else {
                setNodeLoading(linkNode.id, false);
              }
            } catch {
              setNodeLoading(linkNode.id, false);
            }
          }
        : undefined,
      onDeleteNode: (nodeId) => deleteSelectedNode(nodeId),
      onUpdateEdge: (next, commit) => {
        edges.set(next.id, next);
        renderEdges();
        renderOverlays();
        if (commit) {
          void options.onUpsertEdge?.(next);
        }
      },
      onDeleteEdge: (edgeId) => deleteSelectedEdge(edgeId),
      onValidationError: options.onError,
    };
    overlayRoot.render(createElement(BoardOverlays, overlayProps));
    overlayRoot.flush();
  }

  function applyNaturalMediaSize(
    nodeId: string,
    naturalWidth: number,
    naturalHeight: number,
  ): void {
    const cur = nodes.get(nodeId);
    if (!cur) return;
    const flagged = autoSizeNodeIds.has(nodeId);
    const nextBounds = computeAutoSizedNodeBounds(
      cur,
      naturalWidth,
      naturalHeight,
      flagged,
    );
    autoSizeNodeIds.delete(nodeId);
    if (!nextBounds) return;

    cur.x = nextBounds.x;
    cur.y = nextBounds.y;
    cur.width = nextBounds.width;
    cur.height = nextBounds.height;

    const el = nodesLayer.querySelector<HTMLElement>(
      `[data-node-id="${CSS.escape(cur.id)}"]`,
    );
    if (el) applyNodeStyle(el, cur);
    renderEdges();
    if (selectedNodeId === cur.id) {
      renderOverlays();
    }
    persistNodeBounds(cur);
  }

  function replaceBrokenLinkImage(nodeId: string, img: HTMLImageElement): void {
    images.forget(img);
    const cur = nodes.get(nodeId);
    if (!cur || cur.type !== "link") return;
    const preview = lookupLinkPreview(linkPreviews, cur.url);
    const fallback = createLinkFallbackBox(
      cur,
      preview ? { ...preview, imageUrl: null } : undefined,
      loadingNodeIds.has(cur.id),
    );
    const mediaWrap = img.closest(".hb-link-media") ?? img;
    mediaWrap.replaceWith(fallback);
  }

  function replaceBrokenFileImage(nodeId: string, img: HTMLImageElement): void {
    images.forget(img);
    const cur = nodes.get(nodeId);
    if (!cur || cur.type !== "file") return;
    const fallback = document.createElement("div");
    fallback.className = "hb-file-fallback";
    fallback.textContent = cur.file.split("/").pop() ?? cur.file;
    img.replaceWith(fallback);
  }

  function createNodeElement(node: JsonCanvasNode): HTMLElement {
    const el = document.createElement("div");
    el.className = "hb-node";
    el.dataset.nodeId = node.id;
    el.dataset.type = node.type;
    if (selectedNodeId === node.id) el.dataset.selected = "1";
    if (connectMode && connectSourceId === node.id) {
      el.dataset.connectSource = "1";
    }
    if (loadingNodeIds.has(node.id)) {
      el.dataset.loading = "1";
    }
    applyNodeStyle(el, node);

    if (node.type === "group") {
      if (node.label) {
        const label = document.createElement("span");
        label.className = "hb-group-label";
        label.textContent = node.label;
        el.appendChild(label);
      }
    } else if (node.type === "file") {
      if (isImageFilePath(node.file)) {
        const img = document.createElement("img");
        img.className = "hb-file-img";
        img.alt = node.file.split("/").pop() ?? "image";
        img.decoding = "async";
        img.draggable = false;
        img.addEventListener("load", () => {
          if (overviewState === "missing") scheduleOverviewBake(1800);
        });
        img.addEventListener("error", () => {
          replaceBrokenFileImage(node.id, img);
        });
        scheduleImageLoad(img, node.file);
        el.appendChild(img);
      } else {
        const fallback = document.createElement("div");
        fallback.className = "hb-file-fallback";
        fallback.textContent = node.file.split("/").pop() ?? node.file;
        el.appendChild(fallback);
      }
    } else if (node.type === "link") {
      const preview = lookupLinkPreview(linkPreviews, node.url);
      const site = displaySiteName(node.url, preview?.siteName);
      if (preview?.videoUrl) {
        const video = document.createElement("video");
        video.className = "hb-link-video";
        video.controls = true;
        video.playsInline = true;
        video.preload = "none";
        video.src = preview.videoUrl;
        if (preview.imageUrl) video.poster = preview.imageUrl;
        video.setAttribute("aria-label", `${site} video`);
        video.addEventListener("loadedmetadata", () => {
          if (video.videoWidth > 0 && video.videoHeight > 0) {
            applyNaturalMediaSize(node.id, video.videoWidth, video.videoHeight);
          }
        });
        el.appendChild(video);
      } else if (preview?.imageUrl) {
        const mediaWrap = document.createElement("div");
        mediaWrap.className = "hb-link-media";
        const img = document.createElement("img");
        img.className = "hb-link-img";
        img.alt = site;
        img.decoding = "async";
        img.referrerPolicy = "no-referrer";
        img.draggable = false;
        img.addEventListener("load", () => {
          if (img.naturalWidth > 0 && img.naturalHeight > 0) {
            applyNaturalMediaSize(node.id, img.naturalWidth, img.naturalHeight);
          }
          if (overviewState === "missing") scheduleOverviewBake(1800);
        });
        img.addEventListener("error", () => {
          replaceBrokenLinkImage(node.id, img);
        });
        scheduleImageLoad(img, preview.imageUrl);
        mediaWrap.appendChild(img);
        if (isPlayableVideoLink(node.url, preview)) {
          mediaWrap.appendChild(createPlayBadgeElement());
        }
        const captionText = preview.title || site;
        if (captionText) {
          const cap = document.createElement("span");
          cap.className = "hb-media-caption";
          cap.textContent = captionText;
          mediaWrap.appendChild(cap);
        }
        el.appendChild(mediaWrap);
      } else {
        el.appendChild(
          createLinkFallbackBox(node, preview, loadingNodeIds.has(node.id)),
        );
      }
    } else {
      const body = document.createElement("div");
      body.className = "hb-text-body";
      body.textContent = node.text;
      el.appendChild(body);
    }

    const handle = document.createElement("div");
    handle.className = "hb-resize-handle";
    handle.dataset.resize = node.id;
    el.appendChild(handle);
    return el;
  }

  function renderNodes(): void {
    const existing = new Map<string, HTMLElement>();
    for (const child of Array.from(nodesLayer.children)) {
      const el = child as HTMLElement;
      if (el.dataset.nodeId) existing.set(el.dataset.nodeId, el);
    }

    const activeIds = new Set(nodes.keys());
    for (const [id, el] of existing) {
      if (!activeIds.has(id)) {
        const img = el.querySelector("img");
        if (img) images.forget(img);
        el.remove();
        existing.delete(id);
      }
    }

    for (const node of nodes.values()) {
      const cur = existing.get(node.id);
      if (cur) {
        applyNodeStyle(cur, node);
        if (selectedNodeId === node.id) cur.dataset.selected = "1";
        else delete cur.dataset.selected;
        if (connectMode && connectSourceId === node.id) {
          cur.dataset.connectSource = "1";
        } else {
          delete cur.dataset.connectSource;
        }
        if (loadingNodeIds.has(node.id)) {
          cur.dataset.loading = "1";
        } else {
          delete cur.dataset.loading;
        }
        if (node.type === "text") {
          const body = cur.querySelector<HTMLElement>(".hb-text-body");
          if (body && body.textContent !== node.text) {
            body.textContent = node.text;
          }
        } else if (node.type === "group") {
          const lbl = cur.querySelector<HTMLElement>(".hb-group-label");
          if (node.label) {
            if (lbl) lbl.textContent = node.label;
            else {
              const span = document.createElement("span");
              span.className = "hb-group-label";
              span.textContent = node.label;
              cur.insertBefore(span, cur.firstChild);
            }
          } else {
            lbl?.remove();
          }
        }
      } else {
        nodesLayer.appendChild(createNodeElement(node));
      }
    }
  }

  function renderEdges(): void {
    for (const child of Array.from(edgesSvg.children)) {
      if (child.tagName.toLowerCase() !== "defs") child.remove();
    }
    for (const edge of edges.values()) {
      const from = nodes.get(edge.fromNode);
      const to = nodes.get(edge.toNode);
      if (!from || !to) continue;
      const fallback = autoSidesForEdge(from, to);
      const p1 = anchorForSide(from, edge.fromSide ?? fallback.fromSide);
      const p2 = anchorForSide(to, edge.toSide ?? fallback.toSide);
      const d = connectorPath(p1, p2);

      const g = document.createElementNS(SVG_NS, "g");
      g.setAttribute("class", "hb-edge-group");
      g.setAttribute("data-edge-id", edge.id);
      if (selectedEdgeId === edge.id) g.setAttribute("data-selected", "1");

      const hit = document.createElementNS(SVG_NS, "path");
      hit.setAttribute("class", "hb-edge-hit");
      hit.setAttribute("d", d);

      const path = document.createElementNS(SVG_NS, "path");
      path.setAttribute("class", "hb-edge-path");
      path.setAttribute("d", d);
      const stroke = resolveCanvasColorCss(edge.color);
      if (stroke) path.style.stroke = stroke;
      if (edge.toEnd !== "none") {
        path.setAttribute("marker-end", "url(#hb-arrow)");
      }
      g.appendChild(hit);
      g.appendChild(path);

      if (edge.label) {
        const text = document.createElementNS(SVG_NS, "text");
        text.setAttribute("class", "hb-edge-label");
        text.setAttribute("x", String((p1.x + p2.x) / 2));
        text.setAttribute("y", String((p1.y + p2.y) / 2 - 6));
        text.setAttribute("text-anchor", "middle");
        text.textContent = edge.label;
        g.appendChild(text);
      }
      edgesSvg.appendChild(g);
    }
  }

  function deleteSelectedNode(nodeId: string): void {
    nodes.delete(nodeId);
    autoSizeNodeIds.delete(nodeId);
    loadingNodeIds.delete(nodeId);
    for (const [edgeId, edge] of edges) {
      if (edge.fromNode === nodeId || edge.toNode === nodeId) {
        edges.delete(edgeId);
      }
    }
    if (selectedNodeId === nodeId) {
      selectedNodeId = null;
      inspectorOpen = false;
    }
    if (connectSourceId === nodeId) connectSourceId = null;
    renderNodes();
    renderEdges();
    renderOverlays();
    void options.onDeleteNode?.(nodeId);
  }

  function deleteSelectedEdge(edgeId: string): void {
    edges.delete(edgeId);
    if (selectedEdgeId === edgeId) {
      selectedEdgeId = null;
      inspectorOpen = false;
    }
    renderEdges();
    renderOverlays();
    void options.onDeleteEdge?.(edgeId);
  }

  function selectNode(
    nodeId: string | null,
    opts?: {
      deferInspector?: boolean;
      autoExpandEmbed?: boolean;
      focusEditor?: boolean;
    },
  ): void {
    selectedNodeId = nodeId;
    selectedEdgeId = null;
    autoExpandEmbed = Boolean(opts?.autoExpandEmbed);
    if (!nodeId) {
      inspectorOpen = false;
    } else if (!opts?.deferInspector) {
      inspectorOpen = true;
    }
    if (opts?.focusEditor) {
      focusToken += 1;
    }
    scheduleUrlSync();
    renderNodes();
    renderEdges();
    renderOverlays();
  }

  function setConnectMode(active: boolean): void {
    connectMode = active;
    connectSourceId = null;
    if (active) root.dataset.connectMode = "1";
    else delete root.dataset.connectMode;
    renderNodes();
    renderOverlays();
    options.onConnectModeChange?.(active);
  }

  function setNodeLoading(nodeId: string, loading: boolean): void {
    const changed = loading
      ? !loadingNodeIds.has(nodeId)
      : loadingNodeIds.has(nodeId);
    if (loading) loadingNodeIds.add(nodeId);
    else loadingNodeIds.delete(nodeId);
    if (!changed) return;

    const node = nodes.get(nodeId);
    const cur = nodesLayer.querySelector<HTMLElement>(
      `[data-node-id="${CSS.escape(nodeId)}"]`,
    );
    if (
      node &&
      cur &&
      node.type === "link" &&
      cur.querySelector(".hb-link-fallback")
    ) {
      cur.replaceWith(createNodeElement(node));
    } else {
      renderNodes();
    }
    if (selectedNodeId === nodeId) {
      renderOverlays();
    }
  }

  function setLinkPreview(
    url: string,
    preview: BoardLinkPreview,
    opts?: { autoSize?: boolean },
  ): void {
    const sanitized: BoardLinkPreview = {
      ...preview,
      imageUrl: sanitizePreviewImageUrl(preview.imageUrl),
    };
    const canonical = canonicalPreviewUrlKey(url);
    linkPreviews.set(url, sanitized);
    if (canonical) linkPreviews.set(canonical, sanitized);
    const previewCanonical = canonicalPreviewUrlKey(sanitized.url);
    if (previewCanonical) linkPreviews.set(previewCanonical, sanitized);

    for (const node of nodes.values()) {
      if (node.type !== "link") continue;
      if (node.url !== url && canonicalPreviewUrlKey(node.url) !== canonical) {
        continue;
      }
      loadingNodeIds.delete(node.id);
      if (opts?.autoSize) {
        autoSizeNodeIds.add(node.id);
      }
      const cur = nodesLayer.querySelector<HTMLElement>(
        `[data-node-id="${CSS.escape(node.id)}"]`,
      );
      if (cur) {
        const oldImg = cur.querySelector("img");
        if (oldImg) images.forget(oldImg);
        cur.replaceWith(createNodeElement(node));
      }
    }
    renderNodes();
    renderEdges();
    renderOverlays();
  }

  // Pointer interactions: pan background, drag node (+ group contents), resize node, connect nodes, select edge
  type ActiveDrag =
    | { kind: "pan"; move: (e: PointerEvent) => void }
    | {
        kind: "move";
        nodeId: string;
        startWorld: { x: number; y: number };
        origX: number;
        origY: number;
        peers: Array<{ id: string; origX: number; origY: number }>;
        deferredInspector: boolean;
        moved: boolean;
      }
    | {
        kind: "resize";
        nodeId: string;
        startWorld: { x: number; y: number };
        origW: number;
        origH: number;
        lockAspect: boolean;
        moved: boolean;
      };

  let drag: ActiveDrag | null = null;

  function cancelActiveDragRevert(): void {
    if (!drag) return;
    if (drag.kind === "move") {
      const node = nodes.get(drag.nodeId);
      if (node) {
        node.x = drag.origX;
        node.y = drag.origY;
        const el = nodesLayer.querySelector<HTMLElement>(
          `[data-node-id="${CSS.escape(node.id)}"]`,
        );
        if (el) applyNodeStyle(el, node);
      }
      for (const peer of drag.peers) {
        const pn = nodes.get(peer.id);
        if (pn) {
          pn.x = peer.origX;
          pn.y = peer.origY;
          const pel = nodesLayer.querySelector<HTMLElement>(
            `[data-node-id="${CSS.escape(pn.id)}"]`,
          );
          if (pel) applyNodeStyle(pel, pn);
        }
      }
      renderEdges();
    } else if (drag.kind === "resize") {
      const node = nodes.get(drag.nodeId);
      if (node) {
        node.width = drag.origW;
        node.height = drag.origH;
        const el = nodesLayer.querySelector<HTMLElement>(
          `[data-node-id="${CSS.escape(node.id)}"]`,
        );
        if (el) applyNodeStyle(el, node);
        renderEdges();
      }
    }
    drag = null;
    delete root.dataset.panning;
  }

  // Active touch pointers for 2-finger pinch-to-zoom and midpoint panning
  const activeTouches = new Map<number, { x: number; y: number }>();
  let pinchState: {
    dist: number;
    midX: number;
    midY: number;
  } | null = null;

  function computePinch(): { dist: number; midX: number; midY: number } | null {
    if (activeTouches.size < 2) return null;
    const pts = [...activeTouches.values()];
    const a = pts[0]!;
    const b = pts[1]!;
    return {
      dist: Math.hypot(b.x - a.x, b.y - a.y),
      midX: (a.x + b.x) / 2,
      midY: (a.y + b.y) / 2,
    };
  }

  window.addEventListener(
    "blur",
    () => {
      activeTouches.clear();
      pinchState = null;
      delete root.dataset.dropActive;
    },
    { signal },
  );

  root.addEventListener(
    "pointerdown",
    (event) => {
      if (event.pointerType === "touch") {
        activeTouches.set(event.pointerId, {
          x: event.clientX,
          y: event.clientY,
        });
        if (activeTouches.size >= 2) {
          cancelActiveDragRevert();
          pinchState = computePinch();
          event.preventDefault();
          return;
        }
      }
      if (event.button !== 0) return;
      const target = event.target as HTMLElement | null;
      if (!target) return;
      if (
        target.closest("[data-board-inspector], [data-board-connect-banner]")
      ) {
        return;
      }
      if (target.closest("a, button, input, textarea, select")) return;
      const videoEl = target.closest<HTMLVideoElement>("video");
      if (videoEl) {
        const rect = videoEl.getBoundingClientRect();
        // Keep native browser controls bar at the bottom of the video player interactive.
        if (rect.height > 0 && event.clientY >= rect.bottom - 44) return;
      }

      const resizeEl = target.closest<HTMLElement>("[data-resize]");
      if (resizeEl?.dataset.resize) {
        const node = nodes.get(resizeEl.dataset.resize);
        if (!node) return;
        event.preventDefault();
        event.stopPropagation();
        const nodeEl = nodesLayer.querySelector<HTMLElement>(
          `[data-node-id="${CSS.escape(node.id)}"]`,
        );
        const lockAspect =
          (node.type === "file" && isImageFilePath(node.file)) ||
          (node.type === "link" &&
            Boolean(nodeEl?.querySelector(".hb-link-img, .hb-link-video")));
        drag = {
          kind: "resize",
          nodeId: node.id,
          startWorld: viewport.worldPoint(viewport.screenPoint(event)),
          origW: node.width,
          origH: node.height,
          lockAspect,
          moved: false,
        };
        root.setPointerCapture(event.pointerId);
        return;
      }

      const nodeEl = target.closest<HTMLElement>("[data-node-id]");
      if (nodeEl?.dataset.nodeId) {
        const nodeId = nodeEl.dataset.nodeId;
        const node = nodes.get(nodeId);
        if (!node) return;

        if (connectMode) {
          event.preventDefault();
          event.stopPropagation();
          if (!connectSourceId) {
            connectSourceId = nodeId;
            selectedNodeId = nodeId;
            selectedEdgeId = null;
            renderNodes();
            renderEdges();
            renderOverlays();
          } else if (connectSourceId === nodeId) {
            connectSourceId = null;
            renderNodes();
            renderOverlays();
          } else {
            const existingEdge = [...edges.values()].find(
              (e) => e.fromNode === connectSourceId && e.toNode === nodeId,
            );
            if (existingEdge) {
              setConnectMode(false);
              selectedNodeId = null;
              selectedEdgeId = existingEdge.id;
              inspectorOpen = true;
              renderNodes();
              renderEdges();
              renderOverlays();
              return;
            }
            const fromNode = nodes.get(connectSourceId);
            const sides = fromNode
              ? autoSidesForEdge(fromNode, node)
              : { fromSide: "right" as const, toSide: "left" as const };
            const edge: JsonCanvasEdge = {
              id: uid("e"),
              fromNode: connectSourceId,
              toNode: nodeId,
              fromSide: sides.fromSide,
              toSide: sides.toSide,
              fromEnd: "none",
              toEnd: "arrow",
            };
            edges.set(edge.id, edge);
            setConnectMode(false);
            selectedNodeId = null;
            selectedEdgeId = edge.id;
            inspectorOpen = !isMobileLayout();
            renderNodes();
            renderEdges();
            renderOverlays();
            void options.onUpsertEdge?.(edge);
          }
          return;
        }

        event.preventDefault();
        event.stopPropagation();
        const deferInspector = isMobileLayout();
        selectNode(nodeId, { deferInspector });

        const peers: Array<{ id: string; origX: number; origY: number }> = [];
        if (node.type === "group" && !event.altKey) {
          const right = node.x + node.width;
          const bottom = node.y + node.height;
          for (const candidate of nodes.values()) {
            if (candidate.id === node.id) continue;
            const cx = candidate.x + candidate.width / 2;
            const cy = candidate.y + candidate.height / 2;
            if (cx >= node.x && cx <= right && cy >= node.y && cy <= bottom) {
              peers.push({
                id: candidate.id,
                origX: candidate.x,
                origY: candidate.y,
              });
            }
          }
        }

        drag = {
          kind: "move",
          nodeId,
          startWorld: viewport.worldPoint(viewport.screenPoint(event)),
          origX: node.x,
          origY: node.y,
          peers,
          deferredInspector: deferInspector,
          moved: false,
        };
        root.setPointerCapture(event.pointerId);
        return;
      }

      const edgeGroup = target.closest<SVGGElement>("[data-edge-id]");
      if (edgeGroup?.dataset.edgeId) {
        event.preventDefault();
        event.stopPropagation();
        selectedNodeId = null;
        selectedEdgeId = edgeGroup.dataset.edgeId;
        inspectorOpen = true;
        renderNodes();
        renderEdges();
        renderOverlays();
        return;
      }

      // Background pan (keep connectMode active while panning to reach offscreen targets)
      selectNode(null);
      root.dataset.panning = "1";
      drag = { kind: "pan", move: viewport.startPan(event) };
      root.setPointerCapture(event.pointerId);
    },
    { signal },
  );

  root.addEventListener(
    "pointermove",
    (event) => {
      if (event.pointerType === "touch" && activeTouches.has(event.pointerId)) {
        activeTouches.set(event.pointerId, {
          x: event.clientX,
          y: event.clientY,
        });
        if (activeTouches.size >= 2) {
          const next = computePinch();
          if (next && pinchState && pinchState.dist > 1) {
            event.preventDefault();
            const dx = next.midX - pinchState.midX;
            const dy = next.midY - pinchState.midY;
            const cam = viewport.camera;
            viewport.set({
              ...cam,
              offsetX: cam.offsetX + dx,
              offsetY: cam.offsetY + dy,
            });
            const factor = next.dist / pinchState.dist;
            if (Number.isFinite(factor) && factor > 0.2 && factor < 5) {
              const rect = root.getBoundingClientRect();
              viewport.zoomAt(factor, {
                x: next.midX - rect.left,
                y: next.midY - rect.top,
              });
            }
          }
          pinchState = next;
          return;
        }
      }
      if (!drag) return;
      if (drag.kind === "pan") {
        drag.move(event);
        return;
      }
      const pt = viewport.worldPoint(viewport.screenPoint(event));
      const dx = pt.x - drag.startWorld.x;
      const dy = pt.y - drag.startWorld.y;
      if (!drag.moved && Math.hypot(dx, dy) > 3) {
        drag.moved = true;
        if (drag.kind === "move" && drag.deferredInspector && inspectorOpen) {
          inspectorOpen = false;
          renderOverlays();
        }
      }
      if (!drag.moved) return;

      const node = nodes.get(drag.nodeId);
      if (!node) return;
      if (drag.kind === "move") {
        const rx = Math.round(dx);
        const ry = Math.round(dy);
        node.x = drag.origX + rx;
        node.y = drag.origY + ry;
        const el = nodesLayer.querySelector<HTMLElement>(
          `[data-node-id="${CSS.escape(node.id)}"]`,
        );
        if (el) applyNodeStyle(el, node);
        for (const peer of drag.peers) {
          const pn = nodes.get(peer.id);
          if (!pn) continue;
          pn.x = peer.origX + rx;
          pn.y = peer.origY + ry;
          const pel = nodesLayer.querySelector<HTMLElement>(
            `[data-node-id="${CSS.escape(pn.id)}"]`,
          );
          if (pel) applyNodeStyle(pel, pn);
        }
      } else {
        autoSizeNodeIds.delete(node.id);
        if (drag.lockAspect && !event.shiftKey) {
          const relX = dx / Math.max(1, drag.origW);
          const relY = dy / Math.max(1, drag.origH);
          const delta = Math.abs(relX) >= Math.abs(relY) ? relX : relY;
          const scale = Math.max(
            80 / Math.max(1, drag.origW),
            60 / Math.max(1, drag.origH),
            1 + delta,
          );
          node.width = Math.max(80, Math.round(drag.origW * scale));
          node.height = Math.max(60, Math.round(drag.origH * scale));
        } else {
          node.width = Math.max(80, Math.round(drag.origW + dx));
          node.height = Math.max(60, Math.round(drag.origH + dy));
        }
        const el = nodesLayer.querySelector<HTMLElement>(
          `[data-node-id="${CSS.escape(node.id)}"]`,
        );
        if (el) applyNodeStyle(el, node);
        if (selectedNodeId === node.id && inspectorOpen) {
          renderOverlays();
        }
      }
      renderEdges();
    },
    { signal },
  );

  function finishDrag(event: PointerEvent): void {
    if (event.pointerType === "touch") {
      activeTouches.delete(event.pointerId);
      if (activeTouches.size < 2) {
        pinchState = null;
      } else {
        pinchState = computePinch();
        return;
      }
    }
    if (!drag) return;
    const finished = drag;
    drag = null;
    delete root.dataset.panning;
    if (root.hasPointerCapture(event.pointerId)) {
      root.releasePointerCapture(event.pointerId);
    }
    if (finished.kind === "move") {
      if (finished.moved) {
        const node = nodes.get(finished.nodeId);
        if (node) {
          const moves: BoardNodeMove[] = [
            { id: node.id, x: node.x, y: node.y },
          ];
          for (const peer of finished.peers) {
            const pn = nodes.get(peer.id);
            if (pn) moves.push({ id: pn.id, x: pn.x, y: pn.y });
          }
          void options.onMoveNodes?.(moves);
        }
      } else if (
        finished.deferredInspector &&
        event.type !== "pointercancel" &&
        selectedNodeId === finished.nodeId
      ) {
        inspectorOpen = true;
        renderOverlays();
      }
    } else if (finished.kind === "resize" && finished.moved) {
      const node = nodes.get(finished.nodeId);
      if (node) {
        if (selectedNodeId === node.id && inspectorOpen) {
          renderOverlays();
        }
        persistNodeBounds(node);
      }
    }
  }

  root.addEventListener("pointerup", finishDrag, { signal });
  root.addEventListener("pointercancel", finishDrag, { signal });

  // Double-click node: focus text/group editor, play embeddable video/post, or open URL/file
  root.addEventListener(
    "dblclick",
    (event) => {
      if (connectMode) return;
      const target = event.target as HTMLElement | null;
      if (!target) return;
      if (
        target.closest("[data-board-inspector], [data-board-connect-banner]")
      ) {
        return;
      }
      if (target.closest("a, button, input, textarea")) return;
      const dblVideo = target.closest<HTMLVideoElement>("video");
      if (dblVideo) {
        const rect = dblVideo.getBoundingClientRect();
        if (rect.height > 0 && event.clientY < rect.bottom - 44) {
          event.preventDefault();
          if (dblVideo.paused) void dblVideo.play();
          else dblVideo.pause();
        }
        return;
      }

      const nodeEl = target.closest<HTMLElement>("[data-node-id]");
      if (!nodeEl?.dataset.nodeId) return;
      const node = nodes.get(nodeEl.dataset.nodeId);
      if (!node) return;

      event.preventDefault();
      if (node.type === "text" || node.type === "group") {
        selectNode(node.id, { focusEditor: true });
      } else if (node.type === "link") {
        if (embedForUrl(node.url)) {
          selectNode(node.id, { autoExpandEmbed: true });
        } else {
          selectNode(node.id);
          window.open(node.url, "_blank", "noopener,noreferrer");
        }
      } else if (node.type === "file") {
        selectNode(node.id);
        window.open(node.file, "_blank", "noopener,noreferrer");
      }
    },
    { signal },
  );

  // Drag-and-drop image uploads onto the canvas with visual dropzone overlay
  let dragDepth = 0;

  root.addEventListener(
    "dragenter",
    (event) => {
      if (!hasDraggedFiles(event)) return;
      event.preventDefault();
      dragDepth += 1;
      root.dataset.dropActive = "1";
    },
    { signal },
  );

  root.addEventListener(
    "dragover",
    (event) => {
      if (!hasDraggedFiles(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
      root.dataset.dropActive = "1";
    },
    { signal },
  );

  root.addEventListener(
    "dragleave",
    (event) => {
      if (!hasDraggedFiles(event)) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) {
        delete root.dataset.dropActive;
      }
    },
    { signal },
  );

  root.addEventListener(
    "drop",
    async (event) => {
      dragDepth = 0;
      delete root.dataset.dropActive;
      const allFiles = Array.from(event.dataTransfer?.files ?? []);
      if (!allFiles.length) return;
      event.preventDefault();
      if (!options.onUploadFile) return;

      const imageFiles = allFiles.filter((f) => f.type.startsWith("image/"));
      if (!imageFiles.length) {
        options.onError?.("Only image files can be dropped onto the board.");
        return;
      }
      if (imageFiles.length < allFiles.length) {
        options.onError?.(
          `Skipped ${allFiles.length - imageFiles.length} non-image file(s).`,
        );
      }

      const dropPos = viewport.worldPoint(viewport.screenPoint(event));
      for (let i = 0; i < imageFiles.length; i++) {
        const created = await options.onUploadFile(imageFiles[i]!, {
          x: Math.round(dropPos.x + i * 28),
          y: Math.round(dropPos.y + i * 28),
        });
        if (created) {
          nodes.set(created.id, created);
          renderNodes();
          selectNode(created.id);
        }
      }
    },
    { signal },
  );

  // Single unified paste handler (image or text/URL)
  window.addEventListener(
    "paste",
    async (event) => {
      if (event.defaultPrevented) return;
      if (
        isEditableTarget(event.target) ||
        isEditableTarget(document.activeElement)
      ) {
        return;
      }
      const cd = event.clipboardData;
      if (!cd) return;

      const fileImages = Array.from(cd.files ?? []).filter((f) =>
        f.type.startsWith("image/"),
      );
      const itemImage =
        fileImages.length === 0
          ? (Array.from(cd.items ?? [])
              .find((i) => i.type.startsWith("image/"))
              ?.getAsFile() ?? null)
          : null;
      const imagesToUpload =
        fileImages.length > 0 ? fileImages : itemImage ? [itemImage] : [];

      if (imagesToUpload.length > 0 && options.onUploadFile) {
        event.preventDefault();
        const pos = centerWorldPoint();
        for (let i = 0; i < imagesToUpload.length; i++) {
          const created = await options.onUploadFile(imagesToUpload[i]!, {
            x: Math.round(pos.x - 160 + i * 28),
            y: Math.round(pos.y - 120 + i * 28),
          });
          if (created) {
            nodes.set(created.id, created);
            renderNodes();
            selectNode(created.id);
          }
        }
        return;
      }

      const text = cd.getData("text/plain")?.trim() ?? "";
      if (!text) return;

      if (options.onPasteText) {
        event.preventDefault();
        await options.onPasteText(text, centerWorldPoint());
        return;
      }

      if (/^https?:\/\/\S+$/i.test(text)) {
        event.preventDefault();
        const pos = centerWorldPoint();
        const cleaned = cleanLinkUrl(text);
        const node: JsonCanvasNode = {
          id: uid("n"),
          type: "link",
          x: Math.round(pos.x - 150),
          y: Math.round(pos.y - 90),
          width: 300,
          height: 180,
          url: cleaned,
        };
        nodes.set(node.id, node);
        autoSizeNodeIds.add(node.id);
        renderNodes();
        selectNode(node.id);
        void options.onUpsertNode?.(node, { unfurl: true });
      }
    },
    { signal },
  );

  // Keyboard shortcuts
  window.addEventListener(
    "keydown",
    (event) => {
      const editable = isEditableTarget(event.target)
        ? (event.target as HTMLElement)
        : isEditableTarget(document.activeElement)
          ? (document.activeElement as HTMLElement)
          : null;

      if (editable) {
        if (event.key === "Escape") {
          const insideInspector = Boolean(
            editable.closest("[data-board-inspector]"),
          );
          editable.blur();
          if (insideInspector) {
            event.preventDefault();
            selectNode(null);
          }
        }
        return;
      }

      if (event.key === "Escape") {
        if (connectMode) {
          event.preventDefault();
          setConnectMode(false);
        } else if (selectedNodeId || selectedEdgeId) {
          event.preventDefault();
          selectNode(null);
        }
      } else if (event.key === "0" && !event.altKey) {
        if (event.metaKey || event.ctrlKey) event.preventDefault();
        if (nodes.size > 0) viewport.fit(nodes.values(), 48);
        else viewport.set({ scale: 1, offsetX: 0, offsetY: 0 });
      } else if (
        (event.key === "=" || event.key === "+") &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey
      ) {
        viewport.zoomAt(1.2);
      } else if (
        event.key === "-" &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey
      ) {
        viewport.zoomAt(1 / 1.2);
      } else if (event.key === "Delete" || event.key === "Backspace") {
        if (selectedNodeId) {
          event.preventDefault();
          deleteSelectedNode(selectedNodeId);
        } else if (selectedEdgeId) {
          event.preventDefault();
          deleteSelectedEdge(selectedEdgeId);
        }
      }
    },
    { signal },
  );

  // Mount compressed board overview texture layer (1-request instant zoomed-out render)
  if (options.overviewUrl) {
    const img = document.createElement("img");
    img.className = "hb-overview-layer";
    img.alt = "";
    img.decoding = "async";
    img.draggable = false;
    img.style.display = "none";
    img.addEventListener(
      "load",
      () => {
        if (signal.aborted) return;
        overviewState = "ready";
        positionOverviewLayer();
        scheduleImageDetail();
      },
      { signal },
    );
    img.addEventListener(
      "error",
      () => {
        if (signal.aborted) return;
        overviewState = "missing";
        img.style.display = "none";
        scheduleImageDetail();
        scheduleOverviewBake(2600);
      },
      { signal },
    );
    overviewImg = img;
    world.insertBefore(img, nodesLayer);
    positionOverviewLayer();
    img.src = options.overviewUrl;
  }

  const initialUrlState =
    options.syncUrlState && typeof window !== "undefined"
      ? parseBoardUrlState(window.location.search)
      : null;

  if (initialUrlState?.nodeId && nodes.has(initialUrlState.nodeId)) {
    selectedNodeId = initialUrlState.nodeId;
    inspectorOpen = !isMobileLayout();
  } else if (initialUrlState?.edgeId && edges.has(initialUrlState.edgeId)) {
    selectedEdgeId = initialUrlState.edgeId;
    inspectorOpen = !isMobileLayout();
  }

  // Fit immediately on frame 0 (no 1-frame jump on mobile) BEFORE rendering nodes.
  // If URL specifies ?x=&y=&z= (or ?node=), center directly on that spot instead of fitting all.
  const doInitialFit = () => {
    if (initialUrlState?.view) {
      const { x, y, scale } = initialUrlState.view;
      viewport.set(
        {
          scale,
          offsetX: root.clientWidth / 2 - x * scale,
          offsetY: root.clientHeight / 2 - y * scale,
        },
        { immediate: true },
      );
      return;
    }
    if (initialUrlState?.nodeId && nodes.has(initialUrlState.nodeId)) {
      const n = nodes.get(initialUrlState.nodeId)!;
      viewport.fit([n], 80, { immediate: true });
      return;
    }
    if (nodes.size > 0) {
      viewport.fit(nodes.values(), 48, { immediate: true });
    } else {
      viewport.set({ scale: 1, offsetX: 0, offsetY: 0 }, { immediate: true });
    }
  };
  if (root.clientWidth > 0 && root.clientHeight > 0) {
    doInitialFit();
  } else if (typeof ResizeObserver !== "undefined") {
    const ro = new ResizeObserver(() => {
      if (signal.aborted) return;
      if (root.clientWidth > 0 && root.clientHeight > 0) {
        ro.disconnect();
        doInitialFit();
        scheduleImageDetail();
      }
    });
    ro.observe(root);
    signal.addEventListener("abort", () => ro.disconnect(), { once: true });
  } else {
    doInitialFit();
  }

  // Render nodes/edges and Remix overlays
  renderNodes();
  renderEdges();
  renderOverlays();
  positionOverviewLayer();
  scheduleImageDetail();

  return {
    fit() {
      if (nodes.size > 0) {
        viewport.fit(nodes.values(), 48);
      } else {
        viewport.set({ scale: 1, offsetX: 0, offsetY: 0 });
      }
    },
    zoomBy(factor: number) {
      viewport.zoomAt(factor);
    },
    setConnectMode,
    toggleConnectMode() {
      setConnectMode(!connectMode);
      return connectMode;
    },
    addNode(node: JsonCanvasNode, addOpts?: boolean | AddBoardNodeOptions) {
      const normalizedOpts: AddBoardNodeOptions =
        typeof addOpts === "boolean"
          ? { select: addOpts }
          : (addOpts ?? { select: true });
      const select = normalizedOpts.select ?? true;
      if (normalizedOpts.autoSize) {
        autoSizeNodeIds.add(node.id);
      }
      if (normalizedOpts.loading) {
        loadingNodeIds.add(node.id);
      }
      nodes.set(node.id, { ...node });
      renderNodes();
      renderEdges();
      positionOverviewLayer();
      scheduleOverviewBake();
      if (select) {
        selectNode(node.id, { focusEditor: normalizedOpts.focusEditor });
      }
    },
    setNodeLoading,
    setLinkPreview,
    centerWorldPoint,
    findOpenPosition(
      width: number,
      height: number,
      near?: { x: number; y: number },
    ) {
      return findOpenPlacement(
        nodes.values(),
        width,
        height,
        near ?? centerWorldPoint(),
      );
    },
    destroy() {
      abort.abort();
    },
  };
}
