import type { SitePluginAdminSlot } from "@harrhy/teacms/plugins";
import {
  StudioShell,
  studioTopCrumbStyles,
  studioTopSlashStyles,
} from "@harrhy/ui/studio";
import { themeRoot, themeStyles } from "@harrhy/ui/theme";
import { css, unsafeHTML, type Handle } from "remix/component";
import type { GardenNote } from "../../shared/garden.ts";
import type { SiteKit } from "../../shared/sites.ts";
import type { SiteStorageStats } from "../../site-adapter.ts";
import { compactGraphiteTheme, type PageUser } from "../html.ts";
import {
  TeaCmsDomainSwitcher,
  TeaCmsSiteTrigger,
  type TeaCmsPluginTabItem,
} from "./chrome.tsx";
import { TeaCmsSidebar } from "./sidebar.tsx";
import {
  cmsAssetsMainStyles,
  cmsBodyStyles,
  cmsTopLinkStyles,
} from "./styles.ts";

const cmsFullPluginMainStyles = css({
  gridColumn: "1 / -1",
  display: "flex",
  flexDirection: "column",
  height: "100%",
  minHeight: 0,
  minWidth: 0,
  padding: 0,
  overflow: "hidden",
  maxWidth: "none",
});

export function TeaCmsPluginPage(
  handle: Handle<{
    user: PageUser;
    isOperator?: boolean;
    localDomain: string;
    origin?: string;
    site: SiteKit;
    sites: SiteKit[];
    allNotes: GardenNote[];
    stats: SiteStorageStats;
    sitePublicOrigin: string;
    authOrigin: string;
    pluginTabs?: TeaCmsPluginTabItem[];
    pluginKey: string;
    pluginLabel: string;
    slot: SitePluginAdminSlot;
    fragmentHtml: string;
  }>,
) {
  return () => {
    const props = handle.props;
    const { site, sites, allNotes, stats, slot, pluginLabel, pluginKey } =
      props;
    const collapseSidebar = slot === "full";
    return (
      <html lang="en">
        <head>
          <meta charSet="utf-8" />
          <meta name="viewport" content="width=device-width,initial-scale=1" />
          <title>{`${pluginLabel} | ${site.domain} | TeaCMS`}</title>
          <script type="module" src="/assets/site-editor-client.js" />
        </head>
        <body
          mix={[themeStyles(compactGraphiteTheme), themeRoot, cmsBodyStyles]}
        >
          <StudioShell
            workspaceId="site-plugin-root"
            workspaceAttrs={{ "data-site": site.id }}
            hideSidebar={collapseSidebar}
            sidebarToggleId="cms-sidebar-toggle"
            sidebarBackdropId="cms-sidebar-backdrop"
            topLeft={
              <>
                <TeaCmsDomainSwitcher
                  origin={props.origin}
                  authOrigin={props.authOrigin}
                  isOperator={props.isOperator}
                />
                <TeaCmsSiteTrigger site={site} sites={sites} />
                <span mix={studioTopSlashStyles}>/</span>
                <span id="cms-plugin-crumb" mix={studioTopCrumbStyles}>
                  {pluginLabel.toLowerCase()}
                </span>
              </>
            }
            topRight={
              <a href={`/${site.id}`} mix={cmsTopLinkStyles}>
                Back to Pages
              </a>
            }
            sidebar={
              <TeaCmsSidebar
                user={props.user}
                localDomain={props.localDomain}
                site={site}
                sites={sites}
                activeTab="plugin"
                activePluginKey={pluginKey}
                allNotes={allNotes}
                stats={stats}
                sitePublicOrigin={props.sitePublicOrigin}
                authOrigin={props.authOrigin}
                pluginTabs={props.pluginTabs}
              />
            }
          >
            <main
              id="cms-plugin-frame"
              data-plugin-slot={slot}
              mix={
                collapseSidebar
                  ? [cmsAssetsMainStyles, cmsFullPluginMainStyles]
                  : cmsAssetsMainStyles
              }
              innerHTML={unsafeHTML(props.fragmentHtml)}
            />
          </StudioShell>
        </body>
      </html>
    );
  };
}
