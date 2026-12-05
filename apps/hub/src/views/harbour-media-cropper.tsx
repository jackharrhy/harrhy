import { Button, Inline } from "@harrhy/ui/native";
import { tokens } from "@harrhy/ui/theme";
import { css, type Handle } from "remix/component";

export type HarbourCropAspect = "square" | "wide";
export type HarbourPreviewMode = "company" | "person" | "event" | "news";

const cropperWrapStyles = css({
  border: `1px solid ${tokens.border}`,
  borderRadius: "6px",
  background: tokens.canvas,
  padding: "0.65rem 0.8rem",
  display: "flex",
  flexDirection: "column",
  gap: "0.6rem",
});

const compactRowStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "0.75rem",
  flexWrap: "wrap",
});

const expandedGridStyles = css({
  display: "grid",
  gridTemplateColumns: "auto minmax(0, 1fr)",
  gap: "0.9rem",
  alignItems: "center",
  "@media (max-width: 36rem)": {
    gridTemplateColumns: "1fr",
  },
});

const canvasStageStyles = css({
  position: "relative",
  borderRadius: "6px",
  border: `1px solid ${tokens.border}`,
  overflow: "hidden",
  cursor: "grab",
  userSelect: "none",
  touchAction: "none",
  backgroundImage:
    "linear-gradient(45deg, #e7e5e0 25%, transparent 25%), linear-gradient(-45deg, #e7e5e0 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #e7e5e0 75%), linear-gradient(-45deg, transparent 75%, #e7e5e0 75%)",
  backgroundSize: "12px 12px",
  backgroundPosition: "0 0, 0 6px, 6px -6px, -6px 0",
  backgroundColor: "#f7f6f3",
  "&:active": {
    cursor: "grabbing",
  },
});

const chipBtnStyles = css({
  appearance: "none",
  border: `1px solid ${tokens.border}`,
  background: tokens.surface,
  color: tokens.ink,
  borderRadius: "4px",
  padding: "0.2rem 0.5rem",
  fontSize: "0.74rem",
  fontFamily: tokens.font.ui,
  cursor: "pointer",
  "&[data-active='true']": {
    background: tokens.ink,
    color: tokens.surface,
    borderColor: tokens.ink,
  },
});

