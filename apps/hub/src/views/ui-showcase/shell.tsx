import { space } from "@harrhy/ui/spacing";
import {
  StudioDocument,
  StudioMainPane,
  StudioSegmentedControl,
  StudioShell,
  StudioSidebarNav,
  studioFooterLinkStyles,
  studioSidebarFooterRowStyles,
  studioTopCrumbStyles,
  studioTopSlashStyles,
  type StudioNavSection,
} from "@harrhy/ui/studio";
import {
  composeTheme,
  densityOverrides,
  graphiteTheme,
  tokens,
  type ThemeTokens,
} from "@harrhy/ui/theme";
import { css, type Handle, type RemixNode } from "remix/component";
import { CopyButtonIsland } from "../../client/ui-islands.tsx";
import { DomainSwitcher } from "../domain-switcher.tsx";
import {
  COMPONENT_GROUPS,
  SHOWCASE_THEMES,
  type ShowcaseDensity,
  type ShowcaseThemeId,
} from "./fixtures.ts";
import { entriesForGroup } from "./llms.ts";

export const compactGraphiteTheme = composeTheme(
  graphiteTheme,
  densityOverrides.compact,
);

export const brandLinkStyles = css({
  color: tokens.ink,
  textDecoration: "none",
  fontFamily: tokens.font.display,
  fontWeight: 700,
  fontSize: "0.92rem",
  letterSpacing: "-0.02em",
  whiteSpace: "nowrap",
});

export const sectionCardStyles = css({
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  borderRadius: tokens.panel.radius,
  padding: `${space(2)} ${space(2.25)}`,
  display: "flex",
  flexDirection: "column",
  gap: space(1.5),
});

export const formGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(13rem, 1fr))",
  gap: space(1.5),
});

const workbenchBarStyles = css({
  display: "flex",
  alignItems: "center",
  gap: space(1),
  flexWrap: "wrap",
  justifyContent: "flex-end",
});

const llmsLinkStyles = css({
  fontFamily: tokens.font.mono,
  fontSize: "0.75rem",
  color: tokens.muted,
  textDecoration: "none",
  padding: `${space(0.375)} ${space(0.75)}`,
  border: `1px solid ${tokens.border}`,
  borderRadius: tokens.control.radius,
  whiteSpace: "nowrap",
  "&:hover": {
    color: tokens.ink,
    borderColor: tokens.control.border,
  },
});

const SHOWCASE_RESET_CSS = `
*, *::before, *::after { box-sizing: border-box; }
html { -webkit-font-smoothing: antialiased; -moz-osx-font-smoothing: grayscale; }
`;

export function buildShowcaseQuery(
  themeId: ShowcaseThemeId,
  density: ShowcaseDensity,
): string {
  const sp = new URLSearchParams();
  sp.set("theme", themeId);
  sp.set("density", density);
  return `?${sp.toString()}`;
}

export function resolveShowcaseTheme(
  themeId: ShowcaseThemeId,
  density: ShowcaseDensity,
): Readonly<ThemeTokens> {
  return composeTheme(
    SHOWCASE_THEMES[themeId].tokens,
    densityOverrides[density],
  );
}

export function ShowcaseDocument(
  handle: Handle<{
    title: string;
    theme: Readonly<ThemeTokens>;
    children: RemixNode;
  }>,
) {
  return () => {
    const props = handle.props;
    return (
      <StudioDocument
        title={props.title}
        theme={props.theme}
        head={<style>{SHOWCASE_RESET_CSS}</style>}
        clientScript="/assets/harbour-client.js"
      >
        {props.children}
      </StudioDocument>
    );
  };
}

