import { JsonScript } from "@harrhy/orbit/remix";
import type { Handle } from "remix/component";
import {
  TeaCmsSidebarView,
  type TeaCmsSidebarViewProps,
} from "../../client/site-editor/sidebar.tsx";
import { buildFileTree } from "../../shared/file-tree.ts";
import type { GardenNote } from "../../shared/garden.ts";
import type { SiteKit } from "../../shared/sites.ts";
import type { SiteStorageStats } from "../../site-adapter.ts";
import { shortUsername, type PageUser } from "../html.ts";
import type { TeaCmsPluginTabItem } from "./chrome.tsx";

export function buildSidebarViewProps(props: {
  user: PageUser;
  localDomain: string;
  site: SiteKit;
  activeTab: "pages" | "assets" | "plugin";
  activePluginKey?: string;
  routeId?: string;
  note?: GardenNote;
  allNotes: GardenNote[];
  stats: SiteStorageStats;
  sitePublicOrigin?: string;
  authOrigin?: string;
  pluginTabs?: TeaCmsPluginTabItem[];
}): TeaCmsSidebarViewProps {
  const { site, activeTab, activePluginKey, routeId, note, allNotes, stats } =
    props;
  const basePublic = props.sitePublicOrigin ?? `https://${site.domain}`;
  const liveUrl =
    routeId === "home" || !routeId
      ? `${basePublic}/`
      : `${basePublic}/${routeId}`;
  const logoutAction = props.authOrigin
    ? `${props.authOrigin}/logout`
    : "/logout";

  return {
    siteId: site.id,
    showExt: site.features.obsidianSync,
    activeTab,
    activePluginKey,
    routeId,
    hasCurrentNote: Boolean(note && routeId),
    noteCount: allNotes.length,
    tree: buildFileTree(allNotes),
    assetCount: stats.assetCount,
    assetNames: stats.assets.map((a) => a.name),
    totalBytes: stats.totalBytes,
    quotaBytes: stats.quotaBytes,
    liveUrl,
    logoutAction,
    userHandle: props.user.handle,
    shortHandle: shortUsername(props.user.handle, props.localDomain),
    pluginTabs: props.pluginTabs,
  };
}

export function TeaCmsSidebar(
  handle: Handle<{
    user: PageUser;
    localDomain: string;
    site: SiteKit;
    sites: SiteKit[];
    activeTab: "pages" | "assets" | "plugin";
    activePluginKey?: string;
    routeId?: string;
    note?: GardenNote;
    allNotes: GardenNote[];
    stats: SiteStorageStats;
    sitePublicOrigin?: string;
    authOrigin?: string;
    pluginTabs?: TeaCmsPluginTabItem[];
  }>,
) {
  return () => {
    const viewProps = buildSidebarViewProps(handle.props);
    return (
      <div data-teacms-sidebar-island="true" style={{ display: "contents" }}>
        <TeaCmsSidebarView {...viewProps} standalone />
        <JsonScript data={viewProps} />
      </div>
    );
  };
}
