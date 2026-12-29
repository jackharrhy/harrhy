import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@harrhy/ui/accordion";
import { AnalyticsBody } from "@harrhy/ui/analytics";
import { BaseballField, type FieldPlayer } from "@harrhy/ui/baseball";
import { brandTileSvg } from "@harrhy/ui/brand-tile";
import { CodeBlock, type CodeToken } from "@harrhy/ui/code";
import { SearchableSelect, TagCombobox } from "@harrhy/ui/combobox";
import {
  DialogClose,
  DialogDescription,
  DialogRoot,
  DialogSurface,
  DialogTitle,
  DialogTrigger,
} from "@harrhy/ui/dialog";
import { highlightCode } from "@harrhy/ui/highlight";
import { Icon, type IconName } from "@harrhy/ui/icons";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@harrhy/ui/menu";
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
import { Popover, PopoverContent, PopoverTrigger } from "@harrhy/ui/popover";
import { Select } from "@harrhy/ui/select";
import { space } from "@harrhy/ui/spacing";
import {
  CollectionToolbar,
  StudioMainPane,
  StudioShell,
  StudioSidebarNav,
  StudioStatCard,
  StudioStatGrid,
  StudioStatusPill,
  studioTopCrumbStyles,
  studioTopSlashStyles,
  type StudioNavSection,
} from "@harrhy/ui/studio";
import { Tab, TabList, TabPanel, Tabs } from "@harrhy/ui/tabs";
import {
  composeTheme,
  densityOverrides,
  themeStyles,
  tokens,
} from "@harrhy/ui/theme";
import { createToastManager, Toaster, type ToastData } from "@harrhy/ui/toast";
import {
  Tooltip,
  TooltipContent,
  TooltipGroup,
  TooltipTrigger,
} from "@harrhy/ui/tooltip";
import { css, type Handle, type RemixNode } from "remix/component";
import { CopyButtonIsland } from "../../client/ui-islands.tsx";
import { DomainSwitcher } from "../domain-switcher.tsx";
import {
  COMPONENT_GROUPS,
  FIXTURE_ENTITIES,
  SAMPLE_ANALYTICS,
  SHOWCASE_THEMES,
  type ComponentGroupId,
  type ShowcaseDensity,
  type ShowcaseThemeId,
} from "./fixtures.ts";
import {
  buildEntryPrompt,
  buildGroupPrompt,
  buildImportSnippet,
  buildRootUiPrompt,
  entriesForGroup,
} from "./llms.ts";
import {
  brandLinkStyles,
  buildShowcaseQuery,
  compactGraphiteTheme,
  formGridStyles,
  sectionCardStyles,
  ShowcaseDocument,
  ShowcasePageShell,
} from "./shell.tsx";
import { UI_CATALOG, type UiCatalogEntry } from "./ui-catalog.gen.ts";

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

const catalogGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(17rem, 1fr))",
  gap: space(1.5),
});

const catalogCardStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: space(1),
  padding: `${space(1.75)} ${space(2)}`,
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  borderRadius: tokens.panel.radius,
  textDecoration: "none",
  color: tokens.ink,
  transition: "border-color 120ms ease, background 120ms ease",
  "&:hover": {
    borderColor: tokens.accent,
    background: tokens.hoverSurface,
  },
});

const catalogCardHeaderStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: space(1),
});

const catalogCardTitleStyles = css({
  fontFamily: tokens.font.display,
  fontWeight: 600,
  fontSize: "0.95rem",
  color: tokens.ink,
});

const catalogCardDescStyles = css({
  margin: 0,
  fontSize: "0.82rem",
  color: tokens.muted,
  lineHeight: 1.45,
});

const monoMetaStyles = css({
  fontFamily: tokens.font.mono,
  fontSize: "0.75rem",
  color: tokens.muted,
});

const refCardStyles = css({
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  borderRadius: tokens.panel.radius,
  padding: `${space(1.75)} ${space(2)}`,
  display: "flex",
  flexDirection: "column",
  gap: space(1.25),
});

const refCardHeaderStyles = css({
  display: "flex",
  alignItems: "flex-start",
  justifyContent: "space-between",
  gap: space(1.5),
  flexWrap: "wrap",
});

