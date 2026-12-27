import { CopyButton } from "@harrhy/ui/copy-button";
import { InlineConfirmDelete, InlineRename } from "@harrhy/ui/interactive";
import { Badge, Inline } from "@harrhy/ui/native";
import { studioSidebarFooterRowStyles } from "@harrhy/ui/studio";
import { tokens } from "@harrhy/ui/theme";
import { css, on, ref, type Handle } from "remix/component";
import type { AssetCardItem } from "../../views/teacms/asset-gallery.tsx";
import { cmsTopLinkStyles } from "../../views/teacms/styles.ts";

const cmsAssetCardStyles = css({
  border: `1px solid ${tokens.border}`,
  borderRadius: "5px",
  background: tokens.canvas,
  overflow: "hidden",
  display: "flex",
  flexDirection: "column",
  "& img, & video": {
    width: "100%",
    height: "8.5rem",
    objectFit: "contain",
    padding: "0.25rem",
    boxSizing: "border-box",
    background: "#e7e4df",
    display: "block",
  },
});

const cmsAssetCardBodyStyles = css({
  padding: "0.45rem 0.55rem",
  display: "flex",
  flexDirection: "column",
  gap: "0.35rem",
});

const cmsAssetThumbBtnStyles = css({
  all: "unset",
  display: "block",
  width: "100%",
  cursor: "pointer",
  position: "relative",
  "&:focus-visible": {
    outline: `2px solid ${tokens.accent}`,
    outlineOffset: "-2px",
  },
  "&:hover": {
    opacity: 0.92,
  },
});

const cmsAssetNameStyles = css({
  fontFamily: tokens.font.mono,
  fontSize: "0.72rem",
  whiteSpace: "nowrap",
  overflow: "hidden",
  textOverflow: "ellipsis",
});

const cardActionBtnStyles = [
  cmsTopLinkStyles,
  css({
    border: `1px solid ${tokens.border}`,
    background: tokens.surface,
    cursor: "pointer",
    fontSize: "0.72rem",
  }),
];

export function TeaCmsAssetCard(
  handle: Handle<{
    asset: AssetCardItem;
    isRenaming: boolean;
    renameBusy: boolean;
    onOpenGallery: () => void;
    onStartRename: () => void;
    onCommitRename: (nextName: string) => void;
    onCancelRename: () => void;
    onDelete: () => void;
    onMediaRef: (el: HTMLElement | null) => void;
  }>,
) {
  return () => {
    const props = handle.props;
    const { asset } = props;
    const lower = asset.name.toLowerCase();

    return (
      <div
        data-asset-card={lower}
        data-asset-orphan={asset.usedBy.length === 0 ? "true" : "false"}
        mix={cmsAssetCardStyles}
      >
        <button
          type="button"
          data-asset-open={asset.name}
          aria-label={`Inspect ${asset.name}`}
          mix={[
            cmsAssetThumbBtnStyles,
            on("click", () => props.onOpenGallery()),
          ]}
        >
          {asset.kind === "video" ? (
            <video
              src={asset.url}
              muted
              preload="metadata"
              mix={ref((el, signal) => {
                props.onMediaRef(el);
                signal.addEventListener("abort", () => props.onMediaRef(null));
              })}
            />
          ) : asset.kind === "image" ? (
            <img
              src={asset.url}
              alt={asset.name}
              loading="lazy"
              mix={ref((el, signal) => {
                props.onMediaRef(el);
                signal.addEventListener("abort", () => props.onMediaRef(null));
              })}
            />
          ) : (
            <div
              mix={css({
                height: "7.5rem",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: tokens.muted,
                fontFamily: tokens.font.mono,
                fontSize: "0.78rem",
              })}
            >
              {asset.kind.toUpperCase()}
            </div>
          )}
        </button>

        <div mix={cmsAssetCardBodyStyles}>
          <InlineRename
            value={asset.name}
            editing={props.isRenaming}
            disabled={props.renameBusy}
            ariaLabel={`Rename ${asset.name}`}
            inputStyle={{
              width: "100%",
              boxSizing: "border-box",
              fontFamily: "ui-monospace, monospace",
              fontSize: "0.72rem",
              padding: "0.18rem 0.35rem",
            }}
            onCommit={props.onCommitRename}
            onCancel={props.onCancelRename}
            renderDisplay={() => (
              <span title={asset.name} mix={cmsAssetNameStyles}>
                {asset.name}
              </span>
            )}
          />

          <div mix={studioSidebarFooterRowStyles}>
            <span mix={css({ fontSize: "0.7rem", color: tokens.muted })}>
              {asset.sizeLabel}
            </span>
            <Badge>
              {asset.usedBy.length === 0
                ? "orphan"
                : `${asset.usedBy.length} ${asset.usedBy.length === 1 ? "page" : "pages"}`}
            </Badge>
          </div>

          <Inline>
            <CopyButton
              value={asset.copyText}
              label="Copy"
              copiedLabel="Copied!"
              resetMs={1200}
              data-asset-copy={asset.copyText}
              mix={cardActionBtnStyles}
            />
            {asset.source === "uploaded" && (
              <>
                <button
                  type="button"
                  data-asset-rename={asset.name}
                  mix={[
                    ...cardActionBtnStyles,
                    on("click", () => props.onStartRename()),
                  ]}
                >
                  Rename
                </button>
                <InlineConfirmDelete
                  prompt="Delete?"
                  triggerLabel="Delete"
                  confirmLabel="Delete"
                  onConfirm={() => props.onDelete()}
                />
              </>
            )}
          </Inline>
        </div>
      </div>
    );
  };
}
