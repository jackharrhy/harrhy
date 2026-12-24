import { css, type RemixNode } from "remix/component";
import { tokens } from "@harrhy/ui/theme";
import {
  buildFileTree,
  folderContainsRoute,
  type TreeNode,
} from "../shared/file-tree.ts";
import type { GardenNote } from "../shared/garden.ts";
import { formatBytes, type SiteKit } from "../shared/sites.ts";
import type { SiteStorageStats } from "../site-adapter.ts";
import { shortUsername, type PageUser } from "./html.ts";
import {
  studioFooterLinkStyles,
  studioSidebarFooterRowStyles,
  studioSidebarFooterStyles,
  studioSidebarStyles,
} from "@harrhy/ui/studio";

export interface TeaCmsPluginTabItem {
  pluginId: string;
  tabId: string;
  label: string;
  badge?: string | number | null;
}

export interface TeaCmsPageInspectorItem {
  id: string;
  label: string;
  text: string;
}

export const cmsBodyStyles = css({
  margin: 0,
  height: "100dvh",
  overflow: "hidden",
  display: "flex",
  flexDirection: "column",
  background: tokens.canvas,
  color: tokens.ink,
  fontFamily: tokens.font.ui,
  fontSize: "0.875rem",
  "& .adornment-easel": {
    position: "fixed",
    right: "1rem",
    top: "4.5rem",
    width: "13.5rem",
    maxHeight: "calc(100dvh - 5.5rem)",
    overflowY: "auto",
    background: tokens.surface,
    border: `1px solid ${tokens.border}`,
    borderRadius: "8px",
    boxShadow: "0 8px 24px rgb(0 0 0 / 0.1)",
    padding: "0.75rem",
    display: "none",
    flexDirection: "column",
    gap: "0.75rem",
    zIndex: 40,
  },
  "& .adornment-easel[data-open='true']": {
    display: "flex",
  },
  "& .adornment-easel-header": {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    cursor: "grab",
    userSelect: "none",
    touchAction: "none",
  },
  "& .adornment-easel[data-dragging='true'] .adornment-easel-header": {
    cursor: "grabbing",
  },
  "& .adornment-easel-title": {
    fontSize: "0.8rem",
    fontWeight: 600,
    color: tokens.ink,
  },
  "& .adornment-easel-close": {
    border: "none",
    background: "transparent",
    color: tokens.muted,
    fontSize: "1rem",
    cursor: "pointer",
    lineHeight: 1,
    padding: "0.1rem 0.25rem",
    borderRadius: "4px",
  },
  "& .adornment-easel-close:hover": {
    background: tokens.hoverSurface,
    color: tokens.ink,
  },
  "& .adornment-easel-hint": {
    margin: "-0.4rem 0 0",
    fontSize: "0.7rem",
    color: tokens.muted,
  },
  "& .adornment-easel-section": {
    display: "flex",
    flexDirection: "column",
    gap: "0.35rem",
  },
  "& .adornment-easel-label": {
    fontSize: "0.66rem",
    fontWeight: 600,
    textTransform: "uppercase",
    letterSpacing: "0.05em",
    color: tokens.muted,
  },
  "& .adornment-easel-grid": {
    display: "grid",
    gridTemplateColumns: "1fr 1fr",
    gap: "0.35rem",
  },
  "& .easel-swatch": {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    gap: "0.28rem",
    padding: "0.4rem 0.3rem",
    borderRadius: "5px",
    background: tokens.canvas,
    border: `1px solid ${tokens.border}`,
    cursor: "grab",
    fontFamily: tokens.font.ui,
  },
  "& .easel-swatch:hover": {
    borderColor: tokens.ink,
  },
  "& .easel-frame-thumb": {
    width: "30px",
    height: "22px",
    background: tokens.surface,
    position: "relative",
    display: "block",
  },
  "& .easel-frame-frame .easel-frame-thumb": {
    border: `2.5px solid ${tokens.ink}`,
  },
  "& .easel-frame-stamp .easel-frame-thumb": {
    border: `1.5px dashed ${tokens.ink}`,
  },
  "& .easel-frame-polaroid .easel-frame-thumb": {
    border: "2px solid #fff",
    borderBottomWidth: "6px",
    boxShadow: "0 1px 3px rgb(0 0 0 / 0.2)",
  },
  "& .easel-frame-tape .easel-frame-thumb::before": {
    content: '""',
    position: "absolute",
    top: "-3px",
    left: "50%",
    transform: "translateX(-50%) rotate(-3deg)",
    width: "16px",
    height: "5px",
    background: "rgb(235 224 190 / 0.9)",
    border: "1px solid rgb(180 165 120 / 0.5)",
  },
  "& .easel-swatch-name": {
    fontSize: "0.68rem",
    color: tokens.ink,
  },
  "& .adornment-easel-inks": {
    display: "flex",
    flexWrap: "wrap",
    gap: "0.4rem",
  },
  "& .easel-ink-dot": {
    width: "22px",
    height: "22px",
    borderRadius: "999px",
    cursor: "grab",
    border: `1.5px solid ${tokens.surface}`,
    boxShadow: `0 0 0 1px ${tokens.border}`,
    padding: 0,
  },
  "& .easel-ink-dot:hover": {
    transform: "scale(1.12)",
  },
  "& .adornment-easel-stickers": {
    display: "flex",
    flexWrap: "wrap",
    gap: "0.35rem",
    alignItems: "center",
  },
  "& .easel-sticker-item": {
    padding: "0.22rem 0.45rem",
    borderRadius: "4px",
    border: `1px solid ${tokens.border}`,
    background: tokens.canvas,
    color: tokens.ink,
    cursor: "grab",
    fontSize: "0.78rem",
    lineHeight: 1.2,
    fontFamily: tokens.font.ui,
  },
  "& .easel-sticker-item:hover": {
    borderColor: tokens.ink,
  },
  "& .easel-label-chip": {
    background: tokens.ink,
    color: tokens.surface,
    borderColor: tokens.ink,
    fontFamily: tokens.font.mono,
    fontSize: "0.66rem",
  },
  "& .easel-sticker-item.sticker-tape": {
    background: "rgb(235 224 190 / 0.85)",
    borderColor: "rgb(180 165 120 / 0.5)",
    fontSize: "0.68rem",
    fontFamily: tokens.font.mono,
  },
  "& .easel-sticker-item.sticker-seal": {
    background: "#c83e4d",
    color: "#fff5f5",
    borderColor: "#c83e4d",
    borderRadius: "999px",
  },
  "& .easel-sticker-item.sticker-heart": {
    color: "#e84855",
  },
  "& .adornment-easel-trash": {
    padding: "0.5rem",
    borderRadius: "5px",
    border: `1px dashed ${tokens.border}`,
    background: tokens.canvas,
    color: tokens.muted,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    gap: "0.35rem",
    fontSize: "0.7rem",
  },
  "& .adornment-easel-trash[data-active='true']": {
    borderColor: tokens.danger,
    color: tokens.danger,
  },
  "& .adornment-easel-trash[data-hover='true']": {
    background: "#fdf0f0",
  },
});

