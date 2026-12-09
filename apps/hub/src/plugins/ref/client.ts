import { resolveCanvasColorCss } from "./json-canvas.ts";
import type {
  RefBoardRow,
  RefEdgeRow,
  RefLinkPreviewRow,
  RefNodeRow,
} from "./orb.ts";

interface RefBootstrap {
  actionBase: string;
  sitePublicOrigin: string;
  board: RefBoardRow | null;
  nodes: RefNodeRow[];
  edges: RefEdgeRow[];
  linkPreviews: RefLinkPreviewRow[];
}

function readBootstrap(): RefBootstrap | null {
  const el = document.getElementById("ref-canvas-bootstrap");
  if (!el?.textContent) return null;
  try {
    return JSON.parse(el.textContent) as RefBootstrap;
  } catch {
    return null;
  }
}

function isImagePath(path: string): boolean {
  return /\.(png|jpe?g|webp|gif|avif|svg)(\?.*)?$/i.test(path);
}

function resolveAssetUrl(file: string, sitePublicOrigin: string): string {
  if (file.startsWith("http://") || file.startsWith("https://")) return file;
  if (file.startsWith("/")) return `${sitePublicOrigin}${file}`;
  return `${sitePublicOrigin}/${file}`;
}

function anchorPoint(
  node: RefNodeRow,
  side?: string | null,
): { x: number; y: number } {
  switch (side) {
    case "top":
      return { x: node.x + node.width / 2, y: node.y };
    case "bottom":
      return { x: node.x + node.width / 2, y: node.y + node.height };
    case "left":
      return { x: node.x, y: node.y + node.height / 2 };
    case "right":
      return { x: node.x + node.width, y: node.y + node.height / 2 };
    default:
      return { x: node.x + node.width / 2, y: node.y + node.height / 2 };
  }
}

function autoSides(
  from: RefNodeRow,
  to: RefNodeRow,
): {
  fromSide: "top" | "right" | "bottom" | "left";
  toSide: "top" | "right" | "bottom" | "left";
} {
  const dx = to.x + to.width / 2 - (from.x + from.width / 2);
  const dy = to.y + to.height / 2 - (from.y + from.height / 2);
  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0
      ? { fromSide: "right", toSide: "left" }
      : { fromSide: "left", toSide: "right" };
  }
  return dy >= 0
    ? { fromSide: "bottom", toSide: "top" }
    : { fromSide: "top", toSide: "bottom" };
}

