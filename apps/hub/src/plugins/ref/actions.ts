import type { InteractiveBoardHandle } from "@harrhy/canvas/interactive";
import type {
  BoardLinkPreview,
  JsonCanvasNode,
} from "@harrhy/canvas/json-canvas";
import { uid } from "@harrhy/orbit/std";
import { mutateRefJson, parseAsUrl, uploadRefImage } from "./api.ts";
import type { RefToastFeedback } from "./components/RefCanvasStage.tsx";

export interface RefActionDeps {
  basePath: string;
  boardId: string;
  board: InteractiveBoardHandle;
  toast: RefToastFeedback;
  onAdjustCount: (delta: number) => void;
}

export async function uploadSingleBoardImage(
  deps: Pick<RefActionDeps, "basePath" | "boardId" | "toast" | "onAdjustCount">,
  file: File,
  pos: { x: number; y: number },
  centered = false,
): Promise<JsonCanvasNode | null> {
  const res = await uploadRefImage({
    basePath: deps.basePath,
    boardId: deps.boardId,
    file,
    pos,
    centered,
  });
  if (!res.ok) {
    deps.toast.error(res.error);
    return null;
  }
  deps.onAdjustCount(1);
  return res.node;
}

export async function uploadBoardFilesBatch(
  deps: RefActionDeps,
  files: File[],
): Promise<void> {
  if (!files.length) return;
  const images = files.filter((f) => f.type.startsWith("image/"));
  if (!images.length) {
    deps.toast.error(
      "Please select image files (PNG, JPEG, WebP, GIF, AVIF, SVG).",
    );
    return;
  }
  deps.toast.loading(
    images.length === 1
      ? `Uploading ${images[0]!.name}…`
      : `Uploading ${images.length} images…`,
  );
  const center = deps.board.centerWorldPoint();
  let count = 0;
  for (let i = 0; i < images.length; i++) {
    const pos = deps.board.findOpenPosition(360, 260, center);
    const created = await uploadSingleBoardImage(
      deps,
      images[i]!,
      { x: pos.x + 180, y: pos.y + 130 },
      true,
    );
    if (created) {
      count += 1;
      deps.board.addNode(created, images.length === 1);
    }
  }
  if (count === images.length) {
    deps.toast.info(count === 1 ? "Image added." : `Added ${count} images.`);
  }
}

export async function addBoardTextOrLink(
  deps: RefActionDeps,
  raw: string,
): Promise<boolean> {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  const center = deps.board.centerWorldPoint();
  const url = parseAsUrl(trimmed);

  if (url) {
    const spot = deps.board.findOpenPosition(300, 180, center);
    const node: JsonCanvasNode = {
      id: uid("n"),
      type: "link",
      x: spot.x,
      y: spot.y,
      width: 300,
      height: 180,
      url,
    };
    deps.board.addNode(node, {
      select: false,
      autoSize: true,
      loading: true,
    });
    deps.onAdjustCount(1);
    deps.toast.loading("Unfurling link preview…");

    const res = await mutateRefJson(deps.basePath, {
      intent: "upsertNode",
      boardId: deps.boardId,
      node,
      unfurl: true,
    });
    deps.board.setNodeLoading(node.id, false);
    if (!res.ok) {
      deps.toast.error(res.error ?? "Failed to save link.");
      return false;
    }
    if (res.linkPreview && typeof res.linkPreview === "object") {
      deps.board.setLinkPreview(node.url, res.linkPreview as BoardLinkPreview, {
        autoSize: true,
      });
    }
    deps.toast.hide();
    return true;
  }

  const lines = trimmed.split("\n").length;
  const height = Math.min(360, Math.max(120, 64 + lines * 24));
  const textSpot = deps.board.findOpenPosition(280, height, center);
  const node: JsonCanvasNode = {
    id: uid("n"),
    type: "text",
    x: textSpot.x,
    y: textSpot.y,
    width: 280,
    height,
    text: trimmed,
  };
  deps.board.addNode(node, { select: false });
  deps.onAdjustCount(1);
  const res = await mutateRefJson(deps.basePath, {
    intent: "upsertNode",
    boardId: deps.boardId,
    node,
    unfurl: false,
  });
  if (!res.ok) {
    deps.toast.error(res.error ?? "Failed to save note.");
    return false;
  }
  return true;
}

export async function spawnBoardQuickNode(
  deps: RefActionDeps,
  kind: "text" | "group",
): Promise<void> {
  const center = deps.board.centerWorldPoint();
  const node: JsonCanvasNode =
    kind === "text"
      ? (() => {
          const spot = deps.board.findOpenPosition(280, 160, center);
          return {
            id: uid("n"),
            type: "text" as const,
            x: spot.x,
            y: spot.y,
            width: 280,
            height: 160,
            text: "",
          };
        })()
      : {
          id: uid("n"),
          type: "group",
          x: Math.round(center.x - 220),
          y: Math.round(center.y - 160),
          width: 440,
          height: 320,
          label: "Group",
        };
  deps.board.addNode(node, { select: true, focusEditor: true });
  deps.onAdjustCount(1);
  const res = await mutateRefJson(deps.basePath, {
    intent: "upsertNode",
    boardId: deps.boardId,
    node,
    unfurl: false,
  });
  if (!res.ok && res.error) deps.toast.error(res.error);
}
