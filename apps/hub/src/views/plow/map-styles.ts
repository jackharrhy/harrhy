import { space } from "@harrhy/ui/spacing";
import { tokens } from "@harrhy/ui/theme";
import { css } from "remix/component";
import { sectionLabel } from "./shell.tsx";

export const mapFrameStyles = css({ position: "fixed", inset: 0 });
export const mapStyles = css({ width: "100%", height: "100%" });

export const floatStyles = css({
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

export const panelStyles = css({
  top: space(1.5),
  right: space(1.5),
  width: "20rem",
  maxHeight: `calc(100dvh - ${space(3)} - 5rem)`,
  overflowY: "auto",
  padding: `${space(1.25)} ${space(1.5)}`,
  "& header": { display: "flex", alignItems: "flex-start", gap: space(1) },
  "& h1": { margin: 0, fontSize: "1rem", lineHeight: 1.3 },
  "& h2": { margin: `${space(1)} 0 ${space(0.5)}`, ...sectionLabel },
  "& details": { borderTop: `1px solid ${tokens.border}`, marginTop: space(1) },
  "& summary": {
    listStyle: "none",
    cursor: "pointer",
    display: "flex",
    alignItems: "center",
    padding: `${space(1)} 0 0`,
    fontWeight: 600,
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
  },
  "& details[open] > summary::after": { transform: "rotate(-135deg)" },
  "& summary small": {
    fontWeight: 400,
    color: tokens.muted,
    marginLeft: space(1),
  },
  "& details > div": { paddingTop: space(1) },
  "& a": { color: tokens.accent },
  "& [data-menu-toggle]": { display: "none !important" },
  "& [data-search]": { marginTop: space(1) },
  "@media (max-width: 640px)": {
    top: space(1.5),
    left: space(1.5),
    right: space(1.5),
    width: "auto",
    maxHeight: `calc(100dvh - 10rem)`,
    padding: `${space(1)} ${space(1.25)}`,
    "& [data-menu-toggle]": { display: "inline-flex !important" },
    "&[data-collapsed='true'] [data-panel-body]": { display: "none" },
  },
});

/** Bots fill every field; people never see this one. */
export const honeypotStyles = css({ position: "absolute", left: "-9999px" });

export const stormLineStyles = css({
  display: "block",
  marginTop: space(0.5),
  padding: 0,
  border: "none",
  background: "none",
  color: tokens.accent,
  font: "inherit",
  fontSize: "13px",
  fontWeight: 600,
  textAlign: "left",
  cursor: "pointer",
  "&[hidden]": { display: "none" },
  "&:hover": { textDecoration: "underline" },
});

export const stormStyles = css({
  "& section + section": { marginTop: space(1.25) },
  "& h3": {
    ...sectionLabel,
    margin: `0 0 ${space(0.5)}`,
  },
  "& ul": {
    listStyle: "none",
    margin: 0,
    padding: 0,
    display: "grid",
    gap: space(0.75),
  },
  "& li": { display: "grid", gap: "2px", fontSize: "13px" },
  "& p": { margin: `${space(0.5)} 0 0`, fontSize: "13px" },
  "& .muted": { color: tokens.muted, fontSize: "12px" },
  "& .clamp": {
    display: "-webkit-box",
    WebkitLineClamp: 2,
    WebkitBoxOrient: "vertical",
    overflow: "hidden",
  },
  "& .dot": {
    display: "inline-block",
    width: "8px",
    height: "8px",
    borderRadius: "50%",
    marginRight: "6px",
  },
  "& button": {
    padding: 0,
    border: "none",
    background: "none",
    color: tokens.accent,
    font: "inherit",
    cursor: "pointer",
    textDecoration: "underline",
  },
});

export const linkListStyles = css({
  display: "flex",
  flexDirection: "column",
  "& > *": {
    padding: `${space(0.625)} 0`,
    borderBottom: `1px solid ${tokens.border}`,
  },
  "& a": { textDecoration: "none" },
  "& button": {
    background: "none",
    border: "none",
    borderBottom: `1px solid ${tokens.border}`,
    color: tokens.accent,
    font: "inherit",
    textAlign: "left",
    cursor: "pointer",
  },
  "& > :last-child": { borderBottom: "none" },
});

export const mcpStyles = css({
  display: "flex",
  alignItems: "center",
  gap: space(0.5),
  "& input": {
    flex: 1,
    minWidth: 0,
    fontFamily: tokens.font.mono,
    fontSize: "0.75rem",
  },
});

export const kofiStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  gap: space(0.75),
  marginTop: space(1.25),
  padding: `${space(0.75)} ${space(1)}`,
  background: "#4d0e0e",
  color: "#ffffff !important",
  fontWeight: 600,
  textDecoration: "none",
  "&:hover": { background: "#6a1414" },
  "& img": { display: "block" },
});

