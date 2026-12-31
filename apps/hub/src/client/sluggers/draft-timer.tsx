import { tokens } from "@harrhy/ui/theme";
import { css, on, type Handle } from "remix/component";

const timerBoxStyles = css({
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  gap: "0.4rem",
  padding: "0.85rem",
  borderBottom: `1px solid ${tokens.border}`,
  background: tokens.elevated,
});

const clockStyles = css({
  fontSize: "2.1rem",
  fontWeight: 900,
  fontVariantNumeric: "tabular-nums",
  letterSpacing: "0.04em",
  lineHeight: 1,
});

const ctrlBtnStyles = css({
  padding: "0.28rem 0.65rem",
  borderRadius: "999px",
  border: `1px solid ${tokens.border}`,
  background: tokens.surface,
  color: tokens.ink,
  fontSize: "0.75rem",
  fontWeight: 700,
  cursor: "pointer",
});

function formatMmSs(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function DraftTimer(
  handle: Handle<{
    readonly remainingSec: number;
    readonly isPaused: boolean;
    readonly onClockName: string;
    readonly isCommissioner: boolean;
    readonly onAction: (action: "pause" | "resume" | "reset") => void;
  }>,
) {
  return () => {
    const { remainingSec, isPaused, onClockName, isCommissioner, onAction } =
      handle.props;
    const color = isPaused
      ? "#facc15"
      : remainingSec < 30
        ? "#f87171"
        : remainingSec < 60
          ? "#fb923c"
          : "#4ade80";

    return (
      <div mix={timerBoxStyles}>
        <div mix={clockStyles} style={`color:${color}`}>
          {formatMmSs(remainingSec)}
        </div>
        <div style="font-size:0.8rem;opacity:0.82;font-weight:600">
          {isPaused
            ? `Timer paused (${onClockName})`
            : `On the clock: ${onClockName}`}
        </div>
        {isCommissioner ? (
          <div style="display:flex;gap:0.4rem;margin-top:0.2rem">
            <button
              type="button"
              mix={[
                ctrlBtnStyles,
                on("click", () => onAction(isPaused ? "resume" : "pause")),
              ]}
            >
              {isPaused ? "Resume" : "Pause"}
            </button>
            <button
              type="button"
              mix={[ctrlBtnStyles, on("click", () => onAction("reset"))]}
            >
              Reset
            </button>
          </div>
        ) : null}
      </div>
    );
  };
}