function initRefCanvas(): void {
  // Auto-submit file import forms in sidebar
  for (const input of document.querySelectorAll<HTMLInputElement>(
    "[data-ref-auto-submit]",
  )) {
    input.addEventListener("change", () => {
      if (input.files && input.files.length > 0) {
        input.form?.submit();
      }
    });
  }

  const data = readBootstrap();
  if (!data || !data.board) return;

  const board = data.board;
  const actionBase = data.actionBase;
  const sitePublicOrigin = data.sitePublicOrigin;
  let nodes: RefNodeRow[] = [...data.nodes];
  let edges: RefEdgeRow[] = [...data.edges];
  const previewsByUrl = new Map(data.linkPreviews.map((p) => [p.url, p]));

  const viewport = document.querySelector<HTMLElement>("[data-ref-viewport]");
  const stage = document.querySelector<HTMLElement>("[data-ref-stage]");
  const nodesLayer = document.querySelector<HTMLElement>("[data-ref-nodes]");
  const edgesSvg = document.querySelector<SVGSVGElement>("[data-ref-edges]");
  const statusEl = document.querySelector<HTMLElement>("[data-ref-status]");
  const zoomLabel = document.querySelector<HTMLElement>(
    "[data-ref-zoom-label]",
  );
  const connectBtn = document.querySelector<HTMLButtonElement>(
    "[data-ref-toggle-connect]",
  );
  if (!viewport || !stage || !nodesLayer || !edgesSvg) return;

  let panX = 80;
  let panY = 80;
  let zoom = 1;
  let selectedId: string | null = null;
  let connectMode = false;
  let connectSourceId: string | null = null;

  function setStatus(msg: string): void {
    if (statusEl) statusEl.textContent = msg;
  }

  function applyTransform(): void {
    if (!stage) return;
    stage.style.transform = `translate(${panX}px, ${panY}px) scale(${zoom})`;
    if (viewport) {
      viewport.style.backgroundPosition = `${panX}px ${panY}px`;
      viewport.style.backgroundSize = `${24 * zoom}px ${24 * zoom}px`;
    }
    if (zoomLabel) zoomLabel.textContent = `${Math.round(zoom * 100)}%`;
  }

  function clientToWorld(
    clientX: number,
    clientY: number,
  ): { x: number; y: number } {
    const rect = viewport!.getBoundingClientRect();
    return {
      x: Math.round((clientX - rect.left - panX) / zoom),
      y: Math.round((clientY - rect.top - panY) / zoom),
    };
  }

  async function postJson(payload: Record<string, unknown>): Promise<any> {
    const res = await fetch(actionBase, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const json = (await res.json()) as {
      ok?: boolean;
      result?: unknown;
      error?: string;
    };
    if (!res.ok || json.ok === false) {
      throw new Error(json.error ?? `Request failed (${res.status})`);
    }
    return json.result;
  }

  function renderEdges(): void {
    if (!edgesSvg) return;
    for (const child of Array.from(edgesSvg.children)) {
      if (child.tagName.toLowerCase() !== "defs") child.remove();
    }
    const byId = new Map(nodes.map((n) => [n.id, n]));
    for (const edge of edges) {
      const from = byId.get(edge.from_node);
      const to = byId.get(edge.to_node);
      if (!from || !to) continue;
      const inferred = autoSides(from, to);
      const p1 = anchorPoint(from, edge.from_side ?? inferred.fromSide);
      const p2 = anchorPoint(to, edge.to_side ?? inferred.toSide);
      const midX = (p1.x + p2.x) / 2;
      const d = `M ${p1.x} ${p1.y} C ${midX} ${p1.y}, ${midX} ${p2.y}, ${p2.x} ${p2.y}`;
      const path = document.createElementNS(
        "http://www.w3.org/2000/svg",
        "path",
      );
      path.setAttribute("d", d);
      path.setAttribute("class", "ref-edge-path");
      const stroke = resolveCanvasColorCss(edge.color);
      if (stroke) path.setAttribute("stroke", stroke);
      if (edge.to_end !== "none") {
        path.setAttribute("marker-end", "url(#ref-arrow)");
      }
      path.addEventListener("click", async (ev) => {
        ev.stopPropagation();
        edges = edges.filter((e) => e.id !== edge.id);
        renderEdges();
        await postJson({
          intent: "deleteEdge",
          boardId: board.id,
          id: edge.id,
        });
        setStatus("Removed edge");
      });
      edgesSvg.appendChild(path);
    }
  }

  function renderNodes(): void {
    if (!nodesLayer) return;
    nodesLayer.innerHTML = "";
    const sorted = nodes.toSorted((a, b) => a.z_index - b.z_index);

    for (const node of sorted) {
      const card = document.createElement("div");
      card.className = "ref-node";
      card.dataset.nodeId = node.id;
      card.dataset.type = node.type;
      if (node.id === selectedId) card.dataset.selected = "true";
      if (node.id === connectSourceId) card.dataset.connectSource = "true";
      card.style.left = `${node.x}px`;
      card.style.top = `${node.y}px`;
      card.style.width = `${node.width}px`;
      card.style.height = `${node.height}px`;
      card.style.zIndex = String(node.type === "group" ? 1 : 10 + node.z_index);
      const accent = resolveCanvasColorCss(node.color);
      if (accent) card.style.borderColor = accent;

      // Top bar
      const bar = document.createElement("div");
      bar.className = "ref-node-bar";
      const labelSpan = document.createElement("span");
      labelSpan.textContent =
        node.type === "group"
          ? node.label || "Group"
          : node.type === "text"
            ? "Note"
            : node.type === "link"
              ? "Link"
              : "File";
      bar.appendChild(labelSpan);

      const actions = document.createElement("span");
      actions.style.display = "inline-flex";
      actions.style.gap = "0.25rem";

      if (node.type === "text" || node.type === "group") {
        const editBtn = document.createElement("button");
        editBtn.type = "button";
        editBtn.textContent = "Edit";
        editBtn.style.cssText =
          "border:none;background:none;cursor:pointer;font-size:0.7rem;color:inherit;padding:0 3px";
        editBtn.addEventListener("click", async (ev) => {
          ev.stopPropagation();
          const next = window.prompt(
            node.type === "group" ? "Group label:" : "Note text (Markdown):",
            node.type === "group" ? (node.label ?? "") : (node.text ?? ""),
          );
          if (next === null) return;
          if (node.type === "group") node.label = next;
          else node.text = next;
          renderNodes();
          await postJson({
            intent: "upsertNode",
            boardId: board.id,
            node: {
              id: node.id,
              type: node.type,
              x: node.x,
              y: node.y,
              width: node.width,
              height: node.height,
              zIndex: node.z_index,
              color: node.color,
              text: node.text,
              label: node.label,
            },
          });
          setStatus("Saved");
        });
        actions.appendChild(editBtn);
      }

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.textContent = "×";
      delBtn.setAttribute("aria-label", "Delete node");
      delBtn.style.cssText =
        "border:none;background:none;cursor:pointer;font-size:0.85rem;color:inherit;padding:0 3px";
      delBtn.addEventListener("click", async (ev) => {
        ev.stopPropagation();
        nodes = nodes.filter((n) => n.id !== node.id);
        edges = edges.filter(
          (e) => e.from_node !== node.id && e.to_node !== node.id,
        );
        renderNodes();
        renderEdges();
        await postJson({
          intent: "deleteNode",
          boardId: board.id,
          id: node.id,
        });
        setStatus("Deleted node");
      });
      actions.appendChild(delBtn);
      bar.appendChild(actions);
      card.appendChild(bar);

      // Node content by JSON Canvas 1.0 type
      if (node.type === "text") {
        const body = document.createElement("div");
        body.className = "ref-node-body";
        body.textContent = node.text ?? "";
        card.appendChild(body);
      } else if (node.type === "file" && node.file) {
        const media = document.createElement("div");
        media.className = "ref-node-media";
        const resolved = resolveAssetUrl(node.file, sitePublicOrigin);
        if (isImagePath(node.file)) {
          const img = document.createElement("img");
          img.src = resolved;
          img.alt = node.file;
          img.loading = "lazy";
          media.appendChild(img);
        } else {
          const a = document.createElement("a");
          a.href = resolved;
          a.target = "_blank";
          a.rel = "noopener noreferrer";
          a.textContent = node.file;
          a.style.cssText = "padding:0.75rem;font-size:0.82rem;color:inherit";
          media.appendChild(a);
        }
        card.appendChild(media);
      } else if (node.type === "link" && node.url) {
        const preview = previewsByUrl.get(node.url);
        const linkEl = document.createElement("a");
        linkEl.className = "ref-node-link";
        linkEl.href = node.url;
        linkEl.target = "_blank";
        linkEl.rel = "noopener noreferrer";
        if (preview?.image_url) {
          const img = document.createElement("img");
          img.src = resolveAssetUrl(preview.image_url, sitePublicOrigin);
          img.alt = preview.title;
          img.style.cssText =
            "width:100%;max-height:110px;object-fit:cover;border-radius:4px";
          linkEl.appendChild(img);
        }
        const title = document.createElement("strong");
        title.style.fontSize = "0.84rem";
        title.textContent =
          preview?.title || node.url.replace(/^https?:\/\//, "");
        linkEl.appendChild(title);
        if (preview?.description) {
          const desc = document.createElement("span");
          desc.style.cssText =
            "font-size:0.76rem;color:var(--hui-muted,#6c665f)";
          desc.textContent = preview.description;
          linkEl.appendChild(desc);
        }
        const host = document.createElement("span");
        host.style.cssText =
          "font-size:0.72rem;color:var(--hui-muted,#6c665f);margin-top:auto";
        host.textContent = preview?.site_name || node.url;
        linkEl.appendChild(host);
        card.appendChild(linkEl);
      }

      // Resize handle
      const resize = document.createElement("div");
      resize.className = "ref-resize";
      resize.addEventListener("pointerdown", (ev) => {
        ev.stopPropagation();
        const startX = ev.clientX;
        const startY = ev.clientY;
        const origW = node.width;
        const origH = node.height;
        const onMove = (me: PointerEvent) => {
          node.width = Math.max(
            100,
            Math.round(origW + (me.clientX - startX) / zoom),
          );
          node.height = Math.max(
            60,
            Math.round(origH + (me.clientY - startY) / zoom),
          );
          card.style.width = `${node.width}px`;
          card.style.height = `${node.height}px`;
          renderEdges();
        };
        const onUp = async () => {
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
          await postJson({
            intent: "moveNodes",
            boardId: board.id,
            updates: [
              {
                id: node.id,
                x: node.x,
                y: node.y,
                width: node.width,
                height: node.height,
              },
            ],
          });
          setStatus(`Resized (${node.width}×${node.height})`);
        };
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
      });
      card.appendChild(resize);

      // Drag / select / connect
      card.addEventListener("pointerdown", async (ev) => {
        if ((ev.target as HTMLElement).closest("button, a, .ref-resize"))
          return;
        ev.stopPropagation();

        if (connectMode) {
          if (!connectSourceId) {
            connectSourceId = node.id;
            renderNodes();
            setStatus("Click target node to connect");
          } else if (connectSourceId !== node.id) {
            const fromNode = nodes.find((n) => n.id === connectSourceId);
            const sides = fromNode
              ? autoSides(fromNode, node)
              : { fromSide: "right" as const, toSide: "left" as const };
            const created = (await postJson({
              intent: "upsertEdge",
              boardId: board.id,
              edge: {
                fromNode: connectSourceId,
                toNode: node.id,
                fromSide: sides.fromSide,
                toSide: sides.toSide,
                toEnd: "arrow",
              },
            })) as RefEdgeRow;
            edges.push(created);
            connectSourceId = null;
            connectMode = false;
            if (viewport) delete viewport.dataset.connect;
            connectBtn?.classList.remove("ref-btn-active");
            renderNodes();
            renderEdges();
            setStatus("Connected nodes");
          }
          return;
        }

        selectedId = node.id;
        const startX = ev.clientX;
        const startY = ev.clientY;
        const origX = node.x;
        const origY = node.y;
        let moved = false;

        const onMove = (me: PointerEvent) => {
          const dx = Math.round((me.clientX - startX) / zoom);
          const dy = Math.round((me.clientY - startY) / zoom);
          if (Math.abs(dx) > 2 || Math.abs(dy) > 2) moved = true;
          node.x = origX + dx;
          node.y = origY + dy;
          card.style.left = `${node.x}px`;
          card.style.top = `${node.y}px`;
          renderEdges();
        };
        const onUp = async () => {
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
          renderNodes();
          if (moved) {
            await postJson({
              intent: "moveNodes",
              boardId: board.id,
              updates: [{ id: node.id, x: node.x, y: node.y }],
            });
            setStatus(`Moved (${node.x}, ${node.y})`);
          }
        };
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
      });

      nodesLayer.appendChild(card);
    }
  }

  function fitToContent(): void {
    if (!viewport || nodes.length === 0) {
      panX = 80;
      panY = 80;
      zoom = 1;
      applyTransform();
      return;
    }
    const rect = viewport.getBoundingClientRect();
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const n of nodes) {
      minX = Math.min(minX, n.x);
      minY = Math.min(minY, n.y);
      maxX = Math.max(maxX, n.x + n.width);
      maxY = Math.max(maxY, n.y + n.height);
    }
    const pad = 64;
    const w = Math.max(1, maxX - minX);
    const h = Math.max(1, maxY - minY);
    zoom = Math.min(
      1.1,
      Math.max(
        0.25,
        Math.min((rect.width - pad * 2) / w, (rect.height - pad * 2) / h),
      ),
    );
    panX = Math.round((rect.width - w * zoom) / 2 - minX * zoom);
    panY = Math.round((rect.height - h * zoom) / 2 - minY * zoom);
    applyTransform();
  }

  // Pan on viewport drag
  viewport.addEventListener("pointerdown", (ev) => {
    if (
      ev.target !== viewport &&
      ev.target !== stage &&
      ev.target !== nodesLayer
    ) {
      return;
    }
    selectedId = null;
    renderNodes();
    viewport.dataset.panning = "true";
    const startX = ev.clientX;
    const startY = ev.clientY;
    const origPanX = panX;
    const origPanY = panY;
    const onMove = (me: PointerEvent) => {
      panX = Math.round(origPanX + (me.clientX - startX));
      panY = Math.round(origPanY + (me.clientY - startY));
      applyTransform();
    };
    const onUp = () => {
      delete viewport.dataset.panning;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  });

  // Wheel zoom
  viewport.addEventListener(
    "wheel",
    (ev) => {
      ev.preventDefault();
      const rect = viewport.getBoundingClientRect();
      const mx = ev.clientX - rect.left;
      const my = ev.clientY - rect.top;
      const factor = ev.deltaY < 0 ? 1.1 : 0.9;
      const nextZoom = Math.min(2.5, Math.max(0.2, zoom * factor));
      panX = Math.round(mx - ((mx - panX) * nextZoom) / zoom);
      panY = Math.round(my - ((my - panY) * nextZoom) / zoom);
      zoom = nextZoom;
      applyTransform();
    },
    { passive: false },
  );

  // Drag-and-drop image upload directly onto canvas
  viewport.addEventListener("dragover", (ev) => {
    ev.preventDefault();
  });
  viewport.addEventListener("drop", async (ev) => {
    ev.preventDefault();
    const files = ev.dataTransfer?.files;
    if (!files || files.length === 0) return;
    const pos = clientToWorld(ev.clientX, ev.clientY);
    for (const file of Array.from(files)) {
      if (!file.type.startsWith("image/")) continue;
      setStatus(`Uploading ${file.name}...`);
      const form = new FormData();
      form.set("intent", "uploadImage");
      form.set("boardId", board.id);
      form.set("file", file);
      form.set("x", String(pos.x));
      form.set("y", String(pos.y));
      const res = await fetch(actionBase, { method: "POST", body: form });
      const json = (await res.json()) as {
        ok?: boolean;
        node?: RefNodeRow;
        error?: string;
      };
      if (json.ok && json.node) {
        nodes.push(json.node);
        pos.x += 40;
        pos.y += 40;
        renderNodes();
        setStatus(`Added ${file.name}`);
      } else {
        setStatus(json.error ?? "Upload failed");
      }
    }
  });

  // Toolbar buttons
  for (const btn of document.querySelectorAll<HTMLButtonElement>(
    "[data-ref-add]",
  )) {
    btn.addEventListener("click", async () => {
      const kind = btn.dataset.refAdd;
      const rect = viewport.getBoundingClientRect();
      const center = clientToWorld(
        rect.left + rect.width / 2 - 140,
        rect.top + rect.height / 2 - 90,
      );
      if (kind === "text") {
        const text = window.prompt("Note text (Markdown):", "") ?? "";
        if (!text.trim()) return;
        const created = (await postJson({
          intent: "upsertNode",
          boardId: board.id,
          node: {
            type: "text",
            x: center.x,
            y: center.y,
            width: 280,
            height: 160,
            text,
          },
        })) as RefNodeRow;
        nodes.push(created);
        renderNodes();
        setStatus("Added note");
      } else if (kind === "link") {
        const url = window.prompt("Link URL (https://...):", "https://");
        if (!url || !url.trim().startsWith("http")) return;
        const created = (await postJson({
          intent: "upsertNode",
          boardId: board.id,
          node: {
            type: "link",
            x: center.x,
            y: center.y,
            width: 300,
            height: 140,
            url: url.trim(),
          },
        })) as RefNodeRow;
        nodes.push(created);
        renderNodes();
        setStatus("Added link");
      } else if (kind === "group") {
        const label =
          window.prompt("Group label:", "References") ?? "References";
        const created = (await postJson({
          intent: "upsertNode",
          boardId: board.id,
          node: {
            type: "group",
            x: center.x - 60,
            y: center.y - 40,
            width: 460,
            height: 320,
            label,
          },
        })) as RefNodeRow;
        nodes.push(created);
        renderNodes();
        setStatus("Added group");
      }
    });
  }

  const uploadImgInput = document.querySelector<HTMLInputElement>(
    "[data-ref-upload-image]",
  );
  uploadImgInput?.addEventListener("change", async () => {
    const file = uploadImgInput.files?.[0];
    if (!file) return;
    const rect = viewport.getBoundingClientRect();
    const center = clientToWorld(
      rect.left + rect.width / 2 - 160,
      rect.top + rect.height / 2 - 120,
    );
    setStatus(`Uploading ${file.name}...`);
    const form = new FormData();
    form.set("intent", "uploadImage");
    form.set("boardId", board.id);
    form.set("file", file);
    form.set("x", String(center.x));
    form.set("y", String(center.y));
    const res = await fetch(actionBase, { method: "POST", body: form });
    const json = (await res.json()) as {
      ok?: boolean;
      node?: RefNodeRow;
      error?: string;
    };
    uploadImgInput.value = "";
    if (json.ok && json.node) {
      nodes.push(json.node);
      renderNodes();
      setStatus(`Added ${file.name}`);
    } else {
      setStatus(json.error ?? "Upload failed");
    }
  });

  connectBtn?.addEventListener("click", () => {
    connectMode = !connectMode;
    connectSourceId = null;
    if (connectMode) {
      viewport.dataset.connect = "true";
      connectBtn.classList.add("ref-btn-active");
      setStatus("Connect mode: click source node, then target node");
    } else {
      delete viewport.dataset.connect;
      connectBtn.classList.remove("ref-btn-active");
      setStatus("JSON Canvas 1.0");
    }
    renderNodes();
  });

  for (const btn of document.querySelectorAll<HTMLButtonElement>(
    "[data-ref-zoom]",
  )) {
    btn.addEventListener("click", () => {
      const action = btn.dataset.refZoom;
      if (action === "in") zoom = Math.min(2.5, zoom * 1.2);
      else if (action === "out") zoom = Math.max(0.2, zoom / 1.2);
      else if (action === "fit") {
        fitToContent();
        return;
      }
      applyTransform();
    });
  }

  renderNodes();
  renderEdges();
  fitToContent();
}

initRefCanvas();
