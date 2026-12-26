import { FileDropzone } from "@harrhy/ui/interactive";
import { Badge, Inline, Panel, Stack, Text } from "@harrhy/ui/native";
import { studioSidebarFooterRowStyles } from "@harrhy/ui/studio";
import { tokens } from "@harrhy/ui/theme";
import { css, on, type Handle } from "remix/component";
import { formatBytes } from "../../shared/sites.ts";
import { cmsAssetFilterBtnStyles } from "../../views/teacms/asset-gallery.tsx";
import {
  cmsQuotaFillStyles,
  cmsQuotaTrackStyles,
  cmsSaveBtnStyles,
  cmsSearchInputStyles,
} from "../../views/teacms/styles.ts";

export type AssetUsageFilter = "all" | "used" | "orphan";

const cmsUploadDropzoneStyles = css({
  border: `1.5px dashed ${tokens.border}`,
  borderRadius: "6px",
  padding: "0.7rem 1rem",
  background: tokens.canvas,
  color: tokens.muted,
  fontSize: "0.82rem",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  gap: "0.4rem",
  cursor: "pointer",
  transition:
    "border-color 120ms ease, background 120ms ease, color 120ms ease",
  "& code": {
    fontFamily: tokens.font.mono,
    fontSize: "0.78rem",
    color: tokens.ink,
    background: tokens.surface,
    border: `1px solid ${tokens.border}`,
    borderRadius: "4px",
    padding: "0.08rem 0.35rem",
  },
  "&:hover, &[data-drag='true']": {
    borderColor: tokens.ink,
    background: tokens.hoverSurface,
    color: tokens.ink,
  },
});

export function TeaCmsStorageQuotaPanel(
  handle: Handle<{
    assetBytes: number;
    pageBytes: number;
    totalBytes: number;
    quotaBytes: number;
    isOperator: boolean;
    onUpdateQuotaMb: (mb: number) => void;
  }>,
) {
  let quotaMbDraft = String(
    Math.round(handle.props.quotaBytes / (1024 * 1024)),
  );

  return () => {
    const props = handle.props;
    const pct = Math.min(
      100,
      Math.round((props.totalBytes / Math.max(1, props.quotaBytes)) * 100),
    );
    if (pct < 90) return null;

    return (
      <Panel>
        <Stack>
          <div mix={studioSidebarFooterRowStyles}>
            <div>
              <strong>Site Storage</strong>{" "}
              <Text tone="muted">
                ({formatBytes(props.assetBytes)} assets +{" "}
                {formatBytes(props.pageBytes)} pages ={" "}
                <strong>{formatBytes(props.totalBytes)}</strong> /{" "}
                {formatBytes(props.quotaBytes)})
              </Text>
            </div>
            <Badge>{pct}% used</Badge>
          </div>
          <div mix={cmsQuotaTrackStyles}>
            <div
              mix={[
                cmsQuotaFillStyles,
                css({ width: `${pct}%`, background: tokens.danger }),
              ]}
            />
          </div>
          {props.isOperator && (
            <form
              id="assets-quota-form"
              mix={on("submit", (e) => {
                e.preventDefault();
                const mb = Number(quotaMbDraft);
                if (Number.isFinite(mb) && mb >= 1) {
                  props.onUpdateQuotaMb(mb);
                }
              })}
            >
              <Inline>
                <label htmlFor="assets-quota-mb">Site limit (MB)</label>
                <input
                  id="assets-quota-mb"
                  type="number"
                  min="1"
                  max="10240"
                  value={quotaMbDraft}
                  mix={[
                    cmsSearchInputStyles,
                    css({ maxWidth: "6.5rem" }),
                    on("input", (e) => {
                      quotaMbDraft = e.currentTarget.value;
                      handle.update();
                    }),
                  ]}
                />
                <button type="submit" mix={cmsSaveBtnStyles}>
                  Update limit
                </button>
              </Inline>
            </form>
          )}
        </Stack>
      </Panel>
    );
  };
}

export function TeaCmsUploadDropzone(
  handle: Handle<{
    siteDomain: string;
    activeFolder: string;
    onFiles: (files: File[]) => void;
  }>,
) {
  return () => {
    const { siteDomain, activeFolder, onFiles } = handle.props;
    return (
      <FileDropzone
        as="label"
        id="assets-dropzone"
        inputId="assets-upload-input"
        multiple
        data-default-target={siteDomain}
        mix={cmsUploadDropzoneStyles}
        onFiles={onFiles}
      >
        <span>Drop or click to upload into</span>
        <code id="assets-upload-target">
          {activeFolder ? `${activeFolder}/` : siteDomain}
        </code>
      </FileDropzone>
    );
  };
}

export function TeaCmsAssetFilterBar(
  handle: Handle<{
    totalCount: number;
    usedCount: number;
    orphanCount: number;
    activeFilter: AssetUsageFilter;
    onSelectFilter: (filter: AssetUsageFilter) => void;
  }>,
) {
  return () => {
    const props = handle.props;
    if (props.totalCount === 0) return null;

    return (
      <div
        mix={css({
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: "0.5rem",
        })}
      >
        <div mix={css({ display: "flex", gap: "0.35rem" })}>
          {(
            [
              ["all", `All (${props.totalCount})`],
              ["used", `Used (${props.usedCount})`],
              ["orphan", `Orphans (${props.orphanCount})`],
            ] as const
          ).map(([filterKey, label]) => (
            <button
              key={filterKey}
              type="button"
              data-assets-usage-filter={filterKey}
              aria-pressed={props.activeFilter === filterKey}
              mix={[
                cmsAssetFilterBtnStyles,
                on("click", () => props.onSelectFilter(filterKey)),
              ]}
            >
              {label}
            </button>
          ))}
        </div>
        <span mix={css({ fontSize: "0.74rem", color: tokens.muted })}>
          Click an asset to inspect it and see where it is used
        </span>
      </div>
    );
  };
}
