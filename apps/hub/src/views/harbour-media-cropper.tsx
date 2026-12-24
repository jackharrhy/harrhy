import { Button } from "@harrhy/ui/native";
import { tokens } from "@harrhy/ui/theme";
import { css, type Handle } from "remix/component";

export type HarbourCropAspect = "square" | "wide";
export type HarbourPreviewMode = "company" | "person" | "event" | "news";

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

        <div
          mix={compactRowStyles}
          data-crop-compact="1"
          style={p.defaultOpen ? "display:none" : undefined}
        >
          <div style="display:flex;align-items:center;gap:1rem;min-width:0">
            <span
              data-crop-current-thumb="1"
              style={`width:${isWide ? "9rem" : "5.5rem"};height:${isWide ? "5.05rem" : "5.5rem"};border-radius:0px;border:1px solid var(--hui-border);background:#fff;display:inline-flex;align-items:center;justify-content:center;overflow:hidden;flex-shrink:0`}
            >
              {p.currentUrl ? (
                <img
                  src={p.currentUrl}
                  alt={p.previewTitle}
                  style={`width:100%;height:100%;object-fit:${isWide || isPerson ? "cover" : "contain"};padding:${isWide || isPerson ? "0" : "6px"};display:block`}
                />
              ) : (
                <span style="font-size:1.1rem;font-weight:600;color:var(--sh-heading,var(--hui-muted))">
                  {(p.previewTitle || "SH").slice(0, 2).toUpperCase()}
                </span>
              )}
            </span>
            <div style="min-width:0">
              <div style="font-size:0.82rem;font-weight:600;color:var(--sh-heading,var(--hui-ink))">
                {p.label ?? (isWide ? "Cover Image" : "Logo / Image")}
              </div>
              <div
                data-crop-status="1"
                style="font-size:0.75rem;color:var(--hui-muted)"
              >
                {p.currentUrl ? "Drop a file or crop" : "Drop a file to upload"}
              </div>
            </div>
          </div>

          <div style="display:flex;align-items:center;gap:0.4rem;flex-wrap:wrap">
            <label style="display:inline-flex;align-items:center;padding:0.28rem 0.65rem;border:1px solid var(--hui-border);background:var(--hui-surface);color:var(--sh-heading,var(--hui-ink));font-size:0.78rem;font-weight:600;cursor:pointer">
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
                style="padding:0.28rem 0.65rem;font-size:0.78rem"
              >
                Crop
              </button>
            )}
            {p.inputName && p.currentUrl && (
              <button
                type="button"
                mix={chipBtnStyles}
                data-crop-clear="1"
                style="padding:0.28rem 0.55rem;font-size:0.76rem;color:var(--hui-muted);border-color:transparent;background:transparent"
              >
                Remove
              </button>
            )}
          </div>
        </div>

        <div
          mix={expandedGridStyles}
          data-crop-workspace="1"
          style={p.defaultOpen ? undefined : "display:none"}
        >
          <div
            mix={canvasStageStyles}
            style={`width:${stageW}px;height:${stageH}px`}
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
              <span style="font-size:0.75rem;font-weight:500;color:var(--hui-muted)">
                Zoom
              </span>
              <input
                type="range"
                min="0.35"
                max="3"
                step="0.02"
                value="1"
                data-crop-zoom="1"
                style="flex:1;accent-color:var(--hui-accent)"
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
              <label style="display:inline-flex;align-items:center;padding:0.32rem 0.65rem;border:1px solid var(--hui-border);background:var(--hui-surface);color:var(--sh-heading,var(--hui-ink));font-size:0.76rem;font-weight:600;cursor:pointer">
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
                  style="padding:0.32rem 0.55rem;font-size:0.76rem;color:var(--hui-muted);border-color:transparent;background:transparent"
                >
                  Done
                </button>
              )}
              <span
                data-crop-upload-msg="1"
                style="font-size:0.74rem;color:var(--hui-muted)"
              />
            </div>
          </div>
        </div>
      </div>
    );
  };
}
