import { space } from "@harrhy/ui/spacing";
import { tokens } from "@harrhy/ui/theme";
import { css } from "remix/component";

/** Data colours for vehicle types (shared with the client legend and map layers). */
export const PLOW_TYPE_COLORS = [
  { key: "plow", label: "Plow truck", color: "#2563eb" },
  { key: "loader", label: "Loader", color: "#ea580c" },
  { key: "grader", label: "Grader", color: "#16a34a" },
  { key: "other", label: "Other", color: "#6b7280" },
] as const;

export const SITE_TITLE = "where the plow";
export const SOURCE_URL =
  "https://github.com/jackharrhy/harrhy/tree/main/apps/hub";

export const segmentedStyles = css({
  display: "flex",
  border: `1px solid ${tokens.control.border}`,
  borderRadius: tokens.control.radius,
  overflow: "hidden",
  "& button": {
    flex: 1,
    border: "none",
    background: "transparent",
    color: tokens.muted,
    font: "inherit",
    padding: `${space(0.75)} 0`,
    cursor: "pointer",
    minHeight: "2.25rem",
  },
  "& button[aria-pressed='true']": {
    background: tokens.selectedSurface,
    color: tokens.selectedInk,
    fontWeight: 600,
  },
});

/** Smaller controls for the dense map dock and replay studio. */
export const compactStyles = css({
  fontSize: "0.8125rem",
  "--hui-control-height": "1.875rem",
  "--hui-control-padding": `0 ${space(0.75)}`,
  "& [role=group] button": {
    minHeight: "1.875rem",
    padding: `0 ${space(0.5)}`,
    fontSize: "0.8125rem",
  },
});

export const sectionLabel = {
  fontSize: "0.7rem",
  letterSpacing: "0.06em",
  textTransform: "uppercase",
  color: tokens.muted,
} as const;

export const mutedStyles = css({
  color: tokens.muted,
  fontSize: "0.8125rem",
  margin: 0,
});

export const growStyles = css({ flex: 1 });

// ── Replay Studio layout ────────────────────────────────────────────────

export const studioStyles = css({
  position: "fixed",
  inset: 0,
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr) 22rem",
  "@media (max-width: 860px)": {
    position: "static",
    display: "flex",
    flexDirection: "column",
  },
});

export const stageStyles = css({
  display: "flex",
  flexDirection: "column",
  minHeight: 0,
  background: "#e4e2dc",
});

export const stageBodyStyles = css({
  flex: 1,
  minHeight: 0,
  display: "grid",
  placeItems: "center",
  padding: space(1.5),
  "@media (max-width: 860px)": { padding: space(1) },
});

export const frameStyles = css({
  position: "relative",
  width: "100%",
  maxHeight: "100%",
  aspectRatio: "16 / 9",
  maxWidth: "100%",
  boxShadow: tokens.overlayShadow,
  overflow: "hidden",
  background: tokens.canvas,
  "& #replay-map": { position: "absolute", left: 0, right: 0, top: 0 },
  "& canvas#replay-canvas": {
    position: "absolute",
    zIndex: 5,
    inset: 0,
    width: "100%",
    height: "100%",
  },
  "& [hidden]": { display: "none !important" },
});

export const frameFooterStyles = css({
  position: "absolute",
  left: 0,
  right: 0,
  bottom: 0,
  background: tokens.surface,
  borderTop: `1px solid ${tokens.border}`,
  color: tokens.muted,
  display: "flex",
  alignItems: "center",
  padding: `0 ${space(1.5)}`,
  fontSize: "0.75rem",
});

export const transportStyles = css({
  display: "flex",
  alignItems: "center",
  gap: space(1),
  padding: `${space(0.75)} ${space(1.5)}`,
  borderTop: `1px solid ${tokens.border}`,
  background: tokens.surface,
  "& input[type=range]": { flex: 1, minWidth: 0 },
  "& [data-time]": {
    fontVariantNumeric: "tabular-nums",
    minWidth: "11rem",
    textAlign: "right",
  },
  "@media (max-width: 860px)": {
    flexWrap: "wrap",
    "& [data-time]": {
      minWidth: 0,
      width: "100%",
      textAlign: "left",
      order: 3,
    },
  },
});

export const sideStyles = css({
  overflowY: "auto",
  borderLeft: `1px solid ${tokens.border}`,
  background: tokens.surface,
  padding: space(1.5),
  display: "flex",
  flexDirection: "column",
  gap: space(1.25),
  "--hui-space": space(1),
  "& h1": { margin: 0, fontSize: "1rem" },
  "& > section": {
    borderTop: `1px solid ${tokens.border}`,
    paddingTop: space(1.25),
  },
  "& input, & select": { fontSize: "0.8125rem" },
  "& h2": { margin: `0 0 ${space(0.625)}`, ...sectionLabel },
  "& header p": { margin: `${space(0.25)} 0 0`, opacity: 0.8 },
  "& a": { color: tokens.accent },
  "& [hidden]": { display: "none !important" },
  "& > *": { flexShrink: 0 },
  "@media (max-width: 860px)": {
    borderLeft: "none",
    borderTop: `1px solid ${tokens.border}`,
  },
});

export const visitListStyles = css({
  listStyle: "none",
  margin: 0,
  padding: 0,
  display: "flex",
  flexDirection: "column",
  gap: space(0.5),
  maxHeight: "14rem",
  overflowY: "auto",
  "& button": {
    width: "100%",
    textAlign: "left",
    background: tokens.hoverSurface,
    border: `1px solid ${tokens.border}`,
    borderRadius: tokens.control.radius,
    color: tokens.ink,
    font: "inherit",
    padding: `${space(0.75)} ${space(1)}`,
    cursor: "pointer",
  },
  "& small": { display: "block", color: tokens.muted },
});

export const fieldRowStyles = css({
  display: "grid",
  gridTemplateColumns: "1fr",
  gap: space(0.5),
  "& label": {
    display: "grid",
    gridTemplateColumns: "2.25rem minmax(0, 1fr)",
    alignItems: "center",
    gap: space(0.5),
    fontSize: "0.75rem",
    color: tokens.muted,
  },
  "& input": { minWidth: 0, width: "100%", boxSizing: "border-box" },
});

export const progressStyles = css({
  width: "100%",
  accentColor: tokens.accent,
});
