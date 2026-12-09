import * as Y from "yjs";
import {
  Awareness,
  applyAwarenessUpdate,
  encodeAwarenessUpdate,
  removeAwarenessStates,
} from "y-protocols/awareness";
import { mountProseEditor, type ProseEditorHandle } from "@harrhy/prose";
import { connectOrbSignals } from "@harrhy/orbit/client";
import { mountSiteVibeInspector } from "./site-vibe-inspector.ts";

const ASSET_HERO_VT_NAME = "teacms-asset-hero";

function supportsAssetViewTransition(): boolean {
  return (
    typeof document.startViewTransition === "function" &&
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function findAssetCardMediaEl(assetName: string): HTMLElement | null {
  const card = Array.from(
    document.querySelectorAll<HTMLElement>("[data-asset-card]"),
  ).find((c) => c.dataset.assetCard === assetName.toLowerCase());
  return (
    card?.querySelector<HTMLElement>(
      "[data-asset-open] img, [data-asset-open] video",
    ) ??
    card?.querySelector<HTMLElement>("[data-asset-open]") ??
    null
  );
}

function clearAllAssetHeroVtNames(): void {
  for (const el of document.querySelectorAll<HTMLElement>(
    "[data-vt-hero='true']",
  )) {
    el.style.viewTransitionName = "";
    delete el.dataset.vtHero;
  }
}

function markAssetHeroVt(el: HTMLElement | null): void {
  if (!el) return;
  el.style.viewTransitionName = ASSET_HERO_VT_NAME;
  el.dataset.vtHero = "true";
}
import { effect } from "@harrhy/orbit/signal";
import type { SiteOrbMethods, SiteOrbViews } from "@harrhy/teacms/site-orb";
import {
  HUB_PROSE_COMPONENT_RENDERERS,
  liveImageGesture,
  mountAdornmentEasel,
  type LiveImageGesture,
} from "./prose-plugins.ts";
import type { SiteFeatures } from "../shared/sites.ts";
import PicoCADViewer from "./mug/pico-cad-viewer.js";
import cuppaModel from "./mug/cuppa.txt?raw";

type TeaCmsEphemeral = {
  routeId: string;
  color: string;
  gesture?: {
    index: number;
    rotate?: number;
    adornment?: {
      layerType: "adornment" | "sticker";
      layerIndex: number;
      leftPct: number;
      topPct: number;
      rot: number;
    };
  } | null;
};

function createSiteOrbClient(
  siteId: string,
  peerId: string = crypto.randomUUID(),
) {
  const wsProto = window.location.protocol === "https:" ? "wss:" : "ws:";
  const wsUrl = `${wsProto}//${window.location.host}/api/site/ws?site=${encodeURIComponent(siteId)}&peerId=${encodeURIComponent(peerId)}`;
  return connectOrbSignals<SiteOrbViews, TeaCmsEphemeral, SiteOrbMethods>(
    wsUrl,
  );
}

const PEER_PALETTE = [
  "#2f6fed",
  "#d946ef",
  "#0ea5e9",
  "#16a34a",
  "#ea580c",
  "#e11d48",
];

function pickPeerColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return PEER_PALETTE[Math.abs(hash) % PEER_PALETTE.length]!;
}

function applyImageGestureToContainer(
  container: HTMLElement | null,
  frameSelector: string,
  gesture: LiveImageGesture,
  peerColor?: string,
) {
  if (!container) return;
  const frames = container.querySelectorAll<HTMLElement>(frameSelector);
  const frame = frames[gesture.index];
  if (!frame) return;
  if (gesture.rotate !== undefined) {
    frame.style.transform =
      gesture.rotate === 0 ? "" : `rotate(${gesture.rotate}deg)`;
  }
  if (peerColor) {
    frame.style.outline = `2px solid ${peerColor}`;
    frame.style.outlineOffset = "3px";
    frame.dataset.remotePeer = peerColor;
  }
  if (gesture.adornment) {
    const { layerType, layerIndex, leftPct, topPct, rot } = gesture.adornment;
    const selector =
      layerType === "adornment"
        ? ".riso-placed-adornment-img"
        : ".riso-placed-sticker";
    const target = frame.querySelectorAll<HTMLElement>(selector)[layerIndex];
    if (target) {
      target.style.position = "absolute";
      target.style.right = "auto";
      target.style.bottom = "auto";
      target.style.left = `${leftPct}%`;
      target.style.top = `${topPct}%`;
      target.style.transform = `translate(-50%, -50%) rotate(${rot}deg)`;
      if (peerColor) {
        target.style.outline = `2px solid ${peerColor}`;
        target.style.outlineOffset = "2px";
        target.dataset.remotePeer = peerColor;
      }
    }
  }
}

function clearRemotePeerOutlines(container: HTMLElement | null) {
  if (!container) return;
  for (const el of Array.from(
    container.querySelectorAll<HTMLElement>("[data-remote-peer]"),
  )) {
    el.style.outline = "";
    el.style.outlineOffset = "";
    delete el.dataset.remotePeer;
  }
}

function morphElement(target: Element, source: Element) {
  // Preserve live interactive/media subtrees without tearing them down.
  if (target.tagName === "IFRAME") {
    const nextSrc = source.getAttribute("src");
    if (target.getAttribute("src") !== nextSrc && nextSrc !== null) {
      target.setAttribute("src", nextSrc);
    }
    return;
  }
  if (target.hasAttribute("data-mug-slot")) {
    return;
  }
  const preserveDetailsOpen =
    target.tagName === "DETAILS" && target.classList.contains("site-menu");

  for (const attr of Array.from(target.attributes)) {
    if (preserveDetailsOpen && attr.name === "open") continue;
    if (!source.hasAttribute(attr.name)) {
      target.removeAttribute(attr.name);
    }
  }
  for (const attr of Array.from(source.attributes)) {
    if (preserveDetailsOpen && attr.name === "open") continue;
    if (target.getAttribute(attr.name) !== attr.value) {
      target.setAttribute(attr.name, attr.value);
    }
  }

  morphChildren(target, source);
}

function morphChildren(target: Element, source: Element) {
  const srcNodes = Array.from(source.childNodes);
  const dstNodes = Array.from(target.childNodes);
  const maxLen = Math.max(srcNodes.length, dstNodes.length);

  for (let i = 0; i < maxLen; i++) {
    const src = srcNodes[i];
    const dst = dstNodes[i];
    if (!src) {
      dst?.remove();
    } else if (!dst) {
      target.appendChild(document.importNode(src, true));
    } else if (
      src.nodeType === Node.TEXT_NODE &&
      dst.nodeType === Node.TEXT_NODE
    ) {
      if (dst.nodeValue !== src.nodeValue) {
        dst.nodeValue = src.nodeValue;
      }
    } else if (
      src.nodeType === Node.ELEMENT_NODE &&
      dst.nodeType === Node.ELEMENT_NODE &&
      (src as Element).tagName === (dst as Element).tagName
    ) {
      morphElement(dst as Element, src as Element);
    } else {
      target.replaceChild(document.importNode(src, true), dst);
    }
  }
}

let previewMug:
  | { canvas: HTMLCanvasElement; viewer: InstanceType<typeof PicoCADViewer> }
  | undefined;

function mountPreviewMug(root: HTMLElement): void {
  const slot = root.querySelector<HTMLElement>("[data-mug-slot]");
  if (!slot) return;
  const home = slot.dataset.mugHome === "true";
  const width = home ? 250 : 100;
  const height = home ? 180 : 50;

  if (!previewMug) {
    const canvas =
      slot.querySelector("canvas") ?? document.createElement("canvas");
    canvas.setAttribute("aria-label", "Spinning tea mug");
    const viewer = new PicoCADViewer({
      canvas,
      fov: 15,
      resolution: { width, height },
    });
    previewMug = { canvas, viewer };
    viewer.backgroundColor = [0, 0, 0, 0];
    viewer.load(cuppaModel);

    let spin = 0;
    viewer.startDrawLoop((dt: number) => {
      spin += dt;
      viewer.setTurntableCamera(8, spin, 0.07, { x: 0, y: 0.6, z: 0 });
      viewer.setLightDirectionFromCamera();
    });
  }

  previewMug.canvas.width = width;
  previewMug.canvas.height = height;
  previewMug.viewer.setResolution(width, height);
  if (previewMug.canvas.parentElement !== slot) {
    slot.replaceChildren(previewMug.canvas);
  }
}

// 0. Secret Site Switcher popover menu
const siteTrigger = document.getElementById("cms-site-trigger");
const siteMenu = document.getElementById("cms-site-menu");
if (siteTrigger && siteMenu) {
  const setSiteMenuOpen = (open: boolean) => {
    siteMenu.hidden = !open;
    siteTrigger.setAttribute("aria-expanded", String(open));
  };
  siteTrigger.addEventListener("click", (e) => {
    e.stopPropagation();
    setSiteMenuOpen(Boolean(siteMenu.hidden));
  });
  document.addEventListener("click", (e) => {
    if (
      !siteMenu.hidden &&
      !siteMenu.contains(e.target as Node) &&
      e.target !== siteTrigger
    ) {
      setSiteMenuOpen(false);
    }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !siteMenu.hidden) {
      setSiteMenuOpen(false);
      siteTrigger.focus();
    }
  });
}

