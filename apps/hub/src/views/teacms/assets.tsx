import { Badge, Inline, Notice, Panel, Stack, Text } from "@harrhy/ui/native";
import {
  StudioShell,
  studioTopCrumbStyles,
  studioTopSlashStyles,
} from "@harrhy/ui/studio";
import { themeRoot, themeStyles, tokens } from "@harrhy/ui/theme";
import { css, unsafeHTML, type Handle } from "remix/component";
import { getNoteRouteId, type GardenNote } from "../../shared/garden.ts";
import { formatBytes, type SiteKit } from "../../shared/sites.ts";
import type { SiteStorageStats } from "../../site-adapter.ts";
import { compactGraphiteTheme, type PageUser } from "../html.ts";
import {
  cmsAssetFilterBtnStyles,
  TeaCmsAssetGallery,
} from "./asset-gallery.tsx";
import {
  TeaCmsDomainSwitcher,
  TeaCmsSiteTrigger,
  type TeaCmsPluginTabItem,
} from "./chrome.tsx";
import { TeaCmsSidebar } from "./sidebar.tsx";
import {
  cmsAssetsMainStyles,
  cmsBodyStyles,
  cmsQuotaFillStyles,
  cmsQuotaTrackStyles,
  cmsSaveBtnStyles,
  cmsSearchInputStyles,
  cmsSidebarFooterRowStyles,
  cmsStatusStyles,
  cmsTopLinkStyles,
} from "./styles.ts";

const cmsUploadDropzoneStyles = css({
  border: `1.5px dashed ${tokens.border}`,
  borderRadius: "6px",
  padding: "0.7rem 1rem",
  background: tokens.canvas,
  color: tokens.muted,
  fontSize: "0.82rem",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  gap: "0.4rem",
  cursor: "pointer",
  transition:
    "border-color 120ms ease, background 120ms ease, color 120ms ease",
  "& code": {
    fontFamily: tokens.font.mono,
    fontSize: "0.78rem",
    color: tokens.ink,
    background: tokens.surface,
    border: `1px solid ${tokens.border}`,
    borderRadius: "4px",
    padding: "0.08rem 0.35rem",
  },
  "&:hover, &[data-drag='true']": {
    borderColor: tokens.ink,
    background: tokens.hoverSurface,
    color: tokens.ink,
  },
});

const cmsAssetsCardsGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fill, minmax(11.5rem, 1fr))",
  gap: "0.75rem",
});

const cmsAssetCardStyles = css({
  border: `1px solid ${tokens.border}`,
  borderRadius: "5px",
  background: tokens.canvas,
  overflow: "hidden",
  display: "flex",
  flexDirection: "column",
  "&[hidden]": {
    display: "none",
  },
  "& img, & video": {
    width: "100%",
    height: "7.5rem",
    objectFit: "cover",
    background: "#e7e4df",
    display: "block",
  },
});

const cmsAssetCardBodyStyles = css({
  padding: "0.45rem 0.55rem",
  display: "flex",
  flexDirection: "column",
  gap: "0.35rem",
});

const cmsAssetThumbBtnStyles = css({
  all: "unset",
  display: "block",
  width: "100%",
  cursor: "pointer",
  position: "relative",
  "&:focus-visible": {
    outline: `2px solid ${tokens.accent}`,
    outlineOffset: "-2px",
  },
  "&:hover": {
    opacity: 0.92,
  },
});

const cmsAssetPaneShellStyles = css({
  position: "relative",
  minWidth: 0,
  minHeight: 0,
  display: "flex",
  flexDirection: "column",
  overflow: "hidden",
});

