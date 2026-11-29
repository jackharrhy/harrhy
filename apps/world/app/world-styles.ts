import { space } from "@harrhy/ui/styles";
import { tokens } from "@harrhy/ui/theme";
import { css } from "remix/component";

/** Client-owned mode, pointer-lock, HUD drawer, radio, chess, and pool overlay styles scoped to #hall. */
export const worldStyles = css({
  '&:not([data-mode="fps"]) #enter, &[data-looking] #enter, &:not([data-mode="fps"]) .reticle':
    {
      display: "none",
    },
  "& #room-stub[hidden], & #interact-hint[hidden]": {
    display: "none",
  },
  "& .reticle": {
    position: "absolute",
    top: "50%",
    left: "50%",
    transform: "translate(-50%, -50%)",
    width: "6px",
    height: "6px",
    borderRadius: "50%",
    background: tokens.ink,
    boxShadow: "0 0 0 1px #21160d",
    pointerEvents: "none",
  },
  "& :is(#pool-controls, #chess-controls, #radio-hud, #surface-drawer) [hidden], & #surface-drawer[hidden]":
    {
      display: "none",
    },
  "& #surface-drawer": {
    position: "absolute",
    top: "max(4rem, calc(env(safe-area-inset-top) + 3.25rem))",
    right: "max(0.75rem, env(safe-area-inset-right))",
    width: "min(26rem, calc(100vw - 1.5rem))",
    maxHeight: "calc(100dvh - 8rem)",
    overflowY: "auto",
    zIndex: 5,
    pointerEvents: "auto",
    padding: space(1.5),
    borderRadius: tokens.panel.radius,
    border: `1px solid color-mix(in srgb, ${tokens.ink} 28%, transparent)`,
    background: "color-mix(in srgb, #1c1510 92%, transparent)",
    color: tokens.ink,
    display: "grid",
    gap: space(1.2),
  },
  "& .surface-drawer-header": {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: space(1),
  },
  "& #surface-status": {
    fontSize: "0.78rem",
  },
  "& #surface-body": {
    display: "grid",
    gap: space(1),
    fontSize: "0.85rem",
  },
  "& .surface-links": {
    display: "flex",
    flexWrap: "wrap",
    gap: space(1),
  },
  "& .surface-links a, & .surface-item a, & .surface-ref-card a": {
    color: "#f4c678",
  },
  "& .surface-list": {
    margin: 0,
    paddingLeft: "1.1rem",
    display: "grid",
    gap: "0.45rem",
  },
  "& .surface-item p": {
    margin: "0.15rem 0 0",
    opacity: 0.85,
  },
  "& .surface-ref-grid": {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fill, minmax(7.5rem, 1fr))",
    gap: space(1),
  },
  "& .surface-ref-card": {
    display: "grid",
    gap: space(0.5),
    fontSize: "0.75rem",
  },
  "& .surface-ref-card img, & .surface-slide-hero img, & .surface-slide-hero video":
    {
      maxWidth: "100%",
      borderRadius: tokens.control.radius,
      background: "#0d0a08",
    },
  "& .surface-slide-hero h3": {
    margin: "0 0 0.25rem",
    fontSize: "1rem",
  },
  "& .surface-slide-hero p": {
    margin: "0 0 0.45rem",
  },
  "& #radio-hud": {
    zIndex: 4,
  },
  "& #radio-summary": {
    fontSize: "0.8125rem",
    maxWidth: "14rem",
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
  },
  "& #radio-drawer": {
    marginTop: space(1),
    display: "grid",
    gap: "0.45rem",
    fontSize: "0.8125rem",
  },
  "& .radio-station-row, & .radio-create-form, & .radio-sliders": {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: "0.35rem",
  },
  "& #radio-create-name": {
    minWidth: "7rem",
    flex: "1 1 7rem",
  },
  "& #radio-queue": {
    margin: 0,
    padding: space(0.5),
    listStyle: "none",
    maxHeight: "9rem",
    overflowY: "auto",
    display: "grid",
    gap: space(0.5),
    border: "1px solid color-mix(in srgb, currentColor 25%, transparent)",
    borderRadius: tokens.control.radius,
  },
  "& .radio-queue-item": {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "0.35rem",
  },
  '& .radio-queue-item[data-current="true"] .radio-track-title': {
    fontWeight: 700,
  },
  "& .radio-track-title": {
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  "& .radio-track-actions": {
    display: "inline-flex",
    gap: "0.2rem",
    flexShrink: 0,
  },
  "& .radio-queue-empty": {
    opacity: 0.7,
  },
  "& #chess-controls": {
    maxWidth: "min(22rem, calc(100vw - 1.5rem))",
  },
  "& #chess-captured": {
    display: "grid",
    gap: "0.15rem",
    marginTop: "0.35rem",
    fontSize: "0.8125rem",
  },
  "& .chess-captured-row": {
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
  },
  "& #chess-moves": {
    pointerEvents: "auto",
    maxHeight: "7.5rem",
    overflowY: "auto",
    margin: "0.35rem 0",
    padding: "0.25rem 0.35rem",
    listStyle: "none",
    fontSize: "0.8125rem",
    border: "1px solid color-mix(in srgb, currentColor 25%, transparent)",
    borderRadius: tokens.control.radius,
  },
  "& #chess-moves > li": {
    display: "grid",
    gridTemplateColumns: "2.2rem 1fr 1fr",
    gap: "0.35rem",
  },
  "& .chess-move-num": {
    opacity: 0.7,
  },
  "& #chess-moves [data-latest]": {
    fontWeight: 700,
    textDecoration: "underline",
  },
  "&[data-pool] #enter, &[data-pool] .reticle": {
    display: "none",
  },
  "& > .world-pool-layer": {
    position: "absolute",
    inset: 0,
    pointerEvents: "none",
  },
  "& > .world-street-layer": {
    position: "absolute",
    inset: 0,
    width: "100%",
    height: "100%",
    display: "block",
    touchAction: "none",
  },
  "& > .world-street-layer:focus": {
    outline: "none",
  },
  "&[data-pool] :is(#status, #controls, #pool-shot-controls)": {
    position: "absolute",
    width: "1px",
    height: "1px",
    overflow: "hidden",
    clipPath: "inset(50%)",
  },
  "&[data-pool] #pool-shot-controls:focus-within": {
    position: "static",
    width: "auto",
    height: "auto",
    overflow: "visible",
    clipPath: "none",
  },
});
