import { Badge, Inline, Notice, Panel, Stack, Text } from "@harrhy/ui/native";
import {
  composeTheme,
  densityOverrides,
  gardenTheme,
  graphiteTheme,
  themeRoot,
  themeStyles,
  tokens,
} from "@harrhy/ui/theme";
import { space } from "@harrhy/ui/spacing";
import { css, unsafeHTML, type Handle, type RemixNode } from "remix/component";
import { renderToString } from "remix/component/server";
import { displayHandle } from "@harrhy/atproto";
import {
  buildNoteIndex,
  deslugifyFeedId,
  getBreadcrumbs,
  getDisplayName,
  getFeedPosts,
  getFeedTree,
  getNoteRouteId,
  getNoteUrl,
  getRenderedTitle,
  shouldIncludeTitleInBreadcrumbs,
  type GardenNote,
} from "./shared/garden.ts";
import {
  buildFileTree,
  folderContainsRoute,
  type TreeNode,
} from "./shared/file-tree.ts";
import {
  ensureMarkdownContent,
  formatBytes,
  type SiteChrome,
  type SiteKit,
} from "./shared/sites.ts";
import {
  adornmentStyles,
  andrewSiteStyles,
  lukeSiteStyles,
  risoStyles,
} from "./shared/site-styles.ts";
import type { SiteStorageStats } from "./site-adapter.ts";
import { extractRelMeLinks, renderMarkdown } from "./shared/markdown.tsx";
import { renderProseSsrHtml } from "@harrhy/prose/ssr";
import { proseEditorStyles } from "@harrhy/prose/styles";
import type {
  SitePluginAdminSlot,
  SitePluginComponentSpec,
} from "@harrhy/teacms/plugins";
import {
  renderPublicPluginComponent,
  type GuestbookEntryRow,
} from "./plugins/registry.tsx";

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

const gardenShellStyles = css({
  containerType: "inline-size",
  margin: 0,
  minHeight: "100dvh",
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  justifyContent: "space-between",
  background: "#fffcf0",
  color: "#100f0f",
  fontFamily: 'ui-serif, Georgia, Cambria, "Times New Roman", Times, serif',
  "& [data-mug-slot]": {
    viewTransitionName: "mug",
  },
  "@media (prefers-reduced-motion: reduce)": {
    "&::view-transition-group(*)": {
      animationDuration: "0s",
    },
  },
});

const gardenColumnStyles = css({
  width: "100%",
  maxWidth: "65ch",
  minHeight: "100dvh",
  display: "flex",
  flexDirection: "column",
  boxSizing: "border-box",
  fontSize: "1rem",
  lineHeight: 1.75,
  "@container (min-width: 768px)": {
    fontSize: "1.125rem",
    lineHeight: 1.7777778,
  },
  "@container (min-width: 1024px)": {
    fontSize: "1.25rem",
    lineHeight: 1.8,
  },
});

const gardenHeaderStyles = css({
  position: "relative",
  width: "100%",
  boxSizing: "border-box",
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  padding: "3rem 2rem 2.5rem",
  lineHeight: 1,
  fontSize: "1rem",
  "@container (min-width: 768px)": {
    fontSize: "1.125rem",
  },
  "@container (min-width: 1024px)": {
    fontSize: "1.25rem",
  },
  "& a": {
    color: "#100f0f",
    textDecoration: "none",
    fontWeight: 400,
  },
  "& a:hover": {
    textDecoration: "underline",
    textUnderlineOffset: "3px",
  },
});

const gardenNavLinksStyles = css({
  display: "flex",
  gap: "1rem",
});

const headerMugSlotStyles = css({
  position: "absolute",
  display: "none",
  top: "2rem",
  left: "9rem",
  "@container (min-width: 640px)": {
    display: "block",
  },
  "@container (min-width: 1024px)": {
    left: "-5rem",
  },
});

const homeMugSlotStyles = css({
  display: "flex",
  justifyContent: "center",
  "& canvas": {
    display: "block",
    margin: "4rem 0",
  },
});

const nowPlayingSlotStyles = css({
  margin: "1.75rem 0",
  opacity: 0,
  transition: "opacity 0.5s ease-out",
});

const gardenMainStyles = css({
  flex: 1,
  width: "100%",
  boxSizing: "border-box",
  padding: "0 2rem 1.5rem",
  margin: "0 auto",
});

const gardenFooterStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  gap: "1rem",
  width: "100%",
  paddingBottom: "2rem",
  fontSize: "0.875rem",
  color: "#878580",
});

const breadcrumbStyles = css({
  fontSize: "1.25rem",
  fontWeight: 500,
  marginBottom: "0.5rem",
  color: "#100f0f",
  "& a": {
    color: "#100f0f",
    textDecoration: "none",
  },
  "& a:hover": {
    textDecoration: "underline",
    textUnderlineOffset: "3px",
  },
});

const breadcrumbSepStyles = css({
  margin: "0 0.5rem",
});

const pageTitleStyles = css({
  fontSize: "2.25em",
  lineHeight: 1.111,
  fontWeight: 800,
  margin: "0 0 0.888em",
});

const pageSubtitleStyles = css({
  fontSize: "1.5rem",
  fontWeight: 500,
  lineHeight: 1.35,
  margin: "0 0 2.5rem",
  color: "#100f0f",
});

const feedTreeRootStyles = css({
  marginTop: space(1.5),
  "& summary": {
    cursor: "pointer",
    padding: `${space(0.75)} 0`,
    fontWeight: 500,
  },
  "& ul": {
    listStyle: "none",
    paddingLeft: space(3),
    margin: 0,
  },
});

const feedTreeYearSummaryStyles = css({
  borderTop: `2px dashed ${tokens.border}`,
});

const feedTreeYearBodyStyles = css({
  marginLeft: space(3),
  borderTop: `2px dashed ${tokens.border}`,
});

const feedTreeMonthStyles = css({
  borderBottom: `2px dashed ${tokens.border}`,
});

const feedTreeItemStyles = css({
  borderBottom: `2px dashed ${tokens.border}`,
  "&:last-child": {
    borderBottom: "none",
  },
});

const feedTreeLinkStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: space(2),
  padding: `${space(0.6)} 0`,
  color: tokens.ink,
  textDecoration: "none",
  "&:hover": {
    textDecoration: "underline",
  },
});

const feedTreeDayStyles = css({
  color: tokens.accent,
  textDecoration: "underline",
  textUnderlineOffset: "3px",
  whiteSpace: "nowrap",
});

const feedTreeDescStyles = css({
  fontSize: "0.92rem",
  textAlign: "right",
  color: tokens.ink,
});

const rssIconLinkStyles = css({
  display: "inline-block",
  color: tokens.accent,
  textDecoration: "none",
  fontSize: "1.25rem",
  marginBottom: space(1),
});

const projectCardBaseStyles = css({
  width: "12rem",
  flexDirection: "column",
  verticalAlign: "top",
  color: `${tokens.ink} !important`,
  textDecoration: "none !important",
  padding: space(1),
  marginRight: space(1),
  marginBottom: space(1.5),
  "&:hover": {
    textDecoration: "underline !important",
  },
  "& img": {
    width: "100%",
    aspectRatio: "12 / 9",
    objectFit: "cover",
    border: `1px solid ${tokens.border}`,
    marginBottom: space(1),
    marginTop: space(0.5),
    display: "block",
  },
  "& p": {
    margin: "0 !important",
    lineHeight: 1.35,
  },
});

const projectNameStyles = css({
  fontWeight: 600,
  fontSize: "1.05em",
});

const projectDescStyles = css({
  fontSize: "0.88em",
});

const projectDateStyles = css({
  fontSize: "0.85em",
  fontStyle: "italic",
  color: tokens.muted,
});

const compactGraphiteTheme = composeTheme(
  graphiteTheme,
  densityOverrides.compact,
);