export const cmsTopBarStyles = css({
  height: "2.75rem",
  flexShrink: 0,
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "0.5rem",
  padding: "0 0.75rem",
  background: tokens.surface,
  borderBottom: `1px solid ${tokens.border}`,
  minWidth: 0,
});

export const cmsTopGroupStyles = css({
  display: "flex",
  alignItems: "center",
  gap: "0.35rem",
  minWidth: 0,
});

const cmsBrandStyles = css({
  display: "inline-flex",
  alignItems: "center",
  color: tokens.muted,
  textDecoration: "none",
  fontFamily: tokens.font.mono,
  fontWeight: 400,
  fontSize: "0.8rem",
  lineHeight: 1.2,
  padding: "0.2rem 0.3rem",
  borderRadius: tokens.option.radius,
  whiteSpace: "nowrap",
  "&:hover": {
    color: tokens.ink,
    background: tokens.hoverSurface,
  },
});

const cmsTopSiteWrapStyles = css({
  position: "relative",
  display: "inline-flex",
  alignItems: "center",
  flexShrink: 0,
});

const cmsSecretSiteTriggerStyles = css({
  appearance: "none",
  display: "inline-flex",
  alignItems: "center",
  border: "none",
  background: "transparent",
  color: tokens.muted,
  fontFamily: tokens.font.mono,
  fontSize: "0.8rem",
  fontWeight: 400,
  lineHeight: 1.2,
  padding: "0.2rem 0.3rem",
  borderRadius: tokens.option.radius,
  cursor: "pointer",
  whiteSpace: "nowrap",
  transition: `background ${tokens.motion} ease, color ${tokens.motion} ease`,
  "&:hover, &[aria-expanded='true']": {
    color: tokens.ink,
    background: tokens.hoverSurface,
  },
  "&:focus-visible": {
    outline: `2px solid ${tokens.focus}`,
    outlineOffset: "1px",
  },
});