const refCardMetaRowStyles = css({
  display: "flex",
  alignItems: "center",
  gap: space(1),
  flexWrap: "wrap",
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

const sourceLinkStyles = css({
  fontFamily: tokens.font.mono,
  fontSize: "0.75rem",
  color: tokens.accent,
  textDecoration: "none",
  "&:hover": {
    textDecoration: "underline",
  },
});

const themeSwatchGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(18rem, 1fr))",
  gap: space(1.5),
});

const themeCardStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: space(1),
  padding: `${space(1.75)} ${space(2)}`,
  borderRadius: tokens.panel.radius,
  border: "1px solid var(--hui-border)",
  background: "var(--hui-canvas)",
  color: "var(--hui-ink)",
  fontFamily: "var(--hui-font-ui)",
});

const themeSurfacePreviewStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: space(0.75),
  padding: space(1.25),
  background: "var(--hui-surface)",
  border: "1px solid var(--hui-border)",
  borderRadius: "var(--hui-panel-radius)",
});

const swatchRowStyles = css({
  display: "flex",
  gap: space(0.5),
  flexWrap: "wrap",
});

const swatchChipStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: "0.35rem",
  padding: "0.2rem 0.45rem",
  borderRadius: "4px",
  border: "1px solid var(--hui-border)",
  background: "var(--hui-surface)",
  fontFamily: "var(--hui-font-mono)",
  fontSize: "0.68rem",
  color: "var(--hui-ink)",
});

const swatchDotStyles = css({
  width: "0.7rem",
  height: "0.7rem",
  borderRadius: "999px",
  border: "1px solid rgba(128,128,128,0.35)",
  flexShrink: 0,
});

const densityCompareGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(18rem, 1fr))",
  gap: space(1.5),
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
  height: "0.75rem",
  background: tokens.accent,
  borderRadius: "2px",
});

const previewSubgridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(16rem, 1fr))",
  gap: space(1.5),
  alignItems: "start",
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

const QUICKSTART_SNIPPET = `import { Button, Field, Input } from "@harrhy/ui/native";
import { StudioDocument, StudioShell } from "@harrhy/ui/studio";
import { composeTheme, densityOverrides, harbourTheme, tokens } from "@harrhy/ui/theme";
import { space } from "@harrhy/ui/spacing";
import { css, type Handle } from "remix/component";

const cardStyles = css({
  background: tokens.surface,
  border: \`1px solid \${tokens.border}\`,
  padding: space(2),
});

export function Demo(handle: Handle) {
  return () => (
    <StudioDocument title="Demo" theme={composeTheme(harbourTheme, densityOverrides.compact)}>
      <StudioShell topLeft={<strong>My App</strong>}>
        <div mix={cardStyles}>
          <Field id="q" label="Search"><Input id="q" /></Field>
          <Button variant="primary">Run</Button>
        </div>
      </StudioShell>
    </StudioDocument>
  );
}`;

