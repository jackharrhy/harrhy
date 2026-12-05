import { Inline, Stack } from "@harrhy/ui/native";
import {
  SITE_THEME_ACCENT_SWATCHES,
  SITE_THEME_FONT_PAIRS,
  SITE_THEME_PRESETS,
  siteThemeCssVars,
  themeRoot,
  themeStyles,
  tokens,
  type SiteThemeTokens,
} from "@harrhy/ui/theme";
import { css, unsafeHTML } from "remix/component";
import { renderProseSsrHtml } from "@harrhy/prose/ssr";
import { proseEditorStyles } from "@harrhy/prose/styles";
import type { SitePluginComponentSpec } from "@harrhy/teacms/plugins";
import type { GardenNote } from "../shared/garden.ts";
import {
  ensureMarkdownContent,
  type SiteChrome,
  type SiteKit,
} from "../shared/sites.ts";
import type { SiteStorageStats } from "../site-adapter.ts";
import { compactGraphiteTheme, type PageUser } from "./html.ts";
import { renderSitePreviewNode } from "./standalone-site.tsx";
import { studioTopCrumbStyles, studioTopSlashStyles } from "@harrhy/ui/studio";
import {
  cmsBodyStyles,
  cmsIconBtnStyles,
  cmsMobileMenuBtnStyles,
  cmsSaveBtnStyles,
  cmsSearchInputStyles,
  cmsSidebarBackdropStyles,
  cmsSidebarToolbarStyles,
  cmsStatusStyles,
  cmsTopBarStyles,
  cmsTopGroupStyles,
  cmsTopLinkStyles,
  cmsWorkspaceGridStyles,
  renderTeaCmsSidebar,
  renderTeaCmsSiteTrigger,
  type TeaCmsPageInspectorItem,
  type TeaCmsPluginTabItem,
} from "./teacms-chrome.tsx";

const cmsSegmentedStyles = css({
  display: "inline-flex",
  alignItems: "center",
  background: tokens.canvas,
  border: `1px solid ${tokens.border}`,
  borderRadius: "5px",
  padding: "2px",
  gap: "2px",
  flexShrink: 0,
  "& button": {
    appearance: "none",
    border: "none",
    background: "transparent",
    color: tokens.muted,
    fontFamily: tokens.font.ui,
    fontSize: "0.74rem",
    fontWeight: 500,
    padding: "0.2rem 0.45rem",
    borderRadius: "3px",
    cursor: "pointer",
  },
  "& button[aria-pressed='true']": {
    background: tokens.surface,
    color: tokens.ink,
    boxShadow: "0 1px 2px rgb(0 0 0 / 0.06)",
  },
  "& button[data-view-btn='split']": {
    "@media (max-width: 52rem)": {
      display: "none",
    },
  },
});

const cmsPresenceStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: "0.3rem",
  fontSize: "0.72rem",
  fontFamily: tokens.font.mono,
  color: tokens.muted,
  "&[data-peers='0']": {
    display: "none",
  },
  "& .cms-peer-pill": {
    display: "inline-flex",
    alignItems: "center",
    gap: "0.28rem",
    padding: "0.12rem 0.45rem",
    borderRadius: "999px",
    border: `1px solid ${tokens.border}`,
    background: tokens.surface,
    color: tokens.ink,
    lineHeight: 1.3,
    whiteSpace: "nowrap",
  },
  "& .cms-peer-dot": {
    width: "0.45rem",
    height: "0.45rem",
    borderRadius: "999px",
    flexShrink: 0,
  },
});

const cmsKbdHintStyles = css({
  "@media (max-width: 42rem)": {
    display: "none",
  },
});

const cmsPanesStyles = css({
  display: "grid",
  gridTemplateColumns:
    "minmax(240px, var(--cms-split, 50%)) 7px minmax(240px, 1fr)",
  minHeight: 0,
  "&[data-resizing='true']": {
    userSelect: "none",
    cursor: "col-resize",
    "& iframe": {
      pointerEvents: "none",
    },
  },
  "&[data-view='edit']": {
    gridTemplateColumns: "minmax(0, 1fr)",
  },
  "&[data-view='edit'] [data-preview-pane], &[data-view='edit'] [data-split-handle]":
    {
      display: "none !important",
    },
  "&[data-view='preview']": {
    gridTemplateColumns: "minmax(0, 1fr)",
  },
  "&[data-view='preview'] [data-editor-pane], &[data-view='preview'] [data-split-handle]":
    {
      display: "none !important",
    },
  "@media (max-width: 52rem)": {
    gridTemplateColumns: "minmax(0, 1fr)",
    "& [data-split-handle]": {
      display: "none !important",
    },
    "&[data-view='split'] [data-preview-pane]": {
      display: "none !important",
    },
  },
});

