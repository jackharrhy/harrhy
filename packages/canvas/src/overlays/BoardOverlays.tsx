import { on, type Handle } from "remix/component";
import type {
  BoardLinkPreview,
  JsonCanvasEdge,
  JsonCanvasLinkNode,
  JsonCanvasNode,
} from "../json-canvas.ts";
import { EdgeInspector } from "./EdgeInspector.tsx";
import { LinkNodeInspector } from "./LinkNodeInspector.tsx";
import {
  FileNodeInspector,
  GroupNodeInspector,
  TextNodeInspector,
} from "./NodeInspectors.tsx";

export interface BoardOverlaysProps {
  connectMode: boolean;
  connectHasSource: boolean;
  onCancelConnect: () => void;
  inspectorOpen: boolean;
  selectedNode: JsonCanvasNode | null;
  selectedPreview: BoardLinkPreview | undefined;
  selectedLoading: boolean;
  selectedEdge: JsonCanvasEdge | null;
  focusToken: number;
  autoExpandEmbed: boolean;
  canRefreshPreview: boolean;
  onCloseInspector: () => void;
  onUpdateNode: (next: JsonCanvasNode, commit: boolean) => void;
  onChangeLinkUrl: (nodeId: string, nextUrl: string) => void;
  onRefreshPreview?: (node: JsonCanvasLinkNode) => Promise<void>;
  onDeleteNode: (nodeId: string) => void;
  onUpdateEdge: (next: JsonCanvasEdge, commit: boolean) => void;
  onDeleteEdge: (edgeId: string) => void;
  onValidationError?: (message: string) => void;
}

export function BoardOverlays(handle: Handle<BoardOverlaysProps>) {
  return () => {
    const p = handle.props;
    const showInspector =
      p.inspectorOpen && Boolean(p.selectedNode || p.selectedEdge);
    const kindLabel = p.selectedEdge
      ? "Connection"
      : p.selectedNode?.type === "file"
        ? "Image"
        : p.selectedNode?.type === "link"
          ? "Link"
          : p.selectedNode?.type === "group"
            ? "Group"
            : "Note";

    return (
      <>
        <div
          class="hb-connect-banner"
          data-board-connect-banner
          hidden={!p.connectMode}
        >
          <span data-board-connect-text>
            {p.connectHasSource
              ? "Click target item to connect"
              : "Connect mode: click first item"}
          </span>
          <button
            type="button"
            class="hb-connect-cancel"
            data-board-connect-cancel
            mix={on("click", p.onCancelConnect)}
          >
            Cancel
          </button>
        </div>

        <div class="hb-dropzone" data-board-dropzone aria-hidden="true">
          <span>Drop images to add to board</span>
        </div>

        <aside
          class="hb-inspector"
          data-board-inspector
          hidden={!showInspector}
        >
          <div class="hb-inspector-head">
            <span data-board-inspector-kind>{kindLabel}</span>
            <button
              type="button"
              class="hb-inspector-close"
              data-board-inspector-close
              aria-label="Close inspector"
              mix={on("click", p.onCloseInspector)}
            >
              ×
            </button>
          </div>
          <div class="hb-inspector-body" data-board-inspector-body>
            {showInspector && p.selectedEdge ? (
              <EdgeInspector
                key={p.selectedEdge.id}
                edge={p.selectedEdge}
                onUpdate={p.onUpdateEdge}
                onDelete={p.onDeleteEdge}
              />
            ) : showInspector && p.selectedNode ? (
              p.selectedNode.type === "file" ? (
                <FileNodeInspector
                  key={p.selectedNode.id}
                  node={p.selectedNode}
                  onDelete={p.onDeleteNode}
                />
              ) : p.selectedNode.type === "link" ? (
                <LinkNodeInspector
                  key={p.selectedNode.id}
                  node={p.selectedNode}
                  preview={p.selectedPreview}
                  loading={p.selectedLoading}
                  autoExpandEmbed={p.autoExpandEmbed}
                  canRefresh={p.canRefreshPreview}
                  onRefresh={p.onRefreshPreview}
                  onChangeUrl={(nextUrl) =>
                    p.onChangeLinkUrl(p.selectedNode!.id, nextUrl)
                  }
                  onDelete={p.onDeleteNode}
                  onValidationError={p.onValidationError}
                />
              ) : p.selectedNode.type === "text" ? (
                <TextNodeInspector
                  key={p.selectedNode.id}
                  node={p.selectedNode}
                  focusToken={p.focusToken}
                  onUpdate={p.onUpdateNode}
                  onDelete={p.onDeleteNode}
                />
              ) : (
                <GroupNodeInspector
                  key={p.selectedNode.id}
                  node={p.selectedNode}
                  focusToken={p.focusToken}
                  onUpdate={p.onUpdateNode}
                  onDelete={p.onDeleteNode}
                />
              )
            ) : null}
          </div>
        </aside>
      </>
    );
  };
}
