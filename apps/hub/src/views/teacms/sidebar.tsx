import {
  studioFooterLinkStyles,
  studioSidebarFooterRowStyles,
  studioSidebarFooterStyles,
  studioSidebarStyles,
} from "@harrhy/ui/studio";
import { tokens } from "@harrhy/ui/theme";
import { css, type Handle } from "remix/component";
import {
  buildFileTree,
  folderContainsRoute,
  type TreeNode,
} from "../../shared/file-tree.ts";
import type { GardenNote } from "../../shared/garden.ts";
import { formatBytes, type SiteKit } from "../../shared/sites.ts";
import type { SiteStorageStats } from "../../site-adapter.ts";
import { shortUsername, type PageUser } from "../html.ts";
import type { TeaCmsPluginTabItem } from "./chrome.tsx";
import {
  cmsIconBtnStyles,
  cmsQuotaFillStyles,
  cmsQuotaTrackStyles,
  cmsSaveBtnStyles,
  cmsSearchInputStyles,
  cmsSidebarToolbarStyles,
} from "./styles.ts";

const cmsSidebarSiteBarStyles = css({
  flexShrink: 0,
  padding: "0.5rem",
  borderBottom: `1px solid ${tokens.border}`,
  background: tokens.surface,
  display: "flex",
  flexDirection: "column",
  gap: "0.4rem",
  "& select": {
    width: "100%",
    height: "1.9rem",
    padding: "0 0.45rem",
    fontFamily: tokens.font.ui,
    fontSize: "0.8rem",
    fontWeight: 600,
    color: tokens.ink,
    background: tokens.canvas,
    border: `1px solid ${tokens.border}`,
    borderRadius: "4px",
    cursor: "pointer",
  },
});

const cmsSidebarTabsStyles = css({
  display: "grid",
  gridTemplateColumns: "1fr 1fr",
  gap: "2px",
  background: tokens.canvas,
  border: `1px solid ${tokens.border}`,
  borderRadius: "4px",
  padding: "2px",
  "& a": {
    textAlign: "center",
    fontSize: "0.75rem",
    fontWeight: 500,
    padding: "0.2rem 0.35rem",
    borderRadius: "3px",
    color: tokens.muted,
    textDecoration: "none",
  },
  "& a[aria-current='page']": {
    background: tokens.surface,
    color: tokens.ink,
    fontWeight: 600,
    boxShadow: "0 1px 2px rgb(0 0 0 / 0.06)",
  },
});

const cmsQuotaBarWrapStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: "0.25rem",
  paddingBottom: "0.35rem",
  marginBottom: "0.2rem",
  borderBottom: `1px solid ${tokens.border}`,
});

const cmsNewFileBarStyles = css({
  padding: "0.5rem",
  borderBottom: `1px solid ${tokens.border}`,
  background: tokens.surface,
  display: "flex",
  gap: "0.375rem",
  "&[hidden]": {
    display: "none",
  },
});

const cmsTreeScrollStyles = css({
  flex: 1,
  minHeight: 0,
  overflowY: "auto",
  padding: "0.375rem 0.375rem 1.25rem",
  userSelect: "none",
});

const cmsFolderDetailsStyles = css({
  "& > summary": {
    listStyle: "none",
    display: "flex",
    alignItems: "center",
    gap: "0.35rem",
    height: "1.65rem",
    minWidth: 0,
    padding: "0 0.4rem",
    borderRadius: "4px",
    cursor: "pointer",
    color: tokens.ink,
    fontSize: "0.8125rem",
    fontWeight: 500,
    overflow: "hidden",
  },
  "& > summary svg": {
    flexShrink: 0,
  },
  "& > summary::-webkit-details-marker": {
    display: "none",
  },
  "& > summary:hover": {
    background: tokens.hoverSurface,
  },
  "& > summary [data-chevron]": {
    transition: "transform 110ms ease",
    color: tokens.muted,
    flexShrink: 0,
  },
  "&[open] > summary [data-chevron]": {
    transform: "rotate(90deg)",
  },
});