// 1. Instant filter over SSR nested folder tree
const filterInput = document.getElementById(
  "tree-filter",
) as HTMLInputElement | null;
const treeNav = document.getElementById("cms-file-tree");
if (filterInput && treeNav) {
  const fileLinks = Array.from(
    treeNav.querySelectorAll<HTMLAnchorElement>("[data-tree-file]"),
  );
  const folders = Array.from(
    treeNav.querySelectorAll<HTMLDetailsElement>("[data-tree-folder]"),
  );
  const initialOpen = new Map<HTMLDetailsElement, boolean>(
    folders.map((d) => [d, d.open]),
  );

  filterInput.addEventListener("input", () => {
    const q = filterInput.value.trim().toLowerCase();
    if (!q) {
      for (const link of fileLinks) link.hidden = false;
      for (const folder of folders) {
        folder.hidden = false;
        folder.open = initialOpen.get(folder) ?? false;
      }
      return;
    }

    for (const link of fileLinks) {
      const hay = link.dataset.treeSearch ?? "";
      link.hidden = !hay.includes(q);
    }

    for (const folder of [...folders].toReversed()) {
      const hasVisible = folder.querySelector("[data-tree-file]:not([hidden])");
      folder.hidden = !hasVisible;
      folder.open = Boolean(hasVisible);
    }
  });
}

// 2. Inline "+ New file" toggle
const newToggle = document.getElementById("tree-new-toggle");
const newForm = document.getElementById("tree-new-form");
const newInput = document.getElementById(
  "tree-new-input",
) as HTMLInputElement | null;
newToggle?.addEventListener("click", () => {
  if (!newForm) return;
  newForm.hidden = !newForm.hidden;
  if (!newForm.hidden) {
    newInput?.focus();
  }
});

// 2b. Sidebar toggle (desktop collapse + mobile drawer)
const isMobileViewport = () => window.matchMedia("(max-width: 52rem)").matches;
const workspaceGrid = document.querySelector<HTMLElement>(
  "[data-workspace-grid]",
);
const sidebarToggle = document.getElementById("cms-sidebar-toggle");
const sidebarEl = document.getElementById("cms-sidebar");
const sidebarBackdrop = document.getElementById("cms-sidebar-backdrop");
const setMobileSidebarOpen = (open: boolean) => {
  if (!sidebarEl || !sidebarBackdrop) return;
  sidebarEl.dataset.open = String(open);
  sidebarBackdrop.dataset.open = String(open);
  sidebarToggle?.setAttribute("aria-expanded", String(open));
};
const setDesktopSidebarCollapsed = (collapsed: boolean) => {
  if (!workspaceGrid) return;
  workspaceGrid.dataset.sidebarCollapsed = String(collapsed);
  sidebarToggle?.setAttribute("aria-expanded", String(!collapsed));
  try {
    sessionStorage.setItem("teacms:sidebar-collapsed", String(collapsed));
  } catch {
    // Ignore
  }
};
if (workspaceGrid && !isMobileViewport()) {
  try {
    const savedCollapsed =
      sessionStorage.getItem("teacms:sidebar-collapsed") === "true";
    setDesktopSidebarCollapsed(savedCollapsed);
  } catch {
    // Ignore
  }
} else if (isMobileViewport()) {
  sidebarToggle?.setAttribute("aria-expanded", "false");
}
sidebarToggle?.addEventListener("click", () => {
  if (isMobileViewport()) {
    setMobileSidebarOpen(sidebarEl?.dataset.open !== "true");
    return;
  }
  const collapsed = workspaceGrid?.dataset.sidebarCollapsed === "true";
  setDesktopSidebarCollapsed(!collapsed);
});
sidebarBackdrop?.addEventListener("click", () => setMobileSidebarOpen(false));

