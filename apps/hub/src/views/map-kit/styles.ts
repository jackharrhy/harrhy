import { space } from "@harrhy/ui/spacing";
import { tokens } from "@harrhy/ui/theme";
import { css } from "remix/component";

/** Shared MapLibre overrides so controls and popups match the sharp utilitarian map theme. */
export const MAP_KIT_MAPLIBRE_CSS = `
.maplibregl-ctrl-group, .maplibregl-ctrl-attrib, .maplibregl-ctrl-attrib-button, .maplibregl-ctrl-scale {
  border-radius: 0 !important;
}
.maplibregl-ctrl-group:not(:empty) {
  box-shadow: 0 1px 3px rgb(0 0 0 / 0.18);
  border: 1px solid #d9dde1;
}
.maplibregl-popup-content {
  border-radius: 0 !important;
  border: 1px solid #d9dde1;
  background: rgb(255 255 255 / 0.96);
  color: #1f2933;
  box-shadow: 0 2px 8px rgb(0 0 0 / 0.14);
  padding: 10px 12px;
  font-family: system-ui, -apple-system, sans-serif;
}
.maplibregl-popup-close-button {
  color: #5f6b76;
  padding: 2px 6px;
}
`;

const mapSectionLabel = {
  fontSize: "0.7rem",
  letterSpacing: "0.06em",
  textTransform: "uppercase",
  color: tokens.muted,
} as const;

export const mapMutedStyles = css({
  color: tokens.muted,
  fontSize: "0.8125rem",
  margin: 0,
});

export const mapGrowStyles = css({ flex: 1, minWidth: 0 });

export const mapFrameStyles = css({ position: "fixed", inset: 0 });
export const mapCanvasStyles = css({ width: "100%", height: "100%" });

export const floatPanelStyles = css({
  position: "fixed",
  zIndex: 10,
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  borderRadius: tokens.panel.radius,
  backdropFilter: "blur(8px)",
  boxShadow: tokens.overlayShadow,
  color: tokens.ink,
  boxSizing: "border-box",
  "&[hidden], & [hidden]": { display: "none !important" },
});

/** Right-hand floating drawer matching Where the Plow's exact proportions and accordion chrome. */
export const floatingDrawerStyles = css({
  top: space(1.5),
  right: space(1.5),
  width: "20rem",
  maxHeight: `calc(100dvh - ${space(3)})`,
  overflowY: "auto",
  padding: `${space(1.25)} ${space(1.5)}`,
  "& header": { display: "flex", alignItems: "flex-start", gap: space(1) },
  "& h1": { margin: 0, fontSize: "1rem", lineHeight: 1.3 },
  "& h2": { margin: `${space(1)} 0 ${space(0.5)}`, ...mapSectionLabel },
  "& details": { borderTop: `1px solid ${tokens.border}`, marginTop: space(1) },
  "& summary": {
    listStyle: "none",
    cursor: "pointer",
    display: "flex",
    alignItems: "center",
    padding: `${space(1)} 0 0`,
    fontWeight: 600,
    fontSize: "0.875rem",
  },
  "& summary::-webkit-details-marker": { display: "none" },
  "& summary::after": {
    content: '""',
    marginLeft: "auto",
    width: "0.45rem",
    height: "0.45rem",
    borderRight: `2px solid ${tokens.muted}`,
    borderBottom: `2px solid ${tokens.muted}`,
    transform: "rotate(45deg)",
    transition: "transform 120ms",
    flexShrink: 0,
  },
  "& details[open] > summary::after": { transform: "rotate(-135deg)" },
  "& summary small": {
    fontWeight: 400,
    color: tokens.muted,
    marginLeft: space(1),
  },
  "& details > div": { paddingTop: space(1) },
  "& a": { color: tokens.accent },
  "& [data-search]": { marginTop: space(1) },
  "@media (max-width: 640px)": {
    top: space(1.5),
    left: space(1.5),
    right: space(1.5),
    width: "auto",
    maxHeight: "calc(100dvh - 3rem)",
    padding: `${space(1)} ${space(1.25)}`,
  },
});

/** Compact top-right toggle button inside the panel header and when collapsed. */
export const panelToggleBtnStyles = css({
  appearance: "none",
  border: `1px solid ${tokens.border}`,
  borderRadius: 0,
  background: "transparent",
  color: tokens.muted,
  height: "1.5rem",
  padding: `0 ${space(0.625)}`,
  font: "inherit",
  fontSize: "0.75rem",
  lineHeight: 1,
  cursor: "pointer",
  flexShrink: 0,
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  "&:hover": {
    background: tokens.hoverSurface,
    color: tokens.ink,
    borderColor: tokens.control.border,
  },
});