const cmsSplitHandleStyles = css({
  position: "relative",
  cursor: "col-resize",
  touchAction: "none",
  background: tokens.canvas,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  transition: "background 120ms ease",
  "&::before": {
    content: '""',
    position: "absolute",
    top: 0,
    bottom: 0,
    left: "50%",
    width: "1px",
    transform: "translateX(-50%)",
    background: tokens.border,
    transition: "background 120ms ease, width 120ms ease",
  },
  "&::after": {
    content: '""',
    position: "relative",
    zIndex: 1,
    width: "3px",
    height: "28px",
    borderRadius: "999px",
    background: tokens.border,
    opacity: 0.7,
    transition: "background 120ms ease, opacity 120ms ease",
  },
  "&:hover, &:focus-visible, &[data-dragging='true']": {
    background: tokens.hoverSurface,
    outline: "none",
  },
  "&:hover::before, &:focus-visible::before, &[data-dragging='true']::before": {
    background: tokens.accent,
    width: "2px",
  },
  "&:hover::after, &:focus-visible::after, &[data-dragging='true']::after": {
    background: tokens.accent,
    opacity: 1,
  },
});

const cmsEditorPaneStyles = css({
  display: "flex",
  flexDirection: "column",
  minHeight: 0,
  minWidth: 0,
  background: tokens.surface,
});

const cmsPropsStripStyles = css({
  flexShrink: 0,
  padding: "0.65rem 1.25rem 0.6rem",
  borderBottom: `1px solid ${tokens.border}`,
  display: "flex",
  flexDirection: "column",
  gap: "0.45rem",
});

const cmsTitleInputStyles = css({
  width: "100%",
  boxSizing: "border-box",
  border: "none",
  outline: "none",
  background: "transparent",
  color: tokens.ink,
  fontFamily: tokens.font.ui,
  fontSize: "1.15rem",
  fontWeight: 700,
  letterSpacing: "-0.02em",
  padding: 0,
});

const cmsPropsRowStyles = css({
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1.3fr) auto",
  gap: "0.75rem",
  alignItems: "center",
  "@media (max-width: 42rem)": {
    gridTemplateColumns: "1fr",
  },
});

const cmsPropFieldStyles = css({
  display: "flex",
  alignItems: "center",
  gap: "0.4rem",
  fontSize: "0.76rem",
  color: tokens.muted,
  "& input, & select": {
    flex: 1,
    minWidth: 0,
    border: "none",
    outline: "none",
    background: tokens.canvas,
    color: tokens.ink,
    fontFamily: tokens.font.mono,
    fontSize: "0.76rem",
    padding: "0.2rem 0.4rem",
    borderRadius: "3px",
  },
  "& input:focus, & select:focus": {
    boxShadow: `0 0 0 1px ${tokens.control.border}`,
  },
});

const cmsFormatBarStyles = css({
  flexShrink: 0,
  display: "flex",
  alignItems: "center",
  flexWrap: "wrap",
  gap: "0.25rem",
  padding: "0.35rem 1.1rem",
  borderBottom: `1px solid ${tokens.border}`,
  background: tokens.canvas,
  "& button, & select": {
    appearance: "none",
    border: `1px solid transparent`,
    background: "transparent",
    color: tokens.ink,
    fontFamily: tokens.font.ui,
    fontSize: "0.75rem",
    fontWeight: 500,
    padding: "0.2rem 0.45rem",
    borderRadius: "3px",
    cursor: "pointer",
  },
  "& button:hover, & select:hover": {
    background: tokens.hoverSurface,
    borderColor: tokens.border,
  },
});

const cmsFormatSepStyles = css({
  width: "1px",
  height: "0.9rem",
  background: tokens.border,
  margin: "0 0.2rem",
});