// 2c. Progressive Frame navigation & in-place form actions for TeaCMS plugin panes
// Full-slot interactive plugins (like Ref JSON Canvas) manage their own client runtime.
const pluginFrame = document.getElementById("cms-plugin-frame");
if (pluginFrame && pluginFrame.dataset.pluginSlot !== "full") {
  const applyPluginFrameHtml = (html: string) => {
    const tpl = document.createElement("template");
    tpl.innerHTML = html;
    for (const styleEl of Array.from(tpl.content.querySelectorAll("style"))) {
      const cssText = styleEl.textContent ?? "";
      const exists = Array.from(document.head.querySelectorAll("style")).some(
        (s) => s.textContent === cssText,
      );
      if (!exists && cssText) {
        document.head.appendChild(document.importNode(styleEl, true));
      }
      styleEl.remove();
    }
    morphChildren(pluginFrame, tpl.content as unknown as Element);
  };

  const loadPluginFrame = async (href: string, pushHistory: boolean) => {
    const u = new URL(href, window.location.origin);
    const frameUrl = new URL(u.toString());
    frameUrl.searchParams.set("frame", "1");
    const res = await fetch(frameUrl.toString(), {
      headers: { "X-Remix-Frame": "cms-main" },
    });
    if (!res.ok) {
      window.location.href = href;
      return;
    }
    applyPluginFrameHtml(await res.text());
    if (pushHistory) {
      window.history.pushState(
        { pluginFrame: true },
        "",
        u.pathname + u.search,
      );
    }
    for (const link of document.querySelectorAll<HTMLAnchorElement>(
      "a[data-cms-frame-link]",
    )) {
      const linkPath = new URL(link.href, window.location.origin).pathname;
      if (linkPath === u.pathname) {
        link.setAttribute("aria-current", "page");
        const crumb = document.getElementById("cms-plugin-crumb");
        if (crumb) {
          crumb.textContent = (link.textContent ?? "")
            .replace(/\s*\(\d+\)\s*$/, "")
            .trim()
            .toLowerCase();
        }
      } else {
        link.removeAttribute("aria-current");
      }
    }
  };

  document.addEventListener("click", (e) => {
    const link = (e.target as HTMLElement | null)?.closest<HTMLAnchorElement>(
      "a[data-cms-frame-link]",
    );
    if (
      !link ||
      e.metaKey ||
      e.ctrlKey ||
      e.shiftKey ||
      e.altKey ||
      e.button !== 0
    ) {
      return;
    }
    e.preventDefault();
    void loadPluginFrame(link.href, true);
  });

  pluginFrame.addEventListener("submit", (e) => {
    const form = e.target as HTMLFormElement | null;
    if (!form || form.method.toLowerCase() !== "post") return;
    e.preventDefault();
    const submitter = (e as SubmitEvent).submitter as
      | HTMLButtonElement
      | HTMLInputElement
      | null;
    const fd = new FormData(form);
    if (submitter?.name) {
      fd.set(submitter.name, submitter.value);
    }
    void fetch(form.action || window.location.href, {
      method: "POST",
      body: fd,
    }).then(() => loadPluginFrame(window.location.href, false));
  });

  window.addEventListener("popstate", () => {
    if (window.location.pathname.includes("/plugins/")) {
      void loadPluginFrame(window.location.href, false);
    } else {
      window.location.reload();
    }
  });
}

// 3. Edit / Split / Preview view toggle + Split drag handle
const panes = document.getElementById("cms-panes");
const splitHandle = document.getElementById("cms-split-handle");
const viewBtns = Array.from(
  document.querySelectorAll<HTMLButtonElement>("[data-view-btn]"),
);
if (panes && viewBtns.length > 0) {
  const applyView = (mode: string) => {
    const resolved = isMobileViewport() && mode === "split" ? "edit" : mode;
    panes.dataset.view = resolved;
    for (const btn of viewBtns) {
      btn.setAttribute(
        "aria-pressed",
        String(btn.dataset.viewBtn === resolved),
      );
    }
    try {
      sessionStorage.setItem("teacms:view", resolved);
    } catch {
      // Ignore
    }
  };
  try {
    const saved = sessionStorage.getItem("teacms:view");
    if (saved === "edit" || saved === "split" || saved === "preview") {
      applyView(saved);
    } else if (isMobileViewport()) {
      applyView("edit");
    }
  } catch {
    if (isMobileViewport()) applyView("edit");
  }
  for (const btn of viewBtns) {
    btn.addEventListener("click", () => {
      if (btn.dataset.viewBtn) applyView(btn.dataset.viewBtn);
    });
  }
}
if (panes && splitHandle) {
  let splitPct = 50;
  const applySplit = (pct: number, persist = true) => {
    splitPct = Math.max(20, Math.min(80, pct));
    panes.style.setProperty("--cms-split", `${splitPct.toFixed(2)}%`);
    splitHandle.setAttribute("aria-valuenow", String(Math.round(splitPct)));
    if (persist) {
      try {
        sessionStorage.setItem("teacms:split-pct", splitPct.toFixed(2));
      } catch {
        // Ignore
      }
    }
  };
  try {
    const savedPct = Number(sessionStorage.getItem("teacms:split-pct"));
    if (Number.isFinite(savedPct) && savedPct >= 20 && savedPct <= 80) {
      applySplit(savedPct, false);
    }
  } catch {
    // Ignore
  }
  let dragging = false;
  let activePointerId: number | null = null;
  splitHandle.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || isMobileViewport()) return;
    e.preventDefault();
    dragging = true;
    activePointerId = e.pointerId;
    splitHandle.dataset.dragging = "true";
    panes.dataset.resizing = "true";
    splitHandle.setPointerCapture(e.pointerId);
  });
  splitHandle.addEventListener("pointermove", (e) => {
    if (!dragging || e.pointerId !== activePointerId) return;
    const rect = panes.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = ((e.clientX - rect.left) / rect.width) * 100;
    applySplit(pct, false);
  });
  const finishDrag = (e: PointerEvent) => {
    if (!dragging || e.pointerId !== activePointerId) return;
    dragging = false;
    activePointerId = null;
    splitHandle.dataset.dragging = "false";
    panes.dataset.resizing = "false";
    applySplit(splitPct, true);
  };
  splitHandle.addEventListener("pointerup", finishDrag);
  splitHandle.addEventListener("pointercancel", finishDrag);
  splitHandle.addEventListener("dblclick", () => applySplit(50, true));
  splitHandle.addEventListener("keydown", (e) => {
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      applySplit(splitPct - 4, true);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      applySplit(splitPct + 4, true);
    } else if (e.key === "Home" || e.key === "Enter") {
      e.preventDefault();
      applySplit(50, true);
    }
  });
}

