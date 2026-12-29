import { AnalyticsBody } from "@harrhy/ui/analytics";
import {
  BaseballField,
  BaseballScoreboard,
  type FieldPlayer,
} from "@harrhy/ui/baseball";
import { brandTileSvg } from "@harrhy/ui/brand-tile";
import { CodeBlock, type CodeToken } from "@harrhy/ui/code";
import { highlightCode } from "@harrhy/ui/highlight";
import { Icon, type IconName } from "@harrhy/ui/icons";
import {
  Badge,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  Breadcrumbs,
  BreadcrumbSeparator,
  Button,
  ButtonLink,
  Checkbox,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Field,
  Heading,
  Inline,
  Input,
  Notice,
  Panel,
  Progress,
  Range,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
  Text,
  Textarea,
} from "@harrhy/ui/native";
import { Pagination } from "@harrhy/ui/pagination";
import { space } from "@harrhy/ui/spacing";
import {
  CollectionToolbar,
  StudioMainPane,
  StudioSegmentedControl,
  StudioShell,
  StudioSidebarNav,
  StudioStatusPill,
  studioTopCrumbStyles,
  studioTopSlashStyles,
  type StudioNavSection,
} from "@harrhy/ui/studio";
import {
  composeTheme,
  densityOverrides,
  themeStyles,
  tokens,
} from "@harrhy/ui/theme";
import { css, type Handle, type RemixNode } from "remix/component";
import {
  AccordionDemoIsland,
  BaseballFieldDemoIsland,
  ComboboxDemoIsland,
  CopyButtonIsland,
  DialogDemoIsland,
  MenuDemoIsland,
  PopoverDemoIsland,
  RangeDemoIsland,
  SelectDemoIsland,
  TabsDemoIsland,
  ToastDemoIsland,
  TooltipDemoIsland,
} from "../../client/ui-islands.tsx";
import { DomainSwitcher } from "../domain-switcher.tsx";
import {
  FIXTURE_ENTITIES,
  SAMPLE_ANALYTICS,
  SHOWCASE_COMPONENTS,
  SHOWCASE_COMPONENT_BY_SLUG,
  SHOWCASE_THEMES,
  type ShowcaseComponentMeta,
  type ShowcaseComponentSlug,
  type ShowcaseDensity,
  type ShowcaseThemeId,
} from "./fixtures.ts";
import {
  buildComponentPrompt,
  buildGroupPrompt,
  buildImportSnippet,
  buildRootUiPrompt,
  entriesForComponent,
  entriesForGroup,
} from "./llms.ts";
import {
  brandLinkStyles,
  buildShowcaseQuery,
  compactGraphiteTheme,
  formGridStyles,
  resolveShowcaseTheme,
  sectionCardStyles,
  ShowcaseDocument,
  ShowcasePageShell,
} from "./shell.tsx";
import type { UiCatalogEntry } from "./ui-catalog.gen.ts";

const highlightedCache = new Map<string, readonly CodeToken[]>();

function tokensFor(
  source: string,
  language: string,
  colorScheme: "light" | "dark",
): readonly CodeToken[] {
  const theme = colorScheme === "dark" ? "github-dark" : "github-light";
  const key = `${theme}\u0000${language}\u0000${source}`;
  let cached = highlightedCache.get(key);
  if (!cached) {
    cached = highlightCode(source, { language, theme });
    highlightedCache.set(key, cached);
  }
  return cached;
}

const pageContainerStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: space(2.5),
  maxWidth: "66rem",
  width: "100%",
});

const pageHeaderStyles = css({
  display: "flex",
  alignItems: "flex-start",
  justifyContent: "space-between",
  gap: space(2),
  flexWrap: "wrap",
  paddingBottom: space(1.5),
  borderBottom: `1px solid ${tokens.border}`,
});

const pageHeaderTextStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: space(0.5),
  minWidth: 0,
  flex: "1 1 20rem",
});

const pageTitleStyles = css({
  margin: 0,
  fontFamily: tokens.font.display,
  fontSize: "1.6rem",
  fontWeight: 700,
  letterSpacing: "-0.025em",
  lineHeight: 1.2,
  color: tokens.ink,
});

const pageSummaryStyles = css({
  margin: 0,
  fontSize: "0.925rem",
  color: tokens.muted,
  lineHeight: 1.5,
  maxWidth: "46rem",
});

const pageHeaderActionsStyles = css({
  display: "flex",
  alignItems: "center",
  gap: space(0.75),
  flexShrink: 0,
});

const inlineMetaLinksStyles = css({
  display: "flex",
  alignItems: "center",
  gap: space(1.5),
  flexWrap: "wrap",
  marginTop: space(0.5),
  fontSize: "0.84rem",
});

const subtleLinkStyles = css({
  color: tokens.accent,
  textDecoration: "none",
  fontWeight: 500,
  "&:hover": {
    textDecoration: "underline",
  },
});

const sourceLinkBtnStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: "0.3rem",
  minHeight: tokens.control.height,
  padding: tokens.control.padding,
  fontFamily: tokens.font.ui,
  fontSize: tokens.button.textSize,
  fontWeight: 500,
  color: tokens.muted,
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  borderRadius: tokens.control.radius,
  textDecoration: "none",
  whiteSpace: "nowrap",
  "&:hover": {
    color: tokens.ink,
    borderColor: tokens.control.border,
  },
});

const galleryGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
  gap: space(1.5),
  "@media (max-width: 68rem)": {
    gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
  },
  "@media (max-width: 42rem)": {
    gridTemplateColumns: "1fr",
  },
});

const galleryTileStyles = css({
  display: "flex",
  flexDirection: "column",
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  borderRadius: tokens.panel.radius,
  textDecoration: "none",
  color: tokens.ink,
  overflow: "hidden",
  transition: "border-color 140ms ease, box-shadow 140ms ease",
  "&:hover": {
    borderColor: tokens.accent,
    boxShadow: "0 2px 10px rgba(0, 0, 0, 0.05)",
  },
});

const galleryPreviewBoxStyles = css({
  height: "6.75rem",
  padding: space(1.25),
  background: tokens.canvas,
  borderBottom: `1px solid ${tokens.border}`,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  overflow: "hidden",
  pointerEvents: "none",
  userSelect: "none",
});

const galleryTileBodyStyles = css({
  padding: `${space(1.25)} ${space(1.5)}`,
  display: "flex",
  flexDirection: "column",
  gap: "0.25rem",
});

const galleryTileTitleStyles = css({
  fontFamily: tokens.font.display,
  fontWeight: 600,
  fontSize: "0.92rem",
  color: tokens.ink,
});

const galleryTileDescStyles = css({
  margin: 0,
  fontSize: "0.8rem",
  color: tokens.muted,
  lineHeight: 1.4,
  display: "-webkit-box",
  WebkitLineClamp: 2,
  WebkitBoxOrient: "vertical",
  overflow: "hidden",
});

const previewStageStyles = css({
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  borderRadius: tokens.panel.radius,
  padding: "2.5rem 2rem",
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  justifyContent: "center",
  gap: space(1.75),
  minHeight: "12rem",
});

const previewStageBlockStyles = css({
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  borderRadius: tokens.panel.radius,
  padding: "2rem",
  display: "flex",
  flexDirection: "column",
  gap: space(1.5),
});

const variantSectionTitleStyles = css({
  margin: 0,
  fontSize: "0.75rem",
  fontFamily: tokens.font.mono,
  textTransform: "uppercase",
  letterSpacing: "0.06em",
  color: tokens.muted,
});

const variantGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
  gap: space(1.5),
  "@media (max-width: 52rem)": {
    gridTemplateColumns: "1fr",
  },
});

const variantCardStyles = css({
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  borderRadius: tokens.panel.radius,
  padding: `${space(1.75)} ${space(2)}`,
  display: "flex",
  flexDirection: "column",
  gap: space(1.25),
});

const checkboxLabelStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: space(0.75),
  fontSize: "0.875rem",
  color: tokens.ink,
  cursor: "pointer",
});

const disabledCheckboxLabelStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: space(0.75),
  fontSize: "0.875rem",
  color: tokens.muted,
  cursor: "not-allowed",
});

const disclosureStyles = css({
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  borderRadius: tokens.panel.radius,
  overflow: "hidden",
});

