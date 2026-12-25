import { renderProseSsrHtml } from "@harrhy/prose/ssr";
import { proseEditorStyles } from "@harrhy/prose/styles";
import type { SitePluginComponentSpec } from "@harrhy/teacms/plugins";
import {
  StudioShell,
  studioTopCrumbStyles,
  studioTopSlashStyles,
} from "@harrhy/ui/studio";
import {
  siteThemeCssVars,
  themeRoot,
  themeStyles,
  tokens,
  type SiteThemeTokens,
} from "@harrhy/ui/theme";
import { css, unsafeHTML, type Handle } from "remix/component";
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
  TeaCmsDomainSwitcher,
  TeaCmsSiteTrigger,
  type TeaCmsPageInspectorItem,
  type TeaCmsPluginTabItem,
} from "./chrome.tsx";
import { TeaCmsEditorDialogs, TeaCmsPageSettings } from "./page-settings.tsx";
import { TeaCmsSidebar } from "./sidebar.tsx";
import { cmsBodyStyles, cmsSaveBtnStyles, cmsStatusStyles } from "./styles.ts";
import { TeaCmsVibeControls } from "./vibe-panel.tsx";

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
        <body
          mix={[themeStyles(compactGraphiteTheme), themeRoot, cmsBodyStyles]}
        >
          <StudioShell
            workspaceId="site-editor-root"
            workspaceAttrs={{
              "data-site": site.id,
              "data-user-handle": props.user.handle,
              "data-features": JSON.stringify(site.features),
              "data-public-origin": basePublic,
              "data-rkey": note?.rkey ?? "",
            }}
            sidebarToggleId="cms-sidebar-toggle"
            sidebarBackdropId="cms-sidebar-backdrop"
            sidebarToggleLabel="Toggle files sidebar"
            topLeft={
              <>
                <TeaCmsDomainSwitcher
                  origin={origin}
                  authOrigin={props.authOrigin}
                  isOperator={props.isOperator}
                />
                <TeaCmsSiteTrigger site={site} sites={sites} />
                <span mix={studioTopSlashStyles}>/</span>
                <span mix={studioTopCrumbStyles}>
                  {isObsidian
                    ? `${routeId.replaceAll("/", " / ")}.md`
                    : routeId}
                </span>
              </>
            }
            topRight={
              <>
                <div
                  id="cms-presence"
                  data-peers="0"
                  aria-live="polite"
                  mix={cmsPresenceStyles}
                />
                <div
                  mix={cmsSegmentedStyles}
                  role="group"
                  aria-label="Editor view"
                >
                  <button
                    type="button"
                    data-view-btn="edit"
                    aria-pressed="false"
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    data-view-btn="split"
                    aria-pressed="true"
                  >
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
              </>
            }
            sidebar={
              <TeaCmsSidebar
                user={props.user}
                localDomain={props.localDomain}
                site={site}
                sites={sites}
                activeTab="pages"
                routeId={routeId}
                note={note}
                allNotes={allNotes}
                stats={stats}
                sitePublicOrigin={props.sitePublicOrigin}
                authOrigin={props.authOrigin}
                pluginTabs={props.pluginTabs}
              />
            }
          >
            <div id="cms-panes" data-view="split" mix={cmsPanesStyles}>
              <section data-editor-pane="true" mix={cmsEditorPaneStyles}>
                <TeaCmsPageSettings
                  site={site}
                  routeId={routeId}
                  title={title}
                  subtitle={subtitle}
                  note={note}
                  pageInspectors={props.pageInspectors}
                  pluginComponents={props.pluginComponents}
                />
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
                  />
                </div>

                <TeaCmsVibeControls themeTokens={themeTokens} />
              </section>
            </div>
          </StudioShell>

          <TeaCmsEditorDialogs routeId={routeId} liveUrl={liveUrl} />
        </body>
      </html>
    );
  };
}
