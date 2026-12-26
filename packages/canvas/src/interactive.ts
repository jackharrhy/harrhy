import {
  anchorForSide,
  autoSidesForEdge,
  displaySiteName,
  isImageFilePath,
} from "./canvas.tsx";
import { connectorPath, nodeStyle } from "./geometry.ts";
import { BoardImageLoader } from "./images.ts";
import {
  JSON_CANVAS_PRESET_COLORS,
  resolveCanvasColorCss,
  type BoardLinkPreview,
  type JsonCanvasDocument,
  type JsonCanvasEdge,
  type JsonCanvasNode,
} from "./json-canvas.ts";
import { attachViewport } from "./viewport.ts";

export interface InteractiveBoardCallbacks {
  onMoveNodes?: (
    moves: Array<{ id: string; x: number; y: number }>,
  ) => Promise<void> | void;
  onUpsertNode?: (node: JsonCanvasNode) => Promise<void> | void;
  onDeleteNode?: (nodeId: string) => Promise<void> | void;
  onUpsertEdge?: (edge: JsonCanvasEdge) => Promise<void> | void;
  onDeleteEdge?: (edgeId: string) => Promise<void> | void;
  onUploadFile?: (
    file: File,
    position: { x: number; y: number },
  ) => Promise<JsonCanvasNode | null>;
  onZoomChange?: (scale: number) => void;
  onConnectModeChange?: (active: boolean) => void;
}

export interface InteractiveBoardOptions extends InteractiveBoardCallbacks {
  canvas: JsonCanvasDocument;
  linkPreviews?: Record<string, BoardLinkPreview>;
  wheelMode?: () => "pan" | "zoom";
  signal?: AbortSignal;
}

export interface InteractiveBoardHandle {
  fit(): void;
  zoomBy(factor: number): void;
  setConnectMode(active: boolean): void;
  toggleConnectMode(): boolean;
  addNode(node: JsonCanvasNode, select?: boolean): void;
  setLinkPreview(url: string, preview: BoardLinkPreview): void;
  centerWorldPoint(): { x: number; y: number };
  destroy(): void;
}

const SVG_NS = "http://www.w3.org/2000/svg";

function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function embedFor(value: string): { url: string; title: string } | null {
  try {
    const url = new URL(value);
    const host = url.hostname.replace(/^www\./, "");
    if (host === "x.com" || host === "twitter.com") {
      const id = /\/(?:i\/web\/)?status\/(\d+)/.exec(url.pathname)?.[1];
      if (id) {
        return {
          url: `https://platform.twitter.com/embed/Tweet.html?id=${id}&dnt=true`,
          title: "Twitter post",
        };
      }
    }
    if (
      host === "youtube.com" ||
      host === "m.youtube.com" ||
      host === "youtu.be"
    ) {
      const id =
        host === "youtu.be"
          ? url.pathname.slice(1)
          : (url.searchParams.get("v") ??
            /\/shorts\/([^/]+)/.exec(url.pathname)?.[1]);
      if (id && /^[A-Za-z0-9_-]{11}$/.test(id)) {
        return {
          url: `https://www.youtube-nocookie.com/embed/${id}`,
          title: "YouTube video",
        };
      }
    }
    if (host === "instagram.com") {
      const match = /^\/(p|reel)\/([A-Za-z0-9_-]+)/.exec(url.pathname);
      if (match) {
        return {
          url: `https://www.instagram.com/${match[1]}/${match[2]}/embed/captioned/`,
          title: "Instagram post",
        };
      }
    }
  } catch {
    return null;
  }
  return null;
}

function isEditableTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.tagName === "INPUT" ||
      target.tagName === "TEXTAREA" ||
      target.isContentEditable)
  );
}

function applyNodeStyle(el: HTMLElement, node: JsonCanvasNode): void {
  let x = node.x;
  let y = node.y;
  let width = node.width;
  let height = node.height;
  if (node.type === "link") {
    const img = el.querySelector<HTMLImageElement>(".hb-link-img");
    if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
      const fit = Math.min(
        width / img.naturalWidth,
        height / img.naturalHeight,
      );
      const fittedW = img.naturalWidth * fit;
      const fittedH = img.naturalHeight * fit;
      x = node.x + (node.width - fittedW) / 2;
      y = node.y + (node.height - fittedH) / 2;
      width = fittedW;
      height = fittedH;
    }
  }
  const pos = nodeStyle({ x, y, width, height });
  el.style.left = pos.left;
  el.style.top = pos.top;
  el.style.width = pos.width;
  el.style.height = pos.height;
  const accent = resolveCanvasColorCss(node.color);
  el.style.borderLeft =
    accent && node.type === "text" ? `4px solid ${accent}` : "";
  el.style.borderColor = accent && node.type === "group" ? accent : "";
}

