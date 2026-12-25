import { extendTheme, harbourTheme, tokens } from "@harrhy/ui/theme";
import { css } from "remix/component";

export const compactHarbourTheme = extendTheme(harbourTheme, {
  canvas: "oklch(0.985 0.005 264)",
  surface: "#ffffff",
  elevated: "oklch(0.953534 0.021948 263.192)",
  ink: "oklch(0.24 0.045 265)",
  muted: "oklch(0.47 0.04 265)",
  border: "oklch(0.88 0.025 265)",
  hoverSurface: "oklch(0.953534 0.021948 263.192)",
  selectedSurface: "oklch(0.905198 0.04555 264.925)",
  selectedInk: "oklch(0.444163 0.191072 265.855)",
  accent: "oklch(0.491771 0.2018 266.128)",
  onAccent: "#ffffff",
  focus: "oklch(0.554761 0.19316 267.205)",
  danger: "#dc2626",
  onDanger: "#ffffff",
  dangerSurface: "#fef2f2",
  success: "#15803d",
  successSurface: "#f0fdf4",
  space: "0.75rem",
  field: {
    gap: "0.38rem",
  },
  label: {
    size: "0.8125rem",
    weight: "600",
  },
  control: {
    border: "oklch(0.80 0.038 265)",
    height: "2.15rem",
    padding: "0.38rem 0.65rem",
    textSize: "0.85rem",
    radius: "0",
    shadow: "none",
  },
  button: {
    border: "transparent",
    primaryBorder: "transparent",
    height: "2.15rem",
    padding: "0.38rem 0.85rem",
    textSize: "0.82rem",
    weight: "600",
    shadow: "none",
  },
  panel: {
    radius: "0",
    padding: "1.2rem 1.35rem",
  },
  table: {
    border: "oklch(0.88 0.025 265)",
    surface: "#ffffff",
    containerSurface: "#ffffff",
    header: "oklch(0.953534 0.021948 263.192)",
    textSize: "0.85rem",
    headerTextSize: "0.76rem",
    cellPadding: "0.78rem 1.15rem",
  },
  popup: { radius: "0" },
  option: { radius: "0" },
});

