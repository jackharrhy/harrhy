import { mountClientRoot, readJsonScript } from "@harrhy/orbit/remix";
import { Checkbox, Input } from "@harrhy/ui/native";
import { space } from "@harrhy/ui/spacing";
import { tokens } from "@harrhy/ui/theme";
import * as maplibregl from "maplibre-gl";
import { css, on, ref, type Handle, type RemixNode } from "remix/component";
import {
  mapCanvasStyles,
  mapFrameStyles,
  mapInfoButtonStyles,
  mapJumpRowStyles,
  mapLinkListStyles,
  mapMutedStyles,
  panelToggleBtnStyles,
} from "../views/map-kit/styles.ts";
import {
  addDirectionalArrowCanvas,
  addDirectionalBusCanvas,
  addRouteShieldCanvas,
  addSvgImage,
  createMapKitMap,
  metrobusRouteGreen,
  svgToDataUrl,
} from "./map-kit/map.ts";
import {
  MapFloatingPanel,
  MapLayerAccordion,
  MapSourceDialog,
  type MapSourceDialogData,
} from "./map-kit/panel.tsx";

interface MapConfig {
  apiOrigin: string;
  plowOrigin: string;
}

type LayerGroupKey = "mobility" | "infrastructure" | "marine" | "civic";
type LayerGeometry = "line" | "point" | "raster";

type IconId =
  | "plow"
  | "bus"
  | "ferry"
  | "incident"
  | "camera"
  | "power"
  | "tide"
  | "buoy"
  | "event"
  | "food";

interface LayerDef {
  readonly id: string;
  readonly label: string;
  readonly shortLabel: string;
  readonly color: string;
  readonly geometry: LayerGeometry;
  readonly icon?: IconId;
  readonly wmsUrl?: string;
  readonly rasterOpacity?: number;
  readonly defaultOn: boolean;
  readonly group: LayerGroupKey;
  readonly minLabelZoom?: number;
  readonly description: string;
  readonly apiPath?: string;
  readonly apiDocHash?: string;
  readonly extraApiPaths?: readonly string[];
  readonly upstreamName: string;
  readonly upstreamUrl: string;
}

const LAYER_GROUPS: ReadonlyArray<{
  readonly id: LayerGroupKey;
  readonly title: string;
  readonly defaultOpen: boolean;
}> = [
  { id: "mobility", title: "Transit & fleet", defaultOpen: true },
  { id: "infrastructure", title: "Roads & power", defaultOpen: true },
  { id: "marine", title: "Marine & tides", defaultOpen: false },
  { id: "civic", title: "Civic & events", defaultOpen: false },
];

const LAYERS: readonly LayerDef[] = [
  {
    id: "road-conditions",
    label: "Road conditions (511)",
    shortLabel: "Roads",
    color: "#b45309",
    geometry: "line",
    defaultOn: true,
    group: "infrastructure",
    description:
      "Provincial winter highway surface conditions (bare, wet, snow, icy, closed) across Newfoundland and Labrador.",
    apiPath: "/roads/conditions",
    apiDocHash: "#roads",
    upstreamName: "511 NL (Gov. of NL Transportation)",
    upstreamUrl: "https://511nl.ca/",
  },
  {
    id: "transit-routes",
    label: "Metrobus routes",
    shortLabel: "Bus routes",
    color: "#15803d",
    geometry: "line",
    defaultOn: true,
    group: "mobility",
    description:
      "St. John's Metrobus fixed-route GTFS alignments rendered in distinct shades of transit green with numbered route shields.",
    apiPath: "/transit/routes",
    apiDocHash: "#transit",
    extraApiPaths: ["/transit/bulletins"],
    upstreamName: "Metrobus Transit (St. John's GTFS)",
    upstreamUrl: "https://www.metrobus.com/schedules/",
  },
  {
    id: "plows",
    label: "Snowplows (live)",
    shortLabel: "Plows",
    color: "#2563eb",
    geometry: "point",
    icon: "plow",
    defaultOn: true,
    group: "mobility",
    minLabelZoom: 11,
    description:
      "Live GPS positions from St. John's, Mount Pearl, Paradise, CBS, and provincial 511 NL snowplows.",
    apiPath: "/plows/vehicles",
    apiDocHash: "#plows",
    extraApiPaths: ["/plows/trails", "/plows/sources"],
    upstreamName: "511 NL & Municipal Fleet Feeds",
    upstreamUrl: "https://plow.harrhy.xyz/",
  },
  {
    id: "transit",
    label: "Metrobus (live)",
    shortLabel: "Buses",
    color: "#15803d",
    geometry: "point",
    icon: "bus",
    defaultOn: true,
    group: "mobility",
    minLabelZoom: 10,
    description:
      "Real-time St. John's Metrobus vehicle positions, headsigns, and schedule adherence polled from FleetView.",
    apiPath: "/transit/buses",
    apiDocHash: "#transit",
    extraApiPaths: ["/transit/bulletins"],
    upstreamName: "Metrobus FleetView",
    upstreamUrl: "https://www.metrobus.com/FleetView/",
  },
  {
    id: "ferries",
    label: "Provincial ferries",
    shortLabel: "Ferries",
    color: "#0f766e",
    geometry: "point",
    icon: "ferry",
    defaultOn: false,
    group: "mobility",
    minLabelZoom: 6.5,
    description:
      "Intra-provincial ferry terminal status, operating schedules, and weather delays across Newfoundland and Labrador.",
    apiPath: "/ferries",
    apiDocHash: "#ferries",
    upstreamName: "511 NL Provincial Ferries",
    upstreamUrl: "https://511nl.ca/",
  },
  {
    id: "road-events",
    label: "Road incidents",
    shortLabel: "Incidents",
    color: "#b45309",
    geometry: "point",
    icon: "incident",
    defaultOn: true,
    group: "infrastructure",
    minLabelZoom: 10.5,
    description:
      "Active highway construction, lane closures, collisions, and travel advisories reported on 511 NL.",
    apiPath: "/roads/events",
    apiDocHash: "#roads",
    upstreamName: "511 NL Events",
    upstreamUrl: "https://511nl.ca/",
  },
  {
    id: "cameras",
    label: "Traffic cameras",
    shortLabel: "Cameras",
    color: "#334155",
    geometry: "point",
    icon: "camera",
    defaultOn: false,
    group: "infrastructure",
    minLabelZoom: 12.5,
    description:
      "Live provincial highway and municipal traffic camera locations with archived snapshots.",
    apiPath: "/cameras",
    apiDocHash: "#cameras",
    upstreamName: "511 NL & Municipal Traffic Cameras",
    upstreamUrl: "https://511nl.ca/cctv",
  },
  {
    id: "power",
    label: "Power outages",
    shortLabel: "Outages",
    color: "#b91c1c",
    geometry: "point",
    icon: "power",
    defaultOn: true,
    group: "infrastructure",
    minLabelZoom: 7.5,
    description:
      "Active Newfoundland Power & NL Hydro outages, scaled by affected customers with estimated restoration times (available on map.harrhy.xyz & plow.harrhy.xyz only).",
    upstreamName: "Newfoundland Power Outage Centre",
    upstreamUrl: "https://www.newfoundlandpower.com/Outages",
  },
  {
    id: "tides",
    label: "Harbour tides (CHS)",
    shortLabel: "Tides",
    color: "#0369a1",
    geometry: "point",
    icon: "tide",
    defaultOn: true,
    group: "marine",
    minLabelZoom: 5,
    description:
      "Live harbour water levels, rising/falling trend, and 48-hour high/low tide predictions from operating NL tide gauges.",
    apiPath: "/nl/tides",
    apiDocHash: "#nl-tides",
    upstreamName: "Canadian Hydrographic Service (IWLS)",
    upstreamUrl: "https://tides.gc.ca/",
  },
  {
    id: "buoys",
    label: "Ocean buoys (SmartAtlantic)",
    shortLabel: "Buoys",
    color: "#0e7490",
    geometry: "point",
    icon: "buoy",
    defaultOn: true,
    group: "marine",
    minLabelZoom: 6,
    description:
      "Live SmartAtlantic / MUN ocean buoys and coastal stations reporting wave height, surface current speed & direction, wind, and sea surface temperature.",
    apiPath: "/nl/buoys",
    apiDocHash: "#nl-tides",
    upstreamName: "SmartAtlantic Alliance (ERDDAP)",
    upstreamUrl: "https://www.smartatlantic.ca/",
  },
  {
    id: "ocean-ssh",
    label: "Sea surface height (2 km)",
    shortLabel: "Sea height",
    color: "#0284c7",
    geometry: "raster",
    wmsUrl:
      "https://geo.weather.gc.ca/geomet?service=WMS&version=1.3.0&request=GetMap&layers=CIOPS-East_2km_SeaSfcHeight&styles=&format=image/png&transparent=true&crs=EPSG:3857&width=256&height=256&bbox={bbox-epsg-3857}",
    rasterOpacity: 0.55,
    defaultOn: false,
    group: "marine",
    description:
      "Continuous 2 km Coastal Ice-Ocean Prediction System (CIOPS-East) sea surface height / tidal elevation raster overlay streamed directly from ECCC MSC GeoMet WMS.",
    apiPath: "/nl/tides",
    apiDocHash: "#nl-tides",
    upstreamName: "ECCC MSC GeoMet (CIOPS-East 2 km WMS)",
    upstreamUrl: "https://geo.weather.gc.ca/geomet",
  },
  {
    id: "ocean-currents",
    label: "Ocean currents (GIOPS)",
    shortLabel: "Currents",
    color: "#0f766e",
    geometry: "raster",
    wmsUrl:
      "https://geo.weather.gc.ca/geomet?service=WMS&version=1.3.0&request=GetMap&layers=OCEAN.GIOPS.2D_UU2W&styles=SEA_CURARROW_0MTO100M_SURFACE&format=image/png&transparent=true&crs=EPSG:3857&width=256&height=256&bbox={bbox-epsg-3857}",
    rasterOpacity: 0.85,
    defaultOn: false,
    group: "marine",
    description:
      "Global Ice-Ocean Prediction System (GIOPS) surface ocean current velocity vector arrows streamed directly from ECCC MSC GeoMet WMS.",
    apiPath: "/nl/buoys",
    apiDocHash: "#nl-tides",
    upstreamName: "ECCC MSC GeoMet (GIOPS Currents WMS)",
    upstreamUrl: "https://geo.weather.gc.ca/geomet",
  },
  {
    id: "events",
    label: "Events (Tech & Council)",
    shortLabel: "Events",
    color: "#334155",
    geometry: "point",
    icon: "event",
    defaultOn: true,
    group: "civic",
    minLabelZoom: 11.5,
    description:
      "Consolidated upcoming local tech meetups (Silicon Harbour) and St. John's City Council public meetings, with live RFC 5545 .ics feeds.",
    apiPath: "/nl/events",
    apiDocHash: "#nl-events",
    extraApiPaths: ["/nl/events.ics"],
    upstreamName: "Silicon Harbour & St. John's eSCRIBE",
    upstreamUrl: "https://pub-stjohns.escribemeetings.com/",
  },
  {
    id: "food-inspections",
    label: "Food inspections",
    shortLabel: "Food",
    color: "#475569",
    geometry: "point",
    icon: "food",
    defaultOn: false,
    group: "civic",
    minLabelZoom: 13,
    description:
      "Public food premises inspection reports published by Service NL, coarsely geocoded by community with links to official PDF reports.",
    apiPath: "/nl/food-inspections",
    apiDocHash: "#nl-food-inspections",
    upstreamName: "Digital Government & Service NL",
    upstreamUrl: "https://www.gov.nl.ca/gs/inspections/public-alpha/",
  },
];

