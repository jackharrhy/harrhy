import { rememberStorage } from "@harrhy/orbit/remix";
import { proseEditorStyles } from "@harrhy/prose/styles";
import type { SitePluginComponentSpec } from "@harrhy/teacms/plugins";
import {
  StudioDomainSwitcher,
  StudioShell,
  studioTopCrumbStyles,
  studioTopSlashStyles,
} from "@harrhy/ui/studio";
import { siteThemeCssVars, type SiteThemeTokens } from "@harrhy/ui/theme";
import {
  css,
  on,
  ref,
  unsafeHTML,
  type Handle,
  type RemixNode,
} from "remix/component";
import type { SiteFeatures } from "../../shared/sites.ts";
import {
  TeaCmsSiteTrigger,
  type TeaCmsDomainSwitcherData,
  type TeaCmsPageInspectorItem,
  type TeaCmsSiteRef,
} from "../../views/teacms/chrome.tsx";
import { TeaCmsPageSettings } from "../../views/teacms/page-settings.tsx";
import {
  cmsSaveBtnStyles,
  cmsStatusStyles,
} from "../../views/teacms/styles.ts";
import { TeaCmsVibeControls } from "../../views/teacms/vibe-panel.tsx";
import { viewportPreviewStyle } from "../site-vibe-inspector.ts";
import { TeaCmsEditorOverlays } from "./editor-overlays.tsx";
import { isMobileViewport } from "./helpers.ts";
import { TeaCmsPresencePills } from "./presence-pills.tsx";
import { ProseEditorController } from "./prose-controller.ts";
import { TeaCmsSidebarView, type TeaCmsSidebarViewProps } from "./sidebar.tsx";
import { TeaCmsSplitPanes, TeaCmsViewModeToggle } from "./theme.tsx";

const cmsKbdHintStyles = css({
  "@media (max-width: 42rem)": { display: "none" },
});

const cmsPreviewInnerStyles = css({
  maxWidth: "65ch",
  minHeight: "100%",
  margin: "0 auto",
  display: "flex",
  flexDirection: "column",
  "& [data-mug-home='true'] canvas": { margin: "2rem 0" },
});

export interface TeaCmsEditorBootProps {
  site: TeaCmsSiteRef & {
    background: string;
    ink: string;
    features: SiteFeatures;
  };
  sites: TeaCmsSiteRef[];
  domainSwitcher: TeaCmsDomainSwitcherData;
  sidebar: TeaCmsSidebarViewProps;
  routeId: string;
  initialRkey: string;
  initialTitle: string;
  initialSubtitle: string;
  initialContent: string;
  initialVisibility: "public" | "private";
  hasExistingNote: boolean;
  publicOrigin: string;
  liveUrl: string;
  themeTokens?: SiteThemeTokens;
  pageInspectors?: TeaCmsPageInspectorItem[];
  pluginComponents?: SitePluginComponentSpec[];
}

