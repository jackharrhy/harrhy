import type {
  BoardLinkPreview,
  JsonCanvasDocument,
} from "@harrhy/canvas/json-canvas";

export interface RefBoardSummary {
  id: string;
  title: string;
  itemCount: number;
}

export interface RefActiveBoardState {
  id: string;
  title: string;
  canvas: JsonCanvasDocument;
  linkPreviews: Record<string, BoardLinkPreview>;
}

export interface RefToastState {
  kind: "info" | "error" | "loading";
  message: string;
}

export interface RefInitialState {
  basePath: string;
  boards: RefBoardSummary[];
  activeBoard: RefActiveBoardState | null;
  initialNotice?: {
    kind: "info" | "error";
    message: string;
  };
}
