import type { ProseEditorHandle } from "@harrhy/prose";
import type { SiteOrbClient } from "./helpers.ts";

export function createEditorAssetPicker(
  orbit: SiteOrbClient,
  getProseEditor: () => ProseEditorHandle | null,
): {
  openAssetPicker: (cb?: (url: string, name: string) => void) => void;
} {
  const pickerOpen = document.getElementById("asset-picker-open");
  const pickerDialog = document.getElementById(
    "asset-picker-dialog",
  ) as HTMLDialogElement | null;
  const pickerClose = document.getElementById("asset-picker-close");
  const pickerSearch = document.getElementById(
    "asset-picker-search",
  ) as HTMLInputElement | null;
  const pickerGrid = document.getElementById("asset-picker-grid");

  let cachedAssets: Array<{ name: string; kind: string; url: string }> | null =
    null;
  let activeAssetCallback: ((url: string, name: string) => void) | null = null;

  function renderPickerAssets(query: string) {
    if (!pickerGrid || !cachedAssets) return;
    const q = query.trim().toLowerCase();
    const matches = cachedAssets
      .filter((a) => !q || a.name.toLowerCase().includes(q))
      .slice(0, 80);

    if (matches.length === 0) {
      const empty = document.createElement("p");
      empty.textContent = `No assets found. Upload files in Assets tab first.`;
      empty.style.gridColumn = "1 / -1";
      empty.style.fontSize = "0.82rem";
      empty.style.color = "#6c665f";
      pickerGrid.replaceChildren(empty);
      return;
    }

    pickerGrid.replaceChildren(
      ...matches.map((asset) => {
        const btn = document.createElement("button");
        btn.type = "button";
        if (asset.kind === "video") {
          const vid = document.createElement("video");
          vid.src = asset.url;
          vid.muted = true;
          vid.preload = "metadata";
          btn.appendChild(vid);
        } else {
          const img = document.createElement("img");
          img.src = asset.url;
          img.alt = asset.name;
          img.loading = "lazy";
          btn.appendChild(img);
        }
        const label = document.createElement("span");
        label.textContent = asset.name;
        btn.appendChild(label);
        btn.addEventListener("click", () => {
          const proseEditor = getProseEditor();
          if (activeAssetCallback) {
            activeAssetCallback(asset.url, asset.name);
            activeAssetCallback = null;
          } else if (proseEditor) {
            proseEditor.insertMedia(asset.name);
          }
          pickerDialog?.close();
        });
        return btn;
      }),
    );
  }

  function openAssetPicker(cb?: (url: string, name: string) => void) {
    if (!pickerDialog) return;
    activeAssetCallback = cb ?? null;
    pickerDialog.showModal();
    pickerSearch?.focus();
    if (!cachedAssets) {
      if (pickerGrid) {
        pickerGrid.textContent = "Loading assets…";
      }
      void orbit
        .call("listPickerAssets", {})
        .then((data) => {
          cachedAssets = data.assets ?? [];
          renderPickerAssets(pickerSearch?.value ?? "");
        })
        .catch((err: unknown) => {
          if (pickerGrid) {
            const msg = document.createElement("p");
            msg.textContent =
              err instanceof Error ? err.message : "Failed to load assets";
            msg.style.gridColumn = "1 / -1";
            msg.style.fontSize = "0.82rem";
            msg.style.color = "#b91c1c";
            pickerGrid.replaceChildren(msg);
          }
        });
    } else {
      renderPickerAssets(pickerSearch?.value ?? "");
    }
  }

  pickerOpen?.addEventListener("click", () => openAssetPicker());
  pickerClose?.addEventListener("click", () => pickerDialog?.close());
  pickerDialog?.addEventListener("click", (e) => {
    if (e.target === pickerDialog) pickerDialog.close();
  });
  pickerSearch?.addEventListener("input", () => {
    renderPickerAssets(pickerSearch.value);
  });

  return { openAssetPicker };
}