export const STUDIO_RESET_CSS = `
*, *::before, *::after { box-sizing: border-box; border-radius: 0 !important; }
html { -webkit-font-smoothing: antialiased; -moz-osx-font-smoothing: grayscale; }
::selection {
  background: oklch(0.905198 0.04555 264.925);
  color: oklch(0.326882 0.138556 266.431);
}
:root, body {
  --hui-radius-sm: 0px;
  --hui-radius-md: 0px;
  --hui-radius-lg: 0px;
  --hui-font-body: var(--hui-font-ui);
  --sh-heading: oklch(0.444163 0.191072 265.855);
  --sh-primary: oklch(0.491771 0.2018 266.128);
  --sh-soft: oklch(0.953534 0.021948 263.192);
  --sh-tint: oklch(0.905198 0.04555 264.925);
  --sh-line-hover: oklch(0.687251 0.155366 269.728);
}
main > div {
  padding: 1.5rem 1.75rem 3.5rem !important;
}
@media (max-width: 52rem) {
  main > div {
    padding: 1.15rem 1rem 2.75rem !important;
  }
}
main > div > div {
  gap: 1.5rem !important;
}
aside nav a {
  border: none !important;
  padding: 0.48rem 0.75rem !important;
  font-size: 0.86rem !important;
}
aside nav a[aria-current="page"] {
  background: var(--sh-soft) !important;
  color: var(--sh-heading) !important;
  box-shadow: inset 3px 0 0 var(--hui-accent) !important;
  font-weight: 600 !important;
}
aside nav a:hover:not([aria-current="page"]) {
  background: var(--sh-soft) !important;
  color: var(--hui-ink) !important;
}
aside nav a [data-tone] {
  border: none !important;
  background: var(--sh-tint) !important;
  color: var(--sh-heading) !important;
  font-family: var(--hui-font-ui) !important;
  font-weight: 600 !important;
  font-size: 0.72rem !important;
  padding: 0.1rem 0.42rem !important;
  font-variant-numeric: tabular-nums !important;
}
aside nav a [data-tone="accent"] {
  background: #fef3c7 !important;
  color: #b45309 !important;
}
button[data-variant="primary"], a[data-variant="primary"] {
  background-color: var(--sh-primary) !important;
  color: #ffffff !important;
  border-color: transparent !important;
}
button[data-variant="primary"]:hover:not(:disabled),
a[data-variant="primary"]:hover:not([aria-disabled="true"]) {
  background-color: var(--sh-heading) !important;
  color: #ffffff !important;
  filter: none !important;
}
button[data-variant="secondary"], a[data-variant="secondary"] {
  background-color: var(--sh-soft) !important;
  color: var(--sh-heading) !important;
  border-color: transparent !important;
}
button[data-variant="secondary"]:hover:not(:disabled),
a[data-variant="secondary"]:hover:not([aria-disabled="true"]) {
  background-color: var(--sh-tint) !important;
  color: oklch(0.384046 0.16601 266.154) !important;
  filter: none !important;
}
button[data-variant="quiet"], a[data-variant="quiet"] {
  background-color: transparent !important;
  color: var(--hui-muted) !important;
  border-color: transparent !important;
}
button[data-variant="quiet"]:hover:not(:disabled),
a[data-variant="quiet"]:hover:not([aria-disabled="true"]) {
  background-color: var(--sh-soft) !important;
  color: var(--sh-heading) !important;
  filter: none !important;
}
button[data-variant="danger"], a[data-variant="danger"] {
  background-color: #dc2626 !important;
  color: #ffffff !important;
  border-color: transparent !important;
}
button[data-variant="danger"]:hover:not(:disabled),
a[data-variant="danger"]:hover:not([aria-disabled="true"]) {
  background-color: #b91c1c !important;
  color: #ffffff !important;
  filter: none !important;
}
[data-sh-actions] button[data-variant],
[data-sh-actions] a[data-variant] {
  min-height: 1.85rem !important;
  padding: 0.24rem 0.65rem !important;
  font-size: 0.78rem !important;
  white-space: nowrap !important;
}
input:focus-visible, select:focus-visible, textarea:focus-visible {
  outline: 2px solid oklch(0.554761 0.19316 267.205) !important;
  outline-offset: -1px !important;
  border-color: oklch(0.554761 0.19316 267.205) !important;
}
section[role="dialog"] {
  box-shadow: 0 18px 44px oklch(0.24 0.045 265 / 0.18) !important;
}
section[role="dialog"] > div:first-child {
  background: var(--sh-soft) !important;
  padding: 0.85rem 1.2rem !important;
}
section[role="dialog"] > div:last-child {
  padding: 1.15rem 1.2rem 1.25rem !important;
}
section[role="dialog"] h2 {
  color: var(--sh-heading) !important;
  font-size: 1.02rem !important;
}
section[role="dialog"] > div:first-child p {
  font-family: var(--hui-font-ui) !important;
  font-size: 0.8rem !important;
}
section > div > strong,
section > div > div > strong {
  color: var(--sh-heading) !important;
  font-family: var(--hui-font-display) !important;
  font-size: 0.9rem !important;
}
svg rect {
  rx: 0px !important;
  ry: 0px !important;
}
div[data-tone="success"] {
  background: #f0fdf4 !important;
  border-color: #bbf7d0 !important;
  color: #15803d !important;
}
div[data-tone="danger"] {
  background: #fef2f2 !important;
  border-color: #fecaca !important;
  color: #b91c1c !important;
}
div[data-tone="neutral"] {
  background: var(--sh-soft) !important;
  border-color: var(--hui-border) !important;
  color: var(--sh-heading) !important;
}
/* Silicon Harbour @harrhy/prose rich editor + WikiLink picker */
.sh-prose-wrap {
  position: relative;
  border: 1px solid var(--hui-control-border);
  background: var(--hui-surface);
}
.sh-prose-wrap:focus-within {
  border-color: var(--hui-accent);
}
.sh-prose-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.25rem;
  padding: 0.35rem 0.5rem;
  border-bottom: 1px solid var(--hui-border);
  background: var(--sh-soft);
}
.sh-prose-btn {
  appearance: none;
  border: 1px solid transparent;
  background: transparent;
  color: var(--hui-ink);
  font-family: var(--hui-font-ui);
  font-size: 0.76rem;
  font-weight: 600;
  padding: 0.22rem 0.5rem;
  cursor: pointer;
  line-height: 1.3;
}
.sh-prose-btn:hover {
  background: var(--sh-tint);
  color: var(--sh-heading);
}
.sh-prose-btn-wiki {
  margin-left: auto;
  background: var(--hui-surface);
  border-color: var(--hui-border);
  color: var(--sh-heading);
}
.sh-prose-btn-wiki:hover {
  border-color: var(--hui-accent);
  background: var(--sh-tint);
}
.sh-prose-surface .ProseMirror {
  outline: none;
  padding: 0.65rem 0.75rem;
  font-size: 0.88rem;
  line-height: 1.55;
  color: var(--hui-ink);
  min-height: 7rem;
}
.sh-prose-surface .ProseMirror p {
  margin: 0 0 0.55rem;
}
.sh-prose-surface .ProseMirror p:last-child {
  margin-bottom: 0;
}
.sh-prose-surface .ProseMirror p.is-editor-empty:first-child::before {
  content: attr(data-placeholder);
  float: left;
  color: var(--hui-muted);
  pointer-events: none;
  height: 0;
}
.sh-prose-surface .ProseMirror ul,
.sh-prose-surface .ProseMirror ol {
  margin: 0.35rem 0 0.55rem 1.25rem;
  padding: 0;
}
.sh-prose-surface .ProseMirror code {
  font-family: var(--hui-font-mono);
  font-size: 0.84em;
  background: var(--sh-soft);
  padding: 0.08rem 0.3rem;
}
.sh-prose-surface .prose-wikilink {
  display: inline-block;
  background: var(--sh-tint);
  color: var(--sh-heading);
  padding: 0.04rem 0.42rem;
  font-weight: 500;
  text-decoration: none;
  cursor: pointer;
}
.sh-prose-surface .prose-wikilink:hover {
  background: var(--hui-accent);
  color: #fff;
}
.sh-wiki-popover {
  position: fixed;
  z-index: 9999;
  width: 17rem;
  max-width: calc(100vw - 1.5rem);
  background: var(--hui-surface);
  border: 1px solid var(--hui-border);
  box-shadow: 0 6px 20px rgba(15, 23, 42, 0.14);
  display: flex;
  flex-direction: column;
}
.sh-wiki-results {
  max-height: 11.5rem;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
}
.sh-wiki-item {
  appearance: none;
  border: none;
  border-bottom: 1px solid var(--hui-border);
  background: transparent;
  padding: 0.36rem 0.6rem;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  text-align: left;
  cursor: pointer;
  font-family: var(--hui-font-ui);
  font-size: 0.81rem;
  color: var(--hui-ink);
}
.sh-wiki-item:last-child {
  border-bottom: none;
}
.sh-wiki-item:hover,
.sh-wiki-item[data-active="true"] {
  background: var(--sh-soft);
  color: var(--sh-heading);
}
.sh-wiki-kind {
  font-size: 0.7rem;
  padding: 0.08rem 0.38rem;
  background: var(--sh-tint);
  color: var(--sh-heading);
  text-transform: capitalize;
  flex-shrink: 0;
}
/* @harrhy/ui TagCombobox chips & inline entry inside Harbour Studio */
.sh-tag-chip {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  padding: 0.14rem 0.45rem;
  background: var(--sh-tint);
  color: var(--sh-heading);
  font-size: 0.78rem;
  font-weight: 500;
  line-height: 1.3;
}
.sh-tag-chip-rm {
  appearance: none;
  border: none;
  background: transparent;
  color: var(--sh-heading);
  font-size: 0.85rem;
  line-height: 1;
  padding: 0;
  cursor: pointer;
  opacity: 0.7;
}
.sh-tag-chip-rm:hover {
  opacity: 1;
}
[data-hui-tag-entry],
[data-hui-tag-entry]:focus,
[data-hui-tag-entry]:focus-visible {
  outline: none !important;
  box-shadow: none !important;
  border: none !important;
}
`;

