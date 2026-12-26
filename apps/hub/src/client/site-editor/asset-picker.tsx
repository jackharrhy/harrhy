import { Dialog } from "@harrhy/ui/interactive";
import { studioIconBtnStyles } from "@harrhy/ui/studio";
import { on, type Handle } from "remix/component";
import {
  cmsAssetDialogStyles,
  cmsAssetGridStyles,
} from "../../views/teacms/dialog-styles.ts";
import {
  cmsSearchInputStyles,
  cmsSidebarToolbarStyles,
} from "../../views/teacms/styles.ts";
import type { SiteOrbClient } from "./helpers.ts";

export interface PickerAssetItem {
  name: string;
  kind: string;
  url: string;
}

export function TeaCmsAssetPickerModal(
  handle: Handle<{
    open: boolean;
    getOrbit: () => SiteOrbClient | null;
    onSelect: (asset: PickerAssetItem) => void;
    onClose: () => void;
  }>,
) {
  let query = "";
  let cachedAssets: PickerAssetItem[] | null = null;
  let loading = false;
  let loadError: string | null = null;

  async function ensureLoaded() {
    if (cachedAssets || loading) return;
    const orbit = handle.props.getOrbit();
    if (!orbit) return;
    loading = true;
    loadError = null;
    handle.update();
    try {
      const data = await orbit.call("listPickerAssets", {});
      cachedAssets = data.assets ?? [];
    } catch (err) {
      loadError = err instanceof Error ? err.message : "Failed to load assets";
    } finally {
      loading = false;
      handle.update();
    }
  }

  return () => {
    const props = handle.props;
    if (props.open) {
      handle.queueTask(() => {
        if (handle.props.open) void ensureLoaded();
      });
    }

    const q = query.trim().toLowerCase();
    const matches = (cachedAssets ?? [])
      .filter((a) => !q || a.name.toLowerCase().includes(q))
      .slice(0, 80);

    return (
      <Dialog
        id="asset-picker-dialog"
        open={props.open}
        title="Insert vault media"
        hideTitle
        initialFocus="#asset-picker-search"
        onClose={() => props.onClose()}
        mix={cmsAssetDialogStyles}
      >
        <div mix={cmsSidebarToolbarStyles}>
          <input
            id="asset-picker-search"
            type="search"
            value={query}
            placeholder="Search vault images, GIFs, and videos…"
            aria-label="Search assets"
            mix={[
              cmsSearchInputStyles,
              on("input", (e) => {
                query = e.currentTarget.value;
                handle.update();
              }),
            ]}
          />
          <button
            id="asset-picker-close"
            type="button"
            aria-label="Close"
            mix={[studioIconBtnStyles, on("click", () => props.onClose())]}
          >
            ×
          </button>
        </div>
        <div id="asset-picker-grid" mix={cmsAssetGridStyles}>
          {loading ? (
            <p style={{ gridColumn: "1 / -1", fontSize: "0.82rem" }}>
              Loading assets…
            </p>
          ) : loadError ? (
            <p
              style={{
                gridColumn: "1 / -1",
                fontSize: "0.82rem",
                color: "#b91c1c",
              }}
            >
              {loadError}
            </p>
          ) : cachedAssets && matches.length === 0 ? (
            <p
              style={{
                gridColumn: "1 / -1",
                fontSize: "0.82rem",
                color: "#6c665f",
              }}
            >
              No assets found. Upload files in Assets tab first.
            </p>
          ) : (
            matches.map((asset) => (
              <button
                key={asset.name}
                type="button"
                mix={on("click", () => {
                  props.onSelect(asset);
                  props.onClose();
                })}
              >
                {asset.kind === "video" ? (
                  <video src={asset.url} muted preload="metadata" />
                ) : (
                  <img src={asset.url} alt={asset.name} loading="lazy" />
                )}
                <span>{asset.name}</span>
              </button>
            ))
          )}
        </div>
      </Dialog>
    );
  };
}
