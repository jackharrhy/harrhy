import type { InteractiveBoardHandle } from "@harrhy/canvas/interactive";
import { createToastController } from "@harrhy/ui/interactive";
import type { Handle } from "remix/component";
import {
  addBoardTextOrLink,
  spawnBoardQuickNode,
  uploadBoardFilesBatch,
  uploadSingleBoardImage,
  type RefActionDeps,
} from "./actions.ts";
import { mutateRefJson, parseAsUrl } from "./api.ts";
import {
  RefCanvasStage,
  type RefToastFeedback,
} from "./components/RefCanvasStage.tsx";
import { RefSidebar } from "./components/RefSidebar.tsx";
import { RefEmptyState, RefToast } from "./components/RefToast.tsx";
import { RefToolbar } from "./components/RefToolbar.tsx";
import { refShellStyles } from "./styles.ts";
import type { RefBoardSummary, RefInitialState } from "./types.ts";

export { parseAsUrl, type RefInitialState };

export function RefBoardApp(handle: Handle<RefInitialState>) {
  let boards: RefBoardSummary[] = handle.props.boards.map((b) => ({ ...b }));
  let boardTitle = handle.props.activeBoard?.title ?? "";
  let drawerOpen = false;
  let zoomPercent = 100;
  let connectMode = false;
  let boardHandle: InteractiveBoardHandle | null = null;

  const toastCtrl = createToastController(handle, {
    initial: handle.props.initialNotice ?? null,
    initialDurationMs: 5200,
  });

  const toastApi: RefToastFeedback = {
    loading: (msg) => toastCtrl.loading(msg),
    info: (msg, ms = 2400) => toastCtrl.info(msg, ms),
    error: (msg, ms = 5200) => toastCtrl.error(msg, ms),
    hide: () => toastCtrl.hide(),
  };

  if (typeof window !== "undefined" && handle.props.initialNotice) {
    const cleanUrl = new URL(window.location.href);
    if (cleanUrl.searchParams.has("notice")) {
      cleanUrl.searchParams.delete("notice");
      window.history.replaceState(
        null,
        "",
        cleanUrl.pathname + cleanUrl.search,
      );
    }
  }

  function adjustActiveCount(delta: number): void {
    const activeId = handle.props.activeBoard?.id;
    if (!activeId) return;
    boards = boards.map((b) =>
      b.id === activeId
        ? { ...b, itemCount: Math.max(0, b.itemCount + delta) }
        : b,
    );
    handle.update();
  }

  function actionDeps(): RefActionDeps | null {
    const activeBoard = handle.props.activeBoard;
    if (!activeBoard || !boardHandle) return null;
    return {
      basePath: handle.props.basePath,
      boardId: activeBoard.id,
      board: boardHandle,
      toast: toastApi,
      onAdjustCount: adjustActiveCount,
    };
  }

  async function renameBoard(nextTitle: string): Promise<void> {
    const activeBoard = handle.props.activeBoard;
    if (!activeBoard || !nextTitle || nextTitle === boardTitle) return;
    const prevTitle = boardTitle;
    const applyTitle = (t: string) => {
      boardTitle = t;
      boards = boards.map((b) =>
        b.id === activeBoard.id ? { ...b, title: t } : b,
      );
      handle.update();
    };
    applyTitle(nextTitle);

    const res = await mutateRefJson(handle.props.basePath, {
      intent: "renameBoard",
      id: activeBoard.id,
      title: nextTitle,
    });
    if (!res.ok) {
      applyTitle(prevTitle);
      toastApi.error(res.error ?? "Could not rename board.");
    } else {
      toastApi.info("Board renamed.");
    }
  }

  return () => {
    const { basePath, activeBoard } = handle.props;
    return (
      <div mix={refShellStyles}>
        <RefSidebar
          basePath={basePath}
          boards={boards}
          activeBoardId={activeBoard?.id ?? null}
          open={drawerOpen}
          onCloseDrawer={() => {
            drawerOpen = false;
            handle.update();
          }}
        />

        <section class="ref-main">
          {activeBoard ? (
            <>
              <RefToolbar
                basePath={basePath}
                boardId={activeBoard.id}
                boardTitle={boardTitle}
                zoomPercent={zoomPercent}
                connectMode={connectMode}
                onOpenDrawer={() => {
                  drawerOpen = true;
                  handle.update();
                }}
                onRenameBoard={renameBoard}
                onAddTextOrLink={async (raw) => {
                  const deps = actionDeps();
                  return deps ? addBoardTextOrLink(deps, raw) : false;
                }}
                onUploadFiles={async (files) => {
                  const deps = actionDeps();
                  if (deps) await uploadBoardFilesBatch(deps, files);
                }}
                onAddNote={() => {
                  const deps = actionDeps();
                  if (deps) void spawnBoardQuickNode(deps, "text");
                }}
                onAddGroup={() => {
                  const deps = actionDeps();
                  if (deps) void spawnBoardQuickNode(deps, "group");
                }}
                onToggleConnect={() => boardHandle?.toggleConnectMode()}
                onZoomIn={() => boardHandle?.zoomBy(1.2)}
                onZoomOut={() => boardHandle?.zoomBy(1 / 1.2)}
                onFit={() => boardHandle?.fit()}
              />

              <RefCanvasStage
                basePath={basePath}
                activeBoard={activeBoard}
                toast={toastApi}
                onBoardMounted={(instance) => {
                  boardHandle = instance;
                }}
                onZoomChange={(next) => {
                  if (next !== zoomPercent) {
                    zoomPercent = next;
                    handle.update();
                  }
                }}
                onConnectModeChange={(active) => {
                  if (connectMode !== active) {
                    connectMode = active;
                    handle.update();
                  }
                }}
                onAdjustItemCount={adjustActiveCount}
                onUploadDroppedFile={(file, pos) =>
                  uploadSingleBoardImage(
                    {
                      basePath,
                      boardId: activeBoard.id,
                      toast: toastApi,
                      onAdjustCount: adjustActiveCount,
                    },
                    file,
                    pos,
                    false,
                  )
                }
                onPasteText={async (text) => {
                  const deps = actionDeps();
                  if (deps) await addBoardTextOrLink(deps, text);
                }}
              />

              <RefToast
                toast={toastCtrl.current}
                onDismiss={() => toastCtrl.hide()}
              />
            </>
          ) : (
            <RefEmptyState
              onOpenDrawer={() => {
                drawerOpen = true;
                handle.update();
              }}
            />
          )}
        </section>
      </div>
    );
  };
}
