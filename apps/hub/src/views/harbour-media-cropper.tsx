import { Button, Inline } from "@harrhy/ui/native";
import { tokens } from "@harrhy/ui/theme";
import { css, type Handle } from "remix/component";

export type HarbourCropAspect = "square" | "wide";
export type HarbourPreviewMode = "company" | "person" | "event" | "news";

const cropperWrapStyles = css({
  border: `1px solid ${tokens.border}`,
  borderRadius: "6px",
  background: tokens.canvas,
  padding: "0.7rem 0.85rem",
  display: "flex",
  flexDirection: "column",
  gap: "0.65rem",
});

const cropperHeaderStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "0.75rem",
  flexWrap: "wrap",
});

const cropperWorkspaceStyles = css({
  display: "grid",
  gridTemplateColumns: "minmax(0, 1.15fr) minmax(0, 0.85fr)",
  gap: "0.85rem",
  alignItems: "start",
  paddingTop: "0.55rem",
  borderTop: `1px solid ${tokens.border}`,
  "@media (max-width: 40rem)": {
    gridTemplateColumns: "1fr",
  },
});

const canvasStageStyles = css({
  position: "relative",
  width: "100%",
  borderRadius: "6px",
  border: `1px solid ${tokens.border}`,
  overflow: "hidden",
  cursor: "grab",
  userSelect: "none",
  touchAction: "none",
  backgroundImage:
    "linear-gradient(45deg, #e7e5e0 25%, transparent 25%), linear-gradient(-45deg, #e7e5e0 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #e7e5e0 75%), linear-gradient(-45deg, transparent 75%, #e7e5e0 75%)",
  backgroundSize: "14px 14px",
  backgroundPosition: "0 0, 0 7px, 7px -7px, -7px 0",
  backgroundColor: "#f7f6f3",
  "&:active": {
    cursor: "grabbing",
  },
});

const previewPaneStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: "0.6rem",
  padding: "0.65rem",
  borderRadius: "6px",
  border: `1px solid ${tokens.border}`,
  background: "#fbfaf7",
});

const previewCardStyles = css({
  border: `1px solid ${tokens.border}`,
  borderRadius: "6px",
  background: "#ffffff",
  overflow: "hidden",
});

const controlLabelStyles = css({
  fontSize: "0.68rem",
  fontFamily: tokens.font.mono,
  textTransform: "uppercase",
  letterSpacing: "0.05em",
  color: tokens.muted,
});

