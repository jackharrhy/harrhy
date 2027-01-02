import { boardRootStyles } from "@harrhy/canvas/canvas";
import {
  mountInteractiveBoard,
  type InteractiveBoardHandle,
} from "@harrhy/canvas/interactive";
import type {
  BoardLinkPreview,
  JsonCanvasNode,
} from "@harrhy/canvas/json-canvas";
import { ref, type Handle } from "remix/component";
import { mutateRefJson } from "../api.ts";
import type { RefActiveBoardState } from "../types.ts";

export interface RefToastFeedback {
  loading(message: string): void;
  info(message: string, durationMs?: number): void;
  error(message: string, durationMs?: number): void;
  hide(): void;
}

export function RefCanvasStage(
  handle: Handle<{
    basePath: string;
    activeBoard: RefActiveBoardState;
    toast: RefToastFeedback;
    onBoardMounted: (instance: InteractiveBoardHandle | null) => void;
    onZoomChange: (zoomPercent: number) => void;
    onConnectModeChange: (active: boolean) => void;
    onAdjustItemCount: (delta: number) => void;
    onUploadDroppedFile: (
      file: File,
      pos: { x: number; y: number },
    ) => Promise<JsonCanvasNode | null>;
    onPasteText: (text: string) => Promise<void>;
  }>,
) {
  function mountSurface(rootEl: HTMLElement, signal: AbortSignal): void {
    const {
      basePath,
      activeBoard,
      toast,
      onBoardMounted,
      onZoomChange,
      onConnectModeChange,
      onAdjustItemCount,
      onUploadDroppedFile,
      onPasteText,
    } = handle.props;

    const overviewUrl = `/asset/site/jack/ref/${encodeURIComponent(activeBoard.id)}/overview-v2.webp`;
    const instance = mountInteractiveBoard(rootEl, {
      canvas: activeBoard.canvas,
      linkPreviews: activeBoard.linkPreviews,
      wheelMode: () => "pan",
      syncUrlState: true,
      overviewUrl,
      async onSaveOverview(blob) {
        const form = new FormData();
        form.set("intent", "uploadOverview");
        form.set("boardId", activeBoard.id);
        form.set(
          "file",
          new File([blob], "overview-v2.webp", { type: "image/webp" }),
        );
        await fetch(basePath, {
          method: "POST",
          body: form,
          credentials: "same-origin",
        });
      },
      signal,
      onZoomChange(scale) {
        onZoomChange(Math.round(scale * 100));
      },
      onConnectModeChange(active) {
        onConnectModeChange(active);
      },
      onError: (msg) => toast.error(msg),
      async onMoveNodes(moves) {
        const res = await mutateRefJson(basePath, {
          intent: "moveNodes",
          boardId: activeBoard.id,
          moves,
        });
        if (!res.ok && res.error) toast.error(res.error);
      },
      async onUpsertNode(node, opts) {
        const unfurl = opts?.unfurl ?? node.type === "link";
        const res = await mutateRefJson(basePath, {
          intent: "upsertNode",
          boardId: activeBoard.id,
          node,
          unfurl,
        });
        if (!res.ok) {
          if (res.error) toast.error(res.error);
          return;
        }
        if (
          node.type === "link" &&
          res.linkPreview &&
          typeof res.linkPreview === "object"
        ) {
          instance.setLinkPreview(
            node.url,
            res.linkPreview as BoardLinkPreview,
            { autoSize: unfurl },
          );
        }
      },
      async onRefreshLinkPreview(node) {
        toast.loading("Refreshing link preview…");
        const res = await mutateRefJson(basePath, {
          intent: "refreshLinkPreview",
          boardId: activeBoard.id,
          url: node.url,
        });
        if (
          !res.ok ||
          !res.linkPreview ||
          typeof res.linkPreview !== "object"
        ) {
          toast.error(res.error ?? "Could not refresh link preview.");
          return null;
        }
        toast.info("Preview updated.");
        return res.linkPreview as BoardLinkPreview;
      },
      async onDeleteNode(nodeId) {
        onAdjustItemCount(-1);
        const res = await mutateRefJson(basePath, {
          intent: "deleteNode",
          boardId: activeBoard.id,
          nodeId,
        });
        if (!res.ok) {
          onAdjustItemCount(1);
          if (res.error) toast.error(res.error);
        }
      },
      async onUpsertEdge(edge) {
        const res = await mutateRefJson(basePath, {
          intent: "upsertEdge",
          boardId: activeBoard.id,
          edge,
        });
        if (!res.ok && res.error) toast.error(res.error);
      },
      async onDeleteEdge(edgeId) {
        const res = await mutateRefJson(basePath, {
          intent: "deleteEdge",
          boardId: activeBoard.id,
          edgeId,
        });
        if (!res.ok && res.error) toast.error(res.error);
      },
      async onUploadFile(file, pos) {
        toast.loading(`Uploading ${file.name}…`);
        const node = await onUploadDroppedFile(file, pos);
        if (node) toast.hide();
        return node;
      },
      async onPasteText(text) {
        await onPasteText(text);
      },
    });

    onBoardMounted(instance);
    signal.addEventListener(
      "abort",
      () => {
        onBoardMounted(null);
        instance.destroy();
      },
      { once: true },
    );
  }

  return () => {
    const { activeBoard } = handle.props;
    if (typeof document === "undefined") {
      // Keep SSR stage empty so mobile browsers don't preload every full-res image
      // before the interactive viewport fits & mounts the compressed overview texture.
      return (
        <div
          data-board-root
          data-board-id={activeBoard.id}
          data-readonly="0"
          mix={boardRootStyles}
        />
      );
    }
    return (
      <div
        key={activeBoard.id}
        data-board-root
        data-board-id={activeBoard.id}
        data-readonly="0"
        mix={[
          boardRootStyles,
          ref((el, signal) => {
            mountSurface(el as HTMLElement, signal);
          }),
        ]}
      />
    );
  };
}
