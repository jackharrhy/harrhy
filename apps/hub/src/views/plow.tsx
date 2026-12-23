import {
  Badge,
  Button,
  Checkbox,
  Input,
  Notice,
  Panel,
  Stack,
  Textarea,
} from "@harrhy/ui/native";
import { checkboxLabelStyles } from "@harrhy/ui/recipes";
import { space } from "@harrhy/ui/spacing";
import { plowTheme, themeRoot, themeStyles, tokens } from "@harrhy/ui/theme";
import { css, unsafeHTML, type Handle, type RemixNode } from "remix/component";
import type { PlowManageSnapshot } from "../orbs/plow-store.ts";
import type { PlowOutboxMessage } from "../plow/nightmail.ts";
import { ROAD_EVENT_KINDS, ROAD_LEVELS } from "../plow/roads.ts";
import { ALERT_TYPES, PRECIP_KEY, WIND_BANDS } from "../plow/weather.ts";
import { POWER_BACK, POWER_OUT } from "../plow/power.ts";
import { BUS_LATE } from "../plow/transit.ts";
import {
  PRIORITY_COLORS,
  STREET_AGES,
  STREET_PRIORITIES,
} from "../plow/streets.ts";
import { plowRoutes } from "../plow/routes.ts";
import { CodeBlock, type CodeToken } from "@harrhy/ui/code";
import { highlightCode } from "@harrhy/ui/highlight";
import {
  type ApiEndpoint,
  PLOW_API_ENDPOINTS,
  PLOW_API_ERRORS,
  PLOW_API_GROUPS,
  PLOW_API_NOTICE,
  requestSnippets,
  SNIPPET_LANGUAGES,
} from "../plow/api-docs.ts";
import {
  PLOW_CHANGELOG,
  parseChangelog,
  parseInline,
} from "../plow/changelog.ts";

export interface PlowPublicSource {
  readonly id: string;
  readonly name: string;
  readonly center: [number, number];
  readonly zoom: number;
  readonly minCoverageZoom: number;
  readonly homepage: string | null;
  readonly health: string;
  readonly lastSuccessAt: number | null;
  readonly vehicleCount: number;
  readonly depots: readonly {
    name: string;
    lng: number;
    lat: number;
    radiusM: number;
  }[];
}

/** Data colours for vehicle types (shared with the client legend and map layers). */
const PLOW_TYPE_COLORS = [
  { key: "plow", label: "Plow truck", color: "#2563eb" },
  { key: "loader", label: "Loader", color: "#ea580c" },
  { key: "grader", label: "Grader", color: "#16a34a" },
  { key: "other", label: "Other", color: "#6b7280" },
] as const;

const SITE_TITLE = "where the plow";
const SOURCE_URL = "https://github.com/jackharrhy/harrhy/tree/main/apps/hub";
const DESCRIPTION =
  "Real-time and historical snowplow tracker for Newfoundland: St. John's, Mount Pearl, Paradise, CBS, Torbay, Corner Brook, and Provincial routes.";

function bootJson(value: unknown): string {
  return JSON.stringify(value).replaceAll("<", "\\u003c");
}

// ── Shell ───────────────────────────────────────────────────────────────

const bodyStyles = css({
  margin: 0,
  minHeight: "100dvh",
  background: tokens.canvas,
  color: tokens.ink,
  fontFamily: tokens.font.ui,
});

function PlowShell(handle: Handle<{ title: string; children: RemixNode }>) {
  return () => {
    const props = handle.props;
    return (
      <html lang="en">
        <head>
          <meta charSet="utf-8" />
          <meta
            name="viewport"
            content="width=device-width, initial-scale=1, viewport-fit=cover"
          />
          <meta name="theme-color" content="#f2efe9" />
          <meta name="description" content={DESCRIPTION} />
          <meta property="og:title" content={props.title} />
          <meta property="og:description" content={DESCRIPTION} />
          <meta property="og:type" content="website" />
          <link
            rel="icon"
            href="data:image/svg+xml,<svg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 100 100%22><text y=%22.9em%22 font-size=%2290%22>🌨️</text></svg>"
          />
          <title>{props.title}</title>
        </head>
        <body mix={[themeStyles(plowTheme), themeRoot, bodyStyles]}>
          {props.children}
        </body>
      </html>
    );
  };
}

// ── Shared controls ─────────────────────────────────────────────────────