// ── Restrained utilitarian SVG symbols (shared between map & legend) ────────

function badgeSvg(
  bg: string,
  innerPath: string,
  shape: "square" | "circle" | "diamond" = "square",
): string {
  const frame =
    shape === "diamond"
      ? `<polygon points="18,2 34,18 18,34 2,18" fill="${bg}" stroke="#ffffff" stroke-width="2.4" stroke-linejoin="miter"/>`
      : shape === "circle"
        ? `<circle cx="18" cy="18" r="14.5" fill="${bg}" stroke="#ffffff" stroke-width="2.4"/>`
        : `<rect x="3.5" y="3.5" width="29" height="29" rx="2" fill="${bg}" stroke="#ffffff" stroke-width="2.4"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="36" height="36" viewBox="0 0 36 36">${frame}${innerPath}</svg>`;
}

const ICON_SVGS: Record<IconId, string> = {
  // Directional navigation arrow (matches moving plow markers on map)
  plow: `<svg xmlns="http://www.w3.org/2000/svg" width="36" height="36" viewBox="0 0 36 36">
    <polygon points="18,4 28,30 18,24 8,30" fill="#2563eb" stroke="#0b1220" stroke-width="2.2" stroke-linejoin="miter"/>
  </svg>`,
  // Directional bus pointer (matches moving bus markers on map)
  bus: `<svg xmlns="http://www.w3.org/2000/svg" width="36" height="36" viewBox="0 0 36 36">
    <path d="M18 3 L26 14 A10 10 0 1 1 10 14 Z" fill="#15803d" stroke="#0b1220" stroke-width="2.2" stroke-linejoin="round"/>
    <circle cx="18" cy="20" r="3" fill="#ffffff"/>
  </svg>`,
  ferry: badgeSvg(
    "#0f766e",
    `<g fill="none" stroke="#ffffff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M11 19l1.5-6h11L25 19"/>
      <path d="M8.5 21.5h19l-2 3.5h-15z"/>
      <line x1="18" y1="9.5" x2="18" y2="13"/>
    </g>`,
    "square",
  ),
  incident: badgeSvg(
    "#b45309",
    `<g fill="#ffffff">
      <rect x="16.7" y="10.5" width="2.6" height="9" rx="1"/>
      <circle cx="18" cy="23.5" r="1.6"/>
    </g>`,
    "diamond",
  ),
  camera: badgeSvg(
    "#334155",
    `<g fill="none" stroke="#ffffff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <rect x="9.5" y="13" width="17" height="11.5" rx="1.5"/>
      <path d="M14 13l1.5-2.5h5L22 13"/>
      <circle cx="18" cy="19" r="2.8"/>
    </g>`,
    "square",
  ),
  power: badgeSvg(
    "#b91c1c",
    `<path d="M19.5 9L11.5 19h6l-1 8 8-10h-6l1-8z" fill="#ffffff"/>`,
    "circle",
  ),
  tide: badgeSvg(
    "#0369a1",
    `<g fill="none" stroke="#ffffff" stroke-width="2.1" stroke-linecap="round">
      <path d="M9.5 15c2-1.8 4-1.8 6 0s4 1.8 6 0 3-1.4 4.5 0"/>
      <path d="M9.5 21.2c2-1.8 4-1.8 6 0s4 1.8 6 0 3-1.4 4.5 0"/>
    </g>`,
    "circle",
  ),
  // Directional ocean buoy / current pointer
  buoy: `<svg xmlns="http://www.w3.org/2000/svg" width="36" height="36" viewBox="0 0 36 36">
    <path d="M18 3 L26 14 A10 10 0 1 1 10 14 Z" fill="#0e7490" stroke="#0b1220" stroke-width="2.2" stroke-linejoin="round"/>
    <circle cx="18" cy="20" r="3" fill="#ffffff"/>
  </svg>`,
  event: badgeSvg(
    "#334155",
    `<g fill="none" stroke="#ffffff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <rect x="10.5" y="12" width="15" height="13.5" rx="1.5"/>
      <line x1="10.5" y1="16.5" x2="25.5" y2="16.5"/>
      <line x1="14" y1="9.5" x2="14" y2="13"/>
      <line x1="22" y1="9.5" x2="22" y2="13"/>
      <circle cx="18" cy="21" r="1.4" fill="#ffffff" stroke="none"/>
    </g>`,
    "square",
  ),
  food: badgeSvg(
    "#475569",
    `<g fill="none" stroke="#ffffff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M13 10.5v5.5c0 1.8 1.2 3 2.5 3v6.5"/>
      <line x1="15.5" y1="10.5" x2="15.5" y2="15"/>
      <line x1="18" y1="10.5" x2="18" y2="16"/>
      <path d="M22.5 10.5v15"/>
      <path d="M22.5 10.5c2 0 2.8 1.8 2.8 4.2s-.8 3.3-2.8 3.3"/>
    </g>`,
    "square",
  ),
};

