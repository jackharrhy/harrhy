import { FileDropzone } from "@harrhy/ui/interactive";
import { Button } from "@harrhy/ui/native";
import { tokens } from "@harrhy/ui/theme";
import {
  clientEntry,
  css,
  navigate,
  on,
  ref,
  type Handle,
} from "remix/component";
import {
  createCropStageController,
  HARBOUR_MANAGE_CLIENT_URL,
  type CropBg,
} from "../../client/harbour-manage/media-cropper.ts";

type HarbourCropAspect = "square" | "wide";
type HarbourPreviewMode = "company" | "person" | "event" | "news";

interface HarbourImageFieldProps {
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
}

const IMAGE_ACCEPT = "image/png,image/jpeg,image/webp,image/gif,image/avif";

const cropperWrapStyles = css({
  border: `1px solid ${tokens.border}`,
  borderRadius: "0px",
  background: "var(--sh-soft, var(--hui-canvas))",
  padding: "0.75rem 0.9rem",
  display: "flex",
  flexDirection: "column",
  gap: "0.65rem",
});

const compactRowStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "0.75rem",
  flexWrap: "wrap",
});

const compactLeadStyles = css({
  display: "flex",
  alignItems: "center",
  gap: "1rem",
  minWidth: 0,
});

const thumbBoxStyles = css({
  borderRadius: "0px",
  border: `1px solid ${tokens.border}`,
  background: "#ffffff",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  overflow: "hidden",
  flexShrink: 0,
});

const monogramStyles = css({
  fontSize: "1.1rem",
  fontWeight: 600,
  color: "var(--sh-heading, var(--hui-muted))",
});

const removedPlaceholderStyles = css({
  fontSize: "0.7rem",
  fontFamily: tokens.font.mono,
  color: tokens.muted,
});

const metaColStyles = css({
  minWidth: 0,
});

const fieldTitleStyles = css({
  fontSize: "0.82rem",
  fontWeight: 600,
  color: "var(--sh-heading, var(--hui-ink))",
});

const statusTextStyles = css({
  fontSize: "0.75rem",
  color: tokens.muted,
});

const compactActionsStyles = css({
  display: "flex",
  alignItems: "center",
  gap: "0.4rem",
  flexWrap: "wrap",
});

const fileUploadLabelStyles = css({
  display: "inline-flex",
  alignItems: "center",
  padding: "0.28rem 0.65rem",
  border: `1px solid ${tokens.border}`,
  background: tokens.surface,
  color: "var(--sh-heading, var(--hui-ink))",
  fontSize: "0.78rem",
  fontWeight: 600,
  cursor: "pointer",
  transition: "background-color 120ms ease, border-color 120ms ease",
  "&:hover": {
    background: "var(--sh-tint, var(--hui-hover-surface))",
  },
});

const replaceUploadLabelStyles = css({
  display: "inline-flex",
  alignItems: "center",
  padding: "0.32rem 0.65rem",
  border: `1px solid ${tokens.border}`,
  background: tokens.surface,
  color: "var(--sh-heading, var(--hui-ink))",
  fontSize: "0.76rem",
  fontWeight: 600,
  cursor: "pointer",
  transition: "background-color 120ms ease, border-color 120ms ease",
  "&:hover": {
    background: "var(--sh-tint, var(--hui-hover-surface))",
  },
});

const hiddenFileInputStyles = css({
  display: "none",
});

const expandedGridStyles = css({
  display: "grid",
  gridTemplateColumns: "auto minmax(0, 1fr)",
  gap: "0.95rem",
  alignItems: "center",
  "@media (max-width: 36rem)": {
    gridTemplateColumns: "1fr",
  },
});

const canvasStageStyles = css({
  position: "relative",
  borderRadius: "0px",
  border: `1px solid ${tokens.border}`,
  overflow: "hidden",
  cursor: "grab",
  userSelect: "none",
  touchAction: "none",
  backgroundImage:
    "linear-gradient(45deg, #e5e7eb 25%, transparent 25%), linear-gradient(-45deg, #e5e7eb 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #e5e7eb 75%), linear-gradient(-45deg, transparent 75%, #e5e7eb 75%)",
  backgroundSize: "12px 12px",
  backgroundPosition: "0 0, 0 6px, 6px -6px, -6px 0",
  backgroundColor: "#f8fafc",
  "&:active": {
    cursor: "grabbing",
  },
});

const canvasElStyles = css({
  width: "100%",
  height: "100%",
  display: "block",
});

const workspaceControlsStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: "0.55rem",
  minWidth: 0,
});

const zoomRowStyles = css({
  display: "flex",
  alignItems: "center",
  gap: "0.5rem",
});

const zoomLabelStyles = css({
  fontSize: "0.75rem",
  fontWeight: 500,
  color: tokens.muted,
});

const zoomRangeStyles = css({
  flex: 1,
  accentColor: tokens.accent,
});

const chipsRowStyles = css({
  display: "flex",
  alignItems: "center",
  gap: "0.3rem",
  flexWrap: "wrap",
});

const chipsSpacerStyles = css({
  width: "0.35rem",
});

const workspaceFooterRowStyles = css({
  display: "flex",
  alignItems: "center",
  gap: "0.45rem",
  flexWrap: "wrap",
});

const uploadMsgStyles = css({
  fontSize: "0.74rem",
  color: tokens.muted,
});

const chipBtnStyles = css({
  appearance: "none",
  border: `1px solid ${tokens.border}`,
  background: tokens.surface,
  color: "var(--sh-heading, var(--hui-ink))",
  borderRadius: "0px",
  padding: "0.26rem 0.58rem",
  fontSize: "0.76rem",
  fontWeight: 600,
  fontFamily: tokens.font.ui,
  cursor: "pointer",
  transition: "background-color 120ms ease, border-color 120ms ease",
  "&:hover": {
    background: "var(--sh-tint, var(--hui-hover-surface))",
  },
  "&[data-active='true']": {
    background: "var(--sh-primary, var(--hui-accent))",
    color: "#ffffff",
    borderColor: "var(--sh-primary, var(--hui-accent))",
  },
});

const quietActionBtnStyles = css({
  appearance: "none",
  border: "1px solid transparent",
  background: "transparent",
  color: tokens.muted,
  borderRadius: "0px",
  padding: "0.28rem 0.55rem",
  fontSize: "0.76rem",
  fontWeight: 600,
  fontFamily: tokens.font.ui,
  cursor: "pointer",
  transition: "background-color 120ms ease, color 120ms ease",
  "&:hover": {
    background: "var(--sh-tint, var(--hui-hover-surface))",
    color: "var(--sh-heading, var(--hui-ink))",
  },
});

const BG_OPTIONS: ReadonlyArray<readonly [CropBg, string]> = [
  ["transparent", "Clear Bg"],
  ["#ffffff", "White"],
  ["#18181b", "Dark"],
];