export function TeaCmsEditorWorkspace(
  handle: Handle<
    TeaCmsEditorBootProps & {
      ssrProseHtml?: string;
      ssrPreview?: RemixNode;
      initialProseFragment?: DocumentFragment;
      initialPreviewFragment?: DocumentFragment;
      onMountPreview?: (previewEl: HTMLElement) => void;
    }
  >,
) {
  const ctrl = new ProseEditorController(handle.props, handle.signal, () =>
    handle.update(),
  );

  handle.queueTask(() => ctrl.start());

  return () => {
    const props = handle.props;
    const isObsidian = props.site.features.obsidianSync;
    const previewVars = {
      ...siteThemeCssVars(ctrl.vibeTokens),
      ...viewportPreviewStyle(ctrl.vibeViewport),
    };
    const previewMix =
      props.site.id === "jack"
        ? cmsPreviewInnerStyles
        : css({ minHeight: "100%", paddingBottom: "4rem" });

    return (
      <>
        <StudioShell
          workspaceId="site-editor-root"
          workspaceAttrs={{ "data-site": props.site.id }}
          storageKey="teacms:sidebar-collapsed"
          sidebarToggleId="cms-sidebar-toggle"
          sidebarBackdropId="cms-sidebar-backdrop"
          sidebarToggleLabel="Toggle files sidebar"
          topLeft={
            <>
              <StudioDomainSwitcher {...props.domainSwitcher} />
              <span mix={studioTopSlashStyles}>/</span>
              <TeaCmsSiteTrigger
                site={props.site}
                sites={props.sites}
                standalone={false}
              />
              <span mix={studioTopSlashStyles}>/</span>
              <span mix={studioTopCrumbStyles}>
                {isObsidian
                  ? `${props.routeId.replaceAll("/", " / ")}.md`
                  : props.routeId}
              </span>
            </>
          }
          topRight={
            <>
              <TeaCmsPresencePills peers={ctrl.peers} />
              <TeaCmsViewModeToggle
                mode={ctrl.viewMode}
                onChange={(next) => {
                  const resolved =
                    isMobileViewport() && next === "split" ? "edit" : next;
                  ctrl.viewMode = resolved;
                  rememberStorage("teacms:view", resolved, {
                    storage: "session",
                  });
                  handle.update();
                }}
              />
              <span id="page-save-status" mix={cmsStatusStyles}>
                {ctrl.saveStatus}
              </span>
              <button
                id="page-save-btn"
                type="button"
                disabled={ctrl.saving}
                mix={[
                  cmsSaveBtnStyles,
                  on("click", () => void ctrl.savePage()),
                ]}
              >
                Publish<span mix={cmsKbdHintStyles}> (⌘S)</span>
              </button>
            </>
          }
          sidebar={
            <TeaCmsSidebarView
              {...props.sidebar}
              liveUrl={ctrl.liveUrl}
              hasCurrentNote={Boolean(ctrl.currentRkey && ctrl.routeId)}
              newFilePrefill={ctrl.newFilePrefill}
              onRequestDeleteCurrentPage={() => {
                if (!ctrl.currentRkey) return;
                ctrl.deleteTarget = {
                  rkey: ctrl.currentRkey,
                  routeId: ctrl.routeId.trim(),
                };
                handle.update();
              }}
              onTreeContextMenu={(target) => {
                ctrl.contextTarget = target;
                handle.update();
              }}
              onTreeScroll={() => {
                if (ctrl.contextTarget) {
                  ctrl.contextTarget = null;
                  handle.update();
                }
              }}
            />
          }
        >
          <TeaCmsSplitPanes
            viewMode={ctrl.viewMode}
            siteId={props.site.id}
            siteBackground={props.site.background}
            siteInk={props.site.ink}
            editorChildren={
              <>
                <TeaCmsPageSettings
                  features={props.site.features}
                  routeId={ctrl.routeId}
                  title={ctrl.title}
                  subtitle={ctrl.subtitle}
                  visibility={ctrl.visibility}
                  pageInspectors={props.pageInspectors}
                  pluginComponents={props.pluginComponents}
                  onTitleInput={(next) => {
                    ctrl.title = next;
                    ctrl.collab?.setMetaField("title", next);
                    ctrl.markDirty();
                  }}
                  onPathInput={(next) => {
                    ctrl.routeId = next;
                    ctrl.markDirty();
                  }}
                  onSubtitleInput={(next) => {
                    ctrl.subtitle = next;
                    ctrl.collab?.setMetaField("subtitle", next);
                    ctrl.markDirty();
                  }}
                  onVisibilityChange={(next) => {
                    ctrl.visibility = next;
                    ctrl.markDirty();
                  }}
                  onFormat={ctrl.runFormatCommand}
                  onOpenAssetPicker={() => {
                    ctrl.activeAssetCallback = null;
                    ctrl.assetPickerOpen = true;
                    handle.update();
                  }}
                  onTextColorChange={(color) =>
                    ctrl.collab?.getEditor()?.setTextStyle({ color })
                  }
                  onTextSizeChange={(fontSize) =>
                    ctrl.collab?.getEditor()?.setTextStyle({ fontSize })
                  }
                  onTextFontChange={(fontFamily) =>
                    ctrl.collab?.getEditor()?.setTextStyle({ fontFamily })
                  }
                  onInsertComponent={(name, defaults) =>
                    ctrl.collab?.getEditor()?.insertComponent(name, defaults)
                  }
                />
                {props.ssrProseHtml !== undefined ? (
                  <div
                    id="prose-editor-host"
                    data-site-theme={props.site.id}
                    mix={proseEditorStyles}
                    innerHTML={unsafeHTML(props.ssrProseHtml)}
                  />
                ) : (
                  <div
                    id="prose-editor-host"
                    data-site-theme={props.site.id}
                    mix={[
                      proseEditorStyles,
                      ref((el) => {
                        ctrl.proseHostEl = el;
                        if (
                          !ctrl.collab?.getEditor() &&
                          props.initialProseFragment &&
                          props.initialProseFragment.childNodes.length > 0
                        ) {
                          el.replaceChildren(props.initialProseFragment);
                        }
                      }),
                    ]}
                  />
                )}
              </>
            }
            previewChildren={
              <>
                {props.ssrPreview !== undefined ? (
                  <div
                    id="page-preview-body"
                    data-site-theme-tokens={JSON.stringify(ctrl.vibeTokens)}
                    style={
                      Object.keys(previewVars).length > 0
                        ? previewVars
                        : undefined
                    }
                    mix={previewMix}
                  >
                    {props.ssrPreview}
                  </div>
                ) : (
                  <div
                    id="page-preview-body"
                    data-site-theme-tokens={JSON.stringify(ctrl.vibeTokens)}
                    style={
                      Object.keys(previewVars).length > 0
                        ? previewVars
                        : undefined
                    }
                    mix={[
                      previewMix,
                      ref((el) => {
                        ctrl.previewBodyEl = el;
                        if (
                          props.initialPreviewFragment &&
                          props.initialPreviewFragment.childNodes.length > 0
                        ) {
                          el.replaceChildren(props.initialPreviewFragment);
                        }
                        props.onMountPreview?.(el);
                      }),
                    ]}
                  />
                )}

                <TeaCmsVibeControls
                  themeTokens={ctrl.vibeTokens}
                  open={ctrl.vibeOpen}
                  statusText={ctrl.vibeStatus}
                  viewport={ctrl.vibeViewport}
                  onToggleOpen={() => {
                    ctrl.vibeOpen = !ctrl.vibeOpen;
                    handle.update();
                  }}
                  onUpdateToken={ctrl.updateVibeToken}
                  onReset={ctrl.resetVibeTokens}
                  onSelectViewport={(vp) => {
                    ctrl.vibeViewport = vp;
                    handle.update();
                  }}
                />
              </>
            }
          />
        </StudioShell>

        <TeaCmsEditorOverlays
          siteId={props.site.id}
          defaultRouteId={props.routeId}
          defaultLiveUrl={props.liveUrl}
          assetPickerOpen={ctrl.assetPickerOpen}
          contextTarget={ctrl.contextTarget}
          moveTarget={ctrl.moveTarget}
          deleteTarget={ctrl.deleteTarget}
          getCurrentRkey={() => ctrl.currentRkey}
          getOrbit={ctrl.getOrbit}
          livePageUrl={ctrl.livePageUrl}
          onSelectAsset={(asset) => {
            if (ctrl.activeAssetCallback) {
              ctrl.activeAssetCallback(asset.url, asset.name);
              ctrl.activeAssetCallback = null;
            } else {
              ctrl.collab?.getEditor()?.insertMedia(asset.name);
            }
          }}
          onCloseAssetPicker={() => {
            ctrl.assetPickerOpen = false;
            ctrl.activeAssetCallback = null;
            handle.update();
          }}
          onCloseContextMenu={() => {
            ctrl.contextTarget = null;
            handle.update();
          }}
          onNewInFolder={ctrl.triggerNewInFolder}
          onRequestMove={(rkey, targetRouteId) => {
            ctrl.moveTarget = { rkey, routeId: targetRouteId };
            handle.update();
          }}
          onRequestDelete={(rkey, targetRouteId) => {
            ctrl.deleteTarget = { rkey, routeId: targetRouteId };
            handle.update();
          }}
          onCloseMoveModal={() => {
            ctrl.moveTarget = null;
            handle.update();
          }}
          onCloseDeleteModal={() => {
            ctrl.deleteTarget = null;
            handle.update();
          }}
          onClearDirty={() => {
            ctrl.dirty = false;
          }}
          onError={(msg) => {
            ctrl.saveStatus = msg;
            handle.update();
          }}
        />
      </>
    );
  };
}
