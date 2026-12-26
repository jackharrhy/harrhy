import { tokens } from "@harrhy/ui/theme";
import { css, on, ref, type Handle } from "remix/component";

export interface AssetUsageRef {
  routeId: string;
  title: string;
  href: string;
}

export interface AssetCardItem {
  name: string;
  url: string;
  kind: string;
  size: number;
  sizeLabel: string;
  source: string;
  copyText: string;
  usedBy: AssetUsageRef[];
}

export const cmsAssetFilterBtnStyles = css({
  padding: "0.24rem 0.6rem",
  border: `1px solid ${tokens.border}`,
  borderRadius: "4px",
  background: tokens.surface,
  color: tokens.muted,
  fontSize: "0.75rem",
  fontFamily: tokens.font.ui,
  cursor: "pointer",
  "&[aria-pressed='true']": {
    background: tokens.accent,
    color: tokens.onAccent,
    borderColor: tokens.accent,
    fontWeight: 600,
  },
});

const cmsAssetGalleryBackdropStyles = css({
  boxSizing: "border-box",
  position: "absolute",
  inset: 0,
  zIndex: 25,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: "1.25rem",
  background: "rgba(12, 13, 16, 0.52)",
  backdropFilter: "blur(3px)",
  "&[hidden]": {
    display: "none",
  },
});

const cmsAssetGalleryDialogStyles = css({
  boxSizing: "border-box",
  width: "min(62rem, 100%)",
  height: "min(44rem, 100%)",
  maxHeight: "100%",
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  borderRadius: "8px",
  boxShadow: "0 18px 48px rgba(0, 0, 0, 0.32)",
  display: "flex",
  flexDirection: "column",
  overflow: "hidden",
});

const cmsAssetGalleryHeaderStyles = css({
  flexShrink: 0,
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "0.75rem",
  padding: "0.55rem 0.85rem",
  borderBottom: `1px solid ${tokens.border}`,
  background: tokens.canvas,
  flexWrap: "wrap",
});

const cmsAssetGalleryBodyStyles = css({
  flex: 1,
  minHeight: 0,
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr) 17.5rem",
  gridTemplateRows: "minmax(0, 1fr)",
  overflow: "hidden",
  "@media (max-width: 58rem)": {
    gridTemplateColumns: "minmax(0, 1fr)",
    gridTemplateRows: "minmax(14rem, 1fr) auto",
    overflowY: "auto",
  },
});

const cmsAssetGalleryMediaStyles = css({
  boxSizing: "border-box",
  minWidth: 0,
  minHeight: 0,
  height: "100%",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: "1rem",
  background: tokens.canvas,
  overflow: "hidden",
  "& img, & video": {
    maxWidth: "100%",
    maxHeight: "100%",
    width: "auto",
    height: "auto",
    objectFit: "contain",
    display: "block",
  },
  "& audio": {
    width: "min(28rem, 100%)",
  },
});

const cmsAssetGallerySidebarStyles = css({
  boxSizing: "border-box",
  minHeight: 0,
  overflowY: "auto",
  borderLeft: `1px solid ${tokens.border}`,
  padding: "0.85rem",
  display: "flex",
  flexDirection: "column",
  gap: "0.85rem",
  background: tokens.surface,
  "@media (max-width: 58rem)": {
    borderLeft: "none",
    borderTop: `1px solid ${tokens.border}`,
  },
});

export interface TeaCmsAssetGalleryProps {
  asset?: AssetCardItem | null;
  index?: number;
  total?: number;
  copied?: boolean;
  onPrev?: () => void;
  onNext?: () => void;
  onClose?: () => void;
  onCopy?: (copyText: string) => void;
  onDelete?: (assetName: string) => void;
  onMediaRef?: (el: HTMLElement | null) => void;
}

