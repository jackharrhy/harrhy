import { createTheme } from "@pitlane/theme";
import * as s from "@pitlane/theme/schema";
import { css } from "remix/component";
import { defaultSpaceUnit, space } from "./spacing.ts";

/** Semantic values and part recipes. Surfaces and images are deliberately separate. */
export interface ThemeTokens {
  colorScheme: "light" | "dark";
  canvas: string;
  surface: string;
  elevated: string;
  ink: string;
  muted: string;
  border: string;
  controlBorder: string;
  hoverSurface: string;
  selectedSurface: string;
  selectedInk: string;
  disabledSurface: string;
  popupOffset: string;
  tableBorder: string;
  tableSurface: string;
  tableContainerSurface: string;
  tableStripe: string;
  tableTextSize: string;
  tableHeaderTextSize: string;
  tableCellPadding: string;
  tableColumnBorder: string;
  tableHeader: string;
  tableHeaderImage: string;
  tableHeaderShadow: string;
  popupRadius: string;
  popupPadding: string;
  optionRadius: string;
  optionGap: string;
  buttonBorder: string;
  buttonPrimaryBorder: string;
  buttonHeight: string;
  buttonPadding: string;
  buttonTextSize: string;
  controlTextSize: string;
  labelSize: string;
  labelWeight: string;
  labelTransform: string;
  labelTracking: string;
  fieldGap: string;
  accent: string;
  onAccent: string;
  focus: string;
  danger: string;
  onDanger: string;
  dangerSurface: string;
  success: string;
  successSurface: string;
  fontDisplay: string;
  fontUi: string;
  fontDetail: string;
  fontMono: string;
  fontDisplayVariation: string;
  fontDisplayOpticalSizing: string;
  textSize: string;
  lineHeight: string;
  space: string;
  spaceUnit?: string;
  controlHeight: string;
  controlPadding: string;
  controlRadius: string;
  borderWidth: string;
  panelRadius: string;
  panelPadding: string;
  panelImage: string;
  buttonImage: string;
  buttonShadow: string;
  buttonWeight: string;
  controlShadow: string;
  overlayShadow: string;
  motion: string;
}

export const cleanTheme: Readonly<ThemeTokens> = {
  colorScheme: "light",
  canvas: "#f6f7f8",
  surface: "#ffffff",
  elevated: "#ffffff",
  ink: "#192126",
  muted: "#536169",
  border: "#d8dfe2",
  controlBorder: "#7d8b94",
  hoverSurface: "#edf0f2",
  selectedSurface: "#dfe9ed",
  selectedInk: "#243f4d",
  disabledSurface: "#edf0f2",
  popupOffset: "0.375rem",
  tableBorder: "var(--hui-border)",
  tableSurface: "var(--hui-surface)",
  tableContainerSurface: "var(--hui-table-surface)",
  tableStripe: "transparent",
  tableTextSize: "0.875rem",
  tableHeaderTextSize: "inherit",
  tableCellPadding: `${space(1.25)} ${space(1.5)}`,
  tableColumnBorder: "0 solid transparent",
  tableHeader: "var(--hui-surface)",
  tableHeaderImage: "none",
  tableHeaderShadow: "none",
  popupRadius: "0.625rem",
  popupPadding: space(0.75),
  optionRadius: "0.375rem",
  optionGap: space(0.25),
  buttonBorder: "var(--hui-control-border)",
  buttonPrimaryBorder: "var(--hui-button-border)",
  buttonHeight: "var(--hui-control-height)",
  buttonPadding: "var(--hui-control-padding)",
  buttonTextSize: "inherit",
  controlTextSize: "inherit",
  labelSize: "inherit",
  labelWeight: "600",
  labelTransform: "none",
  labelTracking: "normal",
  fieldGap: space(1),
  accent: "#243f4d",
  onAccent: "#ffffff",
  focus: "#006c9c",
  danger: "#a3202c",
  onDanger: "#ffffff",
  dangerSurface: "#fff0f1",
  success: "#17613c",
  successSurface: "#eaf6ee",
  fontDisplay: "var(--hui-font-ui)",
  fontUi: "system-ui, sans-serif",
  fontDetail: "var(--hui-font-ui)",
  fontMono: "ui-monospace, monospace",
  fontDisplayVariation: "normal",
  fontDisplayOpticalSizing: "auto",
  textSize: "1rem",
  lineHeight: "1.5",
  space: space(1.5),
  controlHeight: "2.25rem",
  controlPadding: `${space(0.75)} ${space(1.25)}`,
  controlRadius: "0.375rem",
  borderWidth: "1px",
  panelRadius: "0.5rem",
  panelPadding: space(2),
  panelImage: "none",
  buttonImage: "none",
  buttonShadow: "none",
  buttonWeight: "600",
  controlShadow: "none",
  overlayShadow: "0 0.5rem 1.5rem rgb(25 33 38 / 0.14)",
  motion: "120ms",
};

