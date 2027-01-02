import { css, type Handle } from "remix/component";
import { connectorPath, nodeStyle, type Point } from "./geometry.ts";
import {
  lookupLinkPreview,
  resolveCanvasColorCss,
  type BoardLinkPreview,
  type JsonCanvasDocument,
  type JsonCanvasEdge,
  type JsonCanvasNode,
  type JsonCanvasSide,
} from "./json-canvas.ts";

export interface BoardCanvasProps {
  canvas: JsonCanvasDocument;
  linkPreviews?:
    | ReadonlyMap<string, BoardLinkPreview>
    | Record<string, BoardLinkPreview>;
  readOnly?: boolean;
  boardId?: string;
}

export function isImageFilePath(path: string): boolean {
  return /\.(?:png|jpe?g|gif|webp|avif|svg)(?:\?.*)?$/i.test(path);
}

export function displaySiteName(url: string, siteName?: string): string {
  try {
    const host = new URL(url).hostname.replace(/^www\./, "");
    if (host === "x.com" || host === "twitter.com") return "Twitter";
    return siteName || host;
  } catch {
    return siteName || url;
  }
}

export function isPlayableVideoLink(
  url: string,
  preview?: BoardLinkPreview,
): boolean {
  if (preview?.videoUrl) return true;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname
      .toLowerCase()
      .replace(/\.$/, "")
      .replace(/^(?:www|m|mobile)\./, "");
    if (host === "youtu.be") {
      return parsed.pathname.slice(1).split("/")[0]?.length === 11;
    }
    if (host === "youtube.com") {
      if (parsed.pathname === "/watch") {
        return Boolean(parsed.searchParams.get("v"));
      }
      return /^\/(?:shorts|live|embed)\/[A-Za-z0-9_-]{6,}/.test(
        parsed.pathname,
      );
    }
    if (host === "instagram.com") {
      return /^(?:\/share)?\/(?:reel|reels|tv)\/[A-Za-z0-9_-]+/.test(
        parsed.pathname,
      );
    }
    if (host === "tiktok.com" || host === "vm.tiktok.com") {
      return (
        host === "vm.tiktok.com" ||
        /^\/(?:@[^/]+\/video\/\d+|t\/[A-Za-z0-9_-]+)/.test(parsed.pathname)
      );
    }
    if (host === "vimeo.com") {
      return /^\/\d+/.test(parsed.pathname);
    }
    if (host === "twitch.tv" || host === "clips.twitch.tv") {
      return (
        host === "clips.twitch.tv" ||
        /^\/(?:videos\/\d+|[^/]+\/clip\/[A-Za-z0-9_-]+)/.test(parsed.pathname)
      );
    }
  } catch {
    return false;
  }
  return false;
}

export function anchorForSide(
  node: JsonCanvasNode,
  side?: JsonCanvasSide,
): Point {
  const cx = node.x + node.width / 2;
  const cy = node.y + node.height / 2;
  switch (side) {
    case "top":
      return { x: cx, y: node.y };
    case "bottom":
      return { x: cx, y: node.y + node.height };
    case "left":
      return { x: node.x, y: cy };
    case "right":
      return { x: node.x + node.width, y: cy };
    default:
      return { x: cx, y: cy };
  }
}

export function autoSidesForEdge(
  from: JsonCanvasNode,
  to: JsonCanvasNode,
): { fromSide: JsonCanvasSide; toSide: JsonCanvasSide } {
  const dx = to.x + to.width / 2 - (from.x + from.width / 2);
  const dy = to.y + to.height / 2 - (from.y + from.height / 2);
  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0
      ? { fromSide: "right", toSide: "left" }
      : { fromSide: "left", toSide: "right" };
  }
  return dy >= 0
    ? { fromSide: "bottom", toSide: "top" }
    : { fromSide: "top", toSide: "bottom" };
}

