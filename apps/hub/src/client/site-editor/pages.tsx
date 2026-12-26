import { Dialog, dismissOnOutsideOrEscape } from "@harrhy/ui/interactive";
import { Inline, Stack } from "@harrhy/ui/native";
import { tokens } from "@harrhy/ui/theme";
import { css, on, type Handle } from "remix/component";
import {
  cmsConfirmDialogStyles,
  cmsContextMenuStyles,
  cmsDangerBtnStyles,
} from "../../views/teacms/dialog-styles.ts";
import {
  cmsSaveBtnStyles,
  cmsSearchInputStyles,
  cmsTopLinkStyles,
} from "../../views/teacms/styles.ts";
import type { SiteOrbClient } from "./helpers.ts";
import type { TreeContextTarget } from "./sidebar-trees.tsx";

const cancelBtnStyles = [
  cmsTopLinkStyles,
  css({
    appearance: "none",
    border: `1px solid ${tokens.border}`,
    background: tokens.canvas,
    color: tokens.ink,
    padding: "0.35rem 0.75rem",
    cursor: "pointer",
  }),
];

export function TeaCmsFileContextMenu(
  handle: Handle<{
    target: TreeContextTarget | null;
    siteId: string;
    livePageUrl: (routeId: string) => string;
    onClose: () => void;
    onNewInFolder: (folderPath: string) => void;
    onRequestMove: (rkey: string, routeId: string) => void;
    onRequestDelete: (rkey: string, routeId: string) => void;
  }>,
) {
  return () => {
    const props = handle.props;
    const t = props.target;
    const hasFile = Boolean(t?.routeId && t?.rkey);
    const hasFolder = Boolean(t?.folderPath);
    const maxX =
      typeof window !== "undefined" ? Math.max(8, window.innerWidth - 200) : 8;
    const maxY =
      typeof window !== "undefined" ? Math.max(8, window.innerHeight - 180) : 8;
    const left = t ? Math.max(8, Math.min(t.x, maxX)) : 8;
    const top = t ? Math.max(8, Math.min(t.y, maxY)) : 8;

    return (
      <div
        id="tree-context-menu"
        role="menu"
        hidden={!t}
        style={t ? { left: `${left}px`, top: `${top}px` } : undefined}
        mix={[
          cmsContextMenuStyles,
          dismissOnOutsideOrEscape({
            isOpen: () => Boolean(handle.props.target),
            onDismiss: () => handle.props.onClose(),
          }),
        ]}
      >
        <button
          type="button"
          role="menuitem"
          data-ctx="open"
          hidden={!hasFile}
          mix={on("click", () => {
            const routeId = t?.routeId;
            props.onClose();
            if (routeId) {
              location.href = `/${encodeURIComponent(props.siteId)}/edit/${routeId}`;
            }
          })}
        >
          Open
        </button>
        <button
          type="button"
          role="menuitem"
          data-ctx="live"
          hidden={!hasFile}
          mix={on("click", () => {
            const routeId = t?.routeId;
            props.onClose();
            if (routeId) {
              window.open(props.livePageUrl(routeId), "_blank", "noopener");
            }
          })}
        >
          Open live ↗
        </button>
        <hr hidden={!hasFile || !hasFolder} />
        <button
          type="button"
          role="menuitem"
          data-ctx="new-in-folder"
          hidden={!hasFolder}
          mix={on("click", () => {
            const folder = t?.folderPath ?? "";
            props.onClose();
            props.onNewInFolder(folder);
          })}
        >
          New file in folder…
        </button>
        <button
          type="button"
          role="menuitem"
          data-ctx="move"
          hidden={!hasFile}
          mix={on("click", () => {
            const rkey = t?.rkey;
            const routeId = t?.routeId;
            props.onClose();
            if (rkey && routeId) props.onRequestMove(rkey, routeId);
          })}
        >
          Rename / Move…
        </button>
        <hr hidden={!hasFile} />
        <button
          type="button"
          role="menuitem"
          data-ctx="delete"
          data-danger="true"
          hidden={!hasFile}
          mix={on("click", () => {
            const rkey = t?.rkey;
            const routeId = t?.routeId;
            props.onClose();
            if (rkey && routeId) props.onRequestDelete(rkey, routeId);
          })}
        >
          Delete…
        </button>
      </div>
    );
  };
}

