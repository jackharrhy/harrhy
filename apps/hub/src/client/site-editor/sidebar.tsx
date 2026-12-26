import {
  studioFooterLinkStyles,
  studioIconBtnStyles,
  studioSidebarFooterRowStyles,
  studioSidebarFooterStyles,
  studioSidebarStyles,
} from "@harrhy/ui/studio";
import { tokens } from "@harrhy/ui/theme";
import { css, on, ref, type Handle } from "remix/component";
import type { TreeNode } from "../../shared/file-tree.ts";
import { formatBytes } from "../../shared/sites.ts";
import type { TeaCmsPluginTabItem } from "../../views/teacms/chrome.tsx";
import {
  cmsQuotaFillStyles,
  cmsQuotaTrackStyles,
  cmsSaveBtnStyles,
  cmsSearchInputStyles,
  cmsSidebarToolbarStyles,
} from "../../views/teacms/styles.ts";
import { PLUGIN_NAV_EVENT, type PluginNavDetail } from "./plugins.ts";
import {
  AssetSidebarTree,
  TreeNodes,
  type TreeContextTarget,
} from "./sidebar-trees.tsx";

const cmsSidebarSiteBarStyles = css({
  flexShrink: 0,
  padding: "0.5rem",
  borderBottom: `1px solid ${tokens.border}`,
  background: tokens.surface,
  display: "flex",
  flexDirection: "column",
  gap: "0.4rem",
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

const cmsDeleteBtnStyles = css({
  appearance: "none",
  width: "1.85rem",
  height: "1.85rem",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  border: "1px solid transparent",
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

export interface TeaCmsSidebarViewProps {
  siteId: string;
  showExt: boolean;
  activeTab: "pages" | "assets" | "plugin";
  activePluginKey?: string;
  routeId?: string;
  hasCurrentNote?: boolean;
  noteCount: number;
  tree: TreeNode[];
  assetCount: number;
  assetNames: string[];
  totalBytes: number;
  quotaBytes: number;
  liveUrl: string;
  logoutAction: string;
  userHandle: string;
  shortHandle: string;
  pluginTabs?: TeaCmsPluginTabItem[];
  standalone?: boolean;
  newFilePrefill?: { seq: number; value: string } | null;
  activeAssetFolder?: string;
  activeAssetExact?: string;
  assetFilterQuery?: string;
  onAssetFilterChange?: (query: string) => void;
  onSelectAssetFolder?: (folder: string) => void;
  onSelectAssetFile?: (fullName: string) => void;
  onRequestDeleteCurrentPage?: () => void;
  onTreeContextMenu?: (target: TreeContextTarget) => void;
  onTreeScroll?: () => void;
}

export function TeaCmsSidebarView(handle: Handle<TeaCmsSidebarViewProps>) {
  let treeQuery = "";
  let newFormOpen = false;
  let newPathDraft = "";
  let seenPrefillSeq = 0;
  let localPluginKey = handle.props.activePluginKey;
  let newInputEl: HTMLInputElement | null = null;

  handle.queueTask(() => {
    window.addEventListener(
      PLUGIN_NAV_EVENT,
      (rawEvent) => {
        const detail = (rawEvent as CustomEvent<PluginNavDetail>).detail;
        if (detail?.pluginKey) {
          localPluginKey = detail.pluginKey;
          handle.update();
        }
      },
      { signal: handle.signal },
    );
  });

  return () => {
    const props = handle.props;
    if (props.newFilePrefill && props.newFilePrefill.seq !== seenPrefillSeq) {
      seenPrefillSeq = props.newFilePrefill.seq;
      newFormOpen = true;
      newPathDraft = props.newFilePrefill.value;
      handle.queueTask(() => newInputEl?.focus());
    }

    const activePluginKey =
      props.standalone && localPluginKey !== undefined
        ? localPluginKey
        : props.activePluginKey;
    const pct = Math.min(
      100,
      Math.round((props.totalBytes / Math.max(1, props.quotaBytes)) * 100),
    );
    const assetQuery = (props.assetFilterQuery ?? "").trim().toLowerCase();

    return (
      <aside
        id="cms-sidebar"
        data-studio-sidebar=""
        mix={studioSidebarStyles}
        aria-label="Site navigation"
      >
        <div mix={cmsSidebarSiteBarStyles}>
          <div mix={cmsSidebarTabsStyles}>
            <a
              href={`/${props.siteId}`}
              aria-current={props.activeTab === "pages" ? "page" : undefined}
            >
              Pages ({props.noteCount})
            </a>
            <a
              href={`/${props.siteId}/assets`}
              aria-current={props.activeTab === "assets" ? "page" : undefined}
            >
              Assets ({props.assetCount})
            </a>
            {(props.pluginTabs ?? []).map((tab) => {
              const tabKey = `${tab.pluginId}:${tab.tabId}`;
              return (
                <a
                  key={tabKey}
                  href={`/${props.siteId}/plugins/${tab.pluginId}/${tab.tabId}`}
                  data-cms-frame-link="true"
                  data-plugin-key={tabKey}
                  aria-current={
                    props.activeTab === "plugin" && activePluginKey === tabKey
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

        {(props.activeTab === "pages" || props.activeTab === "plugin") && (
          <>
            <div mix={cmsSidebarToolbarStyles}>
              <input
                id="tree-filter"
                type="search"
                value={treeQuery}
                placeholder={`Filter ${props.noteCount} ${props.showExt ? "files" : "pages"}…`}
                aria-label="Filter files"
                mix={[
                  cmsSearchInputStyles,
                  on("input", (e) => {
                    treeQuery = e.currentTarget.value;
                    handle.update();
                  }),
                ]}
              />
              <button
                id="tree-new-toggle"
                type="button"
                title="New page"
                aria-label="New page"
                mix={[
                  studioIconBtnStyles,
                  on("click", async () => {
                    newFormOpen = !newFormOpen;
                    await handle.update();
                    if (newFormOpen) newInputEl?.focus();
                  }),
                ]}
              >
                +
              </button>
              {props.hasCurrentNote && props.routeId && (
                <button
                  id="page-delete-btn"
                  type="button"
                  title={`Delete ${props.routeId}`}
                  aria-label={`Delete ${props.routeId}`}
                  mix={[
                    cmsDeleteBtnStyles,
                    on("click", () => props.onRequestDeleteCurrentPage?.()),
                  ]}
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
              action={`/${props.siteId}/edit`}
              hidden={!newFormOpen}
              mix={cmsNewFileBarStyles}
            >
              <input
                id="tree-new-input"
                name="path"
                value={newPathDraft}
                placeholder={props.showExt ? "posts/my-note" : "new-page"}
                required
                mix={[
                  cmsSearchInputStyles,
                  ref((el) => {
                    newInputEl = el;
                  }),
                  on("input", (e) => {
                    newPathDraft = e.currentTarget.value;
                    handle.update();
                  }),
                ]}
              />
              <button type="submit" mix={cmsSaveBtnStyles}>
                Go
              </button>
            </form>

            <nav
              id="cms-file-tree"
              mix={[
                cmsTreeScrollStyles,
                on("scroll", () => props.onTreeScroll?.()),
              ]}
            >
              <TreeNodes
                nodes={props.tree}
                activeRouteId={props.routeId ?? ""}
                siteId={props.siteId}
                showExt={props.showExt}
                query={treeQuery.trim().toLowerCase()}
                onContextMenu={props.onTreeContextMenu}
              />
            </nav>
          </>
        )}

        {props.activeTab === "assets" && (
          <>
            <div mix={cmsSidebarToolbarStyles}>
              <input
                id="asset-tree-filter"
                type="search"
                value={props.assetFilterQuery ?? ""}
                placeholder={`Filter ${props.assetCount} assets…`}
                aria-label="Filter assets in sidebar"
                mix={[
                  cmsSearchInputStyles,
                  on("input", (e) =>
                    props.onAssetFilterChange?.(e.currentTarget.value),
                  ),
                ]}
              />
            </div>
            <nav id="cms-asset-tree" mix={cmsTreeScrollStyles}>
              <AssetSidebarTree
                assetNames={props.assetNames}
                assetCount={props.assetCount}
                query={assetQuery}
                activeFolder={props.activeAssetFolder ?? ""}
                activeExact={props.activeAssetExact ?? ""}
                onSelectFolder={props.onSelectAssetFolder}
                onSelectFile={props.onSelectAssetFile}
              />
            </nav>
          </>
        )}

        <div mix={studioSidebarFooterStyles}>
          {pct >= 90 && (
            <div mix={cmsQuotaBarWrapStyles}>
              <div mix={studioSidebarFooterRowStyles}>
                <a
                  href={`/${props.siteId}/assets`}
                  mix={css({
                    color: tokens.danger,
                    textDecoration: "none",
                    fontSize: "0.72rem",
                    "&:hover": { color: tokens.ink },
                  })}
                >
                  Storage: <strong>{formatBytes(props.totalBytes)}</strong> /{" "}
                  {formatBytes(props.quotaBytes)}
                </a>
                <span mix={css({ fontSize: "0.7rem", color: tokens.danger })}>
                  {pct}%
                </span>
              </div>
              <div mix={cmsQuotaTrackStyles}>
                <div
                  mix={[
                    cmsQuotaFillStyles,
                    css({ width: `${pct}%`, background: tokens.danger }),
                  ]}
                />
              </div>
            </div>
          )}
          <div mix={studioSidebarFooterRowStyles}>
            <a
              id="page-live-link"
              href={props.liveUrl}
              mix={studioFooterLinkStyles}
            >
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
              title={props.userHandle}
            >
              @{props.shortHandle}
            </span>
            <form method="post" action={props.logoutAction}>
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
