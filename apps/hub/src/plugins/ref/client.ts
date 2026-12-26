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
  const connectBtn =
    document.querySelector<HTMLButtonElement>("[data-ref-connect]");
  const uploadInput = document.querySelector<HTMLInputElement>(
    "[data-ref-upload-input]",
  );
  const importCanvasInput = document.querySelector<HTMLInputElement>(
    "[data-ref-import-canvas-input]",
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
      if (connectBtn) {
        connectBtn.dataset.active = active ? "1" : "0";
        connectBtn.textContent = active ? "Connecting..." : "Connect";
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

  document
    .querySelector("[data-ref-add-text]")
    ?.addEventListener("click", () => {
      const text = window.prompt("Note text:", "");
      if (text === null) return;
      const pos = board.centerWorldPoint();
      const node: JsonCanvasNode = {
        id: uid("n"),
        type: "text",
        x: Math.round(pos.x - 140),
        y: Math.round(pos.y - 80),
        width: 280,
        height: 160,
        text: text || "New note",
      };
      board.addNode(node, true);
      void postJson(boot.postUrl, {
        intent: "upsertNode",
        boardId: boot.boardId,
        node,
      });
    });

  document
    .querySelector("[data-ref-add-link]")
    ?.addEventListener("click", () => {
      const raw = window.prompt("Link URL:", "https://");
      if (!raw || !raw.trim() || raw.trim() === "https://") return;
      const pos = board.centerWorldPoint();
      const node: JsonCanvasNode = {
        id: uid("n"),
        type: "link",
        x: Math.round(pos.x - 150),
        y: Math.round(pos.y - 90),
        width: 300,
        height: 180,
        url: raw.trim(),
      };
      board.addNode(node, false);
      void postJson(boot.postUrl, {
        intent: "upsertNode",
        boardId: boot.boardId,
        node,
      }).then((res) => {
        if (res.ok && res.linkPreview && typeof res.linkPreview === "object") {
          board.setLinkPreview(node.url, res.linkPreview as BoardLinkPreview);
        }
      });
    });

  document
    .querySelector("[data-ref-add-group]")
    ?.addEventListener("click", () => {
      const label = window.prompt("Group label:", "Group");
      if (label === null) return;
      const pos = board.centerWorldPoint();
      const node: JsonCanvasNode = {
        id: uid("n"),
        type: "group",
        x: Math.round(pos.x - 220),
        y: Math.round(pos.y - 160),
        width: 440,
        height: 320,
        label: label.trim() || undefined,
      };
      board.addNode(node, true);
      void postJson(boot.postUrl, {
        intent: "upsertNode",
        boardId: boot.boardId,
        node,
      });
    });

  document
    .querySelector("[data-ref-add-image]")
    ?.addEventListener("click", () => uploadInput?.click());

  uploadInput?.addEventListener("change", async () => {
    const file = uploadInput.files?.[0];
    uploadInput.value = "";
    if (!file) return;
    const pos = board.centerWorldPoint();
    const created = await uploadFile(file, {
      x: Math.round(pos.x - 160),
      y: Math.round(pos.y - 120),
    });
    if (created) board.addNode(created, true);
  });

  connectBtn?.addEventListener("click", () => board.toggleConnectMode());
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