export function HarbourImageField(
  handle: Handle<{
    inputName?: string;
    currentUrl?: string | null;
    folder: "entities" | "events" | "news";
    slug: string;
    aspect: HarbourCropAspect;
    previewMode: HarbourPreviewMode;
    previewTitle: string;
    previewMeta?: string;
    replaceKey?: string;
    defaultOpen?: boolean;
    uploadPath?: string;
    label?: string;
  }>,
) {
  return () => {
    const p = handle.props;
    const isWide = p.aspect === "wide";
    const isPerson = p.previewMode === "person";
    const outW = isWide ? 1200 : 512;
    const outH = isWide ? 675 : 512;
    const stageW = isWide ? 240 : 148;
    const stageH = isWide ? 135 : 148;

    return (
      <div
        mix={cropperWrapStyles}
        data-harbour-cropper="1"
        data-upload-path={p.uploadPath ?? "/manage/upload"}
        data-folder={p.folder}
        data-slug={p.slug}
        data-replace-key={p.replaceKey ?? ""}
        data-out-w={String(outW)}
        data-out-h={String(outH)}
        data-current-url={p.currentUrl ?? ""}
      >
        {p.inputName && (
          <input
            type="hidden"
            name={p.inputName}
            value={p.currentUrl ?? ""}
            data-crop-input="1"
          />
        )}

        {/* Collapsed View: ONE logo/image + simple actions */}
        <div
          mix={compactRowStyles}
          data-crop-compact="1"
          style={p.defaultOpen ? "display:none" : undefined}
        >
          <div style="display:flex;align-items:center;gap:0.75rem;min-width:0">
            <span
              data-crop-current-thumb="1"
              style={`width:${isWide ? "5.2rem" : "3.25rem"};height:${isWide ? "2.95rem" : "3.25rem"};border-radius:${isPerson ? "999px" : "6px"};border:1px solid var(--hui-border);background:#fff;display:inline-flex;align-items:center;justify-content:center;overflow:hidden;flex-shrink:0`}
            >
              {p.currentUrl ? (
                <img
                  src={p.currentUrl}
                  alt={p.previewTitle}
                  style={`width:100%;height:100%;object-fit:${isWide || isPerson ? "cover" : "contain"};padding:${isWide || isPerson ? "0" : "3px"};display:block`}
                />
              ) : (
                <span style="font-size:0.7rem;font-family:var(--hui-font-mono);color:var(--hui-muted)">
                  {(p.previewTitle || "SH").slice(0, 2).toUpperCase()}
                </span>
              )}
            </span>
            <div style="min-width:0">
              <div style="font-size:0.82rem;font-weight:600">
                {p.label ?? (isWide ? "Cover Image" : "Image")}
              </div>
              <div
                data-crop-status="1"
                style="font-size:0.74rem;color:var(--hui-muted)"
              >
                {p.currentUrl ? "Drop a file or crop" : "Drop a file to upload"}
              </div>
            </div>
          </div>

          <Inline>
            <label style="display:inline-flex;align-items:center;padding:0.28rem 0.6rem;border-radius:4px;border:1px solid var(--hui-border);background:var(--hui-surface);color:var(--hui-ink);font-size:0.78rem;font-weight:500;cursor:pointer">
              <span>Upload</span>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
                data-crop-file="1"
                style="display:none"
              />
            </label>
            {p.currentUrl && (
              <button
                type="button"
                mix={chipBtnStyles}
                data-crop-open="1"
                style="padding:0.28rem 0.6rem;font-size:0.78rem"
              >
                Crop
              </button>
            )}
            {p.inputName && p.currentUrl && (
              <button
                type="button"
                mix={chipBtnStyles}
                data-crop-clear="1"
                style="padding:0.28rem 0.5rem;font-size:0.76rem;color:var(--hui-muted)"
              >
                Remove
              </button>
            )}
          </Inline>
        </div>

        {/* Expanded View: replaces the thumbnail with ONE interactive canvas + KISS controls */}
        <div
          mix={expandedGridStyles}
          data-crop-workspace="1"
          style={p.defaultOpen ? undefined : "display:none"}
        >
          <div
            mix={canvasStageStyles}
            style={`width:${stageW}px;height:${stageH}px;border-radius:${isPerson ? "999px" : "6px"}`}
          >
            <canvas
              data-crop-canvas="1"
              width={stageW * 2}
              height={stageH * 2}
              style="width:100%;height:100%;display:block"
            />
          </div>

          <div style="display:flex;flex-direction:column;gap:0.55rem;min-width:0">
            <div style="display:flex;align-items:center;gap:0.5rem">
              <span style="font-size:0.74rem;color:var(--hui-muted)">Zoom</span>
              <input
                type="range"
                min="0.35"
                max="3"
                step="0.02"
                value="1"
                data-crop-zoom="1"
                style="flex:1;accent-color:var(--hui-ink)"
              />
            </div>

            <div style="display:flex;align-items:center;gap:0.3rem;flex-wrap:wrap">
              <button type="button" mix={chipBtnStyles} data-crop-action="fit">
                Fit
              </button>
              <button type="button" mix={chipBtnStyles} data-crop-action="fill">
                Fill
              </button>
              <span style="width:0.35rem" />
              <button
                type="button"
                mix={chipBtnStyles}
                data-crop-bg="transparent"
                data-active="true"
              >
                Clear Bg
              </button>
              <button type="button" mix={chipBtnStyles} data-crop-bg="#ffffff">
                White
              </button>
              <button type="button" mix={chipBtnStyles} data-crop-bg="#18181b">
                Dark
              </button>
            </div>

            <div style="display:flex;align-items:center;gap:0.45rem;flex-wrap:wrap">
              <Button type="button" variant="primary" data-crop-upload="1">
                {p.replaceKey ? "Save Image" : "Apply"}
              </Button>
              <label style="display:inline-flex;align-items:center;padding:0.28rem 0.55rem;border-radius:4px;border:1px solid var(--hui-border);background:var(--hui-surface);color:var(--hui-ink);font-size:0.76rem;cursor:pointer">
                <span>Replace…</span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
                  data-crop-file-alt="1"
                  style="display:none"
                />
              </label>
              {!p.defaultOpen && (
                <button
                  type="button"
                  mix={chipBtnStyles}
                  data-crop-cancel="1"
                  style="padding:0.28rem 0.55rem;font-size:0.76rem;color:var(--hui-muted)"
                >
                  Done
                </button>
              )}
              <span
                data-crop-upload-msg="1"
                style="font-size:0.72rem;color:var(--hui-muted)"
              />
            </div>
          </div>
        </div>
      </div>
    );
  };
}

