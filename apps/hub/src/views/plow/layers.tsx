import { Checkbox } from "@harrhy/ui/native";
import { checkboxLabelStyles } from "@harrhy/ui/recipes";
import { space } from "@harrhy/ui/spacing";
import { tokens } from "@harrhy/ui/theme";
import { css, type RemixNode } from "remix/component";
import { POWER_BACK, POWER_OUT } from "../../feeds/power.ts";
import { ROAD_EVENT_KINDS, ROAD_LEVELS } from "../../plow/roads.ts";
import {
  PRIORITY_COLORS,
  STREET_AGES,
  STREET_PRIORITIES,
} from "../../feeds/streets.ts";
import { BUS_LATE } from "../../feeds/transit.ts";
import { ALERT_TYPES, PRECIP_KEY, WIND_BANDS } from "../../feeds/weather.ts";
import {
  growStyles,
  mutedStyles,
  PLOW_TYPE_COLORS,
  sectionLabel,
  type PlowPublicSource,
} from "./shell.tsx";

const rowStyles = css({
  display: "flex",
  alignItems: "center",
  gap: space(1),
  minHeight: "1.75rem",
});
const legendListStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: space(0.25),
});
const healthDot = css({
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
const healthKeyStyles = css({
  display: "flex",
  gap: space(1.25),
  marginTop: space(0.5),
  fontSize: "0.75rem",
  color: tokens.muted,
  "& > span": { display: "inline-flex", alignItems: "center", gap: space(0.5) },
});
const flyButtonStyles = css({
  background: "none",
  border: "none",
  color: "inherit",
  cursor: "pointer",
  font: "inherit",
  fontSize: "0.75rem",
  opacity: 0.75,
  textDecoration: "underline",
});

// Legend glyphs drawn to match the map's own canvas icons.
const PLOW_BLUE = PLOW_TYPE_COLORS[0].color;
const MARKER_OUTLINE = "#0b1220";

function arrowGlyph(color: string, faded = false): RemixNode {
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

function cameraGlyph(color: string, ring = false): RemixNode {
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

function depotGlyph(): RemixNode {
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

function eventGlyph(color: string): RemixNode {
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

/** One stroke of the wavy line used for trails, routes and road conditions. */
interface CurveStroke {
  readonly color: string;
  readonly width: string;
  readonly opacity?: string;
  readonly round?: boolean;
}

function curveGlyph(...strokes: readonly CurveStroke[]): RemixNode {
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

function busGlyph(late: boolean): RemixNode {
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

function areaGlyph(color: string): RemixNode {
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

/** One collapsible group of layers; its open state is remembered by the client. */
function layerGroup(
  key: string,
  title: string,
  id: string | null,
  body: RemixNode[],
  open = false,
): RemixNode {
  return (
    <details
      id={id ?? undefined}
      data-layer-group={key}
      data-default-open={open ? "" : undefined}
      open={open ? true : undefined}
      mix={[layerGroupStyles]}
    >
      <summary>
        {title} <small data-layer-count />
      </summary>
      <div>{body}</div>
    </details>
  );
}

/** A small swatch and label, laid out two to a row by `keyGrid`. */
function keyItem(glyph: RemixNode, label: string): RemixNode {
  return (
    <div mix={[keyItemStyles]}>
      <span mix={[keyGlyphStyles]}>{glyph}</span>
      <span>{label}</span>
    </div>
  );
}

function keyGrid(items: RemixNode[]): RemixNode {
  return <div mix={[keyGridStyles]}>{items}</div>;
}

function credit(text: string): RemixNode {
  return <span mix={[creditStyles]}>{text}</span>;
}

const layerGroupStyles = css({
  // Inner groups read as labels, not as the panel's own big sections.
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

const moreLayersStyles = css({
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

const keyGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
  gap: `${space(0.25)} ${space(1)}`,
  fontSize: "0.75rem",
  lineHeight: 1.25,
  "& > [hidden]": { display: "none" },
});

const toggleGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
  gap: `${space(0.25)} ${space(1)}`,
  fontSize: "0.8125rem",
});

const keyItemStyles = css({
  display: "flex",
  alignItems: "center",
  gap: space(0.75),
  minHeight: "1.5rem",
  minWidth: 0,
});

const keyGlyphStyles = css({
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

const creditStyles = css({ fontSize: "0.6875rem", color: tokens.muted });

const precipSwatchStyles = css({
  display: "inline-flex",
  width: "22px",
  height: "12px",
  "& > span": { flex: 1 },
});

const snowKeyStyles = css({
  width: "72px",
  height: "auto",
  "&[hidden]": { display: "none" },
});

const HEALTH_KEY = [
  ["healthy", "Live"],
  ["degraded", "Delayed"],
  ["down", "Down"],
] as const;

export function layersSection(sources: readonly PlowPublicSource[]): RemixNode {
  return (
    <details id="plow-sec-layers">
      <summary>
        Layers <small>{`${sources.length} towns`}</small>
      </summary>
      <div>
        {layerGroup(
          "vehicles",
          "Vehicles",
          null,
          [
            <div mix={[toggleGridStyles]}>
              {PLOW_TYPE_COLORS.map((t) => (
                <label mix={[checkboxLabelStyles, keyItemStyles]}>
                  <Checkbox
                    name="type"
                    value={t.key}
                    checked
                    data-type={t.key}
                  />
                  <span mix={[keyGlyphStyles]}>{arrowGlyph(t.color)}</span>
                  <span>{t.label}</span>
                </label>
              ))}
            </div>,
            keyGrid([
              keyItem(arrowGlyph(PLOW_BLUE, true), "Parked at a depot"),
              keyItem(depotGlyph(), "Depot yard"),
              keyItem(
                curveGlyph({ color: PLOW_BLUE, width: "3", opacity: "0.6" }),
                "Recent trails",
              ),
              keyItem(
                curveGlyph(
                  { color: MARKER_OUTLINE, width: "5", opacity: "0.5" },
                  { color: PLOW_BLUE, width: "3", round: false },
                ),
                "Selected route",
              ),
              keyItem(cameraGlyph("#0ea5e9"), "Road camera"),
              keyItem(cameraGlyph("#ef4444"), "NTV live video"),
              keyItem(
                cameraGlyph("#0ea5e9", true),
                "Plow seen in the past hour",
              ),
            ]),
          ],
          true,
        )}
        {layerGroup(
          "weather",
          "Weather",
          "plow-weather-legend",
          [
            <p id="plow-weather-now" mix={[mutedStyles]} hidden />,
            <label mix={[checkboxLabelStyles, rowStyles]}>
              <Checkbox id="plow-radar-toggle" />
              <span>Radar</span>
            </label>,
            <div id="plow-radar-key" hidden>
              {keyGrid(
                PRECIP_KEY.map((p) =>
                  keyItem(
                    <span mix={[precipSwatchStyles]}>
                      {p.colors.map((c) => (
                        <span style={{ background: c }} />
                      ))}
                    </span>,
                    p.label,
                  ),
                ),
              )}
              <span mix={[creditStyles]}>Paler is light, darker is heavy.</span>
            </div>,
            <label mix={[checkboxLabelStyles, rowStyles]}>
              <Checkbox id="plow-wind-toggle" />
              <span>Wind forecast</span>
            </label>,
            <p id="plow-wind-when" mix={[mutedStyles]} hidden />,
            <div id="plow-wind-key" hidden>
              {keyGrid(
                WIND_BANDS.map((b) =>
                  keyItem(
                    curveGlyph({ color: b.color, width: "2", opacity: "1" }),
                    b.label,
                  ),
                ),
              )}
            </div>,
            <label mix={[checkboxLabelStyles, rowStyles]}>
              <Checkbox id="plow-snow-toggle" />
              <span>Snowfall, next 24 hours</span>
            </label>,
            <p id="plow-snow-when" mix={[mutedStyles]} hidden />,
            <img
              id="plow-snow-key"
              alt="Snowfall colour key, in centimetres"
              hidden
              mix={[snowKeyStyles]}
            />,
            <label mix={[checkboxLabelStyles, rowStyles]}>
              <Checkbox id="plow-alerts-toggle" checked />
              <span>Weather warnings</span>
            </label>,
            <span id="plow-alerts-none" mix={[creditStyles]} hidden>
              No warnings in effect.
            </span>,
            <div mix={[keyGridStyles]}>
              {ALERT_TYPES.map((t) => (
                <div data-alert-type={t.key} hidden>
                  {keyItem(areaGlyph(t.color), t.label)}
                </div>
              ))}
            </div>,
            credit("Environment and Climate Change Canada"),
          ],
          true,
        )}
        {layerGroup(
          "power",
          "Power",
          "plow-power-legend",
          [
            <p id="plow-power-now" mix={[mutedStyles]} />,
            <label mix={[checkboxLabelStyles, rowStyles]}>
              <Checkbox id="plow-power-toggle" checked />
              <span>Power outages</span>
            </label>,
            keyGrid([
              keyItem(areaGlyph(POWER_OUT), "Without power"),
              keyItem(areaGlyph(POWER_BACK), "Back in the past day"),
            ]),
            credit("Newfoundland Power"),
          ],
          true,
        )}
        {layerGroup(
          "roads",
          "Highways",
          "plow-roads-legend",
          [
            <label mix={[checkboxLabelStyles, rowStyles]}>
              <Checkbox id="plow-roads-toggle" checked />
              <span>Road conditions from 511 NL</span>
            </label>,
            keyGrid([
              ...ROAD_LEVELS.map((l) =>
                keyItem(
                  curveGlyph({ color: l.color, width: "4", opacity: "0.75" }),
                  l.label,
                ),
              ),
              ...ROAD_EVENT_KINDS.map((k) =>
                keyItem(eventGlyph(k.color), k.label),
              ),
            ]),
          ],
          true,
        )}
        <div mix={[moreLayersStyles]}>More layers</div>
        {layerGroup("streets", "St. John's streets", "plow-streets-legend", [
          <label mix={[checkboxLabelStyles, rowStyles]}>
            <Checkbox id="plow-streets-toggle" />
            <span>Streets</span>
          </label>,
          <select
            id="plow-streets-colour"
            aria-label="Colour streets by"
            hidden
          >
            <option value="age">Time since a plow passed</option>
            <option value="priority">Clearing priority</option>
          </select>,
          <div id="plow-streets-age-key" hidden>
            {keyGrid(
              STREET_AGES.map((a) =>
                keyItem(
                  curveGlyph({ color: a.color, width: "3", opacity: "0.9" }),
                  a.label,
                ),
              ),
            )}
          </div>,
          <div id="plow-streets-priority-key" hidden>
            {keyGrid(
              STREET_PRIORITIES.map((p, i) =>
                keyItem(
                  curveGlyph({
                    color: PRIORITY_COLORS[i]!,
                    width: "3",
                    opacity: "0.9",
                  }),
                  `${p.label}: ${p.detail.toLowerCase()}`,
                ),
              ),
            )}
          </div>,
          <div id="plow-removal-legend" mix={[legendListStyles]} hidden>
            <label mix={[checkboxLabelStyles, rowStyles]}>
              <Checkbox id="plow-removal-toggle" checked />
              <span>Snow removal: move your car</span>
            </label>
            <p id="plow-removal-when" mix={[mutedStyles]} />
          </div>,
          credit(
            "City of St. John's. Plow passes are worked out from the city's plow GPS.",
          ),
        ])}
        {layerGroup("transit", "Metrobus", "plow-transit-legend", [
          <label mix={[checkboxLabelStyles, rowStyles]}>
            <Checkbox id="plow-transit-toggle" />
            <span>Buses and routes</span>
          </label>,
          <p id="plow-transit-now" hidden mix={[mutedStyles]} />,
          keyGrid([
            keyItem(busGlyph(false), "Bus, route colour"),
            keyItem(busGlyph(true), "5+ minutes late"),
          ]),
          credit("Metrobus Transit"),
        ])}
        {layerGroup("towns", "Towns & feed status", null, [
          <div mix={[legendListStyles]}>
            {sources.map((s) => (
              <label mix={[checkboxLabelStyles, rowStyles]}>
                <Checkbox
                  name="source"
                  value={s.id}
                  checked
                  data-source={s.id}
                />
                <span mix={[growStyles]}>{s.name}</span>
                <span
                  mix={[healthDot]}
                  data-health={s.health}
                  title={`Feed ${s.health}`}
                />
                <button
                  type="button"
                  data-fly={s.id}
                  aria-label={`Go to ${s.name}`}
                  mix={[flyButtonStyles]}
                >
                  Go to
                </button>
              </label>
            ))}
          </div>,
          <div mix={[healthKeyStyles]} aria-label="Feed status key">
            {HEALTH_KEY.map(([health, label]) => (
              <span>
                <span mix={[healthDot]} data-health={health} /> {label}
              </span>
            ))}
          </div>,
        ])}
      </div>
    </details>
  );
}
