import {
  mountInteractiveBoard,
  type InteractiveBoardHandle,
} from "@harrhy/canvas/interactive";
import type {
  BoardLinkPreview,
  JsonCanvasDocument,
  JsonCanvasNode,
} from "@harrhy/canvas/json-canvas";

interface RefBootPayload {
  boardId: string;
  postUrl: string;
  canvas: JsonCanvasDocument;
  linkPreviews: Record<string, BoardLinkPreview>;
}

function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function parseAsUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;
  const candidate = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : /^[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/.*)?$/i.test(trimmed)
      ? `https://${trimmed}`
      : null;
  if (!candidate) return null;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    if (!parsed.hostname.includes(".")) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

async function postJson(
  url: string,
  payload: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(payload),
  });
  return (await res.json().catch(() => ({ ok: false }))) as Record<
    string,
    unknown
  >;
}

function bootRefBoard(): void {
  const shell = document.querySelector<HTMLElement>("[data-ref-shell]");
  if (shell) {
    const setDrawer = (open: boolean) => {
      shell.dataset.drawerOpen = open ? "1" : "0";
    };
    for (const btn of shell.querySelectorAll("[data-ref-drawer-open]")) {
      btn.addEventListener("click", () => setDrawer(true));
    }
    shell
      .querySelector("[data-ref-drawer-close]")
      ?.addEventListener("click", () => setDrawer(false));
    shell
      .querySelector("[data-ref-drawer-backdrop]")
      ?.addEventListener("click", () => setDrawer(false));
    window.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && shell.dataset.drawerOpen === "1") {
        setDrawer(false);
      }
    });
  }

  const dataEl = document.getElementById("ref-board-data");
  const root = document.querySelector<HTMLElement>("[data-board-root]");
  if (!dataEl || !root) return;

  const boot = JSON.parse(dataEl.textContent || "{}") as RefBootPayload;
  if (!boot.boardId || !boot.postUrl) return;

  const zoomLabel = document.querySelector<HTMLElement>("[data-ref-zoom]");
  const connectBtns = Array.from(
    document.querySelectorAll<HTMLButtonElement>("[data-ref-connect]"),
  );
  const uploadInput = document.querySelector<HTMLInputElement>(
    "[data-ref-upload-input]",
  );
  const importCanvasInput = document.querySelector<HTMLInputElement>(
    "[data-ref-import-canvas-input]",
  );
  const addForm = document.querySelector<HTMLFormElement>(
    "[data-ref-add-form]",
  );
  const addInput = document.querySelector<HTMLInputElement>(
    "[data-ref-add-input]",
  );
  const addSubmit = document.querySelector<HTMLButtonElement>(
    "[data-ref-add-submit]",
  );

  async function uploadFile(
    file: File,
    pos: { x: number; y: number },
  ): Promise<JsonCanvasNode | null> {
    const form = new FormData();
    form.set("intent", "uploadImage");
    form.set("boardId", boot.boardId);
    form.set("file", file);
    form.set("x", String(pos.x));
    form.set("y", String(pos.y));
    form.set("width", "320");
    form.set("height", "240");
    const res = await fetch(boot.postUrl, {
      method: "POST",
      headers: { Accept: "application/json" },
      body: form,
    });
    const out = (await res.json().catch(() => ({ ok: false }))) as {
      ok?: boolean;
      node?: JsonCanvasNode;
    };
    return out.ok && out.node ? out.node : null;
  }

  const board: InteractiveBoardHandle = mountInteractiveBoard(root, {
    canvas: boot.canvas,
    linkPreviews: boot.linkPreviews,
    wheelMode: () => "pan",
    onZoomChange(scale) {
      if (zoomLabel) zoomLabel.textContent = `${Math.round(scale * 100)}%`;
    },
    onConnectModeChange(active) {
      for (const btn of connectBtns) {
        btn.dataset.active = active ? "1" : "0";
        btn.textContent = active ? "Connecting..." : "Connect";
      }
    },
    async onMoveNodes(moves) {
      await postJson(boot.postUrl, {
        intent: "moveNodes",
        boardId: boot.boardId,
        moves,
      });
    },
    async onUpsertNode(node) {
      const res = await postJson(boot.postUrl, {
        intent: "upsertNode",
        boardId: boot.boardId,
        node,
      });
      if (
        node.type === "link" &&
        res.ok &&
        res.linkPreview &&
        typeof res.linkPreview === "object"
      ) {
        board.setLinkPreview(node.url, res.linkPreview as BoardLinkPreview);
      }
    },
    async onDeleteNode(nodeId) {
      await postJson(boot.postUrl, {
        intent: "deleteNode",
        boardId: boot.boardId,
        nodeId,
      });
    },
    async onUpsertEdge(edge) {
      await postJson(boot.postUrl, {
        intent: "upsertEdge",
        boardId: boot.boardId,
        edge,
      });
    },
    async onDeleteEdge(edgeId) {
      await postJson(boot.postUrl, {
        intent: "deleteEdge",
        boardId: boot.boardId,
        edgeId,
      });
    },
    onUploadFile: uploadFile,
  });

  async function addFromText(raw: string): Promise<void> {
    const trimmed = raw.trim();
    if (!trimmed) return;
    const pos = board.centerWorldPoint();
    const url = parseAsUrl(trimmed);
    if (url) {
      const node: JsonCanvasNode = {
        id: uid("n"),
        type: "link",
        x: Math.round(pos.x - 150),
        y: Math.round(pos.y - 90),
        width: 300,
        height: 180,
        url,
      };
      board.addNode(node, false);
      const res = await postJson(boot.postUrl, {
        intent: "upsertNode",
        boardId: boot.boardId,
        node,
      });
      if (res.ok && res.linkPreview && typeof res.linkPreview === "object") {
        board.setLinkPreview(node.url, res.linkPreview as BoardLinkPreview);
      }
      return;
    }

    const lines = trimmed.split("\n").length;
    const height = Math.min(360, Math.max(120, 64 + lines * 24));
    const node: JsonCanvasNode = {
      id: uid("n"),
      type: "text",
      x: Math.round(pos.x - 140),
      y: Math.round(pos.y - height / 2),
      width: 280,
      height,
      text: trimmed,
    };
    board.addNode(node, false);
    await postJson(boot.postUrl, {
      intent: "upsertNode",
      boardId: boot.boardId,
      node,
    });
  }

  async function uploadFiles(files: File[]): Promise<void> {
    const images = files.filter((f) => f.type.startsWith("image/"));
    if (!images.length) return;
    const center = board.centerWorldPoint();
    for (let i = 0; i < images.length; i++) {
      const created = await uploadFile(images[i]!, {
        x: Math.round(center.x - 160 + i * 28),
        y: Math.round(center.y - 120 + i * 28),
      });
      if (created) board.addNode(created, false);
    }
  }

  addForm?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const value = addInput?.value ?? "";
    if (!value.trim()) return;
    if (addInput) addInput.value = "";
    if (addSubmit) addSubmit.disabled = true;
    try {
      await addFromText(value);
    } finally {
      if (addSubmit) addSubmit.disabled = false;
    }
  });

  // Global Cmd/Ctrl+V paste anywhere on the canvas
  window.addEventListener("paste", (event) => {
    const active = document.activeElement;
    if (
      active instanceof HTMLElement &&
      (active.tagName === "INPUT" ||
        active.tagName === "TEXTAREA" ||
        active.isContentEditable)
    ) {
      return;
    }
    const cd = event.clipboardData;
    if (!cd) return;
    const imageFiles = Array.from(cd.files).filter((f) =>
      f.type.startsWith("image/"),
    );
    if (imageFiles.length > 0) {
      event.preventDefault();
      void uploadFiles(imageFiles);
      return;
    }
    const text = cd.getData("text/plain").trim();
    if (text) {
      event.preventDefault();
      void addFromText(text);
    }
  });

  for (const btn of document.querySelectorAll("[data-ref-add-group]")) {
    btn.addEventListener("click", () => {
      const pos = board.centerWorldPoint();
      const node: JsonCanvasNode = {
        id: uid("n"),
        type: "group",
        x: Math.round(pos.x - 220),
        y: Math.round(pos.y - 160),
        width: 440,
        height: 320,
        label: "Group",
      };
      board.addNode(node, true);
      void postJson(boot.postUrl, {
        intent: "upsertNode",
        boardId: boot.boardId,
        node,
      });
      const details = btn.closest("details");
      if (details) details.open = false;
    });
  }

  document
    .querySelector("[data-ref-add-image]")
    ?.addEventListener("click", () => uploadInput?.click());

  uploadInput?.addEventListener("change", async () => {
    const files = Array.from(uploadInput.files ?? []);
    uploadInput.value = "";
    if (!files.length) return;
    await uploadFiles(files);
  });

  for (const btn of connectBtns) {
    btn.addEventListener("click", () => {
      board.toggleConnectMode();
      const details = btn.closest("details");
      if (details) details.open = false;
    });
  }
  document
    .querySelector("[data-ref-zoom-in]")
    ?.addEventListener("click", () => board.zoomBy(1.2));
  document
    .querySelector("[data-ref-zoom-out]")
    ?.addEventListener("click", () => board.zoomBy(1 / 1.2));
  document
    .querySelector("[data-ref-fit]")
    ?.addEventListener("click", () => board.fit());

  document
    .querySelector("[data-ref-import-canvas-btn]")
    ?.addEventListener("click", () => importCanvasInput?.click());
  importCanvasInput?.addEventListener("change", () => {
    importCanvasInput.form?.submit();
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bootRefBoard, { once: true });
} else {
  bootRefBoard();
}