const cmsFolderChildrenStyles = css({
  marginLeft: "0.75rem",
  paddingLeft: "0.45rem",
  borderLeft: `1px solid ${tokens.border}`,
});

const cmsFolderCountStyles = css({
  marginLeft: "auto",
  fontSize: "0.7rem",
  color: tokens.muted,
  fontVariantNumeric: "tabular-nums",
});

const cmsFolderIndexLinkStyles = css({
  color: "inherit",
  textDecoration: "none",
  flex: 1,
  minWidth: 0,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  "&:hover": {
    textDecoration: "underline",
    textUnderlineOffset: "2px",
  },
  "&[aria-current='page']": {
    fontWeight: 700,
    color: "#da702c",
  },
});

const cmsFileLinkStyles = css({
  display: "flex",
  alignItems: "center",
  gap: "0.35rem",
  height: "1.65rem",
  padding: "0 0.45rem 0 1.4rem",
  borderRadius: "4px",
  color: tokens.ink,
  textDecoration: "none",
  fontSize: "0.8125rem",
  whiteSpace: "nowrap",
  overflow: "hidden",
  textOverflow: "ellipsis",
  "&:hover": {
    background: tokens.hoverSurface,
  },
  "&[aria-current='page']": {
    background: "#e7e3dc",
    fontWeight: 600,
    color: tokens.ink,
  },
  "&[hidden]": {
    display: "none",
  },
});

const cmsFileExtStyles = css({
  color: tokens.muted,
  fontSize: "0.74rem",
  fontWeight: 400,
});

const cmsDeleteBtnStyles = css({
  appearance: "none",
  width: "1.85rem",
  height: "1.85rem",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  border: `1px solid transparent`,
  background: "transparent",
  color: tokens.muted,
  borderRadius: "4px",
  cursor: "pointer",
  "&:hover": {
    color: tokens.danger,
    background: tokens.dangerSurface,
    borderColor: tokens.danger,
  },
});

function TreeNodes(
  handle: Handle<{
    nodes: TreeNode[];
    activeRouteId: string;
    siteId: string;
    showExt: boolean;
  }>,
) {
  return () => {
    const { nodes, activeRouteId, siteId, showExt } = handle.props;
    return (
      <>
        {nodes.map((node) => {
          if (node.kind === "folder") {
            const isOpen = folderContainsRoute(node.path, activeRouteId);
            return (
              <details
                key={`dir:${node.path}`}
                data-tree-folder={node.path}
                open={isOpen}
                mix={cmsFolderDetailsStyles}
              >
                <summary>
                  <svg
                    data-chevron="true"
                    width="12"
                    height="12"
                    viewBox="0 0 12 12"
                    fill="none"
                    aria-hidden="true"
                  >
                    <path
                      d="M4.25 2.5L7.75 6L4.25 9.5"
                      stroke="currentColor"
                      strokeWidth="1.4"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                  <svg
                    width="13"
                    height="13"
                    viewBox="0 0 16 16"
                    fill="none"
                    aria-hidden="true"
                  >
                    <path
                      d="M2 4.25C2 3.56 2.56 3 3.25 3H6.1c.33 0 .64.13.88.36l.77.78c.16.16.38.25.6.25h4.4c.69 0 1.25.56 1.25 1.25v6.11c0 .69-.56 1.25-1.25 1.25h-9.5C2.56 13 2 12.44 2 11.75V4.25Z"
                      stroke="currentColor"
                      strokeWidth="1.25"
                    />
                  </svg>
                  {node.indexNote ? (
                    <a
                      href={`/${siteId}/edit/${node.indexNote.routeId}`}
                      data-tree-file={node.indexNote.routeId}
                      data-tree-rkey={node.indexNote.rkey}
                      data-tree-search={`${node.indexNote.routeId} ${node.indexNote.title} ${node.indexNote.subtitle ?? ""}`.toLowerCase()}
                      aria-current={
                        node.indexNote.routeId === activeRouteId
                          ? "page"
                          : undefined
                      }
                      mix={cmsFolderIndexLinkStyles}
                    >
                      {node.name}
                    </a>
                  ) : (
                    <span>{node.name}</span>
                  )}
                  <span mix={cmsFolderCountStyles}>{node.fileCount}</span>
                </summary>
                <div mix={cmsFolderChildrenStyles}>
                  <TreeNodes
                    nodes={node.children}
                    activeRouteId={activeRouteId}
                    siteId={siteId}
                    showExt={showExt}
                  />
                </div>
              </details>
            );
          }

          const stem = node.name.replace(/\.md$/i, "");
          const searchKey =
            `${node.routeId} ${node.title} ${node.subtitle ?? ""}`.toLowerCase();
          return (
            <a
              key={`file:${node.routeId}`}
              href={`/${siteId}/edit/${node.routeId}`}
              data-tree-file={node.routeId}
              data-tree-rkey={node.rkey}
              data-tree-search={searchKey}
              aria-current={node.routeId === activeRouteId ? "page" : undefined}
              mix={cmsFileLinkStyles}
            >
              <svg
                width="12"
                height="12"
                viewBox="0 0 16 16"
                fill="none"
                aria-hidden="true"
                mix={css({ color: tokens.muted, flexShrink: 0 })}
              >
                <path
                  d="M4 2.5h5.2L12.5 5.8V13.5H4V2.5Z"
                  stroke="currentColor"
                  strokeWidth="1.25"
                  strokeLinejoin="round"
                />
                <path
                  d="M9 2.5V6h3.5"
                  stroke="currentColor"
                  strokeWidth="1.25"
                  strokeLinejoin="round"
                />
              </svg>
              <span>
                {showExt ? (
                  <>
                    {stem}
                    <span mix={cmsFileExtStyles}>.md</span>
                  </>
                ) : (
                  node.title || stem
                )}
              </span>
            </a>
          );
        })}
      </>
    );
  };
}

