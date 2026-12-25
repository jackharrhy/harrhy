import { studioBodyStyles, type StudioNavSection } from "@harrhy/ui/studio";
import {
  composeTheme,
  densityOverrides,
  graphiteTheme,
  themeRoot,
  themeStyles,
  tokens,
  type ThemeTokens,
} from "@harrhy/ui/theme";
import { css, type Handle, type RemixNode } from "remix/component";
import type { ShowcaseThemeId } from "./fixtures.ts";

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
  borderRadius: "6px",
  padding: "0.95rem 1.1rem",
  display: "flex",
  flexDirection: "column",
  gap: "0.75rem",
});

export const formGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(13rem, 1fr))",
  gap: "0.75rem",
});

const SHOWCASE_RESET_CSS = `
*, *::before, *::after { box-sizing: border-box; }
html { -webkit-font-smoothing: antialiased; -moz-osx-font-smoothing: grayscale; }
`;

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
      <html lang="en" {...themeRoot} mix={themeStyles(props.theme)}>
        <head>
          <meta charSet="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <title>{props.title}</title>
          <style>{SHOWCASE_RESET_CSS}</style>
        </head>
        <body mix={studioBodyStyles}>
          {props.children}
          <script type="module" src="/assets/harbour-client.js" />
        </body>
      </html>
    );
  };
}

export function buildShowcaseNav(
  activeId: string,
  themeId: ShowcaseThemeId,
): StudioNavSection[] {
  const tq = `?theme=${themeId}`;
  return [
    {
      title: "In-Context Prototypes",
      items: [
        {
          id: "proto-harbour",
          label: "Silicon Harbour /manage",
          href: "/prototypes/harbour-manage",
          active: activeId === "proto-harbour",
          badge: "PR 2",
          badgeTone: "accent",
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
      title: "@harrhy/ui Primitives",
      items: [
        {
          id: "buttons",
          label: "Buttons & Links",
          href: `/primitives/buttons${tq}`,
          active: activeId === "buttons",
        },
        {
          id: "forms",
          label: "Forms & Fields",
          href: `/primitives/forms${tq}`,
          active: activeId === "forms",
        },
        {
          id: "feedback",
          label: "Badges, Notices & Panels",
          href: `/primitives/feedback${tq}`,
          active: activeId === "feedback",
        },
        {
          id: "tables",
          label: "Tables & Disclosures",
          href: `/primitives/tables${tq}`,
          active: activeId === "tables",
        },
        {
          id: "analytics",
          label: "Analytics Dashboard",
          href: `/primitives/analytics${tq}`,
          active: activeId === "analytics",
        },
        {
          id: "code",
          label: "Code Blocks",
          href: `/primitives/code${tq}`,
          active: activeId === "code",
        },
      ],
    },
  ];
}