const segmentedStyles = css({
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

/** Segmented-control buttons that set `attr` (a data-* name) to one of `options`. */
function segmentButtons(
  attr: string,
  options: readonly (readonly [value: string, label: string])[],
  selected: string,
): RemixNode[] {
  return options.map(([value, label]) => (
    <button
      type="button"
      {...{ [attr]: value }}
      aria-pressed={value === selected ? "true" : "false"}
    >
      {label}
    </button>
  ));
}

/** Smaller controls for the dense map dock and replay studio. */
const compactStyles = css({
  fontSize: "0.8125rem",
  "--hui-control-height": "1.875rem",
  "--hui-control-padding": `0 ${space(0.75)}`,
  "& [role=group] button": {
    minHeight: "1.875rem",
    padding: `0 ${space(0.5)}`,
    fontSize: "0.8125rem",
  },
});

const sectionLabel = {
  fontSize: "0.7rem",
  letterSpacing: "0.06em",
  textTransform: "uppercase",
  color: tokens.muted,
} as const;

const mutedStyles = css({
  color: tokens.muted,
  fontSize: "0.8125rem",
  margin: 0,
});

const growStyles = css({ flex: 1 });

const searchResultsStyles = css({
  listStyle: "none",
  margin: `${space(0.5)} 0 0`,
  padding: 0,
  border: `1px solid ${tokens.border}`,
  borderRadius: tokens.control.radius,
  "&:empty": { display: "none" },
  "& button": {
    width: "100%",
    textAlign: "left",
    background: "none",
    border: "none",
    color: tokens.ink,
    font: "inherit",
    padding: `${space(0.75)} ${space(1)}`,
    cursor: "pointer",
  },
  "& li + li": { borderTop: `1px solid ${tokens.border}` },
  "& button:hover": { background: tokens.hoverSurface },
});

/** Address search used on the map page and in the replay studio. */
function SearchBox(handle: Handle<{ id: string }>) {
  return () => (
    <form id={`${handle.props.id}-form`} role="search">
      <Input
        id={`${handle.props.id}-input`}
        type="search"
        placeholder="Search your street…"
        aria-label="Search an address"
        enterKeyHint="search"
        autocomplete="off"
      />
      <ul
        id={`${handle.props.id}-results`}
        mix={[searchResultsStyles]}
        aria-live="polite"
      />
    </form>
  );
}

// ── Map page ────────────────────────────────────────────────────────────

const mapFrameStyles = css({ position: "fixed", inset: 0 });
const mapStyles = css({ width: "100%", height: "100%" });

const floatStyles = css({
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

const panelStyles = css({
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

// ── Layers legend ───────────────────────────────────────────────────────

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

const HEALTH_KEY = [
  ["healthy", "Live"],
  ["degraded", "Delayed"],
  ["down", "Down"],
] as const;

function layersSection(sources: readonly PlowPublicSource[]): RemixNode {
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

// ── Street alerts ───────────────────────────────────────────────────────

/** Bots fill every field; people never see this one. */
const honeypotStyles = css({ position: "absolute", left: "-9999px" });

function alertsSection(signup: string | null): RemixNode {
  return (
    <details id="plow-sec-alerts" open={signup ? true : undefined}>
      <summary>Street alerts</summary>
      <div>
        {signup === "check_email" ? (
          <Notice tone="success">Check your email to confirm.</Notice>
        ) : null}
        <form method="post" action={plowRoutes.signup.href()}>
          <Stack>
            <p mix={[mutedStyles]}>
              Plow alerts for your street are coming. Leave your email and we'll
              let you know.
            </p>
            <Input
              name="email"
              type="email"
              autocomplete="email"
              placeholder="you@example.com"
              required
              aria-label="Email"
            />
            <Input
              name="name"
              autocomplete="name"
              placeholder="Name (optional)"
              aria-label="Name"
            />
            <Textarea
              name="note"
              rows={2}
              maxLength={1000}
              placeholder="Anything you'd like to share? (optional)"
              aria-label="Note"
            />
            <input
              name="website"
              tabIndex={-1}
              autocomplete="off"
              aria-hidden="true"
              mix={[honeypotStyles]}
            />
            <label mix={[checkboxLabelStyles]}>
              <Checkbox name="wants_projects" />
              <span>Also tell me about Jack's other projects</span>
            </label>
            <label mix={[checkboxLabelStyles]}>
              <Checkbox name="wants_siliconharbour" />
              <span>Silicon Harbour tech news</span>
            </label>
            <Button type="submit" variant="primary">
              Email me
            </Button>
          </Stack>
        </form>
      </div>
    </details>
  );
}

// ── Replay & more ───────────────────────────────────────────────────────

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

const stormLineStyles = css({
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

const stormStyles = css({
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

const linkListStyles = css({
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

const mcpStyles = css({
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

const kofiStyles = css({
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

function moreSection(sources: readonly PlowPublicSource[]): RemixNode {
  return (
    <details id="plow-sec-more">
      <summary>Replay &amp; more</summary>
      <div>
        <nav mix={[linkListStyles]} aria-label="More">
          <a class="plow-replay-link" href={plowRoutes.replay.href()}>
            Make a replay video
          </a>
          <button type="button" id="plow-open-changelog">
            What's new
          </button>
          <a href={plowRoutes.apiIndex.href()}>Public API</a>
          <a href={SOURCE_URL}>Source code</a>
        </nav>
        <h2>MCP server</h2>
        <div mix={[mcpStyles]}>
          <Input
            id="plow-mcp-url"
            readOnly
            value={plowRoutes.mcp.href()}
            aria-label="MCP server URL"
          />
          <Button id="plow-mcp-copy" type="button" variant="secondary">
            Copy
          </Button>
        </div>
        <h2>About</h2>
        <p mix={[mutedStyles]}>
          Built by <a href="https://jackharrhy.dev">Jack Harrhy</a>. Vehicle
          positions come from {sources.map((s) => s.name).join(", ")}. Highway
          cameras © Government of Newfoundland and Labrador; webcams by NTV.
          Address search by Nominatim, map data © OpenStreetMap contributors.
        </p>
      </div>
    </details>
  );
}

// ── Bottom dock ─────────────────────────────────────────────────────────

const dockStyles = css({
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

const dockToggleStyles = css({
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

const rangeStyles = css({
  "& input": { flex: 1, minWidth: 0, fontSize: "0.75rem" },
  "& > span": { color: tokens.muted, fontSize: "0.75rem" },
});

function mapDock(): RemixNode {
  return (
    <section
      id="plow-dock"
      mix={[floatStyles, compactStyles, dockStyles]}
      aria-label="Map mode"
    >
      <div data-row>
        <span mix={[mutedStyles]}>Show</span>
        <div
          role="group"
          aria-label="Map mode"
          mix={[segmentedStyles, growStyles]}
        >
          <button type="button" id="plow-mode-live" aria-pressed="true">
            Plows now
          </button>
          <button type="button" id="plow-mode-coverage" aria-pressed="false">
            Where they've been
          </button>
        </div>
        <button
          type="button"
          id="plow-dock-toggle"
          mix={[dockToggleStyles]}
          aria-controls="plow-coverage"
          aria-expanded="true"
          aria-label="Hide time controls"
          title="Hide time controls"
          hidden
        />
      </div>
      <div id="plow-coverage" hidden>
        <div data-row>
          <div
            role="group"
            aria-label="Coverage window"
            mix={[segmentedStyles, growStyles]}
            id="plow-hours"
          >
            {segmentButtons(
              "data-hours",
              [
                ["6", "6h"],
                ["12", "12h"],
                ["24", "24h"],
                ["48", "48h"],
                ["custom", "Custom"],
              ],
              "24",
            )}
          </div>
          <div
            role="group"
            aria-label="Coverage style"
            mix={[segmentedStyles]}
            id="plow-style"
          >
            {segmentButtons(
              "data-style",
              [
                ["lines", "Lines"],
                ["heatmap", "Heat"],
              ],
              "lines",
            )}
          </div>
        </div>
        <div id="plow-range" data-row mix={[rangeStyles]} hidden>
          <Input id="plow-range-from" type="datetime-local" aria-label="From" />
          <span aria-hidden="true">to</span>
          <Input id="plow-range-to" type="datetime-local" aria-label="To" />
        </div>
        <div data-row>
          <Button id="plow-play" type="button" variant="secondary">
            Play
          </Button>
          <input
            id="plow-time"
            type="range"
            min="0"
            max="1000"
            value="1000"
            aria-label="Show coverage up to this time"
          />
          <select id="plow-speed" aria-label="Playback speed">
            <option value="30000">Slow</option>
            <option value="15000" selected>
              Normal
            </option>
            <option value="6000">Fast</option>
          </select>
        </div>
        <div data-row data-footer>
          <span id="plow-time-label" mix={[growStyles]}>
            Whole window
          </span>
          <span id="plow-coverage-status" />
          <a class="plow-replay-link" href={plowRoutes.replay.href()}>
            Make video
          </a>
        </div>
      </div>
    </section>
  );
}

// ── Changelog dialog ────────────────────────────────────────────────────

const changelogStyles = css({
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

function formatChangelogDate(day: string): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString("en-CA", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
}

function changelogDialog(): RemixNode {
  return (
    <dialog
      id="plow-changelog"
      mix={[changelogStyles]}
      aria-labelledby="plow-changelog-title"
    >
      <header>
        <h2 id="plow-changelog-title">What's new</h2>
        <form method="dialog">
          <Button type="submit" variant="secondary">
            Close
          </Button>
        </form>
      </header>
      {parseChangelog(PLOW_CHANGELOG).map((e) => (
        <article>
          <time dateTime={e.date}>{formatChangelogDate(e.date)}</time>
          <h3>{e.title}</h3>
          {e.paragraphs.map((p) => (
            <p>
              {parseInline(p).map((part) =>
                "strong" in part ? (
                  <strong>{part.strong}</strong>
                ) : "link" in part ? (
                  <a href={part.href}>{part.link}</a>
                ) : (
                  part.text
                ),
              )}
            </p>
          ))}
        </article>
      ))}
    </dialog>
  );
}

export function renderPlowMapPage(props: {
  sources: readonly PlowPublicSource[];
  live: unknown;
  signup: string | null;
}): RemixNode {
  const boot = bootJson({
    sources: props.sources,
    live: props.live,
    types: PLOW_TYPE_COLORS,
  });
  return (
    <PlowShell title={`${SITE_TITLE} · Newfoundland snowplow tracker`}>
      <div mix={[mapFrameStyles]}>
        <div
          id="plow-map"
          mix={[mapStyles]}
          aria-label="Map of snowplow positions"
        />
      </div>

      <section
        id="plow-panel"
        data-collapsed="true"
        mix={[floatStyles, panelStyles]}
        aria-label="Where the Plow"
      >
        <header>
          <div mix={[growStyles]}>
            <h1>Where the Plow</h1>
            <p id="plow-status" mix={[mutedStyles]} aria-live="polite">
              Loading vehicles…
            </p>
            <button
              id="plow-storm-line"
              type="button"
              hidden
              mix={[stormLineStyles]}
              aria-controls="plow-sec-storm"
            />
          </div>
          <Button
            id="plow-menu-toggle"
            type="button"
            variant="secondary"
            data-menu-toggle
            aria-expanded="false"
            aria-controls="plow-panel-body"
          >
            Menu
          </Button>
        </header>
        <div data-search>
          <SearchBox id="plow-search" />
        </div>
        <div id="plow-panel-body" data-panel-body>
          <details id="plow-sec-storm" hidden mix={[stormStyles]}>
            <summary>Storm today</summary>
            <div id="plow-storm-body" />
          </details>
          {layersSection(props.sources)}
          {alertsSection(props.signup)}
          {moreSection(props.sources)}
          <a href="https://ko-fi.com/N4N0OLPJS" mix={[kofiStyles]}>
            <img
              src="https://storage.ko-fi.com/cdn/cup-border.png"
              alt=""
              width="22"
              height="15"
            />
            Support me on Ko-fi
          </a>
        </div>
      </section>

      {mapDock()}
      {changelogDialog()}

      <script
        type="application/json"
        id="plow-boot"
        innerHTML={unsafeHTML(boot)}
      />
      <script type="module" src="/assets/plow-client.js" />
    </PlowShell>
  );
}

// ── Simple pages ────────────────────────────────────────────────────────

const pageStyles = css({
  width: "min(36rem, 100%)",
  margin: "0 auto",
  padding: `${space(6)} ${space(2)}`,
  boxSizing: "border-box",
  "& h1": { fontSize: "1.5rem", margin: `0 0 ${space(1.5)}` },
  "& a": { color: tokens.accent },
});

export function renderPlowMessagePage(props: {
  title: string;
  body: string;
}): RemixNode {
  return (
    <PlowShell title={`${props.title} · ${SITE_TITLE}`}>
      <main mix={[pageStyles]}>
        <Panel>
          <h1>{props.title}</h1>
          <p>{props.body}</p>
          <p>
            <a href={plowRoutes.home.href()}>Back to the map</a>
          </p>
        </Panel>
      </main>
    </PlowShell>
  );
}

/** A real button (not a bare GET link) so email scanners can't unsubscribe people. */
export function renderPlowUnsubscribePage(props: { token: string }): RemixNode {
  return (
    <PlowShell title={`Unsubscribe · ${SITE_TITLE}`}>
      <main mix={[pageStyles]}>
        <Panel>
          <h1>Unsubscribe</h1>
          <p>Stop all email from Where the Plow?</p>
          <form method="post" action={plowRoutes.unsubscribeAction.href()}>
            <input type="hidden" name="token" value={props.token} />
            <Button type="submit" variant="danger">
              Unsubscribe
            </Button>
          </form>
        </Panel>
      </main>
    </PlowShell>
  );
}

// ── Manage workbench ────────────────────────────────────────────────────

const manageStyles = css({
  width: "min(64rem, 100%)",
  margin: "0 auto",
  padding: `${space(3)} ${space(2)} ${space(6)}`,
  boxSizing: "border-box",
  display: "grid",
  gap: space(2),
  "& h1": { margin: 0, fontSize: "1.375rem" },
  "& h2": { margin: `0 0 ${space(1)}`, fontSize: "1rem" },
  "& table": {
    width: "100%",
    borderCollapse: "collapse",
    fontSize: "0.8125rem",
  },
  "& th, & td": {
    textAlign: "left",
    padding: `${space(0.5)} ${space(0.75)}`,
    borderBottom: `1px solid ${tokens.border}`,
    verticalAlign: "top",
  },
  "& th": { color: tokens.muted, fontWeight: 600 },
  "& a": { color: tokens.accent },
});

const manageHeaderStyles = css({
  display: "flex",
  alignItems: "baseline",
  gap: "1rem",
  flexWrap: "wrap",
  "& a": { marginLeft: "auto" },
});
const faintStyles = css({ opacity: 0.7 });
const dimStyles = css({ opacity: 0.8 });
const flushStyles = css({ margin: 0 });
const gapAboveStyles = css({ marginTop: "1rem" });
const smallGapAboveStyles = css({ marginTop: "0.75rem" });
const preWrapStyles = css({ whiteSpace: "pre-wrap" });
const draftBodyStyles = css({
  whiteSpace: "pre-wrap",
  margin: 0,
  opacity: 0.85,
});

function formatTime(ms: number | null | undefined): string {
  return ms ? new Date(ms).toISOString().replace("T", " ").slice(0, 16) : "—";
}

export function renderPlowManagePage(props: {
  actor: string;
  snapshot: PlowManageSnapshot;
  sources: readonly PlowPublicSource[];
  outbox: readonly PlowOutboxMessage[] | null;
  notice: string | null;
  error: string | null;
}): RemixNode {
  const { snapshot } = props;
  const caps = snapshot.capabilities;
  const counts = { pending: 0, confirmed: 0, unsubscribed: 0 } as Record<
    string,
    number
  >;
  for (const s of snapshot.subscribers)
    counts[s.subscriber_state] = (counts[s.subscriber_state] ?? 0) + 1;
  const drafts = snapshot.campaigns.filter((c) => c.campaign_state === "draft");

  return (
    <PlowShell title={`Manage · ${SITE_TITLE}`}>
      <main mix={[manageStyles]}>
        <header mix={[manageHeaderStyles]}>
          <h1>Where the Plow</h1>
          <span mix={[faintStyles]}>Signed in as {props.actor}</span>
          <a href={plowRoutes.home.href()}>Map</a>
        </header>
        {props.notice ? <Notice tone="success">{props.notice}</Notice> : null}
        {props.error ? <Notice tone="danger">{props.error}</Notice> : null}

        <Panel>
          <h2>Feeds</h2>
          <table>
            <thead>
              <tr>
                <th>Source</th>
                <th>Health</th>
                <th>Vehicles (last poll)</th>
                <th>Last success (UTC)</th>
              </tr>
            </thead>
            <tbody>
              {props.sources.map((s) => (
                <tr>
                  <td>{s.name}</td>
                  <td>
                    <Badge>{s.health}</Badge>
                  </td>
                  <td>{String(s.vehicleCount)}</td>
                  <td>{formatTime(s.lastSuccessAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>

        {caps.sendCampaigns ? (
          <Panel>
            <h2>Campaigns</h2>
            <p mix={[dimStyles]}>
              Sent through Nightmail to the {String(counts.confirmed ?? 0)}{" "}
              confirmed subscribers.
            </p>
            <form method="post" action={plowRoutes.manageAction.href()}>
              <input type="hidden" name="intent" value="draft" />
              <Stack>
                <Input
                  name="subject"
                  required
                  placeholder="Subject"
                  aria-label="Subject"
                />
                <Textarea
                  name="body"
                  required
                  rows={6}
                  placeholder="Plain text. Blank lines become paragraphs."
                  aria-label="Body"
                />
                <Button type="submit" variant="secondary">
                  Save draft
                </Button>
              </Stack>
            </form>
            {drafts.map((c) => (
              <form
                method="post"
                action={plowRoutes.manageAction.href()}
                mix={[gapAboveStyles]}
              >
                <input type="hidden" name="intent" value="send" />
                <input type="hidden" name="campaign_id" value={c.campaign_id} />
                <Stack>
                  <strong>{c.campaign_subject}</strong>
                  <pre mix={[draftBodyStyles]}>{c.campaign_body}</pre>
                  <Input
                    name="consent_source"
                    value="Double opt-in signup on plow.harrhy.xyz (formerly plow.jackharrhy.dev), plus people who signed up on the 2026 where-the-plow form"
                    aria-label="Consent source"
                  />
                  <label mix={[checkboxLabelStyles]}>
                    <Checkbox name="confirm_send" />
                    <span>
                      Everyone on this list agreed to this mail. Send it now.
                    </span>
                  </label>
                  <Button type="submit" variant="primary">
                    Send campaign
                  </Button>
                </Stack>
              </form>
            ))}
            <table mix={[gapAboveStyles]}>
              <thead>
                <tr>
                  <th>Subject</th>
                  <th>State</th>
                  <th>Recipients</th>
                  <th>Sent (UTC)</th>
                </tr>
              </thead>
              <tbody>
                {snapshot.campaigns.map((c) => (
                  <tr>
                    <td>{c.campaign_subject}</td>
                    <td>
                      <Badge>{c.campaign_state}</Badge>
                      {c.last_error ? (
                        <div mix={[dimStyles]}>{c.last_error}</div>
                      ) : null}
                    </td>
                    <td>
                      {c.recipient_count === null
                        ? "—"
                        : String(c.recipient_count)}
                    </td>
                    <td>{formatTime(c.sent_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>
        ) : null}

        {caps.manageSubscribers ? (
          <Panel>
            <h2>
              Subscribers ({String(counts.confirmed ?? 0)} confirmed ·{" "}
              {String(counts.pending ?? 0)} pending ·{" "}
              {String(counts.unsubscribed ?? 0)} unsubscribed)
            </h2>
            <details>
              <summary>Import the legacy where-the-plow signup list</summary>
              <form
                method="post"
                action={plowRoutes.manageAction.href()}
                mix={[smallGapAboveStyles]}
              >
                <input type="hidden" name="intent" value="import" />
                <Stack>
                  <p mix={[dimStyles, flushStyles]}>
                    Paste <code>data/signups.csv</code> from{" "}
                    <code>uv run python cli.py signups</code> in where-the-plow
                    (or any CSV with an <code>email</code> column, or a JSON
                    array). Anyone who already unsubscribed is skipped.
                  </p>
                  <Input
                    name="source"
                    required
                    value="Signed up on the where-the-plow welcome form to hear about plow alerts (2026)"
                    aria-label="Where consent came from"
                  />
                  <Textarea
                    name="list"
                    rows={6}
                    required
                    aria-label="Signup list"
                  />
                  <Button type="submit" variant="secondary">
                    Import
                  </Button>
                </Stack>
              </form>
            </details>
            <table mix={[gapAboveStyles]}>
              <thead>
                <tr>
                  <th>Email</th>
                  <th>State</th>
                  <th>Interests</th>
                  <th>Joined (UTC)</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {snapshot.subscribers.map((s) => (
                  <tr>
                    <td>
                      {s.email}
                      {s.display_name ? (
                        <div mix={[faintStyles]}>{s.display_name}</div>
                      ) : null}
                    </td>
                    <td>
                      <Badge>{s.subscriber_state}</Badge>
                    </td>
                    <td>
                      {[
                        s.wants_plow_alerts ? "alerts" : null,
                        s.wants_projects ? "projects" : null,
                        s.wants_siliconharbour ? "siliconharbour" : null,
                      ]
                        .filter(Boolean)
                        .join(", ")}
                    </td>
                    <td>{formatTime(s.created_at)}</td>
                    <td>
                      <form
                        method="post"
                        action={plowRoutes.manageAction.href()}
                      >
                        <input
                          type="hidden"
                          name="intent"
                          value="delete_subscriber"
                        />
                        <input
                          type="hidden"
                          name="subscriber_id"
                          value={s.subscriber_id}
                        />
                        <Button type="submit" variant="quiet">
                          Delete
                        </Button>
                      </form>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>
        ) : null}

        {caps.isSuperadmin ? (
          <Panel>
            <h2>Access</h2>
            <table>
              <tbody>
                {snapshot.access.map((t) => (
                  <tr>
                    <td>{t.subject_id}</td>
                    <td>{t.relation}</td>
                    <td>
                      {t.relation === "manage_subscribers" ||
                      t.relation === "send_campaigns" ? (
                        <form
                          method="post"
                          action={plowRoutes.manageAction.href()}
                        >
                          <input type="hidden" name="intent" value="revoke" />
                          <input
                            type="hidden"
                            name="did"
                            value={t.subject_id}
                          />
                          <input
                            type="hidden"
                            name="relation"
                            value={t.relation}
                          />
                          <Button type="submit" variant="quiet">
                            Revoke
                          </Button>
                        </form>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <form
              method="post"
              action={plowRoutes.manageAction.href()}
              mix={[smallGapAboveStyles]}
            >
              <input type="hidden" name="intent" value="grant" />
              <Stack>
                <Input
                  name="did"
                  required
                  placeholder="did:plc:…"
                  aria-label="DID"
                />
                <select name="relation" aria-label="Role">
                  <option value="manage_subscribers">Manage subscribers</option>
                  <option value="send_campaigns">Send campaigns</option>
                </select>
                <Button type="submit" variant="secondary">
                  Grant
                </Button>
              </Stack>
            </form>
          </Panel>
        ) : null}

        {props.outbox ? (
          <Panel>
            <h2>Dev outbox (Nightmail not configured)</h2>
            {props.outbox.length === 0 ? (
              <p mix={[faintStyles]}>Nothing sent yet.</p>
            ) : null}
            {[...props.outbox]
              .toReversed()
              .slice(0, 20)
              .map((m) => (
                <details>
                  <summary>
                    {m.kind} {m.to ?? ""} {m.subject ?? ""} · {formatTime(m.at)}
                  </summary>
                  <pre mix={[preWrapStyles]}>{m.body}</pre>
                </details>
              ))}
          </Panel>
        ) : null}

        <Panel>
          <h2>Audit log</h2>
          <table>
            <tbody>
              {snapshot.audit.map((a) => (
                <tr>
                  <td>{formatTime(a.created_at)}</td>
                  <td>{a.action}</td>
                  <td>{a.actor_did}</td>
                  <td>{a.entity_kind}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      </main>
    </PlowShell>
  );
}

// ── API docs ────────────────────────────────────────────────────────────

const highlighted = new Map<string, readonly CodeToken[]>();
/** Highlighting is pure and the docs are static, so each snippet is done once. */
function tokensFor(source: string, language: string): readonly CodeToken[] {
  const key = `${language}\u0000${source}`;
  let cached = highlighted.get(key);
  if (!cached) {
    cached = highlightCode(source, { language });
    highlighted.set(key, cached);
  }
  return cached;
}

const docsRootStyles = css({
  minHeight: "100dvh",
  background: tokens.surface,
  color: tokens.ink,
  fontSize: "0.9375rem",
  lineHeight: 1.6,
  "& a": { color: tokens.accent },
  "& code": { fontFamily: tokens.font.mono, fontSize: "0.875em" },
  // One language picker drives every example on the page (no JS needed).
  ...Object.fromEntries(
    SNIPPET_LANGUAGES.map((l) => [
      `&:has(#lang-${l.id}:checked) [data-lang]:not([data-lang='${l.id}'])`,
      { display: "none" },
    ]),
  ),
});

const docsTopStyles = css({
  position: "sticky",
  top: 0,
  zIndex: 5,
  display: "flex",
  alignItems: "center",
  gap: space(2),
  height: "3.25rem",
  padding: `0 ${space(2)}`,
  background: tokens.surface,
  borderBottom: `1px solid ${tokens.border}`,
  "& strong": { fontSize: "0.9375rem", whiteSpace: "nowrap" },
  "& [data-spacer]": { flex: 1 },
  "& > a": { fontSize: "0.875rem" },
  "@media (max-width: 720px)": {
    gap: space(1),
    padding: `0 ${space(1.5)}`,
    "& [data-base]": { display: "none" },
  },
});

const langPickerStyles = css({
  display: "flex",
  border: `1px solid ${tokens.control.border}`,
  "& input": { position: "absolute", opacity: 0, pointerEvents: "none" },
  "& label": {
    padding: `${space(0.375)} ${space(1)}`,
    fontSize: "0.8125rem",
    color: tokens.muted,
    cursor: "pointer",
  },
  "& input:checked + label": {
    background: tokens.selectedSurface,
    color: tokens.selectedInk,
    fontWeight: 600,
  },
  "& input:focus-visible + label": {
    outline: `2px solid ${tokens.focus}`,
    outlineOffset: "-2px",
  },
});

const docsLayoutStyles = css({
  display: "grid",
  gridTemplateColumns: "15rem minmax(0, 1fr)",
  "@media (max-width: 960px)": { gridTemplateColumns: "minmax(0, 1fr)" },
});

const docsNavStyles = css({
  position: "sticky",
  top: "3.25rem",
  alignSelf: "start",
  maxHeight: "calc(100dvh - 3.25rem)",
  overflowY: "auto",
  padding: `${space(2)} ${space(1.5)}`,
  borderRight: `1px solid ${tokens.border}`,
  fontSize: "0.875rem",
  "& p": {
    margin: `${space(1.5)} 0 ${space(0.5)}`,
    fontSize: "0.6875rem",
    fontWeight: 600,
    letterSpacing: "0.06em",
    textTransform: "uppercase",
    color: tokens.muted,
  },
  "& p:first-child": { marginTop: 0 },
  "& ul": { listStyle: "none", margin: 0, padding: 0 },
  "& a": {
    display: "flex",
    alignItems: "center",
    gap: space(0.75),
    padding: `${space(0.25)} 0`,
    color: tokens.ink,
    textDecoration: "none",
  },
  "& a:hover": { color: tokens.accent },
  "@media (max-width: 960px)": { display: "none" },
});

const docsMainStyles = css({
  minWidth: 0,
  "& > section": {
    padding: space(3),
    borderBottom: `1px solid ${tokens.border}`,
    scrollMarginTop: "3.25rem",
  },
  "& h1": { margin: `0 0 ${space(1)}`, fontSize: "1.75rem", lineHeight: 1.2 },
  "& h2": { margin: `0 0 ${space(1)}`, fontSize: "1.25rem" },
  "& h3": {
    margin: `${space(2)} 0 ${space(0.75)}`,
    fontSize: "0.75rem",
    letterSpacing: "0.06em",
    textTransform: "uppercase",
    color: tokens.muted,
  },
  "& p": { margin: `0 0 ${space(1)}`, maxWidth: "42rem" },
  "& pre": { background: "#f6f8fa", maxHeight: "24rem" },
  "& figure + figure, & [data-lang] + figure, & figure + [data-lang]": {
    marginTop: space(1.5),
  },
  "@media (max-width: 720px)": {
    "& > section": { padding: `${space(2)} ${space(1.5)}` },
  },
});

/** Description on the left, request and response on the right, like most API references. */
const endpointGridStyles = css({
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)",
  gap: space(3),
  alignItems: "start",
  "@media (max-width: 1200px)": { gridTemplateColumns: "minmax(0, 1fr)" },
});

const endpointLineStyles = css({
  display: "flex",
  alignItems: "center",
  gap: space(1),
  flexWrap: "wrap",
  margin: `0 0 ${space(1.5)}`,
  padding: `${space(0.75)} ${space(1)}`,
  background: "#f6f8fa",
  border: `1px solid ${tokens.border}`,
  "& code": { fontSize: "0.875rem" },
});

const methodStyles = css({
  fontFamily: tokens.font.mono,
  fontSize: "0.6875rem",
  fontWeight: 700,
  letterSpacing: "0.04em",
  minWidth: "2.5rem",
  textAlign: "center",
  padding: `${space(0.125)} ${space(0.5)}`,
  color: "#ffffff",
  background: "#1d4ed8",
  "&[data-method='POST']": { background: "#15803d" },
  "&[data-method='WS']": { background: "#7c3aed" },
});

const paramTableStyles = css({
  width: "100%",
  borderCollapse: "collapse",
  fontSize: "0.875rem",
  "& th": {
    textAlign: "left",
    fontWeight: 600,
    color: tokens.muted,
    fontSize: "0.75rem",
    padding: `${space(0.5)} ${space(1)} ${space(0.5)} 0`,
    borderBottom: `1px solid ${tokens.border}`,
  },
  "& td": {
    verticalAlign: "top",
    padding: `${space(0.75)} ${space(1)} ${space(0.75)} 0`,
    borderBottom: `1px solid ${tokens.border}`,
  },
  "& td:first-child": { whiteSpace: "nowrap" },
  "& td:first-child code": { fontWeight: 600 },
  "& [data-type]": {
    color: tokens.muted,
    fontFamily: tokens.font.mono,
    fontSize: "0.8125rem",
  },
  "& [data-required]": {
    color: "#b91c1c",
    fontSize: "0.75rem",
    marginLeft: space(0.5),
  },
});

const noteStyles = css({
  margin: `${space(1.5)} 0 0`,
  padding: `${space(1)} ${space(1.25)}`,
  borderLeft: "3px solid #d4a514",
  background: "#fef9e7",
  fontSize: "0.875rem",
  maxWidth: "42rem",
});

/** A CodeBlock highlighted as `highlight` (an @harrhy/ui/highlight language). */
function HighlightedCode(
  handle: Handle<{
    label: string;
    language: string;
    source: string;
    highlight: string;
  }>,
) {
  return () => {
    const p = handle.props;
    return (
      <CodeBlock
        label={p.label}
        language={p.language}
        source={p.source}
        tokens={tokensFor(p.source, p.highlight)}
      />
    );
  };
}

function Method(handle: Handle<{ method: string }>) {
  return () => (
    <span mix={[methodStyles]} data-method={handle.props.method}>
      {handle.props.method}
    </span>
  );
}

function EndpointSection(
  handle: Handle<{ endpoint: ApiEndpoint; origin: string }>,
) {
  return () => {
    const e = handle.props.endpoint;
    const snippets = requestSnippets(e, handle.props.origin);
    const response =
      e.response === undefined ? null : JSON.stringify(e.response, null, 2);
    return (
      <section id={e.id} aria-labelledby={`${e.id}-title`}>
        <div mix={[endpointGridStyles]}>
          <div>
            <h2 id={`${e.id}-title`}>{e.title}</h2>
            <div mix={[endpointLineStyles]}>
              <Method method={e.method} />
              <code>{e.path}</code>
            </div>
            <p>{e.summary}</p>
            {e.params?.length ? (
              <>
                <h3>Parameters</h3>
                <table mix={[paramTableStyles]}>
                  <thead>
                    <tr>
                      <th scope="col">Name</th>
                      <th scope="col">Description</th>
                    </tr>
                  </thead>
                  <tbody>
                    {e.params.map((p) => (
                      <tr>
                        <td>
                          <code>{p.name}</code>
                          {p.required ? (
                            <span data-required>required</span>
                          ) : null}
                          <div data-type>{p.type}</div>
                        </td>
                        <td>{p.description}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            ) : null}
            <h3>Returns</h3>
            <p>{e.returns}</p>
          </div>
          <div>
            {snippets
              ? SNIPPET_LANGUAGES.map((l) => (
                  <div data-lang={l.id}>
                    <HighlightedCode
                      label="Request"
                      language={l.label}
                      source={snippets[l.id]}
                      highlight={l.highlight}
                    />
                  </div>
                ))
              : null}
            {response ? (
              <HighlightedCode
                label="Response"
                language={e.method === "POST" ? "200 · event data" : "200"}
                source={response}
                highlight="json"
              />
            ) : null}
          </div>
        </div>
      </section>
    );
  };
}

export function renderPlowApiPage(props: { origin: string }): RemixNode {
  const mcpConfig = JSON.stringify(
    {
      mcpServers: {
        "where-the-plow": {
          url: new URL(plowRoutes.mcp.href(), props.origin).href,
        },
      },
    },
    null,
    2,
  );
  const errorSample = JSON.stringify(
    { error: "hours must be between 1 and 168" },
    null,
    2,
  );
  return (
    <PlowShell title={`API reference · ${SITE_TITLE}`}>
      <div mix={[docsRootStyles]}>
        <header mix={[docsTopStyles]}>
          <strong>Where the Plow API</strong>
          <code data-base>{props.origin}</code>
          <span data-spacer />
          <div
            mix={[langPickerStyles]}
            role="radiogroup"
            aria-label="Example language"
          >
            {SNIPPET_LANGUAGES.map((l, i) => (
              <>
                <input
                  type="radio"
                  name="lang"
                  id={`lang-${l.id}`}
                  value={l.id}
                  checked={i === 0}
                />
                <label for={`lang-${l.id}`}>{l.label}</label>
              </>
            ))}
          </div>
          <a href={plowRoutes.home.href()}>Map</a>
        </header>

        <div mix={[docsLayoutStyles]}>
          <nav mix={[docsNavStyles]} aria-label="API reference">
            <p>Overview</p>
            <ul>
              <li>
                <a href="#introduction">Introduction</a>
              </li>
              <li>
                <a href="#errors">Errors</a>
              </li>
            </ul>
            {PLOW_API_GROUPS.map((g) => (
              <>
                <p>{g.title}</p>
                <ul>
                  {g.endpoints.map((e) => (
                    <li>
                      <a href={`#${e.id}`}>
                        <Method method={e.method} />
                        {e.title}
                      </a>
                    </li>
                  ))}
                </ul>
              </>
            ))}
          </nav>

          <main mix={[docsMainStyles]}>
            <section id="introduction">
              <div mix={[endpointGridStyles]}>
                <div>
                  <h1>API reference</h1>
                  <p>
                    Live and historical positions of snowplows and other winter
                    maintenance vehicles across Newfoundland, plus highway
                    cameras and address search. Responses are JSON or GeoJSON
                    over HTTPS. There's no key or sign-up, and CORS is open, so
                    you can call it from a browser.
                  </p>
                  <p>
                    Times are epoch milliseconds and coordinates are [longitude,
                    latitude]. Responses are cached at the edge; please cache on
                    your side too and poll no faster than every few seconds.
                  </p>
                  <p mix={[noteStyles]} role="note">
                    <strong>No API contract.</strong> {PLOW_API_NOTICE}
                  </p>
                  <p mix={[gapAboveStyles]}>
                    Also: <a href={plowRoutes.llmsTxt.href()}>llms.txt</a> ·{" "}
                    <a href={SOURCE_URL}>Source</a>
                  </p>
                </div>
                <div>
                  <CodeBlock
                    label="Base URL"
                    source={props.origin}
                    tokens={[{ text: props.origin }]}
                  />
                  <HighlightedCode
                    label="MCP client config"
                    language="JSON"
                    source={mcpConfig}
                    highlight="json"
                  />
                </div>
              </div>
            </section>

            <section id="errors">
              <div mix={[endpointGridStyles]}>
                <div>
                  <h2>Errors</h2>
                  <p>
                    Failures use ordinary HTTP status codes with a JSON body
                    holding a readable message.
                  </p>
                  <table mix={[paramTableStyles]}>
                    <thead>
                      <tr>
                        <th scope="col">Status</th>
                        <th scope="col">Meaning</th>
                      </tr>
                    </thead>
                    <tbody>
                      {PLOW_API_ERRORS.map((err) => (
                        <tr>
                          <td>
                            <code>{String(err.status)}</code>
                          </td>
                          <td>{err.meaning}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div>
                  <HighlightedCode
                    label="Error"
                    language="400"
                    source={errorSample}
                    highlight="json"
                  />
                </div>
              </div>
            </section>

            {PLOW_API_ENDPOINTS.map((e) => (
              <EndpointSection endpoint={e} origin={props.origin} />
            ))}
          </main>
        </div>
      </div>
    </PlowShell>
  );
}

// ── Replay studio ───────────────────────────────────────────────────────

const studioStyles = css({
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

const stageStyles = css({
  display: "flex",
  flexDirection: "column",
  minHeight: 0,
  background: "#e4e2dc",
});

const stageBodyStyles = css({
  flex: 1,
  minHeight: 0,
  display: "grid",
  placeItems: "center",
  padding: space(1.5),
  "@media (max-width: 860px)": { padding: space(1) },
});

const frameStyles = css({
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

const frameFooterStyles = css({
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

const transportStyles = css({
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

const sideStyles = css({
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

const visitListStyles = css({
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

const fieldRowStyles = css({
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

const progressStyles = css({ width: "100%", accentColor: tokens.accent });

export function renderPlowReplayPage(): RemixNode {
  return (
    <PlowShell title={`Replay studio · ${SITE_TITLE}`}>
      <div mix={[studioStyles]}>
        <section mix={[stageStyles]} aria-label="Replay preview">
          <div mix={[stageBodyStyles]}>
            <div id="replay-frame" mix={[frameStyles]}>
              <div id="replay-map" />
              <div id="replay-frame-footer" mix={[frameFooterStyles]}>
                Draw an area, pick a time range, then load the replay.
              </div>
              <canvas id="replay-canvas" hidden />
            </div>
          </div>
          <div mix={[compactStyles, transportStyles]}>
            <Button id="replay-play" type="button" variant="primary" disabled>
              Play
            </Button>
            <input
              id="replay-scrub"
              type="range"
              min="0"
              max="1000"
              value="0"
              step="1"
              disabled
              aria-label="Replay position"
            />
            <span data-time id="replay-time">
              —
            </span>
          </div>
        </section>

        <aside mix={[compactStyles, sideStyles]} aria-label="Replay settings">
          <header>
            <h1>Replay studio</h1>
            <p>
              Make a video of when plows visited an area.{" "}
              <a href={plowRoutes.home.href()}>Back to the map</a>
            </p>
          </header>

          <section>
            <h2>1. Area</h2>
            <Stack>
              <SearchBox id="replay-search" />
              <div mix={[segmentedStyles]} role="group" aria-label="Area tools">
                <button type="button" id="replay-draw" aria-pressed="false">
                  Draw area
                </button>
                <button type="button" id="replay-use-view" aria-pressed="false">
                  Use map view
                </button>
              </div>
              <p id="replay-area" mix={[mutedStyles]}>
                Drag on the map to draw a box. Tap once for the few streets
                around a spot.
              </p>
            </Stack>
          </section>

          <section>
            <h2>2. When</h2>
            <Stack>
              <div
                mix={[segmentedStyles]}
                role="group"
                aria-label="Time range presets"
                id="replay-presets"
              >
                {segmentButtons(
                  "data-hours",
                  [
                    ["12", "12h"],
                    ["24", "24h"],
                    ["48", "2 days"],
                    ["168", "7 days"],
                  ],
                  "24",
                )}
              </div>
              <div mix={[fieldRowStyles]}>
                <label>
                  From
                  <Input id="replay-since" type="datetime-local" />
                </label>
                <label>
                  To
                  <Input id="replay-until" type="datetime-local" />
                </label>
              </div>
            </Stack>
          </section>

          <section>
            <h2>3. Video</h2>
            <Stack>
              <div
                mix={[segmentedStyles]}
                role="group"
                aria-label="Video length"
                id="replay-length"
              >
                {segmentButtons(
                  "data-len",
                  [
                    ["15", "15s"],
                    ["30", "30s"],
                    ["60", "60s"],
                  ],
                  "30",
                )}
              </div>
              <div
                mix={[segmentedStyles]}
                role="group"
                aria-label="Aspect ratio"
                id="replay-aspect"
              >
                {segmentButtons(
                  "data-aspect",
                  [
                    ["16:9", "Wide"],
                    ["1:1", "Square"],
                    ["9:16", "Tall"],
                  ],
                  "16:9",
                )}
              </div>
              <div
                mix={[segmentedStyles]}
                role="group"
                aria-label="Pacing"
                id="replay-pacing"
              >
                <button
                  type="button"
                  data-pace="smart"
                  aria-pressed="true"
                  title="Skip quiet time, linger on plow visits"
                >
                  Smart pacing
                </button>
                <button
                  type="button"
                  data-pace="uniform"
                  aria-pressed="false"
                  title="Steady speed across the whole range"
                >
                  Steady
                </button>
              </div>
              <Button id="replay-load" type="button" variant="primary">
                Load replay
              </Button>
              <p id="replay-status" mix={[mutedStyles]} aria-live="polite" />
            </Stack>
          </section>

          <section id="replay-visits-section" hidden>
            <h2 id="replay-visits-title">Plow visits</h2>
            <ul id="replay-visits" mix={[visitListStyles]} />
          </section>

          <section id="replay-export-section" hidden>
            <h2>4. Share</h2>
            <Stack>
              <Button id="replay-export" type="button" variant="primary">
                Export MP4
              </Button>
              <progress
                id="replay-progress"
                max="1"
                value="0"
                hidden
                mix={[progressStyles]}
              />
              <Button id="replay-copy" type="button" variant="secondary">
                Copy share link
              </Button>
              <p
                id="replay-export-status"
                mix={[mutedStyles]}
                aria-live="polite"
              />
            </Stack>
          </section>
        </aside>
      </div>
      <script type="module" src="/assets/plow-replay-client.js" />
    </PlowShell>
  );
}