export function TeaCmsMovePageModal(
  handle: Handle<{
    target: { rkey: string; routeId: string } | null;
    siteId: string;
    getOrbit: () => SiteOrbClient | null;
    onClearDirty: () => void;
    onError: (message: string) => void;
    onClose: () => void;
  }>,
) {
  let draftPath = "";
  let lastKey = "";
  let moving = false;

  return () => {
    const props = handle.props;
    const key = props.target
      ? `${props.target.rkey}:${props.target.routeId}`
      : "";
    if (key && key !== lastKey) {
      lastKey = key;
      draftPath = props.target!.routeId;
      moving = false;
    } else if (!key) {
      lastKey = "";
    }

    return (
      <Dialog
        id="move-file-dialog"
        open={Boolean(props.target)}
        title="Rename / Move file"
        description="Update the file path (change the filename to rename, or change the folder prefix to move)."
        initialFocus="#move-file-input"
        onClose={() => props.onClose()}
        mix={cmsConfirmDialogStyles}
      >
        <form
          id="move-file-form"
          mix={on("submit", async (e) => {
            e.preventDefault();
            const orbit = props.getOrbit();
            const toPath = draftPath.trim();
            if (!props.target || !toPath || !orbit || moving) return;
            moving = true;
            handle.update();
            try {
              const data = await orbit.call("movePage", {
                fromRkey: props.target.rkey,
                toPath,
              });
              props.onClearDirty();
              location.href = `/${encodeURIComponent(props.siteId)}/edit/${data.path}`;
            } catch (err) {
              props.onError(err instanceof Error ? err.message : "Move failed");
              moving = false;
              props.onClose();
              handle.update();
            }
          })}
        >
          <Stack>
            <input
              id="move-file-input"
              type="text"
              required
              value={draftPath}
              placeholder="posts/new-name"
              mix={[
                cmsSearchInputStyles,
                on("input", (e) => {
                  draftPath = e.currentTarget.value;
                  handle.update();
                }),
              ]}
            />
            <Inline>
              <button
                id="move-file-cancel"
                type="button"
                mix={[...cancelBtnStyles, on("click", () => props.onClose())]}
              >
                Cancel
              </button>
              <button
                id="move-file-submit"
                type="submit"
                disabled={moving}
                mix={cmsSaveBtnStyles}
              >
                {moving ? "Moving…" : "Rename / Move"}
              </button>
            </Inline>
          </Stack>
        </form>
      </Dialog>
    );
  };
}

export function TeaCmsDeletePageModal(
  handle: Handle<{
    target: { rkey: string; routeId: string } | null;
    defaultRouteId: string;
    defaultLiveUrl: string;
    siteId: string;
    getCurrentRkey: () => string;
    getOrbit: () => SiteOrbClient | null;
    livePageUrl: (routeId: string) => string;
    onClearDirty: () => void;
    onError: (message: string) => void;
    onClose: () => void;
  }>,
) {
  let deleting = false;
  let lastKey = "";

  return () => {
    const props = handle.props;
    const key = props.target?.rkey ?? "";
    if (key !== lastKey) {
      lastKey = key;
      deleting = false;
    }

    const displayRoute = props.target?.routeId ?? props.defaultRouteId;
    const displayUrl = props.target
      ? props.livePageUrl(props.target.routeId)
      : props.defaultLiveUrl;

    return (
      <Dialog
        id="delete-confirm-dialog"
        open={Boolean(props.target)}
        title={`Delete ${displayRoute}?`}
        description={
          <>
            This removes <code id="delete-confirm-url">{displayUrl}</code> from
            your site immediately. This cannot be undone from the browser.
          </>
        }
        onClose={() => props.onClose()}
        mix={cmsConfirmDialogStyles}
      >
        <Inline>
          <button
            id="delete-confirm-cancel"
            type="button"
            mix={[...cancelBtnStyles, on("click", () => props.onClose())]}
          >
            Cancel
          </button>
          <button
            id="delete-confirm-submit"
            type="button"
            disabled={deleting}
            mix={[
              cmsDangerBtnStyles,
              on("click", async () => {
                const orbit = props.getOrbit();
                const target = props.target;
                if (!target || !orbit || deleting) return;
                deleting = true;
                handle.update();
                try {
                  await orbit.call("deletePage", { rkey: target.rkey });
                  if (target.rkey === props.getCurrentRkey()) {
                    props.onClearDirty();
                    location.href = `/${encodeURIComponent(props.siteId)}`;
                  } else {
                    location.reload();
                  }
                } catch (err) {
                  props.onError(
                    err instanceof Error ? err.message : "Delete failed",
                  );
                  deleting = false;
                  props.onClose();
                  handle.update();
                }
              }),
            ]}
          >
            {deleting ? "Deleting…" : "Delete page"}
          </button>
        </Inline>
      </Dialog>
    );
  };
}
