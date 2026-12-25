import PicoCADViewer from "../mug/pico-cad-viewer.js";
import cuppaModel from "../mug/cuppa.txt?raw";
import { mountSiteVibeInspector } from "../site-vibe-inspector.ts";
import { isMobileViewport, type SiteOrbClient } from "./helpers.ts";

let previewMug:
  | { canvas: HTMLCanvasElement; viewer: InstanceType<typeof PicoCADViewer> }
  | undefined;

export function mountPreviewMug(root: HTMLElement): void {
  const slot = root.querySelector<HTMLElement>("[data-mug-slot]");
  if (!slot) return;
  const home = slot.dataset.mugHome === "true";
  const width = home ? 250 : 100;
  const height = home ? 180 : 50;

  if (!previewMug) {
    const canvas =
      slot.querySelector("canvas") ?? document.createElement("canvas");
    canvas.setAttribute("aria-label", "Spinning tea mug");
    const viewer = new PicoCADViewer({
      canvas,
      fov: 15,
      resolution: { width, height },
    });
    previewMug = { canvas, viewer };
    viewer.backgroundColor = [0, 0, 0, 0];
    viewer.load(cuppaModel);

    let spin = 0;
    viewer.startDrawLoop((dt: number) => {
      spin += dt;
      viewer.setTurntableCamera(8, spin, 0.07, { x: 0, y: 0.6, z: 0 });
      viewer.setLightDirectionFromCamera();
    });
  }

  previewMug.canvas.width = width;
  previewMug.canvas.height = height;
  previewMug.viewer.setResolution(width, height);
  if (previewMug.canvas.parentElement !== slot) {
    slot.replaceChildren(previewMug.canvas);
  }
}

export function bindSiteVibePreview(
  previewEl: HTMLElement | null,
  orbit: SiteOrbClient,
): void {
  if (!previewEl) return;
  const vibeInspector = mountSiteVibeInspector(previewEl, orbit);
  orbit.view("settings").subscribe((nextSettings) => {
    if (nextSettings) {
      vibeInspector.applyRemoteSettings(nextSettings);
    }
  });
}

export function initEditorPanesLayout(): void {
  // Edit / Split / Preview view toggle + initial sessionStorage restore
  const panes = document.getElementById("cms-panes");
  const splitHandle = document.getElementById("cms-split-handle");
  const viewBtns = Array.from(
    document.querySelectorAll<HTMLButtonElement>("[data-view-btn]"),
  );
  if (panes) {
    const applyView = (mode: string, persist = true) => {
      const resolved = isMobileViewport() && mode === "split" ? "edit" : mode;
      panes.dataset.view = resolved;
      for (const btn of viewBtns) {
        btn.setAttribute(
          "aria-pressed",
          String(btn.dataset.viewBtn === resolved),
        );
      }
      if (persist) {
        try {
          sessionStorage.setItem("teacms:view", resolved);
        } catch {
          // Ignore
        }
      }
    };
    let saved: string | null = null;
    try {
      saved = sessionStorage.getItem("teacms:view");
    } catch {
      // Ignore
    }
    const initial =
      saved === "edit" || saved === "split" || saved === "preview"
        ? saved
        : isMobileViewport()
          ? "edit"
          : "split";
    applyView(initial, false);

    for (const btn of viewBtns) {
      btn.addEventListener("click", () => {
        if (btn.dataset.viewBtn) applyView(btn.dataset.viewBtn, true);
      });
    }
  }

  // Split drag handle
  if (panes && splitHandle) {
    let splitPct = 50;
    const applySplit = (pct: number, persist = true) => {
      splitPct = Math.max(20, Math.min(80, pct));
      panes.style.setProperty("--cms-split", `${splitPct.toFixed(2)}%`);
      splitHandle.setAttribute("aria-valuenow", String(Math.round(splitPct)));
      if (persist) {
        try {
          sessionStorage.setItem("teacms:split-pct", splitPct.toFixed(2));
        } catch {
          // Ignore
        }
      }
    };
    try {
      const savedPct = Number(sessionStorage.getItem("teacms:split-pct"));
      if (Number.isFinite(savedPct) && savedPct >= 20 && savedPct <= 80) {
        applySplit(savedPct, false);
      }
    } catch {
      // Ignore
    }
    let dragging = false;
    let activePointerId: number | null = null;
    splitHandle.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || isMobileViewport()) return;
      e.preventDefault();
      dragging = true;
      activePointerId = e.pointerId;
      splitHandle.dataset.dragging = "true";
      panes.dataset.resizing = "true";
      splitHandle.setPointerCapture(e.pointerId);
    });
    splitHandle.addEventListener("pointermove", (e) => {
      if (!dragging || e.pointerId !== activePointerId) return;
      const rect = panes.getBoundingClientRect();
      if (rect.width <= 0) return;
      const pct = ((e.clientX - rect.left) / rect.width) * 100;
      applySplit(pct, false);
    });
    const finishDrag = (e: PointerEvent) => {
      if (!dragging || e.pointerId !== activePointerId) return;
      dragging = false;
      activePointerId = null;
      splitHandle.dataset.dragging = "false";
      panes.dataset.resizing = "false";
      applySplit(splitPct, true);
    };
    splitHandle.addEventListener("pointerup", finishDrag);
    splitHandle.addEventListener("pointercancel", finishDrag);
    splitHandle.addEventListener("dblclick", () => applySplit(50, true));
    splitHandle.addEventListener("keydown", (e) => {
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        applySplit(splitPct - 4, true);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        applySplit(splitPct + 4, true);
      } else if (e.key === "Home" || e.key === "Enter") {
        e.preventDefault();
        applySplit(50, true);
      }
    });
  }

  // Auto-collapse mobile <details class="site-menu"> in narrow preview pane
  const previewPaneEl = document.querySelector<HTMLElement>(
    "[data-preview-pane]",
  );
  if (previewPaneEl) {
    let lastCompact: boolean | null = null;
    const syncPreviewMenus = () => {
      const width = previewPaneEl.getBoundingClientRect().width;
      if (width <= 0) return;
      const isCompact = width <= 760;
      if (isCompact === lastCompact) return;
      lastCompact = isCompact;
      for (const details of previewPaneEl.querySelectorAll<HTMLDetailsElement>(
        "details.site-menu",
      )) {
        details.open = !isCompact;
      }
    };
    syncPreviewMenus();
    if (typeof ResizeObserver !== "undefined") {
      new ResizeObserver(syncPreviewMenus).observe(previewPaneEl);
    }
  }
}