/** Composition happens in data, not by relying on mix array cascade order. */
export function composeTheme(
  base: Readonly<ThemeTokens>,
  ...overrides: Partial<ThemeTokens>[]
): ThemeTokens {
  return Object.assign({}, base, ...overrides);
}

const contract = {
  colorScheme: ["colorScheme", s.any()],
  canvas: ["canvas", s.color()],
  surface: ["surface", s.color()],
  elevated: ["elevated", s.color()],
  ink: ["ink", s.color()],
  muted: ["muted", s.color()],
  border: ["border", s.color()],
  control: {
    border: ["controlBorder", s.color()],
    textSize: ["controlTextSize", s.dimension()],
    height: ["controlHeight", s.dimension()],
    padding: ["controlPadding", s.any()],
    radius: ["controlRadius", s.dimension()],
    shadow: ["controlShadow", s.any()],
  },
  hoverSurface: ["hoverSurface", s.color()],
  selectedSurface: ["selectedSurface", s.color()],
  selectedInk: ["selectedInk", s.color()],
  disabledSurface: ["disabledSurface", s.color()],
  popup: {
    offset: ["popupOffset", s.dimension()],
    radius: ["popupRadius", s.dimension()],
    padding: ["popupPadding", s.any()],
  },
  table: {
    border: ["tableBorder", s.color()],
    surface: ["tableSurface", s.color()],
    containerSurface: ["tableContainerSurface", s.color()],
    stripe: ["tableStripe", s.color()],
    textSize: ["tableTextSize", s.any()],
    headerTextSize: ["tableHeaderTextSize", s.any()],
    cellPadding: ["tableCellPadding", s.any()],
    columnBorder: ["tableColumnBorder", s.any()],
    header: ["tableHeader", s.color()],
    headerImage: ["tableHeaderImage", s.any()],
    headerShadow: ["tableHeaderShadow", s.any()],
  },
  option: {
    radius: ["optionRadius", s.dimension()],
    gap: ["optionGap", s.dimension()],
  },
  button: {
    border: ["buttonBorder", s.color()],
    primaryBorder: ["buttonPrimaryBorder", s.color()],
    height: ["buttonHeight", s.dimension()],
    padding: ["buttonPadding", s.any()],
    textSize: ["buttonTextSize", s.dimension()],
    image: ["buttonImage", s.any()],
    shadow: ["buttonShadow", s.any()],
    weight: ["buttonWeight", s.any()],
  },
  label: {
    size: ["labelSize", s.dimension()],
    weight: ["labelWeight", s.any()],
    transform: ["labelTransform", s.any()],
    tracking: ["labelTracking", s.any()],
  },
  field: {
    gap: ["fieldGap", s.dimension()],
  },
  accent: ["accent", s.color()],
  onAccent: ["onAccent", s.color()],
  focus: ["focus", s.color()],
  danger: ["danger", s.color()],
  onDanger: ["onDanger", s.color()],
  dangerSurface: ["dangerSurface", s.color()],
  success: ["success", s.color()],
  successSurface: ["successSurface", s.color()],
  font: {
    display: ["fontDisplay", s.any()],
    ui: ["fontUi", s.any()],
    detail: ["fontDetail", s.any()],
    mono: ["fontMono", s.any()],
    displayVariation: ["fontDisplayVariation", s.any()],
    displayOpticalSizing: ["fontDisplayOpticalSizing", s.any()],
  },
  textSize: ["textSize", s.dimension()],
  lineHeight: ["lineHeight", s.any()],
  space: ["space", s.dimension()],
  spaceUnit: ["spaceUnit", s.dimension()],
  borderWidth: ["borderWidth", s.dimension()],
  panel: {
    radius: ["panelRadius", s.dimension()],
    padding: ["panelPadding", s.any()],
    image: ["panelImage", s.any()],
  },
  overlayShadow: ["overlayShadow", s.any()],
  motion: ["motion", s.duration()],
} as const;

