import * as Y from "yjs";
import {
  Awareness,
  applyAwarenessUpdate,
  encodeAwarenessUpdate,
  removeAwarenessStates,
} from "y-protocols/awareness";
import { mountProseEditor, type ProseEditorHandle } from "@harrhy/prose";
import { effect } from "@harrhy/orbit/signal";
import {
  HUB_PROSE_COMPONENT_RENDERERS,
  liveImageGesture,
  mountAdornmentEasel,
} from "../prose-plugins.ts";
import type { SiteFeatures } from "../../shared/sites.ts";
import {
  applyImageGestureToContainer,
  buildLivePageUrl,
  clearRemotePeerOutlines,
  createSiteOrbClient,
  hoistStylesAndMorphChildren,
  pickPeerColor,
} from "./helpers.ts";
import { createEditorAssetPicker, initPageFileActions } from "./pages.ts";
import { bindSiteVibePreview, mountPreviewMug } from "./theme.ts";

const COMPONENT_DEFAULTS: Record<string, Record<string, string>> = {
  Project: {
    image: "/asset/example.webp",
    link: "https://example.com",
    name: "Project Name",
    description: "Short one-line description.",
    date: "2026",
  },
  Feed: { source: "linkblog", limit: "5" },
  FeedTree: { source: "linkblog" },
  Mug: {},
  NowPlaying: {},
  Letterbird: {},
};