export function buildShowcaseNav(
  activeId: string,
  themeId: ShowcaseThemeId,
  density: ShowcaseDensity = "compact",
): StudioNavSection[] {
  const q = buildShowcaseQuery(themeId, density);
  return [
    {
      title: "Design System",
      items: [
        {
          id: "overview",
          label: "Overview & Catalog",
          href: `/${q}`,
          active: activeId === "overview",
        },
        {
          id: "tokens",
          label: "Themes & Tokens",
          href: `/tokens${q}`,
          active: activeId === "tokens",
          badge: Object.keys(SHOWCASE_THEMES).length,
        },
      ],
    },
    {
      title: "Components",
      items: COMPONENT_GROUPS.map((group) => ({
        id: group.id,
        label: group.shortLabel,
        href: `/components/${group.id}${q}`,
        active: activeId === group.id,
        badge: entriesForGroup(group.id).length,
      })),
    },
    {
      title: "In-Context Prototypes",
      items: [
        {
          id: "proto-harbour",
          label: "Silicon Harbour /manage",
          href: "/prototypes/harbour-manage",
          active: activeId === "proto-harbour",
        },
        {
          id: "proto-teacms",
          label: "TeaCMS Studio",
          href: "/prototypes/teacms",
          active: activeId === "proto-teacms",
        },
        {
          id: "proto-telemetry",
          label: "Telemetry Studio",
          href: "/prototypes/telemetry",
          active: activeId === "proto-telemetry",
        },
      ],
    },
    {
      title: "Machine Readable",
      items: [
        {
          id: "llms",
          label: "llms.txt",
          href: "/llms.txt",
        },
        {
          id: "catalog-json",
          label: "catalog.json",
          href: "/catalog.json",
        },
      ],
    },
  ];
}

export function ShowcaseWorkbenchBar(
  handle: Handle<{
    basePath: string;
    themeId: ShowcaseThemeId;
    density: ShowcaseDensity;
    promptText: string;
  }>,
) {
  return () => {
    const { basePath, themeId, density, promptText } = handle.props;
    const themeIds = Object.keys(SHOWCASE_THEMES) as ShowcaseThemeId[];
    return (
      <div mix={workbenchBarStyles}>
        <StudioSegmentedControl
          options={(["standard", "compact"] as const).map((d) => ({
            label: d,
            href: `${basePath}${buildShowcaseQuery(themeId, d)}`,
            active: d === density,
          }))}
        />
        <StudioSegmentedControl
          options={themeIds.map((tid) => ({
            label: tid,
            href: `${basePath}${buildShowcaseQuery(tid, density)}`,
            active: tid === themeId,
          }))}
        />
        <CopyButtonIsland
          value={promptText}
          label="Copy prompt"
          copiedLabel="Copied!"
          variant="quiet"
        />
        <a href="/llms.txt" mix={llmsLinkStyles}>
          llms.txt
        </a>
      </div>
    );
  };
}

export function ShowcasePageShell(
  handle: Handle<{
    title: string;
    crumb: string;
    activeNavId: string;
    basePath: string;
    themeId: ShowcaseThemeId;
    density: ShowcaseDensity;
    promptText: string;
    isOperator?: boolean;
    requestUrl?: string;
    children: RemixNode;
  }>,
) {
  return () => {
    const props = handle.props;
    const themeEntry = SHOWCASE_THEMES[props.themeId];
    const resolvedTheme = resolveShowcaseTheme(props.themeId, props.density);
    return (
      <ShowcaseDocument
        title={`${props.title} · @harrhy/ui (${themeEntry.label})`}
        theme={resolvedTheme}
      >
        <StudioShell
          topLeft={
            <>
              {props.isOperator ? (
                <DomainSwitcher
                  currentId="app:ui"
                  requestUrl={props.requestUrl ?? "https://ui.harrhy.xyz/"}
                  enabled
                  homeHref={`/${buildShowcaseQuery(props.themeId, props.density)}`}
                />
              ) : (
                <a
                  href={`/${buildShowcaseQuery(props.themeId, props.density)}`}
                  mix={brandLinkStyles}
                >
                  @harrhy/ui
                </a>
              )}
              <span mix={studioTopSlashStyles}>/</span>
              <span mix={studioTopCrumbStyles}>{props.crumb}</span>
            </>
          }
          topRight={
            <ShowcaseWorkbenchBar
              basePath={props.basePath}
              themeId={props.themeId}
              density={props.density}
              promptText={props.promptText}
            />
          }
          sidebar={
            <StudioSidebarNav
              sections={buildShowcaseNav(
                props.activeNavId,
                props.themeId,
                props.density,
              )}
              footer={
                <div mix={studioSidebarFooterRowStyles}>
                  <span style="font-family:var(--hui-font-mono);font-size:0.72rem;color:var(--hui-muted)">
                    {props.themeId} · {props.density}
                  </span>
                  <a href="/llms.txt" mix={studioFooterLinkStyles}>
                    llms.txt
                  </a>
                </div>
              }
            />
          }
        >
          <StudioMainPane>{props.children}</StudioMainPane>
        </StudioShell>
      </ShowcaseDocument>
    );
  };
}
