import { css, type Handle } from "remix/component";
import { connectorPath, nodeStyle, type Point } from "./geometry.ts";
import {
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

function getPreview(
  previews: BoardCanvasProps["linkPreviews"],
  url: string,
): BoardLinkPreview | undefined {
  if (!previews) return undefined;
  if (previews instanceof Map) return previews.get(url);
  return (previews as Record<string, BoardLinkPreview>)[url];
}

const rootStyles = css({
  position: "relative",
  flex: "1 1 auto",
  minHeight: 0,
  width: "100%",
  height: "100%",
  overflow: "hidden",
  userSelect: "none",
  touchAction: "none",
  backgroundColor: "var(--hui-canvas, #f4f2ee)",
  backgroundImage:
    "radial-gradient(rgba(29, 27, 25, 0.12) 1px, transparent 1px)",
  backgroundSize: "24px 24px",
  cursor: "grab",
  "&[data-panning='1']": {
    cursor: "grabbing",
  },
  "&[data-connect-mode='1']": {
    cursor: "crosshair",
  },
  "& .hb-world": {
    position: "absolute",
    top: 0,
    left: 0,
    transformOrigin: "0 0",
    willChange: "transform",
  },
  "& .hb-edges": {
    position: "absolute",
    top: 0,
    left: 0,
    overflow: "visible",
    pointerEvents: "none",
    zIndex: 0,
  },
  "& .hb-edge-hit": {
    fill: "none",
    stroke: "transparent",
    strokeWidth: "16",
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
    top: "-26px",
    left: "2px",
    fontSize: "12px",
    fontWeight: 600,
    color: "#57524b",
    padding: "2px 8px",
    borderRadius: "6px",
    background: "rgba(251, 250, 248, 0.92)",
    border: "1px solid rgba(29, 27, 25, 0.1)",
    whiteSpace: "nowrap",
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
  "& .hb-file-fallback": {
    width: "100%",
    height: "100%",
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
  "& .hb-link-img": {
    width: "auto",
    height: "auto",
    maxWidth: "100%",
    maxHeight: "100%",
    minWidth: 0,
    minHeight: 0,
    objectFit: "contain",
    display: "block",
    pointerEvents: "none",
    boxShadow: "0 4px 16px rgba(0, 0, 0, 0.1)",
    borderRadius: "2px",
  },
  "& .hb-link-video": {
    display: "block",
    width: "100%",
    height: "100%",
    minWidth: 0,
    minHeight: 0,
    objectFit: "contain",
    background: "#161816",
    borderRadius: "2px",
    boxShadow: "0 4px 16px rgba(0, 0, 0, 0.14)",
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
  "& .hb-link-site": {
    display: "block",
    fontSize: "11px",
    color: "#6a786d",
    textTransform: "uppercase",
    letterSpacing: "0.04em",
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
  "& .hb-node[data-type='link'][data-selected='1']:has(.hb-link-img)": {
    outline: "none",
  },
  "& .hb-node[data-type='link'][data-selected='1'] .hb-link-img": {
    outline: "2px solid var(--hui-accent, #4b7862)",
    outlineOffset: "2px",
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
      boxShadow: "0 -10px 32px rgba(20, 18, 15, 0.18)",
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
      height: "240px",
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
    padding: "7px 11px",
    borderRadius: "6px",
    border: "1px solid #d5d0c8",
    background: "#fff",
    color: "#1d1b19",
    fontSize: "12.5px",
    fontWeight: 500,
    cursor: "pointer",
    textAlign: "center",
  },
  "& .hb-inspector-btn:hover": {
    background: "#f4f2ee",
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
    height: "360px",
    border: "1px solid #e2e3de",
    borderRadius: "6px",
    background: "#fff",
  },
  "& .hb-inspector-embed[hidden]": {
    display: "none",
  },
});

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
    const preview = getPreview(previews, node.url);
    const site = displaySiteName(node.url, preview?.siteName);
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
        <img
          class="hb-link-img"
          src={preview.imageUrl}
          alt={site}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          draggable={false}
        />
      );
    } else {
      content = (
        <div class="hb-link-fallback">
          <span class="hb-link-site">{site}</span>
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
        mix={rootStyles}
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
        ) : null}
      </div>
    );
  };
}