export type HarbourBadgeTone =
  | "default"
  | "soft"
  | "success"
  | "warning"
  | "danger"
  | "remote"
  | "hybrid"
  | "onsite"
  | "muted"
  | "purple"
  | "green";

export const harbourBadgeStyles = css({
  display: "inline-flex",
  alignItems: "center",
  whiteSpace: "nowrap",
  padding: "0.16rem 0.48rem",
  fontSize: "0.73rem",
  fontWeight: 500,
  lineHeight: 1.35,
  fontFamily: tokens.font.ui,
  fontVariantNumeric: "tabular-nums",
  border: "none",
  background: "var(--sh-tint)",
  color: "var(--sh-heading)",
  "&[data-sh-badge='soft']": {
    background: "var(--sh-soft)",
    color: "var(--sh-heading)",
  },
  "&[data-sh-badge='success'], &[data-sh-badge='green']": {
    background: "#dcfce7",
    color: "#15803d",
  },
  "&[data-sh-badge='warning']": {
    background: "#fef3c7",
    color: "#b45309",
  },
  "&[data-sh-badge='danger']": {
    background: "#fee2e2",
    color: "#b91c1c",
  },
  "&[data-sh-badge='remote'], &[data-sh-badge='purple']": {
    background: "#f3e8ff",
    color: "#7e22ce",
  },
  "&[data-sh-badge='hybrid']": {
    background: "#ffedd5",
    color: "#c2410c",
  },
  "&[data-sh-badge='onsite']": {
    background: "#dbeafe",
    color: "#1d4ed8",
  },
  "&[data-sh-badge='muted']": {
    background: "#f1f5f9",
    color: "#475569",
  },
});

