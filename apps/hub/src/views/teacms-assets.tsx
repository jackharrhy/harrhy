import { Badge, Inline, Notice, Panel, Stack, Text } from "@harrhy/ui/native";
import { themeRoot, themeStyles, tokens } from "@harrhy/ui/theme";
import { css } from "remix/component";
import type { GardenNote } from "../shared/garden.ts";
import { formatBytes, type SiteKit } from "../shared/sites.ts";
import type { SiteStorageStats } from "../site-adapter.ts";
import { compactGraphiteTheme, type PageUser } from "./html.ts";
import { studioTopCrumbStyles, studioTopSlashStyles } from "./studio-shell.tsx";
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

          <main mix={cmsAssetsMainStyles}>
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
                        <label htmlFor="assets-quota-mb">Site limit (MB)</label>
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

            {stats.assets.length === 0 ? (
              <Notice>
                <Text tone="muted">
                  No uploaded assets in {site.domain} yet. Drop files above to
                  upload your first image or audio clip.
                </Text>
              </Notice>
            ) : (
              <div id="assets-page-grid" mix={cmsAssetsCardsGridStyles}>
                {stats.assets.map((asset) => (
                  <div
                    key={asset.name}
                    data-asset-card={asset.name.toLowerCase()}
                    mix={cmsAssetCardStyles}
                  >
                    {asset.kind === "video" ? (
                      <video src={asset.url} muted preload="metadata" />
                    ) : asset.kind === "image" ? (
                      <img src={asset.url} alt={asset.name} loading="lazy" />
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
                          mix={css({ fontSize: "0.7rem", color: tokens.muted })}
                        >
                          {formatBytes(asset.size)}
                        </span>
                        <Badge>{asset.source}</Badge>
                      </div>
                      <Inline>
                        <button
                          type="button"
                          data-asset-copy={
                            site.features.obsidianSync
                              ? `![[${asset.name}]]`
                              : asset.url
                          }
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
                ))}
              </div>
            )}
          </main>
        </div>
      </body>
    </html>
  );
}
