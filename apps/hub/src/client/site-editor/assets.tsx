import { Notice, Text } from "@harrhy/ui/native";
import {
  StudioDomainSwitcher,
  StudioShell,
  studioTopCrumbStyles,
  studioTopSlashStyles,
} from "@harrhy/ui/studio";
import { css, type Handle } from "remix/component";
import {
  TeaCmsAssetGallery,
  type AssetCardItem,
} from "../../views/teacms/asset-gallery.tsx";
import {
  TeaCmsSiteTrigger,
  type TeaCmsDomainSwitcherData,
  type TeaCmsSiteRef,
} from "../../views/teacms/chrome.tsx";
import {
  cmsAssetsMainStyles,
  cmsStatusStyles,
} from "../../views/teacms/styles.ts";
import { TeaCmsAssetCard } from "./asset-card.tsx";
import {
  TeaCmsAssetFilterBar,
  TeaCmsStorageQuotaPanel,
  TeaCmsUploadDropzone,
} from "./asset-storage.tsx";
import { AssetsWorkspaceController } from "./assets-controller.ts";
import { TeaCmsSidebarView, type TeaCmsSidebarViewProps } from "./sidebar.tsx";

export interface TeaCmsAssetsBootProps {
  site: TeaCmsSiteRef;
  sites: TeaCmsSiteRef[];
  isOperator: boolean;
  domainSwitcher: TeaCmsDomainSwitcherData;
  sidebar: TeaCmsSidebarViewProps;
  assetCount: number;
  assetBytes: number;
  pageBytes: number;
  totalBytes: number;
  quotaBytes: number;
  assets: AssetCardItem[];
}

const cmsAssetsCardsGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fill, minmax(11.5rem, 1fr))",
  gap: "0.75rem",
});

const cmsAssetPaneShellStyles = css({
  position: "relative",
  minWidth: 0,
  minHeight: 0,
  display: "flex",
  flexDirection: "column",
  overflow: "hidden",
});

