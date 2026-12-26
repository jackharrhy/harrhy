import { tokens } from "@harrhy/ui/theme";
import { css, on, type Handle } from "remix/component";

export const expandablePaneStyles = css({
  boxSizing: "border-box",
  "&[data-expanded='true']": {
    boxSizing: "border-box",
    position: "fixed",
    inset: "0.75rem",
    zIndex: 60,
    margin: 0,
    width: "calc(100vw - 1.5rem)",
    height: "calc(100dvh - 1.5rem)",
    maxHeight: "calc(100dvh - 1.5rem)",
    display: "flex",
    flexDirection: "column",
    overflow: "hidden",
    boxShadow: "0 24px 64px rgba(0, 0, 0, 0.34)",
  },
});

const paneExpandBtnLightStyles = css({
  appearance: "none",
  display: "inline-flex",
  alignItems: "center",
  gap: "0.3rem",
  border: `1px solid ${tokens.border}`,
  background: tokens.canvas,
  color: tokens.ink,
  borderRadius: "4px",
  padding: "0.2rem 0.5rem",
  fontFamily: tokens.font.mono,
  fontSize: "0.69rem",
  lineHeight: 1.2,
  cursor: "pointer",
  whiteSpace: "nowrap",
  "&:hover": { background: tokens.surface, borderColor: tokens.ink },
});

const paneExpandBtnDarkStyles = css({
  appearance: "none",
  display: "inline-flex",
  alignItems: "center",
  gap: "0.3rem",
  border: "1px solid rgba(255, 255, 255, 0.18)",
  background: "rgba(255, 255, 255, 0.08)",
  color: "#f4f2ed",
  borderRadius: "4px",
  padding: "0.2rem 0.5rem",
  fontFamily: tokens.font.mono,
  fontSize: "0.69rem",
  lineHeight: 1.2,
  cursor: "pointer",
  whiteSpace: "nowrap",
  "&:hover": {
    background: "rgba(255, 255, 255, 0.16)",
    borderColor: "rgba(255, 255, 255, 0.34)",
  },
});

export interface PaneExpandButtonProps {
  paneId: string;
  label: string;
  tone?: "light" | "dark";
  expanded?: boolean;
  onToggle?: () => void;
}

export function PaneExpandButton(handle: Handle<PaneExpandButtonProps>) {
  return () => {
    const {
      paneId,
      label,
      tone = "light",
      expanded = false,
      onToggle,
    } = handle.props;
    const baseStyle =
      tone === "dark" ? paneExpandBtnDarkStyles : paneExpandBtnLightStyles;
    return (
      <button
        type="button"
        data-pane-expand={paneId}
        aria-expanded={expanded}
        aria-label={
          expanded ? `Collapse ${label}` : `Expand ${label} to full view`
        }
        title="Expand to full view (Esc to exit)"
        mix={onToggle ? [baseStyle, on("click", () => onToggle())] : baseStyle}
      >
        <span data-expand-icon="true" aria-hidden="true">
          {expanded ? "⤡" : "⤢"}
        </span>
        <span data-expand-label="true">{expanded ? "Collapse" : "Expand"}</span>
      </button>
    );
  };
}
