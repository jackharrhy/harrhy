import { tokens } from "@harrhy/ui/theme";
import { css } from "remix/component";

export const cmsContextMenuStyles = css({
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

export const cmsConfirmDialogStyles = css({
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

export const cmsDangerBtnStyles = css({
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

export const cmsAssetDialogStyles = css({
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

export const cmsAssetGridStyles = css({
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
    height: "5.75rem",
    objectFit: "contain",
    padding: "0.2rem",
    boxSizing: "border-box",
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
