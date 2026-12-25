import { connectOrbSignals } from "@harrhy/orbit/client";
import type { SiteOrbMethods, SiteOrbViews } from "@harrhy/teacms/site-orb";
import type { LiveImageGesture } from "../prose-plugins.ts";

export type TeaCmsEphemeral = {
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

export function createSiteOrbClient(
  siteId: string,
  peerId: string = crypto.randomUUID(),
) {
  const wsProto = window.location.protocol === "https:" ? "wss:" : "ws:";
  const wsUrl = `${wsProto}//${window.location.host}/api/site/ws?site=${encodeURIComponent(siteId)}&peerId=${encodeURIComponent(peerId)}`;
  return connectOrbSignals<SiteOrbViews, TeaCmsEphemeral, SiteOrbMethods>(
    wsUrl,
  );
}

export type SiteOrbClient = ReturnType<typeof createSiteOrbClient>;

const PEER_PALETTE = [
  "#2f6fed",
  "#d946ef",
  "#0ea5e9",
  "#16a34a",
  "#ea580c",
  "#e11d48",
];

export function pickPeerColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return PEER_PALETTE[Math.abs(hash) % PEER_PALETTE.length]!;
}

export function isMobileViewport(): boolean {
  return window.matchMedia("(max-width: 52rem)").matches;
}

export function buildLivePageUrl(
  publicOrigin: string,
  routePath: string,
): string {
  const clean = routePath.replace(/^\/+|\/+$/g, "") || "home";
  const pathname = clean === "home" ? "/" : `/${clean}`;
  return publicOrigin ? `${publicOrigin}${pathname}` : pathname;
}

const ASSET_HERO_VT_NAME = "teacms-asset-hero";

export function supportsAssetViewTransition(): boolean {
  return (
    typeof document.startViewTransition === "function" &&
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export function findAssetCardMediaEl(assetName: string): HTMLElement | null {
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

export function clearAllAssetHeroVtNames(): void {
  for (const el of document.querySelectorAll<HTMLElement>(
    "[data-vt-hero='true']",
  )) {
    el.style.viewTransitionName = "";
    delete el.dataset.vtHero;
  }
}

export function markAssetHeroVt(el: HTMLElement | null): void {
  if (!el) return;
  el.style.viewTransitionName = ASSET_HERO_VT_NAME;
  el.dataset.vtHero = "true";
}

export function applyImageGestureToContainer(
  container: HTMLElement | null,
  frameSelector: string,
  gesture: LiveImageGesture,
  peerColor?: string,
): void {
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

export function clearRemotePeerOutlines(container: HTMLElement | null): void {
  if (!container) return;
  for (const el of Array.from(
    container.querySelectorAll<HTMLElement>("[data-remote-peer]"),
  )) {
    el.style.outline = "";
    el.style.outlineOffset = "";
    delete el.dataset.remotePeer;
  }
}

export function morphElement(target: Element, source: Element): void {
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

export function morphChildren(target: Element, source: Element): void {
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

export function hoistStylesAndMorphChildren(
  target: Element,
  html: string,
): void {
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
  morphChildren(target, tpl.content as unknown as Element);
}