const disclosureSummaryStyles = css({
  listStyle: "none",
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: space(1),
  padding: `${space(1.25)} ${space(1.75)}`,
  fontFamily: tokens.font.ui,
  fontSize: "0.875rem",
  fontWeight: 600,
  color: tokens.ink,
  cursor: "pointer",
  userSelect: "none",
  "&::-webkit-details-marker": {
    display: "none",
  },
  "&:hover": {
    background: tokens.hoverSurface,
  },
  "details[open] > &": {
    borderBottom: `1px solid ${tokens.border}`,
  },
});

const disclosureBodyStyles = css({
  padding: `${space(1.5)} ${space(1.75)}`,
  display: "flex",
  flexDirection: "column",
  gap: space(1.5),
  overflowX: "auto",
});

const disclosureHintStyles = css({
  fontFamily: tokens.font.mono,
  fontSize: "0.72rem",
  fontWeight: 400,
  color: tokens.muted,
});

const symbolListStyles = css({
  display: "flex",
  flexWrap: "wrap",
  gap: space(0.5),
});

const symbolPillStyles = css({
  fontFamily: tokens.font.mono,
  fontSize: "0.72rem",
  padding: `0.15rem ${space(0.75)}`,
  background: tokens.canvas,
  border: `1px solid ${tokens.border}`,
  borderRadius: tokens.control.radius,
  color: tokens.ink,
});

const monoMetaStyles = css({
  fontFamily: tokens.font.mono,
  fontSize: "0.75rem",
  color: tokens.muted,
});

const themeGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
  gap: space(1.5),
  "@media (max-width: 56rem)": {
    gridTemplateColumns: "1fr",
  },
});

const themeCardStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: space(1),
  padding: `${space(1.5)} ${space(1.75)}`,
  borderRadius: tokens.panel.radius,
  border: "1px solid var(--hui-border)",
  background: "var(--hui-canvas)",
  color: "var(--hui-ink)",
  fontFamily: "var(--hui-font-ui)",
});

const themeSurfacePreviewStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: space(1),
  padding: space(1.25),
  background: "var(--hui-surface)",
  border: "1px solid var(--hui-border)",
  borderRadius: "var(--hui-panel-radius)",
});

const themeCardHeaderStyles = css({
  display: "flex",
  alignItems: "baseline",
  justifyContent: "space-between",
  gap: space(1),
});

const themeCardFooterStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: space(1),
  marginTop: space(0.25),
});

const noWrapBtnStyles = css({
  whiteSpace: "nowrap",
  flexShrink: 0,
});

const swatchRowStyles = css({
  display: "flex",
  gap: "0.35rem",
  flexWrap: "wrap",
});

const swatchChipStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: "0.3rem",
  padding: "0.18rem 0.42rem",
  borderRadius: "4px",
  border: "1px solid var(--hui-border)",
  background: "var(--hui-canvas)",
  fontFamily: "var(--hui-font-mono)",
  fontSize: "0.68rem",
  color: "var(--hui-ink)",
});

const swatchDotStyles = css({
  width: "0.65rem",
  height: "0.65rem",
  borderRadius: "999px",
  border: "1px solid rgba(128,128,128,0.35)",
  flexShrink: 0,
});

const densityCompareGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
  gap: space(1.5),
  "@media (max-width: 56rem)": {
    gridTemplateColumns: "1fr",
  },
});

const spaceBarRowStyles = css({
  display: "grid",
  gridTemplateColumns: "5.5rem 4.5rem 1fr",
  alignItems: "center",
  gap: space(1),
  fontFamily: tokens.font.mono,
  fontSize: "0.75rem",
});

const spaceBarFillStyles = css({
  height: "0.65rem",
  background: tokens.accent,
  borderRadius: "2px",
});

const iconGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(8.5rem, 1fr))",
  gap: space(1),
  width: "100%",
});

const iconTileStyles = css({
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  justifyContent: "center",
  gap: space(0.75),
  padding: `${space(1.5)} ${space(1)}`,
  background: tokens.canvas,
  border: `1px solid ${tokens.border}`,
  borderRadius: tokens.control.radius,
  fontFamily: tokens.font.mono,
  fontSize: "0.75rem",
  color: tokens.ink,
});

const miniCardStyles = css({
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  borderRadius: tokens.control.radius,
  padding: "0.5rem 0.75rem",
  fontSize: "0.75rem",
  boxShadow: tokens.overlayShadow,
  color: tokens.ink,
});

const SAMPLE_BASEBALL_PLAYERS: readonly FieldPlayer[] = [
  { id: "p1", name: "R. Mercer", position: "P", detail: "ERA 2.41" },
  { id: "p2", name: "C. Walsh", position: "C", detail: ".298" },
  { id: "p3", name: "J. Power", position: "1B", detail: ".312" },
  { id: "p4", name: "D. Noseworthy", position: "2B", detail: ".284" },
  { id: "p5", name: "T. Kavanagh", position: "SS", detail: ".305" },
  { id: "p6", name: "M. Hickey", position: "3B", detail: ".276" },
  { id: "p7", name: "K. Byrne", position: "LF", detail: ".291" },
  { id: "p8", name: "S. Collins", position: "CF", detail: ".319" },
  { id: "p9", name: "A. Pike", position: "RF", detail: ".268" },
];