export const boardRootStyles = css({
  position: "relative",
  flex: "1 1 auto",
  minHeight: 0,
  width: "100%",
  height: "100%",
  overflow: "hidden",
  userSelect: "none",
  touchAction: "none",
  backgroundColor: "var(--hui-canvas, #f6f6f4)",
  cursor: "grab",
  "&[data-panning='1']": {
    cursor: "grabbing",
  },
  "&[data-connect-mode='1']": {
    cursor: "crosshair",
  },
  "&[data-connect-mode='1'] .hb-node": {
    cursor: "pointer",
  },
  "& .hb-world": {
    position: "absolute",
    top: 0,
    left: 0,
    transformOrigin: "0 0",
    willChange: "transform",
  },
  "& .hb-overview-layer": {
    position: "absolute",
    pointerEvents: "none",
    userSelect: "none",
    zIndex: 1,
    display: "block",
    imageRendering: "auto",
  },
  "& .hb-edges": {
    position: "absolute",
    top: 0,
    left: 0,
    overflow: "visible",
    pointerEvents: "none",
    zIndex: 1,
  },
  "& .hb-edge-hit": {
    fill: "none",
    stroke: "transparent",
    strokeWidth: "18",
    pointerEvents: "stroke",
    cursor: "pointer",
  },
  "& .hb-edge-path": {
    fill: "none",
    stroke: "#78736c",
    strokeWidth: "2",
    pointerEvents: "none",
  },
  "& .hb-edge-group[data-selected='1'] .hb-edge-path": {
    stroke: "var(--hui-accent, #4b7862)",
    strokeWidth: "2.75",
  },
  "& .hb-edge-label": {
    fontSize: "12px",
    fill: "#4a4641",
    fontFamily: "var(--hui-font-ui, Inter, system-ui, sans-serif)",
    pointerEvents: "none",
  },
  "& .hb-node": {
    position: "absolute",
    boxSizing: "border-box",
    cursor: "grab",
    borderRadius: "4px",
    zIndex: 2,
  },
  "& .hb-node:active": {
    cursor: "grabbing",
  },
  "& .hb-node[data-type='group']": {
    background: "rgba(29, 27, 25, 0.035)",
    border: "1.5px dashed rgba(29, 27, 25, 0.22)",
    borderRadius: "10px",
    zIndex: 0,
  },
  "& .hb-group-label": {
    position: "absolute",
    top: "-24px",
    left: "2px",
    fontSize: "11.5px",
    fontWeight: 500,
    color: "#6a6e67",
    padding: "1px 6px",
    borderRadius: "4px",
    background: "rgba(246, 246, 244, 0.85)",
    whiteSpace: "nowrap",
    opacity: 0.45,
    transition: "opacity 140ms ease",
  },
  "& .hb-node[data-type='group']:hover .hb-group-label, & .hb-node[data-type='group'][data-selected='1'] .hb-group-label":
    {
      opacity: 1,
    },
  "& .hb-node[data-type='file']": {
    display: "grid",
    gridTemplateColumns: "minmax(0, 1fr)",
    gridTemplateRows: "minmax(0, 1fr)",
    placeItems: "center",
  },
  "& .hb-file-img": {
    width: "100%",
    height: "100%",
    minWidth: 0,
    minHeight: 0,
    objectFit: "contain",
    display: "block",
    pointerEvents: "none",
    boxShadow: "0 4px 16px rgba(0, 0, 0, 0.1)",
    borderRadius: "2px",
  },
  "& .hb-file-img:not([src]), & .hb-link-img:not([src])": {
    visibility: "hidden",
  },
  "& .hb-file-fallback": {
    width: "100%",
    height: "100%",
    boxSizing: "border-box",
    display: "grid",
    placeItems: "center",
    padding: "12px",
    background: "#fff",
    border: "1px solid #d8dad5",
    borderRadius: "6px",
    fontSize: "12px",
    color: "#57524b",
    overflowWrap: "anywhere",
    boxShadow: "0 4px 16px rgba(0, 0, 0, 0.07)",
  },
  "& .hb-node[data-type='link']": {
    display: "grid",
    gridTemplateColumns: "minmax(0, 1fr)",
    gridTemplateRows: "minmax(0, 1fr)",
    placeItems: "center",
    overflow: "visible",
  },
  "& .hb-link-media": {
    position: "relative",
    width: "100%",
    height: "100%",
    minWidth: 0,
    minHeight: 0,
    display: "grid",
    placeItems: "center",
  },
  "& .hb-link-img": {
    width: "100%",
    height: "100%",
    minWidth: 0,
    minHeight: 0,
    objectFit: "contain",
    display: "block",
    pointerEvents: "none",
    boxShadow: "0 4px 16px rgba(0, 0, 0, 0.08)",
    borderRadius: "3px",
  },
  "& .hb-media-caption": {
    position: "absolute",
    left: "6px",
    right: "6px",
    bottom: "6px",
    padding: "4px 8px",
    borderRadius: "5px",
    background: "rgba(24, 24, 22, 0.78)",
    color: "#f6f6f4",
    fontSize: "11.5px",
    fontWeight: 500,
    lineHeight: 1.3,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    pointerEvents: "none",
    opacity: 0,
    transform: "translateY(2px)",
    transition: "opacity 140ms ease, transform 140ms ease",
  },
  "& .hb-node:hover .hb-media-caption, & .hb-node[data-selected='1'] .hb-media-caption":
    {
      opacity: 1,
      transform: "none",
    },
  "& .hb-play-badge": {
    position: "absolute",
    top: "50%",
    left: "50%",
    transform: "translate(-50%, -50%)",
    width: "42px",
    height: "42px",
    borderRadius: "999px",
    background: "rgba(20, 18, 15, 0.72)",
    backdropFilter: "blur(4px)",
    border: "1.5px solid rgba(255, 255, 255, 0.36)",
    boxShadow: "0 4px 16px rgba(0, 0, 0, 0.28)",
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    color: "#fff",
    pointerEvents: "none",
    transition: "transform 140ms ease, background 140ms ease",
  },
  "& .hb-node[data-type='link']:hover .hb-play-badge": {
    transform: "translate(-50%, -50%) scale(1.06)",
    background: "rgba(20, 18, 15, 0.84)",
  },
  "& .hb-link-video": {
    display: "block",
    width: "100%",
    height: "100%",
    minWidth: 0,
    minHeight: 0,
    objectFit: "contain",
    background: "#161816",
    borderRadius: "4px",
    boxShadow: "0 4px 16px rgba(0, 0, 0, 0.14)",
    cursor: "grab",
  },
  "& .hb-link-fallback": {
    width: "100%",
    height: "100%",
    padding: "14px",
    boxSizing: "border-box",
    background: "#fff",
    border: "1px solid #d8dad5",
    borderRadius: "6px",
    boxShadow: "0 4px 16px rgba(0, 0, 0, 0.07)",
    overflow: "hidden",
    display: "flex",
    flexDirection: "column",
    gap: "6px",
  },
  "& .hb-link-meta-row": {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "6px",
    opacity: 0,
    transition: "opacity 140ms ease",
  },
  "& .hb-node:hover .hb-link-meta-row, & .hb-node[data-selected='1'] .hb-link-meta-row":
    {
      opacity: 1,
    },
  "& .hb-link-site": {
    display: "block",
    fontSize: "11px",
    color: "#6a786d",
    textTransform: "uppercase",
    letterSpacing: "0.04em",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  "& .hb-link-video-tag": {
    display: "inline-flex",
    alignItems: "center",
    gap: "3px",
    fontSize: "10.5px",
    fontWeight: 600,
    color: "#1d1b19",
    background: "#f1efeb",
    border: "1px solid #dedad3",
    borderRadius: "999px",
    padding: "1px 7px",
    flexShrink: 0,
  },
  "& .hb-link-title": {
    display: "-webkit-box",
    overflow: "hidden",
    WebkitBoxOrient: "vertical",
    WebkitLineClamp: 3,
    fontSize: "15px",
    fontWeight: 600,
    lineHeight: 1.32,
    color: "#1d1b19",
    overflowWrap: "anywhere",
  },
  "& .hb-node[data-loading='1'] .hb-link-fallback": {
    borderColor: "var(--hui-accent, #4b7862)",
    background: "rgba(255, 255, 255, 0.92)",
  },
  "& .hb-link-loading": {
    marginTop: "auto",
    fontSize: "11.5px",
    color: "var(--hui-accent, #4b7862)",
    fontWeight: 500,
  },
  "& .hb-node[data-type='text']": {
    background: "#fff",
    border: "1px solid #d8dad5",
    borderRadius: "6px",
    boxShadow: "0 4px 16px rgba(0, 0, 0, 0.07)",
    padding: "14px 16px",
    overflow: "hidden",
  },
  "& .hb-text-body": {
    fontSize: "13.5px",
    lineHeight: 1.5,
    color: "#1d1b19",
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
    width: "100%",
    height: "100%",
    overflow: "hidden",
  },
  "& .hb-node[data-selected='1']": {
    outline: "2px solid var(--hui-accent, #4b7862)",
    outlineOffset: "2px",
  },
  "& .hb-node[data-selected='1']:not([data-type='group'])": {
    zIndex: 3,
  },
  "& .hb-node[data-connect-source='1']": {
    outline: "2.5px dashed var(--hui-accent, #4b7862)",
    outlineOffset: "3px",
  },
  "& .hb-resize-handle": {
    position: "absolute",
    right: "-5px",
    bottom: "-5px",
    width: "12px",
    height: "12px",
    borderRadius: "2px",
    background: "#fff",
    border: "2px solid var(--hui-accent, #4b7862)",
    cursor: "nwse-resize",
    opacity: 0,
    pointerEvents: "none",
    zIndex: 5,
  },
  "& .hb-node[data-selected='1'] .hb-resize-handle": {
    opacity: 1,
    pointerEvents: "auto",
  },
  "@media (pointer: coarse)": {
    "& .hb-resize-handle": {
      width: "24px",
      height: "24px",
      right: "-10px",
      bottom: "-10px",
      borderRadius: "6px",
      boxShadow: "0 2px 6px rgba(0, 0, 0, 0.18)",
    },
  },
  "& .hb-connect-banner": {
    position: "absolute",
    top: "12px",
    left: "50%",
    transform: "translateX(-50%)",
    zIndex: 28,
    display: "inline-flex",
    alignItems: "center",
    gap: "10px",
    padding: "7px 10px 7px 14px",
    borderRadius: "999px",
    background: "#1d1b19",
    color: "#fff",
    fontSize: "12.5px",
    fontWeight: 500,
    boxShadow: "0 8px 24px rgba(20, 18, 15, 0.22)",
    maxWidth: "calc(100% - 24px)",
    whiteSpace: "nowrap",
  },
  "& .hb-connect-banner[hidden]": {
    display: "none",
  },
  "& .hb-connect-cancel": {
    appearance: "none",
    border: "1px solid rgba(255, 255, 255, 0.24)",
    background: "rgba(255, 255, 255, 0.12)",
    color: "#fff",
    borderRadius: "999px",
    padding: "3px 10px",
    fontSize: "11.5px",
    fontWeight: 600,
    cursor: "pointer",
  },
  "& .hb-connect-cancel:hover": {
    background: "rgba(255, 255, 255, 0.22)",
  },
  "& .hb-dropzone": {
    position: "absolute",
    inset: "12px",
    zIndex: 35,
    borderRadius: "12px",
    border: "2px dashed var(--hui-accent, #4b7862)",
    background: "rgba(75, 120, 98, 0.1)",
    backdropFilter: "blur(2px)",
    display: "grid",
    placeItems: "center",
    opacity: 0,
    pointerEvents: "none",
    transition: "opacity 120ms ease",
  },
  "& .hb-dropzone span": {
    padding: "10px 18px",
    borderRadius: "999px",
    background: "rgba(251, 250, 248, 0.96)",
    border: "1px solid var(--hui-accent, #4b7862)",
    color: "#1d1b19",
    fontSize: "13.5px",
    fontWeight: 600,
    boxShadow: "0 8px 24px rgba(20, 18, 15, 0.12)",
  },
  "&[data-drop-active='1'] .hb-dropzone": {
    opacity: 1,
  },
  "& .hb-inspector": {
    position: "absolute",
    top: "12px",
    right: "12px",
    bottom: "12px",
    width: "320px",
    maxWidth: "calc(100% - 24px)",
    background: "rgba(251, 250, 248, 0.96)",
    backdropFilter: "blur(8px)",
    border: "1px solid var(--hui-border, #dedad3)",
    borderRadius: "10px",
    boxShadow: "0 10px 32px rgba(20, 18, 15, 0.12)",
    display: "flex",
    flexDirection: "column",
    zIndex: 30,
    userSelect: "text",
    cursor: "default",
    overflow: "hidden",
  },
  "@media (max-width: 820px)": {
    "& .hb-file-img, & .hb-file-fallback, & .hb-link-media, & .hb-link-video, & .hb-link-card, & .hb-text-body":
      {
        boxShadow: "none",
      },
    "& .hb-link-play": {
      backdropFilter: "none",
      boxShadow: "none",
    },
    "& .hb-inspector": {
      top: "auto",
      left: 0,
      right: 0,
      bottom: 0,
      width: "100%",
      maxWidth: "100%",
      maxHeight: "62dvh",
      borderRadius: "14px 14px 0 0",
      borderLeft: "none",
      borderRight: "none",
      borderBottom: "none",
      backdropFilter: "none",
      background: "var(--hui-surface, #fbfaf8)",
      boxShadow: "0 -4px 16px rgba(20, 18, 15, 0.14)",
      paddingBottom: "env(safe-area-inset-bottom, 0px)",
    },
    "& .hb-inspector-head": {
      padding: "12px 16px",
    },
    "& .hb-inspector-close": {
      width: "36px",
      height: "36px",
      fontSize: "22px",
      display: "inline-flex",
      alignItems: "center",
      justifyContent: "center",
    },
    "& .hb-inspector-input, & .hb-inspector-textarea": {
      fontSize: "16px",
    },
    "& .hb-swatch": {
      width: "30px",
      height: "30px",
    },
    "& .hb-inspector-btn, & .hb-inspector-danger": {
      padding: "10px 14px",
      fontSize: "14px",
    },
    "& .hb-inspector-preview": {
      maxHeight: "180px",
    },
    "& .hb-inspector-embed": {
      height: "280px",
    },
    "& .hb-inspector-embed[data-aspect='wide']": {
      height: "190px",
    },
  },
  "& .hb-inspector[hidden]": {
    display: "none",
  },
  "& .hb-inspector-head": {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    padding: "10px 14px",
    borderBottom: "1px solid var(--hui-border, #e7e4df)",
    fontSize: "12px",
    fontWeight: 600,
    letterSpacing: "0.04em",
    textTransform: "uppercase",
    color: "#6b665f",
  },
  "& .hb-inspector-close": {
    appearance: "none",
    background: "transparent",
    border: "none",
    color: "#6b665f",
    fontSize: "18px",
    lineHeight: 1,
    padding: "2px 6px",
    borderRadius: "6px",
    cursor: "pointer",
  },
  "& .hb-inspector-close:hover": {
    background: "rgba(29, 27, 25, 0.06)",
    color: "#1d1b19",
  },
  "& .hb-inspector-body": {
    flex: "1 1 auto",
    overflowY: "auto",
    overflowX: "hidden",
    padding: "14px",
    display: "flex",
    flexDirection: "column",
    gap: "12px",
    fontSize: "13px",
    color: "#1d1b19",
  },
  "& .hb-inspector-preview": {
    width: "100%",
    maxHeight: "240px",
    objectFit: "contain",
    borderRadius: "6px",
    background: "#f1efeb",
    display: "block",
  },
  "& .hb-inspector-video": {
    width: "100%",
    maxHeight: "260px",
    borderRadius: "6px",
    background: "#161816",
    display: "block",
  },
  "& .hb-inspector-actions": {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "8px",
    flexWrap: "wrap",
  },
  "& .hb-inspector-open": {
    display: "inline-flex",
    alignItems: "center",
    gap: "4px",
    fontSize: "12.5px",
    fontWeight: 500,
    color: "var(--hui-accent, #4b7862)",
    textDecoration: "none",
  },
  "& .hb-inspector-open:hover": {
    textDecoration: "underline",
  },
  "& .hb-inspector-title": {
    margin: 0,
    fontSize: "15px",
    fontWeight: 600,
    lineHeight: 1.35,
    overflowWrap: "anywhere",
  },
  "& .hb-inspector-desc": {
    margin: 0,
    fontSize: "13px",
    lineHeight: 1.5,
    color: "#515650",
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
  },
  "& .hb-inspector-field": {
    display: "flex",
    flexDirection: "column",
    gap: "5px",
  },
  "& .hb-inspector-label": {
    fontSize: "11px",
    fontWeight: 600,
    letterSpacing: "0.04em",
    textTransform: "uppercase",
    color: "#6b665f",
  },
  "& .hb-inspector-props": {
    display: "flex",
    flexDirection: "column",
    gap: "6px",
    paddingTop: "10px",
    borderTop: "1px solid #e7e4df",
  },
  "& .hb-inspector-row": {
    display: "flex",
    justifyContent: "space-between",
    gap: "10px",
    fontSize: "12px",
    color: "#6b665f",
  },
  "& .hb-inspector-row strong": {
    color: "#1d1b19",
    fontWeight: 500,
  },
  "& .hb-inspector-textarea": {
    width: "100%",
    minHeight: "140px",
    boxSizing: "border-box",
    padding: "10px",
    borderRadius: "6px",
    border: "1px solid #d5d0c8",
    background: "#fff",
    fontFamily: "inherit",
    fontSize: "13px",
    lineHeight: 1.5,
    resize: "vertical",
  },
  "& .hb-inspector-input": {
    width: "100%",
    boxSizing: "border-box",
    padding: "7px 10px",
    borderRadius: "6px",
    border: "1px solid #d5d0c8",
    background: "#fff",
    fontFamily: "inherit",
    fontSize: "13px",
  },
  "& .hb-inspector-swatches": {
    display: "flex",
    gap: "6px",
    flexWrap: "wrap",
  },
  "& .hb-swatch": {
    width: "22px",
    height: "22px",
    borderRadius: "999px",
    border: "2px solid transparent",
    cursor: "pointer",
    padding: 0,
  },
  "& .hb-swatch[data-active='1']": {
    borderColor: "#1d1b19",
    transform: "scale(1.08)",
  },
  "& .hb-inspector-btn": {
    appearance: "none",
    padding: "6px 11px",
    borderRadius: "6px",
    border: "1px solid #d5d0c8",
    background: "#fff",
    color: "#1d1b19",
    fontSize: "12.5px",
    fontWeight: 500,
    cursor: "pointer",
    textAlign: "center",
  },
  "& .hb-inspector-btn:hover:not(:disabled)": {
    background: "#f4f2ee",
  },
  "& .hb-inspector-btn:disabled": {
    opacity: 0.6,
    cursor: "wait",
  },
  "& .hb-inspector-danger": {
    appearance: "none",
    marginTop: "6px",
    padding: "7px 11px",
    borderRadius: "6px",
    border: "1px solid rgba(180, 35, 24, 0.25)",
    background: "transparent",
    color: "#b42318",
    fontSize: "12.5px",
    fontWeight: 500,
    cursor: "pointer",
  },
  "& .hb-inspector-danger:hover": {
    background: "rgba(180, 35, 24, 0.06)",
  },
  "& .hb-inspector-embed": {
    width: "100%",
    height: "380px",
    boxSizing: "border-box",
    display: "block",
    border: "1px solid #e2e3de",
    borderRadius: "6px",
    background: "#fff",
  },
  "& .hb-inspector-embed[data-aspect='wide']": {
    height: "196px",
  },
  "& .hb-inspector-embed[hidden]": {
    display: "none",
  },
});

function renderStaticPlayBadge() {
  return (
    <span class="hb-play-badge" aria-hidden="true">
      <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
        <path d="M5.2 3.4a.8.8 0 0 1 1.22-.68l6.4 4.6a.8.8 0 0 1 0 1.36l-6.4 4.6A.8.8 0 0 1 5.2 12.6V3.4Z" />
      </svg>
    </span>
  );
}

function renderStaticNode(
  node: JsonCanvasNode,
  previews: BoardCanvasProps["linkPreviews"],
  readOnly: boolean,
) {
  const accent = resolveCanvasColorCss(node.color);
  const pos = nodeStyle(node);
  const styleParts = [
    `left:${pos.left}`,
    `top:${pos.top}`,
    `width:${pos.width}`,
    `height:${pos.height}`,
  ];
  if (accent && node.type === "text") {
    styleParts.push(`border-left:4px solid ${accent}`);
  } else if (accent && node.type === "group") {
    styleParts.push(`border-color:${accent}`);
  }

  let content;
  if (node.type === "group") {
    content = node.label ? (
      <span class="hb-group-label">{node.label}</span>
    ) : null;
  } else if (node.type === "file") {
    content = isImageFilePath(node.file) ? (
      <img
        class="hb-file-img"
        src={node.file}
        alt={node.file.split("/").pop() ?? "image"}
        loading="lazy"
        decoding="async"
        draggable={false}
      />
    ) : (
      <div class="hb-file-fallback">
        {node.file.split("/").pop() ?? node.file}
      </div>
    );
  } else if (node.type === "link") {
    const preview = lookupLinkPreview(previews, node.url);
    const site = displaySiteName(node.url, preview?.siteName);
    const playable = isPlayableVideoLink(node.url, preview);
    if (preview?.videoUrl) {
      content = (
        <video
          class="hb-link-video"
          src={preview.videoUrl}
          poster={preview.imageUrl ?? undefined}
          controls
          playsInline
          preload="none"
          aria-label={`${site} video`}
        />
      );
    } else if (preview?.imageUrl) {
      content = (
        <div class="hb-link-media">
          <img
            class="hb-link-img"
            src={preview.imageUrl}
            alt={site}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            draggable={false}
          />
          {playable ? renderStaticPlayBadge() : null}
        </div>
      );
    } else {
      content = (
        <div class="hb-link-fallback">
          <div class="hb-link-meta-row">
            <span class="hb-link-site">{site}</span>
            {playable ? <span class="hb-link-video-tag">▶ Video</span> : null}
          </div>
          <strong class="hb-link-title">
            {site === "Twitter"
              ? "Post"
              : preview?.title || node.url.replace(/^https?:\/\//, "")}
          </strong>
        </div>
      );
    }
  } else {
    content = <div class="hb-text-body">{node.text}</div>;
  }

  return (
    <div
      key={node.id}
      class="hb-node"
      data-node-id={node.id}
      data-type={node.type}
      style={styleParts.join(";")}
    >
      {content}
      {!readOnly ? (
        <div class="hb-resize-handle" data-resize={node.id} />
      ) : null}
    </div>
  );
}

function renderStaticEdge(
  edge: JsonCanvasEdge,
  nodeMap: ReadonlyMap<string, JsonCanvasNode>,
) {
  const from = nodeMap.get(edge.fromNode);
  const to = nodeMap.get(edge.toNode);
  if (!from || !to) return null;
  const fallback = autoSidesForEdge(from, to);
  const p1 = anchorForSide(from, edge.fromSide ?? fallback.fromSide);
  const p2 = anchorForSide(to, edge.toSide ?? fallback.toSide);
  const d = connectorPath(p1, p2);
  const stroke = resolveCanvasColorCss(edge.color);
  return (
    <g key={edge.id} class="hb-edge-group" data-edge-id={edge.id}>
      <path class="hb-edge-hit" d={d} />
      <path
        class="hb-edge-path"
        d={d}
        style={stroke ? `stroke:${stroke}` : undefined}
        marker-end={edge.toEnd !== "none" ? "url(#hb-arrow)" : undefined}
      />
      {edge.label ? (
        <text
          class="hb-edge-label"
          x={String((p1.x + p2.x) / 2)}
          y={String((p1.y + p2.y) / 2 - 6)}
          text-anchor="middle"
        >
          {edge.label}
        </text>
      ) : null}
    </g>
  );
}

export function BoardCanvas(handle: Handle<BoardCanvasProps>) {
  return () => {
    const props = handle.props;
    const readOnly = Boolean(props.readOnly);
    const nodeMap = new Map(props.canvas.nodes.map((n) => [n.id, n]));
    return (
      <div
        mix={boardRootStyles}
        data-board-root
        data-board-id={props.boardId ?? ""}
        data-readonly={readOnly ? "1" : "0"}
      >
        <div class="hb-world" data-board-world>
          <svg
            class="hb-edges"
            data-board-edges
            width="1"
            height="1"
            aria-hidden="true"
          >
            <defs>
              <marker
                id="hb-arrow"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="#78736c" />
              </marker>
            </defs>
            {props.canvas.edges.map((edge) => renderStaticEdge(edge, nodeMap))}
          </svg>
          <div data-board-nodes>
            {props.canvas.nodes.map((node) =>
              renderStaticNode(node, props.linkPreviews, readOnly),
            )}
          </div>
        </div>
        {!readOnly ? (
          <div data-board-overlays>
            <div class="hb-connect-banner" data-board-connect-banner hidden>
              <span data-board-connect-text>
                Connect mode: click first item
              </span>
              <button
                type="button"
                class="hb-connect-cancel"
                data-board-connect-cancel
              >
                Cancel
              </button>
            </div>
            <div class="hb-dropzone" data-board-dropzone aria-hidden="true">
              <span>Drop images to add to board</span>
            </div>
            <aside class="hb-inspector" data-board-inspector hidden>
              <div class="hb-inspector-head">
                <span data-board-inspector-kind>Item</span>
                <button
                  type="button"
                  class="hb-inspector-close"
                  data-board-inspector-close
                  aria-label="Close inspector"
                >
                  ×
                </button>
              </div>
              <div class="hb-inspector-body" data-board-inspector-body />
            </aside>
          </div>
        ) : null}
      </div>
    );
  };
}