export interface HarbourFilterPill {
  label: string;
  href: string;
  active?: boolean;
  count?: number;
}

export const pageHeaderWrapStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: "0.95rem",
  paddingBottom: "1.1rem",
  borderBottom: `1px solid ${tokens.border}`,
});

export const pageHeaderTopRowStyles = css({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "flex-start",
  justifyContent: "space-between",
  gap: "0.9rem",
});

export const pageTitleGroupStyles = css({
  display: "flex",
  alignItems: "center",
  gap: "0.6rem",
  flexWrap: "wrap",
});

export const pageHeadingStyles = css({
  margin: 0,
  fontFamily: tokens.font.display,
  fontSize: "1.35rem",
  fontWeight: 600,
  color: "var(--sh-heading)",
  letterSpacing: "-0.015em",
  lineHeight: 1.25,
});

export const pageDescStyles = css({
  margin: "0.28rem 0 0",
  color: tokens.muted,
  fontSize: "0.86rem",
  lineHeight: 1.45,
  maxWidth: "48rem",
});

export const pageHeaderActionsStyles = css({
  display: "flex",
  alignItems: "center",
  gap: "0.45rem",
  flexWrap: "wrap",
});

export const harbourSearchFormStyles = css({
  display: "flex",
  alignItems: "center",
  gap: "0.4rem",
  flexWrap: "nowrap",
});

export const auditRowStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: "0.55rem",
  padding: "0.85rem 1.05rem",
  borderBottom: `1px solid ${tokens.border}`,
  "&:last-child": {
    borderBottom: "none",
  },
});

export const auditDetailsToggleStyles = css({
  fontSize: "0.75rem",
  color: tokens.muted,
  cursor: "pointer",
  userSelect: "none",
  "&:hover": {
    color: "var(--sh-heading)",
  },
});

export const auditDiffBoxStyles = css({
  marginTop: "0.5rem",
  padding: "0.65rem 0.8rem",
  background: "var(--sh-tint)",
  border: `1px solid ${tokens.border}`,
  fontSize: "0.78rem",
  display: "flex",
  flexDirection: "column",
  gap: "0.4rem",
});

