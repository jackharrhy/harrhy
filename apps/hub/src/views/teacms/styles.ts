import { tokens } from "@harrhy/ui/theme";
import { css } from "remix/component";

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
