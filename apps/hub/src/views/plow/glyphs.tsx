import { space } from "@harrhy/ui/spacing";
import { tokens } from "@harrhy/ui/theme";
import { css, type RemixNode } from "remix/component";
import { BUS_LATE } from "../../shared/map-legends.ts";
import { PLOW_TYPE_COLORS, sectionLabel } from "./styles.ts";

export const rowStyles = css({
  display: "flex",
  alignItems: "center",
  gap: space(1),
  minHeight: "1.75rem",
});

export const legendListStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: space(0.25),
});

export const healthDot = css({
  width: "0.5rem",
  height: "0.5rem",
  borderRadius: "50%",
  marginLeft: "auto",
  flexShrink: 0,
  "&[data-health='healthy']": { background: tokens.success },
  "&[data-health='degraded']": { background: "#f59e0b" },
  "&[data-health='down']": { background: tokens.danger },
  "&[data-health='pending']": { background: tokens.muted },
});

export const healthKeyStyles = css({
  display: "flex",
  gap: space(1.25),
  marginTop: space(0.5),
  fontSize: "0.75rem",
  color: tokens.muted,
  "& > span": { display: "inline-flex", alignItems: "center", gap: space(0.5) },
});

export const flyButtonStyles = css({
  background: "none",
  border: "none",
  color: "inherit",
  cursor: "pointer",
  font: "inherit",
  fontSize: "0.75rem",
  opacity: 0.75,
  textDecoration: "underline",
});

export const layerGroupStyles = css({
  "&[data-layer-group]": { border: 0, marginTop: space(0.5) },
  "&[data-layer-group] > summary": {
    ...sectionLabel,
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

export const moreLayersStyles = css({
  ...sectionLabel,
  display: "flex",
  alignItems: "center",
  gap: space(1),
  margin: `${space(1.5)} 0 ${space(0.25)}`,
  fontSize: "0.625rem",
  opacity: 0.8,
  "&::before, &::after": {
    content: '""',
    flex: 1,
    borderTop: `1px solid ${tokens.border}`,
  },
});

export const keyGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
  gap: `${space(0.25)} ${space(1)}`,
  fontSize: "0.75rem",
  lineHeight: 1.25,
  "& > [hidden]": { display: "none" },
});

export const toggleGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
  gap: `${space(0.25)} ${space(1)}`,
  fontSize: "0.8125rem",
});

export const keyItemStyles = css({
  display: "flex",
  alignItems: "center",
  gap: space(0.75),
  minHeight: "1.5rem",
  minWidth: 0,
});

export const keyGlyphStyles = css({
  width: "1.375rem",
  height: "1.375rem",
  background: "#f2efe9",
  boxShadow: `inset 0 0 0 1px ${tokens.border}`,
  flexShrink: 0,
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  "& svg": { maxWidth: "1.125rem", maxHeight: "1.125rem" },
});

export const creditStyles = css({
  fontSize: "0.6875rem",
  color: tokens.muted,
});

export const precipSwatchStyles = css({
  display: "inline-flex",
  width: "22px",
  height: "12px",
  "& > span": { flex: 1 },
});

export const snowKeyStyles = css({
  width: "72px",
  height: "auto",
  "&[hidden]": { display: "none" },
});

export const HEALTH_KEY = [
  ["healthy", "Live"],
  ["degraded", "Delayed"],
  ["down", "Down"],
] as const;

// Legend glyphs drawn to match the map's own canvas icons.
export const PLOW_BLUE = PLOW_TYPE_COLORS[0].color;
export const MARKER_OUTLINE = "#0b1220";

export function arrowGlyph(color: string, faded = false): RemixNode {
  return (
    <svg
      width="22"
      height="22"
      viewBox="-20 -20 40 40"
      aria-hidden="true"
      opacity={faded ? "0.35" : undefined}
    >
      <path
        d="M0 -15 L11 13 L0 7 L-11 13 Z"
        fill={color}
        stroke={MARKER_OUTLINE}
        strokeWidth="2.5"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function cameraGlyph(color: string, ring = false): RemixNode {
  return (
    <svg
      width="24"
      height="24"
      viewBox={ring ? "-8 -8 60 60" : "0 0 44 44"}
      aria-hidden="true"
    >
      {ring ? (
        <circle
          cx="22"
          cy="22"
          r="28"
          fill="#facc15"
          fillOpacity="0.35"
          stroke="#facc15"
          strokeWidth="3"
        />
      ) : null}
      <circle cx="22" cy="22" r="20" fill="#ffffff" />
      <circle cx="22" cy="22" r="17" fill={color} />
      <rect x="10" y="15" width="24" height="16" rx="3" fill="#ffffff" />
      <rect x="16" y="12" width="8" height="4" fill="#ffffff" />
      <circle cx="22" cy="23" r="5" fill={color} />
    </svg>
  );
}

export function depotGlyph(): RemixNode {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
      <circle
        cx="10"
        cy="10"
        r="8"
        fill="#60a5fa"
        fillOpacity="0.15"
        stroke="#60a5fa"
        strokeWidth="1.5"
      />
    </svg>
  );
}

export function eventGlyph(color: string): RemixNode {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <circle
        cx="8"
        cy="8"
        r="5.5"
        fill={color}
        stroke="#ffffff"
        strokeWidth="1.5"
      />
    </svg>
  );
}

export interface CurveStroke {
  readonly color: string;
  readonly width: string;
  readonly opacity?: string;
  readonly round?: boolean;
}

export function curveGlyph(...strokes: readonly CurveStroke[]): RemixNode {
  return (
    <svg width="22" height="14" viewBox="0 0 22 14" aria-hidden="true">
      {strokes.map((s) => (
        <path
          d="M1 11 C7 1, 13 13, 21 3"
          fill="none"
          stroke={s.color}
          strokeWidth={s.width}
          strokeOpacity={s.opacity}
          strokeLinecap={s.round === false ? undefined : "round"}
        />
      ))}
    </svg>
  );
}

export function busGlyph(late: boolean): RemixNode {
  return (
    <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
      <circle
        cx="10"
        cy="10"
        r="6"
        fill="#0d9488"
        stroke={late ? BUS_LATE : "#0b1220"}
        strokeWidth={late ? 3 : 1}
      />
    </svg>
  );
}

export function areaGlyph(color: string): RemixNode {
  return (
    <svg width="18" height="14" viewBox="0 0 18 14" aria-hidden="true">
      <rect
        x="1"
        y="1"
        width="16"
        height="12"
        fill={color}
        fillOpacity="0.18"
        stroke={color}
        strokeWidth="1.5"
      />
    </svg>
  );
}

export function keyItem(glyph: RemixNode, label: string): RemixNode {
  return (
    <div mix={[keyItemStyles]}>
      <span mix={[keyGlyphStyles]}>{glyph}</span>
      <span>{label}</span>
    </div>
  );
}

export function keyGrid(items: RemixNode[]): RemixNode {
  return <div mix={[keyGridStyles]}>{items}</div>;
}

export function credit(text: string): RemixNode {
  return <span mix={[creditStyles]}>{text}</span>;
}
