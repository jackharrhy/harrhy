import { tokens } from "@harrhy/ui/theme";
import { css } from "remix/component";

export const pillRowStyles = css({
  display: "flex",
  flexWrap: "wrap",
  gap: "0.4rem",
  alignItems: "center",
});

export const pillStyles = css({
  display: "inline-flex",
  alignItems: "center",
  padding: "0.22rem 0.6rem",
  borderRadius: "4px",
  fontFamily: tokens.font.mono,
  fontSize: "0.75rem",
  textDecoration: "none",
  border: `1px solid ${tokens.border}`,
  color: tokens.muted,
  background: tokens.surface,
  "&[data-active='true']": {
    background: tokens.ink,
    color: tokens.surface,
    borderColor: tokens.ink,
  },
});

export const kpiGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(155px, 1fr))",
  gap: "0.65rem",
});

export const kpiCardStyles = css({
  padding: "0.75rem 0.9rem",
  border: `1px solid ${tokens.border}`,
  borderRadius: "6px",
  background: tokens.surface,
  display: "flex",
  flexDirection: "column",
  gap: "0.25rem",
});

export const kpiLabelStyles = css({
  fontFamily: tokens.font.mono,
  fontSize: "0.68rem",
  textTransform: "uppercase",
  letterSpacing: "0.04em",
  color: tokens.muted,
});

export const kpiValueStyles = css({
  fontFamily: tokens.font.mono,
  fontSize: "1.45rem",
  fontWeight: 700,
  color: tokens.ink,
  lineHeight: 1.1,
  "&[data-tone='danger']": {
    color: "#9b1c1c",
  },
  "&[data-tone='warn']": {
    color: "#92400e",
  },
});

export const kpiSubStyles = css({
  fontFamily: tokens.font.mono,
  fontSize: "0.7rem",
  color: tokens.muted,
});