interface AssetUsageRef {
  routeId: string;
  title: string;
  href: string;
}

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
    const orphanCount = stats.assets.filter(
      (a) => (usageByName.get(a.name)?.length ?? 0) === 0,
    ).length;
    const usedCount = stats.assets.length - orphanCount;
    const quotaMb = Math.round(stats.quotaBytes / (1024 * 1024));
    const pct = Math.min(
      100,
      Math.round((stats.totalBytes / Math.max(1, stats.quotaBytes)) * 100),
    );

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
          <StudioShell
            workspaceId="site-assets-root"
            workspaceAttrs={{ "data-site": site.id }}
            sidebarToggleId="cms-sidebar-toggle"
            sidebarBackdropId="cms-sidebar-backdrop"
            sidebarToggleLabel="Toggle navigation sidebar"
            topLeft={
              <>
                <TeaCmsDomainSwitcher
                  origin={props.origin}
                  authOrigin={props.authOrigin}
                  isOperator={isOperator}
                />
                <TeaCmsSiteTrigger
                  site={site}
                  sites={sites}
                  hrefSuffix="/assets"
                />
                <span mix={studioTopSlashStyles}>/</span>
                <span id="cms-assets-crumb" mix={studioTopCrumbStyles}>
                  assets
                </span>
              </>
            }
            topRight={
              <span id="assets-status" mix={cmsStatusStyles}>
                {stats.assetCount} files · {formatBytes(stats.totalBytes)}
              </span>
            }
            sidebar={
              <TeaCmsSidebar
                user={props.user}
                localDomain={props.localDomain}
                site={site}
                sites={sites}
                activeTab="assets"
                allNotes={allNotes}
                stats={stats}
                sitePublicOrigin={props.sitePublicOrigin}
                authOrigin={props.authOrigin}
                pluginTabs={props.pluginTabs}
              />
            }
          >
            <div mix={cmsAssetPaneShellStyles}>
              <main mix={[cmsAssetsMainStyles, css({ flex: 1, minHeight: 0 })]}>
                {pct >= 90 && (
                  <Panel>
                    <Stack>
                      <div mix={cmsSidebarFooterRowStyles}>
                        <div>
                          <strong>Site Storage</strong>{" "}
                          <Text tone="muted">
                            ({formatBytes(stats.assetBytes)} assets +{" "}
                            {formatBytes(stats.pageBytes)} pages ={" "}
                            <strong>{formatBytes(stats.totalBytes)}</strong> /{" "}
                            {formatBytes(stats.quotaBytes)})
                          </Text>
                        </div>
                        <Badge>{pct}% used</Badge>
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
                      {isOperator && (
                        <form id="assets-quota-form">
                          <Inline>
                            <label htmlFor="assets-quota-mb">
                              Site limit (MB)
                            </label>
                            <input
                              id="assets-quota-mb"
                              type="number"
                              min="1"
                              max="10240"
                              value={String(quotaMb)}
                              mix={[
                                cmsSearchInputStyles,
                                css({ maxWidth: "6.5rem" }),
                              ]}
                            />
                            <button type="submit" mix={cmsSaveBtnStyles}>
                              Update limit
                            </button>
                          </Inline>
                        </form>
                      )}
                    </Stack>
                  </Panel>
                )}

                <label
                  id="assets-dropzone"
                  data-default-target={site.domain}
                  mix={cmsUploadDropzoneStyles}
                >
                  <span>Drop or click to upload into</span>
                  <code id="assets-upload-target">{site.domain}</code>
                  <input id="assets-upload-input" type="file" multiple hidden />
                </label>

                {stats.assets.length > 0 && (
                  <div
                    mix={css({
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      flexWrap: "wrap",
                      gap: "0.5rem",
                    })}
                  >
                    <div mix={css({ display: "flex", gap: "0.35rem" })}>
                      <button
                        type="button"
                        data-assets-usage-filter="all"
                        aria-pressed={true}
                        mix={cmsAssetFilterBtnStyles}
                      >
                        All ({stats.assets.length})
                      </button>
                      <button
                        type="button"
                        data-assets-usage-filter="used"
                        aria-pressed={false}
                        mix={cmsAssetFilterBtnStyles}
                      >
                        Used ({usedCount})
                      </button>
                      <button
                        type="button"
                        data-assets-usage-filter="orphan"
                        aria-pressed={false}
                        mix={cmsAssetFilterBtnStyles}
                      >
                        Orphans ({orphanCount})
                      </button>
                    </div>
                    <span
                      mix={css({ fontSize: "0.74rem", color: tokens.muted })}
                    >
                      Click an asset to inspect it and see where it is used
                    </span>
                  </div>
                )}

                {stats.assets.length === 0 ? (
                  <Notice>
                    <Text tone="muted">
                      No uploaded assets in {site.domain} yet. Drop files above
                      to upload your first image or audio clip.
                    </Text>
                  </Notice>
                ) : (
                  <div id="assets-page-grid" mix={cmsAssetsCardsGridStyles}>
                    {stats.assets.map((asset) => {
                      const usedBy = usageByName.get(asset.name) ?? [];
                      const copyText = site.features.obsidianSync
                        ? `![[${asset.name}]]`
                        : asset.url;
                      const metaJson = JSON.stringify({
                        name: asset.name,
                        url: asset.url,
                        kind: asset.kind,
                        sizeLabel: formatBytes(asset.size),
                        source: asset.source,
                        copyText,
                        usedBy,
                      });
                      return (
                        <div
                          key={asset.name}
                          data-asset-card={asset.name.toLowerCase()}
                          data-asset-orphan={
                            usedBy.length === 0 ? "true" : "false"
                          }
                          data-asset-meta={metaJson}
                          mix={cmsAssetCardStyles}
                        >
                          <button
                            type="button"
                            data-asset-open={asset.name}
                            aria-label={`Inspect ${asset.name}`}
                            mix={cmsAssetThumbBtnStyles}
                          >
                            {asset.kind === "video" ? (
                              <video src={asset.url} muted preload="metadata" />
                            ) : asset.kind === "image" ? (
                              <img
                                src={asset.url}
                                alt={asset.name}
                                loading="lazy"
                              />
                            ) : (
                              <div
                                mix={css({
                                  height: "7.5rem",
                                  display: "flex",
                                  alignItems: "center",
                                  justifyContent: "center",
                                  color: tokens.muted,
                                  fontFamily: tokens.font.mono,
                                  fontSize: "0.78rem",
                                })}
                              >
                                {asset.kind.toUpperCase()}
                              </div>
                            )}
                          </button>
                          <div mix={cmsAssetCardBodyStyles}>
                            <span
                              title={asset.name}
                              mix={css({
                                fontFamily: tokens.font.mono,
                                fontSize: "0.72rem",
                                whiteSpace: "nowrap",
                                overflow: "hidden",
                                textOverflow: "ellipsis",
                              })}
                            >
                              {asset.name}
                            </span>
                            <div mix={cmsSidebarFooterRowStyles}>
                              <span
                                mix={css({
                                  fontSize: "0.7rem",
                                  color: tokens.muted,
                                })}
                              >
                                {formatBytes(asset.size)}
                              </span>
                              <Badge>
                                {usedBy.length === 0
                                  ? "orphan"
                                  : `${usedBy.length} ${usedBy.length === 1 ? "page" : "pages"}`}
                              </Badge>
                            </div>
                            <Inline>
                              <button
                                type="button"
                                data-asset-copy={copyText}
                                mix={[
                                  cmsTopLinkStyles,
                                  css({
                                    border: `1px solid ${tokens.border}`,
                                    background: tokens.surface,
                                    cursor: "pointer",
                                    fontSize: "0.72rem",
                                  }),
                                ]}
                              >
                                Copy
                              </button>
                              {asset.source === "uploaded" && (
                                <>
                                  <button
                                    type="button"
                                    data-asset-rename={asset.name}
                                    mix={[
                                      cmsTopLinkStyles,
                                      css({
                                        border: `1px solid ${tokens.border}`,
                                        background: tokens.surface,
                                        cursor: "pointer",
                                        fontSize: "0.72rem",
                                      }),
                                    ]}
                                  >
                                    Rename
                                  </button>
                                  <button
                                    type="button"
                                    data-asset-delete={asset.name}
                                    mix={[
                                      cmsTopLinkStyles,
                                      css({
                                        border: `1px solid ${tokens.border}`,
                                        background: tokens.surface,
                                        color: tokens.danger,
                                        cursor: "pointer",
                                        fontSize: "0.72rem",
                                      }),
                                    ]}
                                  >
                                    Delete
                                  </button>
                                </>
                              )}
                            </Inline>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </main>

              <TeaCmsAssetGallery />
            </div>
          </StudioShell>
        </body>
      </html>
    );
  };
}