// 3b. Auto-collapse mobile <details class="site-menu"> in narrow preview pane
const previewPaneEl = document.querySelector<HTMLElement>(
  "[data-preview-pane]",
);
if (previewPaneEl) {
  let lastCompact: boolean | null = null;
  const syncPreviewMenus = () => {
    const width = previewPaneEl.getBoundingClientRect().width;
    if (width <= 0) return;
    const isCompact = width <= 760;
    if (isCompact === lastCompact) return;
    lastCompact = isCompact;
    for (const details of previewPaneEl.querySelectorAll<HTMLDetailsElement>(
      "details.site-menu",
    )) {
      details.open = !isCompact;
    }
  };
  syncPreviewMenus();
  if (typeof ResizeObserver !== "undefined") {
    new ResizeObserver(syncPreviewMenus).observe(previewPaneEl);
  }
}

// 4. Unified @harrhy/prose Multi-site Editor
const editorRoot = document.getElementById("site-editor-root");
if (editorRoot) {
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
  const livePageUrl = (routePath: string) => {
    const clean = routePath.replace(/^\/+|\/+$/g, "") || "home";
    const pathname = clean === "home" ? "/" : `/${clean}`;
    return publicOrigin ? `${publicOrigin}${pathname}` : pathname;
  };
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

  if (previewEl) {
    const vibeInspector = mountSiteVibeInspector(previewEl, orbit);
    orbit.view("settings").subscribe((nextSettings) => {
      if (nextSettings) {
        vibeInspector.applyRemoteSettings(nextSettings);
      }
    });
  }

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
          const tpl = document.createElement("template");
          tpl.innerHTML = html;
          // Move any <style> tags returned by preview SSR into <head> (deduped)
          // so previewEl's child structure matches initial SSR 1-to-1 for in-place morphing.
          for (const styleEl of Array.from(
            tpl.content.querySelectorAll("style"),
          )) {
            const cssText = styleEl.textContent ?? "";
            const exists = Array.from(
              document.head.querySelectorAll("style"),
            ).some((s) => s.textContent === cssText);
            if (!exists && cssText) {
              document.head.appendChild(document.importNode(styleEl, true));
            }
            styleEl.remove();
          }
          morphChildren(previewEl, tpl.content as unknown as Element);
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
      if (editorRoot) editorRoot.dataset.rkey = saved.rkey;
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

  // Media Asset Picker modal (shared by both Markdown & Visual Block editors!)
  const pickerOpen = document.getElementById("asset-picker-open");
  const pickerDialog = document.getElementById(
    "asset-picker-dialog",
  ) as HTMLDialogElement | null;
  const pickerClose = document.getElementById("asset-picker-close");
  const pickerSearch = document.getElementById(
    "asset-picker-search",
  ) as HTMLInputElement | null;
  const pickerGrid = document.getElementById("asset-picker-grid");

  let cachedAssets: Array<{ name: string; kind: string; url: string }> | null =
    null;
  let activeAssetCallback: ((url: string, name: string) => void) | null = null;

  function renderPickerAssets(query: string) {
    if (!pickerGrid || !cachedAssets) return;
    const q = query.trim().toLowerCase();
    const matches = cachedAssets
      .filter((a) => !q || a.name.toLowerCase().includes(q))
      .slice(0, 80);

    if (matches.length === 0) {
      const empty = document.createElement("p");
      empty.textContent = `No assets found. Upload files in Assets tab first.`;
      empty.style.gridColumn = "1 / -1";
      empty.style.fontSize = "0.82rem";
      empty.style.color = "#6c665f";
      pickerGrid.replaceChildren(empty);
      return;
    }

    pickerGrid.replaceChildren(
      ...matches.map((asset) => {
        const btn = document.createElement("button");
        btn.type = "button";
        if (asset.kind === "video") {
          const vid = document.createElement("video");
          vid.src = asset.url;
          vid.muted = true;
          vid.preload = "metadata";
          btn.appendChild(vid);
        } else {
          const img = document.createElement("img");
          img.src = asset.url;
          img.alt = asset.name;
          img.loading = "lazy";
          btn.appendChild(img);
        }
        const label = document.createElement("span");
        label.textContent = asset.name;
        btn.appendChild(label);
        btn.addEventListener("click", () => {
          if (activeAssetCallback) {
            activeAssetCallback(asset.url, asset.name);
            activeAssetCallback = null;
          } else if (proseEditor) {
            proseEditor.insertMedia(asset.name);
          }
          pickerDialog?.close();
        });
        return btn;
      }),
    );
  }

  function openAssetPicker(cb?: (url: string, name: string) => void) {
    if (!pickerDialog) return;
    activeAssetCallback = cb ?? null;
    pickerDialog.showModal();
    pickerSearch?.focus();
    if (!cachedAssets) {
      if (pickerGrid) {
        pickerGrid.textContent = "Loading assets…";
      }
      void orbit
        .call("listPickerAssets", {})
        .then((data) => {
          cachedAssets = data.assets ?? [];
          renderPickerAssets(pickerSearch?.value ?? "");
        })
        .catch((err: unknown) => {
          if (pickerGrid) {
            const msg = document.createElement("p");
            msg.textContent =
              err instanceof Error ? err.message : "Failed to load assets";
            msg.style.gridColumn = "1 / -1";
            msg.style.fontSize = "0.82rem";
            msg.style.color = "#b91c1c";
            pickerGrid.replaceChildren(msg);
          }
        });
    } else {
      renderPickerAssets(pickerSearch?.value ?? "");
    }
  }

  pickerOpen?.addEventListener("click", () => openAssetPicker());
  pickerClose?.addEventListener("click", () => pickerDialog?.close());
  pickerDialog?.addEventListener("click", (e) => {
    if (e.target === pickerDialog) pickerDialog.close();
  });
  pickerSearch?.addEventListener("input", () => {
    renderPickerAssets(pickerSearch.value);
  });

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

  // Delete page button + confirmation dialog
  const deleteBtn = document.getElementById("page-delete-btn");
  const deleteDialog = document.getElementById(
    "delete-confirm-dialog",
  ) as HTMLDialogElement | null;
  const deleteTitle = document.getElementById("delete-confirm-title");
  const deleteUrlEl = document.getElementById("delete-confirm-url");
  const deleteCancel = document.getElementById("delete-confirm-cancel");
  const deleteSubmit = document.getElementById(
    "delete-confirm-submit",
  ) as HTMLButtonElement | null;

  let pendingDeleteRkey = currentRkey;

  function openDeleteConfirm(targetRkey: string, targetRouteId: string) {
    pendingDeleteRkey = targetRkey;
    if (deleteTitle) deleteTitle.textContent = `Delete ${targetRouteId}?`;
    if (deleteUrlEl) {
      deleteUrlEl.textContent = livePageUrl(targetRouteId);
    }
    deleteDialog?.showModal();
  }

  deleteBtn?.addEventListener("click", () => {
    if (!currentRkey) return;
    openDeleteConfirm(currentRkey, pathInput.value.trim());
  });
  deleteCancel?.addEventListener("click", () => deleteDialog?.close());
  deleteDialog?.addEventListener("click", (e) => {
    if (e.target === deleteDialog) deleteDialog.close();
  });
  deleteSubmit?.addEventListener("click", () => {
    if (!pendingDeleteRkey) return;
    deleteSubmit.disabled = true;
    deleteSubmit.textContent = "Deleting…";
    void orbit
      .call("deletePage", { rkey: pendingDeleteRkey })
      .then(() => {
        if (pendingDeleteRkey === currentRkey) {
          dirty = false;
          location.href = `/${encodeURIComponent(siteId)}`;
        } else {
          location.reload();
        }
      })
      .catch((err: unknown) => {
        statusEl.textContent =
          err instanceof Error ? err.message : "Delete failed";
        deleteSubmit.disabled = false;
        deleteSubmit.textContent = "Delete page";
        deleteDialog?.close();
      });
  });

  // Rename / Move dialog
  const moveDialog = document.getElementById(
    "move-file-dialog",
  ) as HTMLDialogElement | null;
  const moveForm = document.getElementById(
    "move-file-form",
  ) as HTMLFormElement | null;
  const moveInput = document.getElementById(
    "move-file-input",
  ) as HTMLInputElement | null;
  const moveCancel = document.getElementById("move-file-cancel");
  const moveSubmit = document.getElementById(
    "move-file-submit",
  ) as HTMLButtonElement | null;

  let pendingMoveRkey = "";

  function openMoveDialog(targetRkey: string, currentRouteId: string) {
    pendingMoveRkey = targetRkey;
    if (moveInput) moveInput.value = currentRouteId;
    moveDialog?.showModal();
    moveInput?.focus();
    moveInput?.select();
  }

  moveCancel?.addEventListener("click", () => moveDialog?.close());
  moveDialog?.addEventListener("click", (e) => {
    if (e.target === moveDialog) moveDialog.close();
  });
  moveForm?.addEventListener("submit", (e) => {
    e.preventDefault();
    const toPath = moveInput?.value.trim() ?? "";
    if (!pendingMoveRkey || !toPath || !moveSubmit) return;
    moveSubmit.disabled = true;
    moveSubmit.textContent = "Moving…";
    void orbit
      .call("movePage", {
        fromRkey: pendingMoveRkey,
        toPath,
      })
      .then((data) => {
        dirty = false;
        location.href = `/${encodeURIComponent(siteId)}/edit/${data.path}`;
      })
      .catch((err: unknown) => {
        statusEl.textContent =
          err instanceof Error ? err.message : "Move failed";
        moveSubmit.disabled = false;
        moveSubmit.textContent = "Rename / Move";
        moveDialog?.close();
      });
  });

  // Right-click context menu on file tree
  const ctxMenu = document.getElementById("tree-context-menu");
  if (treeNav && ctxMenu) {
    let ctxFileRouteId = "";
    let ctxFileRkey = "";
    let ctxFolderPath = "";

    const btnOpen =
      ctxMenu.querySelector<HTMLButtonElement>("[data-ctx='open']");
    const btnLive =
      ctxMenu.querySelector<HTMLButtonElement>("[data-ctx='live']");
    const btnNewInFolder = ctxMenu.querySelector<HTMLButtonElement>(
      "[data-ctx='new-in-folder']",
    );
    const btnMove =
      ctxMenu.querySelector<HTMLButtonElement>("[data-ctx='move']");
    const btnDel = ctxMenu.querySelector<HTMLButtonElement>(
      "[data-ctx='delete']",
    );

    const closeMenu = () => {
      ctxMenu.hidden = true;
    };

    treeNav.addEventListener("contextmenu", (e) => {
      const target = e.target as HTMLElement | null;
      const fileEl = target?.closest<HTMLAnchorElement>("[data-tree-file]");
      const folderEl =
        target?.closest<HTMLDetailsElement>("[data-tree-folder]");
      if (!fileEl && !folderEl) return;

      e.preventDefault();
      ctxFileRouteId = fileEl?.dataset.treeFile ?? "";
      ctxFileRkey = fileEl?.dataset.treeRkey ?? "";
      ctxFolderPath =
        folderEl?.dataset.treeFolder ??
        (ctxFileRouteId.includes("/")
          ? ctxFileRouteId.slice(0, ctxFileRouteId.lastIndexOf("/"))
          : "");

      const hasFile = Boolean(ctxFileRouteId && ctxFileRkey);
      if (btnOpen) btnOpen.hidden = !hasFile;
      if (btnLive) btnLive.hidden = !hasFile;
      if (btnMove) btnMove.hidden = !hasFile;
      if (btnDel) btnDel.hidden = !hasFile;
      if (btnNewInFolder) btnNewInFolder.hidden = !ctxFolderPath;

      ctxMenu.hidden = false;
      const rect = ctxMenu.getBoundingClientRect();
      const left = Math.min(e.clientX, window.innerWidth - rect.width - 8);
      const top = Math.min(e.clientY, window.innerHeight - rect.height - 8);
      ctxMenu.style.left = `${Math.max(8, left)}px`;
      ctxMenu.style.top = `${Math.max(8, top)}px`;
    });

    btnOpen?.addEventListener("click", () => {
      closeMenu();
      if (ctxFileRouteId) {
        location.href = `/${encodeURIComponent(siteId)}/edit/${ctxFileRouteId}`;
      }
    });
    btnLive?.addEventListener("click", () => {
      closeMenu();
      if (ctxFileRouteId) {
        window.open(livePageUrl(ctxFileRouteId), "_blank", "noopener");
      }
    });
    btnNewInFolder?.addEventListener("click", () => {
      closeMenu();
      if (newForm && newInput) {
        newForm.hidden = false;
        newInput.value = ctxFolderPath ? `${ctxFolderPath}/` : "";
        newInput.focus();
      }
    });
    btnMove?.addEventListener("click", () => {
      closeMenu();
      if (ctxFileRkey && ctxFileRouteId) {
        openMoveDialog(ctxFileRkey, ctxFileRouteId);
      }
    });
    btnDel?.addEventListener("click", () => {
      closeMenu();
      if (ctxFileRkey && ctxFileRouteId) {
        openDeleteConfirm(ctxFileRkey, ctxFileRouteId);
      }
    });

    document.addEventListener("click", (e) => {
      if (!ctxMenu.hidden && !ctxMenu.contains(e.target as Node)) {
        closeMenu();
      }
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closeMenu();
    });
    treeNav.addEventListener("scroll", closeMenu);
  }
}