const cmsContextMenuStyles = css({
  position: "fixed",
  zIndex: 60,
  minWidth: "11.5rem",
  padding: "0.25rem",
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  borderRadius: "6px",
  boxShadow: "0 10px 28px rgb(0 0 0 / 0.16)",
  display: "flex",
  flexDirection: "column",
  gap: "2px",
  "&[hidden]": {
    display: "none !important",
  },
  "& button": {
    appearance: "none",
    border: "none",
    background: "transparent",
    color: tokens.ink,
    fontFamily: tokens.font.ui,
    fontSize: "0.8rem",
    textAlign: "left",
    padding: "0.35rem 0.55rem",
    borderRadius: "4px",
    cursor: "pointer",
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
  },
  "& button:hover": {
    background: tokens.hoverSurface,
  },
  "& button[data-danger='true']": {
    color: tokens.danger,
  },
  "& button[data-danger='true']:hover": {
    background: tokens.dangerSurface,
  },
  "& hr": {
    border: "none",
    borderTop: `1px solid ${tokens.border}`,
    margin: "0.2rem 0",
  },
});

const cmsConfirmDialogStyles = css({
  width: "min(26rem, 90vw)",
  padding: "1.25rem",
  border: `1px solid ${tokens.border}`,
  borderRadius: "6px",
  background: tokens.surface,
  color: tokens.ink,
  boxShadow: "0 16px 48px rgb(0 0 0 / 0.18)",
  "&::backdrop": {
    background: "rgb(29 27 25 / 0.35)",
  },
  "& h2": {
    margin: "0 0 0.5rem",
    fontSize: "1rem",
    fontWeight: 700,
  },
  "& p": {
    margin: "0 0 1.1rem",
    fontSize: "0.85rem",
    color: tokens.muted,
    lineHeight: 1.5,
  },
});

const cmsDangerBtnStyles = css({
  appearance: "none",
  border: `1px solid ${tokens.danger}`,
  background: tokens.danger,
  color: tokens.onDanger,
  fontFamily: tokens.font.ui,
  fontSize: "0.8rem",
  fontWeight: 600,
  padding: "0.35rem 0.75rem",
  borderRadius: "4px",
  cursor: "pointer",
  "&:hover": {
    opacity: 0.9,
  },
  "&:disabled": {
    opacity: 0.55,
    cursor: "wait",
  },
});

const cmsAssetDialogStyles = css({
  width: "min(52rem, 92vw)",
  maxHeight: "82dvh",
  padding: 0,
  border: `1px solid ${tokens.border}`,
  borderRadius: "6px",
  background: tokens.surface,
  color: tokens.ink,
  boxShadow: "0 16px 48px rgb(0 0 0 / 0.18)",
  "&::backdrop": {
    background: "rgb(29 27 25 / 0.35)",
  },
});

const cmsAssetGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fill, minmax(8.5rem, 1fr))",
  gap: "0.6rem",
  padding: "0.85rem",
  overflowY: "auto",
  maxHeight: "calc(82dvh - 4rem)",
  "& button": {
    appearance: "none",
    display: "flex",
    flexDirection: "column",
    gap: "0.3rem",
    padding: "0.35rem",
    border: `1px solid ${tokens.border}`,
    borderRadius: "4px",
    background: tokens.canvas,
    color: tokens.ink,
    textAlign: "left",
    cursor: "pointer",
    overflow: "hidden",
  },
  "& button:hover": {
    borderColor: tokens.ink,
    background: tokens.hoverSurface,
  },
  "& img, & video": {
    width: "100%",
    height: "5.25rem",
    objectFit: "cover",
    borderRadius: "3px",
    background: "#e7e4df",
    display: "block",
  },
  "& span": {
    fontSize: "0.7rem",
    fontFamily: tokens.font.mono,
    color: tokens.muted,
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
    width: "100%",
  },
});

const cmsPreviewPaneStyles = css({
  containerType: "inline-size",
  minHeight: 0,
  minWidth: 0,
  overflowY: "auto",
  background: "#fffcf0",
  color: "#100f0f",
  padding: "0 1.5rem 2rem",
  fontFamily: 'ui-serif, Georgia, Cambria, "Times New Roman", Times, serif',
  fontSize: "1.08rem",
  lineHeight: 1.78,
});

const cmsPreviewInnerStyles = css({
  maxWidth: "65ch",
  minHeight: "100%",
  margin: "0 auto",
  display: "flex",
  flexDirection: "column",
  "& [data-mug-home='true'] canvas": {
    margin: "2rem 0",
  },
});

