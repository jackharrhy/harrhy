import { recallStorage } from "@harrhy/orbit/remix";
import { parseSiteThemeTokens, type SiteThemeTokens } from "@harrhy/ui/theme";
import type { ProseFormatCommand } from "../../views/teacms/page-settings.tsx";
import type { SiteVibeViewport } from "../../views/teacms/vibe-panel.tsx";
import { liveImageGesture } from "../prose-plugins.ts";
import { updateSiteThemeToken } from "../site-vibe-inspector.ts";
import {
  buildLivePageUrl,
  hoistStylesAndMorphChildren,
  isMobileViewport,
  type SiteOrbClient,
} from "./helpers.ts";
import type { PeerPresenceItem } from "./presence-pills.tsx";
import {
  startProseCollaboration,
  type ProseCollabHandle,
} from "./prose-collab.ts";
import type { TeaCmsEditorBootProps } from "./prose.tsx";
import type { TreeContextTarget } from "./sidebar-trees.tsx";
import type { EditorViewMode } from "./theme.tsx";

export class ProseEditorController {
  routeId: string;
  title: string;
  subtitle: string;
  visibility: "public" | "private";
  currentRkey: string;
  liveUrl: string;
  dirty = false;
  saving = false;
  saveStatus: string;

  viewMode: EditorViewMode = "split";
  vibeTokens: SiteThemeTokens;
  vibeOpen = false;
  vibeStatus = "";
  vibeViewport: SiteVibeViewport = "desktop";
  peers: PeerPresenceItem[] = [];

  assetPickerOpen = false;
  activeAssetCallback: ((url: string, name: string) => void) | null = null;
  contextTarget: TreeContextTarget | null = null;
  moveTarget: { rkey: string; routeId: string } | null = null;
  deleteTarget: { rkey: string; routeId: string } | null = null;
  newFilePrefill: { seq: number; value: string } | null = null;
  private prefillSeq = 0;

  proseHostEl: HTMLElement | null = null;
  previewBodyEl: HTMLElement | null = null;
  collab: ProseCollabHandle | null = null;
  private previewTimer = 0;
  private vibeSaveTimer = 0;

  constructor(
    private readonly props: TeaCmsEditorBootProps & {
      onMountPreview?: (previewEl: HTMLElement) => void;
    },
    private readonly signal: AbortSignal,
    private readonly requestUpdate: () => void,
  ) {
    this.routeId = props.routeId;
    this.title = props.initialTitle;
    this.subtitle = props.initialSubtitle;
    this.visibility = props.initialVisibility;
    this.currentRkey = props.initialRkey;
    this.liveUrl = props.liveUrl;
    this.saveStatus = props.hasExistingNote ? "Live" : "New";
    this.vibeTokens = parseSiteThemeTokens(props.themeTokens);
  }

  livePageUrl = (path: string): string =>
    buildLivePageUrl(this.props.publicOrigin, path);

  getOrbit = (): SiteOrbClient | null => this.collab?.orbit ?? null;

  getContent(): string {
    return this.collab?.getEditor()?.getMarkdown() ?? this.props.initialContent;
  }

