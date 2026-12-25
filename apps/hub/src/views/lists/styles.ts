import { space } from "@harrhy/ui/spacing";
import { tokens } from "@harrhy/ui/theme";
import { css } from "remix/component";

export const publicBodyStyles = css({
  margin: 0,
  minHeight: "100dvh",
  background: tokens.canvas,
  color: tokens.ink,
  fontFamily: tokens.font.ui,
  lineHeight: 1.55,
  WebkitFontSmoothing: "antialiased",
});

export const publicContainerStyles = css({
  width: "min(44rem, 100%)",
  margin: "0 auto",
  padding: `${space(3)} ${space(2)} ${space(6)}`,
  boxSizing: "border-box",
  display: "flex",
  flexDirection: "column",
  gap: space(2.5),
});

export const publicHeaderStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: space(1.5),
  flexWrap: "wrap",
});

export const publicBrandStyles = css({
  color: tokens.ink,
  textDecoration: "none",
  fontWeight: 700,
  fontSize: "1rem",
  letterSpacing: "-0.015em",
  fontFamily: tokens.font.mono,
  "&:hover": {
    color: tokens.accent,
  },
});

export const publicHeroTitleStyles = css({
  margin: 0,
  fontSize: "1.65rem",
  fontWeight: 700,
  letterSpacing: "-0.02em",
  lineHeight: 1.2,
});

export const honeypotWrapStyles = css({
  position: "absolute",
  left: "-9999px",
  width: "1px",
  height: "1px",
  overflow: "hidden",
  opacity: 0,
  pointerEvents: "none",
});

// ── Studio Manage Workbench Styles ──────────────────────────────────────

export const studioBrandLinkStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: "0.45rem",
  color: tokens.ink,
  textDecoration: "none",
  fontFamily: tokens.font.mono,
  fontWeight: 650,
  fontSize: "0.84rem",
  letterSpacing: "-0.01em",
  whiteSpace: "nowrap",
  "&:hover": {
    color: tokens.accent,
  },
});

export const SELECT_STYLE =
  "height:2.25rem;padding:0 0.65rem;font-size:0.84rem;font-family:var(--hui-font-ui);color:var(--hui-ink);background:var(--hui-surface);border:1px solid var(--hui-control-border);border-radius:var(--hui-control-radius);cursor:pointer";

export const COMPACT_SELECT_STYLE =
  "height:1.85rem;padding:0 0.5rem;font-size:0.78rem;font-family:var(--hui-font-ui);color:var(--hui-ink);background:var(--hui-surface);border:1px solid var(--hui-border);border-radius:4px;cursor:pointer";

export const studioCardHeaderStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "0.75rem",
  flexWrap: "wrap",
});

export const sectionTitleStyles = css({
  margin: 0,
  fontSize: "0.96rem",
  fontWeight: 650,
  lineHeight: 1.3,
});

export const formGridTwoColStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(15rem, 1fr))",
  gap: "0.85rem",
});

export const filterToolbarStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "0.75rem",
  flexWrap: "wrap",
});

export const filterPillStripStyles = css({
  display: "inline-flex",
  flexWrap: "wrap",
  border: `1px solid ${tokens.border}`,
  borderRadius: "0.375rem",
  overflow: "hidden",
  background: tokens.surface,
});

export const filterPillLinkStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: "0.3rem",
  padding: "0.32rem 0.65rem",
  fontSize: "0.78rem",
  fontWeight: 500,
  color: tokens.muted,
  textDecoration: "none",
  borderRight: `1px solid ${tokens.border}`,
  "&:last-child": {
    borderRight: "none",
  },
  "&:hover": {
    background: tokens.canvas,
    color: tokens.ink,
  },
  "&[data-active='true']": {
    background: tokens.ink,
    color: tokens.surface,
    fontWeight: 600,
  },
});

export const htmlPreviewBoxStyles = css({
  background: tokens.canvas,
  border: `1px solid ${tokens.border}`,
  borderRadius: "0.375rem",
  padding: "0.75rem 0.9rem",
  fontSize: "0.85rem",
  lineHeight: 1.5,
  whiteSpace: "pre-wrap",
  fontFamily: tokens.font.ui,
});

export const outboxItemStyles = css({
  border: `1px solid ${tokens.border}`,
  borderRadius: "0.375rem",
  padding: "0.55rem 0.8rem",
  background: tokens.canvas,
  "& summary": {
    cursor: "pointer",
    fontSize: "0.8rem",
    fontWeight: 500,
    fontFamily: tokens.font.mono,
  },
  "& pre": {
    margin: "0.55rem 0 0",
    fontSize: "0.78rem",
    whiteSpace: "pre-wrap",
    wordBreak: "break-word",
    fontFamily: tokens.font.mono,
  },
});
