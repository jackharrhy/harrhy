import {
  defaultResolveFrame,
  navigate,
  run,
  type NavigationEvent,
} from "remix/component";

function initCropperRoot(root: HTMLElement): void {
  if (root.dataset.cropBound === "1") return;
  root.dataset.cropBound = "1";

  const uploadPath = root.dataset.uploadPath || "/manage/upload";
  const folder = root.dataset.folder || "entities";
  const slug = root.dataset.slug || "image";
  const replaceKey = root.dataset.replaceKey || "";
  const outW = Number(root.dataset.outW || "512");
  const outH = Number(root.dataset.outH || "512");
  let currentUrl = root.dataset.currentUrl || "";

  const compact = root.querySelector<HTMLElement>("[data-crop-compact]");
  const workspace = root.querySelector<HTMLElement>("[data-crop-workspace]");
  const openBtn = root.querySelector<HTMLButtonElement>("[data-crop-open]");
  const cancelBtn = root.querySelector<HTMLButtonElement>("[data-crop-cancel]");
  const clearBtn = root.querySelector<HTMLButtonElement>("[data-crop-clear]");
  const fileInputs = root.querySelectorAll<HTMLInputElement>(
    "[data-crop-file], [data-crop-file-alt]",
  );
  const hiddenInput = root.querySelector<HTMLInputElement>("[data-crop-input]");
  const statusEl = root.querySelector<HTMLElement>("[data-crop-status]");
  const thumbEl = root.querySelector<HTMLElement>("[data-crop-current-thumb]");
  const canvas = root.querySelector<HTMLCanvasElement>("[data-crop-canvas]");
  const zoomInput = root.querySelector<HTMLInputElement>("[data-crop-zoom]");
  const uploadBtn = root.querySelector<HTMLButtonElement>("[data-crop-upload]");
  const uploadMsg = root.querySelector<HTMLElement>("[data-crop-upload-msg]");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  let img: HTMLImageElement | null = null;
  let zoom = 1;
  let panX = 0;
  let panY = 0;
  let bg = "transparent";
  let dragging = false;
  let startX = 0;
  let startY = 0;
  let basePanX = 0;
  let basePanY = 0;

  function renderToCanvas(
    targetCtx: CanvasRenderingContext2D,
    w: number,
    h: number,
  ): void {
    targetCtx.clearRect(0, 0, w, h);
    if (bg !== "transparent") {
      targetCtx.fillStyle = bg;
      targetCtx.fillRect(0, 0, w, h);
    }
    if (!img || !canvas) return;
    const ratio = w / canvas.width;
    const drawW = img.naturalWidth * zoom * ratio;
    const drawH = img.naturalHeight * zoom * ratio;
    const dx = (w - drawW) / 2 + panX * ratio;
    const dy = (h - drawH) / 2 + panY * ratio;
    targetCtx.imageSmoothingEnabled = true;
    targetCtx.imageSmoothingQuality = "high";
    targetCtx.drawImage(img, dx, dy, drawW, drawH);
  }

  function draw(): void {
    if (!ctx || !canvas) return;
    renderToCanvas(ctx, canvas.width, canvas.height);
  }

  function fitImage(mode: "fit" | "fill"): void {
    if (!img || !canvas) return;
    const scaleX = canvas.width / img.naturalWidth;
    const scaleY = canvas.height / img.naturalHeight;
    zoom =
      mode === "fill" ? Math.max(scaleX, scaleY) : Math.min(scaleX, scaleY);
    panX = 0;
    panY = 0;
    if (zoomInput) {
      const minZ = Math.min(0.2, zoom * 0.4);
      const maxZ = Math.max(3, zoom * 3);
      zoomInput.min = String(minZ);
      zoomInput.max = String(maxZ);
      zoomInput.step = String((maxZ - minZ) / 140);
      zoomInput.value = String(zoom);
    }
    draw();
  }

  function loadSrc(src: string, fromUserFile: boolean): void {
    if (!src) return;
    const next = new Image();
    let resolved = src;
    if (!fromUserFile && src.startsWith("https://siliconharbour.dev/")) {
      resolved = `/manage/image-proxy?url=${encodeURIComponent(src)}`;
    } else if (!fromUserFile) {
      next.crossOrigin = "anonymous";
    }
    next.addEventListener("load", () => {
      img = next;
      fitImage(outW === outH ? "fit" : "fill");
    });
    next.addEventListener("error", () => {
      if (uploadMsg) uploadMsg.textContent = "Choose a file to crop.";
    });
    next.src = resolved;
  }

  function openWorkspace(): void {
    if (compact) compact.style.display = "none";
    if (workspace) workspace.style.display = "";
    if (!img && currentUrl) loadSrc(currentUrl, false);
  }

  function closeWorkspace(): void {
    if (workspace) workspace.style.display = "none";
    if (compact) compact.style.display = "";
  }

  openBtn?.addEventListener("click", openWorkspace);
  cancelBtn?.addEventListener("click", closeWorkspace);

  if (workspace && workspace.style.display !== "none" && currentUrl) {
    loadSrc(currentUrl, false);
  }

  clearBtn?.addEventListener("click", () => {
    if (hiddenInput) hiddenInput.value = "";
    currentUrl = "";
    img = null;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (thumbEl) {
      thumbEl.innerHTML =
        '<span style="font-size:0.7rem;font-family:var(--hui-font-mono);color:var(--hui-muted)">-</span>';
    }
    if (statusEl) statusEl.textContent = "Removed (save to apply)";
  });

  function handleFile(file: File | undefined): void {
    if (!file) return;
    openWorkspace();
    loadSrc(URL.createObjectURL(file), true);
    if (uploadMsg) uploadMsg.textContent = "Drag to pan, then click Apply";
  }

  for (const input of fileInputs) {
    input.addEventListener("change", () => handleFile(input.files?.[0]));
  }

  root.addEventListener("dragover", (e) => e.preventDefault());
  root.addEventListener("drop", (e) => {
    e.preventDefault();
    const f = e.dataTransfer?.files?.[0];
    if (f?.type.startsWith("image/")) handleFile(f);
  });

  canvas.addEventListener("pointerdown", (e) => {
    if (!img) return;
    dragging = true;
    startX = e.clientX;
    startY = e.clientY;
    basePanX = panX;
    basePanY = panY;
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    const rect = canvas.getBoundingClientRect();
    const scale = canvas.width / Math.max(1, rect.width);
    panX = basePanX + (e.clientX - startX) * scale;
    panY = basePanY + (e.clientY - startY) * scale;
    draw();
  });
  const endDrag = () => {
    dragging = false;
  };
  canvas.addEventListener("pointerup", endDrag);
  canvas.addEventListener("pointercancel", endDrag);

  canvas.addEventListener(
    "wheel",
    (e) => {
      if (!img) return;
      e.preventDefault();
      zoom = Math.max(0.1, Math.min(8, zoom * (e.deltaY < 0 ? 1.08 : 0.92)));
      if (zoomInput) zoomInput.value = String(zoom);
      draw();
    },
    { passive: false },
  );

  zoomInput?.addEventListener("input", () => {
    zoom = Number(zoomInput.value) || 1;
    draw();
  });

  for (const btn of root.querySelectorAll<HTMLButtonElement>(
    "[data-crop-action]",
  )) {
    btn.addEventListener("click", () => {
      fitImage(btn.dataset.cropAction === "fill" ? "fill" : "fit");
    });
  }

  for (const btn of root.querySelectorAll<HTMLButtonElement>(
    "[data-crop-bg]",
  )) {
    btn.addEventListener("click", () => {
      bg = btn.dataset.cropBg || "transparent";
      for (const b of root.querySelectorAll<HTMLButtonElement>(
        "[data-crop-bg]",
      )) {
        if (b === btn) b.dataset.active = "true";
        else delete b.dataset.active;
      }
      draw();
    });
  }

  uploadBtn?.addEventListener("click", async () => {
    if (!img) {
      if (uploadMsg) uploadMsg.textContent = "Choose an image first.";
      return;
    }
    uploadBtn.disabled = true;
    if (uploadMsg) uploadMsg.textContent = "Saving…";
    try {
      const outCanvas = document.createElement("canvas");
      outCanvas.width = outW;
      outCanvas.height = outH;
      const outCtx = outCanvas.getContext("2d");
      if (!outCtx) throw new Error("Canvas unavailable");
      renderToCanvas(outCtx, outW, outH);
      const blob = await new Promise<Blob>((resolve, reject) => {
        outCanvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error("Export failed"))),
          "image/webp",
          0.9,
        );
      });
      const fd = new FormData();
      fd.append("file", blob, `${slug}.webp`);
      fd.append("folder", folder);
      fd.append("slug", slug);
      if (replaceKey) fd.append("replace_key", replaceKey);
      const res = await fetch(uploadPath, { method: "POST", body: fd });
      const json = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !json.url) throw new Error(json.error || "Upload failed");
      currentUrl = json.url;
      if (hiddenInput) hiddenInput.value = json.url;
      if (thumbEl) {
        thumbEl.innerHTML = `<img src="${json.url}?v=${Date.now()}" alt="" style="width:100%;height:100%;object-fit:cover;display:block" />`;
      }
      if (statusEl) statusEl.textContent = "Updated. Save the form to keep.";
      if (uploadMsg) uploadMsg.textContent = "Saved";
      if (replaceKey) {
        await navigate(window.location.href, { history: "replace" });
      } else {
        closeWorkspace();
      }
    } catch (err) {
      if (uploadMsg) {
        uploadMsg.textContent =
          err instanceof Error ? err.message : "Upload failed";
      }
    } finally {
      uploadBtn.disabled = false;
    }
  });
}

