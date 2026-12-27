import { JsonScript } from "@harrhy/orbit/remix";
import { themeRoot, themeStyles } from "@harrhy/ui/theme";
import { unsafeHTML, type Handle } from "remix/component";
import {
  TeaCmsAssetsWorkspace,
  type TeaCmsAssetsBootProps,
} from "../../client/site-editor/assets.tsx";
import { getNoteRouteId, type GardenNote } from "../../shared/garden.ts";
import { formatBytes } from "@harrhy/orbit/std";
import type { SiteKit } from "../../shared/sites.ts";
import type { SiteStorageStats } from "../../site-adapter.ts";
import { compactGraphiteTheme, type PageUser } from "../html.ts";
import type { AssetCardItem, AssetUsageRef } from "./asset-gallery.tsx";
import {
  resolveTeaCmsDomainSwitcherData,
  type TeaCmsPluginTabItem,
} from "./chrome.tsx";
import { buildSidebarViewProps } from "./sidebar.tsx";
import { cmsAppRootStyles, cmsBodyStyles } from "./styles.ts";

function buildAssetUsageMap(
  siteId: string,
  allNotes: readonly GardenNote[],
  assets: readonly SiteStorageStats["assets"][number][],
): Map<string, AssetUsageRef[]> {
  const noteCorpus = allNotes.map((note) => {
    const routeId = getNoteRouteId(note);
    return {
      routeId,
      title: note.title || routeId,
      href: `/${siteId}/edit/${routeId}`,
      haystack: `${note.content}\n${note.ogImage ?? ""}`.toLowerCase(),
    };
  });

  const usageByName = new Map<string, AssetUsageRef[]>();
  for (const asset of assets) {
    const rawName = asset.name.toLowerCase();
    const encodedName = asset.name
      .split("/")
      .map(encodeURIComponent)
      .join("/")
      .toLowerCase();
    const needles = Array.from(
      new Set([
        asset.url.toLowerCase(),
        `/asset/${encodedName}`,
        `/asset/${rawName}`,
        `[[${rawName}]]`,
        rawName,
      ]),
    );
    const refs: AssetUsageRef[] = [];
    for (const entry of noteCorpus) {
      if (needles.some((needle) => entry.haystack.includes(needle))) {
        refs.push({
          routeId: entry.routeId,
          title: entry.title,
          href: entry.href,
        });
      }
    }
    usageByName.set(asset.name, refs);
  }
  return usageByName;
}

export function TeaCmsAssets(
  handle: Handle<{
    user: PageUser;
    isOperator: boolean;
    localDomain: string;
    origin?: string;
    site: SiteKit;
    sites: SiteKit[];
    allNotes: GardenNote[];
    stats: SiteStorageStats;
    sitePublicOrigin?: string;
    authOrigin?: string;
    pluginTabs?: TeaCmsPluginTabItem[];
  }>,
) {
  return () => {
    const props = handle.props;
    const { site, sites, allNotes, stats, isOperator } = props;
    const usageByName = buildAssetUsageMap(site.id, allNotes, stats.assets);
    const assetItems: AssetCardItem[] = stats.assets.map((asset) => ({
      name: asset.name,
      url: asset.url,
      kind: asset.kind,
      size: asset.size,
      sizeLabel: formatBytes(asset.size),
      source: asset.source,
      copyText: site.features.obsidianSync ? `![[${asset.name}]]` : asset.url,
      usedBy: usageByName.get(asset.name) ?? [],
    }));

    const bootProps: TeaCmsAssetsBootProps = {
      site: { id: site.id, domain: site.domain },
      sites: sites.map((s) => ({ id: s.id, domain: s.domain })),
      isOperator,
      domainSwitcher: resolveTeaCmsDomainSwitcherData({
        origin: props.origin,
        authOrigin: props.authOrigin,
        isOperator,
      }),
      sidebar: buildSidebarViewProps({
        user: props.user,
        localDomain: props.localDomain,
        site,
        activeTab: "assets",
        allNotes,
        stats,
        sitePublicOrigin: props.sitePublicOrigin,
        authOrigin: props.authOrigin,
        pluginTabs: props.pluginTabs,
      }),
      assetCount: stats.assetCount,
      assetBytes: stats.assetBytes,
      pageBytes: stats.pageBytes,
      totalBytes: stats.totalBytes,
      quotaBytes: stats.quotaBytes,
      assets: assetItems,
    };

    return (
      <html lang="en">
        <head>
          <meta charSet="utf-8" />
          <meta name="viewport" content="width=device-width,initial-scale=1" />
          <title>{`Assets | ${site.domain} | TeaCMS`}</title>
          <script type="module" src="/assets/site-editor-client.js" />
          <style
            innerHTML={unsafeHTML(
              `::view-transition-group(teacms-asset-hero){animation-duration:240ms;animation-timing-function:cubic-bezier(0.22,1,0.36,1);z-index:40;}::view-transition-old(teacms-asset-hero),::view-transition-new(teacms-asset-hero){width:100%;height:100%;object-fit:contain;}`,
            )}
          />
        </head>
        <body
          mix={[themeStyles(compactGraphiteTheme), themeRoot, cmsBodyStyles]}
        >
          <div id="teacms-assets-root" mix={cmsAppRootStyles}>
            <TeaCmsAssetsWorkspace {...bootProps} />
          </div>
          <JsonScript id="teacms-assets-props" data={bootProps} />
        </body>
      </html>
    );
  };
}