export function TeaCmsAssetGallery(handle: Handle<TeaCmsAssetGalleryProps>) {
  return () => {
    const {
      asset = null,
      index = 0,
      total = 0,
      copied = false,
      onPrev,
      onNext,
      onClose,
      onCopy,
      onDelete,
      onMediaRef,
    } = handle.props;

    return (
      <div
        id="assets-gallery-stage"
        role="dialog"
        aria-modal="false"
        aria-label="Expanded asset preview"
        hidden={!asset}
        mix={[
          cmsAssetGalleryBackdropStyles,
          on("click", (e) => {
            if (e.target === e.currentTarget) {
              onClose?.();
            }
          }),
        ]}
      >
        <section data-gallery-card="true" mix={cmsAssetGalleryDialogStyles}>
          <div mix={cmsAssetGalleryHeaderStyles}>
            <div
              mix={css({
                display: "flex",
                alignItems: "center",
                gap: "0.6rem",
                minWidth: 0,
              })}
            >
              <strong
                id="assets-gallery-name"
                mix={css({
                  fontFamily: tokens.font.mono,
                  fontSize: "0.8rem",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                })}
              >
                {asset?.name ?? ""}
              </strong>
              <span
                id="assets-gallery-counter"
                mix={css({
                  fontFamily: tokens.font.mono,
                  fontSize: "0.72rem",
                  color: tokens.muted,
                })}
              >
                {asset && total > 0 ? `${index + 1} / ${total}` : ""}
              </span>
            </div>
            <div mix={css({ display: "flex", gap: "0.35rem" })}>
              <button
                type="button"
                id="assets-gallery-prev"
                mix={[cmsAssetFilterBtnStyles, on("click", () => onPrev?.())]}
              >
                Prev
              </button>
              <button
                type="button"
                id="assets-gallery-next"
                mix={[cmsAssetFilterBtnStyles, on("click", () => onNext?.())]}
              >
                Next
              </button>
              <button
                type="button"
                id="assets-gallery-close"
                mix={[cmsAssetFilterBtnStyles, on("click", () => onClose?.())]}
              >
                Close
              </button>
            </div>
          </div>
          <div mix={cmsAssetGalleryBodyStyles}>
            <div id="assets-gallery-media" mix={cmsAssetGalleryMediaStyles}>
              {asset ? (
                asset.kind === "image" ? (
                  <img
                    key={asset.url}
                    src={asset.url}
                    alt={asset.name}
                    mix={ref((el, signal) => {
                      onMediaRef?.(el);
                      signal.addEventListener("abort", () =>
                        onMediaRef?.(null),
                      );
                    })}
                  />
                ) : asset.kind === "video" ? (
                  <video
                    key={asset.url}
                    src={asset.url}
                    controls
                    mix={ref((el, signal) => {
                      onMediaRef?.(el);
                      signal.addEventListener("abort", () =>
                        onMediaRef?.(null),
                      );
                    })}
                  />
                ) : asset.kind === "audio" ? (
                  <audio key={asset.url} src={asset.url} controls />
                ) : (
                  <div>{asset.name}</div>
                )
              ) : null}
            </div>
            <aside mix={cmsAssetGallerySidebarStyles}>
              <div mix={css({ display: "grid", gap: "0.25rem" })}>
                <span
                  mix={css({
                    fontSize: "0.7rem",
                    textTransform: "uppercase",
                    letterSpacing: "0.05em",
                    color: tokens.muted,
                  })}
                >
                  Details
                </span>
                <div
                  id="assets-gallery-details"
                  mix={css({
                    fontSize: "0.78rem",
                    color: tokens.ink,
                    fontFamily: tokens.font.mono,
                  })}
                >
                  {asset
                    ? `${asset.kind.toUpperCase()} · ${asset.sizeLabel} · ${asset.source}`
                    : ""}
                </div>
              </div>
              <div
                mix={css({
                  display: "flex",
                  flexWrap: "wrap",
                  gap: "0.35rem",
                })}
              >
                <button
                  type="button"
                  id="assets-gallery-copy"
                  mix={[
                    cmsAssetFilterBtnStyles,
                    on("click", () => {
                      if (asset) onCopy?.(asset.copyText);
                    }),
                  ]}
                >
                  {copied ? "Copied" : "Copy link"}
                </button>
                {asset ? (
                  <a
                    id="assets-gallery-raw"
                    href={asset.url}
                    target="_blank"
                    rel="noreferrer"
                    mix={[
                      cmsAssetFilterBtnStyles,
                      css({ textDecoration: "none" }),
                    ]}
                  >
                    Open raw
                  </a>
                ) : null}
                {asset?.source === "uploaded" ? (
                  <button
                    type="button"
                    id="assets-gallery-delete"
                    mix={[
                      cmsAssetFilterBtnStyles,
                      css({
                        color: tokens.danger,
                        borderColor: tokens.danger,
                      }),
                      on("click", () => onDelete?.(asset.name)),
                    ]}
                  >
                    Delete
                  </button>
                ) : null}
              </div>
              <div mix={css({ display: "grid", gap: "0.4rem" })}>
                <span
                  mix={css({
                    fontSize: "0.7rem",
                    textTransform: "uppercase",
                    letterSpacing: "0.05em",
                    color: tokens.muted,
                  })}
                >
                  Used on
                </span>
                <div
                  id="assets-gallery-usage"
                  mix={css({
                    display: "flex",
                    flexDirection: "column",
                    gap: "0.35rem",
                    fontSize: "0.8rem",
                  })}
                >
                  {asset ? (
                    asset.usedBy.length === 0 ? (
                      <span style={{ opacity: 0.75 }}>
                        Orphaned — not referenced by any page.
                      </span>
                    ) : (
                      asset.usedBy.map((usage) => (
                        <a
                          key={usage.routeId}
                          href={usage.href}
                          style={{
                            color: "inherit",
                            textDecoration: "underline",
                          }}
                        >
                          {`${usage.title} (${usage.routeId})`}
                        </a>
                      ))
                    )
                  ) : null}
                </div>
              </div>
            </aside>
          </div>
        </section>
      </div>
    );
  };
}