export function renderTeaCmsEditor(props: {
  user: PageUser;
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
}) {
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
  const previewThemeVars = themeTokens ? siteThemeCssVars(themeTokens) : {};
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

  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width,initial-scale=1" />
        <title>{`${isObsidian ? `${routeId}.md` : title} | TeaCMS`}</title>
        <link rel="modulepreload" href="/assets/site-editor-client.js" />
        {site.id === "luke" && (
          <link
            rel="stylesheet"
            href="https://fonts.googleapis.com/css2?family=EB+Garamond:ital,wght@0,400..600;1,400..600&display=swap"
          />
        )}
        <script type="module" src="/assets/site-editor-client.js" />
      </head>
      <body mix={[themeStyles(compactGraphiteTheme), themeRoot, cmsBodyStyles]}>
        <header mix={cmsTopBarStyles}>
          <div mix={cmsTopGroupStyles}>
            <button
              id="cms-sidebar-toggle"
              type="button"
              aria-label="Toggle files sidebar"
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
            {renderTeaCmsSiteTrigger(site, sites)}
            <span mix={studioTopSlashStyles}>/</span>
            <span mix={studioTopCrumbStyles}>
              {isObsidian ? `${routeId.replaceAll("/", " / ")}.md` : routeId}
            </span>
          </div>
          <div mix={cmsTopGroupStyles}>
            <div
              id="cms-presence"
              data-peers="0"
              aria-live="polite"
              mix={cmsPresenceStyles}
            />
            <div mix={cmsSegmentedStyles} role="group" aria-label="Editor view">
              <button type="button" data-view-btn="edit" aria-pressed="false">
                Edit
              </button>
              <button type="button" data-view-btn="split" aria-pressed="true">
                Split
              </button>
              <button
                type="button"
                data-view-btn="preview"
                aria-pressed="false"
              >
                Preview
              </button>
            </div>
            <span id="page-save-status" mix={cmsStatusStyles}>
              {note ? "Live" : "New"}
            </span>
            <button id="page-save-btn" type="button" mix={cmsSaveBtnStyles}>
              Publish<span mix={cmsKbdHintStyles}> (⌘S)</span>
            </button>
          </div>
        </header>

        <div
          id="site-editor-root"
          data-workspace-grid="true"
          data-site={site.id}
          data-user-handle={props.user.handle}
          data-features={JSON.stringify(site.features)}
          data-public-origin={basePublic}
          data-rkey={note?.rkey ?? ""}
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
            activeTab: "pages",
            routeId,
            note,
            allNotes,
            stats,
            sitePublicOrigin: props.sitePublicOrigin,
            authOrigin: props.authOrigin,
            pluginTabs: props.pluginTabs,
          })}

          <div id="cms-panes" data-view="split" mix={cmsPanesStyles}>
            <section data-editor-pane="true" mix={cmsEditorPaneStyles}>
              <div mix={cmsPropsStripStyles}>
                <input
                  id="page-title"
                  value={title}
                  placeholder="Untitled"
                  aria-label="Title"
                  mix={cmsTitleInputStyles}
                />
                <div mix={cmsPropsRowStyles}>
                  <label mix={cmsPropFieldStyles}>
                    <span>path</span>
                    <input id="page-path" value={routeId} />
                  </label>
                  <label mix={cmsPropFieldStyles}>
                    <span>desc</span>
                    <input
                      id="page-subtitle"
                      value={subtitle}
                      placeholder="Optional description"
                    />
                  </label>
                  <label mix={cmsPropFieldStyles}>
                    <span>access</span>
                    <select id="page-visibility" aria-label="Page visibility">
                      <option
                        value="public"
                        selected={(note?.visibility ?? "public") !== "private"}
                      >
                        Public
                      </option>
                      <option
                        value="private"
                        selected={note?.visibility === "private"}
                      >
                        Private
                      </option>
                    </select>
                  </label>
                </div>
              </div>

              {(props.pageInspectors ?? []).length > 0 && (
                <div
                  mix={css({
                    padding: "0.35rem 1.1rem",
                    borderBottom: `1px solid ${tokens.border}`,
                    background: tokens.surface,
                    fontSize: "0.75rem",
                    color: tokens.muted,
                    display: "flex",
                    flexWrap: "wrap",
                    gap: "0.5rem",
                    alignItems: "center",
                  })}
                >
                  {(props.pageInspectors ?? []).map((insp) => (
                    <span key={insp.id}>
                      <strong>{insp.label}:</strong> {insp.text}
                    </span>
                  ))}
                </div>
              )}

              <div mix={cmsFormatBarStyles} role="toolbar" aria-label="Insert">
                <button type="button" data-fmt="bold" title="Bold">
                  <strong>B</strong>
                </button>
                <button type="button" data-fmt="italic" title="Italic">
                  <em>I</em>
                </button>
                <button type="button" data-fmt="heading" title="Heading">
                  H2
                </button>
                {isObsidian && (
                  <button type="button" data-fmt="code" title="Inline code">
                    {"<>"}
                  </button>
                )}
                <span mix={cmsFormatSepStyles} />
                <button type="button" data-fmt="link" title="Link">
                  Link
                </button>
                {isObsidian && (
                  <button type="button" data-fmt="wikilink" title="Wikilink">
                    {"[[Note]]"}
                  </button>
                )}
                <button
                  type="button"
                  id="asset-picker-open"
                  title="Browse & insert media"
                >
                  Media…
                </button>
                {site.features.riso && (
                  <>
                    <span mix={cmsFormatSepStyles} />
                    <input
                      id="prose-style-color"
                      type="color"
                      value="#6495ed"
                      title="Text color"
                      aria-label="Text color"
                      mix={css({
                        width: "1.6rem",
                        height: "1.45rem",
                        padding: "0.08rem",
                        border: `1px solid ${tokens.border}`,
                        borderRadius: "4px",
                        background: "transparent",
                        cursor: "pointer",
                      })}
                    />
                    <select
                      id="prose-style-size"
                      aria-label="Text size"
                      title="Text size"
                    >
                      <option value="">Size…</option>
                      <option value="0.85rem">Small</option>
                      <option value="1rem">Normal</option>
                      <option value="1.4rem">Large</option>
                      <option value="2rem">Huge</option>
                    </select>
                    <select
                      id="prose-style-font"
                      aria-label="Font family"
                      title="Font family"
                    >
                      <option value="">Font…</option>
                      <option value="math">Math</option>
                      <option value="Georgia, serif">Serif</option>
                      <option value="ui-monospace, monospace">Mono</option>
                      <option value="cursive">Cursive</option>
                    </select>
                    <button
                      type="button"
                      data-fmt="clear-style"
                      title="Clear text style"
                    >
                      Reset
                    </button>
                    <span mix={cmsFormatSepStyles} />
                    <button
                      id="easel-toggle-btn"
                      type="button"
                      aria-pressed="false"
                      title="Toggle Adornment Easel"
                    >
                      Easel
                    </button>
                  </>
                )}
                <span mix={cmsFormatSepStyles} />
                <select
                  id="component-insert-select"
                  aria-label="Insert component"
                >
                  <option value="">+ Insert…</option>
                  <option
                    value="YouTube"
                    data-default-props={JSON.stringify({
                      id: "",
                      title: "",
                      credit: "",
                    })}
                  >
                    YouTube Video
                  </option>
                  <option
                    value="AudioEmbed"
                    data-default-props={JSON.stringify({
                      title: "",
                      url: "",
                      credit: "",
                    })}
                  >
                    Audio Embed
                  </option>
                  {isObsidian && (
                    <>
                      <option value="Project">Project card</option>
                      <option value="Feed">Feed (recent posts)</option>
                      <option value="FeedTree">FeedTree (archive)</option>
                      <option value="Mug">Mug (3D cuppa)</option>
                      <option value="NowPlaying">NowPlaying (Last.fm)</option>
                      <option value="Letterbird">Letterbird (contact)</option>
                    </>
                  )}
                  {(props.pluginComponents ?? []).map((comp) => (
                    <option
                      key={comp.name}
                      value={comp.name}
                      data-default-props={
                        comp.defaultProps
                          ? JSON.stringify(comp.defaultProps)
                          : undefined
                      }
                    >
                      {comp.label}
                    </option>
                  ))}
                </select>
              </div>
              <textarea
                id="page-content"
                hidden
                aria-label="Page content"
                value={content}
              />
              <div
                id="prose-editor-host"
                data-site-theme={site.id}
                mix={proseEditorStyles}
                innerHTML={unsafeHTML(renderProseSsrHtml(content, site.id))}
              />
            </section>

            <div
              id="cms-split-handle"
              data-split-handle="true"
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize editor and preview panes"
              title="Drag to resize · double-click to reset"
              tabIndex={0}
              mix={cmsSplitHandleStyles}
            />

            <section
              data-preview-pane="true"
              mix={[
                cmsPreviewPaneStyles,
                css({ position: "relative" }),
                site.id !== "jack"
                  ? css({
                      background: `var(--site-canvas, ${site.background})`,
                      color: `var(--site-ink, ${site.ink})`,
                      padding: 0,
                    })
                  : undefined,
              ]}
            >
              <div
                id="page-preview-body"
                data-site-theme-tokens={JSON.stringify(themeTokens ?? {})}
                style={
                  Object.keys(previewThemeVars).length > 0
                    ? previewThemeVars
                    : undefined
                }
                mix={
                  site.id === "jack"
                    ? cmsPreviewInnerStyles
                    : css({ minHeight: "100%", paddingBottom: "4rem" })
                }
              >
                {renderSitePreviewNode({
                  site,
                  path: routeId,
                  title,
                  subtitle,
                  content,
                  allNotes,
                  chrome,
                  themeTokens,
                  origin,
                })}
              </div>

              <div
                data-vibe-panel="true"
                hidden
                mix={css({
                  position: "sticky",
                  bottom: "3.25rem",
                  marginLeft: "auto",
                  marginRight: "0.75rem",
                  width: "min(20rem, calc(100% - 1.5rem))",
                  padding: "0.75rem",
                  background: tokens.surface,
                  color: tokens.ink,
                  border: `1px solid ${tokens.border}`,
                  fontFamily: tokens.font.ui,
                  fontSize: "0.78rem",
                  zIndex: 30,
                  display: "grid",
                  gap: "0.65rem",
                })}
              >
                <div
                  mix={css({
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "0.5rem",
                  })}
                >
                  <strong mix={css({ fontSize: "0.8rem" })}>Site Vibe</strong>
                  <div
                    mix={css({
                      display: "flex",
                      alignItems: "center",
                      gap: "0.5rem",
                    })}
                  >
                    <span
                      data-vibe-status="true"
                      mix={css({ color: tokens.muted, fontSize: "0.72rem" })}
                    />
                    <button
                      type="button"
                      data-vibe-reset="true"
                      mix={css({
                        background: "transparent",
                        color: tokens.muted,
                        border: `1px solid ${tokens.border}`,
                        padding: "0.15rem 0.45rem",
                        fontSize: "0.72rem",
                        cursor: "pointer",
                      })}
                    >
                      Reset
                    </button>
                  </div>
                </div>

                <div mix={css({ display: "grid", gap: "0.25rem" })}>
                  <span mix={css({ color: tokens.muted, fontSize: "0.72rem" })}>
                    Preset
                  </span>
                  <div
                    mix={css({
                      display: "flex",
                      flexWrap: "wrap",
                      gap: "0.25rem",
                    })}
                  >
                    {(
                      [
                        ["", "Default"],
                        ...Object.entries(SITE_THEME_PRESETS).map(([k, v]) => [
                          k,
                          v.label,
                        ]),
                      ] as const
                    ).map(([val, label]) => (
                      <button
                        key={val || "default"}
                        type="button"
                        data-vibe-key="preset"
                        data-vibe-val={val}
                        aria-pressed={(themeTokens?.preset ?? "") === val}
                        mix={css({
                          padding: "0.2rem 0.5rem",
                          border: `1px solid ${tokens.border}`,
                          background: "transparent",
                          color: tokens.ink,
                          fontSize: "0.74rem",
                          cursor: "pointer",
                          "&[aria-pressed='true']": {
                            background: tokens.accent,
                            color: tokens.onAccent,
                            borderColor: tokens.accent,
                          },
                        })}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div mix={css({ display: "grid", gap: "0.25rem" })}>
                  <span mix={css({ color: tokens.muted, fontSize: "0.72rem" })}>
                    Accent
                  </span>
                  <div
                    mix={css({
                      display: "flex",
                      flexWrap: "wrap",
                      gap: "0.35rem",
                    })}
                  >
                    {SITE_THEME_ACCENT_SWATCHES.map((swatch) => (
                      <button
                        key={swatch.value}
                        type="button"
                        title={swatch.label}
                        aria-label={swatch.label}
                        data-vibe-key="accent"
                        data-vibe-val={swatch.value}
                        aria-pressed={themeTokens?.accent === swatch.value}
                        style={{ background: swatch.value }}
                        mix={css({
                          width: "1.35rem",
                          height: "1.35rem",
                          border: `1px solid ${tokens.border}`,
                          cursor: "pointer",
                          "&[aria-pressed='true']": {
                            outline: `2px solid ${tokens.ink}`,
                            outlineOffset: "1px",
                          },
                        })}
                      />
                    ))}
                  </div>
                </div>

                <div mix={css({ display: "grid", gap: "0.25rem" })}>
                  <span mix={css({ color: tokens.muted, fontSize: "0.72rem" })}>
                    Typography
                  </span>
                  <div
                    mix={css({
                      display: "flex",
                      flexWrap: "wrap",
                      gap: "0.25rem",
                    })}
                  >
                    {(
                      [
                        ["", "Default"],
                        ...Object.entries(SITE_THEME_FONT_PAIRS).map(
                          ([k, v]) => [k, v.label],
                        ),
                      ] as const
                    ).map(([val, label]) => (
                      <button
                        key={val || "default"}
                        type="button"
                        data-vibe-key="fontPair"
                        data-vibe-val={val}
                        aria-pressed={(themeTokens?.fontPair ?? "") === val}
                        mix={css({
                          padding: "0.2rem 0.45rem",
                          border: `1px solid ${tokens.border}`,
                          background: "transparent",
                          color: tokens.ink,
                          fontSize: "0.72rem",
                          cursor: "pointer",
                          "&[aria-pressed='true']": {
                            background: tokens.accent,
                            color: tokens.onAccent,
                            borderColor: tokens.accent,
                          },
                        })}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div
                  mix={css({
                    display: "grid",
                    gridTemplateColumns: "1fr 1fr",
                    gap: "0.5rem",
                  })}
                >
                  <div mix={css({ display: "grid", gap: "0.25rem" })}>
                    <span
                      mix={css({ color: tokens.muted, fontSize: "0.72rem" })}
                    >
                      Radius
                    </span>
                    <div mix={css({ display: "flex", gap: "0.2rem" })}>
                      {(["0", "4px", "8px", "12px"] as const).map((r) => (
                        <button
                          key={r}
                          type="button"
                          data-vibe-key="radius"
                          data-vibe-val={r}
                          aria-pressed={themeTokens?.radius === r}
                          mix={css({
                            padding: "0.18rem 0.35rem",
                            border: `1px solid ${tokens.border}`,
                            background: "transparent",
                            color: tokens.ink,
                            fontSize: "0.7rem",
                            cursor: "pointer",
                            "&[aria-pressed='true']": {
                              background: tokens.accent,
                              color: tokens.onAccent,
                              borderColor: tokens.accent,
                            },
                          })}
                        >
                          {r}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div mix={css({ display: "grid", gap: "0.25rem" })}>
                    <span
                      mix={css({ color: tokens.muted, fontSize: "0.72rem" })}
                    >
                      Density
                    </span>
                    <div mix={css({ display: "flex", gap: "0.2rem" })}>
                      {(
                        [
                          ["compact", "S"],
                          ["standard", "M"],
                          ["airy", "L"],
                        ] as const
                      ).map(([d, label]) => (
                        <button
                          key={d}
                          type="button"
                          data-vibe-key="density"
                          data-vibe-val={d}
                          aria-pressed={themeTokens?.density === d}
                          mix={css({
                            padding: "0.18rem 0.4rem",
                            border: `1px solid ${tokens.border}`,
                            background: "transparent",
                            color: tokens.ink,
                            fontSize: "0.7rem",
                            cursor: "pointer",
                            "&[aria-pressed='true']": {
                              background: tokens.accent,
                              color: tokens.onAccent,
                              borderColor: tokens.accent,
                            },
                          })}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              <div
                data-vibe-bar="true"
                mix={css({
                  position: "sticky",
                  bottom: "0.75rem",
                  marginInline: "auto",
                  width: "fit-content",
                  display: "flex",
                  alignItems: "center",
                  gap: "0.35rem",
                  padding: "0.3rem 0.45rem",
                  background: tokens.surface,
                  color: tokens.ink,
                  border: `1px solid ${tokens.border}`,
                  fontFamily: tokens.font.ui,
                  fontSize: "0.74rem",
                  zIndex: 31,
                })}
              >
                <button
                  type="button"
                  data-vibe-toggle="true"
                  aria-expanded="false"
                  mix={css({
                    padding: "0.2rem 0.55rem",
                    border: `1px solid ${tokens.border}`,
                    background: "transparent",
                    color: tokens.ink,
                    fontWeight: 600,
                    fontSize: "0.74rem",
                    cursor: "pointer",
                    "&[aria-expanded='true']": {
                      background: tokens.accent,
                      color: tokens.onAccent,
                      borderColor: tokens.accent,
                    },
                  })}
                >
                  Site Vibe
                </button>
                <span
                  aria-hidden="true"
                  mix={css({
                    width: "1px",
                    height: "1rem",
                    background: tokens.border,
                  })}
                />
                {(
                  [
                    ["desktop", "Full"],
                    ["tablet", "768"],
                    ["mobile", "390"],
                  ] as const
                ).map(([vp, label]) => (
                  <button
                    key={vp}
                    type="button"
                    data-vibe-viewport={vp}
                    aria-pressed={vp === "desktop"}
                    mix={css({
                      padding: "0.2rem 0.45rem",
                      border: "1px solid transparent",
                      background: "transparent",
                      color: tokens.muted,
                      fontFamily: tokens.font.mono,
                      fontSize: "0.7rem",
                      cursor: "pointer",
                      "&[aria-pressed='true']": {
                        borderColor: tokens.border,
                        color: tokens.ink,
                      },
                    })}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </section>
          </div>
          <script
            innerHTML={unsafeHTML(
              `(()=>{try{const p=document.getElementById("cms-panes");if(!p)return;const m=window.matchMedia("(max-width: 52rem)").matches;const s=sessionStorage.getItem("teacms:view");const v=(s==="edit"||s==="split"||s==="preview")?(m&&s==="split"?"edit":s):(m?"edit":"split");p.dataset.view=v;for(const b of document.querySelectorAll("[data-view-btn]"))b.setAttribute("aria-pressed",String(b.dataset.viewBtn===v));}catch{}})();`,
            )}
          />
        </div>

        <dialog id="asset-picker-dialog" mix={cmsAssetDialogStyles}>
          <div mix={cmsSidebarToolbarStyles}>
            <input
              id="asset-picker-search"
              type="search"
              placeholder="Search vault images, GIFs, and videos…"
              aria-label="Search assets"
              mix={cmsSearchInputStyles}
            />
            <button
              id="asset-picker-close"
              type="button"
              aria-label="Close"
              mix={cmsIconBtnStyles}
            >
              ×
            </button>
          </div>
          <div id="asset-picker-grid" mix={cmsAssetGridStyles} />
        </dialog>

        <div
          id="tree-context-menu"
          role="menu"
          hidden
          mix={cmsContextMenuStyles}
        >
          <button type="button" role="menuitem" data-ctx="open">
            Open
          </button>
          <button type="button" role="menuitem" data-ctx="live">
            Open live ↗
          </button>
          <hr />
          <button type="button" role="menuitem" data-ctx="new-in-folder">
            New file in folder…
          </button>
          <button type="button" role="menuitem" data-ctx="move">
            Rename / Move…
          </button>
          <hr />
          <button
            type="button"
            role="menuitem"
            data-ctx="delete"
            data-danger="true"
          >
            Delete…
          </button>
        </div>

        <dialog id="move-file-dialog" mix={cmsConfirmDialogStyles}>
          <h2>Rename / Move file</h2>
          <p>
            Update the file path (change the filename to rename, or change the
            folder prefix to move).
          </p>
          <form id="move-file-form">
            <Stack>
              <input
                id="move-file-input"
                type="text"
                required
                placeholder="posts/new-name"
                mix={cmsSearchInputStyles}
              />
              <Inline>
                <button
                  id="move-file-cancel"
                  type="button"
                  mix={[
                    cmsTopLinkStyles,
                    css({
                      appearance: "none",
                      border: `1px solid ${tokens.border}`,
                      background: tokens.canvas,
                      color: tokens.ink,
                      padding: "0.35rem 0.75rem",
                      cursor: "pointer",
                    }),
                  ]}
                >
                  Cancel
                </button>
                <button
                  id="move-file-submit"
                  type="submit"
                  mix={cmsSaveBtnStyles}
                >
                  Rename / Move
                </button>
              </Inline>
            </Stack>
          </form>
        </dialog>

        <dialog id="delete-confirm-dialog" mix={cmsConfirmDialogStyles}>
          <h2 id="delete-confirm-title">Delete {routeId}.md?</h2>
          <p>
            This removes <code id="delete-confirm-url">{liveUrl}</code> from
            your site immediately. This cannot be undone from the browser.
          </p>
          <Inline>
            <button
              id="delete-confirm-cancel"
              type="button"
              mix={[
                cmsTopLinkStyles,
                css({
                  appearance: "none",
                  border: `1px solid ${tokens.border}`,
                  background: tokens.canvas,
                  color: tokens.ink,
                  padding: "0.35rem 0.75rem",
                  cursor: "pointer",
                }),
              ]}
            >
              Cancel
            </button>
            <button
              id="delete-confirm-submit"
              type="button"
              mix={cmsDangerBtnStyles}
            >
              Delete page
            </button>
          </Inline>
        </dialog>
      </body>
    </html>
  );
}
