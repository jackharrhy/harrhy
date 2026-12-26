import {
  dismissOnOutsideOrEscape,
  InlineConfirmDelete,
} from "@harrhy/ui/interactive";
import { on, ref, type Handle } from "remix/component";
import { refMenuStyles } from "../toolbar-styles.ts";

export function RefMenu(
  handle: Handle<{
    basePath: string;
    boardId: string;
    boardTitle: string;
    connectMode: boolean;
    onAddNote: () => void;
    onAddGroup: () => void;
    onToggleConnect: () => void;
    onRequestRename: () => void;
  }>,
) {
  let menuOpen = false;
  let importCanvasInputEl: HTMLInputElement | null = null;

  function close(): void {
    if (menuOpen) {
      menuOpen = false;
      handle.update();
    }
  }

  return () => {
    const p = handle.props;
    return (
      <>
        <form
          method="post"
          action={p.basePath}
          encType="multipart/form-data"
          class="ref-hidden-input"
          data-rmx-document
        >
          <input type="hidden" name="intent" value="importCanvasFile" />
          <input
            type="file"
            name="file"
            accept=".canvas,.json,application/json"
            mix={[
              ref((el) => {
                importCanvasInputEl = el as HTMLInputElement;
              }),
              on("change", (event) => {
                (event.currentTarget as HTMLInputElement).form?.submit();
              }),
            ]}
          />
        </form>

        <div
          class="ref-menu"
          mix={[
            refMenuStyles,
            dismissOnOutsideOrEscape({
              isOpen: () => menuOpen,
              outsideEvent: "pointerdown",
              onDismiss: close,
            }),
          ]}
        >
          <button
            type="button"
            class="ref-btn"
            aria-label="Board menu"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            data-active={menuOpen ? "1" : undefined}
            mix={on("click", () => {
              menuOpen = !menuOpen;
              handle.update();
            })}
          >
            ···
          </button>

          {menuOpen ? (
            <div class="ref-menu-panel" role="menu">
              <button
                type="button"
                role="menuitem"
                class="ref-menu-item"
                mix={on("click", () => {
                  close();
                  p.onAddNote();
                })}
              >
                + Add note
              </button>
              <button
                type="button"
                role="menuitem"
                class="ref-menu-item"
                mix={on("click", () => {
                  close();
                  p.onAddGroup();
                })}
              >
                + Add group
              </button>
              <button
                type="button"
                role="menuitem"
                class="ref-menu-item"
                data-active={p.connectMode ? "1" : "0"}
                mix={on("click", () => {
                  p.onToggleConnect();
                  close();
                })}
              >
                {p.connectMode ? "Exit connect mode" : "Connect items"}
              </button>
              <button
                type="button"
                role="menuitem"
                class="ref-menu-item"
                mix={on("click", () => {
                  close();
                  p.onRequestRename();
                })}
              >
                Rename board…
              </button>

              <div class="ref-menu-sep" role="separator" />

              <a
                role="menuitem"
                class="ref-menu-item"
                href={`${p.basePath}?board=${encodeURIComponent(p.boardId)}&download=canvas`}
                download
                mix={on("click", close)}
              >
                Export .canvas
              </a>
              <button
                type="button"
                role="menuitem"
                class="ref-menu-item"
                mix={on("click", () => {
                  close();
                  importCanvasInputEl?.click();
                })}
              >
                Import .canvas
              </button>

              <div class="ref-menu-sep" role="separator" />

              <InlineConfirmDelete
                prompt={`Delete "${p.boardTitle}"?`}
                triggerLabel="Delete board…"
                triggerRole="menuitem"
                triggerClass="ref-menu-item ref-menu-danger"
                class="ref-delete-confirm"
                promptClass="ref-delete-confirm-label"
                actionsClass="ref-delete-confirm-actions"
                cancelClass="ref-btn"
                confirmAction={
                  <form method="post" action={p.basePath} data-rmx-document>
                    <input type="hidden" name="intent" value="deleteBoard" />
                    <input type="hidden" name="id" value={p.boardId} />
                    <button type="submit" class="ref-btn ref-btn-danger">
                      Delete
                    </button>
                  </form>
                }
              />
            </div>
          ) : null}
        </div>
      </>
    );
  };
}
