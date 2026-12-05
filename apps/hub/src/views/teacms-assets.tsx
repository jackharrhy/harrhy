import { Badge, Inline, Notice, Panel, Stack, Text } from "@harrhy/ui/native";
import { themeRoot, themeStyles, tokens } from "@harrhy/ui/theme";
import { css, unsafeHTML } from "remix/component";
import { getNoteRouteId, type GardenNote } from "../shared/garden.ts";
import { formatBytes, type SiteKit } from "../shared/sites.ts";
import type { SiteStorageStats } from "../site-adapter.ts";
import { compactGraphiteTheme, type PageUser } from "./html.ts";
import { studioTopCrumbStyles, studioTopSlashStyles } from "@harrhy/ui/studio";
import {
  cmsAssetsMainStyles,
  cmsBodyStyles,
  cmsMobileMenuBtnStyles,
  cmsQuotaFillStyles,
  cmsQuotaTrackStyles,
  cmsSaveBtnStyles,
  cmsSearchInputStyles,
  cmsSidebarBackdropStyles,
  cmsSidebarFooterRowStyles,
  cmsStatusStyles,
  cmsTopBarStyles,
  cmsTopGroupStyles,
  cmsTopLinkStyles,
  cmsWorkspaceGridStyles,
  renderTeaCmsSidebar,
  renderTeaCmsSiteTrigger,
  type TeaCmsPluginTabItem,
} from "./teacms-chrome.tsx";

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