type Leaf = readonly [keyof ThemeTokens, s.TokenSchema];
type Contract = { readonly [key: string]: Leaf | Contract };
type Schema<C> = {
  [K in keyof C]: C[K] extends Leaf ? C[K][1] : Schema<C[K]>;
};
type Values<C> = {
  [K in keyof C]: C[K] extends Leaf
    ? Required<ThemeTokens>[C[K][0]]
    : Values<C[K]>;
};
type Patch<C> = {
  [K in keyof C]?: C[K] extends Leaf ? ThemeTokens[C[K][0]] : Patch<C[K]>;
};

function isLeaf(node: Leaf | Contract): node is Leaf {
  return Array.isArray(node);
}

function mapContract(branch: Contract, leaf: (entry: Leaf) => unknown): object {
  return Object.fromEntries(
    Object.entries(branch).map(([key, node]) => [
      key,
      isLeaf(node) ? leaf(node) : mapContract(node, leaf),
    ]),
  );
}

const schema = mapContract(contract, ([, validator]) => validator) as Schema<
  typeof contract
>;

function toValues(theme: Readonly<ThemeTokens>) {
  const { spaceUnit = defaultSpaceUnit } = theme;
  const values = { ...theme, spaceUnit };
  return mapContract(contract, ([key]) => values[key]) as Values<
    typeof contract
  >;
}

const base = createTheme({
  schema: { hui: schema },
  tokens: { hui: toValues(cleanTheme) },
});

/** Nested references shared by all Harrhy presets. */
export const tokens = base.token.hui;

export { space };

/** Extend a preset with a nested patch. References stay live in CSS. */
export function extendTheme(
  preset: Readonly<ThemeTokens>,
  patch:
    | Patch<typeof contract>
    | ((token: typeof tokens) => Patch<typeof contract>),
): ThemeTokens {
  const next = { ...preset };
  function apply(branch: Contract, values: object) {
    for (const [key, node] of Object.entries(branch)) {
      const value = Reflect.get(values, key);
      if (value === undefined) continue;
      if (isLeaf(node)) Object.assign(next, { [node[0]]: value });
      else apply(node, value);
    }
  }
  apply(contract, typeof patch === "function" ? patch(tokens) : patch);
  return next;
}

function declarations(refs: object, values: object): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, ref] of Object.entries(refs)) {
    const value = Reflect.get(values, key);
    if (typeof ref === "string") result[ref.slice(4, -1)] = value;
    else Object.assign(result, declarations(ref, value));
  }
  return result;
}

export function themeStyles(theme: Readonly<ThemeTokens>) {
  const hui = toValues(theme);
  const compiled = base.extend({ tokens: { hui } });
  // Keep aliases live in the nearest Remix scope instead of resolving them with raw().
  return css(declarations(compiled.token.hui, hui));
}

export const graphiteTheme = extendTheme(cleanTheme, {
  font: {
    ui: "Inter, system-ui, sans-serif",
  },
  canvas: "#f5f3f0",
  surface: "#fbfaf8",
  ink: "#1d1b19",
  muted: "#6c665f",
  border: "#e7e4df",
  hoverSurface: "#f1eee9",
  selectedSurface: "#f0ede8",
  selectedInk: "#1d1b19",
  accent: "#1d1b19",
  focus: "#1d1b19",
  success: "#1f754d",
  control: {
    border: "#d5d0c8",
    radius: "0.25rem",
  },
  panel: {
    radius: "0.25rem",
  },
  textSize: "0.9375rem",
});

/** Standard preserves the base theme. Compact changes spacing, not typography or hit targets. */
export const densityOverrides = {
  standard: {},
  compact: {
    space: space(1),
    fieldGap: space(0.75),
    tableCellPadding: `${space(0.75)} ${space(1.25)}`,
  },
} as const satisfies Record<string, Partial<ThemeTokens>>;

