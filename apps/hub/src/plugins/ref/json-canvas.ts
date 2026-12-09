import type { RefEdgeRow, RefNodeRow } from "./orb.ts";

/**
 * JSON Canvas 1.0 specification types and pure codec.
 * @see https://jsoncanvas.org/spec/1.0/
 */

type CanvasSide = "top" | "right" | "bottom" | "left";
type CanvasEnd = "none" | "arrow";
type CanvasBackgroundStyle = "cover" | "ratio" | "repeat";

interface JsonCanvasNodeBase {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  color?: string;
}

interface JsonCanvasTextNode extends JsonCanvasNodeBase {
  type: "text";
  text: string;
}

interface JsonCanvasFileNode extends JsonCanvasNodeBase {
  type: "file";
  file: string;
  subpath?: string;
}

interface JsonCanvasLinkNode extends JsonCanvasNodeBase {
  type: "link";
  url: string;
}

interface JsonCanvasGroupNode extends JsonCanvasNodeBase {
  type: "group";
  label?: string;
  background?: string;
  backgroundStyle?: CanvasBackgroundStyle;
}

export type JsonCanvasNode =
  | JsonCanvasTextNode
  | JsonCanvasFileNode
  | JsonCanvasLinkNode
  | JsonCanvasGroupNode;

interface JsonCanvasEdge {
  id: string;
  fromNode: string;
  fromSide?: CanvasSide;
  fromEnd?: CanvasEnd;
  toNode: string;
  toSide?: CanvasSide;
  toEnd?: CanvasEnd;
  color?: string;
  label?: string;
}

export interface JsonCanvasDocument {
  nodes: JsonCanvasNode[];
  edges: JsonCanvasEdge[];
}

const VALID_SIDES = new Set<CanvasSide>(["top", "right", "bottom", "left"]);
const VALID_ENDS = new Set<CanvasEnd>(["none", "arrow"]);
const VALID_BG_STYLES = new Set<CanvasBackgroundStyle>([
  "cover",
  "ratio",
  "repeat",
]);
const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const PRESET_COLOR_RE = /^[1-6]$/;

export function sanitizeCanvasColor(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (PRESET_COLOR_RE.test(trimmed) || HEX_COLOR_RE.test(trimmed)) {
    return trimmed;
  }
  return undefined;
}

export function resolveCanvasColorCss(color?: string | null): string | null {
  if (!color) return null;
  switch (color) {
    case "1":
      return "#d64545";
    case "2":
      return "#d97724";
    case "3":
      return "#c99a1e";
    case "4":
      return "#2e8b57";
    case "5":
      return "#2b8a9e";
    case "6":
      return "#7c5cbf";
    default:
      return HEX_COLOR_RE.test(color) ? color : null;
  }
}

function toInt(value: unknown, fallback: number): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.round(value);
  }
  return fallback;
}

function parseSide(value: unknown): CanvasSide | undefined {
  return typeof value === "string" && VALID_SIDES.has(value as CanvasSide)
    ? (value as CanvasSide)
    : undefined;
}

function parseEnd(value: unknown): CanvasEnd | undefined {
  return typeof value === "string" && VALID_ENDS.has(value as CanvasEnd)
    ? (value as CanvasEnd)
    : undefined;
}

function parseBgStyle(value: unknown): CanvasBackgroundStyle | undefined {
  return typeof value === "string" &&
    VALID_BG_STYLES.has(value as CanvasBackgroundStyle)
    ? (value as CanvasBackgroundStyle)
    : undefined;
}

/**
 * Parses and validates an untrusted JSON Canvas 1.0 document.
 * Drops malformed nodes or edges referencing missing nodes rather than crashing.
 */