export const overflowMenuWrapStyles = css({
  position: "relative",
  display: "inline-block",
  "& > summary": {
    listStyle: "none",
  },
  "& > summary::-webkit-details-marker": {
    display: "none",
  },
});

export const overflowMenuBtnStyles = css({
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  height: "var(--hui-control-height)",
  width: "var(--hui-control-height)",
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  color: tokens.ink,
  cursor: "pointer",
  transition: "border-color 120ms ease, background-color 120ms ease",
  "&:hover": {
    borderColor: "var(--sh-line-hover)",
    background: "var(--sh-tint)",
    color: "var(--sh-heading)",
  },
});

export const overflowMenuPanelStyles = css({
  position: "absolute",
  top: "calc(100% + 4px)",
  right: 0,
  minWidth: "13rem",
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  boxShadow: "0 8px 24px rgba(15, 23, 42, 0.1)",
  zIndex: 40,
  display: "flex",
  flexDirection: "column",
  padding: "0.25rem 0",
});

export const overflowMenuItemStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "0.5rem",
  padding: "0.5rem 0.8rem",
  fontSize: "0.82rem",
  fontWeight: 500,
  color: tokens.ink,
  textDecoration: "none",
  whiteSpace: "nowrap",
  "&:hover": {
    background: "var(--sh-tint)",
    color: "var(--sh-heading)",
  },
});

export const manageTechGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fill, minmax(12.5rem, 1fr))",
  gap: "0.55rem",
});

export const manageTechCardStyles = css({
  display: "flex",
  alignItems: "center",
  gap: "0.6rem",
  padding: "0.62rem 0.78rem",
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  textDecoration: "none",
  color: tokens.ink,
  transition: "border-color 120ms ease, background-color 120ms ease",
  "&:hover": {
    borderColor: "var(--sh-line-hover)",
    background: "var(--sh-tint)",
  },
});

export const manageTechCategoryHeaderStyles = css({
  display: "flex",
  alignItems: "baseline",
  gap: "0.45rem",
  paddingBottom: "0.45rem",
  borderBottom: `1px solid ${tokens.border}`,
  fontSize: "0.95rem",
  fontWeight: 600,
  color: "var(--sh-heading)",
});

export const underlineTabBarStyles = css({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: "0.2rem",
  borderBottom: `1px solid ${tokens.border}`,
});

export const underlineTabStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: "0.4rem",
  padding: "0.52rem 0.85rem",
  fontSize: "0.875rem",
  fontWeight: 500,
  textDecoration: "none",
  whiteSpace: "nowrap",
  color: tokens.muted,
  boxShadow: "inset 0 -2px 0 transparent",
  transition: "color 120ms ease, box-shadow 120ms ease",
  "&:hover": {
    color: tokens.ink,
  },
  "&[data-active='true']": {
    color: "var(--sh-heading)",
    fontWeight: 600,
    boxShadow: `inset 0 -2px 0 ${tokens.accent}`,
  },
});

export const underlineTabCountStyles = css({
  fontSize: "0.75rem",
  fontWeight: 500,
  fontVariantNumeric: "tabular-nums",
  color: tokens.muted,
});

export const brandLinkStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: "0.5rem",
  color: tokens.ink,
  textDecoration: "none",
  fontFamily: tokens.font.display,
  fontWeight: 600,
  fontSize: "0.9rem",
  letterSpacing: "-0.015em",
  whiteSpace: "nowrap",
  "&:hover": {
    color: tokens.accent,
  },
});

export const sectionHeadingStyles = css({
  margin: 0,
  fontFamily: tokens.font.display,
  fontSize: "0.95rem",
  fontWeight: 600,
  color: "var(--sh-heading)",
  lineHeight: 1.3,
});

export const formCardStyles = css({
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  padding: "1.25rem 1.4rem",
  display: "flex",
  flexDirection: "column",
  gap: "0.95rem",
});

export const listCardStyles = css({
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  display: "flex",
  flexDirection: "column",
  overflow: "hidden",
});