// Table treatment follows Radio room utility headers and fine desktop list rules.
export const dialTheme = extendTheme(cleanTheme, {
  table: {
    border: "#7b878c",
    surface: "#f8fbfb",
    stripe: "#edf2f4",
    textSize: "0.8125rem",
    cellPadding: `${space(0.875)} ${space(1.25)}`,
    columnBorder: "1px solid #dce4e7",
    header: "#dce4e7",
    headerImage: "linear-gradient(#f8fbfb, #dce4e7)",
    headerShadow: "inset 0 1px #fff",
  },
  canvas: "#edf5f5",
  surface: "#f9fdfb",
  elevated: "#ffffff",
  ink: "#203a3c",
  muted: "#466367",
  border: "#98b6b7",
  control: {
    border: "#587c81",
    radius: "0.1875rem",
    shadow: "inset 0 1px 2px rgb(0 45 58 / 0.15)",
  },
  hoverSurface: "#e2f1ee",
  selectedSurface: "#c7e9e7",
  selectedInk: "#173c42",
  disabledSurface: "#e7efed",
  popup: {
    radius: "0.3125rem",
    padding: space(0.375),
  },
  option: {
    radius: "0.125rem",
  },
  accent: "#b5eff2",
  onAccent: "#173c42",
  focus: "#006579",
  panel: {
    radius: "0.3125rem",
    image:
      "repeating-linear-gradient(0deg, transparent 0 3px, rgb(35 94 99 / 0.045) 3px 4px)",
  },
  borderWidth: "1px",
  button: {
    weight: "700",
    image:
      "linear-gradient(180deg, rgb(255 255 255 / 0.65), transparent 55%, rgb(0 45 58 / 0.08))",
    shadow: "inset 0 1px 0 #fff, 0 2px 0 #79989a",
  },
});

/** Artbin app/ui/styles.ts: flat archive-catalog surfaces, not neobrutalism. */
export const brutalistTheme = extendTheme(cleanTheme, {
  canvas: "#f0f0f0",
  surface: "#ffffff",
  elevated: "#ffffff",
  ink: "#111111",
  muted: "#666666",
  border: "#cccccc",
  control: {
    border: "#888888",
    height: "2.125rem",
    padding: `${space(0.875)} ${space(1.25)}`,
    textSize: "0.875rem",
    radius: "0",
  },
  hoverSurface: "#eeeeee",
  selectedSurface: "#dddddd",
  selectedInk: "#111111",
  disabledSurface: "#f0f0f0",
  popup: {
    radius: "0",
    padding: space(0.5),
  },
  option: {
    radius: "0",
  },
  button: {
    border: "#222222",
    primaryBorder: "#111111",
    height: "2rem",
    padding: `${space(0.75)} ${space(1.5)}`,
    textSize: "0.875rem",
    weight: "400",
    shadow: "none",
  },
  accent: "#111111",
  onAccent: "#ffffff",
  focus: "#222222",
  danger: "#cc0000",
  dangerSurface: "#fff0f0",
  success: "#008700",
  successSurface: "#f0fff0",
  font: {
    display: '"Fraunces", Georgia, serif',
    ui: '"IBM Plex Sans", Arial, sans-serif',
    mono: '"IBM Plex Mono", "Courier New", monospace',
    detail: "var(--hui-font-mono)",
    displayVariation: '"SOFT" 30, "WONK" 1',
    displayOpticalSizing: "auto",
  },
  lineHeight: "1.45",
  space: space(1.25),
  label: {
    size: "0.75rem",
    weight: "500",
    transform: "uppercase",
    tracking: "0.025em",
  },
  field: {
    gap: space(0.75),
  },
  panel: {
    radius: "0",
    padding: space(2),
  },
  borderWidth: "1px",
  overlayShadow: "none",
});

/** Allo specimen paper, ink, and pink, with dark ink on the vivid accent. */
export const jelloTheme = extendTheme(cleanTheme, {
  canvas: "#fcfcfc",
  surface: "#fcfcfc",
  ink: "#111111",
  accent: "color(display-p3 1 0.1765 0.3333)",
  onAccent: "#111111",
  focus: "#a51139",
  font: {
    display: '"Allo", system-ui, sans-serif',
    ui: '"Allo", system-ui, sans-serif',
    displayVariation: '"ROND" 100',
  },
});