const cmsSiteMenuStyles = css({
  position: "absolute",
  top: `calc(100% + ${tokens.popup.offset})`,
  left: 0,
  zIndex: 70,
  minWidth: "14rem",
  padding: tokens.popup.padding,
  background: tokens.elevated,
  border: `${tokens.borderWidth} solid ${tokens.border}`,
  borderRadius: tokens.popup.radius,
  boxShadow: tokens.overlayShadow,
  display: "flex",
  flexDirection: "column",
  gap: tokens.option.gap,
  "&[hidden]": {
    display: "none !important",
  },
  "& a": {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "0.75rem",
    padding: "0.4rem 0.55rem",
    borderRadius: tokens.option.radius,
    color: tokens.ink,
    textDecoration: "none",
    fontSize: "0.82rem",
    fontWeight: 500,
    whiteSpace: "nowrap",
  },
  "& a:hover": {
    background: tokens.hoverSurface,
  },
  "& a[aria-current='true']": {
    background: tokens.selectedSurface,
    color: tokens.selectedInk,
    fontWeight: 600,
  },
});

export const cmsMobileMenuBtnStyles = css({
  appearance: "none",
  width: "1.85rem",
  height: "1.85rem",
  flexShrink: 0,
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  border: `1px solid ${tokens.border}`,
  background: tokens.canvas,
  color: tokens.muted,
  borderRadius: "4px",
  cursor: "pointer",
  "&:hover": {
    color: tokens.ink,
    background: tokens.hoverSurface,
  },
  "&[aria-expanded='false']": {
    color: tokens.ink,
  },
});

export const cmsTopLinkStyles = css({
  color: tokens.muted,
  textDecoration: "none",
  fontSize: "0.78rem",
  fontWeight: 500,
  padding: "0.2rem 0.4rem",
  borderRadius: "4px",
  whiteSpace: "nowrap",
  "&:hover": {
    color: tokens.ink,
    background: tokens.hoverSurface,
  },
});

export const cmsStatusStyles = css({
  fontSize: "0.76rem",
  color: tokens.muted,
  whiteSpace: "nowrap",
  "@media (max-width: 34rem)": {
    display: "none",
  },
});

export const cmsSaveBtnStyles = css({
  appearance: "none",
  border: `1px solid ${tokens.accent}`,
  background: tokens.accent,
  color: tokens.onAccent,
  fontFamily: tokens.font.ui,
  fontSize: "0.76rem",
  fontWeight: 600,
  padding: "0.28rem 0.6rem",
  borderRadius: "4px",
  cursor: "pointer",
  whiteSpace: "nowrap",
  flexShrink: 0,
  "&:hover": {
    opacity: 0.9,
  },
  "&:disabled": {
    opacity: 0.55,
    cursor: "wait",
  },
});

export const cmsWorkspaceGridStyles = css({
  flex: 1,
  minHeight: 0,
  position: "relative",
  display: "grid",
  gridTemplateColumns: "15.5rem minmax(0, 1fr)",
  "&[data-sidebar-collapsed='true']": {
    gridTemplateColumns: "minmax(0, 1fr)",
  },
  "@media (max-width: 52rem)": {
    gridTemplateColumns: "minmax(0, 1fr)",
  },
});

export const cmsSidebarBackdropStyles = css({
  display: "none",
  "@media (max-width: 52rem)": {
    position: "fixed",
    inset: "2.75rem 0 0 0",
    background: "rgb(29 27 25 / 0.3)",
    zIndex: 35,
  },
  "&[data-open='true']": {
    "@media (max-width: 52rem)": {
      display: "block",
    },
  },
});

export const cmsQuotaTrackStyles = css({
  width: "100%",
  height: "5px",
  borderRadius: "999px",
  background: tokens.border,
  overflow: "hidden",
});

export const cmsQuotaFillStyles = css({
  height: "100%",
  background: tokens.ink,
  borderRadius: "999px",
  transition: "width 180ms ease",
});