export const listCardHeaderStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "0.75rem",
  flexWrap: "wrap",
  padding: "0.75rem 1.15rem",
  background: "var(--sh-soft)",
  borderBottom: `1px solid ${tokens.border}`,
});

export const emptyStateStyles = css({
  padding: "2rem 1.4rem",
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "1rem",
  flexWrap: "wrap",
});

export const flatRowStyles = css({
  display: "flex",
  flexWrap: "nowrap",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "1rem",
  padding: "0.85rem 1.15rem",
  borderBottom: `1px solid ${tokens.border}`,
  background: "transparent",
  transition: "background-color 120ms ease",
  "&:last-child": {
    borderBottom: "none",
  },
  "&:hover": {
    background: "oklch(0.992 0.005 264)",
  },
  "@media (max-width: 740px)": {
    flexWrap: "wrap",
  },
});

export const fadedFlatRowStyles = css({
  display: "flex",
  flexWrap: "nowrap",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "1rem",
  padding: "0.85rem 1.15rem",
  borderBottom: `1px solid ${tokens.border}`,
  background: "transparent",
  opacity: 0.62,
  transition: "opacity 140ms ease, background-color 120ms ease",
  "&:last-child": {
    borderBottom: "none",
  },
  "&:hover": {
    opacity: 1,
    background: "oklch(0.992 0.005 264)",
  },
  "@media (max-width: 740px)": {
    flexWrap: "wrap",
  },
});

export const rowActionsStyles = css({
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "flex-end",
  gap: "0.35rem",
  flexShrink: 0,
  flexWrap: "wrap",
});

export const tableCardStyles = css({
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  overflowX: "auto",
});

export const harbourTableStyles = css({
  width: "100%",
  borderCollapse: "collapse",
  fontSize: "0.85rem",
  color: tokens.ink,
  background: tokens.surface,
  fontVariantNumeric: "tabular-nums",
  "& thead": {
    background: "var(--sh-soft)",
    borderBottom: `1px solid ${tokens.border}`,
  },
  "& th": {
    textAlign: "left",
    padding: "0.72rem 1.15rem",
    fontSize: "0.76rem",
    fontWeight: 600,
    color: "var(--sh-heading)",
    letterSpacing: "0.01em",
    verticalAlign: "middle",
    whiteSpace: "nowrap",
  },
  "& tbody tr": {
    borderBottom: `1px solid ${tokens.border}`,
    transition: "background-color 120ms ease",
  },
  "& tbody tr:last-child": {
    borderBottom: "none",
  },
  "& tbody tr:hover": {
    background: "var(--sh-soft)",
  },
  "& td": {
    padding: "0.8rem 1.15rem",
    verticalAlign: "middle",
  },
  "& th[data-align='right'], & td[data-align='right']": {
    textAlign: "right",
  },
});

export const kpiStripStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(10.5rem, 1fr))",
  gap: "1rem",
});

export const kpiTileStyles = css({
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  padding: "1rem 1.15rem",
  display: "flex",
  flexDirection: "column",
  gap: "0.35rem",
});

export const kpiLabelStyles = css({
  fontSize: "0.72rem",
  fontFamily: tokens.font.ui,
  fontWeight: 600,
  textTransform: "uppercase",
  letterSpacing: "0.05em",
  color: tokens.muted,
});

export const kpiValueStyles = css({
  fontSize: "1.65rem",
  fontWeight: 700,
  fontFamily: tokens.font.display,
  letterSpacing: "-0.025em",
  lineHeight: 1.1,
  fontVariantNumeric: "tabular-nums",
  color: tokens.ink,
});

export const sectionGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fill, minmax(16.5rem, 1fr))",
  gap: "1rem",
});

export const sectionTileStyles = css({
  position: "relative",
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  padding: "1.15rem 1.25rem",
  display: "flex",
  flexDirection: "column",
  justifyContent: "space-between",
  gap: "0.95rem",
  transition: "border-color 120ms ease, background-color 120ms ease",
  "&:hover": {
    borderColor: tokens.accent,
    background: "oklch(0.992 0.005 264)",
  },
});

