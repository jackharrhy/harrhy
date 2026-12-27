import { JsonScript } from "@harrhy/orbit/remix";
import { renderProseSsrHtml } from "@harrhy/prose/ssr";
import type { SitePluginComponentSpec } from "@harrhy/teacms/plugins";
import { themeRoot, themeStyles, type SiteThemeTokens } from "@harrhy/ui/theme";
import type { Handle } from "remix/component";
import {
  TeaCmsEditorWorkspace,
  type TeaCmsEditorBootProps,
} from "../../client/site-editor/prose.tsx";
import type { GardenNote } from "../../shared/garden.ts";
import {
  ensureMarkdownContent,
  type SiteChrome,
  type SiteKit,
} from "../../shared/sites.ts";
import type { SiteStorageStats } from "../../site-adapter.ts";
import { compactGraphiteTheme, type PageUser } from "../html.ts";
import { SitePreview } from "../standalone-site.tsx";
import {
  resolveTeaCmsDomainSwitcherData,
  type TeaCmsPageInspectorItem,
  type TeaCmsPluginTabItem,
} from "./chrome.tsx";
import { buildSidebarViewProps } from "./sidebar.tsx";
import { cmsAppRootStyles, cmsBodyStyles } from "./styles.ts";

export function TeaCmsEditor(
  handle: Handle<{
    user: PageUser;
    isOperator?: boolean;
    localDomain: string;
    site: SiteKit;
    sites: SiteKit[];
    routeId: string;
    note?: GardenNote;
    allNotes: GardenNote[];
    stats: SiteStorageStats;
    chrome?: SiteChrome;
    themeTokens?: SiteThemeTokens;
    origin: string;
    sitePublicOrigin?: string;
    authOrigin?: string;
    pluginTabs?: TeaCmsPluginTabItem[];
    pluginComponents?: SitePluginComponentSpec[];
    pageInspectors?: TeaCmsPageInspectorItem[];
  }>,
) {
  return () => {
    const props = handle.props;
    const {
      site,
      sites,
      note,
      routeId,
      allNotes,
      stats,
      chrome,
      themeTokens,
      origin,
    } = props;
    const isObsidian = site.features.obsidianSync;
    const isHome = routeId === "home";
    const basePublic = props.sitePublicOrigin ?? `https://${site.domain}`;
    const liveUrl = isHome ? `${basePublic}/` : `${basePublic}/${routeId}`;
    const title =
      note?.title ??
      (routeId
        .split("/")
        .at(-1)
        ?.replace(/-/g, " ")
        .replace(/\b\w/g, (c) => c.toUpperCase()) ||
        "Untitled");
    const subtitle = note?.subtitle ?? "";
    const content = ensureMarkdownContent(note?.content ?? "");
    const visibility: "public" | "private" =
      note?.visibility === "private" ? "private" : "public";

    const bootProps: TeaCmsEditorBootProps = {
      site: {
        id: site.id,
        domain: site.domain,
        background: site.background,
        ink: site.ink,
        features: site.features,
      },
      sites: sites.map((s) => ({ id: s.id, domain: s.domain })),
      domainSwitcher: resolveTeaCmsDomainSwitcherData({
        origin,
        authOrigin: props.authOrigin,
        isOperator: props.isOperator,
      }),
      sidebar: buildSidebarViewProps({
        user: props.user,
        localDomain: props.localDomain,
        site,
        activeTab: "pages",
        routeId,
        note,
        allNotes,
        stats,
        sitePublicOrigin: props.sitePublicOrigin,
        authOrigin: props.authOrigin,
        pluginTabs: props.pluginTabs,
      }),
      routeId,
      initialRkey: note?.rkey ?? "",
      initialTitle: title,
      initialSubtitle: subtitle,
      initialContent: content,
      initialVisibility: visibility,
      hasExistingNote: Boolean(note),
      publicOrigin: basePublic,
      liveUrl,
      themeTokens,
      pageInspectors: props.pageInspectors,
      pluginComponents: props.pluginComponents,
    };

    return (
      <html lang="en">
        <head>
          <meta charSet="utf-8" />
          <meta name="viewport" content="width=device-width,initial-scale=1" />
          <title>{`${isObsidian ? `${routeId}.md` : title} | TeaCMS`}</title>
          <link rel="modulepreload" href="/assets/site-editor-client.js" />
          {(site.fontStylesheets ?? []).map((href) => (
            <link key={href} rel="stylesheet" href={href} />
          ))}
          <script type="module" src="/assets/site-editor-client.js" />
        </head>
        <body
          mix={[themeStyles(compactGraphiteTheme), themeRoot, cmsBodyStyles]}
        >
          <div id="teacms-editor-root" mix={cmsAppRootStyles}>
            <TeaCmsEditorWorkspace
              {...bootProps}
              ssrProseHtml={renderProseSsrHtml(content, site.id)}
              ssrPreview={
                <SitePreview
                  site={site}
                  path={routeId}
                  title={title}
                  subtitle={subtitle}
                  content={content}
                  allNotes={allNotes}
                  chrome={chrome}
                  themeTokens={themeTokens}
                  origin={origin}
                  isPreview
                />
              }
            />
          </div>
          <JsonScript id="teacms-editor-props" data={bootProps} />
        </body>
      </html>
    );
  };
}
