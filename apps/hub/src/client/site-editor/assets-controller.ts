import { formatBytes } from "../../shared/sites.ts";
import type { AssetCardItem } from "../../views/teacms/asset-gallery.tsx";
import type { AssetUsageFilter } from "./asset-storage.tsx";
import type { TeaCmsAssetsBootProps } from "./assets.tsx";
import {
  ASSET_HERO_VT_NAME,
  createSiteOrbClient,
  supportsAssetViewTransition,
  type SiteOrbClient,
} from "./helpers.ts";

export class AssetsWorkspaceController {
  activeFolder = "";
  activeExact = "";
  filterQuery = "";
  usageFilter: AssetUsageFilter = "all";
  statusText: string;

  renamingName: string | null = null;
  renameBusy = false;

  galleryAssetName: string | null = null;
  galleryCopied = false;
  orbit: SiteOrbClient | null = null;

  readonly cardMediaEls = new Map<string, HTMLElement>();
  galleryMediaEl: HTMLElement | null = null;

  constructor(
    private readonly props: TeaCmsAssetsBootProps,
    private readonly signal: AbortSignal,
    private readonly requestUpdate: () => Promise<AbortSignal>,
  ) {
    this.statusText = `${props.assetCount} files · ${formatBytes(props.totalBytes)}`;
  }

  private clearVtNames = (): void => {
    for (const el of this.cardMediaEls.values())
      el.style.viewTransitionName = "";
    if (this.galleryMediaEl) this.galleryMediaEl.style.viewTransitionName = "";
  };

  getVisibleAssets(assets: readonly AssetCardItem[]): AssetCardItem[] {
    const q = this.filterQuery.trim().toLowerCase();
    const folderPrefix = this.activeFolder
      ? `${this.activeFolder.toLowerCase()}/`
      : "";
    return assets.filter((asset) => {
      const lower = asset.name.toLowerCase();
      const isOrphan = asset.usedBy.length === 0;
      const matchesExact = !this.activeExact || lower === this.activeExact;
      const matchesFolder = !folderPrefix || lower.startsWith(folderPrefix);
      const matchesQuery = !q || lower.includes(q);
      const matchesUsage =
        this.usageFilter === "all" ||
        (this.usageFilter === "orphan" && isOrphan) ||
        (this.usageFilter === "used" && !isOrphan);
      return matchesExact && matchesFolder && matchesQuery && matchesUsage;
    });
  }

  openGallery(assetName: string, morphFromCard = true): void {
    const lower = assetName.toLowerCase();
    this.galleryCopied = false;
    if (!supportsAssetViewTransition()) {
      this.galleryAssetName = assetName;
      void this.requestUpdate();
      return;
    }
    this.clearVtNames();
    if (morphFromCard && !this.galleryAssetName) {
      const cardEl = this.cardMediaEls.get(lower);
      if (cardEl) cardEl.style.viewTransitionName = ASSET_HERO_VT_NAME;
    }
    const transition = document.startViewTransition(async () => {
      this.clearVtNames();
      this.galleryAssetName = assetName;
      await this.requestUpdate();
      if (this.galleryMediaEl) {
        this.galleryMediaEl.style.viewTransitionName = ASSET_HERO_VT_NAME;
      }
    });
    void transition.finished.finally(this.clearVtNames);
  }

  closeGallery = (): void => {
    if (!this.galleryAssetName) return;
    const closingLower = this.galleryAssetName.toLowerCase();
    if (!supportsAssetViewTransition()) {
      this.galleryAssetName = null;
      void this.requestUpdate();
      return;
    }
    this.clearVtNames();
    if (this.galleryMediaEl) {
      this.galleryMediaEl.style.viewTransitionName = ASSET_HERO_VT_NAME;
    }
    const transition = document.startViewTransition(async () => {
      this.clearVtNames();
      this.galleryAssetName = null;
      await this.requestUpdate();
      const cardEl = this.cardMediaEls.get(closingLower);
      if (cardEl) cardEl.style.viewTransitionName = ASSET_HERO_VT_NAME;
    });
    void transition.finished.finally(this.clearVtNames);
  };

  stepGallery(delta: number, assets: readonly AssetCardItem[]): void {
    if (!this.galleryAssetName) return;
    const visible = this.getVisibleAssets(assets);
    if (visible.length === 0) return;
    const idx = visible.findIndex(
      (a) => a.name.toLowerCase() === this.galleryAssetName!.toLowerCase(),
    );
    const nextIdx =
      ((idx < 0 ? 0 : idx) + delta + visible.length) % visible.length;
    const next = visible[nextIdx];
    if (next) this.openGallery(next.name, false);
  }

  async uploadFiles(files: FileList | File[]): Promise<void> {
    const arr = Array.from(files);
    if (arr.length === 0) return;
    this.statusText = `Uploading ${arr.length} file(s)…`;
    void this.requestUpdate();
    for (const file of arr) {
      const form = new FormData();
      form.append("file", file);
      if (this.activeFolder) form.append("folder", this.activeFolder);
      const res = await fetch(
        `/api/site/assets/upload?site=${encodeURIComponent(this.props.site.id)}`,
        { method: "POST", body: form },
      );
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        window.alert(err.error ?? `Upload failed (${res.status})`);
        this.statusText = "Upload failed";
        void this.requestUpdate();
        return;
      }
    }
    location.reload();
  }

  async commitRename(fromName: string, nextName: string): Promise<void> {
    if (this.renameBusy || this.renamingName !== fromName) return;
    const toName = nextName.trim();
    if (!toName || toName === fromName || !this.orbit) {
      this.renamingName = null;
      void this.requestUpdate();
      return;
    }
    this.renameBusy = true;
    void this.requestUpdate();
    try {
      const res = await this.orbit.call("renameAsset", { fromName, toName });
      if (res.ok) {
        location.reload();
        return;
      }
    } catch (err) {
      this.statusText = err instanceof Error ? err.message : "Rename failed";
    }
    this.renameBusy = false;
    this.renamingName = null;
    void this.requestUpdate();
  }

  deleteAsset(name: string): void {
    if (!this.orbit) return;
    void this.orbit
      .call("deleteAsset", { name })
      .then((res) => {
        if (res.ok) location.reload();
      })
      .catch((err: unknown) => {
        this.statusText = err instanceof Error ? err.message : "Delete failed";
        void this.requestUpdate();
      });
  }

  updateQuotaMb = (mb: number): void => {
    if (!this.orbit) return;
    void this.orbit
      .call("setSetting", {
        key: "quota_bytes",
        value: String(Math.round(mb * 1024 * 1024)),
      })
      .then(() => location.reload())
      .catch((err: unknown) => {
        this.statusText =
          err instanceof Error ? err.message : "Quota update failed";
        void this.requestUpdate();
      });
  };

  start(getAssets: () => readonly AssetCardItem[]): void {
    this.orbit = createSiteOrbClient(this.props.site.id, undefined, {
      signal: this.signal,
    });

    document.addEventListener(
      "keydown",
      (e) => {
        if (!this.galleryAssetName) return;
        if (e.key === "Escape") this.closeGallery();
        else if (e.key === "ArrowLeft") this.stepGallery(-1, getAssets());
        else if (e.key === "ArrowRight") this.stepGallery(1, getAssets());
      },
      { signal: this.signal },
    );
  }
}
