import {
  clearAllAssetHeroVtNames,
  createSiteOrbClient,
  findAssetCardMediaEl,
  markAssetHeroVt,
  supportsAssetViewTransition,
} from "./helpers.ts";

interface AssetGalleryMeta {
  name: string;
  url: string;
  kind: string;
  sizeLabel: string;
  source: string;
  copyText: string;
  usedBy: Array<{ routeId: string; title: string; href: string }>;
}

export function initAssetsWorkspace(): void {
  const assetsRoot = document.getElementById("site-assets-root");
  if (!assetsRoot) return;

  const siteId = assetsRoot.dataset.site ?? "jack";
  const assetsOrbit = createSiteOrbClient(siteId);
  window.addEventListener("pagehide", () => {
    assetsOrbit.close();
  });

  const statusEl = document.getElementById("assets-status");
  const uploadInput = document.getElementById(
    "assets-upload-input",
  ) as HTMLInputElement | null;
  const dropzone = document.getElementById("assets-dropzone");
  const quotaForm = document.getElementById(
    "assets-quota-form",
  ) as HTMLFormElement | null;
  const quotaMbInput = document.getElementById(
    "assets-quota-mb",
  ) as HTMLInputElement | null;
  const assetTreeFilter = document.getElementById(
    "asset-tree-filter",
  ) as HTMLInputElement | null;

  let activeAssetFolder = "";
  let activeAssetExact = "";
  const uploadTargetEl = document.getElementById("assets-upload-target");
  const defaultUploadTarget =
    dropzone?.dataset.defaultTarget ?? uploadTargetEl?.textContent ?? "";

  async function uploadFiles(files: FileList | File[]) {
    const arr = Array.from(files);
    if (arr.length === 0) return;
    if (statusEl) statusEl.textContent = `Uploading ${arr.length} file(s)…`;
    for (const file of arr) {
      const form = new FormData();
      form.append("file", file);
      if (activeAssetFolder) form.append("folder", activeAssetFolder);
      const res = await fetch(
        `/api/site/assets/upload?site=${encodeURIComponent(siteId)}`,
        { method: "POST", body: form },
      );
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        alert(err.error ?? `Upload failed (${res.status})`);
        if (statusEl) statusEl.textContent = "Upload failed";
        return;
      }
    }
    location.reload();
  }

  uploadInput?.addEventListener("change", () => {
    if (uploadInput.files) void uploadFiles(uploadInput.files);
  });

  if (dropzone) {
    dropzone.addEventListener("dragover", (e) => {
      e.preventDefault();
      dropzone.dataset.drag = "true";
    });
    dropzone.addEventListener("dragleave", () => {
      dropzone.dataset.drag = "false";
    });
    dropzone.addEventListener("drop", (e) => {
      e.preventDefault();
      dropzone.dataset.drag = "false";
      if (e.dataTransfer?.files) void uploadFiles(e.dataTransfer.files);
    });
  }

  let activeUsageFilter: "all" | "used" | "orphan" = "all";
  const applyAssetFilters = () => {
    const q = (assetTreeFilter?.value ?? "").trim().toLowerCase();
    const folderPrefix = activeAssetFolder
      ? `${activeAssetFolder.toLowerCase()}/`
      : "";
    for (const card of document.querySelectorAll<HTMLElement>(
      "[data-asset-card]",
    )) {
      const name = card.dataset.assetCard ?? "";
      const isOrphan = card.dataset.assetOrphan === "true";
      const matchesExact = !activeAssetExact || name === activeAssetExact;
      const matchesFolder = !folderPrefix || name.startsWith(folderPrefix);
      const matchesQuery = !q || name.includes(q);
      const matchesUsage =
        activeUsageFilter === "all" ||
        (activeUsageFilter === "orphan" && isOrphan) ||
        (activeUsageFilter === "used" && !isOrphan);
      card.hidden = !(
        matchesExact &&
        matchesFolder &&
        matchesQuery &&
        matchesUsage
      );
    }
  };

  for (const btn of document.querySelectorAll<HTMLButtonElement>(
    "[data-assets-usage-filter]",
  )) {
    btn.addEventListener("click", () => {
      const next = btn.dataset.assetsUsageFilter;
      if (next !== "all" && next !== "used" && next !== "orphan") return;
      activeUsageFilter = next;
      for (const b of document.querySelectorAll<HTMLButtonElement>(
        "[data-assets-usage-filter]",
      )) {
        b.setAttribute("aria-pressed", String(b === btn));
      }
      applyAssetFilters();
    });
  }

  // In-pane gallery viewer + contextual usage inspector
  const galleryStage = document.getElementById("assets-gallery-stage");
  const galleryNameEl = document.getElementById("assets-gallery-name");
  const galleryCounterEl = document.getElementById("assets-gallery-counter");
  const galleryMediaEl = document.getElementById("assets-gallery-media");
  const galleryDetailsEl = document.getElementById("assets-gallery-details");
  const galleryUsageEl = document.getElementById("assets-gallery-usage");
  const galleryCopyBtn = document.getElementById(
    "assets-gallery-copy",
  ) as HTMLButtonElement | null;
  const galleryRawLink = document.getElementById(
    "assets-gallery-raw",
  ) as HTMLAnchorElement | null;
  const galleryDeleteBtn = document.getElementById(
    "assets-gallery-delete",
  ) as HTMLButtonElement | null;
  const galleryPrevBtn = document.getElementById("assets-gallery-prev");
  const galleryNextBtn = document.getElementById("assets-gallery-next");
  const galleryCloseBtn = document.getElementById("assets-gallery-close");

  let activeGalleryName = "";

  const renderGalleryContent = (assetName: string): boolean => {
    if (!galleryStage) return false;
    const cards = Array.from(
      document.querySelectorAll<HTMLElement>("[data-asset-card]:not([hidden])"),
    );
    const targetLower = assetName.toLowerCase();
    const idx = cards.findIndex((c) => c.dataset.assetCard === targetLower);
    const card = idx >= 0 ? cards[idx] : null;
    if (!card?.dataset.assetMeta) return false;

    let meta: AssetGalleryMeta;
    try {
      meta = JSON.parse(card.dataset.assetMeta) as AssetGalleryMeta;
    } catch {
      return false;
    }
    activeGalleryName = meta.name;
    galleryStage.hidden = false;
    if (galleryNameEl) galleryNameEl.textContent = meta.name;
    if (galleryCounterEl) {
      galleryCounterEl.textContent = `${idx + 1} / ${cards.length}`;
    }
    if (galleryDetailsEl) {
      galleryDetailsEl.textContent = `${meta.kind.toUpperCase()} · ${meta.sizeLabel} · ${meta.source}`;
    }
    if (galleryRawLink) galleryRawLink.href = meta.url;
    if (galleryCopyBtn) {
      galleryCopyBtn.dataset.copyValue = meta.copyText;
      galleryCopyBtn.textContent = "Copy link";
    }
    if (galleryDeleteBtn) {
      galleryDeleteBtn.hidden = meta.source !== "uploaded";
      galleryDeleteBtn.dataset.deleteName = meta.name;
    }
    if (galleryMediaEl) {
      galleryMediaEl.replaceChildren();
      if (meta.kind === "image") {
        const img = document.createElement("img");
        img.src = meta.url;
        img.alt = meta.name;
        markAssetHeroVt(img);
        galleryMediaEl.appendChild(img);
      } else if (meta.kind === "video") {
        const video = document.createElement("video");
        video.src = meta.url;
        video.controls = true;
        markAssetHeroVt(video);
        galleryMediaEl.appendChild(video);
      } else if (meta.kind === "audio") {
        const audio = document.createElement("audio");
        audio.src = meta.url;
        audio.controls = true;
        galleryMediaEl.appendChild(audio);
      } else {
        const div = document.createElement("div");
        div.textContent = meta.name;
        galleryMediaEl.appendChild(div);
      }
    }
    if (galleryUsageEl) {
      galleryUsageEl.replaceChildren();
      if (meta.usedBy.length === 0) {
        const empty = document.createElement("span");
        empty.textContent = "Orphaned — not referenced by any page.";
        empty.style.opacity = "0.75";
        galleryUsageEl.appendChild(empty);
      } else {
        for (const ref of meta.usedBy) {
          const link = document.createElement("a");
          link.href = ref.href;
          link.textContent = `${ref.title} (${ref.routeId})`;
          link.style.color = "inherit";
          link.style.textDecoration = "underline";
          galleryUsageEl.appendChild(link);
        }
      }
    }
    return true;
  };

  const openAssetInGallery = (assetName: string, morphFromCard = true) => {
    if (!galleryStage) return;
    if (!supportsAssetViewTransition()) {
      renderGalleryContent(assetName);
      clearAllAssetHeroVtNames();
      return;
    }
    clearAllAssetHeroVtNames();
    if (morphFromCard && galleryStage.hidden) {
      markAssetHeroVt(findAssetCardMediaEl(assetName));
    }
    const transition = document.startViewTransition(() => {
      clearAllAssetHeroVtNames();
      renderGalleryContent(assetName);
    });
    void transition.finished.finally(() => {
      clearAllAssetHeroVtNames();
    });
  };

  const closeAssetGallery = () => {
    if (!galleryStage || galleryStage.hidden) return;
    const closingName = activeGalleryName;
    if (!supportsAssetViewTransition() || !closingName) {
      galleryStage.hidden = true;
      activeGalleryName = "";
      clearAllAssetHeroVtNames();
      return;
    }
    clearAllAssetHeroVtNames();
    const stageMedia = galleryMediaEl?.querySelector<HTMLElement>("img, video");
    markAssetHeroVt(stageMedia ?? null);
    const transition = document.startViewTransition(() => {
      clearAllAssetHeroVtNames();
      galleryStage.hidden = true;
      activeGalleryName = "";
      markAssetHeroVt(findAssetCardMediaEl(closingName));
    });
    void transition.finished.finally(() => {
      clearAllAssetHeroVtNames();
    });
  };

  const stepGallery = (delta: number) => {
    if (!galleryStage || galleryStage.hidden || !activeGalleryName) return;
    const cards = Array.from(
      document.querySelectorAll<HTMLElement>("[data-asset-card]:not([hidden])"),
    );
    if (cards.length === 0) return;
    const idx = cards.findIndex(
      (c) => c.dataset.assetCard === activeGalleryName.toLowerCase(),
    );
    const nextIdx = (idx + delta + cards.length) % cards.length;
    const nextCard = cards[nextIdx];
    const openBtn = nextCard?.querySelector<HTMLElement>("[data-asset-open]");
    if (openBtn?.dataset.assetOpen) {
      openAssetInGallery(openBtn.dataset.assetOpen, false);
    }
  };

  for (const btn of document.querySelectorAll<HTMLButtonElement>(
    "[data-asset-open]",
  )) {
    btn.addEventListener("click", () => {
      if (btn.dataset.assetOpen)
        openAssetInGallery(btn.dataset.assetOpen, true);
    });
  }
  galleryPrevBtn?.addEventListener("click", () => stepGallery(-1));
  galleryNextBtn?.addEventListener("click", () => stepGallery(1));
  galleryCloseBtn?.addEventListener("click", closeAssetGallery);
  galleryStage?.addEventListener("click", (e) => {
    if (e.target === galleryStage) {
      closeAssetGallery();
    }
  });
  galleryCopyBtn?.addEventListener("click", () => {
    const val = galleryCopyBtn.dataset.copyValue;
    if (!val) return;
    void navigator.clipboard.writeText(val).then(() => {
      galleryCopyBtn.textContent = "Copied";
    });
  });
  galleryDeleteBtn?.addEventListener("click", () => {
    const name = galleryDeleteBtn.dataset.deleteName;
    if (!name || !window.confirm(`Delete "${name}" from ${siteId}?`)) return;
    void assetsOrbit
      .call("deleteAsset", { name })
      .then(() => location.reload())
      .catch((err: unknown) => {
        if (statusEl) {
          statusEl.textContent =
            err instanceof Error ? err.message : "Delete failed";
        }
      });
  });
  document.addEventListener("keydown", (e) => {
    if (!galleryStage || galleryStage.hidden) return;
    if (e.key === "Escape") {
      closeAssetGallery();
    } else if (e.key === "ArrowLeft") {
      stepGallery(-1);
    } else if (e.key === "ArrowRight") {
      stepGallery(1);
    }
  });

  assetTreeFilter?.addEventListener("input", () => {
    activeAssetExact = "";
    const q = assetTreeFilter.value.trim().toLowerCase();
    for (const btn of document.querySelectorAll<HTMLElement>(
      "[data-asset-file-btn]",
    )) {
      const hay = btn.dataset.assetSearch ?? "";
      btn.hidden = Boolean(q && !hay.includes(q));
    }
    for (const grp of document.querySelectorAll<HTMLDetailsElement>(
      "[data-asset-folder-group]",
    )) {
      if (!q) {
        grp.hidden = false;
      } else {
        const hasVisible = grp.querySelector(
          "[data-asset-file-btn]:not([hidden])",
        );
        grp.hidden = !hasVisible;
        if (hasVisible) grp.open = true;
      }
    }
    applyAssetFilters();
  });

  const setActiveAssetFolder = (folder: string) => {
    activeAssetFolder = folder;
    activeAssetExact = "";
    if (uploadTargetEl) {
      uploadTargetEl.textContent = folder ? `${folder}/` : defaultUploadTarget;
    }
    const assetsCrumb = document.getElementById("cms-assets-crumb");
    if (assetsCrumb) {
      assetsCrumb.textContent = folder ? `assets / ${folder}` : "assets";
    }
    for (const el of document.querySelectorAll<HTMLElement>(
      "[data-asset-folder]",
    )) {
      if ((el.dataset.assetFolder ?? "") === folder) {
        el.setAttribute("aria-current", "true");
      } else {
        el.removeAttribute("aria-current");
      }
    }
    applyAssetFilters();
  };

  for (const el of document.querySelectorAll<HTMLElement>(
    "[data-asset-folder]",
  )) {
    el.addEventListener("click", () => {
      setActiveAssetFolder(el.dataset.assetFolder ?? "");
    });
  }

  for (const btn of document.querySelectorAll<HTMLButtonElement>(
    "[data-asset-file-btn]",
  )) {
    btn.addEventListener("click", () => {
      const fullName = btn.dataset.assetFileBtn ?? "";
      const slash = fullName.lastIndexOf("/");
      setActiveAssetFolder(slash > 0 ? fullName.slice(0, slash) : "");
      activeAssetExact = fullName.toLowerCase();
      applyAssetFilters();
    });
  }

  for (const btn of document.querySelectorAll<HTMLButtonElement>(
    "[data-asset-rename]",
  )) {
    btn.addEventListener("click", () => {
      const fromName = btn.dataset.assetRename;
      if (!fromName) return;
      const card = btn.closest<HTMLElement>("[data-asset-card]");
      const nameSpan = card?.querySelector<HTMLElement>("span[title]");
      if (!card || !nameSpan) return;
      if (card.querySelector("input[data-rename-input]")) return;

      const input = document.createElement("input");
      input.type = "text";
      input.value = fromName;
      input.dataset.renameInput = "true";
      input.style.width = "100%";
      input.style.boxSizing = "border-box";
      input.style.fontFamily = "ui-monospace, monospace";
      input.style.fontSize = "0.72rem";
      input.style.padding = "0.18rem 0.35rem";
      nameSpan.replaceWith(input);
      input.focus();
      input.select();

      const cancel = () => {
        input.replaceWith(nameSpan);
      };
      const commit = async () => {
        const toName = input.value.trim();
        if (!toName || toName === fromName) {
          cancel();
          return;
        }
        input.disabled = true;
        try {
          const res = await assetsOrbit.call("renameAsset", {
            fromName,
            toName,
          });
          if (res.ok) {
            location.reload();
          } else {
            input.disabled = false;
            cancel();
          }
        } catch (err) {
          if (statusEl) {
            statusEl.textContent =
              err instanceof Error ? err.message : "Rename failed";
          }
          input.disabled = false;
          cancel();
        }
      };
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          void commit();
        } else if (e.key === "Escape") {
          e.preventDefault();
          cancel();
        }
      });
      input.addEventListener("blur", () => void commit());
    });
  }

  for (const btn of document.querySelectorAll<HTMLButtonElement>(
    "[data-asset-copy]",
  )) {
    btn.addEventListener("click", () => {
      const val = btn.dataset.assetCopy ?? "";
      void navigator.clipboard?.writeText(val).then(() => {
        const orig = btn.textContent;
        btn.textContent = "Copied!";
        setTimeout(() => {
          btn.textContent = orig;
        }, 1200);
      });
    });
  }

  for (const btn of document.querySelectorAll<HTMLButtonElement>(
    "[data-asset-delete]",
  )) {
    btn.addEventListener("click", () => {
      const name = btn.dataset.assetDelete;
      if (!name || !confirm(`Delete uploaded asset "${name}"?`)) return;
      void assetsOrbit
        .call("deleteAsset", { name })
        .then((res) => {
          if (res.ok) location.reload();
        })
        .catch((err: unknown) => {
          if (statusEl) {
            statusEl.textContent =
              err instanceof Error ? err.message : "Delete failed";
          }
        });
    });
  }

  quotaForm?.addEventListener("submit", (e) => {
    e.preventDefault();
    const mb = Number(quotaMbInput?.value);
    if (!Number.isFinite(mb) || mb < 1) return;
    void assetsOrbit
      .call("setSetting", {
        key: "quota_bytes",
        value: String(Math.round(mb * 1024 * 1024)),
      })
      .then(() => {
        location.reload();
      })
      .catch((err: unknown) => {
        if (statusEl) {
          statusEl.textContent =
            err instanceof Error ? err.message : "Quota update failed";
        }
      });
  });
}