/** Pure SSR-safe mini visual preview for each component tile on Overview (/). */
function renderGalleryThumbnail(slug: ShowcaseComponentSlug): RemixNode {
  switch (slug) {
    case "button":
      return (
        <Inline>
          <Button variant="primary" tabIndex={-1}>
            Publish
          </Button>
          <Button variant="secondary" tabIndex={-1}>
            Cancel
          </Button>
        </Inline>
      );
    case "copy-button":
      return (
        <span style="display:inline-flex;align-items:center;gap:0.4rem;padding:0.35rem 0.7rem;border:1px solid var(--hui-control-border);border-radius:var(--hui-control-radius);background:var(--hui-surface);font-family:var(--hui-font-mono);font-size:0.75rem">
          <span>pnpm add @harrhy/ui</span>
          <Badge>Copy</Badge>
        </span>
      );
    case "pagination":
      return (
        <Inline>
          <Badge>‹ Prev</Badge>
          <Badge>2</Badge>
          <span style="padding:0.15rem 0.55rem;border-radius:var(--hui-control-radius);background:var(--hui-accent);color:var(--hui-on-accent);font-size:0.75rem;font-weight:600">
            3
          </span>
          <Badge>4</Badge>
          <Badge>Next ›</Badge>
        </Inline>
      );
    case "input":
      return (
        <div style="width:100%;max-width:13rem;display:flex;flex-direction:column;gap:0.25rem">
          <span style="font-size:0.7rem;font-weight:600;color:var(--hui-ink)">
            Workspace
          </span>
          <Input
            tabIndex={-1}
            readOnly
            value="Silicon Harbour"
            style="min-height:1.9rem;font-size:0.78rem"
          />
        </div>
      );
    case "textarea":
      return (
        <Textarea
          tabIndex={-1}
          readOnly
          rows={2}
          value="Remix 3 primitives with composable theme tokens."
          style="width:100%;max-width:14rem;font-size:0.74rem;resize:none"
        />
      );
    case "checkbox":
      return (
        <div style="display:flex;flex-direction:column;gap:0.35rem">
          <span mix={checkboxLabelStyles} style="font-size:0.78rem">
            <Checkbox tabIndex={-1} defaultChecked />
            <span>Verified member</span>
          </span>
          <span mix={checkboxLabelStyles} style="font-size:0.78rem">
            <Checkbox tabIndex={-1} />
            <span>Send weekly digest</span>
          </span>
        </div>
      );
    case "range":
      return (
        <div style="width:100%;max-width:12.5rem;display:flex;flex-direction:column;gap:0.25rem">
          <div style="display:flex;justify-content:space-between;font-size:0.72rem">
            <span style="font-weight:600">Threshold</span>
            <span style="font-family:var(--hui-font-mono);color:var(--hui-accent)">
              65%
            </span>
          </div>
          <Range tabIndex={-1} min={0} max={100} value={65} />
        </div>
      );
    case "select":
      return (
        <div style="width:100%;max-width:12rem;padding:0.4rem 0.65rem;border:1px solid var(--hui-control-border);border-radius:var(--hui-control-radius);background:var(--hui-surface);display:flex;justify-content:space-between;align-items:center;font-size:0.78rem">
          <span>Harbour</span>
          <span style="color:var(--hui-muted)">▾</span>
        </div>
      );
    case "combobox":
      return (
        <div style="width:100%;max-width:13rem;padding:0.35rem 0.55rem;border:1px solid var(--hui-control-border);border-radius:var(--hui-control-radius);background:var(--hui-surface);display:flex;align-items:center;gap:0.35rem;font-size:0.75rem">
          <Badge>remix</Badge>
          <Badge>lean</Badge>
          <span style="color:var(--hui-muted)">Search…</span>
        </div>
      );
    case "dialog":
      return (
        <div mix={miniCardStyles} style="width:12.5rem">
          <div style="font-weight:600;margin-bottom:0.2rem">
            Confirm publish
          </div>
          <div style="font-size:0.7rem;color:var(--hui-muted);margin-bottom:0.45rem">
            Deploy updated theme tokens?
          </div>
          <div style="display:flex;justify-content:flex-end;gap:0.35rem">
            <Badge>Cancel</Badge>
            <span style="padding:0.12rem 0.45rem;border-radius:var(--hui-control-radius);background:var(--hui-accent);color:var(--hui-on-accent);font-size:0.68rem;font-weight:600">
              Confirm
            </span>
          </div>
        </div>
      );
    case "popover":
      return (
        <div style="display:flex;flex-direction:column;align-items:center;gap:0.3rem">
          <Badge>Open Popover</Badge>
          <div
            mix={miniCardStyles}
            style="font-size:0.7rem;color:var(--hui-muted)"
          >
            Anchored floating surface
          </div>
        </div>
      );
    case "tooltip":
      return (
        <div style="display:flex;flex-direction:column;align-items:center;gap:0.35rem">
          <span style="padding:0.22rem 0.55rem;border-radius:var(--hui-control-radius);background:var(--hui-ink);color:var(--hui-surface);font-size:0.7rem">
            Accessible hint
          </span>
          <Badge>Hover trigger</Badge>
        </div>
      );
    case "menu":
      return (
        <div mix={miniCardStyles} style="width:9.5rem;padding:0.3rem">
          <div style="padding:0.2rem 0.45rem;border-radius:3px;background:var(--hui-selected-surface);color:var(--hui-selected-ink);font-size:0.72rem;font-weight:600">
            Edit entry
          </div>
          <div style="padding:0.2rem 0.45rem;font-size:0.72rem">Duplicate</div>
          <div style="padding:0.2rem 0.45rem;font-size:0.72rem;color:var(--hui-muted)">
            Archive
          </div>
        </div>
      );
    case "accordion":
      return (
        <div style="width:100%;max-width:13rem;background:var(--hui-surface);border:1px solid var(--hui-border);border-radius:var(--hui-control-radius);padding:0.4rem 0.65rem;font-size:0.74rem">
          <div style="display:flex;justify-content:space-between;font-weight:600">
            <span>Theme tokens</span>
            <span>▴</span>
          </div>
          <div style="font-size:0.68rem;color:var(--hui-muted);margin-top:0.2rem">
            CSS custom properties…
          </div>
        </div>
      );
    case "tabs":
      return (
        <div style="display:flex;flex-direction:column;gap:0.4rem;width:100%;max-width:13rem">
          <div style="display:flex;gap:0.3rem;border-bottom:1px solid var(--hui-border);padding-bottom:0.25rem;font-size:0.72rem">
            <span style="font-weight:600;color:var(--hui-accent);border-bottom:2px solid var(--hui-accent);padding-bottom:0.15rem">
              Overview
            </span>
            <span style="color:var(--hui-muted)">Specs</span>
            <span style="color:var(--hui-muted)">Usage</span>
          </div>
          <div style="font-size:0.7rem;color:var(--hui-muted)">
            Active panel content
          </div>
        </div>
      );
    case "badge":
      return (
        <Inline>
          <Badge>company</Badge>
          <StudioStatusPill status="published" label="healthy" />
          <StudioStatusPill status="pending" label="pending" />
        </Inline>
      );
    case "notice":
      return (
        <Notice
          tone="success"
          style="padding:0.45rem 0.7rem;font-size:0.74rem;max-width:14rem"
        >
          Published token bundle
        </Notice>
      );
    case "toast":
      return (
        <div mix={miniCardStyles} style="width:13rem">
          <div style="font-weight:600;font-size:0.74rem">Catalog synced</div>
          <div style="font-size:0.68rem;color:var(--hui-muted)">
            28 subpaths indexed
          </div>
        </div>
      );
    case "panel":
      return (
        <Panel style="padding:0.6rem 0.85rem;width:100%;max-width:13rem">
          <div style="font-weight:600;font-size:0.78rem">Surface Panel</div>
          <div style="font-size:0.7rem;color:var(--hui-muted)">
            Border, radius &amp; elevation
          </div>
        </Panel>
      );
    case "table":
      return (
        <div style="width:100%;max-width:13.5rem;background:var(--hui-surface);border:1px solid var(--hui-border);border-radius:4px;font-size:0.7rem;overflow:hidden">
          <div style="display:grid;grid-template-columns:1fr auto;padding:0.25rem 0.5rem;border-bottom:1px solid var(--hui-border);font-weight:600;background:var(--hui-canvas)">
            <span>Entity</span>
            <span>Kind</span>
          </div>
          <div style="display:grid;grid-template-columns:1fr auto;padding:0.25rem 0.5rem;border-bottom:1px solid var(--hui-border)">
            <span>CoLab</span>
            <span style="color:var(--hui-muted)">company</span>
          </div>
          <div style="display:grid;grid-template-columns:1fr auto;padding:0.25rem 0.5rem">
            <span>Spellbook</span>
            <span style="color:var(--hui-muted)">company</span>
          </div>
        </div>
      );
    case "code-block":
      return (
        <div style="width:100%;max-width:14rem;padding:0.5rem 0.65rem;background:var(--hui-surface);border:1px solid var(--hui-border);border-radius:4px;font-family:var(--hui-font-mono);font-size:0.68rem;color:var(--hui-ink);line-height:1.45">
          <div>
            <span style="color:var(--hui-accent)">import</span> {"{ Button }"}{" "}
            <span style="color:var(--hui-accent)">from</span>
          </div>
          <div style="color:var(--hui-muted)">
            &quot;@harrhy/ui/native&quot;;
          </div>
        </div>
      );
    case "analytics":
      return (
        <div style="display:flex;align-items:flex-end;gap:0.35rem;height:3.25rem;padding:0.25rem 0.5rem">
          {[32, 48, 40, 68, 56, 84, 96].map((h, i) => (
            <span
              key={String(i)}
              style={`width:0.65rem;height:${h}%;background:var(--hui-accent);border-radius:2px 2px 0 0;opacity:${0.45 + i * 0.09}`}
            />
          ))}
        </div>
      );
    case "icons":
      return (
        <Inline>
          <Icon name="back" />
          <Icon name="play" />
          <Icon name="pause" />
          <Icon name="power" />
          <Icon name="sync" />
        </Inline>
      );
    case "studio":
      return (
        <div style="width:100%;max-width:13.5rem;height:4.25rem;background:var(--hui-surface);border:1px solid var(--hui-border);border-radius:4px;display:grid;grid-template-columns:3.2rem 1fr;overflow:hidden">
          <div style="background:var(--hui-canvas);border-right:1px solid var(--hui-border);padding:0.4rem;display:flex;flex-direction:column;gap:0.25rem">
            <span style="height:0.3rem;border-radius:2px;background:var(--hui-accent);width:80%" />
            <span style="height:0.25rem;border-radius:2px;background:var(--hui-border);width:65%" />
            <span style="height:0.25rem;border-radius:2px;background:var(--hui-border);width:75%" />
          </div>
          <div style="padding:0.45rem;display:flex;flex-direction:column;gap:0.3rem">
            <span style="height:0.35rem;border-radius:2px;background:var(--hui-ink);width:45%;opacity:0.7" />
            <span style="height:1.8rem;border-radius:3px;border:1px solid var(--hui-border);background:var(--hui-canvas)" />
          </div>
        </div>
      );
    case "baseball":
      return (
        <div style="width:4.5rem;height:4.5rem;display:grid;place-items:center;border-radius:999px;background:color-mix(in srgb, var(--hui-accent) 12%, var(--hui-surface));border:1px solid var(--hui-border)">
          <span style="width:2rem;height:2rem;transform:rotate(45deg);border:1.5px solid var(--hui-accent);background:color-mix(in srgb, var(--hui-accent) 18%, transparent);display:block" />
        </div>
      );
  }
}