  updatePreview = (): void => {
    if (!this.previewBodyEl) return;
    window.clearTimeout(this.previewTimer);
    this.previewTimer = window.setTimeout(() => {
      void fetch("/api/site/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          site: this.props.site.id,
          path: this.routeId.trim(),
          title: this.title.trim(),
          subtitle: this.subtitle.trim(),
          content: this.getContent(),
          visibility: this.visibility,
        }),
      })
        .then((r) =>
          r.ok ? r.text() : Promise.reject(new Error("Preview failed")),
        )
        .then((html) => {
          if (!this.previewBodyEl || this.signal.aborted) return;
          const prevOpen =
            this.previewBodyEl.querySelector<HTMLDetailsElement>(
              "details.site-menu",
            )?.open;
          hoistStylesAndMorphChildren(this.previewBodyEl, html);
          if (typeof prevOpen === "boolean") {
            const menu =
              this.previewBodyEl.querySelector<HTMLDetailsElement>(
                "details.site-menu",
              );
            if (menu) menu.open = prevOpen;
          }
          this.props.onMountPreview?.(this.previewBodyEl);
          liveImageGesture.set(null);
        })
        .catch(() => {});
    }, 200);
  };

  markDirty = (): void => {
    this.dirty = true;
    this.saveStatus = "Unsaved";
    this.requestUpdate();
    this.updatePreview();
  };

  savePage = async (): Promise<void> => {
    if (!this.collab || this.saving) return;
    this.saving = true;
    this.saveStatus = "Publishing…";
    this.requestUpdate();
    try {
      const saved = await this.collab.orbit.call("savePage", {
        rkey: this.currentRkey || undefined,
        path: this.routeId.trim(),
        title: this.title.trim(),
        subtitle: this.subtitle.trim(),
        content: this.getContent(),
        visibility: this.visibility,
      });
      this.currentRkey = saved.rkey;
      this.dirty = false;
      this.saveStatus = saved.atprotoWarning
        ? `Published (${saved.atprotoWarning})`
        : "Published";
      if (saved.path) this.liveUrl = this.livePageUrl(saved.path);
    } catch (err) {
      this.saveStatus = err instanceof Error ? err.message : "Save failed";
    } finally {
      this.saving = false;
      this.requestUpdate();
    }
  };

  updateVibeToken = (key: keyof SiteThemeTokens, val: string): void => {
    this.vibeTokens = updateSiteThemeToken(this.vibeTokens, key, val);
    this.scheduleVibeSave();
  };

  resetVibeTokens = (): void => {
    this.vibeTokens = {};
    this.scheduleVibeSave();
  };

  private scheduleVibeSave(): void {
    if (!this.collab) return;
    const activeOrbit = this.collab.orbit;
    window.clearTimeout(this.vibeSaveTimer);
    this.vibeStatus = "Saving…";
    this.requestUpdate();
    this.vibeSaveTimer = window.setTimeout(() => {
      void activeOrbit
        .call("setSetting", {
          key: "theme_tokens",
          value: JSON.stringify(this.vibeTokens),
        })
        .then(() => {
          this.vibeStatus = "Saved";
          this.requestUpdate();
        })
        .catch(() => {
          this.vibeStatus = "Save failed";
          this.requestUpdate();
        });
    }, 200);
  }

  runFormatCommand = (cmd: ProseFormatCommand): void => {
    const ed = this.collab?.getEditor();
    if (!ed) return;
    if (cmd === "bold") ed.toggleBold();
    else if (cmd === "italic") ed.toggleItalic();
    else if (cmd === "heading") ed.toggleHeading(2);
    else if (cmd === "code") ed.toggleCode();
    else if (cmd === "clear-style") ed.clearTextStyle();
    else if (cmd === "link") {
      const url = window.prompt("Link URL", "https://");
      if (url) ed.insertLink(url);
    } else if (cmd === "wikilink") {
      const target = window.prompt("Note path (e.g. Garden/About)", "Garden/");
      if (target) ed.insertWikilink(target);
    }
  };

  triggerNewInFolder = (folderPath: string): void => {
    this.prefillSeq += 1;
    this.newFilePrefill = {
      seq: this.prefillSeq,
      value: folderPath ? `${folderPath}/` : "",
    };
    this.requestUpdate();
  };

  start(): void {
    const savedView = recallStorage<string | null>("teacms:view", null, {
      storage: "session",
    });
    if (
      savedView === "edit" ||
      savedView === "split" ||
      savedView === "preview"
    ) {
      this.viewMode = savedView;
    } else if (isMobileViewport()) {
      this.viewMode = "edit";
    }
    if (isMobileViewport() && this.viewMode === "split") this.viewMode = "edit";
    this.requestUpdate();

    const activeCollab = startProseCollaboration({
      siteId: this.props.site.id,
      features: this.props.site.features,
      userHandle: this.props.sidebar.userHandle,
      initialContent: this.props.initialContent,
      signal: this.signal,
      getProseHostEl: () => this.proseHostEl,
      getPreviewBodyEl: () => this.previewBodyEl,
      getRouteId: () => this.routeId,
      getTitle: () => this.title,
      getSubtitle: () => this.subtitle,
      getCurrentRkey: () => this.currentRkey,
      getVibeTokens: () => this.vibeTokens,
      onSyncMeta: (next) => {
        let changed = false;
        if (typeof next.title === "string" && next.title !== this.title) {
          this.title = next.title;
          changed = true;
        }
        if (
          typeof next.subtitle === "string" &&
          next.subtitle !== this.subtitle
        ) {
          this.subtitle = next.subtitle;
          changed = true;
        }
        if (changed) {
          this.requestUpdate();
          this.updatePreview();
        }
      },
      onRemoteUpdatePreview: this.updatePreview,
      onProseChange: this.markDirty,
      onSaveShortcut: () => void this.savePage(),
      onPickAsset: (cb) => {
        this.activeAssetCallback = cb ?? null;
        this.assetPickerOpen = true;
        this.requestUpdate();
      },
      onPeersChange: (nextPeers) => {
        this.peers = nextPeers;
        this.requestUpdate();
      },
      onRemoteThemeTokens: (tokens) => {
        this.vibeTokens = tokens;
        this.requestUpdate();
      },
      onRemotePublished: (rkey) => {
        if (!this.currentRkey && rkey) this.currentRkey = rkey;
        this.saveStatus = "Published";
        this.dirty = false;
        this.requestUpdate();
      },
    });
    this.collab = activeCollab;

    window.addEventListener(
      "keydown",
      (e) => {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
          e.preventDefault();
          void this.savePage();
        }
      },
      { signal: this.signal },
    );
    window.addEventListener(
      "beforeunload",
      (e) => {
        if (this.dirty) e.preventDefault();
      },
      { signal: this.signal },
    );

    const cleanup = () => {
      window.clearTimeout(this.previewTimer);
      window.clearTimeout(this.vibeSaveTimer);
      activeCollab.dispose();
    };
    this.signal.addEventListener("abort", cleanup, { once: true });
  }
}