const PLOW_TYPE_PALETTE: Record<string, string> = {
  plow: "#2563eb",
  loader: "#ea580c",
  grader: "#16a34a",
  other: "#6b7280",
};

async function registerMapIcons(map: maplibregl.Map): Promise<void> {
  await Promise.all(
    Object.entries(ICON_SVGS).map(([id, svg]) =>
      addSvgImage(map, `sym-${id}`, svg, 36, 36),
    ),
  );
  for (const [key, color] of Object.entries(PLOW_TYPE_PALETTE)) {
    addDirectionalArrowCanvas(map, `sym-arrow-${key}`, color, false);
    addDirectionalArrowCanvas(map, `sym-arrow-${key}-parked`, color, true);
  }
  addDirectionalBusCanvas(map, "sym-buoy-dir", "#0e7490", false, true);
  addDirectionalBusCanvas(map, "sym-buoy-flat", "#0e7490", false, false);
}

interface LayerPayload {
  layer: string;
  geometry?: LayerGeometry;
  credit?: string;
  fetched_at?: string;
  page?: number;
  total_pages?: number;
  items: Array<Record<string, unknown>>;
  geojson: {
    type: "FeatureCollection";
    features: Array<{
      type: "Feature";
      geometry: { type: string; coordinates: unknown };
      properties: Record<string, string | number>;
    }>;
  };
}

interface SummaryPayload {
  fuel?: {
    effective_date?: string | null;
    products: Array<{
      id: string;
      label: string;
      zone: string;
      cents_per_litre: number;
      excludes_taxes: boolean;
      pdf_url: string | null;
    }>;
  } | null;
  transit_bulletins?: {
    url: string;
    route_notices: Array<{ route: string; text: string }>;
    bulletins: Array<{
      id: string;
      title: string;
      updated_at: string | null;
      body: string;
      url: string;
    }>;
  } | null;
}

// ── Compact local styles on top of Map Kit tokens ───────────────────────────

const layerRowStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: space(0.75),
  minHeight: "1.75rem",
});

const layerLabelStyles = css({
  flex: 1,
  minWidth: 0,
  display: "flex",
  alignItems: "center",
  gap: space(0.625),
  cursor: "pointer",
  fontSize: "0.8125rem",
  lineHeight: 1.25,
  userSelect: "none",
  "& > span:last-child": {
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
});

const swatchSlotStyles = css({
  width: "18px",
  height: "18px",
  flexShrink: 0,
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
});

const swatchIconStyles = css({
  width: "18px",
  height: "18px",
  display: "block",
});

const swatchLineStyles = css({
  width: "16px",
  height: "3px",
  display: "block",
});

const rowRightStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: space(0.5),
  flexShrink: 0,
  "& input[type='checkbox']": {
    margin: 0,
    display: "block",
  },
});

const countBtnStyles = css({
  appearance: "none",
  border: "none",
  background: "none",
  padding: "0 2px",
  minWidth: "1.75rem",
  textAlign: "right",
  color: tokens.muted,
  fontSize: "0.75rem",
  fontVariantNumeric: "tabular-nums",
  cursor: "pointer",
  "&:hover": { color: tokens.ink, textDecoration: "underline" },
});

const roadKeyStyles = css({
  display: "flex",
  flexWrap: "wrap",
  gap: `${space(0.25)} ${space(0.875)}`,
  paddingLeft: "26px",
  fontSize: "0.72rem",
  color: tokens.muted,
  "& span": { display: "inline-flex", alignItems: "center", gap: "4px" },
  "& i": { display: "inline-block", width: "10px", height: "3px" },
});

const inlineControlsStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: space(0.5),
  paddingLeft: "26px",
  fontSize: "0.75rem",
});

const inlineRowStyles = css({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: space(0.5),
});

const textLinkBtnStyles = css({
  appearance: "none",
  border: "none",
  background: "none",
  padding: 0,
  color: tokens.accent,
  font: "inherit",
  fontSize: "0.75rem",
  cursor: "pointer",
  textDecoration: "underline",
  "&[aria-pressed='true']": {
    color: tokens.ink,
    fontWeight: 700,
    textDecoration: "none",
  },
});

const listItemStyles = css({
  padding: `${space(0.625)} 0`,
  borderBottom: `1px solid ${tokens.border}`,
  display: "flex",
  flexDirection: "column",
  gap: "3px",
  fontSize: "0.8125rem",
  "&:last-child": { borderBottom: "none" },
  "& strong": { fontSize: "0.8125rem", color: tokens.ink },
});

const inspectorRowHeadStyles = css({
  display: "flex",
  alignItems: "center",
  gap: space(0.625),
});