export const cmsAssetsMainStyles = css({
  minHeight: 0,
  overflowY: "auto",
  padding: "1.25rem 1.5rem 3rem",
  background: tokens.surface,
  display: "flex",
  flexDirection: "column",
  gap: "1rem",
});

export const cmsSidebarFooterRowStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "0.4rem",
});

export const cmsSidebarToolbarStyles = css({
  display: "flex",
  alignItems: "center",
  gap: "0.375rem",
  padding: "0.5rem",
  borderBottom: `1px solid ${tokens.border}`,
});

export const cmsSearchInputStyles = css({
  flex: 1,
  minWidth: 0,
  height: "1.85rem",
  padding: "0 0.5rem",
  fontSize: "0.8rem",
  fontFamily: tokens.font.ui,
  color: tokens.ink,
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  borderRadius: "4px",
  outline: "none",
  "&:focus": {
    borderColor: tokens.control.border,
  },
});

export const cmsIconBtnStyles = css({
  appearance: "none",
  width: "1.85rem",
  height: "1.85rem",
  flexShrink: 0,
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  border: `1px solid ${tokens.border}`,
  background: tokens.surface,
  color: tokens.ink,
  borderRadius: "4px",
  cursor: "pointer",
  fontSize: "0.95rem",
  lineHeight: 1,
  "&:hover": {
    background: tokens.hoverSurface,
  },
});

const cmsSidebarSiteBarStyles = css({
  flexShrink: 0,
  padding: "0.5rem",
  borderBottom: `1px solid ${tokens.border}`,
  background: tokens.surface,
  display: "flex",
  flexDirection: "column",
  gap: "0.4rem",
  "& select": {
    width: "100%",
    height: "1.9rem",
    padding: "0 0.45rem",
    fontFamily: tokens.font.ui,
    fontSize: "0.8rem",
    fontWeight: 600,
    color: tokens.ink,
    background: tokens.canvas,
    border: `1px solid ${tokens.border}`,
    borderRadius: "4px",
    cursor: "pointer",
  },
});

const cmsSidebarTabsStyles = css({
  display: "grid",
  gridTemplateColumns: "1fr 1fr",
  gap: "2px",
  background: tokens.canvas,
  border: `1px solid ${tokens.border}`,
  borderRadius: "4px",
  padding: "2px",
  "& a": {
    textAlign: "center",
    fontSize: "0.75rem",
    fontWeight: 500,
    padding: "0.2rem 0.35rem",
    borderRadius: "3px",
    color: tokens.muted,
    textDecoration: "none",
  },
  "& a[aria-current='page']": {
    background: tokens.surface,
    color: tokens.ink,
    fontWeight: 600,
    boxShadow: "0 1px 2px rgb(0 0 0 / 0.06)",
  },
});

const cmsQuotaBarWrapStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: "0.25rem",
  paddingBottom: "0.35rem",
  marginBottom: "0.2rem",
  borderBottom: `1px solid ${tokens.border}`,
});

const cmsNewFileBarStyles = css({
  padding: "0.5rem",
  borderBottom: `1px solid ${tokens.border}`,
  background: tokens.surface,
  display: "flex",
  gap: "0.375rem",
  "&[hidden]": {
    display: "none",
  },
});

const cmsTreeScrollStyles = css({
  flex: 1,
  minHeight: 0,
  overflowY: "auto",
  padding: "0.375rem 0.375rem 1.25rem",
  userSelect: "none",
});

const cmsFolderDetailsStyles = css({
  "& > summary": {
    listStyle: "none",
    display: "flex",
    alignItems: "center",
    gap: "0.35rem",
    height: "1.65rem",
    minWidth: 0,
    padding: "0 0.4rem",
    borderRadius: "4px",
    cursor: "pointer",
    color: tokens.ink,
    fontSize: "0.8125rem",
    fontWeight: 500,
    overflow: "hidden",
  },
  "& > summary svg": {
    flexShrink: 0,
  },
  "& > summary::-webkit-details-marker": {
    display: "none",
  },
  "& > summary:hover": {
    background: tokens.hoverSurface,
  },
  "& > summary [data-chevron]": {
    transition: "transform 110ms ease",
    color: tokens.muted,
    flexShrink: 0,
  },
  "&[open] > summary [data-chevron]": {
    transform: "rotate(90deg)",
  },
});