export const HarbourImageField = clientEntry(
  `${HARBOUR_MANAGE_CLIENT_URL}#HarbourImageField`,
  function HarbourImageField(handle: Handle<HarbourImageFieldProps>) {
    const propIdentity = (p: HarbourImageFieldProps) =>
      `${p.folder}:${p.slug}:${p.replaceKey ?? ""}:${p.currentUrl ?? ""}:${Boolean(p.defaultOpen)}`;

    let lastIdentity = propIdentity(handle.props);
    let currentUrl = handle.props.currentUrl ?? "";
    let previewSrc = currentUrl;
    let wasRemoved = false;
    let isOpen = Boolean(handle.props.defaultOpen);
    let statusText: string | null = null;
    let uploadMsg = "";
    let saving = false;
    let bg: CropBg = "transparent";
    let zoom = 1;
    let zoomMin = 0.35;
    let zoomMax = 3;
    let zoomStep = 0.02;
    const objectUrls: string[] = [];

    function revokeObjectUrls(): void {
      while (objectUrls.length > 0) {
        const url = objectUrls.pop();
        if (url) URL.revokeObjectURL(url);
      }
    }

    handle.signal.addEventListener("abort", revokeObjectUrls, { once: true });

    const stage = createCropStageController({
      getOutSize() {
        const isWide = handle.props.aspect === "wide";
        return {
          outW: isWide ? 1200 : 512,
          outH: isWide ? 675 : 512,
        };
      },
      onZoomChange(nextZoom, bounds) {
        zoom = nextZoom;
        if (bounds) {
          zoomMin = bounds.min;
          zoomMax = bounds.max;
          zoomStep = bounds.step;
        } else {
          zoomMin = Math.min(zoomMin, nextZoom);
          zoomMax = Math.max(zoomMax, nextZoom);
        }
        handle.update();
      },
      onImageError() {
        uploadMsg = "Choose a file to crop.";
        handle.update();
      },
    });

    function handleFile(file: File | undefined): void {
      if (!file) return;
      revokeObjectUrls();
      const blobUrl = URL.createObjectURL(file);
      objectUrls.push(blobUrl);
      isOpen = true;
      uploadMsg = "Drag to pan, then click Apply";
      stage.loadSrc(blobUrl, true);
      handle.update();
    }

    function openWorkspace(): void {
      isOpen = true;
      uploadMsg = "";
      if (!stage.hasImage() && currentUrl) {
        stage.loadSrc(currentUrl, false);
      }
      handle.update();
    }

    function closeWorkspace(): void {
      isOpen = false;
      handle.update();
    }

    function clearImage(): void {
      revokeObjectUrls();
      currentUrl = "";
      previewSrc = "";
      wasRemoved = true;
      statusText = "Removed (save to apply)";
      uploadMsg = "";
      stage.clear();
      handle.update();
    }

    async function applyAndUpload(): Promise<void> {
      if (!stage.hasImage()) {
        uploadMsg = "Choose an image first.";
        handle.update();
        return;
      }
      const p = handle.props;
      const isWide = p.aspect === "wide";
      const outW = isWide ? 1200 : 512;
      const outH = isWide ? 675 : 512;

      saving = true;
      uploadMsg = "Saving…";
      handle.update();

      try {
        const uploadedUrl = await stage.exportAndUpload({
          uploadPath: p.uploadPath ?? "/manage/upload",
          folder: p.folder,
          slug: p.slug,
          replaceKey: p.replaceKey ?? "",
          outW,
          outH,
          signal: handle.signal,
        });
        if (handle.signal.aborted) return;

        currentUrl = uploadedUrl;
        const sep = uploadedUrl.includes("?") ? "&" : "?";
        previewSrc = `${uploadedUrl}${sep}v=${Date.now()}`;
        wasRemoved = false;
        statusText = "Updated. Save the form to keep.";
        uploadMsg = "Saved";
        saving = false;

        if (p.replaceKey) {
          handle.update();
          await navigate(window.location.href, { history: "replace" });
        } else {
          isOpen = false;
          handle.update();
        }
      } catch (err) {
        if (handle.signal.aborted) return;
        saving = false;
        uploadMsg = err instanceof Error ? err.message : "Upload failed";
        handle.update();
      }
    }

    return () => {
      const p = handle.props;
      const nextIdentity = propIdentity(p);
      if (nextIdentity !== lastIdentity) {
        lastIdentity = nextIdentity;
        revokeObjectUrls();
        stage.clear();
        currentUrl = p.currentUrl ?? "";
        previewSrc = currentUrl;
        wasRemoved = false;
        isOpen = Boolean(p.defaultOpen);
        statusText = null;
        uploadMsg = "";
        saving = false;
        bg = "transparent";
        stage.setBg("transparent");
      }

      const isWide = p.aspect === "wide";
      const isPerson = p.previewMode === "person";
      const stageW = isWide ? 240 : 148;
      const stageH = isWide ? 135 : 148;
      const displayStatus =
        statusText ??
        (currentUrl ? "Drop a file or crop" : "Drop a file to upload");

      return (
        <FileDropzone
          accept="image/*"
          mix={cropperWrapStyles}
          onFiles={(files) => handleFile(files[0])}
        >
          {p.inputName ? (
            <input type="hidden" name={p.inputName} value={currentUrl} />
          ) : null}

          {!isOpen ? (
            <div mix={compactRowStyles}>
              <div mix={compactLeadStyles}>
                <span
                  mix={thumbBoxStyles}
                  style={{
                    width: isWide ? "9rem" : "5.5rem",
                    height: isWide ? "5.05rem" : "5.5rem",
                  }}
                >
                  {previewSrc ? (
                    <img
                      src={previewSrc}
                      alt={p.previewTitle}
                      style={{
                        width: "100%",
                        height: "100%",
                        objectFit: isWide || isPerson ? "cover" : "contain",
                        padding: isWide || isPerson ? "0" : "6px",
                        display: "block",
                      }}
                    />
                  ) : wasRemoved ? (
                    <span mix={removedPlaceholderStyles}>-</span>
                  ) : (
                    <span mix={monogramStyles}>
                      {(p.previewTitle || "SH").slice(0, 2).toUpperCase()}
                    </span>
                  )}
                </span>
                <div mix={metaColStyles}>
                  <div mix={fieldTitleStyles}>
                    {p.label ?? (isWide ? "Cover Image" : "Logo / Image")}
                  </div>
                  <div mix={statusTextStyles}>{displayStatus}</div>
                </div>
              </div>

              <div mix={compactActionsStyles}>
                <label mix={fileUploadLabelStyles}>
                  <span>Upload</span>
                  <input
                    type="file"
                    accept={IMAGE_ACCEPT}
                    mix={[
                      hiddenFileInputStyles,
                      on("change", (e) => {
                        const file = e.currentTarget.files?.[0];
                        e.currentTarget.value = "";
                        handleFile(file);
                      }),
                    ]}
                  />
                </label>
                {currentUrl ? (
                  <button
                    type="button"
                    mix={[chipBtnStyles, on("click", openWorkspace)]}
                    style={{ padding: "0.28rem 0.65rem", fontSize: "0.78rem" }}
                  >
                    Crop
                  </button>
                ) : null}
                {p.inputName && currentUrl ? (
                  <button
                    type="button"
                    mix={[quietActionBtnStyles, on("click", clearImage)]}
                  >
                    Remove
                  </button>
                ) : null}
              </div>
            </div>
          ) : (
            <div mix={expandedGridStyles}>
              <div
                mix={canvasStageStyles}
                style={{ width: `${stageW}px`, height: `${stageH}px` }}
              >
                <canvas
                  width={stageW * 2}
                  height={stageH * 2}
                  mix={[
                    canvasElStyles,
                    ref((canvasEl, signal) => {
                      stage.attach(canvasEl, signal);
                      if (!stage.hasImage() && currentUrl) {
                        stage.loadSrc(currentUrl, false);
                      }
                    }),
                  ]}
                />
              </div>

              <div mix={workspaceControlsStyles}>
                <div mix={zoomRowStyles}>
                  <span mix={zoomLabelStyles}>Zoom</span>
                  <input
                    type="range"
                    min={String(zoomMin)}
                    max={String(zoomMax)}
                    step={String(zoomStep)}
                    value={String(zoom)}
                    mix={[
                      zoomRangeStyles,
                      on("input", (e) => {
                        zoom = Number(e.currentTarget.value) || 1;
                        stage.setZoom(zoom);
                        handle.update();
                      }),
                    ]}
                  />
                </div>

                <div mix={chipsRowStyles}>
                  <button
                    type="button"
                    mix={[
                      chipBtnStyles,
                      on("click", () => {
                        stage.fit("fit");
                      }),
                    ]}
                  >
                    Fit
                  </button>
                  <button
                    type="button"
                    mix={[
                      chipBtnStyles,
                      on("click", () => {
                        stage.fit("fill");
                      }),
                    ]}
                  >
                    Fill
                  </button>
                  <span mix={chipsSpacerStyles} />
                  {BG_OPTIONS.map(([bgVal, bgLabel]) => (
                    <button
                      key={bgVal}
                      type="button"
                      data-active={bg === bgVal ? "true" : undefined}
                      mix={[
                        chipBtnStyles,
                        on("click", () => {
                          bg = bgVal;
                          stage.setBg(bgVal);
                          handle.update();
                        }),
                      ]}
                    >
                      {bgLabel}
                    </button>
                  ))}
                </div>

                <div mix={workspaceFooterRowStyles}>
                  <Button
                    type="button"
                    variant="primary"
                    disabled={saving}
                    mix={on("click", () => {
                      void applyAndUpload();
                    })}
                  >
                    {p.replaceKey ? "Save Image" : "Apply"}
                  </Button>
                  <label mix={replaceUploadLabelStyles}>
                    <span>Replace…</span>
                    <input
                      type="file"
                      accept={IMAGE_ACCEPT}
                      mix={[
                        hiddenFileInputStyles,
                        on("change", (e) => {
                          const file = e.currentTarget.files?.[0];
                          e.currentTarget.value = "";
                          handleFile(file);
                        }),
                      ]}
                    />
                  </label>
                  {!p.defaultOpen ? (
                    <button
                      type="button"
                      mix={[quietActionBtnStyles, on("click", closeWorkspace)]}
                      style={{ padding: "0.32rem 0.55rem" }}
                    >
                      Done
                    </button>
                  ) : null}
                  {uploadMsg ? (
                    <span mix={uploadMsgStyles}>{uploadMsg}</span>
                  ) : null}
                </div>
              </div>
            </div>
          )}
        </FileDropzone>
      );
    };
  },
);