/** Compact top-right button shown when the floating drawer is hidden. */
export const floatingRestoreStyles = css({
  top: space(1.5),
  right: space(1.5),
  height: "1.75rem",
  padding: `0 ${space(0.75)}`,
  display: "inline-flex",
  alignItems: "center",
  font: "inherit",
  fontSize: "0.75rem",
  fontWeight: 600,
  cursor: "pointer",
  "&:hover": { background: tokens.hoverSurface },
});

/** Nested layer accordion matching Plow's LayerGroup (uppercase summary, left border indent). */
export const mapAccordionStyles = css({
  "&[data-layer-group]": { border: 0, marginTop: space(0.5) },
  "&[data-layer-group] > summary": {
    ...mapSectionLabel,
    fontWeight: 600,
    padding: `${space(0.5)} 0`,
  },
  "&[data-layer-group] > summary::after": {
    width: "0.3rem",
    height: "0.3rem",
    borderWidth: "0 1.5px 1.5px 0",
  },
  "&[data-layer-group] > summary small": {
    textTransform: "none",
    letterSpacing: 0,
    fontWeight: 400,
  },
  "&[data-layer-group] > div": {
    display: "flex",
    flexDirection: "column",
    gap: space(0.5),
    padding: `${space(0.25)} 0 ${space(1)} ${space(1)}`,
    marginLeft: space(0.25),
    borderLeft: `2px solid ${tokens.border}`,
  },
  "& p": { margin: 0, fontSize: "0.75rem" },
});

export const mapLinkListStyles = css({
  display: "flex",
  flexDirection: "column",
  "& > *": {
    padding: `${space(0.625)} 0`,
    borderBottom: `1px solid ${tokens.border}`,
    fontSize: "0.875rem",
  },
  "& a": { textDecoration: "none" },
  "& a:hover": { textDecoration: "underline" },
  "& button": {
    background: "none",
    border: "none",
    borderBottom: `1px solid ${tokens.border}`,
    color: tokens.accent,
    font: "inherit",
    fontSize: "0.875rem",
    textAlign: "left",
    cursor: "pointer",
  },
  "& > :last-child": { borderBottom: "none" },
});

export const mapJumpRowStyles = css({
  display: "flex",
  flexWrap: "wrap",
  gap: space(1),
  marginTop: space(0.5),
  fontSize: "0.75rem",
  "& button": {
    background: "none",
    border: "none",
    padding: 0,
    color: tokens.accent,
    font: "inherit",
    cursor: "pointer",
    textDecoration: "underline",
  },
});

export const mapInfoButtonStyles = css({
  appearance: "none",
  border: `1px solid ${tokens.border}`,
  background: "transparent",
  color: tokens.muted,
  width: "1.125rem",
  height: "1.125rem",
  borderRadius: "999px",
  padding: 0,
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  cursor: "pointer",
  fontFamily: "Georgia, serif",
  fontStyle: "italic",
  fontWeight: 700,
  fontSize: "0.6875rem",
  lineHeight: 1,
  flexShrink: 0,
  "&:hover": {
    background: tokens.hoverSurface,
    color: tokens.ink,
    borderColor: tokens.control.border,
  },
});

export const mapCodeBlockStyles = css({
  display: "block",
  padding: `${space(0.5)} ${space(0.75)}`,
  background: tokens.canvas,
  border: `1px solid ${tokens.border}`,
  fontFamily: tokens.font.mono,
  fontSize: "0.75rem",
  color: tokens.ink,
  wordBreak: "break-all",
});

/** Native sharp-cornered `<dialog>` matching Plow's changelog dialog. */
export const mapDialogStyles = css({
  border: `1px solid ${tokens.border}`,
  borderRadius: 0,
  padding: 0,
  width: "min(34rem, calc(100vw - 2rem))",
  maxHeight: "min(80dvh, 44rem)",
  background: tokens.surface,
  color: tokens.ink,
  boxShadow: "0 4px 24px rgb(0 0 0 / 0.18)",
  "&::backdrop": { background: "rgb(0 0 0 / 0.3)" },
  "& header": {
    position: "sticky",
    top: 0,
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space(1),
    padding: `${space(1.25)} ${space(1.5)}`,
    background: tokens.surface,
    borderBottom: `1px solid ${tokens.border}`,
  },
  "& header h2": { margin: 0, fontSize: "1rem", lineHeight: 1.3 },
  "& [data-dialog-body]": {
    padding: `${space(1.25)} ${space(1.5)}`,
    display: "flex",
    flexDirection: "column",
    gap: space(1.25),
    fontSize: "0.875rem",
    lineHeight: 1.5,
  },
  "& [data-dialog-section]": {
    display: "flex",
    flexDirection: "column",
    gap: space(0.5),
  },
  "& [data-dialog-label]": {
    ...mapSectionLabel,
    fontWeight: 600,
  },
  "& p": { margin: 0 },
  "& a": { color: tokens.accent },
});
