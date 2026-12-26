import {
  studioNavBadgeStyles,
  studioNavLinkStyles,
  studioNavScrollStyles,
  StudioSidebarDrawer,
} from "@harrhy/ui/studio";
import { on, type Handle } from "remix/component";
import type { RefBoardSummary } from "../types.ts";

export function RefSidebar(
  handle: Handle<{
    basePath: string;
    boards: readonly RefBoardSummary[];
    activeBoardId: string | null;
    open: boolean;
    onCloseDrawer: () => void;
  }>,
) {
  return () => {
    const { basePath, boards, activeBoardId, open, onCloseDrawer } =
      handle.props;
    return (
      <StudioSidebarDrawer
        id="ref-sidebar"
        backdropId="ref-sidebar-backdrop"
        ariaLabel="Reference boards"
        open={open}
        mobileTop="0"
        onClose={onCloseDrawer}
      >
        <div class="ref-sidebar-head">
          <div class="ref-sidebar-title">
            <span>{`Boards (${boards.length})`}</span>
            <button
              type="button"
              class="ref-btn ref-mobile-only"
              aria-label="Close boards drawer"
              style="min-height:28px;padding:2px 8px"
              mix={on("click", onCloseDrawer)}
            >
              ×
            </button>
          </div>
          <form
            method="post"
            action={basePath}
            class="ref-create-form"
            data-rmx-document
          >
            <input type="hidden" name="intent" value="createBoard" />
            <input
              type="text"
              name="title"
              placeholder="New board…"
              class="ref-input"
              required
            />
            <button type="submit" class="ref-btn ref-btn-primary">
              + New
            </button>
          </form>
        </div>

        <div mix={studioNavScrollStyles} style="gap:2px">
          {boards.length === 0 ? (
            <p style="font-size:12.5px;color:#6b665f;padding:12px 8px;margin:0">
              Create a board to start collecting images and links.
            </p>
          ) : (
            boards.map((board) => (
              <a
                key={board.id}
                href={`${basePath}?board=${encodeURIComponent(board.id)}`}
                data-active={activeBoardId === board.id ? "true" : undefined}
                data-rmx-document
                mix={studioNavLinkStyles}
              >
                <span class="ref-board-name">{board.title}</span>
                <span mix={studioNavBadgeStyles}>{board.itemCount}</span>
              </a>
            ))
          )}
        </div>
      </StudioSidebarDrawer>
    );
  };
}