const chipBtnStyles = css({
  appearance: "none",
  border: `1px solid ${tokens.border}`,
  background: tokens.surface,
  color: tokens.ink,
  borderRadius: "4px",
  padding: "0.18rem 0.48rem",
  fontSize: "0.72rem",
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
    const outW = isWide ? 1200 : 512;
    const outH = isWide ? 675 : 512;
    const stageW = isWide ? 310 : 184;
    const stageH = isWide ? 174 : 184;
    const label = p.label ?? (isWide ? "Cover Image" : "Logo / Photo");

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

        <div mix={cropperHeaderStyles}>
          <div style="display:flex;align-items:center;gap:0.65rem;min-width:0">
            <span
              data-crop-current-thumb="1"
              style={`width:${isWide ? "3.6rem" : "2.4rem"};height:2.4rem;border-radius:5px;border:1px solid var(--hui-border);background:#fff;display:inline-flex;align-items:center;justify-content:center;overflow:hidden;flex-shrink:0`}
            >
              {p.currentUrl ? (
                <img
                  src={p.currentUrl}
                  alt={p.previewTitle}
                  style={`width:100%;height:100%;object-fit:${isWide || p.previewMode === "person" ? "cover" : "contain"};padding:${isWide || p.previewMode === "person" ? "0" : "2px"};display:block`}
                />
              ) : (
                <span style="font-size:0.68rem;font-family:var(--hui-font-mono);color:var(--hui-muted)">
                  None
                </span>
              )}
            </span>
            <div style="min-width:0">
              <div style="font-size:0.8rem;font-weight:600">{label}</div>
              <div
                data-crop-status="1"
                style="font-size:0.72rem;color:var(--hui-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:16rem"
              >
                {p.currentUrl
                  ? p.currentUrl.startsWith("/media/")
                    ? "Uploaded to Silicon Harbour"
                    : "Current image set"
                  : "No image uploaded yet"}
              </div>
            </div>
          </div>

          <Inline>
            <label
              style="display:inline-flex;align-items:center;gap:0.35rem;padding:0.3rem 0.65rem;border-radius:4px;border:1px solid var(--hui-border);background:var(--hui-surface);color:var(--hui-ink);font-size:0.78rem;font-weight:500;cursor:pointer"
              data-crop-drop-label="1"
            >
              <span>Choose Image</span>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
                data-crop-file="1"
                style="display:none"
              />
            </label>
            {!p.defaultOpen && (
              <button
                type="button"
                mix={chipBtnStyles}
                data-crop-toggle="1"
                style="padding:0.3rem 0.6rem;font-size:0.78rem"
              >
                {p.currentUrl ? "Crop / Preview" : "Open Cropper"}
              </button>
            )}
            {p.inputName && p.currentUrl && (
              <button
                type="button"
                mix={chipBtnStyles}
                data-crop-clear="1"
                style="padding:0.3rem 0.55rem;font-size:0.76rem;color:var(--hui-muted)"
              >
                Clear
              </button>
            )}
          </Inline>
        </div>

        <div
          mix={cropperWorkspaceStyles}
          data-crop-workspace="1"
          style={p.defaultOpen ? undefined : "display:none"}
        >
          {/* Left: Interactive Pan & Zoom Canvas */}
          <div style="display:flex;flex-direction:column;gap:0.55rem;min-width:0">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:0.5rem">
              <span mix={controlLabelStyles}>
                Drag to pan · Scroll to zoom ({isWide ? "16:9" : "1:1"})
              </span>
              <span
                data-crop-zoom-readout="1"
                style="font-size:0.7rem;font-family:var(--hui-font-mono);color:var(--hui-muted)"
              >
                100%
              </span>
            </div>

            <div
              mix={canvasStageStyles}
              data-crop-stage="1"
              style={`aspect-ratio:${isWide ? "16 / 9" : "1 / 1"};max-width:${stageW}px`}
            >
              <canvas
                data-crop-canvas="1"
                width={stageW * 2}
                height={stageH * 2}
                style="width:100%;height:100%;display:block"
              />
            </div>

            <div style="display:flex;align-items:center;gap:0.5rem">
              <span style="font-size:0.72rem;color:var(--hui-muted)">Zoom</span>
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

            <div style="display:flex;align-items:center;justify-content:space-between;gap:0.45rem;flex-wrap:wrap">
              <div style="display:flex;align-items:center;gap:0.3rem;flex-wrap:wrap">
                <button
                  type="button"
                  mix={chipBtnStyles}
                  data-crop-action="fit"
                >
                  Fit
                </button>
                <button
                  type="button"
                  mix={chipBtnStyles}
                  data-crop-action="fill"
                >
                  Fill
                </button>
                <button
                  type="button"
                  mix={chipBtnStyles}
                  data-crop-action="reset"
                >
                  Reset
                </button>
              </div>
              <div style="display:flex;align-items:center;gap:0.28rem">
                <span style="font-size:0.7rem;color:var(--hui-muted)">Bg:</span>
                <button
                  type="button"
                  mix={chipBtnStyles}
                  data-crop-bg="transparent"
                  data-active="true"
                >
                  None
                </button>
                <button
                  type="button"
                  mix={chipBtnStyles}
                  data-crop-bg="#ffffff"
                >
                  White
                </button>
                <button
                  type="button"
                  mix={chipBtnStyles}
                  data-crop-bg="#18181b"
                >
                  Dark
                </button>
              </div>
            </div>

            <div style="display:flex;align-items:center;gap:0.5rem;flex-wrap:wrap;padding-top:0.15rem">
              <Button type="button" variant="primary" data-crop-upload="1">
                {p.replaceKey ? "Save Replacement Image" : "Upload & Apply"}
              </Button>
              <span
                data-crop-upload-msg="1"
                style="font-size:0.74rem;color:var(--hui-muted)"
              />
            </div>
          </div>

          {/* Right: Live In-Context Silicon Harbour Preview */}
          <div mix={previewPaneStyles}>
            <span mix={controlLabelStyles}>Live Site Preview</span>

            {isWide ? (
              <>
                <div mix={previewCardStyles}>
                  <div style="aspect-ratio:16/9;background:#f0eee9;overflow:hidden">
                    <img
                      data-crop-preview="1"
                      src={p.currentUrl ?? ""}
                      alt=""
                      style="width:100%;height:100%;object-fit:cover;display:block"
                    />
                  </div>
                  <div style="padding:0.55rem 0.65rem">
                    <div style="font-size:0.82rem;font-weight:650;line-height:1.25">
                      {p.previewTitle || "Untitled"}
                    </div>
                    {p.previewMeta && (
                      <div style="font-size:0.72rem;color:var(--hui-muted);margin-top:0.12rem">
                        {p.previewMeta}
                      </div>
                    )}
                  </div>
                </div>
                <div
                  mix={previewCardStyles}
                  style="display:flex;align-items:center;gap:0.55rem;padding:0.45rem 0.55rem"
                >
                  <img
                    data-crop-preview="1"
                    src={p.currentUrl ?? ""}
                    alt=""
                    style="width:2.5rem;height:1.75rem;border-radius:4px;object-fit:cover;background:#f0eee9;flex-shrink:0"
                  />
                  <div style="min-width:0">
                    <div style="font-size:0.76rem;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
                      {p.previewTitle || "Compact list view"}
                    </div>
                    <div style="font-size:0.68rem;color:var(--hui-muted)">
                      List thumbnail
                    </div>
                  </div>
                </div>
              </>
            ) : (
              <>
                <div
                  mix={previewCardStyles}
                  style="padding:0.7rem;display:flex;align-items:center;gap:0.7rem"
                >
                  <img
                    data-crop-preview="1"
                    src={p.currentUrl ?? ""}
                    alt=""
                    style={`width:3.4rem;height:3.4rem;border-radius:${p.previewMode === "person" ? "999px" : "8px"};border:1px solid var(--hui-border);object-fit:cover;background:#fff;flex-shrink:0`}
                  />
                  <div style="min-width:0">
                    <div style="font-size:0.86rem;font-weight:650;line-height:1.25">
                      {p.previewTitle || "Directory Listing"}
                    </div>
                    <div style="font-size:0.72rem;color:var(--hui-muted);margin-top:0.12rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
                      {p.previewMeta || "siliconharbour.dev/directory"}
                    </div>
                  </div>
                </div>
                <div
                  mix={previewCardStyles}
                  style="padding:0.48rem 0.6rem;display:flex;align-items:center;gap:0.55rem"
                >
                  <img
                    data-crop-preview="1"
                    src={p.currentUrl ?? ""}
                    alt=""
                    style={`width:2rem;height:2rem;border-radius:${p.previewMode === "person" ? "999px" : "5px"};border:1px solid var(--hui-border);object-fit:cover;background:#fff;flex-shrink:0`}
                  />
                  <div style="min-width:0">
                    <div style="font-size:0.76rem;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
                      {p.previewMode === "person"
                        ? p.previewTitle || "Person"
                        : "Senior Software Engineer"}
                    </div>
                    <div style="font-size:0.68rem;color:var(--hui-muted)">
                      {p.previewTitle || "Company"} · Job / list icon
                    </div>
                  </div>
                </div>
              </>
            )}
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
    const initialUrl = root.getAttribute("data-current-url") || "";

    const workspace = root.querySelector("[data-crop-workspace]");
    const toggleBtn = root.querySelector("[data-crop-toggle]");
    const clearBtn = root.querySelector("[data-crop-clear]");
    const fileInput = root.querySelector("[data-crop-file]");
    const hiddenInput = root.querySelector("[data-crop-input]");
    const statusEl = root.querySelector("[data-crop-status]");
    const thumbEl = root.querySelector("[data-crop-current-thumb]");
    const canvas = root.querySelector("[data-crop-canvas]");
    const zoomInput = root.querySelector("[data-crop-zoom]");
    const zoomReadout = root.querySelector("[data-crop-zoom-readout]");
    const uploadBtn = root.querySelector("[data-crop-upload]");
    const uploadMsg = root.querySelector("[data-crop-upload-msg]");
    const previewImgs = Array.from(root.querySelectorAll("[data-crop-preview]"));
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
    let dirty = false;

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
      if (zoomReadout) {
        const pct = img ? Math.round((zoom / Math.min(canvas.width / img.naturalWidth, canvas.height / img.naturalHeight)) * 100) : 100;
        zoomReadout.textContent = pct + "%";
      }
      if (img) {
        try {
          const dataUrl = canvas.toDataURL("image/webp", 0.82);
          for (const pImg of previewImgs) {
            if (pImg instanceof HTMLImageElement) pImg.src = dataUrl;
          }
        } catch {
          // Cross-origin image tainted canvas before re-upload; preview keeps URL
        }
      }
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
        dirty = Boolean(fromUserFile);
        fitImage(outW === outH ? "fit" : "fill");
      };
      next.onerror = () => {
        if (uploadMsg) uploadMsg.textContent = "Choose a local image file to crop & upload.";
      };
      next.src = resolved;
    }

    function openWorkspace() {
      if (workspace instanceof HTMLElement) workspace.style.display = "";
      if (!img && initialUrl) loadSrc(initialUrl, false);
    }

    if (toggleBtn) {
      toggleBtn.addEventListener("click", () => {
        if (!(workspace instanceof HTMLElement)) return;
        const hidden = workspace.style.display === "none";
        if (hidden) openWorkspace();
        else workspace.style.display = "none";
      });
    }

    if (workspace instanceof HTMLElement && workspace.style.display !== "none" && initialUrl) {
      loadSrc(initialUrl, false);
    }

    if (clearBtn && hiddenInput instanceof HTMLInputElement) {
      clearBtn.addEventListener("click", () => {
        hiddenInput.value = "";
        img = null;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        if (thumbEl) thumbEl.innerHTML = '<span style="font-size:0.68rem;font-family:var(--hui-font-mono);color:var(--hui-muted)">None</span>';
        if (statusEl) statusEl.textContent = "Cleared (save form to apply)";
      });
    }

    function handleFile(file) {
      if (!file) return;
      openWorkspace();
      const objUrl = URL.createObjectURL(file);
      loadSrc(objUrl, true);
      if (uploadMsg) uploadMsg.textContent = file.name + " ready — click Upload & Apply";
    }

    if (fileInput instanceof HTMLInputElement) {
      fileInput.addEventListener("change", () => {
        const f = fileInput.files && fileInput.files[0];
        if (f) handleFile(f);
      });
    }

    root.addEventListener("dragover", (e) => {
      e.preventDefault();
    });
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
      dirty = true;
      draw();
    });
    const endDrag = () => { dragging = false; };
    canvas.addEventListener("pointerup", endDrag);
    canvas.addEventListener("pointercancel", endDrag);

    canvas.addEventListener("wheel", (e) => {
      if (!img) return;
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.08 : 0.92;
      zoom = Math.max(0.1, Math.min(8, zoom * factor));
      if (zoomInput instanceof HTMLInputElement) zoomInput.value = String(zoom);
      dirty = true;
      draw();
    }, { passive: false });

    if (zoomInput instanceof HTMLInputElement) {
      zoomInput.addEventListener("input", () => {
        zoom = Number(zoomInput.value) || 1;
        dirty = true;
        draw();
      });
    }

    root.querySelectorAll("[data-crop-action]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const act = btn.getAttribute("data-crop-action");
        if (act === "fit") fitImage("fit");
        else if (act === "fill") fitImage("fill");
        else { panX = 0; panY = 0; fitImage(outW === outH ? "fit" : "fill"); }
        dirty = true;
      });
    });

    root.querySelectorAll("[data-crop-bg]").forEach((btn) => {
      btn.addEventListener("click", () => {
        bg = btn.getAttribute("data-crop-bg") || "transparent";
        root.querySelectorAll("[data-crop-bg]").forEach((b) => {
          if (b === btn) b.setAttribute("data-active", "true");
          else b.removeAttribute("data-active");
        });
        dirty = true;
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
        if (uploadMsg) uploadMsg.textContent = "Uploading…";
        try {
          const outCanvas = document.createElement("canvas");
          outCanvas.width = outW;
          outCanvas.height = outH;
          const outCtx = outCanvas.getContext("2d");
          if (!outCtx) throw new Error("Canvas unavailable");
          renderToCanvas(outCtx, outW, outH);
          const blob = await new Promise((resolve, reject) => {
            outCanvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not export image"))), "image/webp", 0.9);
          });
          const fd = new FormData();
          fd.append("file", blob, slug + ".webp");
          fd.append("folder", folder);
          fd.append("slug", slug);
          if (replaceKey) fd.append("replace_key", replaceKey);
          const res = await fetch(uploadPath, { method: "POST", body: fd });
          const json = await res.json();
          if (!res.ok) throw new Error(json.error || "Upload failed");
          if (hiddenInput instanceof HTMLInputElement) {
            hiddenInput.value = json.url;
          }
          if (thumbEl) {
            thumbEl.innerHTML = '<img src="' + json.url + '?v=' + Date.now() + '" alt="" style="width:100%;height:100%;object-fit:cover;display:block" />';
          }
          if (statusEl) statusEl.textContent = "Uploaded ✓ — save form to keep";
          if (uploadMsg) uploadMsg.textContent = replaceKey ? "Replaced ✓" : "Uploaded ✓";
          dirty = false;
          if (replaceKey) {
            window.location.reload();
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