export const HARBOUR_CROPPER_SCRIPT = `(() => {
  document.querySelectorAll("[data-harbour-cropper]").forEach((root) => {
    const uploadPath = root.getAttribute("data-upload-path") || "/manage/upload";
    const folder = root.getAttribute("data-folder") || "entities";
    const slug = root.getAttribute("data-slug") || "image";
    const replaceKey = root.getAttribute("data-replace-key") || "";
    const outW = Number(root.getAttribute("data-out-w") || "512");
    const outH = Number(root.getAttribute("data-out-h") || "512");
    let currentUrl = root.getAttribute("data-current-url") || "";

    const compact = root.querySelector("[data-crop-compact]");
    const workspace = root.querySelector("[data-crop-workspace]");
    const openBtn = root.querySelector("[data-crop-open]");
    const cancelBtn = root.querySelector("[data-crop-cancel]");
    const clearBtn = root.querySelector("[data-crop-clear]");
    const fileInputs = root.querySelectorAll("[data-crop-file], [data-crop-file-alt]");
    const hiddenInput = root.querySelector("[data-crop-input]");
    const statusEl = root.querySelector("[data-crop-status]");
    const thumbEl = root.querySelector("[data-crop-current-thumb]");
    const canvas = root.querySelector("[data-crop-canvas]");
    const zoomInput = root.querySelector("[data-crop-zoom]");
    const uploadBtn = root.querySelector("[data-crop-upload]");
    const uploadMsg = root.querySelector("[data-crop-upload-msg]");
    if (!(canvas instanceof HTMLCanvasElement)) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let img = null;
    let zoom = 1;
    let panX = 0;
    let panY = 0;
    let bg = "transparent";
    let dragging = false;
    let startX = 0;
    let startY = 0;
    let basePanX = 0;
    let basePanY = 0;

    function fitImage(mode) {
      if (!img) return;
      const cw = canvas.width;
      const ch = canvas.height;
      const scaleX = cw / img.naturalWidth;
      const scaleY = ch / img.naturalHeight;
      zoom = mode === "fill" ? Math.max(scaleX, scaleY) : Math.min(scaleX, scaleY);
      panX = 0;
      panY = 0;
      if (zoomInput instanceof HTMLInputElement) {
        const minZ = Math.min(0.2, zoom * 0.4);
        const maxZ = Math.max(3, zoom * 3);
        zoomInput.min = String(minZ);
        zoomInput.max = String(maxZ);
        zoomInput.step = String((maxZ - minZ) / 140);
        zoomInput.value = String(zoom);
      }
      draw();
    }

    function renderToCanvas(targetCtx, w, h) {
      targetCtx.clearRect(0, 0, w, h);
      if (bg !== "transparent") {
        targetCtx.fillStyle = bg;
        targetCtx.fillRect(0, 0, w, h);
      }
      if (!img) return;
      const ratio = w / canvas.width;
      const drawW = img.naturalWidth * zoom * ratio;
      const drawH = img.naturalHeight * zoom * ratio;
      const dx = (w - drawW) / 2 + panX * ratio;
      const dy = (h - drawH) / 2 + panY * ratio;
      targetCtx.imageSmoothingEnabled = true;
      targetCtx.imageSmoothingQuality = "high";
      targetCtx.drawImage(img, dx, dy, drawW, drawH);
    }

    function draw() {
      renderToCanvas(ctx, canvas.width, canvas.height);
    }

    function loadSrc(src, fromUserFile) {
      if (!src) return;
      const next = new Image();
      let resolved = src;
      if (!fromUserFile && src.startsWith("https://siliconharbour.dev/")) {
        resolved = "/manage/image-proxy?url=" + encodeURIComponent(src);
      } else if (!fromUserFile) {
        next.crossOrigin = "anonymous";
      }
      next.onload = () => {
        img = next;
        fitImage(outW === outH ? "fit" : "fill");
      };
      next.onerror = () => {
        if (uploadMsg) uploadMsg.textContent = "Choose a file to crop.";
      };
      next.src = resolved;
    }

    function openWorkspace() {
      if (compact instanceof HTMLElement) compact.style.display = "none";
      if (workspace instanceof HTMLElement) workspace.style.display = "";
      if (!img && currentUrl) loadSrc(currentUrl, false);
    }

    function closeWorkspace() {
      if (workspace instanceof HTMLElement) workspace.style.display = "none";
      if (compact instanceof HTMLElement) compact.style.display = "";
    }

    if (openBtn) openBtn.addEventListener("click", openWorkspace);
    if (cancelBtn) cancelBtn.addEventListener("click", closeWorkspace);

    if (workspace instanceof HTMLElement && workspace.style.display !== "none" && currentUrl) {
      loadSrc(currentUrl, false);
    }

    if (clearBtn && hiddenInput instanceof HTMLInputElement) {
      clearBtn.addEventListener("click", () => {
        hiddenInput.value = "";
        currentUrl = "";
        img = null;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        if (thumbEl) thumbEl.innerHTML = '<span style="font-size:0.7rem;font-family:var(--hui-font-mono);color:var(--hui-muted)">-</span>';
        if (statusEl) statusEl.textContent = "Removed (save to apply)";
      });
    }

    function handleFile(file) {
      if (!file) return;
      openWorkspace();
      loadSrc(URL.createObjectURL(file), true);
      if (uploadMsg) uploadMsg.textContent = "Drag to pan, then click Apply";
    }

    fileInputs.forEach((input) => {
      if (input instanceof HTMLInputElement) {
        input.addEventListener("change", () => {
          const f = input.files && input.files[0];
          if (f) handleFile(f);
        });
      }
    });

    root.addEventListener("dragover", (e) => e.preventDefault());
    root.addEventListener("drop", (e) => {
      e.preventDefault();
      const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f && f.type.startsWith("image/")) handleFile(f);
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
    const endDrag = () => { dragging = false; };
    canvas.addEventListener("pointerup", endDrag);
    canvas.addEventListener("pointercancel", endDrag);

    canvas.addEventListener("wheel", (e) => {
      if (!img) return;
      e.preventDefault();
      zoom = Math.max(0.1, Math.min(8, zoom * (e.deltaY < 0 ? 1.08 : 0.92)));
      if (zoomInput instanceof HTMLInputElement) zoomInput.value = String(zoom);
      draw();
    }, { passive: false });

    if (zoomInput instanceof HTMLInputElement) {
      zoomInput.addEventListener("input", () => {
        zoom = Number(zoomInput.value) || 1;
        draw();
      });
    }

    root.querySelectorAll("[data-crop-action]").forEach((btn) => {
      btn.addEventListener("click", () => {
        fitImage(btn.getAttribute("data-crop-action") === "fill" ? "fill" : "fit");
      });
    });

    root.querySelectorAll("[data-crop-bg]").forEach((btn) => {
      btn.addEventListener("click", () => {
        bg = btn.getAttribute("data-crop-bg") || "transparent";
        root.querySelectorAll("[data-crop-bg]").forEach((b) => {
          if (b === btn) b.setAttribute("data-active", "true");
          else b.removeAttribute("data-active");
        });
        draw();
      });
    });

    if (uploadBtn instanceof HTMLButtonElement) {
      uploadBtn.addEventListener("click", async () => {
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
          const blob = await new Promise((resolve, reject) => {
            outCanvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Export failed"))), "image/webp", 0.9);
          });
          const fd = new FormData();
          fd.append("file", blob, slug + ".webp");
          fd.append("folder", folder);
          fd.append("slug", slug);
          if (replaceKey) fd.append("replace_key", replaceKey);
          const res = await fetch(uploadPath, { method: "POST", body: fd });
          const json = await res.json();
          if (!res.ok) throw new Error(json.error || "Upload failed");
          currentUrl = json.url;
          if (hiddenInput instanceof HTMLInputElement) hiddenInput.value = json.url;
          if (thumbEl) {
            thumbEl.innerHTML = '<img src="' + json.url + '?v=' + Date.now() + '" alt="" style="width:100%;height:100%;object-fit:cover;display:block" />';
          }
          if (statusEl) statusEl.textContent = "Updated. Save the form to keep.";
          if (uploadMsg) uploadMsg.textContent = "Saved";
          if (replaceKey) {
            window.location.reload();
          } else {
            closeWorkspace();
          }
        } catch (err) {
          if (uploadMsg) uploadMsg.textContent = err instanceof Error ? err.message : "Upload failed";
        } finally {
          uploadBtn.disabled = false;
        }
      });
    }
  });
})();`;