export function initProseWorkspace(): void {
  const editorRoot = document.getElementById("site-editor-root");
  if (!editorRoot) return;

  const siteId = editorRoot.dataset.site ?? "jack";
  const features: SiteFeatures = (() => {
    try {
      return JSON.parse(editorRoot.dataset.features ?? "{}") as SiteFeatures;
    } catch {
      return {
        adornments: false,
        riso: false,
        sidebarNav: false,
        obsidianSync: false,
      };
    }
  })();
  let currentRkey = editorRoot.dataset.rkey ?? "";
  const publicOrigin = editorRoot.dataset.publicOrigin ?? "";
  const livePageUrl = (routePath: string) =>
    buildLivePageUrl(publicOrigin, routePath);

  const pathInput = document.getElementById("page-path") as HTMLInputElement;
  const titleInput = document.getElementById("page-title") as HTMLInputElement;
  const subtitleInput = document.getElementById(
    "page-subtitle",
  ) as HTMLInputElement;
  const visibilitySelect = document.getElementById(
    "page-visibility",
  ) as HTMLSelectElement | null;
  const fallbackTextarea = document.getElementById(
    "page-content",
  ) as HTMLTextAreaElement;
  const proseHost = document.getElementById("prose-editor-host");
  const saveBtn = document.getElementById("page-save-btn") as HTMLButtonElement;
  const statusEl = document.getElementById("page-save-status")!;
  const liveLink = document.getElementById(
    "page-live-link",
  ) as HTMLAnchorElement | null;
  const previewEl = document.getElementById("page-preview-body");
  const presenceEl = document.getElementById("cms-presence");

  let dirty = false;
  let previewTimer = 0;
  let proseEditor: ProseEditorHandle | null = null;
  let proseMounted = false;

  function getContent(): string {
    if (proseEditor) return proseEditor.getMarkdown();
    return fallbackTextarea.value;
  }

  // Multiplayer Orbit Orb connection (Cap'n Web views + ~30Hz gesture sync + Yjs CRDT)
  const peerId = crypto.randomUUID();
  const peerColor = pickPeerColor(peerId);
  const userHandle = editorRoot.dataset.userHandle ?? "peer";
  const shortUserHandle = userHandle.split(".")[0] || userHandle;
  const yjsRouteId = pathInput.value.trim() || "home";
  const orbit = createSiteOrbClient(siteId, peerId);
  const ydoc = new Y.Doc();
  const yFragment = ydoc.getXmlFragment("prosemirror");
  const yMeta = ydoc.getMap<string>("meta");
  const awareness = new Awareness(ydoc);
  awareness.setLocalStateField("user", {
    name: shortUserHandle,
    color: peerColor,
  });
  let seenInitialPagesView = false;

  const { openAssetPicker } = createEditorAssetPicker(
    orbit,
    () => proseEditor,
  );

  yMeta.observe((_event, tr) => {
    if (tr.origin === "local") return;
    const nextTitle = yMeta.get("title");
    const nextSubtitle = yMeta.get("subtitle");
    let changed = false;
    if (typeof nextTitle === "string" && titleInput.value !== nextTitle) {
      titleInput.value = nextTitle;
      changed = true;
    }
    if (
      typeof nextSubtitle === "string" &&
      subtitleInput.value !== nextSubtitle
    ) {
      subtitleInput.value = nextSubtitle;
      changed = true;
    }
    if (changed) updatePreview();
  });

  ydoc.on("update", (update: Uint8Array, origin: unknown) => {
    if (origin === "remote") {
      updatePreview();
      return;
    }
    orbit.sendBinary(`yjs:update:${yjsRouteId}`, update);
  });

  awareness.on(
    "update",
    (
      changes: { added: number[]; updated: number[]; removed: number[] },
      origin: unknown,
    ) => {
      if (origin === "remote") return;
      const changed = [
        ...changes.added,
        ...changes.updated,
        ...changes.removed,
      ];
      if (changed.length === 0) return;
      orbit.sendBinary(
        `yjs:aw:${yjsRouteId}`,
        encodeAwarenessUpdate(awareness, changed),
      );
    },
  );

  function ensureProseMounted(seedFromLocal: boolean) {
    if (proseMounted) return;
    proseMounted = true;
    if (seedFromLocal && !yMeta.has("title")) {
      ydoc.transact(() => {
        yMeta.set("title", titleInput.value);
        yMeta.set("subtitle", subtitleInput.value);
      }, "local");
    } else if (yMeta.has("title")) {
      const syncedTitle = yMeta.get("title");
      const syncedSubtitle = yMeta.get("subtitle");
      if (typeof syncedTitle === "string") titleInput.value = syncedTitle;
      if (typeof syncedSubtitle === "string")
        subtitleInput.value = syncedSubtitle;
    }
    if (proseHost) {
      proseEditor = mountProseEditor({
        parent: proseHost,
        initialMarkdown: fallbackTextarea.value,
        siteId,
        showYamlToggle: features.obsidianSync,
        componentRenderers: HUB_PROSE_COMPONENT_RENDERERS,
        collaboration: { fragment: yFragment, awareness },
        onPickAsset: (cb) => openAssetPicker(cb),
        onChange: () => markDirty(),
        onSave: () => {
          void savePage();
        },
      });
      if (features.adornments || features.riso) {
        mountAdornmentEasel();
      }
    }
    if (seedFromLocal && orbit.connected.peek()) {
      orbit.sendBinary(`yjs:update:${yjsRouteId}`, Y.encodeStateAsUpdate(ydoc));
    }
  }

  bindSiteVibePreview(previewEl, orbit);

  orbit.onBinary((channel, payload) => {
    if (channel === `yjs:sync:${yjsRouteId}`) {
      const hasRemoteState = payload.length > 0;
      if (hasRemoteState) {
        Y.applyUpdate(ydoc, payload, "remote");
      }
      ensureProseMounted(!hasRemoteState);
      orbit.sendBinary(
        `yjs:aw:${yjsRouteId}`,
        encodeAwarenessUpdate(awareness, [ydoc.clientID]),
      );
      if (hasRemoteState) updatePreview();
      return;
    }
    if (channel === `yjs:update:${yjsRouteId}`) {
      Y.applyUpdate(ydoc, payload, "remote");
      return;
    }
    if (channel === `yjs:aw:${yjsRouteId}`) {
      applyAwarenessUpdate(awareness, payload, "remote");
    }
  });

  // Fallback mount if WebSocket is slow/offline so the editor never blocks
  window.setTimeout(() => ensureProseMounted(true), 450);

  effect(() => {
    if (!orbit.connected.get()) return;
    orbit.sendEphemeral({
      routeId: pathInput.value.trim(),
      color: peerColor,
      gesture: liveImageGesture.peek(),
    });
    orbit.sendBinary(`yjs:join:${yjsRouteId}`, new Uint8Array(0));
  });

  effect(() => {
    const gesture = liveImageGesture.get();
    if (gesture) {
      applyImageGestureToContainer(previewEl, ".riso-frame", gesture);
    }
    if (orbit.connected.peek()) {
      orbit.sendEphemeral({
        routeId: pathInput.value.trim(),
        color: peerColor,
        gesture,
      });
    }
  });

  effect(() => {
    const peersMap = orbit.ephemeral.get();
    const myRoute = pathInput.value.trim();
    const entries = Object.entries(peersMap).filter(([id]) => id !== peerId);

    if (presenceEl) {
      presenceEl.dataset.peers = String(entries.length);
      presenceEl.replaceChildren(
        ...entries.map(([, entry]) => {
          const pill = document.createElement("span");
          pill.className = "cms-peer-pill";
          const shortHandle = entry.label.split(".")[0] || entry.label;
          const onSamePage = entry.payload.routeId === myRoute;
          pill.title = onSamePage
            ? `${entry.label} is editing this page`
            : `${entry.label} is on /${entry.payload.routeId}`;
          const dot = document.createElement("span");
          dot.className = "cms-peer-dot";
          dot.style.background = entry.payload.color || "#2f6fed";
          const label = document.createElement("span");
          label.textContent = onSamePage
            ? shortHandle
            : `${shortHandle} · /${entry.payload.routeId}`;
          pill.appendChild(dot);
          pill.appendChild(label);
          return pill;
        }),
      );
    }

    clearRemotePeerOutlines(proseHost);
    clearRemotePeerOutlines(previewEl);

    for (const [, entry] of entries) {
      if (entry.payload.routeId !== myRoute) continue;
      if (entry.payload.gesture) {
        applyImageGestureToContainer(
          proseHost,
          ".riso-canvas-stage",
          entry.payload.gesture,
          entry.payload.color,
        );
        applyImageGestureToContainer(
          previewEl,
          ".riso-frame",
          entry.payload.gesture,
          entry.payload.color,
        );
      }
    }
  });

  const pagesViewSig = orbit.view("pages");
  effect(() => {
    const pages = pagesViewSig.get();
    if (!pages) return;
    if (!seenInitialPagesView) {
      seenInitialPagesView = true;
      return;
    }
    const myRoute = pathInput.value.trim();
    const match = pages.find(
      (p) => (currentRkey && p.rkey === currentRkey) || p.path === myRoute,
    );
    if (!match) return;
    if (!currentRkey && match.rkey) {
      currentRkey = match.rkey;
    }
    statusEl.textContent = "Published";
    dirty = false;
  });

  window.addEventListener("pagehide", () => {
    removeAwarenessStates(awareness, [ydoc.clientID], "local");
    orbit.close();
  });

  function updatePreview() {
    if (!previewEl) return;
    window.clearTimeout(previewTimer);
    previewTimer = window.setTimeout(() => {
      void fetch("/api/site/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          site: siteId,
          path: pathInput.value.trim(),
          title: titleInput.value.trim(),
          subtitle: subtitleInput.value.trim(),
          content: getContent(),
          visibility:
            visibilitySelect?.value === "private" ? "private" : "public",
        }),
      })
        .then((r) =>
          r.ok ? r.text() : Promise.reject(new Error("Preview failed")),
        )
        .then((html) => {
          const prevMenuOpen =
            previewEl.querySelector<HTMLDetailsElement>(
              "details.site-menu",
            )?.open;
          // Move any <style> tags returned by preview SSR into <head> (deduped)
          // so previewEl's child structure matches initial SSR 1-to-1 for in-place morphing.
          hoistStylesAndMorphChildren(previewEl, html);
          if (typeof prevMenuOpen === "boolean") {
            const menu =
              previewEl.querySelector<HTMLDetailsElement>("details.site-menu");
            if (menu) menu.open = prevMenuOpen;
          }
          mountPreviewMug(previewEl);
          liveImageGesture.set(null);
        })
        .catch(() => {
          // Keep last good preview
        });
    }, 200);
  }

  function markDirty() {
    dirty = true;
    statusEl.textContent = "Unsaved";
    updatePreview();
  }

  async function savePage() {
    saveBtn.disabled = true;
    statusEl.textContent = "Publishing…";
    try {
      const saved = await orbit.call("savePage", {
        rkey: currentRkey || undefined,
        path: pathInput.value.trim(),
        title: titleInput.value.trim(),
        subtitle: subtitleInput.value.trim(),
        content: getContent(),
        visibility:
          visibilitySelect?.value === "private" ? "private" : "public",
      });
      currentRkey = saved.rkey;
      editorRoot!.dataset.rkey = saved.rkey;
      dirty = false;
      statusEl.textContent = saved.atprotoWarning
        ? `Published (${saved.atprotoWarning})`
        : "Published";
      if (liveLink && saved.path) {
        liveLink.href = livePageUrl(saved.path);
      }
    } catch (err) {
      statusEl.textContent = err instanceof Error ? err.message : "Save failed";
    } finally {
      saveBtn.disabled = false;
    }
  }

  // Hide fallback textarea; @harrhy/prose mounts once Yjs sync handshake arrives (with 450ms fallback)
  fallbackTextarea.hidden = true;
  if (previewEl) mountPreviewMug(previewEl);

  pathInput.addEventListener("input", markDirty);
  titleInput.addEventListener("input", () => {
    ydoc.transact(() => {
      yMeta.set("title", titleInput.value);
    }, "local");
    markDirty();
  });
  subtitleInput.addEventListener("input", () => {
    ydoc.transact(() => {
      yMeta.set("subtitle", subtitleInput.value);
    }, "local");
    markDirty();
  });
  visibilitySelect?.addEventListener("change", markDirty);
  saveBtn.addEventListener("click", () => {
    void savePage();
  });

  window.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      void savePage();
    }
  });

  window.addEventListener("beforeunload", (e) => {
    if (dirty) e.preventDefault();
  });

  // Prose toolbar buttons
  for (const btn of document.querySelectorAll<HTMLButtonElement>(
    "[data-fmt]",
  )) {
    btn.addEventListener("click", () => {
      if (!proseEditor) return;
      switch (btn.dataset.fmt) {
        case "bold":
          proseEditor.toggleBold();
          break;
        case "italic":
          proseEditor.toggleItalic();
          break;
        case "heading":
          proseEditor.toggleHeading(2);
          break;
        case "code":
          proseEditor.toggleCode();
          break;
        case "link": {
          const url = window.prompt("Link URL", "https://");
          if (url) proseEditor.insertLink(url);
          break;
        }
        case "wikilink": {
          const target = window.prompt(
            "Note path (e.g. Garden/About)",
            "Garden/",
          );
          if (target) proseEditor.insertWikilink(target);
          break;
        }
        case "clear-style":
          proseEditor.clearTextStyle();
          break;
      }
    });
  }

  // Quirky inline text style controls (color, size, font)
  const styleColorInput = document.getElementById(
    "prose-style-color",
  ) as HTMLInputElement | null;
  styleColorInput?.addEventListener("change", () => {
    proseEditor?.setTextStyle({ color: styleColorInput.value });
  });
  const styleSizeSelect = document.getElementById(
    "prose-style-size",
  ) as HTMLSelectElement | null;
  styleSizeSelect?.addEventListener("change", () => {
    if (styleSizeSelect.value) {
      proseEditor?.setTextStyle({ fontSize: styleSizeSelect.value });
      styleSizeSelect.value = "";
    }
  });
  const styleFontSelect = document.getElementById(
    "prose-style-font",
  ) as HTMLSelectElement | null;
  styleFontSelect?.addEventListener("change", () => {
    if (styleFontSelect.value) {
      proseEditor?.setTextStyle({ fontFamily: styleFontSelect.value });
      styleFontSelect.value = "";
    }
  });

  // Component insert dropdown
  const compSelect = document.getElementById(
    "component-insert-select",
  ) as HTMLSelectElement | null;
  compSelect?.addEventListener("change", () => {
    const name = compSelect.value;
    if (name && proseEditor) {
      const opt = compSelect.selectedOptions[0];
      let defaults: Record<string, string> = COMPONENT_DEFAULTS[name] ?? {};
      if (opt?.dataset.defaultProps) {
        try {
          defaults = JSON.parse(opt.dataset.defaultProps) as Record<
            string,
            string
          >;
        } catch {
          // Keep fallback
        }
      }
      proseEditor.insertComponent(name, defaults);
    }
    compSelect.value = "";
  });

  initPageFileActions({
    siteId,
    orbit,
    pathInput,
    statusEl,
    getCurrentRkey: () => currentRkey,
    clearDirty: () => {
      dirty = false;
    },
    livePageUrl,
  });
}