export function UiOverviewPage(
  handle: Handle<{
    themeId: ShowcaseThemeId;
    density: ShowcaseDensity;
    origin: string;
    isOperator?: boolean;
    requestUrl?: string;
  }>,
) {
  return () => {
    const { themeId, density, origin, isOperator, requestUrl } = handle.props;
    const q = buildShowcaseQuery(themeId, density);

    return (
      <ShowcasePageShell
        title="Overview"
        crumb="overview"
        activeNavId="overview"
        basePath="/"
        themeId={themeId}
        density={density}
        promptText={buildRootUiPrompt(origin)}
        isOperator={isOperator}
        requestUrl={requestUrl}
      >
        <div mix={pageContainerStyles}>
          <header mix={pageHeaderStyles}>
            <div mix={pageHeaderTextStyles}>
              <h1 mix={pageTitleStyles}>@harrhy/ui</h1>
              <p mix={pageSummaryStyles}>
                Remix 3 component primitives, studio chrome, and 8 composable
                themes powering Silicon Harbour, TeaCMS, Infra, Telemetry, and
                Sluggers.
              </p>
              <div mix={inlineMetaLinksStyles}>
                <a href={`/tokens${q}`} mix={subtleLinkStyles}>
                  Themes &amp; Tokens →
                </a>
                <a href="/llms.txt" mix={subtleLinkStyles}>
                  llms.txt
                </a>
                <a href="/catalog.json" mix={subtleLinkStyles}>
                  catalog.json
                </a>
              </div>
            </div>
          </header>

          <section aria-label="Component gallery">
            <div mix={galleryGridStyles}>
              {SHOWCASE_COMPONENTS.map((comp) => (
                <a
                  key={comp.slug}
                  href={`/components/${comp.slug}${q}`}
                  mix={galleryTileStyles}
                >
                  <div mix={galleryPreviewBoxStyles}>
                    {renderGalleryThumbnail(comp.slug)}
                  </div>
                  <div mix={galleryTileBodyStyles}>
                    <span mix={galleryTileTitleStyles}>{comp.title}</span>
                    <p mix={galleryTileDescStyles}>{comp.summary}</p>
                  </div>
                </a>
              ))}
            </div>
          </section>

          <section style="display:flex;flex-direction:column;gap:0.75rem">
            <h2 mix={variantSectionTitleStyles}>In-Context Prototypes</h2>
            <div mix={galleryGridStyles}>
              <a href="/prototypes/harbour-manage" mix={galleryTileStyles}>
                <div mix={galleryTileBodyStyles}>
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:0.5rem">
                    <span mix={galleryTileTitleStyles}>Harbour /manage</span>
                    <Badge>harbour</Badge>
                  </div>
                  <p mix={galleryTileDescStyles}>
                    Multi-role directory moderation, entity editor, and ReBAC
                    access control studio.
                  </p>
                </div>
              </a>
              <a href="/prototypes/teacms" mix={galleryTileStyles}>
                <div mix={galleryTileBodyStyles}>
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:0.5rem">
                    <span mix={galleryTileTitleStyles}>TeaCMS Studio</span>
                    <Badge>graphite</Badge>
                  </div>
                  <p mix={galleryTileDescStyles}>
                    ATProto page tree and site plugin editor built on
                    StudioShell.
                  </p>
                </div>
              </a>
              <a href="/prototypes/telemetry" mix={galleryTileStyles}>
                <div mix={galleryTileBodyStyles}>
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:0.5rem">
                    <span mix={galleryTileTitleStyles}>Telemetry Studio</span>
                    <Badge>graphite</Badge>
                  </div>
                  <p mix={galleryTileDescStyles}>
                    Live OTLP analytics dashboard using @harrhy/ui/analytics.
                  </p>
                </div>
              </a>
            </div>
          </section>
        </div>
      </ShowcasePageShell>
    );
  };
}