export const sectionTileStretchLinkStyles = css({
  fontWeight: 600,
  fontSize: "0.98rem",
  color: "var(--sh-heading)",
  textDecoration: "none",
  "&::after": {
    content: '""',
    position: "absolute",
    inset: 0,
    zIndex: 1,
  },
});

export const sectionTileNewBtnStyles = css({
  position: "relative",
  zIndex: 2,
  padding: "0.34rem 0.72rem",
  background: "var(--sh-soft)",
  color: "var(--sh-heading)",
  fontSize: "0.8rem",
  fontWeight: 600,
  textDecoration: "none",
  transition: "background-color 120ms ease",
  "&:hover": {
    background: "var(--sh-tint)",
  },
});

export const formStackStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: "0.95rem",
});

export const formGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(13.5rem, 1fr))",
  gap: "0.85rem",
});

export const inlineTwoFieldBarStyles = css({
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr) auto",
  gap: "0.85rem",
  alignItems: "end",
  "@media (max-width: 680px)": {
    gridTemplateColumns: "1fr",
  },
});

export const inlineOneFieldBarStyles = css({
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr) auto",
  gap: "0.85rem",
  alignItems: "end",
  "@media (max-width: 600px)": {
    gridTemplateColumns: "1fr",
  },
});

export const dialogFooterStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "0.75rem",
  flexWrap: "wrap",
  paddingTop: "0.85rem",
  borderTop: `1px solid ${tokens.border}`,
});

export const SELECT_STYLE =
  "width:100%;height:2.15rem;padding:0.38rem 0.65rem;border-radius:0px;border:1px solid var(--hui-control-border);background:var(--hui-surface);color:var(--hui-ink);font-family:var(--hui-font-ui);font-size:0.85rem";

export const mediaGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fill, minmax(12.5rem, 1fr))",
  gap: "1rem",
});

export const mediaCardLinkStyles = css({
  display: "flex",
  flexDirection: "column",
  border: `1px solid ${tokens.border}`,
  borderRadius: "0px",
  background: tokens.surface,
  overflow: "hidden",
  textDecoration: "none",
  color: tokens.ink,
  transition: "border-color 120ms ease, background-color 120ms ease",
  "&:hover": {
    borderColor: tokens.accent,
  },
});

export const inlineFormStyles = css({
  display: "inline-flex",
  margin: 0,
});

export const topRightBarStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: "0.5rem",
});

export const thumbBoxStyles = css({
  width: "2.35rem",
  height: "2.35rem",
  borderRadius: "0px",
  border: `1px solid ${tokens.border}`,
  background: "var(--sh-soft)",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  overflow: "hidden",
  flexShrink: 0,
});

export const thumbHeroBoxStyles = css({
  width: "2.75rem",
  height: "2.75rem",
  borderRadius: "0px",
  border: `1px solid ${tokens.border}`,
  background: "var(--sh-soft)",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  overflow: "hidden",
  flexShrink: 0,
});

export const thumbLargeBoxStyles = css({
  width: "2.75rem",
  height: "2.75rem",
  borderRadius: "0px",
  border: `1px solid ${tokens.border}`,
  background: "var(--sh-soft)",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  overflow: "hidden",
  flexShrink: 0,
});

export const entityRowLinkStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "1rem",
  padding: "0.85rem 1.15rem",
  textDecoration: "none",
  color: tokens.ink,
  borderBottom: `1px solid ${tokens.border}`,
  transition: "background-color 120ms ease",
  "&:last-child": {
    borderBottom: "none",
  },
  "&:hover": {
    background: "var(--sh-soft)",
  },
  "&:focus-visible": {
    outline: `2px solid ${tokens.focus}`,
    outlineOffset: "-2px",
  },
});

export const entityRowStaticStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "1rem",
  padding: "0.85rem 1.15rem",
  color: tokens.ink,
  borderBottom: `1px solid ${tokens.border}`,
  "&:last-child": {
    borderBottom: "none",
  },
});

export const entityRowChevronStyles = css({
  color: "var(--sh-heading)",
  fontSize: "1.1rem",
  lineHeight: 1,
  flexShrink: 0,
  opacity: 0.7,
});
