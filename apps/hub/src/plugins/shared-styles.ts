import { css } from "remix/component";
import { tokens } from "@harrhy/ui/theme";
import { space as spacing } from "@harrhy/ui/spacing";

export const cardMetaStyles = css({
  fontSize: "0.82rem",
  color: tokens.muted,
  display: "flex",
  flexWrap: "wrap",
  gap: spacing(1),
  alignItems: "center",
});

export const msgBodyStyles = css({
  margin: 0,
  whiteSpace: "pre-wrap",
  lineHeight: 1.55,
  fontSize: "0.94rem",
});

export const pluginFormStyles = css({
  margin: "1.5rem 0",
  padding: "1.25rem 1.4rem",
  border: "1px solid currentColor",
  borderRadius: "6px",
  maxWidth: "36rem",
  display: "flex",
  flexDirection: "column",
  gap: "0.75rem",
  "& h2, & h3": {
    margin: "0 0 0.25rem",
    fontSize: "1.15rem",
  },
  "& label": {
    display: "flex",
    flexDirection: "column",
    gap: "0.25rem",
    fontSize: "0.86rem",
  },
  "& input, & textarea": {
    font: "inherit",
    fontSize: "0.94rem",
    padding: "0.45rem 0.6rem",
    border: "1px solid currentColor",
    borderRadius: "4px",
    background: "transparent",
    color: "inherit",
    boxSizing: "border-box",
    width: "100%",
  },
  "& button[type='submit']": {
    alignSelf: "flex-start",
    font: "inherit",
    fontSize: "0.9rem",
    fontWeight: 600,
    padding: "0.5rem 1rem",
    border: "1px solid currentColor",
    borderRadius: "4px",
    background: "transparent",
    color: "inherit",
    cursor: "pointer",
  },
  "& .hp-field": {
    position: "absolute",
    left: "-9999px",
    width: "1px",
    height: "1px",
    opacity: 0,
    pointerEvents: "none",
  },
  "& .plugin-notice": {
    padding: "0.55rem 0.75rem",
    border: "1px solid currentColor",
    borderRadius: "4px",
    fontSize: "0.88rem",
    fontWeight: 500,
  },
});

export function clientIpKey(request: Request): string {
  return (
    request.headers.get("CF-Connecting-IP") ??
    request.headers.get("X-Forwarded-For")?.split(",")[0]?.trim() ??
    "local"
  );
}
