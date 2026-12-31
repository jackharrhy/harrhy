import { tokens } from "@harrhy/ui/theme";
import { css, type Handle } from "remix/component";
import type { DraftCharacterStats } from "./types.ts";

const barsWrapStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: "0.35rem",
});

const barRowStyles = css({
  display: "grid",
  gridTemplateColumns: "2.4rem 1fr 1.5rem",
  gap: "0.4rem",
  alignItems: "center",
  fontSize: "0.75rem",
  fontWeight: 700,
});

const barTrackStyles = css({
  position: "relative",
  height: "10px",
  borderRadius: "3px",
  overflow: "hidden",
  background: "rgba(255, 255, 255, 0.12)",
});

const barFillStyles = css({
  position: "absolute",
  inset: 0,
  transformOrigin: "left center",
  transition: "transform 240ms cubic-bezier(0.22, 1, 0.36, 1)",
  willChange: "transform",
});

const barPipOverlayStyles = css({
  position: "absolute",
  inset: 0,
  pointerEvents: "none",
  backgroundImage: `repeating-linear-gradient(to right, transparent 0, transparent calc(10% - 2px), ${tokens.surface} calc(10% - 2px), ${tokens.surface} 10%)`,
});

const miniGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(3, 1fr)",
  gap: "0.35rem",
  fontSize: "0.72rem",
});

const miniCellStyles = css({
  padding: "0.3rem 0.45rem",
  borderRadius: tokens.control.radius,
  background: tokens.elevated,
  border: `1px solid ${tokens.border}`,
  display: "flex",
  flexDirection: "column",
});

const chemWrapStyles = css({
  display: "flex",
  flexWrap: "wrap",
  gap: "0.3rem",
  fontSize: "0.72rem",
});

const chemPosStyles = css({
  padding: "0.15rem 0.45rem",
  borderRadius: "999px",
  background: "rgba(34, 197, 94, 0.22)",
  border: "1px solid rgba(34, 197, 94, 0.55)",
  color: "#bbf7d0",
  fontWeight: 700,
});

const chemNegStyles = css({
  padding: "0.15rem 0.45rem",
  borderRadius: "999px",
  background: "rgba(239, 68, 68, 0.22)",
  border: "1px solid rgba(239, 68, 68, 0.55)",
  color: "#fecaca",
  fontWeight: 700,
});

const CSS_BAR_SPECS = [
  { label: "BAT", key: "batting_css", color: "#f97316" },
  { label: "PIT", key: "pitching_css", color: "#38bdf8" },
  { label: "FLD", key: "fielding_css", color: "#4ade80" },
  { label: "SPD", key: "speed_css", color: "#facc15" },
] as const;

export function CharacterCssBars(
  handle: Handle<{ readonly stats: DraftCharacterStats }>,
) {
  return () => {
    const { stats } = handle.props;
    return (
      <div mix={barsWrapStyles}>
        {CSS_BAR_SPECS.map(({ label, key, color }) => {
          const val = Math.max(0, Math.min(10, stats[key]));
          return (
            <div key={label} mix={barRowStyles}>
              <span>{label}</span>
              <div mix={barTrackStyles}>
                <div
                  mix={barFillStyles}
                  style={`background:${color};transform:scaleX(${val / 10})`}
                />
                <div mix={barPipOverlayStyles} />
              </div>
              <span style="text-align:right;font-variant-numeric:tabular-nums">
                {val}
              </span>
            </div>
          );
        })}
      </div>
    );
  };
}

export function CharacterMiniStats(
  handle: Handle<{ readonly stats: DraftCharacterStats }>,
) {
  return () => {
    const { stats } = handle.props;
    return (
      <div mix={miniGridStyles}>
        <div mix={miniCellStyles}>
          <span style="opacity:0.65">Slap C/P</span>
          <strong>
            {stats.slap_hit_contact_size}/{stats.slap_hit_power}
          </strong>
        </div>
        <div mix={miniCellStyles}>
          <span style="opacity:0.65">Charge C/P</span>
          <strong>
            {stats.charge_hit_contact_size}/{stats.charge_hit_power}
          </strong>
        </div>
        <div mix={miniCellStyles}>
          <span style="opacity:0.65">FB / CB</span>
          <strong>
            {stats.fastball_speed}/{stats.curveball_speed}
          </strong>
        </div>
        <div mix={miniCellStyles}>
          <span style="opacity:0.65">Speed</span>
          <strong>{stats.speed}</strong>
        </div>
        <div mix={miniCellStyles}>
          <span style="opacity:0.65">Fielding</span>
          <strong>{stats.fielding}</strong>
        </div>
        <div mix={miniCellStyles}>
          <span style="opacity:0.65">Stamina</span>
          <strong>{stats.stamina}</strong>
        </div>
      </div>
    );
  };
}

export function ChemistryPills(
  handle: Handle<{
    readonly teamName: string;
    readonly positive: readonly string[];
    readonly negative: readonly string[];
  }>,
) {
  return () => {
    const { teamName, positive, negative } = handle.props;
    if (positive.length === 0 && negative.length === 0) return null;
    return (
      <div>
        <div style="font-size:0.72rem;font-weight:700;opacity:0.78;margin-bottom:0.3rem">
          Chemistry with {teamName}
        </div>
        <div mix={chemWrapStyles}>
          {positive.map((name) => (
            <span key={`p-${name}`} mix={chemPosStyles}>
              + {name}
            </span>
          ))}
          {negative.map((name) => (
            <span key={`n-${name}`} mix={chemNegStyles}>
              - {name}
            </span>
          ))}
        </div>
      </div>
    );
  };
}