function renderComponentStage(
  slug: ShowcaseComponentSlug,
  themeId: ShowcaseThemeId,
  density: ShowcaseDensity,
  colorScheme: "light" | "dark",
): RemixNode {
  const q = buildShowcaseQuery(themeId, density);

  switch (slug) {
    case "button":
      return (
        <Stack>
          <div mix={previewStageStyles}>
            <Inline>
              <Button variant="primary">Primary</Button>
              <Button variant="secondary">Secondary</Button>
              <Button variant="quiet">Quiet</Button>
              <Button variant="danger">Danger</Button>
            </Inline>
          </div>
          <div mix={variantGridStyles}>
            <div mix={variantCardStyles}>
              <h2 mix={variantSectionTitleStyles}>States</h2>
              <Inline>
                <Button variant="primary" disabled>
                  Disabled primary
                </Button>
                <Button variant="secondary" disabled>
                  Disabled secondary
                </Button>
              </Inline>
            </div>
            <div mix={variantCardStyles}>
              <h2 mix={variantSectionTitleStyles}>Link Triggers</h2>
              <Inline>
                <ButtonLink href={`/tokens${q}`} variant="primary">
                  Explore themes
                </ButtonLink>
                <ButtonLink
                  href="/prototypes/harbour-manage"
                  variant="secondary"
                >
                  Open prototype
                </ButtonLink>
              </Inline>
            </div>
          </div>
        </Stack>
      );

    case "copy-button":
      return (
        <Stack>
          <div mix={previewStageStyles}>
            <Inline>
              <CopyButtonIsland
                value="pnpm add @harrhy/ui"
                label="Copy install command"
                copiedLabel="Copied!"
                variant="primary"
              />
              <CopyButtonIsland
                value={`import { Button } from "@harrhy/ui/native";`}
                label="Copy import"
                copiedLabel="Copied!"
                variant="secondary"
              />
              <CopyButtonIsland
                value="https://ui.harrhy.xyz/llms.txt"
                label="Copy llms.txt URL"
                copiedLabel="Copied URL"
                variant="quiet"
              />
            </Inline>
          </div>
        </Stack>
      );

    case "pagination":
      return (
        <Stack>
          <div mix={previewStageStyles}>
            <div style="width:100%;max-width:34rem">
              <Pagination
                total={142}
                limit={20}
                offset={40}
                placement="top"
                itemLabel="entries"
                buildHref={(page) => `/components/pagination${q}&page=${page}`}
              />
            </div>
          </div>
          <div mix={variantCardStyles}>
            <h2 mix={variantSectionTitleStyles}>First Page State</h2>
            <Pagination
              total={64}
              limit={20}
              offset={0}
              placement="bottom"
              itemLabel="jobs"
              buildHref={(page) => `/components/pagination${q}&page=${page}`}
            />
          </div>
        </Stack>
      );

    case "input":
      return (
        <Stack>
          <div mix={previewStageStyles}>
            <div style="width:100%;max-width:32rem" mix={formGridStyles}>
              <Field
                id="demo-entity-name"
                label="Organization name"
                description="Canonical public display name."
              >
                <Input id="demo-entity-name" defaultValue="CoLab Software" />
              </Field>
              <Field
                id="demo-entity-slug"
                label="Slug"
                error="Use lowercase letters and hyphens only."
              >
                <Input
                  id="demo-entity-slug"
                  defaultValue="CoLab_Software"
                  aria-invalid="true"
                />
              </Field>
            </div>
          </div>
          <div mix={variantGridStyles}>
            <div mix={variantCardStyles}>
              <h2 mix={variantSectionTitleStyles}>With Placeholder</h2>
              <Field id="demo-search" label="Filter directory">
                <Input
                  id="demo-search"
                  type="search"
                  placeholder="Search companies, groups, or people..."
                />
              </Field>
            </div>
            <div mix={variantCardStyles}>
              <h2 mix={variantSectionTitleStyles}>Disabled</h2>
              <Field
                id="demo-disabled"
                label="Immutable ID"
                description="Assigned automatically on creation."
              >
                <Input id="demo-disabled" value="company-colab" disabled />
              </Field>
            </div>
          </div>
        </Stack>
      );

    case "textarea":
      return (
        <div mix={previewStageStyles}>
          <div style="width:100%;max-width:30rem">
            <Stack>
              <Field
                id="demo-textarea-bio"
                label="Organization summary"
                description="Displayed on directory cards and search results."
              >
                <Textarea
                  id="demo-textarea-bio"
                  rows={4}
                  defaultValue="Design review platform for mechanical engineering teams built in St. John's."
                />
              </Field>
              <Field
                id="demo-textarea-error"
                label="Release notes"
                error="Release notes cannot be empty."
              >
                <Textarea
                  id="demo-textarea-error"
                  rows={2}
                  placeholder="Describe what changed..."
                  aria-invalid="true"
                />
              </Field>
            </Stack>
          </div>
        </div>
      );

    case "checkbox":
      return (
        <div mix={previewStageStyles}>
          <div style="display:flex;flex-direction:column;gap:0.85rem;width:100%;max-width:24rem">
            <label for="cb-verified" mix={checkboxLabelStyles}>
              <Checkbox id="cb-verified" defaultChecked />
              <span>Verified organization member</span>
            </label>
            <label for="cb-digest" mix={checkboxLabelStyles}>
              <Checkbox id="cb-digest" />
              <span>Subscribe to weekly job board digest</span>
            </label>
            <label for="cb-disabled-checked" mix={disabledCheckboxLabelStyles}>
              <Checkbox id="cb-disabled-checked" defaultChecked disabled />
              <span>Required audit logging (locked)</span>
            </label>
            <label for="cb-disabled" mix={disabledCheckboxLabelStyles}>
              <Checkbox id="cb-disabled" disabled />
              <span>Legacy webhook format (deprecated)</span>
            </label>
          </div>
        </div>
      );

    case "range":
      return (
        <div mix={previewStageStyles}>
          <RangeDemoIsland />
        </div>
      );

    case "select":
      return (
        <div mix={previewStageStyles}>
          <SelectDemoIsland />
        </div>
      );

    case "combobox":
      return (
        <div mix={previewStageStyles}>
          <ComboboxDemoIsland />
        </div>
      );

    case "dialog":
      return (
        <div mix={previewStageStyles}>
          <DialogDemoIsland />
        </div>
      );

    case "popover":
      return (
        <div mix={previewStageStyles}>
          <PopoverDemoIsland />
        </div>
      );

    case "tooltip":
      return (
        <div mix={previewStageStyles}>
          <TooltipDemoIsland />
        </div>
      );

    case "menu":
      return (
        <div mix={previewStageStyles}>
          <MenuDemoIsland />
        </div>
      );

    case "accordion":
      return (
        <div mix={previewStageStyles}>
          <AccordionDemoIsland />
        </div>
      );

    case "tabs":
      return (
        <div mix={previewStageStyles}>
          <TabsDemoIsland />
        </div>
      );

    case "badge":
      return (
        <Stack>
          <div mix={previewStageStyles}>
            <Inline>
              <Badge>company</Badge>
              <Badge>group</Badge>
              <Badge>person</Badge>
              <Badge>project</Badge>
              <Badge>member</Badge>
            </Inline>
          </div>
          <div mix={variantGridStyles}>
            <div mix={variantCardStyles}>
              <h2 mix={variantSectionTitleStyles}>Studio Status Pills</h2>
              <Inline>
                <StudioStatusPill status="published" label="healthy" />
                <StudioStatusPill status="pending" label="pending" />
                <StudioStatusPill status="rejected" label="offline" />
              </Inline>
            </div>
            <div mix={variantCardStyles}>
              <h2 mix={variantSectionTitleStyles}>Progress</h2>
              <Stack>
                <Progress value={72} max={100} />
                <Progress value={35} max={100} />
              </Stack>
            </div>
          </div>
        </Stack>
      );

    case "notice":
      return (
        <div mix={previewStageBlockStyles}>
          <Notice tone="neutral">
            Neutral: Zanzibar ReBAC tuples are synced automatically on every
            mutation.
          </Notice>
          <Notice tone="success">
            Success: Published job posting and emitted OTLP completion event.
          </Notice>
          <Notice tone="danger">
            Danger: Career-fair flood lever is paused. New jobs queue as
            pending.
          </Notice>
        </div>
      );

    case "toast":
      return (
        <div mix={previewStageStyles}>
          <ToastDemoIsland />
        </div>
      );

    case "panel":
      return (
        <Stack>
          <div mix={previewStageBlockStyles}>
            <Breadcrumbs>
              <BreadcrumbList>
                <BreadcrumbItem>
                  <BreadcrumbLink href={`/${q}`}>@harrhy/ui</BreadcrumbLink>
                </BreadcrumbItem>
                <BreadcrumbSeparator>/</BreadcrumbSeparator>
                <BreadcrumbItem>
                  <BreadcrumbPage>Panel</BreadcrumbPage>
                </BreadcrumbItem>
              </BreadcrumbList>
            </Breadcrumbs>
            <Panel>
              <Stack>
                <Heading level={3}>Native Panel</Heading>
                <Text tone="muted">
                  Surface container using the active theme&apos;s radius,
                  border, and elevation tokens.
                </Text>
                <Collapsible open>
                  <CollapsibleTrigger>
                    Inspect Zanzibar ReBAC Tuple Payload
                  </CollapsibleTrigger>
                  <CollapsibleContent>
                    <Text tone="muted">
                      <code>
                        (system:harbour, manage_events, entity:acme-org#admin)
                      </code>
                    </Text>
                  </CollapsibleContent>
                </Collapsible>
              </Stack>
            </Panel>
          </div>
        </Stack>
      );

    case "table":
      return (
        <div mix={previewStageBlockStyles}>
          <TableContainer>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Entity</TableHead>
                  <TableHead>Kind</TableHead>
                  <TableHead>Affiliations</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {FIXTURE_ENTITIES.slice(0, 6).map((e) => (
                  <TableRow key={e.id}>
                    <TableCell>
                      <strong>{e.name}</strong>
                    </TableCell>
                    <TableCell>
                      <Badge>{e.kind}</Badge>
                    </TableCell>
                    <TableCell>
                      {e.affiliations.length ? e.affiliations.join(", ") : "—"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </div>
      );

    case "code-block": {
      const leanSource = `theorem harbour_no_superadmin_escalation (tuples : List Tuple) (sysId did : String)
    (hNoDirect : ∀ t ∈ tuples, ¬(t.objType = "system" ∧ t.objId = sysId ∧ t.rel = "superadmin")) :
    ¬ Derives Data.Harbour.harbourModel tuples "system" sysId "superadmin" "did" did := by
  intro h; cases h with | step hlk hrw => ...`;
      return (
        <div mix={previewStageBlockStyles}>
          <CodeBlock
            label="Zanzibar.lean"
            language="lean"
            source={leanSource}
            tokens={tokensFor(leanSource, "lean", colorScheme)}
          />
        </div>
      );
    }

    case "analytics":
      return (
        <div mix={previewStageBlockStyles}>
          <AnalyticsBody data={SAMPLE_ANALYTICS} />
        </div>
      );

    case "icons": {
      const iconNames: readonly IconName[] = [
        "back",
        "play",
        "pause",
        "power",
        "sync",
      ];
      return (
        <div mix={previewStageStyles}>
          <div mix={iconGridStyles}>
            {iconNames.map((name) => (
              <div key={name} mix={iconTileStyles}>
                <Icon name={name} />
                <span>{name}</span>
              </div>
            ))}
          </div>
        </div>
      );
    }

    case "studio": {
      const sampleTiles = [
        { label: "ui", emoji: "🎨", color: "#243f4d" },
        { label: "harbour", emoji: "⚓", color: "#1d4ed8" },
        { label: "infra", emoji: "🛰️", color: "#0f766e" },
      ];
      const embedHref = `/embed/studio${q}`;
      return (
        <Stack>
          <IframePreviewFrame
            title="StudioShell · encapsulated live preview"
            src={embedHref}
            openHref={embedHref}
            height="460px"
          />
          <div mix={previewStageBlockStyles}>
            <h2 mix={variantSectionTitleStyles}>
              Status Pills &amp; Brand Tiles
            </h2>
            <Inline>
              <StudioStatusPill status="published" label="healthy" />
              <StudioStatusPill status="pending" label="degraded" />
              <StudioStatusPill status="rejected" label="offline" />
              {sampleTiles.map((tile) => (
                <img
                  key={tile.label}
                  src={`data:image/svg+xml;utf8,${encodeURIComponent(
                    brandTileSvg({ emoji: tile.emoji, color: tile.color }),
                  )}`}
                  width={32}
                  height={32}
                  alt={`${tile.label} brand tile`}
                />
              ))}
            </Inline>
          </div>
        </Stack>
      );
    }

    case "baseball": {
      return (
        <Stack>
          <div mix={previewStageBlockStyles}>
            <BaseballFieldDemoIsland
              label="St. John's Nine"
              players={SAMPLE_BASEBALL_PLAYERS}
              initialSelectedId="p5"
            />
          </div>
          <div mix={previewStageBlockStyles}>
            <BaseballScoreboard
              label="St. John's Senior League · Box Score"
              innings={["1", "2", "3", "4", "5", "6", "7", "8", "9"]}
              teams={[
                {
                  id: "shamrocks",
                  name: "Shamrocks",
                  innings: [0, 1, 0, 0, 2, 0, 0, 1, 0],
                  runs: 4,
                  hits: 8,
                  errors: 1,
                },
                {
                  id: "guards",
                  name: "Guards",
                  innings: [1, 0, 0, 2, 0, 0, 2, 0, null],
                  runs: 5,
                  hits: 10,
                  errors: 0,
                },
              ]}
            />
          </div>
        </Stack>
      );
    }
  }
}

function ApiReferenceDisclosures(
  handle: Handle<{
    meta: ShowcaseComponentMeta;
    entries: readonly UiCatalogEntry[];
    colorScheme: "light" | "dark";
  }>,
) {
  return () => {
    const { meta, entries, colorScheme } = handle.props;
    const totalExports = entries.reduce((acc, e) => acc + e.exports.length, 0);
    const totalProps = entries.reduce((acc, e) => acc + e.propTypes.length, 0);

    return (
      <Stack>
        <details mix={disclosureStyles}>
          <summary mix={disclosureSummaryStyles}>
            <span>Usage &amp; Import</span>
            <span mix={disclosureHintStyles}>
              {entries.map((e) => e.importPath).join(" · ")}
            </span>
          </summary>
          <div mix={disclosureBodyStyles}>
            <CodeBlock
              label={`${meta.title} example`}
              language="tsx"
              source={meta.usageSnippet}
              tokens={tokensFor(meta.usageSnippet, "tsx", colorScheme)}
            />
          </div>
        </details>

        <details mix={disclosureStyles}>
          <summary mix={disclosureSummaryStyles}>
            <span>Props &amp; TypeScript API</span>
            <span mix={disclosureHintStyles}>
              {totalExports} exports · {totalProps} prop types
            </span>
          </summary>
          <div mix={disclosureBodyStyles}>
            {entries.map((entry) => {
              const importSnippet = buildImportSnippet(entry);
              return (
                <Stack key={entry.id}>
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:0.75rem;flex-wrap:wrap">
                    <strong style="font-size:0.875rem">
                      {entry.importPath}
                    </strong>
                    <a
                      href={entry.githubUrl}
                      target="_blank"
                      rel="noreferrer"
                      mix={subtleLinkStyles}
                      style="font-family:var(--hui-font-mono);font-size:0.75rem"
                    >
                      {entry.sourcePath} ↗
                    </a>
                  </div>
                  <CodeBlock
                    label="Import"
                    language="ts"
                    source={importSnippet}
                    tokens={tokensFor(importSnippet, "typescript", colorScheme)}
                  />
                  {entry.exports.length > 0 ? (
                    <div mix={symbolListStyles}>
                      {entry.exports.map((sym) => (
                        <span key={sym} mix={symbolPillStyles}>
                          {sym}
                        </span>
                      ))}
                    </div>
                  ) : null}
                  {entry.propTypes.map((pt) => (
                    <CodeBlock
                      key={pt.name}
                      label={pt.name}
                      language="ts"
                      source={pt.declaration}
                      tokens={tokensFor(
                        pt.declaration,
                        "typescript",
                        colorScheme,
                      )}
                    />
                  ))}
                </Stack>
              );
            })}
          </div>
        </details>
      </Stack>
    );
  };
}

export function UiComponentPage(
  handle: Handle<{
    slug: ShowcaseComponentSlug;
    themeId: ShowcaseThemeId;
    density: ShowcaseDensity;
    origin: string;
    isOperator?: boolean;
    requestUrl?: string;
  }>,
) {
  return () => {
    const { slug, themeId, density, origin, isOperator, requestUrl } =
      handle.props;
    const meta = SHOWCASE_COMPONENT_BY_SLUG[slug];
    const entries = entriesForComponent(meta);
    const primaryEntry = entries[0];
    const colorScheme = SHOWCASE_THEMES[themeId].tokens.colorScheme;
    const promptText = buildComponentPrompt(meta, entries, origin);

    return (
      <ShowcasePageShell
        title={meta.title}
        crumb={`components / ${slug}`}
        activeNavId={slug}
        basePath={`/components/${slug}`}
        themeId={themeId}
        density={density}
        promptText={promptText}
        isOperator={isOperator}
        requestUrl={requestUrl}
      >
        <div mix={pageContainerStyles}>
          <header mix={pageHeaderStyles}>
            <div mix={pageHeaderTextStyles}>
              <h1 mix={pageTitleStyles}>{meta.title}</h1>
              <p mix={pageSummaryStyles}>{meta.summary}</p>
            </div>
            <div mix={pageHeaderActionsStyles}>
              {primaryEntry ? (
                <a
                  href={primaryEntry.githubUrl}
                  target="_blank"
                  rel="noreferrer"
                  mix={sourceLinkBtnStyles}
                >
                  Source ↗
                </a>
              ) : null}
              <CopyButtonIsland
                value={promptText}
                label="Copy prompt"
                copiedLabel="Copied!"
                variant="secondary"
              />
            </div>
          </header>

          {renderComponentStage(slug, themeId, density, colorScheme)}

          <ApiReferenceDisclosures
            meta={meta}
            entries={entries}
            colorScheme={colorScheme}
          />
        </div>
      </ShowcasePageShell>
    );
  };
}

export function UiTokensPage(
  handle: Handle<{
    themeId: ShowcaseThemeId;
    density: ShowcaseDensity;
    origin: string;
    isOperator?: boolean;
    requestUrl?: string;
  }>,
) {
  return () => {
    const { themeId, density, origin, isOperator, requestUrl } = handle.props;
    const tokenEntries = entriesForGroup("tokens");
    const activeTheme = SHOWCASE_THEMES[themeId];
    const themeIds = Object.keys(SHOWCASE_THEMES) as ShowcaseThemeId[];
    const spaceSteps = [0.5, 1, 1.5, 2, 3, 4, 6] as const;
    const promptText = buildGroupPrompt("tokens", tokenEntries, origin);

    return (
      <ShowcasePageShell
        title="Themes & Tokens"
        crumb="tokens"
        activeNavId="tokens"
        basePath="/tokens"
        themeId={themeId}
        density={density}
        promptText={promptText}
        isOperator={isOperator}
        requestUrl={requestUrl}
      >
        <div mix={pageContainerStyles}>
          <header mix={pageHeaderStyles}>
            <div mix={pageHeaderTextStyles}>
              <h1 mix={pageTitleStyles}>Themes &amp; Tokens</h1>
              <p mix={pageSummaryStyles}>
                8 built-in themes, standard vs compact density overrides, and
                the deterministic <code>space()</code> scale.
              </p>
            </div>
            <div mix={pageHeaderActionsStyles}>
              <CopyButtonIsland
                value={promptText}
                label="Copy prompt"
                copiedLabel="Copied!"
                variant="secondary"
              />
            </div>
          </header>

          <section style="display:flex;flex-direction:column;gap:1rem">
            <h2 mix={variantSectionTitleStyles}>Built-in Themes (8)</h2>
            <div mix={themeGridStyles}>
              {themeIds.map((id) => {
                const t = SHOWCASE_THEMES[id];
                const isActive = id === themeId;
                const swatches = [
                  ["canvas", t.tokens.canvas],
                  ["surface", t.tokens.surface],
                  ["ink", t.tokens.ink],
                  ["accent", t.tokens.accent],
                  ["border", t.tokens.border],
                ] as const;

                return (
                  <div
                    key={id}
                    mix={[
                      themeStyles(
                        composeTheme(t.tokens, densityOverrides[density]),
                      ),
                      themeCardStyles,
                    ]}
                  >
                    <div mix={themeCardHeaderStyles}>
                      <strong style="font-family:var(--hui-font-display);font-size:0.98rem">
                        {t.label}
                      </strong>
                      <span style="font-family:var(--hui-font-mono);font-size:0.7rem;color:var(--hui-muted)">
                        {id}Theme · {t.tokens.colorScheme}
                      </span>
                    </div>
                    <div mix={themeSurfacePreviewStyles}>
                      <p style="margin:0;font-size:0.8rem;color:var(--hui-muted);line-height:1.4">
                        {t.description}
                      </p>
                      <div mix={swatchRowStyles}>
                        {swatches.map(([name, val]) => (
                          <span key={name} mix={swatchChipStyles}>
                            <span
                              mix={swatchDotStyles}
                              style={`background:${val}`}
                            />
                            {name}
                          </span>
                        ))}
                      </div>
                      <div mix={themeCardFooterStyles}>
                        <span style="font-family:var(--hui-font-mono);font-size:0.7rem;color:var(--hui-muted)">
                          radius: {t.tokens.controlRadius}
                        </span>
                        <ButtonLink
                          href={`/tokens${buildShowcaseQuery(id, density)}`}
                          variant={isActive ? "primary" : "secondary"}
                          mix={noWrapBtnStyles}
                        >
                          {isActive ? "Active" : "Preview"}
                        </ButtonLink>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          <section style="display:flex;flex-direction:column;gap:1rem">
            <h2 mix={variantSectionTitleStyles}>
              Density Comparison (Standard vs Compact)
            </h2>
            <div mix={densityCompareGridStyles}>
              {(
                [
                  {
                    id: "standard",
                    spaceLabel:
                      "space: 1rem · fieldGap: 0.5rem · cell: 0.625rem 0.75rem",
                  },
                  {
                    id: "compact",
                    spaceLabel:
                      "space: 0.5rem · fieldGap: 0.375rem · cell: 0.375rem 0.625rem",
                  },
                ] as const
              ).map((d) => (
                <div
                  key={d.id}
                  mix={[
                    themeStyles(
                      composeTheme(activeTheme.tokens, densityOverrides[d.id]),
                    ),
                    themeCardStyles,
                  ]}
                >
                  <div mix={themeCardHeaderStyles}>
                    <strong>densityOverrides.{d.id}</strong>
                    <Badge>{d.id === density ? "active" : "preview"}</Badge>
                  </div>
                  <span style="font-family:var(--hui-font-mono);font-size:0.68rem;color:var(--hui-muted)">
                    {d.spaceLabel}
                  </span>
                  <div mix={themeSurfacePreviewStyles}>
                    <Stack>
                      <Field
                        id={`density-${d.id}-input`}
                        label="Workspace name"
                      >
                        <Input
                          id={`density-${d.id}-input`}
                          defaultValue="Silicon Harbour"
                        />
                      </Field>
                      <TableContainer>
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead>Entity</TableHead>
                              <TableHead>Kind</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            <TableRow>
                              <TableCell>CoLab Software</TableCell>
                              <TableCell>company</TableCell>
                            </TableRow>
                            <TableRow>
                              <TableCell>Spellbook</TableCell>
                              <TableCell>company</TableCell>
                            </TableRow>
                            <TableRow>
                              <TableCell>CTS-NL</TableCell>
                              <TableCell>group</TableCell>
                            </TableRow>
                          </TableBody>
                        </Table>
                      </TableContainer>
                    </Stack>
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section mix={sectionCardStyles}>
            <h2 mix={variantSectionTitleStyles}>Spacing Scale — space(n)</h2>
            <Stack>
              {spaceSteps.map((step) => {
                const value = space(step);
                return (
                  <div key={step} mix={spaceBarRowStyles}>
                    <span>space({step})</span>
                    <span style="color:var(--hui-muted)">{step * 0.5}rem</span>
                    <div
                      mix={spaceBarFillStyles}
                      style={`width:${value};max-width:100%`}
                    />
                  </div>
                );
              })}
            </Stack>
          </section>

          <details mix={disclosureStyles}>
            <summary mix={disclosureSummaryStyles}>
              <span>Token &amp; Runtime API Reference</span>
              <span mix={disclosureHintStyles}>
                {tokenEntries.length} subpaths
              </span>
            </summary>
            <div mix={disclosureBodyStyles}>
              {tokenEntries.map((entry) => {
                const importSnippet = buildImportSnippet(entry);
                return (
                  <Stack key={entry.id}>
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:0.75rem;flex-wrap:wrap">
                      <strong style="font-size:0.875rem">
                        {entry.importPath}
                      </strong>
                      <a
                        href={entry.githubUrl}
                        target="_blank"
                        rel="noreferrer"
                        mix={subtleLinkStyles}
                        style="font-family:var(--hui-font-mono);font-size:0.75rem"
                      >
                        {entry.sourcePath} ↗
                      </a>
                    </div>
                    <p mix={monoMetaStyles} style="margin:0">
                      {entry.summary}
                    </p>
                    <CodeBlock
                      label="Import"
                      language="ts"
                      source={importSnippet}
                      tokens={tokensFor(
                        importSnippet,
                        "typescript",
                        activeTheme.tokens.colorScheme,
                      )}
                    />
                  </Stack>
                );
              })}
            </div>
          </details>
        </div>
      </ShowcasePageShell>
    );
  };
}

export function TeaCmsPrototype(
  handle: Handle<{ isOperator?: boolean; requestUrl?: string }>,
) {
  return () => {
    const props = handle.props;
    const sections: StudioNavSection[] = [
      {
        title: "Pages (jackharrhy.com)",
        items: [
          {
            id: "home",
            label: "/ (Home)",
            href: "/prototypes/teacms",
            active: true,
          },
          { id: "now", label: "/now", href: "/prototypes/teacms" },
          {
            id: "blog",
            label: "/blog/orbs",
            href: "/prototypes/teacms",
            badge: "public",
          },
          {
            id: "draft",
            label: "/drafts/artbin",
            href: "/prototypes/teacms",
            badge: "space",
          },
        ],
      },
      {
        title: "Site Plugins",
        items: [
          {
            id: "guestbook",
            label: "Guestbook",
            href: "/prototypes/teacms",
            badge: "12",
          },
          {
            id: "contact",
            label: "Contact Form",
            href: "/prototypes/teacms",
            badge: "2",
          },
          { id: "analytics", label: "Analytics", href: "/prototypes/teacms" },
        ],
      },
      {
        title: "@harrhy/ui",
        items: [
          {
            id: "back",
            label: "@harrhy/ui Catalog",
            href: "/",
          },
          {
            id: "harbour",
            label: "Harbour /manage Prototype",
            href: "/prototypes/harbour-manage",
          },
        ],
      },
    ];

    return (
      <ShowcaseDocument
        title="TeaCMS Prototype | @harrhy/ui"
        theme={compactGraphiteTheme}
      >
        <StudioShell
          topLeft={
            <>
              {props.isOperator ? (
                <DomainSwitcher
                  currentId="app:ui"
                  requestUrl={props.requestUrl ?? "https://ui.harrhy.xyz/"}
                  enabled
                  homeHref="/prototypes/teacms"
                />
              ) : (
                <a href="/prototypes/teacms" mix={brandLinkStyles}>
                  TeaCMS
                </a>
              )}
              <span mix={studioTopSlashStyles}>/</span>
              <span mix={studioTopCrumbStyles}>jackharrhy.com (graphite)</span>
            </>
          }
          topRight={<Badge>graphiteTheme · compact</Badge>}
          sidebar={<StudioSidebarNav sections={sections} />}
        >
          <StudioMainPane>
            <CollectionToolbar
              title="TeaCMS Studio"
              description="Uses @harrhy/ui/studio with a page tree and plugin tabs."
              rightSlot={<Button variant="primary">Publish to ATProto</Button>}
            />
            <div mix={sectionCardStyles}>
              <Field id="cms-title" label="Page Title">
                <Input id="cms-title" value="World of Orbs" />
              </Field>
              <Field id="cms-body" label="Markdown Body">
                <Textarea
                  id="cms-body"
                  rows={6}
                  value={`# World of Orbs\n\nOne canonical stack: Remix 3 + Pure Lean 4 Core + @harrhy/orbit + @harrhy/ui.`}
                />
              </Field>
            </div>
          </StudioMainPane>
        </StudioShell>
      </ShowcaseDocument>
    );
  };
}

export function TelemetryPrototype(
  handle: Handle<{ isOperator?: boolean; requestUrl?: string }>,
) {
  return () => {
    const props = handle.props;
    const sections: StudioNavSection[] = [
      {
        title: "Telemetry Studio",
        items: [
          {
            id: "analytics",
            label: "Analytics",
            href: "/prototypes/telemetry",
            active: true,
          },
          {
            id: "logs",
            label: "Live OTLP Logs",
            href: "/prototypes/telemetry",
            badge: "18ms",
          },
          {
            id: "topology",
            label: "Lean Topology",
            href: "/prototypes/telemetry",
          },
        ],
      },
      {
        title: "@harrhy/ui",
        items: [
          {
            id: "back",
            label: "@harrhy/ui Catalog",
            href: "/?theme=graphite",
          },
          {
            id: "harbour",
            label: "Harbour /manage Prototype",
            href: "/prototypes/harbour-manage",
          },
        ],
      },
    ];

    return (
      <ShowcaseDocument
        title="Telemetry Studio Prototype | @harrhy/ui"
        theme={compactGraphiteTheme}
      >
        <StudioShell
          topLeft={
            <>
              {props.isOperator ? (
                <DomainSwitcher
                  currentId="app:ui"
                  requestUrl={props.requestUrl ?? "https://ui.harrhy.xyz/"}
                  enabled
                  homeHref="/prototypes/telemetry"
                />
              ) : (
                <a href="/prototypes/telemetry" mix={brandLinkStyles}>
                  Telemetry Studio
                </a>
              )}
              <span mix={studioTopSlashStyles}>/</span>
              <span mix={studioTopCrumbStyles}>graphiteTheme · compact</span>
            </>
          }
          topRight={<Badge>OTLP Live</Badge>}
          sidebar={<StudioSidebarNav sections={sections} />}
        >
          <StudioMainPane>
            <CollectionToolbar
              title="Telemetry Studio"
              description="Neutral high-contrast studio using @harrhy/ui/studio and @harrhy/ui/analytics."
            />
            <AnalyticsBody data={SAMPLE_ANALYTICS} />
          </StudioMainPane>
        </StudioShell>
      </ShowcaseDocument>
    );
  };
}

const iframeCardStyles = css({
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  borderRadius: "8px",
  overflow: "hidden",
});

const iframeBarStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "0.75rem",
  padding: "0.5rem 0.85rem",
  background: tokens.canvas,
  borderBottom: `1px solid ${tokens.border}`,
  fontSize: "0.78rem",
  color: tokens.muted,
});

const iframeOpenLinkStyles = css({
  color: tokens.ink,
  textDecoration: "none",
  fontFamily: tokens.font.mono,
  fontSize: "0.74rem",
  padding: "0.2rem 0.5rem",
  border: `1px solid ${tokens.border}`,
  borderRadius: "4px",
  background: tokens.surface,
  "&:hover": {
    borderColor: tokens.accent,
    color: tokens.accent,
  },
});

export function IframePreviewFrame(
  handle: Handle<{
    title: string;
    src: string;
    openHref: string;
    height?: string;
  }>,
) {
  return () => {
    const props = handle.props;
    return (
      <div mix={iframeCardStyles}>
        <div mix={iframeBarStyles}>
          <span style="font-family:var(--hui-font-mono)">{props.title}</span>
          <a
            href={props.openHref}
            target="_blank"
            rel="noopener noreferrer"
            mix={iframeOpenLinkStyles}
          >
            Open full screen ↗
          </a>
        </div>
        <iframe
          title={props.title}
          src={props.src}
          style={`width:100%;height:${props.height ?? "640px"};border:0;display:block;background:var(--hui-canvas)`}
        />
      </div>
    );
  };
}

export function StudioChromeEmbed(
  handle: Handle<{
    themeId: ShowcaseThemeId;
    density: ShowcaseDensity;
  }>,
) {
  return () => {
    const { themeId, density } = handle.props;
    const theme = resolveShowcaseTheme(themeId, density);
    const sections: StudioNavSection[] = [
      {
        title: "Workspace",
        items: [
          {
            id: "overview",
            label: "Overview",
            href: "#overview",
            active: true,
          },
          { id: "queue", label: "Review Queue", href: "#queue", badge: "4" },
          { id: "members", label: "Members", href: "#members" },
        ],
      },
      {
        title: "System",
        items: [
          { id: "settings", label: "Settings", href: "#settings" },
          { id: "audit", label: "Audit Log", href: "#audit" },
        ],
      },
    ];
    return (
      <ShowcaseDocument title="StudioShell Preview | @harrhy/ui" theme={theme}>
        <StudioShell
          topLeft={
            <>
              <strong style="font-family:var(--hui-font-mono);font-size:0.84rem">
                studio.harrhy.xyz
              </strong>
              <span mix={studioTopSlashStyles}>/</span>
              <span mix={studioTopCrumbStyles}>overview</span>
            </>
          }
          topRight={
            <StudioSegmentedControl
              options={[
                { label: "All", href: "#all", active: true },
                { label: "Active", href: "#active", active: false },
              ]}
            />
          }
          sidebar={<StudioSidebarNav sections={sections} />}
        >
          <StudioMainPane>
            <CollectionToolbar
              title="Studio Workspace"
              description="Encapsulated StudioShell preview showing sidebar navigation, top bar, toolbar, and main pane."
              rightSlot={<Button variant="primary">New item</Button>}
            />
            <div mix={sectionCardStyles}>
              <Inline>
                <StudioStatusPill status="published" label="healthy" />
                <StudioStatusPill status="pending" label="degraded" />
                <Badge>{themeId}</Badge>
                <Badge>{density}</Badge>
              </Inline>
              <Text tone="muted">
                Every studio app (Infra, TeaCMS, Harbour /manage, Lists, Plow)
                composes this same shell with its own theme and density tokens.
              </Text>
            </div>
          </StudioMainPane>
        </StudioShell>
      </ShowcaseDocument>
    );
  };
}

export function UiPrototypeFramePage(
  handle: Handle<{
    activeId: "proto-harbour" | "proto-teacms" | "proto-telemetry";
    title: string;
    description: string;
    embedSrc: string;
    themeId: ShowcaseThemeId;
    density: ShowcaseDensity;
    origin: string;
    isOperator?: boolean;
    requestUrl?: string;
  }>,
) {
  return () => {
    const props = handle.props;
    return (
      <ShowcasePageShell
        activeNavId={props.activeId}
        crumb={`prototypes / ${props.title.toLowerCase()}`}
        title={props.title}
        themeId={props.themeId}
        density={props.density}
        basePath={
          props.activeId === "proto-harbour"
            ? "/prototypes/harbour-manage"
            : props.activeId === "proto-teacms"
              ? "/prototypes/teacms"
              : "/prototypes/telemetry"
        }
        promptText={buildRootUiPrompt(props.origin)}
        isOperator={props.isOperator}
        requestUrl={props.requestUrl}
      >
        <div style="display:flex;flex-direction:column;gap:1rem">
          <div>
            <Heading level={1}>{props.title}</Heading>
            <Text tone="muted">{props.description}</Text>
          </div>
          <IframePreviewFrame
            title={props.title}
            src={props.embedSrc}
            openHref={props.embedSrc}
            height="720px"
          />
        </div>
      </ShowcasePageShell>
    );
  };
}