/** Sluggers blue scorebook palette; private font assets are host-owned and opt-in. */
export const sluggersTheme: Readonly<ThemeTokens> = extendTheme(cleanTheme, {
  colorScheme: "dark",
  canvas: "oklch(48.197% 0.17551 261.35)",
  surface: "#3b64a8",
  elevated: "#416aac",
  ink: "#ffffff",
  muted: "#d6e3fa",
  border: "rgb(155 181 225 / 0.55)",
  control: {
    border: "#bacfed",
    height: "2.25rem",
    textSize: "1rem",
    radius: "0.375rem",
  },
  hoverSurface: "rgb(142 170 215 / 0.2)",
  selectedSurface: "#486fb0",
  selectedInk: "#ffffff",
  disabledSurface: "#41629b",
  accent: "#fff1a1",
  onAccent: "#173866",
  focus: "#ffe77d",
  danger: "#ffc1c6",
  onDanger: "#173866",
  dangerSurface: "#58374d",
  success: "#a6f0c2",
  successSurface: "#234f53",
  font: {
    ui: '"SluggersCezanne", Arial, sans-serif',
    display: '"SluggersRodin", Arial, sans-serif',
    detail: '"SluggersCezanne", Arial, sans-serif',
  },
  textSize: "0.875rem",
  lineHeight: "1.45",
  button: {
    height: "2.25rem",
    textSize: "0.875rem",
  },
  panel: {
    radius: "0.75rem",
  },
  table: {
    cellPadding: `${space(1.25)} ${space(1.5)}`,
    header: "#3b64a8",
    surface: "#3b64a8",
    containerSurface: "transparent",
    textSize: "0.875rem",
    headerTextSize: "0.75rem",
  },
  space: space(1.25),
});

/** Garden paper-and-ink serif palette (Flexoki warm paper with orange accent). */
export const gardenTheme: Readonly<ThemeTokens> = extendTheme(cleanTheme, {
  canvas: "#fffcf0",
  surface: "#fffcf0",
  elevated: "#f2f0e5",
  ink: "#100f0f",
  muted: "#878580",
  border: "#cecdc3",
  control: {
    border: "#9f9d96",
    radius: "0.375rem",
  },
  hoverSurface: "#f2f0e5",
  selectedSurface: "#fce9d8",
  selectedInk: "#100f0f",
  disabledSurface: "#f2f0e5",
  accent: "#da702c",
  onAccent: "#fffcf0",
  focus: "#ea580c",
  danger: "#c03e35",
  onDanger: "#fffcf0",
  dangerSurface: "#fcebeb",
  font: {
    display: 'ui-serif, Georgia, Cambria, "Times New Roman", Times, serif',
    ui: 'ui-serif, Georgia, Cambria, "Times New Roman", Times, serif',
    detail:
      'ui-sans-serif, system-ui, sans-serif, "Apple Color Emoji", "Segoe UI Emoji"',
    mono: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace',
  },
});

/** Silicon Harbour sharp-edged cobalt-and-white palette (0px radii, flat 1px borders, zero shadows). */
export const harbourTheme: Readonly<ThemeTokens> = extendTheme(cleanTheme, {
  colorScheme: "light",
  canvas: "oklch(1 0 0)",
  surface: "oklch(1 0 0)",
  elevated: "oklch(0.953534 0.021948 263.192)",
  ink: "oklch(0.444163 0.191072 265.855)",
  muted: "oklch(0.554761 0.19316 267.205)",
  border: "oklch(0.754361 0.125239 265.453)",
  hoverSurface: "oklch(0.953534 0.021948 263.192)",
  selectedSurface: "oklch(0.905198 0.04555 264.925)",
  selectedInk: "oklch(0.384046 0.16601 266.154)",
  disabledSurface: "oklch(0.953534 0.021948 263.192)",
  accent: "oklch(0.491771 0.2018 266.128)",
  onAccent: "oklch(1 0 0)",
  focus: "oklch(0.617139 0.179734 268.242)",
  control: {
    border: "oklch(0.687251 0.155366 269.728)",
    radius: "0",
    shadow: "none",
  },
  panel: {
    radius: "0",
  },
  popup: {
    radius: "0",
  },
  option: {
    radius: "0",
  },
  button: {
    shadow: "none",
  },
  overlayShadow: "none",
  borderWidth: "1px",
  font: {
    display: '"Inter", ui-sans-serif, system-ui, sans-serif',
    ui: '"Inter", ui-sans-serif, system-ui, sans-serif',
    detail: '"Inter", ui-sans-serif, system-ui, sans-serif',
  },
});