function hydrateManageDom(): void {
  for (const el of document.querySelectorAll<HTMLElement>(
    "[data-harbour-cropper]",
  )) {
    initCropperRoot(el);
  }
}

// Delegated interactions that survive Remix 3 client-side frame updates
document.addEventListener("click", (e) => {
  const target = e.target;
  if (!(target instanceof Element)) return;

  // Mobile sidebar toggle
  const sidebarToggle = target.closest("#studio-sidebar-toggle");
  if (sidebarToggle) {
    const sidebar = document.querySelector<HTMLElement>("aside");
    const backdrop = document.getElementById("studio-sidebar-backdrop");
    if (sidebar && backdrop) {
      const next = sidebar.dataset.open === "true" ? "false" : "true";
      sidebar.dataset.open = next;
      backdrop.dataset.open = next;
    }
    return;
  }

  if (target.id === "studio-sidebar-backdrop") {
    const sidebar = document.querySelector<HTMLElement>("aside");
    if (sidebar) sidebar.dataset.open = "false";
    (target as HTMLElement).dataset.open = "false";
    return;
  }

  // In-pane dialog backdrop click -> client-side navigate to closeHref
  if (target.hasAttribute("data-studio-dialog-backdrop")) {
    const closeHref = target.getAttribute("data-studio-dialog-backdrop");
    if (closeHref) void navigate(closeHref);
    return;
  }

  // View transition hero hint on clicked Edit links
  const heroLink = target.closest("a[data-vt-hero]");
  if (heroLink) {
    const row = heroLink.closest("[data-vt-row]");
    const thumb = row?.querySelector<HTMLElement>("[data-vt-thumb]");
    if (thumb) thumb.style.viewTransitionName = "studio-record-hero";
  }
});