export function parseJsonCanvas(raw: unknown): JsonCanvasDocument {
  if (!raw || typeof raw !== "object") {
    throw new Error("Invalid JSON Canvas document: expected an object.");
  }
  const obj = raw as Record<string, unknown>;
  const rawNodes = Array.isArray(obj.nodes) ? obj.nodes : [];
  const rawEdges = Array.isArray(obj.edges) ? obj.edges : [];

  const nodes: JsonCanvasNode[] = [];
  const seenNodeIds = new Set<string>();

  for (const item of rawNodes) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === "string" ? rec.id.trim() : "";
    if (!id || seenNodeIds.has(id)) continue;

    const base: JsonCanvasNodeBase = {
      id,
      x: toInt(rec.x, 0),
      y: toInt(rec.y, 0),
      width: Math.max(80, toInt(rec.width, 280)),
      height: Math.max(48, toInt(rec.height, 160)),
    };
    const color = sanitizeCanvasColor(rec.color);
    if (color) base.color = color;

    if (rec.type === "text" && typeof rec.text === "string") {
      nodes.push({ ...base, type: "text", text: rec.text });
      seenNodeIds.add(id);
    } else if (
      rec.type === "file" &&
      typeof rec.file === "string" &&
      rec.file.trim()
    ) {
      const node: JsonCanvasFileNode = {
        ...base,
        type: "file",
        file: rec.file.trim(),
      };
      if (typeof rec.subpath === "string" && rec.subpath.startsWith("#")) {
        node.subpath = rec.subpath;
      }
      nodes.push(node);
      seenNodeIds.add(id);
    } else if (
      rec.type === "link" &&
      typeof rec.url === "string" &&
      rec.url.trim()
    ) {
      nodes.push({ ...base, type: "link", url: rec.url.trim() });
      seenNodeIds.add(id);
    } else if (rec.type === "group") {
      const node: JsonCanvasGroupNode = { ...base, type: "group" };
      if (typeof rec.label === "string" && rec.label.trim()) {
        node.label = rec.label.trim();
      }
      if (typeof rec.background === "string" && rec.background.trim()) {
        node.background = rec.background.trim();
      }
      const bgStyle = parseBgStyle(rec.backgroundStyle);
      if (bgStyle) node.backgroundStyle = bgStyle;
      nodes.push(node);
      seenNodeIds.add(id);
    }
  }

  const edges: JsonCanvasEdge[] = [];
  const seenEdgeIds = new Set<string>();
  for (const item of rawEdges) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === "string" ? rec.id.trim() : "";
    const fromNode =
      typeof rec.fromNode === "string" ? rec.fromNode.trim() : "";
    const toNode = typeof rec.toNode === "string" ? rec.toNode.trim() : "";
    if (!id || seenEdgeIds.has(id)) continue;
    if (!seenNodeIds.has(fromNode) || !seenNodeIds.has(toNode)) continue;

    const edge: JsonCanvasEdge = { id, fromNode, toNode };
    const fromSide = parseSide(rec.fromSide);
    if (fromSide) edge.fromSide = fromSide;
    const fromEnd = parseEnd(rec.fromEnd);
    if (fromEnd) edge.fromEnd = fromEnd;
    const toSide = parseSide(rec.toSide);
    if (toSide) edge.toSide = toSide;
    const toEnd = parseEnd(rec.toEnd);
    if (toEnd) edge.toEnd = toEnd;
    const color = sanitizeCanvasColor(rec.color);
    if (color) edge.color = color;
    if (typeof rec.label === "string" && rec.label.trim()) {
      edge.label = rec.label.trim();
    }
    edges.push(edge);
    seenEdgeIds.add(id);
  }

  return { nodes, edges };
}

/**
 * Serializes SQLite `ref_nodes` + `ref_edges` rows into a pure JSON Canvas 1.0 document.
 * Nodes are ordered by `z_index ASC` (first = back, last = front per spec).
 */
export function serializeBoardToJsonCanvas(
  rows: readonly RefNodeRow[],
  edgeRows: readonly RefEdgeRow[],
): JsonCanvasDocument {
  const sortedNodes = rows.toSorted(
    (a, b) => a.z_index - b.z_index || a.id.localeCompare(b.id),
  );
  const nodes: JsonCanvasNode[] = [];
  const validNodeIds = new Set<string>();

  for (const row of sortedNodes) {
    const base: JsonCanvasNodeBase = {
      id: row.id,
      x: Math.round(row.x),
      y: Math.round(row.y),
      width: Math.round(row.width),
      height: Math.round(row.height),
    };
    const color = sanitizeCanvasColor(row.color);
    if (color) base.color = color;

    if (row.type === "text") {
      nodes.push({ ...base, type: "text", text: row.text ?? "" });
      validNodeIds.add(row.id);
    } else if (row.type === "file" && row.file) {
      const node: JsonCanvasFileNode = {
        ...base,
        type: "file",
        file: row.file,
      };
      if (row.subpath) node.subpath = row.subpath;
      nodes.push(node);
      validNodeIds.add(row.id);
    } else if (row.type === "link" && row.url) {
      nodes.push({ ...base, type: "link", url: row.url });
      validNodeIds.add(row.id);
    } else if (row.type === "group") {
      const node: JsonCanvasGroupNode = { ...base, type: "group" };
      if (row.label) node.label = row.label;
      if (row.background) node.background = row.background;
      const bgStyle = parseBgStyle(row.background_style);
      if (bgStyle) node.backgroundStyle = bgStyle;
      nodes.push(node);
      validNodeIds.add(row.id);
    }
  }

  const edges: JsonCanvasEdge[] = [];
  for (const row of edgeRows) {
    if (!validNodeIds.has(row.from_node) || !validNodeIds.has(row.to_node)) {
      continue;
    }
    const edge: JsonCanvasEdge = {
      id: row.id,
      fromNode: row.from_node,
      toNode: row.to_node,
    };
    const fromSide = parseSide(row.from_side);
    if (fromSide) edge.fromSide = fromSide;
    const fromEnd = parseEnd(row.from_end);
    if (fromEnd) edge.fromEnd = fromEnd;
    const toSide = parseSide(row.to_side);
    if (toSide) edge.toSide = toSide;
    const toEnd = parseEnd(row.to_end);
    if (toEnd) edge.toEnd = toEnd;
    const color = sanitizeCanvasColor(row.color);
    if (color) edge.color = color;
    if (row.label) edge.label = row.label;
    edges.push(edge);
  }

  return { nodes, edges };
}