const cmsAssetFilterBtnStyles = css({
  padding: "0.24rem 0.6rem",
  border: `1px solid ${tokens.border}`,
  borderRadius: "4px",
  background: tokens.surface,
  color: tokens.muted,
  fontSize: "0.75rem",
  fontFamily: tokens.font.ui,
  cursor: "pointer",
  "&[aria-pressed='true']": {
    background: tokens.accent,
    color: tokens.onAccent,
    borderColor: tokens.accent,
    fontWeight: 600,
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

const cmsAssetGalleryBackdropStyles = css({
  boxSizing: "border-box",
  position: "absolute",
  inset: 0,
  zIndex: 25,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: "1.25rem",
  background: "rgba(12, 13, 16, 0.52)",
  backdropFilter: "blur(3px)",
  "&[hidden]": {
    display: "none",
  },
});

const cmsAssetGalleryDialogStyles = css({
  boxSizing: "border-box",
  width: "min(62rem, 100%)",
  height: "min(44rem, 100%)",
  maxHeight: "100%",
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  borderRadius: "8px",
  boxShadow: "0 18px 48px rgba(0, 0, 0, 0.32)",
  display: "flex",
  flexDirection: "column",
  overflow: "hidden",
});

const cmsAssetGalleryHeaderStyles = css({
  flexShrink: 0,
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "0.75rem",
  padding: "0.55rem 0.85rem",
  borderBottom: `1px solid ${tokens.border}`,
  background: tokens.canvas,
  flexWrap: "wrap",
});

const cmsAssetGalleryBodyStyles = css({
  flex: 1,
  minHeight: 0,
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr) 17.5rem",
  gridTemplateRows: "minmax(0, 1fr)",
  overflow: "hidden",
  "@media (max-width: 58rem)": {
    gridTemplateColumns: "minmax(0, 1fr)",
    gridTemplateRows: "minmax(14rem, 1fr) auto",
    overflowY: "auto",
  },
});

const cmsAssetGalleryMediaStyles = css({
  boxSizing: "border-box",
  minWidth: 0,
  minHeight: 0,
  height: "100%",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: "1rem",
  background: tokens.canvas,
  overflow: "hidden",
  "& img, & video": {
    maxWidth: "100%",
    maxHeight: "100%",
    width: "auto",
    height: "auto",
    objectFit: "contain",
    display: "block",
  },
  "& audio": {
    width: "min(28rem, 100%)",
  },
});

const cmsAssetGallerySidebarStyles = css({
  boxSizing: "border-box",
  minHeight: 0,
  overflowY: "auto",
  borderLeft: `1px solid ${tokens.border}`,
  padding: "0.85rem",
  display: "flex",
  flexDirection: "column",
  gap: "0.85rem",
  background: tokens.surface,
  "@media (max-width: 58rem)": {
    borderLeft: "none",
    borderTop: `1px solid ${tokens.border}`,
  },
});

export function renderTeaCmsAssets(props: {
  user: PageUser;
  isOperator: boolean;
  localDomain: string;
  site: SiteKit;
  sites: SiteKit[];
  allNotes: GardenNote[];
  stats: SiteStorageStats;
  sitePublicOrigin?: string;
  authOrigin?: string;
  pluginTabs?: TeaCmsPluginTabItem[];
}) {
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
        <title>{`Assets — ${site.domain} — TeaCMS`}</title>
        <script type="module" src="/assets/site-editor-client.js" />
        <style
          innerHTML={unsafeHTML(
            `::view-transition-group(teacms-asset-hero){animation-duration:240ms;animation-timing-function:cubic-bezier(0.22,1,0.36,1);z-index:40;}::view-transition-old(teacms-asset-hero),::view-transition-new(teacms-asset-hero){width:100%;height:100%;object-fit:contain;}`,
          )}
        />
      </head>
      <body mix={[themeStyles(compactGraphiteTheme), themeRoot, cmsBodyStyles]}>
        <header mix={cmsTopBarStyles}>
          <div mix={cmsTopGroupStyles}>
            <button
              id="cms-sidebar-toggle"
              type="button"
              aria-label="Toggle navigation sidebar"
              title="Toggle sidebar"
              aria-expanded="true"
              mix={cmsMobileMenuBtnStyles}
            >
              <svg
                width="15"
                height="15"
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
                  strokeWidth="1.3"
                />
                <path d="M6 2.5v11" stroke="currentColor" strokeWidth="1.3" />
              </svg>
            </button>
            {renderTeaCmsSiteTrigger(site, sites, "/assets")}
            <span mix={studioTopSlashStyles}>/</span>
            <span id="cms-assets-crumb" mix={studioTopCrumbStyles}>
              assets
            </span>
          </div>
          <div mix={cmsTopGroupStyles}>
            <span id="assets-status" mix={cmsStatusStyles}>
              {stats.assetCount} files · {formatBytes(stats.totalBytes)}
            </span>
          </div>
        </header>

        <div
          id="site-assets-root"
          data-workspace-grid="true"
          data-site={site.id}
          mix={cmsWorkspaceGridStyles}
        >
          <div
            id="cms-sidebar-backdrop"
            data-open="false"
            mix={cmsSidebarBackdropStyles}
          />
          {renderTeaCmsSidebar({
            user: props.user,
            localDomain: props.localDomain,
            site,
            sites,
            activeTab: "assets",
            allNotes,
            stats,
            sitePublicOrigin: props.sitePublicOrigin,
            authOrigin: props.authOrigin,
            pluginTabs: props.pluginTabs,
          })}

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
                  <span mix={css({ fontSize: "0.74rem", color: tokens.muted })}>
                    Click any asset to inspect in-pane &amp; view page usage
                  </span>
                </div>
              )}

              {stats.assets.length === 0 ? (
                <Notice>
                  <Text tone="muted">
                    No uploaded assets in {site.domain} yet. Drop files above to
                    upload your first image or audio clip.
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

            <div
              id="assets-gallery-stage"
              role="dialog"
              aria-modal="false"
              aria-label="Expanded asset preview"
              hidden
              mix={cmsAssetGalleryBackdropStyles}
            >
              <section
                data-gallery-card="true"
                mix={cmsAssetGalleryDialogStyles}
              >
                <div mix={cmsAssetGalleryHeaderStyles}>
                  <div
                    mix={css({
                      display: "flex",
                      alignItems: "center",
                      gap: "0.6rem",
                      minWidth: 0,
                    })}
                  >
                    <strong
                      id="assets-gallery-name"
                      mix={css({
                        fontFamily: tokens.font.mono,
                        fontSize: "0.8rem",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      })}
                    />
                    <span
                      id="assets-gallery-counter"
                      mix={css({
                        fontFamily: tokens.font.mono,
                        fontSize: "0.72rem",
                        color: tokens.muted,
                      })}
                    />
                  </div>
                  <div mix={css({ display: "flex", gap: "0.35rem" })}>
                    <button
                      type="button"
                      id="assets-gallery-prev"
                      mix={cmsAssetFilterBtnStyles}
                    >
                      ← Prev
                    </button>
                    <button
                      type="button"
                      id="assets-gallery-next"
                      mix={cmsAssetFilterBtnStyles}
                    >
                      Next →
                    </button>
                    <button
                      type="button"
                      id="assets-gallery-close"
                      mix={cmsAssetFilterBtnStyles}
                    >
                      Close
                    </button>
                  </div>
                </div>
                <div mix={cmsAssetGalleryBodyStyles}>
                  <div
                    id="assets-gallery-media"
                    mix={cmsAssetGalleryMediaStyles}
                  />
                  <aside mix={cmsAssetGallerySidebarStyles}>
                    <div mix={css({ display: "grid", gap: "0.25rem" })}>
                      <span
                        mix={css({
                          fontSize: "0.7rem",
                          textTransform: "uppercase",
                          letterSpacing: "0.05em",
                          color: tokens.muted,
                        })}
                      >
                        Details
                      </span>
                      <div
                        id="assets-gallery-details"
                        mix={css({
                          fontSize: "0.78rem",
                          color: tokens.ink,
                          fontFamily: tokens.font.mono,
                        })}
                      />
                    </div>
                    <div
                      mix={css({
                        display: "flex",
                        flexWrap: "wrap",
                        gap: "0.35rem",
                      })}
                    >
                      <button
                        type="button"
                        id="assets-gallery-copy"
                        mix={cmsAssetFilterBtnStyles}
                      >
                        Copy link
                      </button>
                      <a
                        id="assets-gallery-raw"
                        href="#"
                        target="_blank"
                        rel="noreferrer"
                        mix={[
                          cmsAssetFilterBtnStyles,
                          css({ textDecoration: "none" }),
                        ]}
                      >
                        Open raw
                      </a>
                      <button
                        type="button"
                        id="assets-gallery-delete"
                        hidden
                        mix={[
                          cmsAssetFilterBtnStyles,
                          css({
                            color: tokens.danger,
                            borderColor: tokens.danger,
                          }),
                        ]}
                      >
                        Delete
                      </button>
                    </div>
                    <div mix={css({ display: "grid", gap: "0.4rem" })}>
                      <span
                        mix={css({
                          fontSize: "0.7rem",
                          textTransform: "uppercase",
                          letterSpacing: "0.05em",
                          color: tokens.muted,
                        })}
                      >
                        Used on
                      </span>
                      <div
                        id="assets-gallery-usage"
                        mix={css({
                          display: "flex",
                          flexDirection: "column",
                          gap: "0.35rem",
                          fontSize: "0.8rem",
                        })}
                      />
                    </div>
                  </aside>
                </div>
              </section>
            </div>
          </div>
        </div>
      </body>
    </html>
  );
}
