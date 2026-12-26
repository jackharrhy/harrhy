import { tokens } from "@harrhy/ui/theme";
import { css } from "remix/component";
import { adornmentEaselNestedStyles } from "./easel-styles.ts";

export const cmsAppRootStyles = css({
  flex: 1,
  minHeight: 0,
  minWidth: 0,
  display: "flex",
  flexDirection: "column",
  overflow: "hidden",
});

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
  ...adornmentEaselNestedStyles,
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