function CatalogReferenceCard(
  handle: Handle<{
    entry: UiCatalogEntry;
    origin: string;
    colorScheme: "light" | "dark";
  }>,
) {
  return () => {
    const { entry, origin, colorScheme } = handle.props;
    const importSnippet = buildImportSnippet(entry);
    const usageLabel =
      entry.usageCount === 1
        ? "used in 1 file"
        : `used in ${entry.usageCount} files`;

    return (
      <article id={`entry-${entry.id}`} mix={refCardStyles}>
        <div mix={refCardHeaderStyles}>
          <div>
            <Heading level={3}>{entry.title}</Heading>
            <Text tone="muted">{entry.summary}</Text>
          </div>
          <div mix={refCardMetaRowStyles}>
            <Badge>{usageLabel}</Badge>
            <a
              href={entry.githubUrl}
              target="_blank"
              rel="noreferrer"
              mix={sourceLinkStyles}
            >
              {entry.sourcePath}
            </a>
            <CopyButtonIsland
              value={buildEntryPrompt(entry, origin)}
              label="Copy prompt"
              copiedLabel="Copied!"
              variant="quiet"
            />
          </div>
        </div>

        <CodeBlock
          label={entry.importPath}
          language="ts"
          source={importSnippet}
          tokens={tokensFor(importSnippet, "typescript", colorScheme)}
        />

        {entry.exports.length > 0 ? (
          <div>
            <div mix={monoMetaStyles} style="margin-bottom:0.35rem">
              Exports ({entry.exports.length})
            </div>
            <div mix={symbolListStyles}>
              {entry.exports.map((sym) => (
                <span key={sym} mix={symbolPillStyles}>
                  {sym}
                </span>
              ))}
            </div>
          </div>
        ) : null}

        {entry.propTypes.length > 0 ? (
          <Stack>
            {entry.propTypes.map((pt) => (
              <CodeBlock
                key={pt.name}
                label={pt.name}
                language="ts"
                source={pt.declaration}
                tokens={tokensFor(pt.declaration, "typescript", colorScheme)}
              />
            ))}
          </Stack>
        ) : null}
      </article>
    );
  };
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
    const themeEntry = SHOWCASE_THEMES[themeId];
    const totalUsages = UI_CATALOG.reduce((acc, e) => acc + e.usageCount, 0);
    const tokenEntries = entriesForGroup("tokens");

    return (
      <ShowcasePageShell
        title="Overview & Catalog"
        crumb="overview"
        activeNavId="overview"
        basePath="/"
        themeId={themeId}
        density={density}
        promptText={buildRootUiPrompt(origin)}
        isOperator={isOperator}
        requestUrl={requestUrl}
      >
        <Stack>
          <CollectionToolbar
            title="@harrhy/ui Design System"
            description="Remix 3 component library and token system powering Silicon Harbour, TeaCMS, Infra, Telemetry, and Sluggers. Switch themes or density live above."
            rightSlot={
              <Inline>
                <ButtonLink href={`/tokens${q}`} variant="secondary">
                  Explore 8 Themes
                </ButtonLink>
                <ButtonLink href={`/components/overlays${q}`} variant="primary">
                  @remix-run/ui Overlays
                </ButtonLink>
              </Inline>
            }
          />

          <StudioStatGrid>
            <StudioStatCard
              label="Subpath Exports"
              value={String(UI_CATALOG.length)}
              note="Auto-indexed from package.json"
            />
            <StudioStatCard
              label="Built-in Themes"
              value={String(Object.keys(SHOWCASE_THEMES).length)}
              note="2 densities · standard & compact"
            />
            <StudioStatCard
              label="Monorepo Imports"
              value={String(totalUsages)}
              note="Across apps/* and packages/*"
            />
            <StudioStatCard
              label="Machine Readable"
              value="/llms.txt"
              note="Plus /catalog.json & Copy Prompt"
            />
          </StudioStatGrid>

          <div mix={sectionCardStyles}>
            <Heading level={2}>Component Groups</Heading>
            <div mix={catalogGridStyles}>
              {COMPONENT_GROUPS.map((group) => {
                const entries = entriesForGroup(group.id);
                return (
                  <a
                    key={group.id}
                    href={`/components/${group.id}${q}`}
                    mix={catalogCardStyles}
                  >
                    <div mix={catalogCardHeaderStyles}>
                      <span mix={catalogCardTitleStyles}>{group.label}</span>
                      <Badge>{entries.length}</Badge>
                    </div>
                    <p mix={catalogCardDescStyles}>{group.description}</p>
                    <span mix={monoMetaStyles}>
                      {entries.map((e) => e.id).join(" · ")}
                    </span>
                  </a>
                );
              })}

              <a href={`/tokens${q}`} mix={catalogCardStyles}>
                <div mix={catalogCardHeaderStyles}>
                  <span mix={catalogCardTitleStyles}>
                    Themes, Tokens &amp; Runtime
                  </span>
                  <Badge>{tokenEntries.length}</Badge>
                </div>
                <p mix={catalogCardDescStyles}>
                  Live swatches for all 8 themes, standard vs compact density
                  comparison, space() scale, recipes, fonts, and client runtime.
                </p>
                <span mix={monoMetaStyles}>
                  {tokenEntries.map((e) => e.id).join(" · ")}
                </span>
              </a>
            </div>
          </div>

          <div mix={sectionCardStyles}>
            <Heading level={2}>Remix 3 Quick Start</Heading>
            <Text tone="muted">
              Components use <code>mix={"{css({...})}"}</code> with{" "}
              <code>tokens</code> from <code>@harrhy/ui/theme</code> and{" "}
              <code>space()</code> from <code>@harrhy/ui/spacing</code>.
            </Text>
            <CodeBlock
              label="Quick Start"
              language="tsx"
              source={QUICKSTART_SNIPPET}
              tokens={tokensFor(
                QUICKSTART_SNIPPET,
                "tsx",
                themeEntry.tokens.colorScheme,
              )}
            />
          </div>

          <div mix={sectionCardStyles}>
            <Heading level={2}>In-Context Prototypes</Heading>
            <div mix={catalogGridStyles}>
              <a href="/prototypes/harbour-manage" mix={catalogCardStyles}>
                <div mix={catalogCardHeaderStyles}>
                  <span mix={catalogCardTitleStyles}>
                    Silicon Harbour /manage
                  </span>
                  <Badge>harbour</Badge>
                </div>
                <p mix={catalogCardDescStyles}>
                  Full multi-role directory moderation, entity editor, and ReBAC
                  access control studio.
                </p>
              </a>
              <a href="/prototypes/teacms" mix={catalogCardStyles}>
                <div mix={catalogCardHeaderStyles}>
                  <span mix={catalogCardTitleStyles}>TeaCMS Studio</span>
                  <Badge>graphite</Badge>
                </div>
                <p mix={catalogCardDescStyles}>
                  ATProto page tree and site plugin editor built on StudioShell.
                </p>
              </a>
              <a href="/prototypes/telemetry" mix={catalogCardStyles}>
                <div mix={catalogCardHeaderStyles}>
                  <span mix={catalogCardTitleStyles}>Telemetry Studio</span>
                  <Badge>graphite</Badge>
                </div>
                <p mix={catalogCardDescStyles}>
                  Live OTLP analytics dashboard using @harrhy/ui/analytics.
                </p>
              </a>
            </div>
          </div>
        </Stack>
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

    return (
      <ShowcasePageShell
        title="Themes, Density & Spacing"
        crumb="tokens"
        activeNavId="tokens"
        basePath="/tokens"
        themeId={themeId}
        density={density}
        promptText={buildGroupPrompt("tokens", tokenEntries, origin)}
        isOperator={isOperator}
        requestUrl={requestUrl}
      >
        <Stack>
          <CollectionToolbar
            title="Themes, Density & Spacing"
            description="All 8 built-in @harrhy/ui themes, standard vs compact density overrides, and the deterministic space() scale."
          />

          <div mix={sectionCardStyles}>
            <Heading level={2}>Built-in Themes (8)</Heading>
            <Text tone="muted">
              Each card renders inside its own <code>themeRoot(...)</code>{" "}
              scope. Click any theme to activate it across the entire catalog.
            </Text>
            <div mix={themeSwatchGridStyles}>
              {themeIds.map((id) => {
                const t = SHOWCASE_THEMES[id];
                const isActive = id === themeId;
                const swatches = [
                  ["canvas", t.tokens.canvas],
                  ["surface", t.tokens.surface],
                  ["ink", t.tokens.ink],
                  ["accent", t.tokens.accent],
                  ["border", t.tokens.border],
                  ["danger", t.tokens.danger],
                  ["success", t.tokens.success],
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
                    <div mix={catalogCardHeaderStyles}>
                      <strong style="font-family:var(--hui-font-display);font-size:1rem">
                        {t.label}
                      </strong>
                      <span style="font-family:var(--hui-font-mono);font-size:0.7rem;color:var(--hui-muted)">
                        {id}Theme · {t.tokens.colorScheme}
                      </span>
                    </div>
                    <div mix={themeSurfacePreviewStyles}>
                      <p style="margin:0;font-size:0.8rem;color:var(--hui-muted)">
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
                      <div style="display:flex;align-items:center;justify-content:space-between;gap:0.5rem;flex-wrap:wrap;margin-top:0.25rem">
                        <span style="font-family:var(--hui-font-mono);font-size:0.7rem;color:var(--hui-muted)">
                          radius: {t.tokens.controlRadius}
                        </span>
                        <ButtonLink
                          href={`/tokens${buildShowcaseQuery(id, density)}`}
                          variant={isActive ? "primary" : "secondary"}
                        >
                          {isActive ? "Active theme" : `Preview ${t.label}`}
                        </ButtonLink>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div mix={sectionCardStyles}>
            <Heading level={2}>
              Density Comparison (standard vs compact)
            </Heading>
            <Text tone="muted">
              <code>densityOverrides.compact</code> tightens spacing and table
              cell padding without shrinking typography or hit targets.
            </Text>
            <div mix={densityCompareGridStyles}>
              {(["standard", "compact"] as const).map((d) => (
                <div
                  key={d}
                  mix={[
                    themeStyles(
                      composeTheme(activeTheme.tokens, densityOverrides[d]),
                    ),
                    themeCardStyles,
                  ]}
                >
                  <div mix={catalogCardHeaderStyles}>
                    <strong>densityOverrides.{d}</strong>
                    <Badge>{d === density ? "active" : "preview"}</Badge>
                  </div>
                  <div mix={themeSurfacePreviewStyles}>
                    <Field id={`density-${d}-input`} label="Workspace name">
                      <Input
                        id={`density-${d}-input`}
                        defaultValue="Silicon Harbour"
                      />
                    </Field>
                    <Inline>
                      <Button variant="primary">Save</Button>
                      <Button variant="secondary">Cancel</Button>
                    </Inline>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div mix={sectionCardStyles}>
            <Heading level={2}>Spacing Scale — space(n)</Heading>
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
          </div>

          <Heading level={2}>Token &amp; Runtime Reference</Heading>
          {tokenEntries.map((entry) => (
            <CatalogReferenceCard
              key={entry.id}
              entry={entry}
              origin={origin}
              colorScheme={activeTheme.tokens.colorScheme}
            />
          ))}
        </Stack>
      </ShowcasePageShell>
    );
  };
}

function renderGroupPreview(
  group: ComponentGroupId,
  themeId: ShowcaseThemeId,
  colorScheme: "light" | "dark",
): RemixNode {
  switch (group) {
    case "actions":
      return (
        <Stack>
          <div mix={sectionCardStyles}>
            <Heading level={2}>Buttons, Links &amp; CopyButtonIsland</Heading>
            <Text tone="muted">
              Rendered from <code>@harrhy/ui/native</code> and{" "}
              <code>@harrhy/ui/copy-button</code> under{" "}
              <code>{themeId}Theme</code>.
            </Text>
            <Inline>
              <Button variant="primary">Primary Action</Button>
              <Button variant="secondary">Secondary</Button>
              <Button variant="quiet">Quiet</Button>
              <Button variant="danger">Danger</Button>
              <Button disabled>Disabled</Button>
              <ButtonLink href="/prototypes/harbour-manage" variant="primary">
                Open Harbour Prototype
              </ButtonLink>
              <CopyButtonIsland
                value="pnpm add @harrhy/ui"
                label="Copy install"
                copiedLabel="Copied!"
                variant="secondary"
              />
            </Inline>
          </div>
          <div mix={sectionCardStyles}>
            <Heading level={2}>Pagination (@harrhy/ui/pagination)</Heading>
            <Pagination
              total={142}
              limit={20}
              offset={40}
              placement="top"
              itemLabel="entries"
              buildHref={(page) => `/components/actions?page=${page}`}
            />
          </div>
        </Stack>
      );

    case "forms":
      return (
        <Stack>
          <div mix={sectionCardStyles}>
            <Heading level={2}>Fields, Inputs, Textarea &amp; Checkbox</Heading>
            <div mix={formGridStyles}>
              <Field
                id="demo-name"
                label="Entity Name"
                description="Canonical public display name"
              >
                <Input id="demo-name" defaultValue="CoLab Software" />
              </Field>
              <Field
                id="demo-slug"
                label="Slug"
                error="Slug must be lowercase kebab-case"
              >
                <Input
                  id="demo-slug"
                  defaultValue="CoLab_Software"
                  aria-invalid="true"
                />
              </Field>
            </div>
            <Field id="demo-bio" label="Description">
              <Textarea
                id="demo-bio"
                rows={3}
                defaultValue="Design review platform for mechanical engineering teams."
              />
            </Field>
            <Inline>
              <Checkbox id="demo-member" defaultChecked>
                Verified member
              </Checkbox>
              <div style="min-width:12rem">
                <Range id="demo-range" min={0} max={100} value={65}>
                  Rate limit threshold
                </Range>
              </div>
            </Inline>
          </div>

          <div mix={sectionCardStyles}>
            <Heading level={2}>
              Select (@remix-run/ui) &amp; Combobox (@harrhy/ui/combobox)
            </Heading>
            <div mix={formGridStyles}>
              <Field id="demo-select" label="Theme Preset">
                <Select
                  id="demo-select"
                  name="preset"
                  defaultValue="harbour"
                  options={[
                    { value: "clean", label: "Clean" },
                    { value: "harbour", label: "Harbour" },
                    { value: "graphite", label: "Graphite" },
                    { value: "sluggers", label: "Sluggers" },
                  ]}
                />
              </Field>
              <Field id="demo-searchable" label="SearchableSelect">
                <SearchableSelect
                  id="demo-searchable"
                  name="entity"
                  defaultValue="company-colab"
                  fallbackMonogram
                  options={FIXTURE_ENTITIES.slice(0, 5).map((e) => ({
                    value: e.id,
                    label: e.name,
                    badge: e.kind,
                  }))}
                />
              </Field>
            </div>
            <Field id="demo-tags" label="TagCombobox">
              <TagCombobox
                id="demo-tags"
                name="tags"
                defaultTags={["remix", "lean"]}
                suggestions={["remix", "lean", "atproto", "design-system"]}
              />
            </Field>
          </div>
        </Stack>
      );

    case "overlays":
      return (
        <Stack>
          <div mix={sectionCardStyles}>
            <Heading level={2}>
              DialogRoot, Popover, Tooltip &amp; Menu (@remix-run/ui 0.16)
            </Heading>
            <Text tone="muted">
              Composable accessible overlay primitives wrapping{" "}
              <code>@remix-run/ui</code> 0.16 with theme tokens and portal
              support.
            </Text>
            <Inline>
              <DialogRoot>
                <DialogTrigger variant="primary">Open DialogRoot</DialogTrigger>
                <DialogSurface backdrop>
                  <DialogTitle>Confirm Deployment</DialogTitle>
                  <DialogDescription>
                    Deploy the latest @harrhy/ui token bundle to ui.harrhy.xyz.
                  </DialogDescription>
                  <Inline style="margin-top:1rem">
                    <DialogClose variant="primary">Confirm</DialogClose>
                    <DialogClose variant="secondary">Cancel</DialogClose>
                  </Inline>
                </DialogSurface>
              </DialogRoot>

              <Popover>
                <PopoverTrigger variant="secondary">
                  Open Popover
                </PopoverTrigger>
                <PopoverContent open={false} onHide={() => {}}>
                  <Text>
                    Anchored floating surface with automatic focus restoration.
                  </Text>
                </PopoverContent>
              </Popover>

              <TooltipGroup>
                <Tooltip>
                  <TooltipTrigger variant="quiet">Hover Tooltip</TooltipTrigger>
                  <TooltipContent arrow>
                    Accessible hover &amp; focus tooltip
                  </TooltipContent>
                </Tooltip>
              </TooltipGroup>

              <Menu>
                <MenuTrigger variant="secondary">Actions Menu</MenuTrigger>
                <MenuContent>
                  <MenuItem name="edit">Edit entry</MenuItem>
                  <MenuItem name="duplicate">Duplicate</MenuItem>
                  <MenuItem name="archive">Archive</MenuItem>
                </MenuContent>
              </Menu>
            </Inline>
          </div>

          <div mix={previewSubgridStyles}>
            <div mix={sectionCardStyles}>
              <Heading level={2}>Accordion (@harrhy/ui/accordion)</Heading>
              <Accordion defaultValue="acc-tokens">
                <AccordionItem value="acc-tokens">
                  <AccordionTrigger>How do theme tokens work?</AccordionTrigger>
                  <AccordionContent>
                    <Text tone="muted">
                      <code>themeRoot(theme)</code> emits CSS custom properties
                      consumed by <code>tokens.*</code> inside{" "}
                      <code>css()</code> recipes.
                    </Text>
                  </AccordionContent>
                </AccordionItem>
                <AccordionItem value="acc-islands">
                  <AccordionTrigger>
                    When do I need clientEntry?
                  </AccordionTrigger>
                  <AccordionContent>
                    <Text tone="muted">
                      Wrap interactive client widgets in{" "}
                      <code>clientEntry()</code> so{" "}
                      <code>createIslandRuntime</code> hydrates them selectively
                      in the browser.
                    </Text>
                  </AccordionContent>
                </AccordionItem>
              </Accordion>
            </div>

            <div mix={sectionCardStyles}>
              <Heading level={2}>Tabs (@harrhy/ui/tabs)</Heading>
              <Tabs defaultActiveTab="overview">
                <TabList aria-label="Component tabs">
                  <Tab name="overview">Overview</Tab>
                  <Tab name="tokens">Tokens</Tab>
                  <Tab name="a11y">Accessibility</Tab>
                </TabList>
                <TabPanel name="overview">
                  <Text tone="muted">
                    Keyboard-navigable tabs backed by{" "}
                    <code>@remix-run/ui/tabs</code>.
                  </Text>
                </TabPanel>
                <TabPanel name="tokens">
                  <Text tone="muted">
                    Uses <code>navigationStripStyles</code> and{" "}
                    <code>navigationItemStyles</code>.
                  </Text>
                </TabPanel>
                <TabPanel name="a11y">
                  <Text tone="muted">
                    Roving tabindex and automatic ARIA tab/tabpanel wiring.
                  </Text>
                </TabPanel>
              </Tabs>
            </div>
          </div>
        </Stack>
      );

    case "feedback": {
      const toastManager = createToastManager<ToastData>();
      toastManager.add({
        title: "Catalog synced",
        description: "28 @harrhy/ui subpaths indexed from packages/ui.",
        data: { tone: "success" },
      });
      return (
        <Stack>
          <div mix={sectionCardStyles}>
            <Heading level={2}>Badges, Progress &amp; Toast / Toaster</Heading>
            <Inline>
              <Badge>company</Badge>
              <Badge>group</Badge>
              <Badge>person</Badge>
              <Badge>project</Badge>
              <Badge>member</Badge>
            </Inline>
            <Progress value={72} max={100} />
            <Toaster
              manager={toastManager}
              label="Preview notifications"
              mix={css({ position: "static", maxWidth: "24rem" })}
            />
          </div>
          <Notice tone="neutral">
            Neutral: Zanzibar ReBAC tuples are synced automatically on mutation.
          </Notice>
          <Notice tone="success">
            Success: Published job posting and emitted OTLP completion event.
          </Notice>
          <Notice tone="danger">
            Danger: Career-fair flood lever is paused. New jobs queue as
            pending.
          </Notice>
          <Panel>
            <Heading level={3}>Native Panel</Heading>
            <Text tone="muted">
              Surface container using the active theme&apos;s radius, border,
              and elevation tokens.
            </Text>
          </Panel>
        </Stack>
      );
    }

    case "layout": {
      const sampleTiles = [
        { label: "ui", emoji: "🎨", color: "#243f4d" },
        { label: "harbour", emoji: "⚓", color: "#1d4ed8" },
        { label: "sluggers", emoji: "⚾", color: "#166534" },
      ];
      return (
        <Stack>
          <div mix={sectionCardStyles}>
            <Heading level={2}>
              Breadcrumbs, Collapsible, Status Pills &amp; BrandTile
            </Heading>
            <Breadcrumbs>
              <BreadcrumbList>
                <BreadcrumbItem>
                  <BreadcrumbLink href="/">@harrhy/ui</BreadcrumbLink>
                </BreadcrumbItem>
                <BreadcrumbSeparator>/</BreadcrumbSeparator>
                <BreadcrumbItem>
                  <BreadcrumbPage>Layout &amp; Studio Chrome</BreadcrumbPage>
                </BreadcrumbItem>
              </BreadcrumbList>
            </Breadcrumbs>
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
          </div>

          <div mix={sectionCardStyles}>
            <Heading level={2}>Semantic Table</Heading>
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
                  {FIXTURE_ENTITIES.slice(0, 5).map((e) => (
                    <TableRow key={e.id}>
                      <TableCell>
                        <strong>{e.name}</strong>
                      </TableCell>
                      <TableCell>
                        <Badge>{e.kind}</Badge>
                      </TableCell>
                      <TableCell>
                        {e.affiliations.length
                          ? e.affiliations.join(", ")
                          : "-"}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          </div>
        </Stack>
      );
    }

    case "data": {
      const iconNames: readonly IconName[] = [
        "back",
        "play",
        "pause",
        "power",
        "sync",
      ];
      const leanSource = `theorem harbour_no_superadmin_escalation (tuples : List Tuple) (sysId did : String)
    (hNoDirect : ∀ t ∈ tuples, ¬(t.objType = "system" ∧ t.objId = sysId ∧ t.rel = "superadmin")) :
    ¬ Derives Data.Harbour.harbourModel tuples "system" sysId "superadmin" "did" did := by
  intro h; cases h with | step hlk hrw => ...`;
      return (
        <Stack>
          <div mix={sectionCardStyles}>
            <Heading level={2}>CodeBlock &amp; Syntax Highlighter</Heading>
            <CodeBlock
              label="Zanzibar.lean"
              language="lean"
              source={leanSource}
              tokens={tokensFor(leanSource, "lean", colorScheme)}
            />
          </div>

          <div mix={sectionCardStyles}>
            <Heading level={2}>Icons (@harrhy/ui/icons)</Heading>
            <Inline>
              {iconNames.map((name) => (
                <span key={name} mix={symbolPillStyles}>
                  <span style="display:inline-flex;align-items:center;gap:0.35rem">
                    <Icon name={name} />
                    {name}
                  </span>
                </span>
              ))}
            </Inline>
          </div>

          <div mix={sectionCardStyles}>
            <Heading level={2}>AnalyticsBody (@harrhy/ui/analytics)</Heading>
            <AnalyticsBody data={SAMPLE_ANALYTICS} />
          </div>

          <div mix={sectionCardStyles}>
            <Heading level={2}>BaseballField (@harrhy/ui/baseball)</Heading>
            <BaseballField
              label="St. John's Nine"
              players={SAMPLE_BASEBALL_PLAYERS}
              selectedId="p5"
            />
          </div>
        </Stack>
      );
    }
  }
}

export function UiComponentGroupPage(
  handle: Handle<{
    group: ComponentGroupId;
    themeId: ShowcaseThemeId;
    density: ShowcaseDensity;
    origin: string;
    isOperator?: boolean;
    requestUrl?: string;
  }>,
) {
  return () => {
    const { group, themeId, density, origin, isOperator, requestUrl } =
      handle.props;
    const meta =
      COMPONENT_GROUPS.find((g) => g.id === group) ?? COMPONENT_GROUPS[0];
    const entries = entriesForGroup(group);
    const colorScheme = SHOWCASE_THEMES[themeId].tokens.colorScheme;

    return (
      <ShowcasePageShell
        title={meta.label}
        crumb={`components / ${group}`}
        activeNavId={group}
        basePath={`/components/${group}`}
        themeId={themeId}
        density={density}
        promptText={buildGroupPrompt(group, entries, origin)}
        isOperator={isOperator}
        requestUrl={requestUrl}
      >
        <Stack>
          <CollectionToolbar
            title={meta.label}
            description={meta.description}
          />
          {renderGroupPreview(group, themeId, colorScheme)}
          <Heading level={2}>
            API Reference ({entries.length}{" "}
            {entries.length === 1 ? "subpath" : "subpaths"})
          </Heading>
          {entries.map((entry) => (
            <CatalogReferenceCard
              key={entry.id}
              entry={entry}
              origin={origin}
              colorScheme={colorScheme}
            />
          ))}
        </Stack>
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
              title="TeaCMS Studio (cleanTheme)"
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
              title="Telemetry Studio (graphiteTheme)"
              description="Dark theme using @harrhy/ui/studio and @harrhy/ui/analytics."
            />
            <AnalyticsBody data={SAMPLE_ANALYTICS} />
          </StudioMainPane>
        </StudioShell>
      </ShowcaseDocument>
    );
  };
}