document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  const backdrop = document.querySelector("[data-studio-dialog-backdrop]");
  const closeHref = backdrop?.getAttribute("data-studio-dialog-backdrop");
  if (closeHref) void navigate(closeHref);
});

function clearHeroTransitionHints(): void {
  for (const el of document.querySelectorAll<HTMLElement>("[data-vt-thumb]")) {
    if (el.style.viewTransitionName === "studio-record-hero") {
      el.style.viewTransitionName = "";
    }
  }
}

// Contextual pending UI for Remix 3.3+ frame navigations & form submissions
// (Remix 3.4 preserves disabled submit button name/value automatically)
window.addEventListener(
  "rmx:navigation",
  (rawEvent) => {
    const event = rawEvent as NavigationEvent;
    const el = event.element;
    if (!(el instanceof HTMLElement)) return;
    el.dataset.rmxPending = "true";
    const submitBtn =
      el instanceof HTMLButtonElement && el.type === "submit"
        ? el
        : el instanceof HTMLFormElement
          ? el.querySelector<HTMLButtonElement>('button[type="submit"]')
          : null;
    const prevDisabled = submitBtn?.disabled ?? false;
    if (submitBtn) submitBtn.disabled = true;

    void event.finished
      .catch(() => {})
      .finally(() => {
        delete el.dataset.rmxPending;
        if (submitBtn) submitBtn.disabled = prevDisabled;
      });
  },
  { capture: true },
);

// Start Remix 3.4 client runtime with canonical View Transition frame commits
run({
  async loadModule(moduleUrl, exportName) {
    const mod = (await import(/* @vite-ignore */ moduleUrl)) as Record<
      string,
      unknown
    >;
    const exported = mod[exportName];
    if (typeof exported !== "function") {
      throw new Error(`Unknown export ${exportName} in ${moduleUrl}`);
    }
    return exported as Parameters<typeof run>[0] extends {
      loadModule: (...args: never[]) => Promise<infer R>;
    }
      ? R
      : never;
  },
  resolveFrame(src, options) {
    const navigationType = options?.navigationType;
    const animate =
      !options?.target &&
      navigationType !== undefined &&
      navigationType !== "reload";

    return defaultResolveFrame(src, options, {
      async commit(commitFrame, { signal }) {
        if (
          !animate ||
          typeof document.startViewTransition !== "function" ||
          window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
          signal.aborted
        ) {
          try {
            return await commitFrame();
          } finally {
            clearHeroTransitionHints();
          }
        }

        const viewTransition = document.startViewTransition(commitFrame);
        const skip = () => viewTransition.skipTransition();
        signal.addEventListener("abort", skip, { once: true });
        void viewTransition.ready.catch(() => {});

        try {
          await viewTransition.finished;
        } finally {
          signal.removeEventListener("abort", skip);
          clearHeroTransitionHints();
        }
      },
    });
  },
});

hydrateManageDom();
new MutationObserver(() => hydrateManageDom()).observe(document.body, {
  childList: true,
  subtree: true,
});
