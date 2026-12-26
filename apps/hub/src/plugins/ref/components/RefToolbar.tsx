import { on, ref, type Handle } from "remix/component";
import { refToolbarStyles } from "../toolbar-styles.ts";
import { RefBoardTitle } from "./RefBoardTitle.tsx";
import { RefMenu } from "./RefMenu.tsx";

export function RefToolbar(
  handle: Handle<{
    basePath: string;
    boardId: string;
    boardTitle: string;
    zoomPercent: number;
    connectMode: boolean;
    onOpenDrawer: () => void;
    onRenameBoard: (nextTitle: string) => Promise<void> | void;
    onAddTextOrLink: (raw: string) => Promise<boolean>;
    onUploadFiles: (files: File[]) => Promise<void>;
    onAddNote: () => void;
    onAddGroup: () => void;
    onToggleConnect: () => void;
    onZoomIn: () => void;
    onZoomOut: () => void;
    onFit: () => void;
  }>,
) {
  let addDraft = "";
  let isAdding = false;
  let renameSignal = 0;
  let uploadInputEl: HTMLInputElement | null = null;

  async function handleSubmitAdd(): Promise<void> {
    const value = addDraft;
    if (!value.trim() || isAdding) return;
    addDraft = "";
    isAdding = true;
    handle.update();
    try {
      const ok = await handle.props.onAddTextOrLink(value);
      if (!ok && !addDraft) {
        addDraft = value;
      }
    } finally {
      isAdding = false;
      if (!handle.signal.aborted) handle.update();
    }
  }

  return () => {
    const p = handle.props;
    return (
      <header class="ref-toolbar" mix={refToolbarStyles}>
        <div class="ref-toolbar-group ref-toolbar-title-group">
          <button
            type="button"
            class="ref-btn ref-mobile-only"
            aria-label="Open boards list"
            mix={on("click", p.onOpenDrawer)}
          >
            ☰ Boards
          </button>

          <RefBoardTitle
            title={p.boardTitle}
            renameSignal={renameSignal}
            onRename={p.onRenameBoard}
          />

          <div class="ref-toolbar-group ref-add-tools">
            <form
              class="ref-add-form"
              mix={on("submit", (event) => {
                event.preventDefault();
                void handleSubmitAdd();
              })}
            >
              <button
                type="button"
                class="ref-btn"
                title="Upload image"
                aria-label="Upload image"
                mix={on("click", () => uploadInputEl?.click())}
              >
                + Img
              </button>
              <input
                type="text"
                class="ref-add-input"
                placeholder="Paste link or note…"
                autoComplete="off"
                value={addDraft}
                mix={on("input", (event) => {
                  addDraft = (event.currentTarget as HTMLInputElement).value;
                  handle.update();
                })}
              />
              <button
                type="submit"
                class="ref-btn ref-btn-primary"
                disabled={isAdding}
              >
                {isAdding ? "Adding…" : "Add"}
              </button>
            </form>
          </div>

          <input
            type="file"
            accept="image/*"
            multiple
            class="ref-hidden-input"
            mix={[
              ref((el) => {
                uploadInputEl = el as HTMLInputElement;
              }),
              on("change", async (event) => {
                const input = event.currentTarget as HTMLInputElement;
                const files = Array.from(input.files ?? []);
                input.value = "";
                if (files.length > 0) {
                  await p.onUploadFiles(files);
                }
              }),
            ]}
          />
        </div>

        <div class="ref-toolbar-group">
          <button
            type="button"
            class="ref-btn ref-desktop-only"
            aria-label="Zoom out"
            mix={on("click", p.onZoomOut)}
          >
            −
          </button>
          <span class="ref-zoom-label ref-desktop-only">
            {`${p.zoomPercent}%`}
          </span>
          <button
            type="button"
            class="ref-btn ref-desktop-only"
            aria-label="Zoom in"
            mix={on("click", p.onZoomIn)}
          >
            +
          </button>
          <button type="button" class="ref-btn" mix={on("click", p.onFit)}>
            Fit
          </button>

          <RefMenu
            basePath={p.basePath}
            boardId={p.boardId}
            boardTitle={p.boardTitle}
            connectMode={p.connectMode}
            onAddNote={p.onAddNote}
            onAddGroup={p.onAddGroup}
            onToggleConnect={p.onToggleConnect}
            onRequestRename={() => {
              renameSignal += 1;
              handle.update();
            }}
          />
        </div>
      </header>
    );
  };
}
