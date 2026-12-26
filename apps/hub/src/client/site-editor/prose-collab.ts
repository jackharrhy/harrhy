import { effect } from "@harrhy/orbit/signal";
import { mountProseEditor, type ProseEditorHandle } from "@harrhy/prose";
import { parseSiteThemeTokens, type SiteThemeTokens } from "@harrhy/ui/theme";
import {
  Awareness,
  applyAwarenessUpdate,
  encodeAwarenessUpdate,
  removeAwarenessStates,
} from "y-protocols/awareness";
import * as Y from "yjs";
import type { SiteFeatures } from "../../shared/sites.ts";
import {
  HUB_PROSE_COMPONENT_RENDERERS,
  liveImageGesture,
  mountAdornmentEasel,
} from "../prose-plugins.ts";
import {
  applyImageGestureToContainer,
  clearRemotePeerOutlines,
  createSiteOrbClient,
  pickPeerColor,
  type SiteOrbClient,
} from "./helpers.ts";
import type { PeerPresenceItem } from "./presence-pills.tsx";

export interface ProseCollabHandle {
  orbit: SiteOrbClient;
  getEditor: () => ProseEditorHandle | null;
  setMetaField: (field: "title" | "subtitle", value: string) => void;
  dispose: () => void;
}

export function startProseCollaboration(opts: {
  siteId: string;
  features: SiteFeatures;
  userHandle: string;
  initialContent: string;
  signal: AbortSignal;
  getProseHostEl: () => HTMLElement | null;
  getPreviewBodyEl: () => HTMLElement | null;
  getRouteId: () => string;
  getTitle: () => string;
  getSubtitle: () => string;
  getCurrentRkey: () => string;
  getVibeTokens: () => SiteThemeTokens;
  onSyncMeta: (next: { title?: string; subtitle?: string }) => void;
  onRemoteUpdatePreview: () => void;
  onProseChange: () => void;
  onSaveShortcut: () => void;
  onPickAsset: (cb?: (url: string, name: string) => void) => void;
  onPeersChange: (peers: PeerPresenceItem[]) => void;
  onRemoteThemeTokens: (tokens: SiteThemeTokens) => void;
  onRemotePublished: (rkey?: string) => void;
}): ProseCollabHandle {
  const peerId = crypto.randomUUID();
  const peerColor = pickPeerColor(peerId);
  const shortUser = opts.userHandle.split(".")[0] || opts.userHandle || "peer";
  const yjsRouteId = opts.getRouteId().trim() || "home";

  const collabAbort = new AbortController();
  const { signal } = collabAbort;
  const orbit = createSiteOrbClient(opts.siteId, peerId, { signal });
  const ydoc = new Y.Doc();
  const yFragment = ydoc.getXmlFragment("prosemirror");
  const yMeta = ydoc.getMap<string>("meta");
  const awareness = new Awareness(ydoc);
  awareness.setLocalStateField("user", { name: shortUser, color: peerColor });

  let proseEditor: ProseEditorHandle | null = null;
  let proseMounted = false;
  let seenInitialPagesView = false;

  const ensureProseMounted = (seedFromLocal: boolean) => {
    if (proseMounted || opts.signal.aborted) return;
    proseMounted = true;
    if (seedFromLocal && !yMeta.has("title")) {
      ydoc.transact(() => {
        yMeta.set("title", opts.getTitle());
        yMeta.set("subtitle", opts.getSubtitle());
      }, "local");
    } else if (yMeta.has("title")) {
      opts.onSyncMeta({
        title: yMeta.get("title"),
        subtitle: yMeta.get("subtitle"),
      });
    }
    const hostEl = opts.getProseHostEl();
    if (hostEl) {
      proseEditor = mountProseEditor({
        parent: hostEl,
        initialMarkdown: opts.initialContent,
        siteId: opts.siteId,
        showYamlToggle: opts.features.obsidianSync,
        componentRenderers: HUB_PROSE_COMPONENT_RENDERERS,
        collaboration: { fragment: yFragment, awareness },
        onPickAsset: (cb) => opts.onPickAsset(cb),
        onChange: () => opts.onProseChange(),
        onSave: () => opts.onSaveShortcut(),
      });
      if (opts.features.adornments || opts.features.riso) {
        mountAdornmentEasel();
      }
    }
    if (seedFromLocal && orbit.connected.peek()) {
      orbit.sendBinary(`yjs:update:${yjsRouteId}`, Y.encodeStateAsUpdate(ydoc));
    }
  };

  yMeta.observe((_event, tr) => {
    if (tr.origin === "local") return;
    opts.onSyncMeta({
      title: yMeta.get("title"),
      subtitle: yMeta.get("subtitle"),
    });
  });

  ydoc.on("update", (update: Uint8Array, origin: unknown) => {
    if (origin === "remote") {
      opts.onRemoteUpdatePreview();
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
      if (changed.length > 0) {
        orbit.sendBinary(
          `yjs:aw:${yjsRouteId}`,
          encodeAwarenessUpdate(awareness, changed),
        );
      }
    },
  );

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
      if (hasRemoteState) opts.onRemoteUpdatePreview();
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

  const fallbackTimer = window.setTimeout(() => ensureProseMounted(true), 450);

  orbit.view("settings").subscribe(
    (nextSettings) => {
      if (!nextSettings || !("theme_tokens" in nextSettings)) return;
      const incoming = parseSiteThemeTokens(nextSettings.theme_tokens);
      if (JSON.stringify(incoming) === JSON.stringify(opts.getVibeTokens())) {
        return;
      }
      opts.onRemoteThemeTokens(incoming);
    },
    { signal },
  );

  effect(
    () => {
      if (!orbit.connected.get()) return;
      orbit.sendEphemeral({
        routeId: opts.getRouteId().trim(),
        color: peerColor,
        gesture: liveImageGesture.peek(),
      });
      orbit.sendBinary(`yjs:join:${yjsRouteId}`, new Uint8Array(0));
    },
    { signal },
  );

  effect(
    () => {
      const gesture = liveImageGesture.get();
      if (gesture) {
        applyImageGestureToContainer(
          opts.getPreviewBodyEl(),
          ".riso-frame",
          gesture,
        );
      }
      if (orbit.connected.peek()) {
        orbit.sendEphemeral({
          routeId: opts.getRouteId().trim(),
          color: peerColor,
          gesture,
        });
      }
    },
    { signal },
  );

  effect(
    () => {
      const peersMap = orbit.ephemeral.get();
      const myRoute = opts.getRouteId().trim();
      const entries = Object.entries(peersMap).filter(([id]) => id !== peerId);

      opts.onPeersChange(
        entries.map(([id, entry]) => {
          const shortPeer = entry.label.split(".")[0] || entry.label;
          const onSamePage = entry.payload.routeId === myRoute;
          return {
            id,
            color: entry.payload.color || "#2f6fed",
            title: onSamePage
              ? `${entry.label} is editing this page`
              : `${entry.label} is on /${entry.payload.routeId}`,
            text: onSamePage
              ? shortPeer
              : `${shortPeer} · /${entry.payload.routeId}`,
          };
        }),
      );

      const proseHost = opts.getProseHostEl();
      const previewBody = opts.getPreviewBodyEl();
      clearRemotePeerOutlines(proseHost);
      clearRemotePeerOutlines(previewBody);
      for (const [, entry] of entries) {
        if (entry.payload.routeId !== myRoute || !entry.payload.gesture) {
          continue;
        }
        applyImageGestureToContainer(
          proseHost,
          ".riso-canvas-stage",
          entry.payload.gesture,
          entry.payload.color,
        );
        applyImageGestureToContainer(
          previewBody,
          ".riso-frame",
          entry.payload.gesture,
          entry.payload.color,
        );
      }
    },
    { signal },
  );

  const pagesViewSig = orbit.view("pages");
  effect(
    () => {
      const pages = pagesViewSig.get();
      if (!pages) return;
      if (!seenInitialPagesView) {
        seenInitialPagesView = true;
        return;
      }
      const myRoute = opts.getRouteId().trim();
      const currentRkey = opts.getCurrentRkey();
      const match = pages.find(
        (p) => (currentRkey && p.rkey === currentRkey) || p.path === myRoute,
      );
      if (match) {
        opts.onRemotePublished(match.rkey);
      }
    },
    { signal },
  );

  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    window.clearTimeout(fallbackTimer);
    removeAwarenessStates(awareness, [ydoc.clientID], "local");
    collabAbort.abort();
  };
  opts.signal.addEventListener("abort", dispose, { once: true });

  return {
    orbit,
    getEditor: () => proseEditor,
    setMetaField(field, value) {
      ydoc.transact(() => yMeta.set(field, value), "local");
    },
    dispose,
  };
}