const inspectorTitleStyles = css({
  flex: 1,
  minWidth: 0,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

const inspectorMetaStyles = css({
  paddingLeft: "26px",
  display: "flex",
  flexDirection: "column",
  gap: "2px",
});

const inspectorShieldStyles = css({
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  minWidth: "18px",
  height: "16px",
  padding: "0 3px",
  color: "#ffffff",
  fontSize: "0.65rem",
  fontWeight: 700,
  lineHeight: 1,
});

const detourNoteStyles = css({
  padding: space(0.75),
  border: "1px solid #d97706",
  background: "#fffbeb",
  fontSize: "0.8125rem",
  display: "flex",
  flexDirection: "column",
  gap: "2px",
});

const fuelRowStyles = css({
  display: "flex",
  justifyContent: "space-between",
  alignItems: "baseline",
  gap: space(1),
  padding: `${space(0.375)} 0`,
  borderBottom: `1px solid ${tokens.border}`,
  fontSize: "0.8125rem",
  "&:last-child": { borderBottom: "none" },
});

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function firstPointOf(geometry: {
  type: string;
  coordinates: unknown;
}): [number, number] | null {
  if (geometry.type === "Point") {
    return geometry.coordinates as [number, number];
  }
  if (geometry.type === "LineString") {
    const arr = geometry.coordinates as [number, number][];
    return arr[Math.floor(arr.length / 2)] ?? null;
  }
  if (geometry.type === "MultiLineString") {
    const arr = geometry.coordinates as [number, number][][];
    const first = arr[0];
    return first ? (first[Math.floor(first.length / 2)] ?? null) : null;
  }
  return null;
}

function roadConditionColor(condition: string): string {
  if (condition.includes("Closed")) return "#b91c1c";
  if (condition.includes("Icy")) return "#2563eb";
  if (condition.includes("Snow")) return "#d97706";
  if (condition.includes("Wet")) return "#0284c7";
  return "#16a34a";
}

function renderFeatureGlyph(
  def: LayerDef | undefined,
  p: Record<string, string | number>,
): RemixNode {
  if (!def) return null;
  if (def.id === "plows") {
    const tk = String(p.type_key ?? "plow");
    const color = PLOW_TYPE_PALETTE[tk] ?? "#2563eb";
    const parked = p.parked === 1;
    const heading = typeof p.heading === "number" ? p.heading : 0;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="36" height="36" viewBox="0 0 36 36">
      <polygon points="18,4 28,30 18,24 8,30" fill="${parked ? "#ffffff" : color}" stroke="${parked ? color : "#0b1220"}" stroke-width="2.2" stroke-linejoin="miter"/>
    </svg>`;
    return (
      <span mix={[swatchSlotStyles]}>
        <img
          mix={[swatchIconStyles]}
          src={svgToDataUrl(svg)}
          alt=""
          width={18}
          height={18}
          style={{ transform: `rotate(${heading}deg)` }}
        />
      </span>
    );
  }
  if (def.id === "transit") {
    const color =
      typeof p.color === "string" && p.color
        ? p.color
        : metrobusRouteGreen(String(p.route ?? ""));
    const late = p.late === 1;
    const heading = typeof p.heading === "number" ? p.heading : 0;
    const hasHeading = p.has_heading === 1;
    const svg = hasHeading
      ? `<svg xmlns="http://www.w3.org/2000/svg" width="36" height="36" viewBox="0 0 36 36">
          <path d="M18 3 L26 14 A10 10 0 1 1 10 14 Z" fill="${color}" stroke="${late ? "#ea580c" : "#0b1220"}" stroke-width="${late ? "3.2" : "2.2"}" stroke-linejoin="round"/>
          <circle cx="18" cy="20" r="3" fill="#ffffff"/>
        </svg>`
      : `<svg xmlns="http://www.w3.org/2000/svg" width="36" height="36" viewBox="0 0 36 36">
          <circle cx="18" cy="18" r="10" fill="${color}" stroke="${late ? "#ea580c" : "#0b1220"}" stroke-width="${late ? "3.2" : "2.2"}"/>
          <circle cx="18" cy="18" r="3" fill="#ffffff"/>
        </svg>`;
    return (
      <span mix={[swatchSlotStyles]}>
        <img
          mix={[swatchIconStyles]}
          src={svgToDataUrl(svg)}
          alt=""
          width={18}
          height={18}
          style={
            hasHeading ? { transform: `rotate(${heading}deg)` } : undefined
          }
        />
      </span>
    );
  }
  if (def.id === "buoys") {
    const heading = typeof p.heading === "number" ? p.heading : 0;
    const hasHeading = p.has_heading === 1;
    return (
      <span mix={[swatchSlotStyles]}>
        <img
          mix={[swatchIconStyles]}
          src={svgToDataUrl(ICON_SVGS.buoy)}
          alt=""
          width={18}
          height={18}
          style={
            hasHeading ? { transform: `rotate(${heading}deg)` } : undefined
          }
        />
      </span>
    );
  }
  if (def.id === "transit-routes") {
    const num = String(p.short_name ?? p.id ?? "");
    const color =
      typeof p.color === "string" && p.color
        ? p.color
        : metrobusRouteGreen(num);
    return (
      <span mix={[swatchSlotStyles]}>
        <span mix={[inspectorShieldStyles]} style={{ background: color }}>
          {num}
        </span>
      </span>
    );
  }
  if (def.id === "road-conditions") {
    return (
      <span mix={[swatchSlotStyles]}>
        <span
          mix={[swatchLineStyles]}
          style={{
            background: roadConditionColor(String(p.condition ?? "")),
          }}
        />
      </span>
    );
  }
  if (def.icon) {
    return (
      <span mix={[swatchSlotStyles]}>
        <img
          mix={[swatchIconStyles]}
          src={svgToDataUrl(ICON_SVGS[def.icon])}
          alt=""
          width={18}
          height={18}
        />
      </span>
    );
  }
  return null;
}

function registerRouteShields(
  map: maplibregl.Map,
  features: LayerPayload["geojson"]["features"],
): void {
  for (const f of features) {
    const n = String(f.properties.short_name ?? f.properties.id ?? "").trim();
    const color =
      typeof f.properties.color === "string" && f.properties.color
        ? f.properties.color
        : undefined;
    if (n) addRouteShieldCanvas(map, n, color);
  }
}

function CivicMapApp(handle: Handle<{ config: MapConfig }>) {
  let map: maplibregl.Map | null = null;
  let mapLoaded = false;

  const enabled = new Set<string>(
    LAYERS.filter((l) => l.defaultOn).map((l) => l.id),
  );
  const payloads = new Map<string, LayerPayload>();
  const loading = new Set<string>();
  const errors = new Map<string, string>();
  let summary: SummaryPayload | null = null;
  let menuOpen = typeof window !== "undefined" ? window.innerWidth > 640 : true;
  let inspectorOpen = false;
  let inspectLayer = "tides";
  let eventCategory: "" | "tech" | "council" = "";
  let foodQuery = "";
  let foodPage = 1;
  let dialogData: MapSourceDialogData | null = null;

  function openFeaturePopup(
    def: LayerDef,
    p: Record<string, unknown>,
    coords: [number, number],
  ) {
    if (!map) return;
    const title = String(p.title ?? "");
    const subtitle = String(p.subtitle ?? "");
    const detail = String(p.detail ?? "");
    const url = String(p.url ?? "");
    const html = [
      `<div style="max-width:260px;line-height:1.4;color:#1f2933">`,
      `<div style="font-size:10px;font-weight:700;color:#5f6b76;text-transform:uppercase;letter-spacing:.06em">${escapeHtml(def.label)}</div>`,
      `<div style="font-size:13px;font-weight:700;margin:2px 0">${escapeHtml(title)}</div>`,
      subtitle
        ? `<div style="font-size:12px;color:#334155">${escapeHtml(subtitle)}</div>`
        : "",
      detail
        ? `<div style="font-size:11.5px;color:#5f6b76;margin-top:4px">${escapeHtml(detail)}</div>`
        : "",
      url
        ? `<div style="margin-top:6px"><a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" style="color:#1d4ed8;font-size:12px">Source</a></div>`
        : "",
      `</div>`,
    ].join("");
    new maplibregl.Popup({ offset: 10, maxWidth: "280px" })
      .setLngLat(coords)
      .setHTML(html)
      .addTo(map);
  }

  function openLayerDialog(def: LayerDef) {
    const data = payloads.get(def.id);
    dialogData = {
      title: def.label,
      description: def.description,
      apiOrigin: handle.props.config.apiOrigin,
      apiPath: def.apiPath,
      extraApiPaths: def.extraApiPaths,
      apiDocHash: def.apiDocHash,
      upstreamName: def.upstreamName,
      upstreamUrl: def.upstreamUrl,
      snapshotNote: data
        ? `${data.geojson.features.length} features on map${data.fetched_at ? ` - fetched ${data.fetched_at.slice(0, 19).replace("T", " ")}Z` : ""}`
        : null,
      onInspect: () => {
        inspectLayer = def.id;
        inspectorOpen = true;
        if (!payloads.has(def.id)) void loadLayer(def.id);
        void handle.update();
      },
    };
    void handle.update();
  }

  function openBulletinsDialog() {
    const tb = summary?.transit_bulletins;
    const extraBody: RemixNode = tb ? (
      <div data-dialog-section>
        <div data-dialog-label>Current bulletins</div>
        {tb.route_notices.map((n) => (
          <div key={`n-${n.route}-${n.text}`} mix={[detourNoteStyles]}>
            <strong>Route {n.route} notice</strong>
            <span>{n.text}</span>
          </div>
        ))}
        {tb.bulletins.map((b) => (
          <div key={b.id} mix={[listItemStyles]}>
            <strong>{b.title}</strong>
            {b.updated_at ? (
              <span mix={[mapMutedStyles]}>{b.updated_at}</span>
            ) : null}
            <span style={{ whiteSpace: "pre-line", fontSize: "0.8rem" }}>
              {b.body}
            </span>
          </div>
        ))}
      </div>
    ) : null;

    dialogData = {
      title: "Metrobus service bulletins",
      description:
        "Service advisories scraped from metrobusmobile.com/bulletins.asp paired with any live FleetView route detour or suspension notices.",
      apiOrigin: handle.props.config.apiOrigin,
      apiPath: "/transit/bulletins",
      apiDocHash: "#transit",
      upstreamName: "Metrobus Transit (St. John's)",
      upstreamUrl: tb?.url ?? "https://www.metrobusmobile.com/bulletins.asp",
      extraBody,
    };
    void handle.update();
  }

  function openFuelDialog() {
    dialogData = {
      title: "NL PUB maximum fuel prices",
      description: `Regulated weekly maximum retail fuel prices for Zone 1 (Avalon Peninsula), published by the NL Board of Commissioners of Public Utilities.${summary?.fuel?.effective_date ? ` Effective ${summary.fuel.effective_date}.` : ""}`,
      apiOrigin: handle.props.config.apiOrigin,
      apiPath: "/nl/fuel",
      apiDocHash: "#nl-fuel",
      upstreamName: "Board of Commissioners of Public Utilities (NL)",
      upstreamUrl: "http://www.pub.nl.ca/",
    };
    void handle.update();
  }

  function syncLayerOnMap(def: LayerDef) {
    if (!map || !mapLoaded) return;
    const sourceId = `src-${def.id}`;
    const casingLayerId = `casing-${def.id}`;
    const mainLayerId = `layer-${def.id}`;
    const labelLayerId = `label-${def.id}`;
    const data = (payloads.get(def.id)?.geojson ?? {
      type: "FeatureCollection" as const,
      features: [],
    }) as unknown as GeoJSON.FeatureCollection;
    const isVisible = enabled.has(def.id);

    const existing = map.getSource(sourceId);

    if (def.geometry === "raster" && def.wmsUrl) {
      if (!existing) {
        map.addSource(sourceId, {
          type: "raster",
          tiles: [def.wmsUrl],
          tileSize: 256,
        });
        map.addLayer({
          id: mainLayerId,
          type: "raster",
          source: sourceId,
          paint: {
            "raster-opacity": def.rasterOpacity ?? 0.65,
          },
        });
      }
      map.setLayoutProperty(
        mainLayerId,
        "visibility",
        isVisible ? "visible" : "none",
      );
      return;
    }

    if (existing) {
      if (!(existing instanceof maplibregl.GeoJSONSource))
        throw new Error("Expected a GeoJSON source");
      existing.setData(data);
    } else {
      map.addSource(sourceId, { type: "geojson", data });

      if (def.geometry === "line") {
        map.addLayer({
          id: casingLayerId,
          type: "line",
          source: sourceId,
          layout: { "line-cap": "round", "line-join": "round" },
          paint: {
            "line-color": "#ffffff",
            "line-width": def.id === "transit-routes" ? 3.8 : 5.0,
            "line-opacity": def.id === "transit-routes" ? 0.36 : 0.72,
          },
        });

        const lineColor: maplibregl.ExpressionSpecification | string =
          def.id === "road-conditions"
            ? [
                "case",
                ["in", "Closed", ["coalesce", ["get", "condition"], ""]],
                "#b91c1c",
                ["in", "Icy", ["coalesce", ["get", "condition"], ""]],
                "#2563eb",
                ["in", "Snow", ["coalesce", ["get", "condition"], ""]],
                "#d97706",
                ["in", "Wet", ["coalesce", ["get", "condition"], ""]],
                "#0284c7",
                "#16a34a",
              ]
            : ["coalesce", ["get", "color"], "#15803d"];

        map.addLayer({
          id: mainLayerId,
          type: "line",
          source: sourceId,
          layout: { "line-cap": "round", "line-join": "round" },
          paint: {
            "line-color": lineColor,
            "line-width": def.id === "transit-routes" ? 2.1 : 2.8,
            "line-opacity": def.id === "transit-routes" ? 0.42 : 0.85,
          },
        });

        if (def.id === "transit-routes") {
          map.addLayer({
            id: labelLayerId,
            type: "symbol",
            source: sourceId,
            minzoom: 11,
            layout: {
              "symbol-placement": "line",
              "symbol-spacing": 280,
              "icon-image": [
                "concat",
                "sym-route-",
                ["coalesce", ["get", "short_name"], ["get", "id"], ""],
              ],
              "icon-size": 0.88,
              "icon-rotation-alignment": "viewport",
              "icon-allow-overlap": false,
            },
            paint: {
              "icon-opacity": 0.82,
            },
          });
          map.on("mouseenter", labelLayerId, () => {
            if (map) map.getCanvas().style.cursor = "pointer";
          });
          map.on("mouseleave", labelLayerId, () => {
            if (map) map.getCanvas().style.cursor = "";
          });
          map.on("click", labelLayerId, (e) => {
            const f = e.features?.[0];
            if (!f) return;
            openFeaturePopup(
              def,
              (f.properties ?? {}) as Record<string, unknown>,
              [e.lngLat.lng, e.lngLat.lat],
            );
          });
        }
      } else if (def.id === "plows") {
        // Directional moving plow arrows rotated by GPS bearing, hollowed when parked at a depot
        map.addLayer({
          id: mainLayerId,
          type: "symbol",
          source: sourceId,
          layout: {
            "icon-image": [
              "concat",
              "sym-arrow-",
              ["coalesce", ["get", "type_key"], "plow"],
              ["case", ["==", ["get", "parked"], 1], "-parked", ""],
            ],
            "icon-size": [
              "interpolate",
              ["linear"],
              ["zoom"],
              8,
              0.72,
              14,
              1.0,
            ],
            "icon-rotate": ["coalesce", ["get", "heading"], 0],
            "icon-rotation-alignment": "map",
            "icon-allow-overlap": true,
            "icon-ignore-placement": true,
          },
        });

        map.addLayer({
          id: labelLayerId,
          type: "symbol",
          source: sourceId,
          minzoom: def.minLabelZoom ?? 11.5,
          layout: {
            "text-field": ["coalesce", ["get", "label"], ""],
            "text-size": 10.5,
            "text-font": ["Open Sans Regular", "Arial Unicode MS Regular"],
            "text-anchor": "left",
            "text-offset": [1.15, 0],
            "text-allow-overlap": false,
            "text-optional": true,
          },
          paint: {
            "text-color": "#1f2933",
            "text-halo-color": "rgba(255, 255, 255, 0.94)",
            "text-halo-width": 1.6,
          },
        });
      } else if (def.id === "transit") {
        // Directional bus pointers colored by route green, rotated by heading, ringed orange when late
        map.addLayer({
          id: mainLayerId,
          type: "symbol",
          source: sourceId,
          layout: {
            "icon-image": [
              "concat",
              "sym-bus-",
              ["coalesce", ["get", "route"], "default"],
              ["case", ["==", ["get", "late"], 1], "-late", ""],
              ["case", ["==", ["get", "has_heading"], 1], "", "-flat"],
            ],
            "icon-size": [
              "interpolate",
              ["linear"],
              ["zoom"],
              10,
              0.75,
              14,
              1.0,
            ],
            "icon-rotate": ["coalesce", ["get", "heading"], 0],
            "icon-rotation-alignment": "map",
            "icon-allow-overlap": true,
            "icon-ignore-placement": true,
          },
        });

        map.addLayer({
          id: labelLayerId,
          type: "symbol",
          source: sourceId,
          minzoom: def.minLabelZoom ?? 10.5,
          layout: {
            "text-field": ["coalesce", ["get", "label"], ""],
            "text-size": 10.5,
            "text-font": ["Open Sans Regular", "Arial Unicode MS Regular"],
            "text-anchor": "left",
            "text-offset": [1.15, 0],
            "text-allow-overlap": false,
            "text-optional": true,
          },
          paint: {
            "text-color": "#14532d",
            "text-halo-color": "rgba(255, 255, 255, 0.94)",
            "text-halo-width": 1.6,
          },
        });
      } else if (def.id === "buoys") {
        // Directional ocean buoy / surface current pointer rotated by current or wave direction
        map.addLayer({
          id: mainLayerId,
          type: "symbol",
          source: sourceId,
          layout: {
            "icon-image": [
              "case",
              ["==", ["get", "has_heading"], 1],
              "sym-buoy-dir",
              "sym-buoy-flat",
            ],
            "icon-size": [
              "interpolate",
              ["linear"],
              ["zoom"],
              6,
              0.72,
              12,
              0.95,
            ],
            "icon-rotate": ["coalesce", ["get", "heading"], 0],
            "icon-rotation-alignment": "map",
            "icon-allow-overlap": true,
            "icon-ignore-placement": false,
          },
        });

        map.addLayer({
          id: labelLayerId,
          type: "symbol",
          source: sourceId,
          minzoom: def.minLabelZoom ?? 6,
          layout: {
            "text-field": ["coalesce", ["get", "label"], ""],
            "text-size": 10.5,
            "text-font": ["Open Sans Regular", "Arial Unicode MS Regular"],
            "text-anchor": "left",
            "text-offset": [1.2, 0],
            "text-max-width": 16,
            "text-allow-overlap": false,
            "text-optional": true,
          },
          paint: {
            "text-color": "#0e7490",
            "text-halo-color": "rgba(255, 255, 255, 0.94)",
            "text-halo-width": 1.6,
          },
        });
      } else {
        const iconImage = def.icon ? `sym-${def.icon}` : "sym-event";
        const iconSize: maplibregl.ExpressionSpecification | number =
          def.id === "power"
            ? [
                "interpolate",
                ["linear"],
                ["coalesce", ["get", "customers"], 1],
                1,
                0.72,
                50,
                0.92,
                500,
                1.18,
              ]
            : def.id === "cameras"
              ? 0.58
              : def.id === "food-inspections"
                ? 0.64
                : 0.76;

        map.addLayer({
          id: mainLayerId,
          type: "symbol",
          source: sourceId,
          layout: {
            "icon-image": iconImage,
            "icon-size": iconSize,
            "icon-allow-overlap": true,
            "icon-ignore-placement": false,
          },
        });

        map.addLayer({
          id: labelLayerId,
          type: "symbol",
          source: sourceId,
          minzoom: def.minLabelZoom ?? 11.5,
          layout: {
            "text-field": ["coalesce", ["get", "label"], ["get", "title"], ""],
            "text-size": def.id === "tides" ? 11 : 10.5,
            "text-font": ["Open Sans Regular", "Arial Unicode MS Regular"],
            "text-anchor": "left",
            "text-offset": [1.3, 0],
            "text-max-width": 14,
            "text-allow-overlap": false,
            "text-optional": true,
          },
          paint: {
            "text-color": "#1f2933",
            "text-halo-color": "rgba(255, 255, 255, 0.94)",
            "text-halo-width": 1.6,
          },
        });
      }

      map.on("mouseenter", mainLayerId, () => {
        if (map) map.getCanvas().style.cursor = "pointer";
      });
      map.on("mouseleave", mainLayerId, () => {
        if (map) map.getCanvas().style.cursor = "";
      });
      map.on("click", mainLayerId, (e) => {
        const f = e.features?.[0];
        if (!f) return;
        const p = (f.properties ?? {}) as Record<string, unknown>;
        const coords: [number, number] =
          f.geometry.type === "Point"
            ? (f.geometry.coordinates as [number, number])
            : [e.lngLat.lng, e.lngLat.lat];
        openFeaturePopup(def, p, coords);
      });
    }

    const vis = isVisible ? "visible" : "none";
    if (map.getLayer(casingLayerId)) {
      map.setLayoutProperty(casingLayerId, "visibility", vis);
    }
    map.setLayoutProperty(mainLayerId, "visibility", vis);
    if (map.getLayer(labelLayerId)) {
      map.setLayoutProperty(labelLayerId, "visibility", vis);
    }
  }

  async function loadLayer(layerId: string) {
    const def = LAYERS.find((l) => l.id === layerId);
    if (!def) return;
    if (def.geometry === "raster") {
      syncLayerOnMap(def);
      void handle.update();
      return;
    }
    loading.add(layerId);
    errors.delete(layerId);
    void handle.update();
    try {
      const params = new URLSearchParams();
      if (layerId === "events" && eventCategory) {
        params.set("category", eventCategory);
      }
      if (layerId === "food-inspections") {
        params.set("page", String(foodPage));
        if (foodQuery.trim()) params.set("q", foodQuery.trim());
      }
      const qs = params.toString();
      const res = await fetch(
        `/api/map/layer/${encodeURIComponent(layerId)}${qs ? `?${qs}` : ""}`,
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as LayerPayload;
      if (layerId === "transit-routes") {
        for (const f of data.geojson.features) {
          const n = String(
            f.properties.short_name ?? f.properties.id ?? "",
          ).trim();
          f.properties.color = metrobusRouteGreen(n);
        }
      }
      payloads.set(layerId, data);
      if (layerId === "transit-routes" && map && mapLoaded) {
        registerRouteShields(map, data.geojson.features);
      }
      syncLayerOnMap(def);
    } catch (err) {
      errors.set(layerId, err instanceof Error ? err.message : "Failed");
    } finally {
      loading.delete(layerId);
      void handle.update();
    }
  }

  async function loadSummary() {
    try {
      const res = await fetch("/api/map/summary", { cache: "no-cache" });
      if (res.ok) {
        summary = (await res.json()) as SummaryPayload;
        void handle.update();
      }
    } catch {
      // non-fatal
    }
  }

  function initMap(el: HTMLDivElement) {
    if (map) return;
    const instance = createMapKitMap(el, {
      center: [-52.7126, 47.5615],
      zoom: 11.8,
    });
    if (!instance) return;
    map = instance;
    instance.on("styleimagemissing", (e) => {
      if (e.id.startsWith("sym-route-")) {
        addRouteShieldCanvas(instance, e.id.slice("sym-route-".length));
      } else if (e.id.startsWith("sym-bus-")) {
        const rest = e.id.slice("sym-bus-".length);
        const flat = rest.endsWith("-flat");
        const withoutFlat = flat ? rest.slice(0, -5) : rest;
        const late = withoutFlat.endsWith("-late");
        const route = late ? withoutFlat.slice(0, -5) : withoutFlat;
        addDirectionalBusCanvas(
          instance,
          e.id,
          metrobusRouteGreen(route),
          late,
          !flat,
        );
      }
    });
    instance.on("load", () => {
      void registerMapIcons(instance).then(() => {
        mapLoaded = true;
        const transitPayload = payloads.get("transit-routes");
        if (transitPayload) {
          registerRouteShields(instance, transitPayload.geojson.features);
        }
        for (const def of LAYERS) {
          if (
            payloads.has(def.id) ||
            (def.geometry === "raster" && enabled.has(def.id))
          ) {
            syncLayerOnMap(def);
          }
        }
      });
    });
    void loadSummary();
    for (const def of LAYERS) {
      if (enabled.has(def.id)) void loadLayer(def.id);
    }
  }

  function toggleLayer(def: LayerDef) {
    if (enabled.has(def.id)) {
      enabled.delete(def.id);
      syncLayerOnMap(def);
      void handle.update();
    } else {
      enabled.add(def.id);
      if (!payloads.has(def.id)) {
        void loadLayer(def.id);
      } else {
        syncLayerOnMap(def);
        void handle.update();
      }
    }
  }

  function flyTo(lng: number, lat: number, zoom: number) {
    map?.flyTo({ center: [lng, lat], zoom, duration: 650 });
  }

  return () => {
    const { config } = handle.props;
    const inspected = payloads.get(inspectLayer);
    const tb = summary?.transit_bulletins;
    const bulletinCount = tb
      ? tb.route_notices.length + tb.bulletins.length
      : 0;
    const regFuel = summary?.fuel?.products.find((p) =>
      p.label.toLowerCase().includes("reg"),
    );

    return (
      <>
        <div mix={[mapFrameStyles]}>
          <div
            id="civic-map"
            mix={[
              mapCanvasStyles,
              ref((node) => {
                initMap(node);
              }),
            ]}
            aria-label="Newfoundland and Labrador civic map"
          />
        </div>

        <MapFloatingPanel
          id="map-panel"
          title="map.harrhy.xyz"
          subtitle={`${enabled.size} of ${LAYERS.length} layers active`}
          menuOpen={menuOpen}
          onToggleMenu={() => {
            menuOpen = !menuOpen;
            void handle.update();
          }}
          headerExtra={
            <div mix={[mapJumpRowStyles]}>
              <button
                type="button"
                mix={on("click", () => flyTo(-52.7126, 47.5615, 11.8))}
              >
                St. John&apos;s
              </button>
              <button
                type="button"
                mix={on("click", () => flyTo(-53.15, 47.5, 9.2))}
              >
                Avalon
              </button>
              <button
                type="button"
                mix={on("click", () => flyTo(-56.1, 48.95, 6.2))}
              >
                All NL
              </button>
            </div>
          }
        >
          <details open>
            <summary>
              Layers <small>{`${enabled.size} on`}</small>
            </summary>
            <div>
              {LAYER_GROUPS.map((grp) => {
                const grpLayers = LAYERS.filter((l) => l.group === grp.id);
                const activeInGroup = grpLayers.filter((l) =>
                  enabled.has(l.id),
                ).length;
                return (
                  <MapLayerAccordion
                    key={grp.id}
                    groupKey={grp.id}
                    title={grp.title}
                    badge={`${activeInGroup}/${grpLayers.length}`}
                    open={grp.defaultOpen}
                  >
                    {grpLayers.map((def) => {
                      const data = payloads.get(def.id);
                      const isBusy = loading.has(def.id);
                      const err = errors.get(def.id);
                      return (
                        <div key={def.id}>
                          <div mix={[layerRowStyles]}>
                            <label
                              htmlFor={`layer-toggle-${def.id}`}
                              mix={[layerLabelStyles]}
                            >
                              <span mix={[swatchSlotStyles]}>
                                {def.icon ? (
                                  <img
                                    mix={[swatchIconStyles]}
                                    src={svgToDataUrl(ICON_SVGS[def.icon])}
                                    alt=""
                                    width={18}
                                    height={18}
                                  />
                                ) : (
                                  <span
                                    mix={[swatchLineStyles]}
                                    style={{
                                      background:
                                        def.id === "transit-routes"
                                          ? "linear-gradient(90deg, #14532d, #15803d, #059669, #4d7c0f)"
                                          : def.color,
                                    }}
                                  />
                                )}
                              </span>
                              <span>{def.label}</span>
                            </label>
                            <div mix={[rowRightStyles]}>
                              {def.geometry !== "raster" ? (
                                <button
                                  type="button"
                                  mix={[
                                    countBtnStyles,
                                    on("click", () => {
                                      inspectLayer = def.id;
                                      inspectorOpen = true;
                                      if (!payloads.has(def.id)) {
                                        void loadLayer(def.id);
                                      }
                                      void handle.update();
                                    }),
                                  ]}
                                  title="Inspect live records"
                                >
                                  {isBusy
                                    ? "…"
                                    : err
                                      ? "err"
                                      : data
                                        ? `${data.geojson.features.length}`
                                        : "—"}
                                </button>
                              ) : (
                                <span
                                  mix={[mapMutedStyles]}
                                  style={{
                                    fontSize: "0.7rem",
                                    minWidth: "1.75rem",
                                    textAlign: "right",
                                  }}
                                >
                                  WMS
                                </span>
                              )}
                              <Checkbox
                                id={`layer-toggle-${def.id}`}
                                checked={enabled.has(def.id)}
                                mix={on("change", () => toggleLayer(def))}
                              />
                              <button
                                type="button"
                                mix={[
                                  mapInfoButtonStyles,
                                  on("click", () => openLayerDialog(def)),
                                ]}
                                title={`Source & API info for ${def.label}`}
                                aria-label={`Source and API info for ${def.label}`}
                              >
                                i
                              </button>
                            </div>
                          </div>

                          {def.id === "road-conditions" &&
                          enabled.has("road-conditions") ? (
                            <div mix={[roadKeyStyles]}>
                              <span>
                                <i style={{ background: "#16a34a" }} />
                                Bare
                              </span>
                              <span>
                                <i style={{ background: "#0284c7" }} />
                                Wet
                              </span>
                              <span>
                                <i style={{ background: "#d97706" }} />
                                Snow
                              </span>
                              <span>
                                <i style={{ background: "#2563eb" }} />
                                Icy
                              </span>
                              <span>
                                <i style={{ background: "#b91c1c" }} />
                                Closed
                              </span>
                            </div>
                          ) : null}

                          {def.id === "events" && enabled.has("events") ? (
                            <div mix={[inlineControlsStyles]}>
                              <div mix={[inlineRowStyles]}>
                                {(
                                  [
                                    ["", "All"],
                                    ["tech", "Tech"],
                                    ["council", "Council"],
                                  ] as const
                                ).map(([val, label]) => (
                                  <button
                                    key={val || "all"}
                                    type="button"
                                    aria-pressed={
                                      eventCategory === val ? "true" : "false"
                                    }
                                    mix={[
                                      textLinkBtnStyles,
                                      on("click", () => {
                                        eventCategory = val;
                                        void loadLayer("events");
                                      }),
                                    ]}
                                  >
                                    {label}
                                  </button>
                                ))}
                                <span mix={[mapMutedStyles]}>/</span>
                                <a
                                  href="/api/map/events.ics"
                                  target="_blank"
                                  rel="noopener noreferrer"
                                >
                                  All .ics
                                </a>
                                <a
                                  href="/api/map/events.ics?category=tech"
                                  target="_blank"
                                  rel="noopener noreferrer"
                                >
                                  Tech .ics
                                </a>
                                <a
                                  href="/api/map/events.ics?category=council"
                                  target="_blank"
                                  rel="noopener noreferrer"
                                >
                                  Council .ics
                                </a>
                              </div>
                            </div>
                          ) : null}

                          {def.id === "food-inspections" &&
                          enabled.has("food-inspections") ? (
                            <div mix={[inlineControlsStyles]}>
                              <Input
                                type="search"
                                placeholder="Filter premise or street…"
                                value={foodQuery}
                                mix={on<HTMLInputElement>("change", (e) => {
                                  foodQuery = e.currentTarget.value;
                                  void loadLayer("food-inspections");
                                })}
                              />
                              <div mix={[inlineRowStyles]}>
                                <button
                                  type="button"
                                  mix={[
                                    textLinkBtnStyles,
                                    on("click", () => {
                                      foodPage =
                                        foodPage > 1 ? foodPage - 1 : 1;
                                      void loadLayer("food-inspections");
                                    }),
                                  ]}
                                >
                                  Prev
                                </button>
                                <span mix={[mapMutedStyles]}>
                                  Page {foodPage}
                                </span>
                                <button
                                  type="button"
                                  mix={[
                                    textLinkBtnStyles,
                                    on("click", () => {
                                      foodPage += 1;
                                      void loadLayer("food-inspections");
                                    }),
                                  ]}
                                >
                                  Next
                                </button>
                              </div>
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </MapLayerAccordion>
                );
              })}
            </div>
          </details>

          <details>
            <summary>
              Metrobus bulletins{" "}
              <small>
                {tb && tb.route_notices.length > 0
                  ? `${tb.route_notices.length} active`
                  : bulletinCount > 0
                    ? `${bulletinCount}`
                    : "none"}
              </small>
            </summary>
            <div>
              {tb && tb.route_notices.length > 0
                ? tb.route_notices.map((n) => (
                    <div
                      key={`detour-${n.route}-${n.text}`}
                      mix={[detourNoteStyles]}
                    >
                      <strong>Route {n.route}</strong>
                      <span>{n.text}</span>
                    </div>
                  ))
                : null}
              {tb && tb.bulletins.length > 0 ? (
                tb.bulletins.map((b) => (
                  <div key={b.id} mix={[listItemStyles]}>
                    <strong>{b.title}</strong>
                    {b.updated_at ? (
                      <span mix={[mapMutedStyles]}>{b.updated_at}</span>
                    ) : null}
                    <span mix={[mapMutedStyles]}>
                      {b.body.length > 150
                        ? `${b.body.slice(0, 147)}…`
                        : b.body}
                    </span>
                  </div>
                ))
              ) : (
                <p mix={[mapMutedStyles]}>No bulletins loaded.</p>
              )}
              <div mix={[inlineRowStyles]} style={{ marginTop: "6px" }}>
                <button
                  type="button"
                  mix={[
                    textLinkBtnStyles,
                    on("click", () => openBulletinsDialog()),
                  ]}
                >
                  Source &amp; API
                </button>
                <a
                  href={
                    tb?.url ?? "https://www.metrobusmobile.com/bulletins.asp"
                  }
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ fontSize: "0.75rem" }}
                >
                  metrobusmobile.com
                </a>
              </div>
            </div>
          </details>

          {summary?.fuel && summary.fuel.products.length > 0 ? (
            <details>
              <summary>
                Fuel prices{" "}
                <small>
                  {regFuel ? `Reg ${regFuel.cents_per_litre.toFixed(1)}¢` : ""}
                </small>
              </summary>
              <div>
                {summary.fuel.products.map((p) => (
                  <div key={p.id} mix={[fuelRowStyles]}>
                    <span>{p.label.replace("Reg Self-Serve", "Regular")}</span>
                    <span>
                      <strong>{p.cents_per_litre.toFixed(1)}¢</strong>
                      {p.pdf_url ? (
                        <>
                          {" "}
                          <a
                            href={p.pdf_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            style={{ fontSize: "0.75rem" }}
                          >
                            PDF
                          </a>
                        </>
                      ) : null}
                    </span>
                  </div>
                ))}
                <div mix={[inlineRowStyles]} style={{ marginTop: "6px" }}>
                  <button
                    type="button"
                    mix={[
                      textLinkBtnStyles,
                      on("click", () => openFuelDialog()),
                    ]}
                  >
                    Source &amp; API
                  </button>
                  <a
                    href="http://www.pub.nl.ca/"
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ fontSize: "0.75rem" }}
                  >
                    pub.nl.ca
                  </a>
                </div>
              </div>
            </details>
          ) : null}

          <details
            open={inspectorOpen ? true : undefined}
            mix={on("toggle", (e) => {
              inspectorOpen = e.currentTarget.open;
              if (inspectorOpen && !payloads.has(inspectLayer)) {
                void loadLayer(inspectLayer);
              }
            })}
          >
            <summary>
              Inspector{" "}
              <small>
                {LAYERS.find((l) => l.id === inspectLayer)?.shortLabel ?? ""}
              </small>
            </summary>
            <div>
              <div mix={[inlineRowStyles]} style={{ marginBottom: "8px" }}>
                {LAYERS.filter((l) => l.geometry !== "raster").map((l) => (
                  <button
                    key={l.id}
                    type="button"
                    aria-pressed={inspectLayer === l.id ? "true" : "false"}
                    mix={[
                      textLinkBtnStyles,
                      on("click", () => {
                        inspectLayer = l.id;
                        if (!payloads.has(l.id)) void loadLayer(l.id);
                        void handle.update();
                      }),
                    ]}
                  >
                    {l.shortLabel}
                  </button>
                ))}
              </div>
              {loading.has(inspectLayer) ? (
                <p mix={[mapMutedStyles]}>Loading {inspectLayer}…</p>
              ) : inspected ? (
                <>
                  <p mix={[mapMutedStyles]}>
                    {inspected.geojson.features.length} features on map
                    {inspected.credit ? ` - ${inspected.credit}` : ""}
                  </p>
                  {inspected.geojson.features.slice(0, 25).map((f) => {
                    const p = f.properties;
                    const pt = firstPointOf(f.geometry);
                    const def = LAYERS.find((l) => l.id === inspectLayer);
                    return (
                      <div key={String(p.id || p.title)} mix={[listItemStyles]}>
                        <div mix={[inspectorRowHeadStyles]}>
                          {renderFeatureGlyph(def, p)}
                          <strong mix={[inspectorTitleStyles]}>
                            {String(p.title || "")}
                          </strong>
                          {pt ? (
                            <button
                              type="button"
                              mix={[
                                panelToggleBtnStyles,
                                on("click", () => flyTo(pt[0], pt[1], 14)),
                              ]}
                            >
                              Focus
                            </button>
                          ) : null}
                        </div>
                        <div mix={[inspectorMetaStyles]}>
                          {p.subtitle ? (
                            <span mix={[mapMutedStyles]}>
                              {String(p.subtitle)}
                            </span>
                          ) : null}
                          {p.detail ? (
                            <span mix={[mapMutedStyles]}>
                              {String(p.detail)}
                            </span>
                          ) : null}
                          {p.url ? (
                            <a
                              href={String(p.url)}
                              target="_blank"
                              rel="noopener noreferrer"
                              style={{ fontSize: "0.75rem" }}
                            >
                              Source
                            </a>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </>
              ) : (
                <p mix={[mapMutedStyles]}>
                  Pick a layer above to inspect its records.
                </p>
              )}
            </div>
          </details>

          <details>
            <summary>More</summary>
            <div>
              <nav mix={[mapLinkListStyles]} aria-label="More">
                <a href={config.plowOrigin}>Where the Plow</a>
                <a href={config.apiOrigin}>Public API</a>
                <a href="https://github.com/jackharrhy/harrhy/tree/main/apps/hub">
                  Source code
                </a>
              </nav>
              <h2>About</h2>
              <p mix={[mapMutedStyles]}>
                Built by <a href="https://jackharrhy.dev">Jack Harrhy</a> on the
                same Map Kit as Where the Plow. Click any layer&apos;s{" "}
                <em>i</em> button for its api.harrhy.xyz endpoint and upstream
                source. Map data © OpenStreetMap contributors, basemap © CARTO.
              </p>
            </div>
          </details>
        </MapFloatingPanel>

        <MapSourceDialog
          data={dialogData}
          onClose={() => {
            dialogData = null;
            void handle.update();
          }}
        />
      </>
    );
  };
}

const rootEl = document.getElementById("map-root");
if (rootEl) {
  const config = readJsonScript<MapConfig>("map-config") ?? {
    apiOrigin: "https://api.harrhy.xyz",
    plowOrigin: "https://plow.harrhy.xyz",
  };
  mountClientRoot(rootEl, () => <CivicMapApp config={config} />);
}
