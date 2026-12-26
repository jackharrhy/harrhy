import type { Handle } from "remix/component";
import {
  TeaCmsAssetPickerModal,
  type PickerAssetItem,
} from "./asset-picker.tsx";
import type { SiteOrbClient } from "./helpers.ts";
import {
  TeaCmsDeletePageModal,
  TeaCmsFileContextMenu,
  TeaCmsMovePageModal,
} from "./pages.tsx";
import type { TreeContextTarget } from "./sidebar-trees.tsx";

export function TeaCmsEditorOverlays(
  handle: Handle<{
    siteId: string;
    defaultRouteId: string;
    defaultLiveUrl: string;
    assetPickerOpen: boolean;
    contextTarget: TreeContextTarget | null;
    moveTarget: { rkey: string; routeId: string } | null;
    deleteTarget: { rkey: string; routeId: string } | null;
    getCurrentRkey: () => string;
    getOrbit: () => SiteOrbClient | null;
    livePageUrl: (routeId: string) => string;
    onSelectAsset: (asset: PickerAssetItem) => void;
    onCloseAssetPicker: () => void;
    onCloseContextMenu: () => void;
    onNewInFolder: (folderPath: string) => void;
    onRequestMove: (rkey: string, routeId: string) => void;
    onRequestDelete: (rkey: string, routeId: string) => void;
    onCloseMoveModal: () => void;
    onCloseDeleteModal: () => void;
    onClearDirty: () => void;
    onError: (message: string) => void;
  }>,
) {
  return () => {
    const props = handle.props;
    return (
      <>
        <TeaCmsAssetPickerModal
          open={props.assetPickerOpen}
          getOrbit={props.getOrbit}
          onSelect={props.onSelectAsset}
          onClose={props.onCloseAssetPicker}
        />

        <TeaCmsFileContextMenu
          target={props.contextTarget}
          siteId={props.siteId}
          livePageUrl={props.livePageUrl}
          onClose={props.onCloseContextMenu}
          onNewInFolder={props.onNewInFolder}
          onRequestMove={props.onRequestMove}
          onRequestDelete={props.onRequestDelete}
        />

        <TeaCmsMovePageModal
          target={props.moveTarget}
          siteId={props.siteId}
          getOrbit={props.getOrbit}
          onClearDirty={props.onClearDirty}
          onError={props.onError}
          onClose={props.onCloseMoveModal}
        />

        <TeaCmsDeletePageModal
          target={props.deleteTarget}
          defaultRouteId={props.defaultRouteId}
          defaultLiveUrl={props.defaultLiveUrl}
          siteId={props.siteId}
          getCurrentRkey={props.getCurrentRkey}
          getOrbit={props.getOrbit}
          livePageUrl={props.livePageUrl}
          onClearDirty={props.onClearDirty}
          onError={props.onError}
          onClose={props.onCloseDeleteModal}
        />
      </>
    );
  };
}