/** Where the Plow: night-slate surfaces for a full-bleed winter map, sky-blue accent. */
export const plowTheme: Readonly<ThemeTokens> = extendTheme(cleanTheme, {
  colorScheme: "light",
  canvas: "#f2efe9",
  surface: "#ffffff",
  elevated: "#ffffff",
  ink: "#1f2933",
  muted: "#5f6b76",
  border: "#d9dde1",
  hoverSurface: "#f3f5f7",
  selectedSurface: "#e6eef8",
  selectedInk: "#1d4ed8",
  disabledSurface: "#f3f5f7",
  accent: "#1d4ed8",
  onAccent: "#ffffff",
  focus: "#2563eb",
  control: {
    border: "#c3c9cf",
    radius: "0",
    shadow: "none",
  },
  panel: {
    radius: "0",
  },
  popup: {
    radius: "0",
  },
  option: {
    radius: "0",
  },
  button: {
    shadow: "none",
  },
  overlayShadow: "0 1px 3px rgb(0 0 0 / 0.18)",
  textSize: "0.875rem",
});

const displayTypography = {
  fontFamily: "var(--hui-font-display)",
  fontVariationSettings: "var(--hui-font-display-variation)",
  fontOpticalSizing: "var(--hui-font-display-optical-sizing)",
};
/** Short expressive headings/callouts, never a long-reading body default. */
export const displayStyles = css(displayTypography);

export type SiteThemePreset = "clean" | "paper" | "ink" | "harbour";
export type SiteThemeFontPair =
  | "editorial"
  | "modern-sans"
  | "studio-mono"
  | "classic-serif";
export type SiteThemeRadius = "0" | "4px" | "8px" | "12px";
export type SiteThemeBorders = "subtle" | "crisp" | "none";
export type SiteThemeDensity = "compact" | "standard" | "airy";

export type SiteThemePageWidth = "compact" | "narrow" | "standard" | "wide";

export const SITE_THEME_PAGE_WIDTHS: Readonly<
  Record<SiteThemePageWidth, { label: string; value: string }>
> = {
  compact: { label: "XS", value: "360px" },
  narrow: { label: "S", value: "600px" },
  standard: { label: "M", value: "65ch" },
  wide: { label: "L", value: "960px" },
};

export interface SiteThemeTokens {
  preset?: SiteThemePreset;
  accent?: string;
  canvas?: string;
  surface?: string;
  ink?: string;
  fontPair?: SiteThemeFontPair;
  radius?: SiteThemeRadius;
  borders?: SiteThemeBorders;
  density?: SiteThemeDensity;
  pageWidth?: SiteThemePageWidth;
}

export const SITE_THEME_FONT_PAIRS: Readonly<
  Record<
    SiteThemeFontPair,
    { label: string; display: string; ui: string; mono: string }
  >
> = {
  editorial: {
    label: "Editorial",
    display: 'ui-serif, Georgia, Cambria, "Times New Roman", Times, serif',
    ui: '"Inter", ui-sans-serif, system-ui, sans-serif',
    mono: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
  },
  "modern-sans": {
    label: "Modern Sans",
    display: '"Inter", ui-sans-serif, system-ui, sans-serif',
    ui: '"Inter", ui-sans-serif, system-ui, sans-serif',
    mono: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
  },
  "studio-mono": {
    label: "Studio Mono",
    display: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
    ui: '"Inter", ui-sans-serif, system-ui, sans-serif',
    mono: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
  },
  "classic-serif": {
    label: "Classic Serif",
    display: 'ui-serif, Georgia, Cambria, "Times New Roman", Times, serif',
    ui: 'ui-serif, Georgia, Cambria, "Times New Roman", Times, serif',
    mono: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
  },
};

export const SITE_THEME_PRESETS: Readonly<
  Record<
    SiteThemePreset,
    {
      label: string;
      canvas: string;
      surface: string;
      ink: string;
      border: string;
      accent: string;
      colorScheme: "light" | "dark";
    }
  >
> = {
  clean: {
    label: "Clean",
    canvas: "#f7f7f8",
    surface: "#ffffff",
    ink: "#17171b",
    border: "#d8d8de",
    accent: "oklch(0.49 0.18 264)",
    colorScheme: "light",
  },
  paper: {
    label: "Paper",
    canvas: "#fffcf0",
    surface: "#f7f4e8",
    ink: "#100f0f",
    border: "#cecdc3",
    accent: "#da702c",
    colorScheme: "light",
  },
  ink: {
    label: "Ink",
    canvas: "#121316",
    surface: "#1a1c21",
    ink: "#eef0f4",
    border: "#2e323b",
    accent: "oklch(0.74 0.16 205)",
    colorScheme: "dark",
  },
  harbour: {
    label: "Harbour",
    canvas: "oklch(1 0 0)",
    surface: "oklch(0.96 0.02 263)",
    ink: "oklch(0.44 0.19 266)",
    border: "oklch(0.75 0.12 265)",
    accent: "oklch(0.49 0.20 266)",
    colorScheme: "light",
  },
};