function propertyRow(label: string, value: string | HTMLElement): HTMLElement {
  const row = document.createElement("div");
  row.className = "hb-inspector-row";
  const span = document.createElement("span");
  span.textContent = label;
  const strong =
    typeof value === "string" ? document.createElement("strong") : value;
  if (typeof value === "string") strong.textContent = value;
  row.appendChild(span);
  row.appendChild(strong);
  return row;
}

export function mountInteractiveBoard(
  root: HTMLElement,
  options: InteractiveBoardOptions,
): InteractiveBoardHandle {
  const world = root.querySelector<HTMLElement>("[data-board-world]");
  const nodesLayer = root.querySelector<HTMLElement>("[data-board-nodes]");
  const edgesSvg = root.querySelector<SVGSVGElement>("[data-board-edges]");
  const inspectorPanel = root.querySelector<HTMLElement>(
    "[data-board-inspector]",
  );
  const inspectorKind = root.querySelector<HTMLElement>(
    "[data-board-inspector-kind]",
  );
  const inspectorBody = root.querySelector<HTMLElement>(
    "[data-board-inspector-body]",
  );
  const inspectorClose = root.querySelector<HTMLButtonElement>(
    "[data-board-inspector-close]",
  );

  if (!world || !nodesLayer || !edgesSvg) {
    throw new Error("@harrhy/canvas: missing required [data-board-*] elements");
  }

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
  const linkPreviews: Record<string, BoardLinkPreview> = {
    ...options.linkPreviews,
  };

  let selectedNodeId: string | null = null;
  let selectedEdgeId: string | null = null;
  let connectMode = false;
  let connectSourceId: string | null = null;

  const viewport = attachViewport(root, world, {
    wheelMode: options.wheelMode ?? (() => "pan"),
    onView: () => {
      options.onZoomChange?.(viewport.camera.scale);
    },
    signal,
  });

  function centerWorldPoint(): { x: number; y: number } {
    return viewport.worldPoint({
      x: root.clientWidth / 2,
      y: root.clientHeight / 2,
    });
  }

  function createNodeElement(node: JsonCanvasNode): HTMLElement {
    const el = document.createElement("div");
    el.className = "hb-node";
    el.dataset.nodeId = node.id;
    el.dataset.type = node.type;
    if (selectedNodeId === node.id) el.dataset.selected = "1";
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
        images.load(img, node.file);
        el.appendChild(img);
      } else {
        const fallback = document.createElement("div");
        fallback.className = "hb-file-fallback";
        fallback.textContent = node.file.split("/").pop() ?? node.file;
        el.appendChild(fallback);
      }
    } else if (node.type === "link") {
      const preview = linkPreviews[node.url];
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
        el.appendChild(video);
      } else if (preview?.imageUrl) {
        const img = document.createElement("img");
        img.className = "hb-link-img";
        img.alt = site;
        img.decoding = "async";
        img.referrerPolicy = "no-referrer";
        img.draggable = false;
        img.addEventListener("load", () => {
          const cur = nodes.get(node.id);
          if (cur) applyNodeStyle(el, cur);
        });
        images.load(img, preview.imageUrl);
        el.appendChild(img);
      } else {
        const box = document.createElement("div");
        box.className = "hb-link-fallback";
        const s = document.createElement("span");
        s.className = "hb-link-site";
        s.textContent = site;
        const t = document.createElement("strong");
        t.className = "hb-link-title";
        t.textContent =
          site === "Twitter"
            ? "Post"
            : preview?.title || node.url.replace(/^https?:\/\//, "");
        box.appendChild(s);
        box.appendChild(t);
        el.appendChild(box);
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
    for (const child of Array.from(nodesLayer!.children)) {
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
        nodesLayer!.appendChild(createNodeElement(node));
      }
    }
  }

  function renderEdges(): void {
    for (const child of Array.from(edgesSvg!.children)) {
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
      edgesSvg!.appendChild(g);
    }
  }

  function renderColorSwatches(
    node: JsonCanvasNode,
    container: HTMLElement,
  ): void {
    const swatches = document.createElement("div");
    swatches.className = "hb-inspector-swatches";

    const clearBtn = document.createElement("button");
    clearBtn.type = "button";
    clearBtn.className = "hb-swatch";
    clearBtn.title = "Default color";
    clearBtn.style.background = "#e7e4df";
    if (!node.color) clearBtn.dataset.active = "1";
    clearBtn.addEventListener("click", () => {
      const next = { ...node };
      delete next.color;
      nodes.set(next.id, next);
      renderNodes();
      renderInspector();
      void options.onUpsertNode?.(next);
    });
    swatches.appendChild(clearBtn);

    for (const [key, hex] of Object.entries(JSON_CANVAS_PRESET_COLORS)) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "hb-swatch";
      btn.title = `Color ${key}`;
      btn.style.background = hex;
      if (node.color === key) btn.dataset.active = "1";
      btn.addEventListener("click", () => {
        const next = { ...node, color: key };
        nodes.set(next.id, next);
        renderNodes();
        renderInspector();
        void options.onUpsertNode?.(next);
      });
      swatches.appendChild(btn);
    }
    container.appendChild(swatches);
  }

  function deleteSelectedNode(nodeId: string): void {
    nodes.delete(nodeId);
    for (const [edgeId, edge] of edges) {
      if (edge.fromNode === nodeId || edge.toNode === nodeId) {
        edges.delete(edgeId);
      }
    }
    if (selectedNodeId === nodeId) selectedNodeId = null;
    renderNodes();
    renderEdges();
    renderInspector();
    void options.onDeleteNode?.(nodeId);
  }

  function renderInspector(): void {
    if (!inspectorPanel || !inspectorBody || !inspectorKind) return;
    const node = selectedNodeId ? (nodes.get(selectedNodeId) ?? null) : null;
    if (!node) {
      inspectorPanel.hidden = true;
      inspectorBody.replaceChildren();
      return;
    }

    inspectorPanel.hidden = false;
    inspectorKind.textContent =
      node.type === "file"
        ? "Image"
        : node.type === "link"
          ? "Link"
          : node.type === "group"
            ? "Group"
            : "Note";
    inspectorBody.replaceChildren();

    if (node.type === "file") {
      if (isImageFilePath(node.file)) {
        const img = document.createElement("img");
        img.className = "hb-inspector-preview";
        img.src = node.file;
        img.alt = node.file.split("/").pop() ?? "Image";
        img.decoding = "async";
        const origSize = document.createElement("strong");
        origSize.textContent = "—";
        img.addEventListener("load", () => {
          origSize.textContent = `${img.naturalWidth} × ${img.naturalHeight} px`;
        });
        inspectorBody.appendChild(img);

        const open = document.createElement("a");
        open.className = "hb-inspector-open";
        open.href = node.file;
        open.target = "_blank";
        open.rel = "noopener noreferrer";
        open.textContent = "Open original ↗";
        inspectorBody.appendChild(open);

        const title = document.createElement("h3");
        title.className = "hb-inspector-title";
        title.textContent = node.file.split("/").pop() ?? node.file;
        inspectorBody.appendChild(title);

        const props = document.createElement("div");
        props.className = "hb-inspector-props";
        props.appendChild(propertyRow("Original size", origSize));
        props.appendChild(
          propertyRow(
            "Board size",
            `${Math.round(node.width)} × ${Math.round(node.height)} px`,
          ),
        );
        inspectorBody.appendChild(props);
      } else {
        const open = document.createElement("a");
        open.className = "hb-inspector-open";
        open.href = node.file;
        open.target = "_blank";
        open.rel = "noopener noreferrer";
        open.textContent = "Open file ↗";
        inspectorBody.appendChild(open);
      }
    } else if (node.type === "link") {
      const preview = linkPreviews[node.url];
      const site = displaySiteName(node.url, preview?.siteName);

      if (preview?.videoUrl) {
        const video = document.createElement("video");
        video.className = "hb-inspector-video";
        video.controls = true;
        video.playsInline = true;
        video.preload = "none";
        video.src = preview.videoUrl;
        if (preview.imageUrl) video.poster = preview.imageUrl;
        inspectorBody.appendChild(video);
      } else if (preview?.imageUrl) {
        const img = document.createElement("img");
        img.className = "hb-inspector-preview";
        img.src = preview.imageUrl;
        img.alt = site;
        img.referrerPolicy = "no-referrer";
        img.addEventListener("error", () => img.remove());
        inspectorBody.appendChild(img);
      }

      const open = document.createElement("a");
      open.className = "hb-inspector-open";
      open.href = node.url;
      open.target = "_blank";
      open.rel = "noopener noreferrer";
      open.textContent = "Open original ↗";
      inspectorBody.appendChild(open);

      const siteEl = document.createElement("span");
      siteEl.className = "hb-link-site";
      siteEl.textContent = site;
      inspectorBody.appendChild(siteEl);

      const title = document.createElement("h3");
      title.className = "hb-inspector-title";
      title.textContent =
        site === "Twitter"
          ? "Post"
          : preview?.title || node.url.replace(/^https?:\/\//, "");
      inspectorBody.appendChild(title);

      if (preview?.description) {
        const desc = document.createElement("p");
        desc.className = "hb-inspector-desc";
        desc.textContent = preview.description;
        inspectorBody.appendChild(desc);
      }

      const embed = embedFor(node.url);
      if (embed) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "hb-inspector-btn";
        btn.textContent = `View ${embed.title}`;
        const frame = document.createElement("iframe");
        frame.className = "hb-inspector-embed";
        frame.hidden = true;
        frame.title = embed.title;
        frame.loading = "lazy";
        frame.referrerPolicy = "no-referrer";
        frame.allow = "fullscreen; encrypted-media; picture-in-picture";
        btn.addEventListener("click", () => {
          frame.hidden = !frame.hidden;
          btn.textContent = `${frame.hidden ? "View" : "Hide"} ${embed.title}`;
          if (!frame.hidden && !frame.hasAttribute("src")) {
            frame.src = embed.url;
          }
        });
        inspectorBody.appendChild(btn);
        inspectorBody.appendChild(frame);
      }
    } else if (node.type === "text") {
      const textarea = document.createElement("textarea");
      textarea.className = "hb-inspector-textarea";
      textarea.value = node.text;
      textarea.placeholder = "Write a note...";
      textarea.addEventListener("input", () => {
        const next = { ...node, text: textarea.value };
        nodes.set(next.id, next);
        renderNodes();
      });
      textarea.addEventListener("blur", () => {
        const latest = nodes.get(node.id);
        if (latest) void options.onUpsertNode?.(latest);
      });
      inspectorBody.appendChild(textarea);
      renderColorSwatches(node, inspectorBody);
    } else if (node.type === "group") {
      const input = document.createElement("input");
      input.type = "text";
      input.className = "hb-inspector-input";
      input.value = node.label ?? "";
      input.placeholder = "Group label";
      input.addEventListener("input", () => {
        const next = { ...node, label: input.value || undefined };
        nodes.set(next.id, next);
        renderNodes();
      });
      input.addEventListener("blur", () => {
        const latest = nodes.get(node.id);
        if (latest) void options.onUpsertNode?.(latest);
      });
      inspectorBody.appendChild(input);
      renderColorSwatches(node, inspectorBody);
    }

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "hb-inspector-danger";
    delBtn.textContent =
      node.type === "file"
        ? "Remove image"
        : node.type === "link"
          ? "Remove link"
          : node.type === "group"
            ? "Remove group"
            : "Remove note";
    delBtn.addEventListener("click", () => deleteSelectedNode(node.id));
    inspectorBody.appendChild(delBtn);
  }

  function selectNode(nodeId: string | null): void {
    selectedNodeId = nodeId;
    selectedEdgeId = null;
    renderNodes();
    renderEdges();
    renderInspector();
  }

  function setConnectMode(active: boolean): void {
    connectMode = active;
    connectSourceId = null;
    if (active) root.dataset.connectMode = "1";
    else delete root.dataset.connectMode;
    options.onConnectModeChange?.(active);
  }

  inspectorClose?.addEventListener("click", () => selectNode(null), { signal });

  // Pointer interactions: pan background, drag node, resize node, connect nodes, select edge
  type ActiveDrag =
    | { kind: "pan"; move: (e: PointerEvent) => void }
    | {
        kind: "move";
        nodeId: string;
        startWorld: { x: number; y: number };
        origX: number;
        origY: number;
        moved: boolean;
      }
    | {
        kind: "resize";
        nodeId: string;
        startWorld: { x: number; y: number };
        origW: number;
        origH: number;
        moved: boolean;
      };

  let drag: ActiveDrag | null = null;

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

  root.addEventListener(
    "pointerdown",
    (event) => {
      if (event.pointerType === "touch") {
        activeTouches.set(event.pointerId, {
          x: event.clientX,
          y: event.clientY,
        });
        if (activeTouches.size >= 2) {
          // Cancel any in-progress 1-finger pan/drag and transition into pinch-zoom
          if (drag) {
            drag = null;
            delete root.dataset.panning;
          }
          pinchState = computePinch();
          event.preventDefault();
          return;
        }
      }
      if (event.button !== 0) return;
      const target = event.target as HTMLElement | null;
      if (!target) return;
      if (target.closest("[data-board-inspector]")) return;
      if (target.closest("video, a, button, input, textarea")) return;

      const resizeEl = target.closest<HTMLElement>("[data-resize]");
      if (resizeEl?.dataset.resize) {
        const node = nodes.get(resizeEl.dataset.resize);
        if (!node) return;
        event.preventDefault();
        event.stopPropagation();
        drag = {
          kind: "resize",
          nodeId: node.id,
          startWorld: viewport.worldPoint(viewport.screenPoint(event)),
          origW: node.width,
          origH: node.height,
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
            selectNode(nodeId);
          } else if (connectSourceId !== nodeId) {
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
            renderEdges();
            void options.onUpsertEdge?.(edge);
          }
          return;
        }

        event.preventDefault();
        event.stopPropagation();
        selectNode(nodeId);
        drag = {
          kind: "move",
          nodeId,
          startWorld: viewport.worldPoint(viewport.screenPoint(event)),
          origX: node.x,
          origY: node.y,
          moved: false,
        };
        root.setPointerCapture(event.pointerId);
        return;
      }

      const edgeGroup = target.closest<SVGGElement>("[data-edge-id]");
      if (edgeGroup?.dataset.edgeId) {
        selectedNodeId = null;
        selectedEdgeId = edgeGroup.dataset.edgeId;
        renderNodes();
        renderEdges();
        renderInspector();
        return;
      }

      // Background pan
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
      if (Math.hypot(dx, dy) > 2) drag.moved = true;

      const node = nodes.get(drag.nodeId);
      if (!node) return;
      if (drag.kind === "move") {
        node.x = Math.round(drag.origX + dx);
        node.y = Math.round(drag.origY + dy);
      } else {
        node.width = Math.max(80, Math.round(drag.origW + dx));
        node.height = Math.max(60, Math.round(drag.origH + dy));
      }
      const el = nodesLayer.querySelector<HTMLElement>(
        `[data-node-id="${CSS.escape(node.id)}"]`,
      );
      if (el) applyNodeStyle(el, node);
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
    if (finished.kind === "move" && finished.moved) {
      const node = nodes.get(finished.nodeId);
      if (node) {
        void options.onMoveNodes?.([{ id: node.id, x: node.x, y: node.y }]);
      }
    } else if (finished.kind === "resize" && finished.moved) {
      const node = nodes.get(finished.nodeId);
      if (node) {
        renderInspector();
        void options.onUpsertNode?.(node);
      }
    }
  }

  root.addEventListener("pointerup", finishDrag, { signal });
  root.addEventListener("pointercancel", finishDrag, { signal });

  // Drag-and-drop image uploads onto the canvas
  root.addEventListener(
    "dragover",
    (event) => {
      if (event.dataTransfer?.types.includes("Files")) {
        event.preventDefault();
      }
    },
    { signal },
  );

  root.addEventListener(
    "drop",
    async (event) => {
      const files = Array.from(event.dataTransfer?.files ?? []).filter((f) =>
        f.type.startsWith("image/"),
      );
      if (!files.length || !options.onUploadFile) return;
      event.preventDefault();
      const dropPos = viewport.worldPoint(viewport.screenPoint(event));
      for (let i = 0; i < files.length; i++) {
        const created = await options.onUploadFile(files[i]!, {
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

  // Paste image or URL onto canvas
  window.addEventListener(
    "paste",
    async (event) => {
      if (isEditableTarget(event.target)) return;
      const items = Array.from(event.clipboardData?.items ?? []);
      const imgItem = items.find((i) => i.type.startsWith("image/"));
      if (imgItem && options.onUploadFile) {
        const file = imgItem.getAsFile();
        if (!file) return;
        event.preventDefault();
        const pos = centerWorldPoint();
        const created = await options.onUploadFile(file, {
          x: Math.round(pos.x - 160),
          y: Math.round(pos.y - 120),
        });
        if (created) {
          nodes.set(created.id, created);
          renderNodes();
          selectNode(created.id);
        }
        return;
      }

      const text = event.clipboardData?.getData("text/plain")?.trim() ?? "";
      if (/^https?:\/\/\S+$/i.test(text)) {
        event.preventDefault();
        const pos = centerWorldPoint();
        const node: JsonCanvasNode = {
          id: uid("n"),
          type: "link",
          x: Math.round(pos.x - 160),
          y: Math.round(pos.y - 100),
          width: 320,
          height: 200,
          url: text,
        };
        nodes.set(node.id, node);
        renderNodes();
        selectNode(node.id);
        void options.onUpsertNode?.(node);
      }
    },
    { signal },
  );

  // Keyboard shortcuts
  window.addEventListener(
    "keydown",
    (event) => {
      if (isEditableTarget(event.target)) return;
      if (event.key === "Escape") {
        if (connectMode) setConnectMode(false);
        else if (selectedNodeId || selectedEdgeId) selectNode(null);
      } else if (event.key === "0") {
        viewport.fit(nodes.values(), 48);
      } else if (event.key === "=" || event.key === "+") {
        viewport.zoomAt(1.2);
      } else if (event.key === "-") {
        viewport.zoomAt(1 / 1.2);
      } else if (event.key === "Delete" || event.key === "Backspace") {
        if (selectedNodeId) {
          event.preventDefault();
          deleteSelectedNode(selectedNodeId);
        } else if (selectedEdgeId) {
          event.preventDefault();
          const id = selectedEdgeId;
          edges.delete(id);
          selectedEdgeId = null;
          renderEdges();
          void options.onDeleteEdge?.(id);
        }
      }
    },
    { signal },
  );

  // Hydrate existing static images through BoardImageLoader & auto-fit on mount
  for (const img of Array.from(
    nodesLayer.querySelectorAll<HTMLImageElement>("img"),
  )) {
    if (img.classList.contains("hb-link-img")) {
      const nodeEl = img.closest<HTMLElement>("[data-node-id]");
      const nodeId = nodeEl?.dataset.nodeId;
      if (nodeEl && nodeId) {
        const fitLinkNode = () => {
          const cur = nodes.get(nodeId);
          if (cur) applyNodeStyle(nodeEl, cur);
        };
        img.addEventListener("load", fitLinkNode, { signal });
        if (img.complete && img.naturalWidth > 0) fitLinkNode();
      }
    }
    const src = img.getAttribute("src");
    if (src) images.load(img, src);
  }
  if (nodes.size > 0) {
    viewport.fit(nodes.values(), 48);
  } else {
    viewport.set({ scale: 1, offsetX: 0, offsetY: 0 });
  }

  return {
    fit() {
      viewport.fit(nodes.values(), 48);
    },
    zoomBy(factor: number) {
      viewport.zoomAt(factor);
    },
    setConnectMode,
    toggleConnectMode() {
      setConnectMode(!connectMode);
      return connectMode;
    },
    addNode(node: JsonCanvasNode, select = true) {
      nodes.set(node.id, { ...node });
      renderNodes();
      renderEdges();
      if (select) selectNode(node.id);
    },
    setLinkPreview(url: string, preview: BoardLinkPreview) {
      linkPreviews[url] = preview;
      for (const node of nodes.values()) {
        if (node.type !== "link" || node.url !== url) continue;
        const cur = nodesLayer!.querySelector<HTMLElement>(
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
      renderInspector();
    },
    centerWorldPoint,
    destroy() {
      abort.abort();
    },
  };
}