const cmsFolderChildrenStyles = css({
  marginLeft: "0.75rem",
  paddingLeft: "0.45rem",
  borderLeft: `1px solid ${tokens.border}`,
});

const cmsFolderCountStyles = css({
  marginLeft: "auto",
  fontSize: "0.7rem",
  color: tokens.muted,
  fontVariantNumeric: "tabular-nums",
});

const cmsFolderIndexLinkStyles = css({
  color: "inherit",
  textDecoration: "none",
  flex: 1,
  minWidth: 0,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  "&:hover": {
    textDecoration: "underline",
    textUnderlineOffset: "2px",
  },
  "&[aria-current='page']": {
    fontWeight: 700,
    color: "#da702c",
  },
});

const cmsFileLinkStyles = css({
  display: "flex",
  alignItems: "center",
  gap: "0.35rem",
  height: "1.65rem",
  padding: "0 0.45rem 0 1.4rem",
  borderRadius: "4px",
  color: tokens.ink,
  textDecoration: "none",
  fontSize: "0.8125rem",
  whiteSpace: "nowrap",
  overflow: "hidden",
  textOverflow: "ellipsis",
  "&:hover": {
    background: tokens.hoverSurface,
  },
  "&[aria-current='page']": {
    background: "#e7e3dc",
    fontWeight: 600,
    color: tokens.ink,
  },
  "&[hidden]": {
    display: "none",
  },
});

const cmsFileExtStyles = css({
  color: tokens.muted,
  fontSize: "0.74rem",
  fontWeight: 400,
});

const cmsDeleteBtnStyles = css({
  appearance: "none",
  width: "1.85rem",
  height: "1.85rem",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  border: `1px solid transparent`,
  background: "transparent",
  color: tokens.muted,
  borderRadius: "4px",
  cursor: "pointer",
  "&:hover": {
    color: tokens.danger,
    background: tokens.dangerSurface,
    borderColor: tokens.danger,
  },
});

function renderTreeNodes(
  nodes: TreeNode[],
  activeRouteId: string,
  siteId: string,
  showExt: boolean,
): RemixNode[] {
  return nodes.map((node) => {
    if (node.kind === "folder") {
      const isOpen = folderContainsRoute(node.path, activeRouteId);
      return (
        <details
          key={`dir:${node.path}`}
          data-tree-folder={node.path}
          open={isOpen}
          mix={cmsFolderDetailsStyles}
        >
          <summary>
            <svg
              data-chevron="true"
              width="12"
              height="12"
              viewBox="0 0 12 12"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M4.25 2.5L7.75 6L4.25 9.5"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            <svg
              width="13"
              height="13"
              viewBox="0 0 16 16"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M2 4.25C2 3.56 2.56 3 3.25 3H6.1c.33 0 .64.13.88.36l.77.78c.16.16.38.25.6.25h4.4c.69 0 1.25.56 1.25 1.25v6.11c0 .69-.56 1.25-1.25 1.25h-9.5C2.56 13 2 12.44 2 11.75V4.25Z"
                stroke="currentColor"
                strokeWidth="1.25"
              />
            </svg>
            {node.indexNote ? (
              <a
                href={`/${siteId}/edit/${node.indexNote.routeId}`}
                data-tree-file={node.indexNote.routeId}
                data-tree-rkey={node.indexNote.rkey}
                data-tree-search={`${node.indexNote.routeId} ${node.indexNote.title} ${node.indexNote.subtitle ?? ""}`.toLowerCase()}
                aria-current={
                  node.indexNote.routeId === activeRouteId ? "page" : undefined
                }
                mix={cmsFolderIndexLinkStyles}
              >
                {node.name}
              </a>
            ) : (
              <span>{node.name}</span>
            )}
            <span mix={cmsFolderCountStyles}>{node.fileCount}</span>
          </summary>
          <div mix={cmsFolderChildrenStyles}>
            {renderTreeNodes(node.children, activeRouteId, siteId, showExt)}
          </div>
        </details>
      );
    }

    const stem = node.name.replace(/\.md$/i, "");
    const searchKey =
      `${node.routeId} ${node.title} ${node.subtitle ?? ""}`.toLowerCase();
    return (
      <a
        key={`file:${node.routeId}`}
        href={`/${siteId}/edit/${node.routeId}`}
        data-tree-file={node.routeId}
        data-tree-rkey={node.rkey}
        data-tree-search={searchKey}
        aria-current={node.routeId === activeRouteId ? "page" : undefined}
        mix={cmsFileLinkStyles}
      >
        <svg
          width="12"
          height="12"
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
          mix={css({ color: tokens.muted, flexShrink: 0 })}
        >
          <path
            d="M4 2.5h5.2L12.5 5.8V13.5H4V2.5Z"
            stroke="currentColor"
            strokeWidth="1.25"
            strokeLinejoin="round"
          />
          <path
            d="M9 2.5V6h3.5"
            stroke="currentColor"
            strokeWidth="1.25"
            strokeLinejoin="round"
          />
        </svg>
        <span>
          {showExt ? (
            <>
              {stem}
              <span mix={cmsFileExtStyles}>.md</span>
            </>
          ) : (
            node.title || stem
          )}
        </span>
      </a>
    );
  });
}