export const SITE_THEME_ACCENT_SWATCHES: readonly {
  label: string;
  value: string;
}[] = [
  { label: "Harbour Blue", value: "oklch(0.49 0.20 266)" },
  { label: "Flexoki Orange", value: "#da702c" },
  { label: "Riso Plum", value: "#494566" },
  { label: "Forest", value: "oklch(0.48 0.13 155)" },
  { label: "Crimson", value: "oklch(0.52 0.19 22)" },
  { label: "Cyan", value: "oklch(0.68 0.15 205)" },
];

const SAFE_CSS_COLOR_RE =
  /^(#[0-9a-fA-F]{3,8}|oklch\([0-9.% /+-]+\)|hsl\([0-9.% ,/+-]+\)|rgb\([0-9.% ,/+-]+\))$/;

function cleanColor(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return SAFE_CSS_COLOR_RE.test(trimmed) ? trimmed : undefined;
}

export function parseSiteThemeTokens(raw: unknown): SiteThemeTokens {
  let obj: unknown = raw;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return {};
    try {
      obj = JSON.parse(trimmed);
    } catch {
      return {};
    }
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return {};
  const rec = obj as Record<string, unknown>;
  const out: SiteThemeTokens = {};
  if (
    rec.preset === "clean" ||
    rec.preset === "paper" ||
    rec.preset === "ink" ||
    rec.preset === "harbour"
  ) {
    out.preset = rec.preset;
  }
  const accent = cleanColor(rec.accent);
  if (accent) out.accent = accent;
  const canvas = cleanColor(rec.canvas);
  if (canvas) out.canvas = canvas;
  const surface = cleanColor(rec.surface);
  if (surface) out.surface = surface;
  const ink = cleanColor(rec.ink);
  if (ink) out.ink = ink;
  if (
    rec.fontPair === "editorial" ||
    rec.fontPair === "modern-sans" ||
    rec.fontPair === "studio-mono" ||
    rec.fontPair === "classic-serif"
  ) {
    out.fontPair = rec.fontPair;
  }
  if (
    rec.radius === "0" ||
    rec.radius === "4px" ||
    rec.radius === "8px" ||
    rec.radius === "12px"
  ) {
    out.radius = rec.radius;
  }
  if (
    rec.borders === "subtle" ||
    rec.borders === "crisp" ||
    rec.borders === "none"
  ) {
    out.borders = rec.borders;
  }
  if (
    rec.density === "compact" ||
    rec.density === "standard" ||
    rec.density === "airy"
  ) {
    out.density = rec.density;
  }
  if (
    rec.pageWidth === "compact" ||
    rec.pageWidth === "narrow" ||
    rec.pageWidth === "standard" ||
    rec.pageWidth === "wide"
  ) {
    out.pageWidth = rec.pageWidth;
  }
  return out;
}

export function resolveSiteTheme(
  siteTokens: SiteThemeTokens,
): Readonly<ThemeTokens> {
  const basePreset = siteTokens.preset
    ? SITE_THEME_PRESETS[siteTokens.preset]
    : null;
  const baseTheme =
    siteTokens.preset === "paper"
      ? gardenTheme
      : siteTokens.preset === "harbour"
        ? harbourTheme
        : cleanTheme;
  const fonts = siteTokens.fontPair
    ? SITE_THEME_FONT_PAIRS[siteTokens.fontPair]
    : null;
  return extendTheme(baseTheme, {
    ...(basePreset
      ? {
          colorScheme: basePreset.colorScheme,
          canvas: basePreset.canvas,
          surface: basePreset.surface,
          ink: basePreset.ink,
          border: basePreset.border,
          accent: basePreset.accent,
        }
      : {}),
    ...(siteTokens.canvas ? { canvas: siteTokens.canvas } : {}),
    ...(siteTokens.surface ? { surface: siteTokens.surface } : {}),
    ...(siteTokens.ink ? { ink: siteTokens.ink } : {}),
    ...(siteTokens.accent
      ? { accent: siteTokens.accent, focus: siteTokens.accent }
      : {}),
    ...(siteTokens.radius
      ? {
          control: { radius: siteTokens.radius },
          panel: { radius: siteTokens.radius },
          popup: { radius: siteTokens.radius },
          option: { radius: siteTokens.radius },
        }
      : {}),
    ...(siteTokens.borders === "none"
      ? { borderWidth: "0px" }
      : siteTokens.borders === "crisp"
        ? { borderWidth: "1.5px" }
        : siteTokens.borders === "subtle"
          ? { borderWidth: "1px" }
          : {}),
    ...(fonts
      ? {
          font: {
            display: fonts.display,
            ui: fonts.ui,
            detail: fonts.ui,
            mono: fonts.mono,
          },
        }
      : {}),
  });
}

/**
 * Emits CSS custom properties for a site's vibe tokens so both SSR and
 * live client-side preview updates share one canonical token map.
 */
export function siteThemeCssVars(
  siteTokens: SiteThemeTokens,
): Record<string, string> {
  if (Object.keys(siteTokens).length === 0) return {};
  const preset = siteTokens.preset
    ? SITE_THEME_PRESETS[siteTokens.preset]
    : null;
  const fonts = siteTokens.fontPair
    ? SITE_THEME_FONT_PAIRS[siteTokens.fontPair]
    : null;
  const vars: Record<string, string> = {};
  const canvas = siteTokens.canvas ?? preset?.canvas;
  const surface = siteTokens.surface ?? preset?.surface;
  const ink = siteTokens.ink ?? preset?.ink;
  const accent = siteTokens.accent ?? preset?.accent;
  if (canvas) {
    vars["--site-canvas"] = canvas;
    vars["--hui-canvas"] = canvas;
  }
  if (surface) {
    vars["--site-surface"] = surface;
    vars["--hui-surface"] = surface;
  }
  if (ink) {
    vars["--site-ink"] = ink;
    vars["--hui-ink"] = ink;
  }
  if (accent) {
    vars["--site-accent"] = accent;
    vars["--hui-accent"] = accent;
  }
  if (preset?.border) {
    vars["--site-border"] = preset.border;
    vars["--hui-border"] = preset.border;
  }
  if (fonts) {
    vars["--site-font-display"] = fonts.display;
    vars["--site-font-ui"] = fonts.ui;
    vars["--site-font-mono"] = fonts.mono;
    vars["--hui-font-display"] = fonts.display;
    vars["--hui-font-ui"] = fonts.ui;
    vars["--hui-font-mono"] = fonts.mono;
  }
  if (siteTokens.radius) {
    vars["--site-radius"] = siteTokens.radius;
    vars["--hui-control-radius"] = siteTokens.radius;
    vars["--hui-panel-radius"] = siteTokens.radius;
  }
  if (siteTokens.borders) {
    vars["--site-border-width"] =
      siteTokens.borders === "none"
        ? "0px"
        : siteTokens.borders === "crisp"
          ? "1.5px"
          : "1px";
  }
  if (siteTokens.density) {
    vars["--site-density"] =
      siteTokens.density === "compact"
        ? "0.85"
        : siteTokens.density === "airy"
          ? "1.2"
          : "1";
  }
  if (siteTokens.pageWidth) {
    vars["--site-max-width"] =
      SITE_THEME_PAGE_WIDTHS[siteTokens.pageWidth].value;
  }
  return vars;
}

export const themeRoot = css({
  boxSizing: "border-box",
  "& *, & *::before, & *::after": {
    boxSizing: "border-box",
  },
  colorScheme: "var(--hui-color-scheme)",
  color: "var(--hui-ink)",
  backgroundColor: "var(--hui-canvas)",
  fontFamily: "var(--hui-font-ui)",
  fontSize: "var(--hui-text-size)",
  fontOpticalSizing: "auto",
  fontVariationSettings: "normal",
  "& h1, & h2, & h3": displayTypography,
  lineHeight: "var(--hui-line-height)",
  accentColor: "var(--hui-accent)",
  caretColor: "var(--hui-ink)",
  "& ::selection": {
    background: "var(--hui-accent)",
    color: "var(--hui-on-accent)",
  },
  "@media (prefers-reduced-motion: reduce)": { "--hui-motion": "0ms" },
});