export function initPageFileActions(opts: {
  siteId: string;
  orbit: SiteOrbClient;
  pathInput: HTMLInputElement;
  statusEl: HTMLElement;
  getCurrentRkey: () => string;
  clearDirty: () => void;
  livePageUrl: (routePath: string) => string;
}): void {
  const {
    siteId,
    orbit,
    pathInput,
    statusEl,
    getCurrentRkey,
    clearDirty,
    livePageUrl,
  } = opts;

  // Delete page button + confirmation dialog
  const deleteBtn = document.getElementById("page-delete-btn");
  const deleteDialog = document.getElementById(
    "delete-confirm-dialog",
  ) as HTMLDialogElement | null;
  const deleteTitle = document.getElementById("delete-confirm-title");
  const deleteUrlEl = document.getElementById("delete-confirm-url");
  const deleteCancel = document.getElementById("delete-confirm-cancel");
  const deleteSubmit = document.getElementById(
    "delete-confirm-submit",
  ) as HTMLButtonElement | null;

  let pendingDeleteRkey = getCurrentRkey();

  function openDeleteConfirm(targetRkey: string, targetRouteId: string) {
    pendingDeleteRkey = targetRkey;
    if (deleteTitle) deleteTitle.textContent = `Delete ${targetRouteId}?`;
    if (deleteUrlEl) {
      deleteUrlEl.textContent = livePageUrl(targetRouteId);
    }
    deleteDialog?.showModal();
  }

  deleteBtn?.addEventListener("click", () => {
    const currentRkey = getCurrentRkey();
    if (!currentRkey) return;
    openDeleteConfirm(currentRkey, pathInput.value.trim());
  });
  deleteCancel?.addEventListener("click", () => deleteDialog?.close());
  deleteDialog?.addEventListener("click", (e) => {
    if (e.target === deleteDialog) deleteDialog.close();
  });
  deleteSubmit?.addEventListener("click", () => {
    if (!pendingDeleteRkey) return;
    deleteSubmit.disabled = true;
    deleteSubmit.textContent = "Deleting…";
    void orbit
      .call("deletePage", { rkey: pendingDeleteRkey })
      .then(() => {
        if (pendingDeleteRkey === getCurrentRkey()) {
          clearDirty();
          location.href = `/${encodeURIComponent(siteId)}`;
        } else {
          location.reload();
        }
      })
      .catch((err: unknown) => {
        statusEl.textContent =
          err instanceof Error ? err.message : "Delete failed";
        deleteSubmit.disabled = false;
        deleteSubmit.textContent = "Delete page";
        deleteDialog?.close();
      });
  });

  // Rename / Move dialog
  const moveDialog = document.getElementById(
    "move-file-dialog",
  ) as HTMLDialogElement | null;
  const moveForm = document.getElementById(
    "move-file-form",
  ) as HTMLFormElement | null;
  const moveInput = document.getElementById(
    "move-file-input",
  ) as HTMLInputElement | null;
  const moveCancel = document.getElementById("move-file-cancel");
  const moveSubmit = document.getElementById(
    "move-file-submit",
  ) as HTMLButtonElement | null;

  let pendingMoveRkey = "";

  function openMoveDialog(targetRkey: string, currentRouteId: string) {
    pendingMoveRkey = targetRkey;
    if (moveInput) moveInput.value = currentRouteId;
    moveDialog?.showModal();
    moveInput?.focus();
    moveInput?.select();
  }

  moveCancel?.addEventListener("click", () => moveDialog?.close());
  moveDialog?.addEventListener("click", (e) => {
    if (e.target === moveDialog) moveDialog.close();
  });
  moveForm?.addEventListener("submit", (e) => {
    e.preventDefault();
    const toPath = moveInput?.value.trim() ?? "";
    if (!pendingMoveRkey || !toPath || !moveSubmit) return;
    moveSubmit.disabled = true;
    moveSubmit.textContent = "Moving…";
    void orbit
      .call("movePage", {
        fromRkey: pendingMoveRkey,
        toPath,
      })
      .then((data) => {
        clearDirty();
        location.href = `/${encodeURIComponent(siteId)}/edit/${data.path}`;
      })
      .catch((err: unknown) => {
        statusEl.textContent =
          err instanceof Error ? err.message : "Move failed";
        moveSubmit.disabled = false;
        moveSubmit.textContent = "Rename / Move";
        moveDialog?.close();
      });
  });

  // Right-click context menu on file tree
  const treeNav = document.getElementById("cms-file-tree");
  const ctxMenu = document.getElementById("tree-context-menu");
  const newForm = document.getElementById("tree-new-form");
  const newInput = document.getElementById(
    "tree-new-input",
  ) as HTMLInputElement | null;

  if (treeNav && ctxMenu) {
    let ctxFileRouteId = "";
    let ctxFileRkey = "";
    let ctxFolderPath = "";

    const btnOpen =
      ctxMenu.querySelector<HTMLButtonElement>("[data-ctx='open']");
    const btnLive =
      ctxMenu.querySelector<HTMLButtonElement>("[data-ctx='live']");
    const btnNewInFolder = ctxMenu.querySelector<HTMLButtonElement>(
      "[data-ctx='new-in-folder']",
    );
    const btnMove =
      ctxMenu.querySelector<HTMLButtonElement>("[data-ctx='move']");
    const btnDel = ctxMenu.querySelector<HTMLButtonElement>(
      "[data-ctx='delete']",
    );

    const closeMenu = () => {
      ctxMenu.hidden = true;
    };

    treeNav.addEventListener("contextmenu", (e) => {
      const target = e.target as HTMLElement | null;
      const fileEl = target?.closest<HTMLAnchorElement>("[data-tree-file]");
      const folderEl =
        target?.closest<HTMLDetailsElement>("[data-tree-folder]");
      if (!fileEl && !folderEl) return;

      e.preventDefault();
      ctxFileRouteId = fileEl?.dataset.treeFile ?? "";
      ctxFileRkey = fileEl?.dataset.treeRkey ?? "";
      ctxFolderPath =
        folderEl?.dataset.treeFolder ??
        (ctxFileRouteId.includes("/")
          ? ctxFileRouteId.slice(0, ctxFileRouteId.lastIndexOf("/"))
          : "");

      const hasFile = Boolean(ctxFileRouteId && ctxFileRkey);
      if (btnOpen) btnOpen.hidden = !hasFile;
      if (btnLive) btnLive.hidden = !hasFile;
      if (btnMove) btnMove.hidden = !hasFile;
      if (btnDel) btnDel.hidden = !hasFile;
      if (btnNewInFolder) btnNewInFolder.hidden = !ctxFolderPath;

      ctxMenu.hidden = false;
      const rect = ctxMenu.getBoundingClientRect();
      const left = Math.min(e.clientX, window.innerWidth - rect.width - 8);
      const top = Math.min(e.clientY, window.innerHeight - rect.height - 8);
      ctxMenu.style.left = `${Math.max(8, left)}px`;
      ctxMenu.style.top = `${Math.max(8, top)}px`;
    });

    btnOpen?.addEventListener("click", () => {
      closeMenu();
      if (ctxFileRouteId) {
        location.href = `/${encodeURIComponent(siteId)}/edit/${ctxFileRouteId}`;
      }
    });
    btnLive?.addEventListener("click", () => {
      closeMenu();
      if (ctxFileRouteId) {
        window.open(livePageUrl(ctxFileRouteId), "_blank", "noopener");
      }
    });
    btnNewInFolder?.addEventListener("click", () => {
      closeMenu();
      if (newForm && newInput) {
        newForm.hidden = false;
        newInput.value = ctxFolderPath ? `${ctxFolderPath}/` : "";
        newInput.focus();
      }
    });
    btnMove?.addEventListener("click", () => {
      closeMenu();
      if (ctxFileRkey && ctxFileRouteId) {
        openMoveDialog(ctxFileRkey, ctxFileRouteId);
      }
    });
    btnDel?.addEventListener("click", () => {
      closeMenu();
      if (ctxFileRkey && ctxFileRouteId) {
        openDeleteConfirm(ctxFileRkey, ctxFileRouteId);
      }
    });

    document.addEventListener("click", (e) => {
      if (!ctxMenu.hidden && !ctxMenu.contains(e.target as Node)) {
        closeMenu();
      }
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closeMenu();
    });
    treeNav.addEventListener("scroll", closeMenu);
  }
}