export function renderTeaCmsSidebar(props: {
  user: PageUser;
  localDomain: string;
  site: SiteKit;
  sites: SiteKit[];
  activeTab: "pages" | "assets" | "plugin";
  activePluginKey?: string;
  routeId?: string;
  note?: GardenNote;
  allNotes: GardenNote[];
  stats: SiteStorageStats;
  sitePublicOrigin?: string;
  authOrigin?: string;
  pluginTabs?: TeaCmsPluginTabItem[];
}) {
  const { site, activeTab, activePluginKey, routeId, note, allNotes, stats } =
    props;
  const tree = buildFileTree(allNotes);
  const showExt = site.features.obsidianSync;
  const pct = Math.min(
    100,
    Math.round((stats.totalBytes / Math.max(1, stats.quotaBytes)) * 100),
  );
  const basePublic = props.sitePublicOrigin ?? `https://${site.domain}`;
  const liveUrl =
    routeId === "home" || !routeId
      ? `${basePublic}/`
      : `${basePublic}/${routeId}`;
  const logoutAction = props.authOrigin
    ? `${props.authOrigin}/logout`
    : "/logout";

  return (
    <aside
      id="cms-sidebar"
      data-open="false"
      mix={studioSidebarStyles}
      aria-label="Site navigation"
    >
      <div mix={cmsSidebarSiteBarStyles}>
        <div mix={cmsSidebarTabsStyles}>
          <a
            href={`/${site.id}`}
            aria-current={activeTab === "pages" ? "page" : undefined}
          >
            Pages ({allNotes.length})
          </a>
          <a
            href={`/${site.id}/assets`}
            aria-current={activeTab === "assets" ? "page" : undefined}
          >
            Assets ({stats.assetCount})
          </a>
          {(props.pluginTabs ?? []).map((tab) => {
            const tabKey = `${tab.pluginId}:${tab.tabId}`;
            return (
              <a
                key={tabKey}
                href={`/${site.id}/plugins/${tab.pluginId}/${tab.tabId}`}
                data-cms-frame-link="true"
                data-plugin-key={tabKey}
                aria-current={
                  activeTab === "plugin" && activePluginKey === tabKey
                    ? "page"
                    : undefined
                }
              >
                {tab.label}
                {tab.badge != null ? ` (${tab.badge})` : ""}
              </a>
            );
          })}
        </div>
      </div>

      {(activeTab === "pages" || activeTab === "plugin") && (
        <>
          <div mix={cmsSidebarToolbarStyles}>
            <input
              id="tree-filter"
              type="search"
              placeholder={`Filter ${allNotes.length} ${showExt ? "files" : "pages"}…`}
              aria-label="Filter files"
              mix={cmsSearchInputStyles}
            />
            <button
              id="tree-new-toggle"
              type="button"
              title="New page"
              aria-label="New page"
              mix={cmsIconBtnStyles}
            >
              +
            </button>
            {note && routeId && (
              <button
                id="page-delete-btn"
                type="button"
                title={`Delete ${routeId}`}
                aria-label={`Delete ${routeId}`}
                mix={cmsDeleteBtnStyles}
              >
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 16 16"
                  fill="none"
                  aria-hidden="true"
                >
                  <path
                    d="M3 4.5h10M6.25 4.5V3.25c0-.41.34-.75.75-.75h2c.41 0 .75.34.75.75V4.5m2 0-.55 8.1c-.04.51-.46.9-.97.9H5.77c-.51 0-.93-.39-.97-.9L4.25 4.5M6.75 7.25v3.75M9.25 7.25v3.75"
                    stroke="currentColor"
                    strokeWidth="1.25"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
            )}
          </div>

          <form
            id="tree-new-form"
            method="get"
            action={`/${site.id}/edit`}
            hidden
            mix={cmsNewFileBarStyles}
          >
            <input
              id="tree-new-input"
              name="path"
              placeholder={showExt ? "posts/my-note" : "new-page"}
              required
              mix={cmsSearchInputStyles}
            />
            <button type="submit" mix={cmsSaveBtnStyles}>
              Go
            </button>
          </form>

          <nav id="cms-file-tree" mix={cmsTreeScrollStyles}>
            {renderTreeNodes(tree, routeId ?? "", site.id, showExt)}
          </nav>
        </>
      )}

      {activeTab === "assets" && (
        <>
          <div mix={cmsSidebarToolbarStyles}>
            <input
              id="asset-tree-filter"
              type="search"
              placeholder={`Filter ${stats.assetCount} assets…`}
              aria-label="Filter assets in sidebar"
              mix={cmsSearchInputStyles}
            />
          </div>
          <nav id="cms-asset-tree" mix={cmsTreeScrollStyles}>
            {(() => {
              const folders = new Map<string, typeof stats.assets>();
              const rootFiles: typeof stats.assets = [];
              for (const asset of stats.assets) {
                const slash = asset.name.lastIndexOf("/");
                if (slash > 0) {
                  const dir = asset.name.slice(0, slash);
                  const list = folders.get(dir) ?? [];
                  list.push(asset);
                  folders.set(dir, list);
                } else {
                  rootFiles.push(asset);
                }
              }
              const sortedFolders = [...folders.keys()].toSorted((a, b) =>
                a.localeCompare(b),
              );
              return (
                <>
                  <button
                    type="button"
                    data-asset-folder=""
                    aria-current="true"
                    mix={cmsFileLinkStyles}
                    style={{
                      width: "100%",
                      border: "none",
                      background: "transparent",
                      textAlign: "left",
                      cursor: "pointer",
                    }}
                  >
                    <svg
                      width="13"
                      height="13"
                      viewBox="0 0 16 16"
                      fill="none"
                      aria-hidden="true"
                    >
                      <rect
                        x="2"
                        y="2.5"
                        width="12"
                        height="11"
                        rx="1.5"
                        stroke="currentColor"
                        strokeWidth="1.2"
                      />
                      <circle cx="5.5" cy="6" r="1.2" fill="currentColor" />
                      <path
                        d="M3.5 11.5l3-3 2 2 2.5-2.5 1.5 1.5"
                        stroke="currentColor"
                        strokeWidth="1.2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                    <span>All files ({stats.assetCount})</span>
                  </button>
                  {sortedFolders.map((dir) => {
                    const list = folders.get(dir) ?? [];
                    return (
                      <details
                        key={dir}
                        data-asset-folder-group={dir}
                        mix={cmsFolderDetailsStyles}
                      >
                        <summary title={dir}>
                          <span
                            data-asset-folder={dir}
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: "0.35rem",
                              flex: 1,
                              minWidth: 0,
                              overflow: "hidden",
                            }}
                          >
                            <svg
                              width="13"
                              height="13"
                              viewBox="0 0 16 16"
                              fill="none"
                              aria-hidden="true"
                              style={{ flexShrink: 0 }}
                            >
                              <path
                                d="M2 4.5A1.5 1.5 0 0 1 3.5 3h3l1.3 1.5h4.7A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5v-7Z"
                                stroke="currentColor"
                                strokeWidth="1.2"
                              />
                            </svg>
                            <span
                              style={{
                                flex: 1,
                                minWidth: 0,
                                overflow: "hidden",
                                textOverflow: "ellipsis",
                                whiteSpace: "nowrap",
                              }}
                            >
                              {dir}
                            </span>
                            <span
                              mix={cmsFolderCountStyles}
                              style={{ flexShrink: 0 }}
                            >
                              {list.length}
                            </span>
                          </span>
                        </summary>
                        <div mix={cmsFolderChildrenStyles}>
                          {list.map((asset) => {
                            const base = asset.name.slice(
                              asset.name.lastIndexOf("/") + 1,
                            );
                            return (
                              <button
                                key={asset.name}
                                type="button"
                                title={asset.name}
                                data-asset-file-btn={asset.name}
                                data-asset-search={asset.name.toLowerCase()}
                                mix={cmsFileLinkStyles}
                                style={{
                                  width: "100%",
                                  border: "none",
                                  background: "transparent",
                                  textAlign: "left",
                                  cursor: "pointer",
                                }}
                              >
                                <span
                                  style={{
                                    flex: 1,
                                    minWidth: 0,
                                    overflow: "hidden",
                                    textOverflow: "ellipsis",
                                    whiteSpace: "nowrap",
                                  }}
                                >
                                  {base}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </details>
                    );
                  })}
                  {rootFiles.map((asset) => (
                    <button
                      key={asset.name}
                      type="button"
                      title={asset.name}
                      data-asset-file-btn={asset.name}
                      data-asset-search={asset.name.toLowerCase()}
                      mix={cmsFileLinkStyles}
                      style={{
                        width: "100%",
                        border: "none",
                        background: "transparent",
                        textAlign: "left",
                        cursor: "pointer",
                      }}
                    >
                      <span
                        style={{
                          flex: 1,
                          minWidth: 0,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {asset.name}
                      </span>
                    </button>
                  ))}
                </>
              );
            })()}
          </nav>
        </>
      )}

      <div mix={studioSidebarFooterStyles}>
        {pct >= 90 && (
          <div mix={cmsQuotaBarWrapStyles}>
            <div mix={studioSidebarFooterRowStyles}>
              <a
                href={`/${site.id}/assets`}
                mix={css({
                  color: tokens.danger,
                  textDecoration: "none",
                  fontSize: "0.72rem",
                  "&:hover": { color: tokens.ink },
                })}
              >
                Storage: <strong>{formatBytes(stats.totalBytes)}</strong> /{" "}
                {formatBytes(stats.quotaBytes)}
              </a>
              <span mix={css({ fontSize: "0.7rem", color: tokens.danger })}>
                {pct}%
              </span>
            </div>
            <div mix={cmsQuotaTrackStyles}>
              <div
                mix={[
                  cmsQuotaFillStyles,
                  css({
                    width: `${pct}%`,
                    background: tokens.danger,
                  }),
                ]}
              />
            </div>
          </div>
        )}
        <div mix={studioSidebarFooterRowStyles}>
          <a id="page-live-link" href={liveUrl} mix={studioFooterLinkStyles}>
            View site ↗
          </a>
        </div>
        <div mix={studioSidebarFooterRowStyles}>
          <span
            mix={css({
              fontFamily: tokens.font.mono,
              fontSize: "0.72rem",
              color: tokens.ink,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            })}
            title={props.user.handle}
          >
            @{shortUsername(props.user.handle, props.localDomain)}
          </span>
          <form method="post" action={logoutAction}>
            <button
              type="submit"
              mix={[
                studioFooterLinkStyles,
                css({
                  appearance: "none",
                  border: "none",
                  background: "transparent",
                  padding: 0,
                  cursor: "pointer",
                }),
              ]}
            >
              Sign out
            </button>
          </form>
        </div>
      </div>
    </aside>
  );
}

export function renderTeaCmsSiteTrigger(
  site: SiteKit,
  sites: SiteKit[],
  hrefSuffix = "",
) {
  return (
    <span mix={cmsTopSiteWrapStyles}>
      {sites.length > 1 ? (
        <>
          <button
            id="cms-site-trigger"
            type="button"
            aria-haspopup="menu"
            aria-expanded="false"
            aria-controls="cms-site-menu"
            mix={cmsSecretSiteTriggerStyles}
          >
            {site.domain}
          </button>
          <div id="cms-site-menu" role="menu" hidden mix={cmsSiteMenuStyles}>
            {sites.map((s) => (
              <a
                key={s.id}
                role="menuitem"
                href={`/${s.id}${hrefSuffix}`}
                aria-current={s.id === site.id ? "true" : undefined}
              >
                <span>{s.domain}</span>
                {s.id === site.id && <span aria-hidden="true">✓</span>}
              </a>
            ))}
          </div>
        </>
      ) : (
        <a href={`/${site.id}`} mix={cmsBrandStyles}>
          {site.domain}
        </a>
      )}
    </span>
  );
}