export function TeaCmsAssetsWorkspace(handle: Handle<TeaCmsAssetsBootProps>) {
  const ctrl = new AssetsWorkspaceController(handle.props, handle.signal, () =>
    handle.update(),
  );

  handle.queueTask(() => ctrl.start(() => handle.props.assets));

  return () => {
    const props = handle.props;
    const orphanCount = props.assets.filter(
      (a) => a.usedBy.length === 0,
    ).length;
    const usedCount = props.assets.length - orphanCount;
    const visibleAssets = ctrl.getVisibleAssets(props.assets);
    const galleryIndex = ctrl.galleryAssetName
      ? visibleAssets.findIndex(
          (a) => a.name.toLowerCase() === ctrl.galleryAssetName!.toLowerCase(),
        )
      : -1;
    const activeGalleryAsset =
      galleryIndex >= 0
        ? (visibleAssets[galleryIndex] ?? null)
        : ctrl.galleryAssetName
          ? (props.assets.find(
              (a) =>
                a.name.toLowerCase() === ctrl.galleryAssetName!.toLowerCase(),
            ) ?? null)
          : null;

    return (
      <StudioShell
        workspaceId="site-assets-root"
        workspaceAttrs={{ "data-site": props.site.id }}
        storageKey="teacms:sidebar-collapsed"
        sidebarToggleId="cms-sidebar-toggle"
        sidebarBackdropId="cms-sidebar-backdrop"
        sidebarToggleLabel="Toggle navigation sidebar"
        topLeft={
          <>
            <StudioDomainSwitcher {...props.domainSwitcher} />
            <span mix={studioTopSlashStyles}>/</span>
            <TeaCmsSiteTrigger
              site={props.site}
              sites={props.sites}
              hrefSuffix="/assets"
              standalone={false}
            />
            <span mix={studioTopSlashStyles}>/</span>
            <span id="cms-assets-crumb" mix={studioTopCrumbStyles}>
              {ctrl.activeFolder ? `assets / ${ctrl.activeFolder}` : "assets"}
            </span>
          </>
        }
        topRight={
          <span id="assets-status" mix={cmsStatusStyles}>
            {ctrl.statusText}
          </span>
        }
        sidebar={
          <TeaCmsSidebarView
            {...props.sidebar}
            activeAssetFolder={ctrl.activeFolder}
            activeAssetExact={ctrl.activeExact}
            assetFilterQuery={ctrl.filterQuery}
            onAssetFilterChange={(q) => {
              ctrl.filterQuery = q;
              ctrl.activeExact = "";
              handle.update();
            }}
            onSelectAssetFolder={(folder) => {
              ctrl.activeFolder = folder;
              ctrl.activeExact = "";
              handle.update();
            }}
            onSelectAssetFile={(fullName) => {
              const slash = fullName.lastIndexOf("/");
              ctrl.activeFolder = slash > 0 ? fullName.slice(0, slash) : "";
              ctrl.activeExact = fullName.toLowerCase();
              handle.update();
            }}
          />
        }
      >
        <div mix={cmsAssetPaneShellStyles}>
          <main mix={[cmsAssetsMainStyles, css({ flex: 1, minHeight: 0 })]}>
            <TeaCmsStorageQuotaPanel
              assetBytes={props.assetBytes}
              pageBytes={props.pageBytes}
              totalBytes={props.totalBytes}
              quotaBytes={props.quotaBytes}
              isOperator={props.isOperator}
              onUpdateQuotaMb={ctrl.updateQuotaMb}
            />

            <TeaCmsUploadDropzone
              siteDomain={props.site.domain}
              activeFolder={ctrl.activeFolder}
              onFiles={(files) => void ctrl.uploadFiles(files)}
            />

            <TeaCmsAssetFilterBar
              totalCount={props.assets.length}
              usedCount={usedCount}
              orphanCount={orphanCount}
              activeFilter={ctrl.usageFilter}
              onSelectFilter={(next) => {
                ctrl.usageFilter = next;
                handle.update();
              }}
            />

            {props.assets.length === 0 ? (
              <Notice>
                <Text tone="muted">
                  No uploaded assets in {props.site.domain} yet. Drop files
                  above to upload your first image or audio clip.
                </Text>
              </Notice>
            ) : (
              <div id="assets-page-grid" mix={cmsAssetsCardsGridStyles}>
                {visibleAssets.map((asset) => {
                  const lower = asset.name.toLowerCase();
                  return (
                    <TeaCmsAssetCard
                      key={asset.name}
                      asset={asset}
                      isRenaming={ctrl.renamingName === asset.name}
                      renameBusy={ctrl.renameBusy}
                      onOpenGallery={() => ctrl.openGallery(asset.name, true)}
                      onStartRename={() => {
                        ctrl.renamingName = asset.name;
                        ctrl.renameBusy = false;
                        handle.update();
                      }}
                      onCommitRename={(nextName) =>
                        void ctrl.commitRename(asset.name, nextName)
                      }
                      onCancelRename={() => {
                        ctrl.renamingName = null;
                        handle.update();
                      }}
                      onDelete={() => ctrl.deleteAsset(asset.name)}
                      onMediaRef={(el) => {
                        if (el) ctrl.cardMediaEls.set(lower, el);
                        else ctrl.cardMediaEls.delete(lower);
                      }}
                    />
                  );
                })}
              </div>
            )}
          </main>

          <TeaCmsAssetGallery
            asset={activeGalleryAsset}
            index={Math.max(0, galleryIndex)}
            total={visibleAssets.length}
            copied={ctrl.galleryCopied}
            onPrev={() => ctrl.stepGallery(-1, props.assets)}
            onNext={() => ctrl.stepGallery(1, props.assets)}
            onClose={ctrl.closeGallery}
            onCopy={(text) => {
              void navigator.clipboard?.writeText(text).then(() => {
                ctrl.galleryCopied = true;
                handle.update();
              });
            }}
            onDelete={(name) => ctrl.deleteAsset(name)}
            onMediaRef={(el) => {
              ctrl.galleryMediaEl = el;
            }}
          />
        </div>
      </StudioShell>
    );
  };
}