function AssetSidebarTree(handle: Handle<{ stats: SiteStorageStats }>) {
  return () => {
    const { stats } = handle.props;
    const folders = new Map<string, typeof stats.assets>();
    const rootFiles: typeof stats.assets = [];
    for (const asset of stats.assets) {
      const slash = asset.name.lastIndexOf("/");
      if (slash > 0) {
        const dir = asset.name.slice(0, slash);
        const list = folders.get(dir) ?? [];
        list.push(asset);
        folders.set(dir, list);
      } else {
        rootFiles.push(asset);
      }
    }
    const sortedFolders = [...folders.keys()].toSorted((a, b) =>
      a.localeCompare(b),
    );
    return (
      <>
        <button
          type="button"
          data-asset-folder=""
          aria-current="true"
          mix={cmsFileLinkStyles}
          style={{
            width: "100%",
            border: "none",
            background: "transparent",
            textAlign: "left",
            cursor: "pointer",
          }}
        >
          <svg
            width="13"
            height="13"
            viewBox="0 0 16 16"
            fill="none"
            aria-hidden="true"
          >
            <rect
              x="2"
              y="2.5"
              width="12"
              height="11"
              rx="1.5"
              stroke="currentColor"
              strokeWidth="1.2"
            />
            <circle cx="5.5" cy="6" r="1.2" fill="currentColor" />
            <path
              d="M3.5 11.5l3-3 2 2 2.5-2.5 1.5 1.5"
              stroke="currentColor"
              strokeWidth="1.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          <span>All files ({stats.assetCount})</span>
        </button>
        {sortedFolders.map((dir) => {
          const list = folders.get(dir) ?? [];
          return (
            <details
              key={dir}
              data-asset-folder-group={dir}
              mix={cmsFolderDetailsStyles}
            >
              <summary title={dir}>
                <span
                  data-asset-folder={dir}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "0.35rem",
                    flex: 1,
                    minWidth: 0,
                    overflow: "hidden",
                  }}
                >
                  <svg
                    width="13"
                    height="13"
                    viewBox="0 0 16 16"
                    fill="none"
                    aria-hidden="true"
                    style={{ flexShrink: 0 }}
                  >
                    <path
                      d="M2 4.5A1.5 1.5 0 0 1 3.5 3h3l1.3 1.5h4.7A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5v-7Z"
                      stroke="currentColor"
                      strokeWidth="1.2"
                    />
                  </svg>
                  <span
                    style={{
                      flex: 1,
                      minWidth: 0,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {dir}
                  </span>
                  <span mix={cmsFolderCountStyles} style={{ flexShrink: 0 }}>
                    {list.length}
                  </span>
                </span>
              </summary>
              <div mix={cmsFolderChildrenStyles}>
                {list.map((asset) => {
                  const base = asset.name.slice(
                    asset.name.lastIndexOf("/") + 1,
                  );
                  return (
                    <button
                      key={asset.name}
                      type="button"
                      title={asset.name}
                      data-asset-file-btn={asset.name}
                      data-asset-search={asset.name.toLowerCase()}
                      mix={cmsFileLinkStyles}
                      style={{
                        width: "100%",
                        border: "none",
                        background: "transparent",
                        textAlign: "left",
                        cursor: "pointer",
                      }}
                    >
                      <span
                        style={{
                          flex: 1,
                          minWidth: 0,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {base}
                      </span>
                    </button>
                  );
                })}
              </div>
            </details>
          );
        })}
        {rootFiles.map((asset) => (
          <button
            key={asset.name}
            type="button"
            title={asset.name}
            data-asset-file-btn={asset.name}
            data-asset-search={asset.name.toLowerCase()}
            mix={cmsFileLinkStyles}
            style={{
              width: "100%",
              border: "none",
              background: "transparent",
              textAlign: "left",
              cursor: "pointer",
            }}
          >
            <span
              style={{
                flex: 1,
                minWidth: 0,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {asset.name}
            </span>
          </button>
        ))}
      </>
    );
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
    const props = handle.props;
    const { site, activeTab, activePluginKey, routeId, note, allNotes, stats } =
      props;
    const tree = buildFileTree(allNotes);
    const showExt = site.features.obsidianSync;
    const pct = Math.min(
      100,
      Math.round((stats.totalBytes / Math.max(1, stats.quotaBytes)) * 100),
    );
    const basePublic = props.sitePublicOrigin ?? `https://${site.domain}`;
    const liveUrl =
      routeId === "home" || !routeId
        ? `${basePublic}/`
        : `${basePublic}/${routeId}`;
    const logoutAction = props.authOrigin
      ? `${props.authOrigin}/logout`
      : "/logout";

    return (
      <aside
        id="cms-sidebar"
        data-open="false"
        mix={studioSidebarStyles}
        aria-label="Site navigation"
      >
        <div mix={cmsSidebarSiteBarStyles}>
          <div mix={cmsSidebarTabsStyles}>
            <a
              href={`/${site.id}`}
              aria-current={activeTab === "pages" ? "page" : undefined}
            >
              Pages ({allNotes.length})
            </a>
            <a
              href={`/${site.id}/assets`}
              aria-current={activeTab === "assets" ? "page" : undefined}
            >
              Assets ({stats.assetCount})
            </a>
            {(props.pluginTabs ?? []).map((tab) => {
              const tabKey = `${tab.pluginId}:${tab.tabId}`;
              return (
                <a
                  key={tabKey}
                  href={`/${site.id}/plugins/${tab.pluginId}/${tab.tabId}`}
                  data-cms-frame-link="true"
                  data-plugin-key={tabKey}
                  aria-current={
                    activeTab === "plugin" && activePluginKey === tabKey
                      ? "page"
                      : undefined
                  }
                >
                  {tab.label}
                  {tab.badge != null ? ` (${tab.badge})` : ""}
                </a>
              );
            })}
          </div>
        </div>

        {(activeTab === "pages" || activeTab === "plugin") && (
          <>
            <div mix={cmsSidebarToolbarStyles}>
              <input
                id="tree-filter"
                type="search"
                placeholder={`Filter ${allNotes.length} ${showExt ? "files" : "pages"}…`}
                aria-label="Filter files"
                mix={cmsSearchInputStyles}
              />
              <button
                id="tree-new-toggle"
                type="button"
                title="New page"
                aria-label="New page"
                mix={cmsIconBtnStyles}
              >
                +
              </button>
              {note && routeId && (
                <button
                  id="page-delete-btn"
                  type="button"
                  title={`Delete ${routeId}`}
                  aria-label={`Delete ${routeId}`}
                  mix={cmsDeleteBtnStyles}
                >
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 16 16"
                    fill="none"
                    aria-hidden="true"
                  >
                    <path
                      d="M3 4.5h10M6.25 4.5V3.25c0-.41.34-.75.75-.75h2c.41 0 .75.34.75.75V4.5m2 0-.55 8.1c-.04.51-.46.9-.97.9H5.77c-.51 0-.93-.39-.97-.9L4.25 4.5M6.75 7.25v3.75M9.25 7.25v3.75"
                      stroke="currentColor"
                      strokeWidth="1.25"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </button>
              )}
            </div>

            <form
              id="tree-new-form"
              method="get"
              action={`/${site.id}/edit`}
              hidden
              mix={cmsNewFileBarStyles}
            >
              <input
                id="tree-new-input"
                name="path"
                placeholder={showExt ? "posts/my-note" : "new-page"}
                required
                mix={cmsSearchInputStyles}
              />
              <button type="submit" mix={cmsSaveBtnStyles}>
                Go
              </button>
            </form>

            <nav id="cms-file-tree" mix={cmsTreeScrollStyles}>
              <TreeNodes
                nodes={tree}
                activeRouteId={routeId ?? ""}
                siteId={site.id}
                showExt={showExt}
              />
            </nav>
          </>
        )}

        {activeTab === "assets" && (
          <>
            <div mix={cmsSidebarToolbarStyles}>
              <input
                id="asset-tree-filter"
                type="search"
                placeholder={`Filter ${stats.assetCount} assets…`}
                aria-label="Filter assets in sidebar"
                mix={cmsSearchInputStyles}
              />
            </div>
            <nav id="cms-asset-tree" mix={cmsTreeScrollStyles}>
              <AssetSidebarTree stats={stats} />
            </nav>
          </>
        )}

        <div mix={studioSidebarFooterStyles}>
          {pct >= 90 && (
            <div mix={cmsQuotaBarWrapStyles}>
              <div mix={studioSidebarFooterRowStyles}>
                <a
                  href={`/${site.id}/assets`}
                  mix={css({
                    color: tokens.danger,
                    textDecoration: "none",
                    fontSize: "0.72rem",
                    "&:hover": { color: tokens.ink },
                  })}
                >
                  Storage: <strong>{formatBytes(stats.totalBytes)}</strong> /{" "}
                  {formatBytes(stats.quotaBytes)}
                </a>
                <span mix={css({ fontSize: "0.7rem", color: tokens.danger })}>
                  {pct}%
                </span>
              </div>
              <div mix={cmsQuotaTrackStyles}>
                <div
                  mix={[
                    cmsQuotaFillStyles,
                    css({
                      width: `${pct}%`,
                      background: tokens.danger,
                    }),
                  ]}
                />
              </div>
            </div>
          )}
          <div mix={studioSidebarFooterRowStyles}>
            <a id="page-live-link" href={liveUrl} mix={studioFooterLinkStyles}>
              View site ↗
            </a>
          </div>
          <div mix={studioSidebarFooterRowStyles}>
            <span
              mix={css({
                fontFamily: tokens.font.mono,
                fontSize: "0.72rem",
                color: tokens.ink,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              })}
              title={props.user.handle}
            >
              @{shortUsername(props.user.handle, props.localDomain)}
            </span>
            <form method="post" action={logoutAction}>
              <button
                type="submit"
                mix={[
                  studioFooterLinkStyles,
                  css({
                    appearance: "none",
                    border: "none",
                    background: "transparent",
                    padding: 0,
                    cursor: "pointer",
                  }),
                ]}
              >
                Sign out
              </button>
            </form>
          </div>
        </div>
      </aside>
    );
  };
}