const cmsBodyStyles = css({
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

const cmsTopBarStyles = css({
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

const cmsTopGroupStyles = css({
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

const cmsTopSlashStyles = css({
  display: "inline-flex",
  alignItems: "center",
  fontFamily: tokens.font.mono,
  fontSize: "0.8rem",
  lineHeight: 1.2,
  color: tokens.muted,
  opacity: 0.45,
  userSelect: "none",
});

const cmsTopCrumbStyles = css({
  display: "inline-flex",
  alignItems: "center",
  fontFamily: tokens.font.mono,
  fontSize: "0.8rem",
  fontWeight: 400,
  lineHeight: 1.2,
  color: tokens.ink,
  whiteSpace: "nowrap",
  overflow: "hidden",
  textOverflow: "ellipsis",
  minWidth: 0,
  "& a": {
    color: tokens.muted,
    textDecoration: "none",
  },
  "& a:hover": {
    color: tokens.ink,
    textDecoration: "underline",
  },
});

const cmsMobileMenuBtnStyles = css({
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

const cmsTopLinkStyles = css({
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

const cmsSegmentedStyles = css({
  display: "inline-flex",
  alignItems: "center",
  background: tokens.canvas,
  border: `1px solid ${tokens.border}`,
  borderRadius: "5px",
  padding: "2px",
  gap: "2px",
  flexShrink: 0,
  "& button": {
    appearance: "none",
    border: "none",
    background: "transparent",
    color: tokens.muted,
    fontFamily: tokens.font.ui,
    fontSize: "0.74rem",
    fontWeight: 500,
    padding: "0.2rem 0.45rem",
    borderRadius: "3px",
    cursor: "pointer",
  },
  "& button[aria-pressed='true']": {
    background: tokens.surface,
    color: tokens.ink,
    boxShadow: "0 1px 2px rgb(0 0 0 / 0.06)",
  },
  "& button[data-view-btn='split']": {
    "@media (max-width: 52rem)": {
      display: "none",
    },
  },
});

const cmsPresenceStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: "0.3rem",
  fontSize: "0.72rem",
  fontFamily: tokens.font.mono,
  color: tokens.muted,
  "&[data-peers='0']": {
    display: "none",
  },
  "& .cms-peer-pill": {
    display: "inline-flex",
    alignItems: "center",
    gap: "0.28rem",
    padding: "0.12rem 0.45rem",
    borderRadius: "999px",
    border: `1px solid ${tokens.border}`,
    background: tokens.surface,
    color: tokens.ink,
    lineHeight: 1.3,
    whiteSpace: "nowrap",
  },
  "& .cms-peer-dot": {
    width: "0.45rem",
    height: "0.45rem",
    borderRadius: "999px",
    flexShrink: 0,
  },
});

const cmsStatusStyles = css({
  fontSize: "0.76rem",
  color: tokens.muted,
  whiteSpace: "nowrap",
  "@media (max-width: 34rem)": {
    display: "none",
  },
});

const cmsKbdHintStyles = css({
  "@media (max-width: 42rem)": {
    display: "none",
  },
});

const cmsSaveBtnStyles = css({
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

const cmsWorkspaceGridStyles = css({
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

const cmsSidebarStyles = css({
  display: "flex",
  flexDirection: "column",
  minHeight: 0,
  background: tokens.canvas,
  borderRight: `1px solid ${tokens.border}`,
  "[data-sidebar-collapsed='true'] &": {
    display: "none",
  },
  "@media (max-width: 52rem)": {
    "[data-sidebar-collapsed='true'] &": {
      display: "flex",
    },
    position: "fixed",
    top: "2.75rem",
    bottom: 0,
    left: 0,
    width: "min(17.5rem, 85vw)",
    zIndex: 40,
    boxShadow: "0 12px 36px rgb(0 0 0 / 0.18)",
    transform: "translateX(-100%)",
    transition: "transform 160ms ease",
  },
  "&[data-open='true']": {
    "@media (max-width: 52rem)": {
      transform: "translateX(0)",
    },
  },
});

const cmsSidebarBackdropStyles = css({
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

const cmsQuotaTrackStyles = css({
  width: "100%",
  height: "5px",
  borderRadius: "999px",
  background: tokens.border,
  overflow: "hidden",
});

const cmsQuotaFillStyles = css({
  height: "100%",
  background: tokens.ink,
  borderRadius: "999px",
  transition: "width 180ms ease",
});

const cmsAssetsMainStyles = css({
  minHeight: 0,
  overflowY: "auto",
  padding: "1.25rem 1.5rem 3rem",
  background: tokens.surface,
  display: "flex",
  flexDirection: "column",
  gap: "1rem",
});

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

const cmsAssetsCardsGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fill, minmax(11.5rem, 1fr))",
  gap: "0.75rem",
});

const cmsAssetCardStyles = css({
  border: `1px solid ${tokens.border}`,
  borderRadius: "5px",
  background: tokens.canvas,
  overflow: "hidden",
  display: "flex",
  flexDirection: "column",
  "&[hidden]": {
    display: "none",
  },
  "& img, & video": {
    width: "100%",
    height: "7.5rem",
    objectFit: "cover",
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

const cmsSidebarFooterStyles = css({
  flexShrink: 0,
  padding: "0.55rem 0.65rem",
  borderTop: `1px solid ${tokens.border}`,
  background: tokens.surface,
  display: "flex",
  flexDirection: "column",
  gap: "0.35rem",
  fontSize: "0.76rem",
});

const cmsSidebarFooterRowStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "0.4rem",
});

const cmsSidebarToolbarStyles = css({
  display: "flex",
  alignItems: "center",
  gap: "0.375rem",
  padding: "0.5rem",
  borderBottom: `1px solid ${tokens.border}`,
});

const cmsSearchInputStyles = css({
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

const cmsIconBtnStyles = css({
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
    padding: "0 0.4rem",
    borderRadius: "4px",
    cursor: "pointer",
    color: tokens.ink,
    fontSize: "0.8125rem",
    fontWeight: 500,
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

const cmsPanesStyles = css({
  display: "grid",
  gridTemplateColumns:
    "minmax(240px, var(--cms-split, 50%)) 7px minmax(240px, 1fr)",
  minHeight: 0,
  "&[data-resizing='true']": {
    userSelect: "none",
    cursor: "col-resize",
    "& iframe": {
      pointerEvents: "none",
    },
  },
  "&[data-view='edit']": {
    gridTemplateColumns: "minmax(0, 1fr)",
  },
  "&[data-view='edit'] [data-preview-pane], &[data-view='edit'] [data-split-handle]":
    {
      display: "none !important",
    },
  "&[data-view='preview']": {
    gridTemplateColumns: "minmax(0, 1fr)",
  },
  "&[data-view='preview'] [data-editor-pane], &[data-view='preview'] [data-split-handle]":
    {
      display: "none !important",
    },
  "@media (max-width: 52rem)": {
    gridTemplateColumns: "minmax(0, 1fr)",
    "& [data-split-handle]": {
      display: "none !important",
    },
    "&[data-view='split'] [data-preview-pane]": {
      display: "none !important",
    },
  },
});

const cmsSplitHandleStyles = css({
  position: "relative",
  cursor: "col-resize",
  touchAction: "none",
  background: tokens.canvas,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  transition: "background 120ms ease",
  "&::before": {
    content: '""',
    position: "absolute",
    top: 0,
    bottom: 0,
    left: "50%",
    width: "1px",
    transform: "translateX(-50%)",
    background: tokens.border,
    transition: "background 120ms ease, width 120ms ease",
  },
  "&::after": {
    content: '""',
    position: "relative",
    zIndex: 1,
    width: "3px",
    height: "28px",
    borderRadius: "999px",
    background: tokens.border,
    opacity: 0.7,
    transition: "background 120ms ease, opacity 120ms ease",
  },
  "&:hover, &:focus-visible, &[data-dragging='true']": {
    background: tokens.hoverSurface,
    outline: "none",
  },
  "&:hover::before, &:focus-visible::before, &[data-dragging='true']::before": {
    background: tokens.accent,
    width: "2px",
  },
  "&:hover::after, &:focus-visible::after, &[data-dragging='true']::after": {
    background: tokens.accent,
    opacity: 1,
  },
});

const cmsEditorPaneStyles = css({
  display: "flex",
  flexDirection: "column",
  minHeight: 0,
  minWidth: 0,
  background: tokens.surface,
});

const cmsPropsStripStyles = css({
  flexShrink: 0,
  padding: "0.65rem 1.25rem 0.6rem",
  borderBottom: `1px solid ${tokens.border}`,
  display: "flex",
  flexDirection: "column",
  gap: "0.45rem",
});

const cmsTitleInputStyles = css({
  width: "100%",
  boxSizing: "border-box",
  border: "none",
  outline: "none",
  background: "transparent",
  color: tokens.ink,
  fontFamily: tokens.font.ui,
  fontSize: "1.15rem",
  fontWeight: 700,
  letterSpacing: "-0.02em",
  padding: 0,
});

const cmsPropsRowStyles = css({
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1.3fr) auto",
  gap: "0.75rem",
  alignItems: "center",
  "@media (max-width: 42rem)": {
    gridTemplateColumns: "1fr",
  },
});

const cmsPropFieldStyles = css({
  display: "flex",
  alignItems: "center",
  gap: "0.4rem",
  fontSize: "0.76rem",
  color: tokens.muted,
  "& input, & select": {
    flex: 1,
    minWidth: 0,
    border: "none",
    outline: "none",
    background: tokens.canvas,
    color: tokens.ink,
    fontFamily: tokens.font.mono,
    fontSize: "0.76rem",
    padding: "0.2rem 0.4rem",
    borderRadius: "3px",
  },
  "& input:focus, & select:focus": {
    boxShadow: `0 0 0 1px ${tokens.control.border}`,
  },
});

const cmsFormatBarStyles = css({
  flexShrink: 0,
  display: "flex",
  alignItems: "center",
  flexWrap: "wrap",
  gap: "0.25rem",
  padding: "0.35rem 1.1rem",
  borderBottom: `1px solid ${tokens.border}`,
  background: tokens.canvas,
  "& button, & select": {
    appearance: "none",
    border: `1px solid transparent`,
    background: "transparent",
    color: tokens.ink,
    fontFamily: tokens.font.ui,
    fontSize: "0.75rem",
    fontWeight: 500,
    padding: "0.2rem 0.45rem",
    borderRadius: "3px",
    cursor: "pointer",
  },
  "& button:hover, & select:hover": {
    background: tokens.hoverSurface,
    borderColor: tokens.border,
  },
});

const cmsFormatSepStyles = css({
  width: "1px",
  height: "0.9rem",
  background: tokens.border,
  margin: "0 0.2rem",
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

const cmsContextMenuStyles = css({
  position: "fixed",
  zIndex: 60,
  minWidth: "11.5rem",
  padding: "0.25rem",
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  borderRadius: "6px",
  boxShadow: "0 10px 28px rgb(0 0 0 / 0.16)",
  display: "flex",
  flexDirection: "column",
  gap: "2px",
  "&[hidden]": {
    display: "none !important",
  },
  "& button": {
    appearance: "none",
    border: "none",
    background: "transparent",
    color: tokens.ink,
    fontFamily: tokens.font.ui,
    fontSize: "0.8rem",
    textAlign: "left",
    padding: "0.35rem 0.55rem",
    borderRadius: "4px",
    cursor: "pointer",
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
  },
  "& button:hover": {
    background: tokens.hoverSurface,
  },
  "& button[data-danger='true']": {
    color: tokens.danger,
  },
  "& button[data-danger='true']:hover": {
    background: tokens.dangerSurface,
  },
  "& hr": {
    border: "none",
    borderTop: `1px solid ${tokens.border}`,
    margin: "0.2rem 0",
  },
});

const cmsConfirmDialogStyles = css({
  width: "min(26rem, 90vw)",
  padding: "1.25rem",
  border: `1px solid ${tokens.border}`,
  borderRadius: "6px",
  background: tokens.surface,
  color: tokens.ink,
  boxShadow: "0 16px 48px rgb(0 0 0 / 0.18)",
  "&::backdrop": {
    background: "rgb(29 27 25 / 0.35)",
  },
  "& h2": {
    margin: "0 0 0.5rem",
    fontSize: "1rem",
    fontWeight: 700,
  },
  "& p": {
    margin: "0 0 1.1rem",
    fontSize: "0.85rem",
    color: tokens.muted,
    lineHeight: 1.5,
  },
});

const cmsDangerBtnStyles = css({
  appearance: "none",
  border: `1px solid ${tokens.danger}`,
  background: tokens.danger,
  color: tokens.onDanger,
  fontFamily: tokens.font.ui,
  fontSize: "0.8rem",
  fontWeight: 600,
  padding: "0.35rem 0.75rem",
  borderRadius: "4px",
  cursor: "pointer",
  "&:hover": {
    opacity: 0.9,
  },
  "&:disabled": {
    opacity: 0.55,
    cursor: "wait",
  },
});

const cmsAssetDialogStyles = css({
  width: "min(52rem, 92vw)",
  maxHeight: "82dvh",
  padding: 0,
  border: `1px solid ${tokens.border}`,
  borderRadius: "6px",
  background: tokens.surface,
  color: tokens.ink,
  boxShadow: "0 16px 48px rgb(0 0 0 / 0.18)",
  "&::backdrop": {
    background: "rgb(29 27 25 / 0.35)",
  },
});

const cmsAssetGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fill, minmax(8.5rem, 1fr))",
  gap: "0.6rem",
  padding: "0.85rem",
  overflowY: "auto",
  maxHeight: "calc(82dvh - 4rem)",
  "& button": {
    appearance: "none",
    display: "flex",
    flexDirection: "column",
    gap: "0.3rem",
    padding: "0.35rem",
    border: `1px solid ${tokens.border}`,
    borderRadius: "4px",
    background: tokens.canvas,
    color: tokens.ink,
    textAlign: "left",
    cursor: "pointer",
    overflow: "hidden",
  },
  "& button:hover": {
    borderColor: tokens.ink,
    background: tokens.hoverSurface,
  },
  "& img, & video": {
    width: "100%",
    height: "5.25rem",
    objectFit: "cover",
    borderRadius: "3px",
    background: "#e7e4df",
    display: "block",
  },
  "& span": {
    fontSize: "0.7rem",
    fontFamily: tokens.font.mono,
    color: tokens.muted,
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
    width: "100%",
  },
});

const cmsPreviewPaneStyles = css({
  containerType: "inline-size",
  minHeight: 0,
  minWidth: 0,
  overflowY: "auto",
  background: "#fffcf0",
  color: "#100f0f",
  padding: "0 1.5rem 2rem",
  fontFamily: 'ui-serif, Georgia, Cambria, "Times New Roman", Times, serif',
  fontSize: "1.08rem",
  lineHeight: 1.78,
});

const cmsPreviewInnerStyles = css({
  maxWidth: "65ch",
  minHeight: "100%",
  margin: "0 auto",
  display: "flex",
  flexDirection: "column",
  "& [data-mug-home='true'] canvas": {
    margin: "2rem 0",
  },
});

const cmsPreviewHeaderStyles = css({
  position: "relative",
  width: "100%",
  boxSizing: "border-box",
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  padding: "2.25rem 0 2rem",
  lineHeight: 1,
  fontSize: "1.08rem",
  "& a": {
    color: "#100f0f",
    textDecoration: "none",
    fontWeight: 400,
  },
  "& a:hover": {
    textDecoration: "underline",
    textUnderlineOffset: "3px",
  },
});

const cmsPreviewHeaderBrandStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: "0.5rem",
});

const cmsPreviewFooterStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  gap: "1rem",
  width: "100%",
  padding: "2.5rem 0 1rem",
  marginTop: "auto",
  fontSize: "0.875rem",
  color: "#878580",
});

export interface PageUser {
  did: string;
  handle: string;
}

function shortUsername(handle: string, localDomain: string): string {
  const formatted = displayHandle(handle, localDomain);
  return formatted.startsWith("@") ? formatted.slice(1) : formatted;
}

function MugView(handle: Handle<{ home: boolean }>) {
  return () => {
    const props = handle.props;
    return (
      <div
        data-mug-slot="true"
        data-mug-home={props.home ? "true" : "false"}
        mix={props.home ? homeMugSlotStyles : undefined}
      >
        <canvas
          width={props.home ? 250 : 100}
          height={props.home ? 180 : 50}
          aria-label="Spinning tea mug"
        />
      </div>
    );
  };
}

function encodeAssetSrc(raw: string): string {
  if (!raw.startsWith("/asset/")) return raw;
  const tail = raw.slice("/asset/".length);
  return `/asset/${tail
    .split("/")
    .map((s) => encodeURIComponent(decodeURIComponent(s)))
    .join("/")}`;
}

function renderGardenComponent(
  name: string,
  props: Record<string, string>,
  notes: GardenNote[],
  isHome: boolean,
  origin: string,
): RemixNode {
  switch (name) {
    case "Mug":
      return <MugView home={isHome} />;

    case "NowPlaying":
      return <div data-now-playing="true" mix={nowPlayingSlotStyles} />;

    case "Letterbird":
      return (
        <div mix={css({ margin: `${space(3)} 0` })}>
          <iframe
            src="https://letterbird.co/jackharrhy"
            mix={css({ width: "100%", height: "400px", border: 0 })}
            title="Contact form"
          />
        </div>
      );

    case "Project": {
      const variant = props.variant ?? "default";
      const external =
        props.link?.startsWith("http://") || props.link?.startsWith("https://");
      return (
        <a
          href={props.link ?? "#"}
          target={external ? "_blank" : undefined}
          rel={external ? "noopener noreferrer" : undefined}
          mix={[
            projectCardBaseStyles,
            css({
              display: variant === "block" ? "flex" : "inline-flex",
              fontSize: variant === "small" ? "0.84rem" : "1rem",
            }),
          ]}
        >
          {props.image && (
            <img src={encodeAssetSrc(props.image)} alt="" loading="lazy" />
          )}
          {props.name && <p mix={projectNameStyles}>{props.name}</p>}
          {props.description && (
            <p mix={projectDescStyles}>{props.description}</p>
          )}
          {props.date && <p mix={projectDateStyles}>{props.date}</p>}
        </a>
      );
    }

    case "Feed": {
      const source = props.source ?? "linkblog";
      const limit = Number(props.limit) || undefined;
      const items = getFeedPosts(notes, source).slice(0, limit);
      return (
        <ul>
          {items.map((item) => {
            const id = getNoteRouteId(item);
            return (
              <li key={item.uri}>
                <p>
                  <a href={getNoteUrl(item)}>{deslugifyFeedId(id)}</a>
                  {item.subtitle && <> {item.subtitle}</>}
                </p>
              </li>
            );
          })}
        </ul>
      );
    }

    case "FeedTree": {
      const source = props.source ?? "linkblog";
      const tree = getFeedTree(notes, source);
      const years = Object.entries(tree).toSorted((a, b) =>
        b[0].localeCompare(a[0]),
      );
      return (
        <div>
          <a
            href={`${origin}/${source}/rss.xml`}
            aria-label="RSS feed"
            mix={rssIconLinkStyles}
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M4 11a9 9 0 0 1 9 9" />
              <path d="M4 4a16 16 0 0 1 16 16" />
              <circle cx="5" cy="19" r="1" fill="currentColor" />
            </svg>
          </a>
          <div mix={feedTreeRootStyles}>
            {years.map(([year, months]) => (
              <details key={year} open>
                <summary mix={feedTreeYearSummaryStyles}>{year}</summary>
                <div mix={feedTreeYearBodyStyles}>
                  {Object.entries(months)
                    .toSorted((a, b) => b[0].localeCompare(a[0]))
                    .map(([month, days]) => (
                      <details
                        key={`${year}-${month}`}
                        open
                        mix={feedTreeMonthStyles}
                      >
                        <summary>{month}</summary>
                        <ul>
                          {Object.entries(days)
                            .toSorted((a, b) => b[0].localeCompare(a[0]))
                            .map(([day, post]) => (
                              <li key={post.uri} mix={feedTreeItemStyles}>
                                <a
                                  href={getNoteUrl(post)}
                                  mix={feedTreeLinkStyles}
                                >
                                  <span mix={feedTreeDayStyles}>{day}</span>
                                  {post.subtitle && (
                                    <span mix={feedTreeDescStyles}>
                                      {post.subtitle}
                                    </span>
                                  )}
                                </a>
                              </li>
                            ))}
                        </ul>
                      </details>
                    ))}
                </div>
              </details>
            ))}
          </div>
        </div>
      );
    }

    default:
      return null;
  }
}

function GardenDocument(
  handle: Handle<{
    title?: string;
    description?: string;
    origin: string;
    relMeLinks?: string[];
    noFooter?: boolean;
    children: RemixNode;
  }>,
) {
  return () => {
    const props = handle.props;
    const docTitle = props.title
      ? `${props.title.replaceAll("/", " / ")} · Jack Harrhy`
      : "Jack Harrhy";
    return (
      <html lang="en">
        <head>
          <meta charSet="utf-8" />
          <meta name="viewport" content="width=device-width,initial-scale=1" />
          <title>{docTitle}</title>
          {props.description && (
            <meta name="description" content={props.description} />
          )}
          {["linkblog", "posts", "devblog"].map((source) => (
            <link
              key={source}
              rel="alternate"
              type="application/rss+xml"
              href={`${props.origin}/${source}/rss.xml`}
              title={`${source === "devblog" ? "Devblog" : source === "linkblog" ? "Linkblog" : "Posts"} - Jack Harrhy`}
            />
          ))}
          {(props.relMeLinks ?? []).map((href) => (
            <link key={href} href={href} rel="me" />
          ))}
          <script type="module" src="/assets/garden-client.js" />
        </head>
        <body mix={[themeStyles(gardenTheme), themeRoot, gardenShellStyles]}>
          <div data-garden-shell="true" mix={gardenColumnStyles}>
            <header mix={gardenHeaderStyles}>
              {props.title && (
                <div mix={headerMugSlotStyles}>
                  <MugView home={false} />
                </div>
              )}
              <a href="/">Jack Harrhy</a>
              <nav aria-label="Primary" mix={gardenNavLinksStyles}>
                <a href="/about">About</a>
                <a href="/projects">Projects</a>
                <a href="/now">Now</a>
              </nav>
            </header>
            <main mix={gardenMainStyles}>{props.children}</main>
            {!props.noFooter && (
              <footer mix={gardenFooterStyles}>
                <span>Made with 🫖</span>
              </footer>
            )}
          </div>
        </body>
      </html>
    );
  };
}

export function renderGardenPage(props: {
  note: GardenNote;
  allNotes: GardenNote[];
  origin: string;
}) {
  const { note, allNotes, origin } = props;
  const routeId = getNoteRouteId(note);
  const isHome = routeId === "home";
  const displayName = getDisplayName(note);
  const index = buildNoteIndex(allNotes);
  const breadcrumbs = getBreadcrumbs(
    note,
    displayName,
    new Set(index.byRouteId.keys()),
  );
  const renderedTitle = getRenderedTitle(note, displayName);
  const relMeLinks = extractRelMeLinks(note.content);

  const body = renderMarkdown(note.content, {
    resolveLink: (target) => index.resolveLink(target),
    renderComponent: (name, compProps) =>
      renderGardenComponent(name, compProps, allNotes, isHome, origin),
  });

  return (
    <GardenDocument
      title={isHome ? undefined : displayName}
      description={note.subtitle}
      origin={origin}
      relMeLinks={relMeLinks}
      noFooter={isHome}
    >
      {!isHome && (
        <>
          {breadcrumbs.length > 0 && (
            <div mix={breadcrumbStyles}>
              {breadcrumbs.map((crumb, idx) => (
                <span key={`${crumb.name}-${idx}`}>
                  {crumb.path ? (
                    <a href={crumb.path}>{crumb.name}</a>
                  ) : (
                    <span>{crumb.name}</span>
                  )}
                  {idx < breadcrumbs.length - 1 && (
                    <span mix={breadcrumbSepStyles}>/</span>
                  )}
                </span>
              ))}
            </div>
          )}
          <h1 mix={pageTitleStyles}>{renderedTitle}</h1>
        </>
      )}
      {!isHome &&
        note.subtitle &&
        !shouldIncludeTitleInBreadcrumbs(routeId) && (
          <p mix={pageSubtitleStyles}>{note.subtitle}</p>
        )}
      {body}
    </GardenDocument>
  );
}

export function renderGardenNotFound(props: {
  allNotes: GardenNote[];
  origin: string;
}) {
  const index = buildNoteIndex(props.allNotes);
  const custom404 = index.byRouteId.get("404");
  if (custom404) {
    return renderGardenPage({
      note: custom404,
      allNotes: props.allNotes,
      origin: props.origin,
    });
  }
  return (
    <GardenDocument title="Not Found" origin={props.origin}>
      <h1 mix={pageTitleStyles}>Not Found</h1>
      <p>
        Nothing at this path. <a href="/">Back home</a>.
      </p>
    </GardenDocument>
  );
}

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

function renderGardenPreviewNode(props: {
  path: string;
  title: string;
  subtitle?: string;
  content: string;
  allNotes: GardenNote[];
  origin: string;
}): RemixNode {
  const index = buildNoteIndex(props.allNotes);
  const routeId = props.path.replace(/^\/+|\/+$/g, "").toLowerCase() || "home";
  const isHome = routeId === "home";
  const syntheticNote: GardenNote = {
    uri: `preview://${routeId}`,
    cid: "preview",
    rkey: routeId.replace(/\//g, "-"),
    path: routeId,
    title: props.title || routeId,
    subtitle: props.subtitle || undefined,
    content: props.content,
    createdAt: new Date().toISOString(),
    visibility: "public",
  };
  const displayName = getDisplayName(syntheticNote);
  const breadcrumbs = getBreadcrumbs(
    syntheticNote,
    displayName,
    new Set([...index.byRouteId.keys(), routeId]),
  );
  const renderedTitle = getRenderedTitle(syntheticNote, displayName);

  return (
    <>
      <header mix={cmsPreviewHeaderStyles}>
        <span mix={cmsPreviewHeaderBrandStyles}>
          {!isHome && <MugView home={false} />}
          <a href="/">Jack Harrhy</a>
        </span>
        <nav aria-label="Preview navigation" mix={gardenNavLinksStyles}>
          <a href="/about">About</a>
          <a href="/projects">Projects</a>
          <a href="/now">Now</a>
        </nav>
      </header>
      <div mix={css({ flex: 1 })}>
        {!isHome && breadcrumbs.length > 0 && (
          <div mix={breadcrumbStyles}>
            {breadcrumbs.map((crumb, idx) => (
              <span key={`${crumb.name}-${idx}`}>
                {crumb.path ? (
                  <a href={crumb.path}>{crumb.name}</a>
                ) : (
                  <span>{crumb.name}</span>
                )}
                {idx < breadcrumbs.length - 1 && (
                  <span mix={breadcrumbSepStyles}>/</span>
                )}
              </span>
            ))}
          </div>
        )}
        {!isHome && renderedTitle && (
          <h1 mix={pageTitleStyles}>{renderedTitle}</h1>
        )}
        {!isHome &&
          props.subtitle &&
          !shouldIncludeTitleInBreadcrumbs(routeId) && (
            <p mix={pageSubtitleStyles}>{props.subtitle}</p>
          )}
        {renderMarkdown(props.content, {
          resolveLink: (target) => index.resolveLink(target),
          renderComponent: (name, compProps) =>
            renderGardenComponent(
              name,
              compProps,
              props.allNotes,
              isHome,
              props.origin,
            ),
        })}
      </div>
      {!isHome && (
        <footer mix={cmsPreviewFooterStyles}>
          <span>Made with 🫖</span>
        </footer>
      )}
    </>
  );
}

function renderSitePreviewNode(props: {
  site: SiteKit;
  path: string;
  title: string;
  subtitle?: string;
  content: string;
  allNotes: GardenNote[];
  chrome?: SiteChrome;
  linkBase?: string;
  origin: string;
  searchParams?: URLSearchParams;
  guestbookEntries?: GuestbookEntryRow[];
}): RemixNode {
  if (props.site.id === "jack") {
    return renderGardenPreviewNode(props);
  }
  const markdown = ensureMarkdownContent(props.content);
  const routeId = props.path.replace(/^\/+|\/+$/g, "").toLowerCase() || "home";
  const linkBase = props.linkBase ?? `/${props.site.id}/edit`;
  const renderedBody = renderMarkdown(markdown, {
    renderComponent: (name, componentProps) =>
      renderPublicPluginComponent(name, componentProps, {
        routeId,
        searchParams: props.searchParams,
        guestbookEntries: props.guestbookEntries,
      }),
  });
  const pageHref = (slug: string) => {
    const clean = slug.replace(/^\/+|\/+$/g, "");
    if (!clean || clean === "home") {
      return linkBase.startsWith("/preview/") ? linkBase : `${linkBase}/home`;
    }
    return `${linkBase}/${clean}`;
  };

  if (props.site.id === "andrew") {
    const chrome = props.chrome;
    const categories =
      chrome?.categories && chrome.categories.length > 0
        ? chrome.categories
        : [
            {
              title: "Pages",
              items: props.allNotes.map((n) => ({
                text: n.title,
                slug: getNoteRouteId(n),
              })),
            },
          ];

    return (
      <div mix={[andrewSiteStyles, adornmentStyles, risoStyles]}>
        <div className="site-layout">
          <nav className="site-sidebar" aria-label="Main navigation">
            <a
              href={pageHref("home")}
              aria-label="Andrew Gosse Composer homepage"
            >
              {chrome?.portraitUrl ? (
                <img
                  className="site-portrait"
                  src={chrome.portraitUrl}
                  alt="Andrew Gosse portrait"
                />
              ) : (
                <strong>Andrew Gosse</strong>
              )}
            </a>
            <details className="site-menu" open>
              <summary>Menu</summary>
              <div>
                {categories.map((cat, cIdx) => (
                  <section key={`${cat.title}-${cIdx}`}>
                    <h2
                      style={
                        cat.backgroundImageUrl
                          ? {
                              backgroundImage: `url(${cat.backgroundImageUrl})`,
                            }
                          : undefined
                      }
                    >
                      {cat.title}
                    </h2>
                    <ul>
                      {cat.items.map((item) => {
                        const slug = item.slug || "home";
                        return (
                          <li key={`${cIdx}-${slug}`}>
                            <a
                              href={pageHref(slug)}
                              aria-current={
                                routeId === slug ? "page" : undefined
                              }
                            >
                              {item.text}
                            </a>
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                ))}
                <a className="contact-link" href={pageHref("contact")}>
                  Contact Me
                </a>
                {chrome?.socialLinks && chrome.socialLinks.length > 0 && (
                  <div className="social-links">
                    {chrome.socialLinks.map((link) => (
                      <a
                        key={link.url}
                        href={link.url}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {link.service}
                      </a>
                    ))}
                  </div>
                )}
              </div>
            </details>
          </nav>
          <main className="site-content">
            <article className="prose">{renderedBody}</article>
          </main>
        </div>
      </div>
    );
  }

  // Luke Blackmore 1-to-1 dark composer site
  const chrome = props.chrome;
  const isHome = routeId === "home";
  const navItems =
    chrome?.categories?.[0]?.items && chrome.categories[0].items.length > 0
      ? chrome.categories[0].items
      : props.allNotes.map((n) => ({
          text: getNoteRouteId(n),
          slug: getNoteRouteId(n),
        }));
  const socials = chrome?.socialLinks ?? [];
  const email = chrome?.footerEmail ?? "luke.blackmore.composer@gmail.com";
  const bodyContent = renderedBody;

  return (
    <div mix={lukeSiteStyles}>
      <div
        className={isHome ? "home-stage" : "page-stage"}
        style={
          isHome && chrome?.homeBackgroundUrl
            ? { backgroundImage: `url(${chrome.homeBackgroundUrl})` }
            : undefined
        }
      >
        <header className="site-header">
          <a className="site-title" href={pageHref("home")}>
            luke blackmore | composer
          </a>
          {socials.length > 0 && (
            <div className="header-socials">
              <div className="social-links">
                {socials.map((s) => (
                  <a
                    key={s.url}
                    href={s.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={s.service}
                  >
                    {s.iconUrl ? (
                      <img
                        src={s.iconUrl}
                        alt={s.service}
                        width={22}
                        height={22}
                      />
                    ) : (
                      s.service
                    )}
                  </a>
                ))}
              </div>
            </div>
          )}
          <details className="site-menu" open>
            <summary aria-label="Toggle navigation">
              <span className="menu-label">Menu</span>
            </summary>
            <nav aria-label="Main navigation">
              {navItems.map((item) => {
                const slug = item.slug || "home";
                return (
                  <a
                    key={slug}
                    href={pageHref(slug)}
                    aria-current={routeId === slug ? "page" : undefined}
                  >
                    {item.text}
                  </a>
                );
              })}
            </nav>
          </details>
        </header>
        <main id="content" className={`site-content page-${routeId}`}>
          <article className="prose">{bodyContent}</article>
        </main>
      </div>
      <footer className="site-footer">
        {socials.length > 0 && (
          <div className="social-links">
            {socials.map((s) => (
              <a
                key={`foot-${s.url}`}
                href={s.url}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={s.service}
              >
                {s.iconUrl ? (
                  <img src={s.iconUrl} alt={s.service} width={22} height={22} />
                ) : (
                  s.service
                )}
              </a>
            ))}
          </div>
        )}
        <a href={`mailto:${email}`}>{email}</a>
      </footer>
    </div>
  );
}

export async function renderSitePreviewHtml(props: {
  site: SiteKit;
  path: string;
  title: string;
  subtitle?: string;
  content: string;
  allNotes: GardenNote[];
  chrome?: SiteChrome;
  origin: string;
}): Promise<string> {
  return await renderToString(renderSitePreviewNode(props));
}

export function renderStandaloneSitePage(props: {
  site: SiteKit;
  path: string;
  title: string;
  content: string;
  allNotes: GardenNote[];
  chrome?: SiteChrome;
  linkBase: string;
  searchParams?: URLSearchParams;
  guestbookEntries?: GuestbookEntryRow[];
}) {
  const {
    site,
    path,
    title,
    content,
    allNotes,
    chrome,
    linkBase,
    searchParams,
    guestbookEntries,
  } = props;
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width,initial-scale=1" />
        <title>{`${title} — ${site.name}`}</title>
        {site.id === "luke" && (
          <link
            rel="stylesheet"
            href="https://fonts.googleapis.com/css2?family=EB+Garamond:ital,wght@0,400..600;1,400..600&display=swap"
          />
        )}
      </head>
      <body
        mix={css({
          margin: 0,
          minHeight: "100dvh",
          background: site.background,
          color: site.ink,
        })}
      >
        {renderSitePreviewNode({
          site,
          path,
          title,
          content,
          allNotes,
          chrome,
          linkBase,
          origin: "",
          searchParams,
          guestbookEntries,
        })}
      </body>
    </html>
  );
}

function renderTeaCmsSidebar(props: {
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
  clankOrigin?: string;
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
  const clankUrl = props.clankOrigin ?? "/";
  const logoutAction = props.authOrigin
    ? `${props.authOrigin}/logout`
    : "/logout";

  return (
    <aside
      id="cms-sidebar"
      data-open="false"
      mix={cmsSidebarStyles}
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
                        <summary>
                          <span
                            data-asset-folder={dir}
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: "0.35rem",
                              flex: 1,
                              minWidth: 0,
                            }}
                          >
                            <svg
                              width="13"
                              height="13"
                              viewBox="0 0 16 16"
                              fill="none"
                              aria-hidden="true"
                            >
                              <path
                                d="M2 4.5A1.5 1.5 0 0 1 3.5 3h3l1.3 1.5h4.7A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5v-7Z"
                                stroke="currentColor"
                                strokeWidth="1.2"
                              />
                            </svg>
                            <span>{dir}</span>
                            <span mix={cmsFileExtStyles}>({list.length})</span>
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
                                    overflow: "hidden",
                                    textOverflow: "ellipsis",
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
                          overflow: "hidden",
                          textOverflow: "ellipsis",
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

      <div mix={cmsSidebarFooterStyles}>
        {pct >= 90 && (
          <div mix={cmsQuotaBarWrapStyles}>
            <div mix={cmsSidebarFooterRowStyles}>
              <a
                href={`/${site.id}/assets`}
                mix={css({
                  color: tokens.danger,
                  textDecoration: "none",
                  fontSize: "0.72rem",
                  "&:hover": { color: tokens.ink },
                })}
              >
                Space: <strong>{formatBytes(stats.totalBytes)}</strong> /{" "}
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
        <div mix={cmsSidebarFooterRowStyles}>
          <a id="page-live-link" href={liveUrl} mix={cmsTopLinkStyles}>
            {site.domain} ↗
          </a>
          <a href={clankUrl} mix={cmsTopLinkStyles}>
            Clank ↗
          </a>
        </div>
        <div mix={cmsSidebarFooterRowStyles}>
          <Badge>{shortUsername(props.user.handle, props.localDomain)}</Badge>
          <form method="post" action={logoutAction}>
            <button
              type="submit"
              mix={[
                cmsTopLinkStyles,
                css({
                  appearance: "none",
                  border: "none",
                  background: "transparent",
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

export function renderTeaCmsEditor(props: {
  user: PageUser;
  localDomain: string;
  site: SiteKit;
  sites: SiteKit[];
  routeId: string;
  note?: GardenNote;
  allNotes: GardenNote[];
  stats: SiteStorageStats;
  chrome?: SiteChrome;
  origin: string;
  sitePublicOrigin?: string;
  clankOrigin?: string;
  authOrigin?: string;
  pluginTabs?: TeaCmsPluginTabItem[];
  pluginComponents?: SitePluginComponentSpec[];
  pageInspectors?: TeaCmsPageInspectorItem[];
}) {
  const { site, sites, note, routeId, allNotes, stats, chrome, origin } = props;
  const isObsidian = site.features.obsidianSync;
  const isHome = routeId === "home";
  const liveUrl =
    site.id === "jack"
      ? isHome
        ? "/"
        : `/${routeId}`
      : `https://${site.domain}/${isHome ? "" : routeId}`;
  const title =
    note?.title ??
    (routeId
      .split("/")
      .at(-1)
      ?.replace(/-/g, " ")
      .replace(/\b\w/g, (c) => c.toUpperCase()) ||
      "Untitled");
  const subtitle = note?.subtitle ?? "";
  const content = ensureMarkdownContent(note?.content ?? "");

  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width,initial-scale=1" />
        <title>{`${isObsidian ? `${routeId}.md` : title} — TeaCMS`}</title>
        <link rel="modulepreload" href="/assets/site-editor-client.js" />
        {site.id === "luke" && (
          <link
            rel="stylesheet"
            href="https://fonts.googleapis.com/css2?family=EB+Garamond:ital,wght@0,400..600;1,400..600&display=swap"
          />
        )}
        <script type="module" src="/assets/site-editor-client.js" />
      </head>
      <body mix={[themeStyles(compactGraphiteTheme), themeRoot, cmsBodyStyles]}>
        <header mix={cmsTopBarStyles}>
          <div mix={cmsTopGroupStyles}>
            <button
              id="cms-sidebar-toggle"
              type="button"
              aria-label="Toggle files sidebar"
              title="Toggle sidebar"
              aria-expanded="true"
              mix={cmsMobileMenuBtnStyles}
            >
              <svg
                width="15"
                height="15"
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
                  strokeWidth="1.3"
                />
                <path d="M6 2.5v11" stroke="currentColor" strokeWidth="1.3" />
              </svg>
            </button>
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
                  <div
                    id="cms-site-menu"
                    role="menu"
                    hidden
                    mix={cmsSiteMenuStyles}
                  >
                    {sites.map((s) => (
                      <a
                        key={s.id}
                        role="menuitem"
                        href={`/${s.id}`}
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
            <span mix={cmsTopSlashStyles}>/</span>
            <span mix={cmsTopCrumbStyles}>
              {isObsidian ? `${routeId.replaceAll("/", " / ")}.md` : routeId}
            </span>
          </div>
          <div mix={cmsTopGroupStyles}>
            <div
              id="cms-presence"
              data-peers="0"
              aria-live="polite"
              mix={cmsPresenceStyles}
            />
            <div mix={cmsSegmentedStyles} role="group" aria-label="Editor view">
              <button type="button" data-view-btn="edit" aria-pressed="false">
                Edit
              </button>
              <button type="button" data-view-btn="split" aria-pressed="true">
                Split
              </button>
              <button
                type="button"
                data-view-btn="preview"
                aria-pressed="false"
              >
                Preview
              </button>
            </div>
            <span id="page-save-status" mix={cmsStatusStyles}>
              {note ? "Live" : "New"}
            </span>
            <button id="page-save-btn" type="button" mix={cmsSaveBtnStyles}>
              Publish<span mix={cmsKbdHintStyles}> (⌘S)</span>
            </button>
          </div>
        </header>

        <div
          id="site-editor-root"
          data-workspace-grid="true"
          data-site={site.id}
          data-user-handle={props.user.handle}
          data-features={JSON.stringify(site.features)}
          data-rkey={note?.rkey ?? ""}
          mix={cmsWorkspaceGridStyles}
        >
          <div
            id="cms-sidebar-backdrop"
            data-open="false"
            mix={cmsSidebarBackdropStyles}
          />
          {renderTeaCmsSidebar({
            user: props.user,
            localDomain: props.localDomain,
            site,
            sites,
            activeTab: "pages",
            routeId,
            note,
            allNotes,
            stats,
            sitePublicOrigin: props.sitePublicOrigin,
            clankOrigin: props.clankOrigin,
            authOrigin: props.authOrigin,
            pluginTabs: props.pluginTabs,
          })}

          <div id="cms-panes" data-view="split" mix={cmsPanesStyles}>
            <section data-editor-pane="true" mix={cmsEditorPaneStyles}>
              <div mix={cmsPropsStripStyles}>
                <input
                  id="page-title"
                  value={title}
                  placeholder="Untitled"
                  aria-label="Title"
                  mix={cmsTitleInputStyles}
                />
                <div mix={cmsPropsRowStyles}>
                  <label mix={cmsPropFieldStyles}>
                    <span>path</span>
                    <input id="page-path" value={routeId} />
                  </label>
                  <label mix={cmsPropFieldStyles}>
                    <span>desc</span>
                    <input
                      id="page-subtitle"
                      value={subtitle}
                      placeholder="Optional description"
                    />
                  </label>
                  <label mix={cmsPropFieldStyles}>
                    <span>access</span>
                    <select id="page-visibility" aria-label="Page visibility">
                      <option
                        value="public"
                        selected={(note?.visibility ?? "public") !== "private"}
                      >
                        Public
                      </option>
                      <option
                        value="private"
                        selected={note?.visibility === "private"}
                      >
                        Private
                      </option>
                    </select>
                  </label>
                </div>
              </div>

              {(props.pageInspectors ?? []).length > 0 && (
                <div
                  mix={css({
                    padding: "0.35rem 1.1rem",
                    borderBottom: `1px solid ${tokens.border}`,
                    background: tokens.surface,
                    fontSize: "0.75rem",
                    color: tokens.muted,
                    display: "flex",
                    flexWrap: "wrap",
                    gap: "0.5rem",
                    alignItems: "center",
                  })}
                >
                  {(props.pageInspectors ?? []).map((insp) => (
                    <span key={insp.id}>
                      <strong>{insp.label}:</strong> {insp.text}
                    </span>
                  ))}
                </div>
              )}

              <div mix={cmsFormatBarStyles} role="toolbar" aria-label="Insert">
                <button type="button" data-fmt="bold" title="Bold">
                  <strong>B</strong>
                </button>
                <button type="button" data-fmt="italic" title="Italic">
                  <em>I</em>
                </button>
                <button type="button" data-fmt="heading" title="Heading">
                  H2
                </button>
                {isObsidian && (
                  <button type="button" data-fmt="code" title="Inline code">
                    {"<>"}
                  </button>
                )}
                <span mix={cmsFormatSepStyles} />
                <button type="button" data-fmt="link" title="Link">
                  Link
                </button>
                {isObsidian && (
                  <button type="button" data-fmt="wikilink" title="Wikilink">
                    {"[[Note]]"}
                  </button>
                )}
                <button
                  type="button"
                  id="asset-picker-open"
                  title="Browse & insert media"
                >
                  Media…
                </button>
                {site.features.riso && (
                  <>
                    <span mix={cmsFormatSepStyles} />
                    <input
                      id="prose-style-color"
                      type="color"
                      value="#6495ed"
                      title="Text color"
                      aria-label="Text color"
                      mix={css({
                        width: "1.6rem",
                        height: "1.45rem",
                        padding: "0.08rem",
                        border: `1px solid ${tokens.border}`,
                        borderRadius: "4px",
                        background: "transparent",
                        cursor: "pointer",
                      })}
                    />
                    <select
                      id="prose-style-size"
                      aria-label="Text size"
                      title="Text size"
                    >
                      <option value="">Size…</option>
                      <option value="0.85rem">Small</option>
                      <option value="1rem">Normal</option>
                      <option value="1.4rem">Large</option>
                      <option value="2rem">Huge</option>
                    </select>
                    <select
                      id="prose-style-font"
                      aria-label="Font family"
                      title="Font family"
                    >
                      <option value="">Font…</option>
                      <option value="math">Math</option>
                      <option value="Georgia, serif">Serif</option>
                      <option value="ui-monospace, monospace">Mono</option>
                      <option value="cursive">Cursive</option>
                    </select>
                    <button
                      type="button"
                      data-fmt="clear-style"
                      title="Clear text style"
                    >
                      Reset
                    </button>
                    <span mix={cmsFormatSepStyles} />
                    <button
                      id="easel-toggle-btn"
                      type="button"
                      aria-pressed="false"
                      title="Toggle Adornment Easel"
                    >
                      Easel
                    </button>
                  </>
                )}
                <span mix={cmsFormatSepStyles} />
                <select
                  id="component-insert-select"
                  aria-label="Insert component"
                >
                  <option value="">+ Insert…</option>
                  <option
                    value="YouTube"
                    data-default-props={JSON.stringify({
                      id: "",
                      title: "",
                      credit: "",
                    })}
                  >
                    YouTube Video
                  </option>
                  <option
                    value="AudioEmbed"
                    data-default-props={JSON.stringify({
                      title: "",
                      url: "",
                      credit: "",
                    })}
                  >
                    Audio Embed
                  </option>
                  {isObsidian && (
                    <>
                      <option value="Project">Project card</option>
                      <option value="Feed">Feed (recent posts)</option>
                      <option value="FeedTree">FeedTree (archive)</option>
                      <option value="Mug">Mug (3D cuppa)</option>
                      <option value="NowPlaying">NowPlaying (Last.fm)</option>
                      <option value="Letterbird">Letterbird (contact)</option>
                    </>
                  )}
                  {(props.pluginComponents ?? []).map((comp) => (
                    <option
                      key={comp.name}
                      value={comp.name}
                      data-default-props={
                        comp.defaultProps
                          ? JSON.stringify(comp.defaultProps)
                          : undefined
                      }
                    >
                      {comp.label}
                    </option>
                  ))}
                </select>
              </div>
              <textarea
                id="page-content"
                hidden
                aria-label="Page content"
                value={content}
              />
              <div
                id="prose-editor-host"
                data-site-theme={site.id}
                mix={proseEditorStyles}
                innerHTML={unsafeHTML(renderProseSsrHtml(content, site.id))}
              />
            </section>

            <div
              id="cms-split-handle"
              data-split-handle="true"
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize editor and preview panes"
              title="Drag to resize · double-click to reset"
              tabIndex={0}
              mix={cmsSplitHandleStyles}
            />

            <section
              data-preview-pane="true"
              mix={[
                cmsPreviewPaneStyles,
                site.id !== "jack"
                  ? css({
                      background: site.background,
                      color: site.ink,
                      padding: 0,
                    })
                  : undefined,
              ]}
            >
              <div
                id="page-preview-body"
                mix={
                  site.id === "jack"
                    ? cmsPreviewInnerStyles
                    : css({ minHeight: "100%" })
                }
              >
                {renderSitePreviewNode({
                  site,
                  path: routeId,
                  title,
                  subtitle,
                  content,
                  allNotes,
                  chrome,
                  origin,
                })}
              </div>
            </section>
          </div>
          <script
            innerHTML={unsafeHTML(
              `(()=>{try{const p=document.getElementById("cms-panes");if(!p)return;const m=window.matchMedia("(max-width: 52rem)").matches;const s=sessionStorage.getItem("teacms:view");const v=(s==="edit"||s==="split"||s==="preview")?(m&&s==="split"?"edit":s):(m?"edit":"split");p.dataset.view=v;for(const b of document.querySelectorAll("[data-view-btn]"))b.setAttribute("aria-pressed",String(b.dataset.viewBtn===v));}catch{}})();`,
            )}
          />
        </div>

        <dialog id="asset-picker-dialog" mix={cmsAssetDialogStyles}>
          <div mix={cmsSidebarToolbarStyles}>
            <input
              id="asset-picker-search"
              type="search"
              placeholder="Search vault images, GIFs, and videos…"
              aria-label="Search assets"
              mix={cmsSearchInputStyles}
            />
            <button
              id="asset-picker-close"
              type="button"
              aria-label="Close"
              mix={cmsIconBtnStyles}
            >
              ×
            </button>
          </div>
          <div id="asset-picker-grid" mix={cmsAssetGridStyles} />
        </dialog>

        <div
          id="tree-context-menu"
          role="menu"
          hidden
          mix={cmsContextMenuStyles}
        >
          <button type="button" role="menuitem" data-ctx="open">
            Open
          </button>
          <button type="button" role="menuitem" data-ctx="live">
            Open live ↗
          </button>
          <hr />
          <button type="button" role="menuitem" data-ctx="new-in-folder">
            New file in folder…
          </button>
          <button type="button" role="menuitem" data-ctx="move">
            Rename / Move…
          </button>
          <hr />
          <button
            type="button"
            role="menuitem"
            data-ctx="delete"
            data-danger="true"
          >
            Delete…
          </button>
        </div>

        <dialog id="move-file-dialog" mix={cmsConfirmDialogStyles}>
          <h2>Rename / Move file</h2>
          <p>
            Update the file path (change the filename to rename, or change the
            folder prefix to move).
          </p>
          <form id="move-file-form">
            <Stack>
              <input
                id="move-file-input"
                type="text"
                required
                placeholder="posts/new-name"
                mix={cmsSearchInputStyles}
              />
              <Inline>
                <button
                  id="move-file-cancel"
                  type="button"
                  mix={[
                    cmsTopLinkStyles,
                    css({
                      appearance: "none",
                      border: `1px solid ${tokens.border}`,
                      background: tokens.canvas,
                      color: tokens.ink,
                      padding: "0.35rem 0.75rem",
                      cursor: "pointer",
                    }),
                  ]}
                >
                  Cancel
                </button>
                <button
                  id="move-file-submit"
                  type="submit"
                  mix={cmsSaveBtnStyles}
                >
                  Rename / Move
                </button>
              </Inline>
            </Stack>
          </form>
        </dialog>

        <dialog id="delete-confirm-dialog" mix={cmsConfirmDialogStyles}>
          <h2 id="delete-confirm-title">Delete {routeId}.md?</h2>
          <p>
            This removes <code id="delete-confirm-url">{liveUrl}</code> from
            your site immediately. This cannot be undone from the browser.
          </p>
          <Inline>
            <button
              id="delete-confirm-cancel"
              type="button"
              mix={[
                cmsTopLinkStyles,
                css({
                  appearance: "none",
                  border: `1px solid ${tokens.border}`,
                  background: tokens.canvas,
                  color: tokens.ink,
                  padding: "0.35rem 0.75rem",
                  cursor: "pointer",
                }),
              ]}
            >
              Cancel
            </button>
            <button
              id="delete-confirm-submit"
              type="button"
              mix={cmsDangerBtnStyles}
            >
              Delete page
            </button>
          </Inline>
        </dialog>
      </body>
    </html>
  );
}

export function renderTeaCmsAssets(props: {
  user: PageUser;
  localDomain: string;
  site: SiteKit;
  sites: SiteKit[];
  allNotes: GardenNote[];
  stats: SiteStorageStats;
  sitePublicOrigin?: string;
  clankOrigin?: string;
  authOrigin?: string;
  pluginTabs?: TeaCmsPluginTabItem[];
}) {
  const { site, sites, allNotes, stats } = props;
  const isOperator =
    shortUsername(props.user.handle, props.localDomain) === "jack";
  const quotaMb = Math.round(stats.quotaBytes / (1024 * 1024));
  const pct = Math.min(
    100,
    Math.round((stats.totalBytes / Math.max(1, stats.quotaBytes)) * 100),
  );

  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width,initial-scale=1" />
        <title>{`Assets — ${site.domain} — TeaCMS`}</title>
        <script type="module" src="/assets/site-editor-client.js" />
      </head>
      <body mix={[themeStyles(compactGraphiteTheme), themeRoot, cmsBodyStyles]}>
        <header mix={cmsTopBarStyles}>
          <div mix={cmsTopGroupStyles}>
            <button
              id="cms-sidebar-toggle"
              type="button"
              aria-label="Toggle navigation sidebar"
              title="Toggle sidebar"
              aria-expanded="true"
              mix={cmsMobileMenuBtnStyles}
            >
              <svg
                width="15"
                height="15"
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
                  strokeWidth="1.3"
                />
                <path d="M6 2.5v11" stroke="currentColor" strokeWidth="1.3" />
              </svg>
            </button>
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
                  <div
                    id="cms-site-menu"
                    role="menu"
                    hidden
                    mix={cmsSiteMenuStyles}
                  >
                    {sites.map((s) => (
                      <a
                        key={s.id}
                        role="menuitem"
                        href={`/${s.id}/assets`}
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
            <span mix={cmsTopSlashStyles}>/</span>
            <span id="cms-assets-crumb" mix={cmsTopCrumbStyles}>
              assets
            </span>
          </div>
          <div mix={cmsTopGroupStyles}>
            <span id="assets-status" mix={cmsStatusStyles}>
              {stats.assetCount} files · {formatBytes(stats.totalBytes)}
            </span>
          </div>
        </header>

        <div
          id="site-assets-root"
          data-workspace-grid="true"
          data-site={site.id}
          mix={cmsWorkspaceGridStyles}
        >
          <div
            id="cms-sidebar-backdrop"
            data-open="false"
            mix={cmsSidebarBackdropStyles}
          />
          {renderTeaCmsSidebar({
            user: props.user,
            localDomain: props.localDomain,
            site,
            sites,
            activeTab: "assets",
            allNotes,
            stats,
            sitePublicOrigin: props.sitePublicOrigin,
            clankOrigin: props.clankOrigin,
            authOrigin: props.authOrigin,
            pluginTabs: props.pluginTabs,
          })}

          <main mix={cmsAssetsMainStyles}>
            {pct >= 90 && (
              <Panel>
                <Stack>
                  <div mix={cmsSidebarFooterRowStyles}>
                    <div>
                      <strong>Space Storage</strong>{" "}
                      <Text tone="muted">
                        ({formatBytes(stats.assetBytes)} assets +{" "}
                        {formatBytes(stats.pageBytes)} pages ={" "}
                        <strong>{formatBytes(stats.totalBytes)}</strong> /{" "}
                        {formatBytes(stats.quotaBytes)})
                      </Text>
                    </div>
                    <Badge>{pct}% used</Badge>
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
                  {isOperator && (
                    <form id="assets-quota-form">
                      <Inline>
                        <label htmlFor="assets-quota-mb">Site limit (MB)</label>
                        <input
                          id="assets-quota-mb"
                          type="number"
                          min="1"
                          max="10240"
                          value={String(quotaMb)}
                          mix={[
                            cmsSearchInputStyles,
                            css({ maxWidth: "6.5rem" }),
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
            )}

            <label
              id="assets-dropzone"
              data-default-target={site.domain}
              mix={cmsUploadDropzoneStyles}
            >
              <span>Drop or click to upload into</span>
              <code id="assets-upload-target">{site.domain}</code>
              <input id="assets-upload-input" type="file" multiple hidden />
            </label>

            {stats.assets.length === 0 ? (
              <Notice>
                <Text tone="muted">
                  No uploaded assets in {site.domain} yet. Drop files above to
                  upload your first image or audio clip.
                </Text>
              </Notice>
            ) : (
              <div id="assets-page-grid" mix={cmsAssetsCardsGridStyles}>
                {stats.assets.map((asset) => (
                  <div
                    key={asset.name}
                    data-asset-card={asset.name.toLowerCase()}
                    mix={cmsAssetCardStyles}
                  >
                    {asset.kind === "video" ? (
                      <video src={asset.url} muted preload="metadata" />
                    ) : asset.kind === "image" ? (
                      <img src={asset.url} alt={asset.name} loading="lazy" />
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
                    <div mix={cmsAssetCardBodyStyles}>
                      <span
                        title={asset.name}
                        mix={css({
                          fontFamily: tokens.font.mono,
                          fontSize: "0.72rem",
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                        })}
                      >
                        {asset.name}
                      </span>
                      <div mix={cmsSidebarFooterRowStyles}>
                        <span
                          mix={css({ fontSize: "0.7rem", color: tokens.muted })}
                        >
                          {formatBytes(asset.size)}
                        </span>
                        <Badge>{asset.source}</Badge>
                      </div>
                      <Inline>
                        <button
                          type="button"
                          data-asset-copy={
                            site.features.obsidianSync
                              ? `![[${asset.name}]]`
                              : asset.url
                          }
                          mix={[
                            cmsTopLinkStyles,
                            css({
                              border: `1px solid ${tokens.border}`,
                              background: tokens.surface,
                              cursor: "pointer",
                              fontSize: "0.72rem",
                            }),
                          ]}
                        >
                          Copy
                        </button>
                        {asset.source === "uploaded" && (
                          <>
                            <button
                              type="button"
                              data-asset-rename={asset.name}
                              mix={[
                                cmsTopLinkStyles,
                                css({
                                  border: `1px solid ${tokens.border}`,
                                  background: tokens.surface,
                                  cursor: "pointer",
                                  fontSize: "0.72rem",
                                }),
                              ]}
                            >
                              Rename
                            </button>
                            <button
                              type="button"
                              data-asset-delete={asset.name}
                              mix={[
                                cmsTopLinkStyles,
                                css({
                                  border: `1px solid ${tokens.border}`,
                                  background: tokens.surface,
                                  color: tokens.danger,
                                  cursor: "pointer",
                                  fontSize: "0.72rem",
                                }),
                              ]}
                            >
                              Delete
                            </button>
                          </>
                        )}
                      </Inline>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </main>
        </div>
      </body>
    </html>
  );
}

export function renderTeaCmsPluginPage(props: {
  user: PageUser;
  localDomain: string;
  site: SiteKit;
  sites: SiteKit[];
  allNotes: GardenNote[];
  stats: SiteStorageStats;
  sitePublicOrigin: string;
  clankOrigin: string;
  authOrigin: string;
  pluginTabs?: TeaCmsPluginTabItem[];
  pluginKey: string;
  pluginLabel: string;
  slot: SitePluginAdminSlot;
  fragmentHtml: string;
}): RemixNode {
  const { site, sites, allNotes, stats, slot, pluginLabel, pluginKey } = props;
  const collapseSidebar = slot === "full";
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width,initial-scale=1" />
        <title>{`${pluginLabel} — ${site.domain} — TeaCMS`}</title>
        <script type="module" src="/assets/site-editor-client.js" />
      </head>
      <body mix={[themeStyles(compactGraphiteTheme), themeRoot, cmsBodyStyles]}>
        <header mix={cmsTopBarStyles}>
          <div mix={cmsTopGroupStyles}>
            <button
              id="cms-sidebar-toggle"
              type="button"
              aria-label="Toggle navigation sidebar"
              title="Toggle sidebar"
              aria-expanded={collapseSidebar ? "false" : "true"}
              mix={cmsMobileMenuBtnStyles}
            >
              <svg
                width="15"
                height="15"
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
                  strokeWidth="1.3"
                />
                <path d="M6 2.5v11" stroke="currentColor" strokeWidth="1.3" />
              </svg>
            </button>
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
                  <div
                    id="cms-site-menu"
                    role="menu"
                    hidden
                    mix={cmsSiteMenuStyles}
                  >
                    {sites.map((s) => (
                      <a
                        key={s.id}
                        role="menuitem"
                        href={`/${s.id}`}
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
            <span mix={cmsTopSlashStyles}>/</span>
            <span id="cms-plugin-crumb" mix={cmsTopCrumbStyles}>
              {pluginLabel.toLowerCase()}
            </span>
          </div>
          <div mix={cmsTopGroupStyles}>
            <a href={`/${site.id}`} mix={cmsTopLinkStyles}>
              ← Pages
            </a>
          </div>
        </header>

        <div
          id="site-plugin-root"
          data-workspace-grid="true"
          data-sidebar-collapsed={collapseSidebar ? "true" : undefined}
          data-site={site.id}
          mix={cmsWorkspaceGridStyles}
        >
          <div
            id="cms-sidebar-backdrop"
            data-open="false"
            mix={cmsSidebarBackdropStyles}
          />
          {renderTeaCmsSidebar({
            user: props.user,
            localDomain: props.localDomain,
            site,
            sites,
            activeTab: "plugin",
            activePluginKey: pluginKey,
            allNotes,
            stats,
            sitePublicOrigin: props.sitePublicOrigin,
            clankOrigin: props.clankOrigin,
            authOrigin: props.authOrigin,
            pluginTabs: props.pluginTabs,
          })}

          <main
            id="cms-plugin-frame"
            data-plugin-slot={slot}
            mix={cmsAssetsMainStyles}
            innerHTML={unsafeHTML(props.fragmentHtml)}
          />
        </div>
      </body>
    </html>
  );
}