// 5. Colocated Assets Page (Upload + Quota + Search + Copy + Delete)
const assetsRoot = document.getElementById("site-assets-root");
if (assetsRoot) {
  const siteId = assetsRoot.dataset.site ?? "jack";
  const assetsOrbit = createSiteOrbClient(siteId);
  window.addEventListener("pagehide", () => {
    assetsOrbit.close();
  });
  const statusEl = document.getElementById("assets-status");
  const uploadInput = document.getElementById(
    "assets-upload-input",
  ) as HTMLInputElement | null;
  const dropzone = document.getElementById("assets-dropzone");
  const quotaForm = document.getElementById(
    "assets-quota-form",
  ) as HTMLFormElement | null;
  const quotaMbInput = document.getElementById(
    "assets-quota-mb",
  ) as HTMLInputElement | null;

  async function uploadFiles(files: FileList | File[]) {
    const arr = Array.from(files);
    if (arr.length === 0) return;
    if (statusEl) statusEl.textContent = `Uploading ${arr.length} file(s)…`;
    for (const file of arr) {
      const form = new FormData();
      form.append("file", file);
      if (activeAssetFolder) form.append("folder", activeAssetFolder);
      const res = await fetch(
        `/api/site/assets/upload?site=${encodeURIComponent(siteId)}`,
        { method: "POST", body: form },
      );
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        alert(err.error ?? `Upload failed (${res.status})`);
        if (statusEl) statusEl.textContent = "Upload failed";
        return;
      }
    }
    location.reload();
  }

  uploadInput?.addEventListener("change", () => {
    if (uploadInput.files) void uploadFiles(uploadInput.files);
  });

  if (dropzone) {
    dropzone.addEventListener("dragover", (e) => {
      e.preventDefault();
      dropzone.dataset.drag = "true";
    });
    dropzone.addEventListener("dragleave", () => {
      dropzone.dataset.drag = "false";
    });
    dropzone.addEventListener("drop", (e) => {
      e.preventDefault();
      dropzone.dataset.drag = "false";
      if (e.dataTransfer?.files) void uploadFiles(e.dataTransfer.files);
    });
  }

  let activeAssetFolder = "";
  let activeAssetExact = "";
  const uploadTargetEl = document.getElementById("assets-upload-target");
  const defaultUploadTarget =
    dropzone?.dataset.defaultTarget ?? uploadTargetEl?.textContent ?? "";

  let activeUsageFilter: "all" | "used" | "orphan" = "all";
  const applyAssetFilters = () => {
    const q = (assetTreeFilter?.value ?? "").trim().toLowerCase();
    const folderPrefix = activeAssetFolder
      ? `${activeAssetFolder.toLowerCase()}/`
      : "";
    for (const card of document.querySelectorAll<HTMLElement>(
      "[data-asset-card]",
    )) {
      const name = card.dataset.assetCard ?? "";
      const isOrphan = card.dataset.assetOrphan === "true";
      const matchesExact = !activeAssetExact || name === activeAssetExact;
      const matchesFolder = !folderPrefix || name.startsWith(folderPrefix);
      const matchesQuery = !q || name.includes(q);
      const matchesUsage =
        activeUsageFilter === "all" ||
        (activeUsageFilter === "orphan" && isOrphan) ||
        (activeUsageFilter === "used" && !isOrphan);
      card.hidden = !(
        matchesExact &&
        matchesFolder &&
        matchesQuery &&
        matchesUsage
      );
    }
  };

  for (const btn of document.querySelectorAll<HTMLButtonElement>(
    "[data-assets-usage-filter]",
  )) {
    btn.addEventListener("click", () => {
      const next = btn.dataset.assetsUsageFilter;
      if (next !== "all" && next !== "used" && next !== "orphan") return;
      activeUsageFilter = next;
      for (const b of document.querySelectorAll<HTMLButtonElement>(
        "[data-assets-usage-filter]",
      )) {
        b.setAttribute("aria-pressed", String(b === btn));
      }
      applyAssetFilters();
    });
  }

  // In-pane gallery viewer + contextual usage inspector
  const galleryStage = document.getElementById("assets-gallery-stage");
  const galleryNameEl = document.getElementById("assets-gallery-name");
  const galleryCounterEl = document.getElementById("assets-gallery-counter");
  const galleryMediaEl = document.getElementById("assets-gallery-media");
  const galleryDetailsEl = document.getElementById("assets-gallery-details");
  const galleryUsageEl = document.getElementById("assets-gallery-usage");
  const galleryCopyBtn = document.getElementById(
    "assets-gallery-copy",
  ) as HTMLButtonElement | null;
  const galleryRawLink = document.getElementById(
    "assets-gallery-raw",
  ) as HTMLAnchorElement | null;
  const galleryDeleteBtn = document.getElementById(
    "assets-gallery-delete",
  ) as HTMLButtonElement | null;
  const galleryPrevBtn = document.getElementById("assets-gallery-prev");
  const galleryNextBtn = document.getElementById("assets-gallery-next");
  const galleryCloseBtn = document.getElementById("assets-gallery-close");

  interface AssetGalleryMeta {
    name: string;
    url: string;
    kind: string;
    sizeLabel: string;
    source: string;
    copyText: string;
    usedBy: Array<{ routeId: string; title: string; href: string }>;
  }

  let activeGalleryName = "";

  const renderGalleryContent = (assetName: string): boolean => {
    if (!galleryStage) return false;
    const cards = Array.from(
      document.querySelectorAll<HTMLElement>("[data-asset-card]:not([hidden])"),
    );
    const targetLower = assetName.toLowerCase();
    const idx = cards.findIndex((c) => c.dataset.assetCard === targetLower);
    const card = idx >= 0 ? cards[idx] : null;
    if (!card?.dataset.assetMeta) return false;

    let meta: AssetGalleryMeta;
    try {
      meta = JSON.parse(card.dataset.assetMeta) as AssetGalleryMeta;
    } catch {
      return false;
    }
    activeGalleryName = meta.name;
    galleryStage.hidden = false;
    if (galleryNameEl) galleryNameEl.textContent = meta.name;
    if (galleryCounterEl) {
      galleryCounterEl.textContent = `${idx + 1} / ${cards.length}`;
    }
    if (galleryDetailsEl) {
      galleryDetailsEl.textContent = `${meta.kind.toUpperCase()} · ${meta.sizeLabel} · ${meta.source}`;
    }
    if (galleryRawLink) galleryRawLink.href = meta.url;
    if (galleryCopyBtn) {
      galleryCopyBtn.dataset.copyValue = meta.copyText;
      galleryCopyBtn.textContent = "Copy link";
    }
    if (galleryDeleteBtn) {
      galleryDeleteBtn.hidden = meta.source !== "uploaded";
      galleryDeleteBtn.dataset.deleteName = meta.name;
    }
    if (galleryMediaEl) {
      galleryMediaEl.replaceChildren();
      if (meta.kind === "image") {
        const img = document.createElement("img");
        img.src = meta.url;
        img.alt = meta.name;
        markAssetHeroVt(img);
        galleryMediaEl.appendChild(img);
      } else if (meta.kind === "video") {
        const video = document.createElement("video");
        video.src = meta.url;
        video.controls = true;
        markAssetHeroVt(video);
        galleryMediaEl.appendChild(video);
      } else if (meta.kind === "audio") {
        const audio = document.createElement("audio");
        audio.src = meta.url;
        audio.controls = true;
        galleryMediaEl.appendChild(audio);
      } else {
        const div = document.createElement("div");
        div.textContent = meta.name;
        galleryMediaEl.appendChild(div);
      }
    }
    if (galleryUsageEl) {
      galleryUsageEl.replaceChildren();
      if (meta.usedBy.length === 0) {
        const empty = document.createElement("span");
        empty.textContent = "Orphaned — not referenced by any page.";
        empty.style.opacity = "0.75";
        galleryUsageEl.appendChild(empty);
      } else {
        for (const ref of meta.usedBy) {
          const link = document.createElement("a");
          link.href = ref.href;
          link.textContent = `${ref.title} (${ref.routeId})`;
          link.style.color = "inherit";
          link.style.textDecoration = "underline";
          galleryUsageEl.appendChild(link);
        }
      }
    }
    return true;
  };

  const openAssetInGallery = (assetName: string, morphFromCard = true) => {
    if (!galleryStage) return;
    if (!supportsAssetViewTransition()) {
      renderGalleryContent(assetName);
      clearAllAssetHeroVtNames();
      return;
    }
    clearAllAssetHeroVtNames();
    if (morphFromCard && galleryStage.hidden) {
      markAssetHeroVt(findAssetCardMediaEl(assetName));
    }
    const transition = document.startViewTransition(() => {
      clearAllAssetHeroVtNames();
      renderGalleryContent(assetName);
    });
    void transition.finished.finally(() => {
      clearAllAssetHeroVtNames();
    });
  };

  const closeAssetGallery = () => {
    if (!galleryStage || galleryStage.hidden) return;
    const closingName = activeGalleryName;
    if (!supportsAssetViewTransition() || !closingName) {
      galleryStage.hidden = true;
      activeGalleryName = "";
      clearAllAssetHeroVtNames();
      return;
    }
    clearAllAssetHeroVtNames();
    const stageMedia = galleryMediaEl?.querySelector<HTMLElement>("img, video");
    markAssetHeroVt(stageMedia ?? null);
    const transition = document.startViewTransition(() => {
      clearAllAssetHeroVtNames();
      galleryStage.hidden = true;
      activeGalleryName = "";
      markAssetHeroVt(findAssetCardMediaEl(closingName));
    });
    void transition.finished.finally(() => {
      clearAllAssetHeroVtNames();
    });
  };

  const stepGallery = (delta: number) => {
    if (!galleryStage || galleryStage.hidden || !activeGalleryName) return;
    const cards = Array.from(
      document.querySelectorAll<HTMLElement>("[data-asset-card]:not([hidden])"),
    );
    if (cards.length === 0) return;
    const idx = cards.findIndex(
      (c) => c.dataset.assetCard === activeGalleryName.toLowerCase(),
    );
    const nextIdx = (idx + delta + cards.length) % cards.length;
    const nextCard = cards[nextIdx];
    const openBtn = nextCard?.querySelector<HTMLElement>("[data-asset-open]");
    if (openBtn?.dataset.assetOpen) {
      openAssetInGallery(openBtn.dataset.assetOpen, false);
    }
  };

  for (const btn of document.querySelectorAll<HTMLButtonElement>(
    "[data-asset-open]",
  )) {
    btn.addEventListener("click", () => {
      if (btn.dataset.assetOpen)
        openAssetInGallery(btn.dataset.assetOpen, true);
    });
  }
  galleryPrevBtn?.addEventListener("click", () => stepGallery(-1));
  galleryNextBtn?.addEventListener("click", () => stepGallery(1));
  galleryCloseBtn?.addEventListener("click", closeAssetGallery);
  galleryStage?.addEventListener("click", (e) => {
    if (e.target === galleryStage) {
      closeAssetGallery();
    }
  });
  galleryCopyBtn?.addEventListener("click", () => {
    const val = galleryCopyBtn.dataset.copyValue;
    if (!val) return;
    void navigator.clipboard.writeText(val).then(() => {
      galleryCopyBtn.textContent = "Copied";
    });
  });
  galleryDeleteBtn?.addEventListener("click", () => {
    const name = galleryDeleteBtn.dataset.deleteName;
    if (!name || !window.confirm(`Delete "${name}" from ${siteId}?`)) return;
    void assetsOrbit
      .call("deleteAsset", { name })
      .then(() => location.reload())
      .catch((err: unknown) => {
        if (statusEl) {
          statusEl.textContent =
            err instanceof Error ? err.message : "Delete failed";
        }
      });
  });
  document.addEventListener("keydown", (e) => {
    if (!galleryStage || galleryStage.hidden) return;
    if (e.key === "Escape") {
      closeAssetGallery();
    } else if (e.key === "ArrowLeft") {
      stepGallery(-1);
    } else if (e.key === "ArrowRight") {
      stepGallery(1);
    }
  });

  const assetTreeFilter = document.getElementById(
    "asset-tree-filter",
  ) as HTMLInputElement | null;
  assetTreeFilter?.addEventListener("input", () => {
    activeAssetExact = "";
    const q = assetTreeFilter.value.trim().toLowerCase();
    for (const btn of document.querySelectorAll<HTMLElement>(
      "[data-asset-file-btn]",
    )) {
      const hay = btn.dataset.assetSearch ?? "";
      btn.hidden = Boolean(q && !hay.includes(q));
    }
    for (const grp of document.querySelectorAll<HTMLDetailsElement>(
      "[data-asset-folder-group]",
    )) {
      if (!q) {
        grp.hidden = false;
      } else {
        const hasVisible = grp.querySelector(
          "[data-asset-file-btn]:not([hidden])",
        );
        grp.hidden = !hasVisible;
        if (hasVisible) grp.open = true;
      }
    }
    applyAssetFilters();
  });

  const setActiveAssetFolder = (folder: string) => {
    activeAssetFolder = folder;
    activeAssetExact = "";
    if (uploadTargetEl) {
      uploadTargetEl.textContent = folder ? `${folder}/` : defaultUploadTarget;
    }
    const assetsCrumb = document.getElementById("cms-assets-crumb");
    if (assetsCrumb) {
      assetsCrumb.textContent = folder ? `assets / ${folder}` : "assets";
    }
    for (const el of document.querySelectorAll<HTMLElement>(
      "[data-asset-folder]",
    )) {
      if ((el.dataset.assetFolder ?? "") === folder) {
        el.setAttribute("aria-current", "true");
      } else {
        el.removeAttribute("aria-current");
      }
    }
    applyAssetFilters();
  };

  for (const el of document.querySelectorAll<HTMLElement>(
    "[data-asset-folder]",
  )) {
    el.addEventListener("click", () => {
      setActiveAssetFolder(el.dataset.assetFolder ?? "");
    });
  }

  for (const btn of document.querySelectorAll<HTMLButtonElement>(
    "[data-asset-file-btn]",
  )) {
    btn.addEventListener("click", () => {
      const fullName = btn.dataset.assetFileBtn ?? "";
      const slash = fullName.lastIndexOf("/");
      setActiveAssetFolder(slash > 0 ? fullName.slice(0, slash) : "");
      activeAssetExact = fullName.toLowerCase();
      applyAssetFilters();
    });
  }

  for (const btn of document.querySelectorAll<HTMLButtonElement>(
    "[data-asset-rename]",
  )) {
    btn.addEventListener("click", () => {
      const fromName = btn.dataset.assetRename;
      if (!fromName) return;
      const card = btn.closest<HTMLElement>("[data-asset-card]");
      const nameSpan = card?.querySelector<HTMLElement>("span[title]");
      if (!card || !nameSpan) return;
      if (card.querySelector("input[data-rename-input]")) return;

      const input = document.createElement("input");
      input.type = "text";
      input.value = fromName;
      input.dataset.renameInput = "true";
      input.style.width = "100%";
      input.style.boxSizing = "border-box";
      input.style.fontFamily = "ui-monospace, monospace";
      input.style.fontSize = "0.72rem";
      input.style.padding = "0.18rem 0.35rem";
      nameSpan.replaceWith(input);
      input.focus();
      input.select();

      const cancel = () => {
        input.replaceWith(nameSpan);
      };
      const commit = async () => {
        const toName = input.value.trim();
        if (!toName || toName === fromName) {
          cancel();
          return;
        }
        input.disabled = true;
        try {
          const res = await assetsOrbit.call("renameAsset", {
            fromName,
            toName,
          });
          if (res.ok) {
            location.reload();
          } else {
            input.disabled = false;
            cancel();
          }
        } catch (err) {
          if (statusEl) {
            statusEl.textContent =
              err instanceof Error ? err.message : "Rename failed";
          }
          input.disabled = false;
          cancel();
        }
      };
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          void commit();
        } else if (e.key === "Escape") {
          e.preventDefault();
          cancel();
        }
      });
      input.addEventListener("blur", () => void commit());
    });
  }

  for (const btn of document.querySelectorAll<HTMLButtonElement>(
    "[data-asset-copy]",
  )) {
    btn.addEventListener("click", () => {
      const val = btn.dataset.assetCopy ?? "";
      void navigator.clipboard?.writeText(val).then(() => {
        const orig = btn.textContent;
        btn.textContent = "Copied!";
        setTimeout(() => {
          btn.textContent = orig;
        }, 1200);
      });
    });
  }

  for (const btn of document.querySelectorAll<HTMLButtonElement>(
    "[data-asset-delete]",
  )) {
    btn.addEventListener("click", () => {
      const name = btn.dataset.assetDelete;
      if (!name || !confirm(`Delete uploaded asset "${name}"?`)) return;
      void assetsOrbit
        .call("deleteAsset", { name })
        .then((res) => {
          if (res.ok) location.reload();
        })
        .catch((err: unknown) => {
          if (statusEl) {
            statusEl.textContent =
              err instanceof Error ? err.message : "Delete failed";
          }
        });
    });
  }

  quotaForm?.addEventListener("submit", (e) => {
    e.preventDefault();
    const mb = Number(quotaMbInput?.value);
    if (!Number.isFinite(mb) || mb < 1) return;
    void assetsOrbit
      .call("setSetting", {
        key: "quota_bytes",
        value: String(Math.round(mb * 1024 * 1024)),
      })
      .then(() => {
        location.reload();
      })
      .catch((err: unknown) => {
        if (statusEl) {
          statusEl.textContent =
            err instanceof Error ? err.message : "Quota update failed";
        }
      });
  });
}