export const dockStyles = css({
  bottom: `calc(${space(1.5)} + env(safe-area-inset-bottom))`,
  left: "50%",
  transform: "translateX(-50%)",
  width: `min(28rem, calc(100vw - ${space(3)}))`,
  padding: space(0.75),
  display: "flex",
  flexDirection: "column",
  gap: space(0.625),
  "& [data-row]": { display: "flex", alignItems: "center", gap: space(0.625) },
  "& #plow-coverage": {
    display: "flex",
    flexDirection: "column",
    gap: space(0.625),
    paddingTop: space(0.625),
    borderTop: `1px solid ${tokens.border}`,
  },
  "& #plow-style": { minWidth: "7.5rem" },
  "& input[type=range]": { flex: 1, minWidth: 0 },
  "& select": {
    font: "inherit",
    fontSize: "0.8125rem",
    color: tokens.ink,
    background: tokens.surface,
    border: `1px solid ${tokens.control.border}`,
    borderRadius: 0,
    height: tokens.control.height,
    padding: `0 ${space(0.75)}`,
  },
  "& [data-footer]": { fontSize: "0.75rem", color: tokens.muted },
  "& [data-footer] a": { color: tokens.accent },
  "&[data-collapsed='true'] #plow-coverage": { display: "none" },
  "@media (max-width: 640px)": {
    bottom: 0,
    width: "100vw",
    borderRadius: `${tokens.panel.radius} ${tokens.panel.radius} 0 0`,
    borderBottom: "none",
    paddingBottom: `calc(${space(1)} + env(safe-area-inset-bottom))`,
  },
});

export const dockToggleStyles = css({
  flexShrink: 0,
  width: tokens.control.height,
  height: tokens.control.height,
  display: "grid",
  placeItems: "center",
  background: tokens.surface,
  border: `1px solid ${tokens.control.border}`,
  borderRadius: 0,
  cursor: "pointer",
  "&::before": {
    content: '""',
    width: "0.5rem",
    height: "0.5rem",
    borderRight: `2px solid ${tokens.ink}`,
    borderBottom: `2px solid ${tokens.ink}`,
    transform: "translateY(-2px) rotate(45deg)",
  },
  "&[aria-expanded='false']::before": {
    transform: "translateY(2px) rotate(-135deg)",
  },
  "&:hover": { background: tokens.hoverSurface },
});

export const rangeStyles = css({
  "& input": { flex: 1, minWidth: 0, fontSize: "0.75rem" },
  "& > span": { color: tokens.muted, fontSize: "0.75rem" },
});

export const changelogStyles = css({
  border: `1px solid ${tokens.border}`,
  borderRadius: 0,
  padding: 0,
  width: "min(40rem, calc(100vw - 2rem))",
  maxHeight: "min(80dvh, 48rem)",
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
    padding: `${space(1.25)} ${space(2)}`,
    background: tokens.surface,
    borderBottom: `1px solid ${tokens.border}`,
  },
  "& header h2": { margin: 0, fontSize: "1.0625rem" },
  "& article": {
    padding: `${space(1.5)} ${space(2)}`,
    borderBottom: `1px solid ${tokens.border}`,
  },
  "& article:last-child": { borderBottom: "none" },
  "& article h3": { margin: 0, fontSize: "0.9375rem" },
  "& time": {
    display: "block",
    color: tokens.muted,
    fontSize: "0.75rem",
    marginBottom: space(0.5),
  },
  "& article p": { margin: `${space(0.75)} 0 0`, lineHeight: 1.55 },
  "& a": { color: tokens.accent },
});

export function formatChangelogDate(day: string): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString("en-CA", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
}
