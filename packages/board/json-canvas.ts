/**
 * JSON Canvas 1.0 specification codec (https://jsoncanvas.org/spec/1.0/).
 *
 * Pure data structures, parser, serializer, and color helpers with zero
 * storage, auth, or framework dependencies.
 */

export type JsonCanvasSide = "top" | "right" | "bottom" | "left";
export type JsonCanvasEnd = "none" | "arrow";
export type JsonCanvasBackgroundStyle = "cover" | "ratio" | "repeat";

export interface JsonCanvasNodeBase {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  color?: string;
}

export interface JsonCanvasTextNode extends JsonCanvasNodeBase {
  type: "text";
  text: string;
}

export interface JsonCanvasFileNode extends JsonCanvasNodeBase {
  type: "file";
  file: string;
  subpath?: string;
}

export interface JsonCanvasLinkNode extends JsonCanvasNodeBase {
  type: "link";
  url: string;
}

export interface JsonCanvasGroupNode extends JsonCanvasNodeBase {
  type: "group";
  label?: string;
  background?: string;
  backgroundStyle?: JsonCanvasBackgroundStyle;
}

export type JsonCanvasNode =
  | JsonCanvasTextNode
  | JsonCanvasFileNode
  | JsonCanvasLinkNode
  | JsonCanvasGroupNode;

export interface JsonCanvasEdge {
  id: string;
  fromNode: string;
  fromSide?: JsonCanvasSide;
  fromEnd?: JsonCanvasEnd;
  toNode: string;
  toSide?: JsonCanvasSide;
  toEnd?: JsonCanvasEnd;
  color?: string;
  label?: string;
}

export interface JsonCanvasDocument {
  nodes: JsonCanvasNode[];
  edges: JsonCanvasEdge[];
}

export interface BoardLinkPreview {
  url: string;
  title: string;
  description: string;
  imageUrl: string | null;
  videoUrl: string | null;
  siteName: string;
}

/**
 * Standard JSON Canvas 1.0 preset colors ("1"-"6") mapped to warm-neutral UI tones.
 */
export const JSON_CANVAS_PRESET_COLORS: Record<string, string> = {
  "1": "#d14343",
  "2": "#d97706",
  "3": "#ca8a04",
  "4": "#2f855a",
  "5": "#0891b2",
  "6": "#7c3aed",
};

const VALID_SIDES = new Set<JsonCanvasSide>(["top", "right", "bottom", "left"]);
const VALID_ENDS = new Set<JsonCanvasEnd>(["none", "arrow"]);
const VALID_BG_STYLES = new Set<JsonCanvasBackgroundStyle>([
  "cover",
  "ratio",
  "repeat",
]);
const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

export function sanitizeCanvasColor(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (trimmed in JSON_CANVAS_PRESET_COLORS) return trimmed;
  if (HEX_COLOR_RE.test(trimmed)) return trimmed;
  return undefined;
}

export function resolveCanvasColorCss(
  color: string | null | undefined,
): string | undefined {
  if (!color) return undefined;
  return (
    JSON_CANVAS_PRESET_COLORS[color] ??
    (HEX_COLOR_RE.test(color) ? color : undefined)
  );
}

function finiteInt(raw: unknown, fallback: number): number {
  const n = typeof raw === "number" ? raw : Number(raw);
  return Number.isFinite(n) ? Math.round(n) : fallback;
}

function asSide(raw: unknown): JsonCanvasSide | undefined {
  return typeof raw === "string" && VALID_SIDES.has(raw as JsonCanvasSide)
    ? (raw as JsonCanvasSide)
    : undefined;
}

function asEnd(raw: unknown): JsonCanvasEnd | undefined {
  return typeof raw === "string" && VALID_ENDS.has(raw as JsonCanvasEnd)
    ? (raw as JsonCanvasEnd)
    : undefined;
}

function asBgStyle(raw: unknown): JsonCanvasBackgroundStyle | undefined {
  return typeof raw === "string" &&
    VALID_BG_STYLES.has(raw as JsonCanvasBackgroundStyle)
    ? (raw as JsonCanvasBackgroundStyle)
    : undefined;
}

export function parseJsonCanvas(input: unknown): JsonCanvasDocument {
  if (!input || typeof input !== "object") {
    return { nodes: [], edges: [] };
  }
  const obj = input as { nodes?: unknown; edges?: unknown };
  const rawNodes = Array.isArray(obj.nodes) ? obj.nodes : [];
  const rawEdges = Array.isArray(obj.edges) ? obj.edges : [];

  const nodes: JsonCanvasNode[] = [];
  const seenNodeIds = new Set<string>();

  for (const item of rawNodes) {
    if (!item || typeof item !== "object") continue;
    const n = item as Record<string, unknown>;
    const id = typeof n.id === "string" && n.id.trim() ? n.id.trim() : "";
    if (!id || seenNodeIds.has(id)) continue;

    const base: JsonCanvasNodeBase = {
      id,
      x: finiteInt(n.x, 0),
      y: finiteInt(n.y, 0),
      width: Math.max(40, finiteInt(n.width, 280)),
      height: Math.max(40, finiteInt(n.height, 180)),
    };
    const color = sanitizeCanvasColor(n.color);
    if (color) base.color = color;

    if (n.type === "text") {
      nodes.push({
        ...base,
        type: "text",
        text: typeof n.text === "string" ? n.text : "",
      });
      seenNodeIds.add(id);
    } else if (
      n.type === "file" &&
      typeof n.file === "string" &&
      n.file.trim()
    ) {
      const fileNode: JsonCanvasFileNode = {
        ...base,
        type: "file",
        file: n.file.trim(),
      };
      if (typeof n.subpath === "string" && n.subpath.trim()) {
        fileNode.subpath = n.subpath.trim();
      }
      nodes.push(fileNode);
      seenNodeIds.add(id);
    } else if (n.type === "link" && typeof n.url === "string" && n.url.trim()) {
      nodes.push({
        ...base,
        type: "link",
        url: n.url.trim(),
      });
      seenNodeIds.add(id);
    } else if (n.type === "group") {
      const groupNode: JsonCanvasGroupNode = {
        ...base,
        type: "group",
      };
      if (typeof n.label === "string" && n.label.trim()) {
        groupNode.label = n.label;
      }
      if (typeof n.background === "string" && n.background.trim()) {
        groupNode.background = n.background.trim();
      }
      const bgStyle = asBgStyle(n.backgroundStyle);
      if (bgStyle) groupNode.backgroundStyle = bgStyle;
      nodes.push(groupNode);
      seenNodeIds.add(id);
    }
  }

  const edges: JsonCanvasEdge[] = [];
  const seenEdgeIds = new Set<string>();

  for (const item of rawEdges) {
    if (!item || typeof item !== "object") continue;
    const e = item as Record<string, unknown>;
    const id = typeof e.id === "string" && e.id.trim() ? e.id.trim() : "";
    const fromNode = typeof e.fromNode === "string" ? e.fromNode.trim() : "";
    const toNode = typeof e.toNode === "string" ? e.toNode.trim() : "";
    if (!id || seenEdgeIds.has(id) || !fromNode || !toNode) continue;
    if (!seenNodeIds.has(fromNode) || !seenNodeIds.has(toNode)) continue;

    const edge: JsonCanvasEdge = { id, fromNode, toNode };
    const fromSide = asSide(e.fromSide);
    if (fromSide) edge.fromSide = fromSide;
    const fromEnd = asEnd(e.fromEnd);
    if (fromEnd) edge.fromEnd = fromEnd;
    const toSide = asSide(e.toSide);
    if (toSide) edge.toSide = toSide;
    const toEnd = asEnd(e.toEnd);
    if (toEnd) edge.toEnd = toEnd;
    const color = sanitizeCanvasColor(e.color);
    if (color) edge.color = color;
    if (typeof e.label === "string" && e.label.trim()) edge.label = e.label;

    edges.push(edge);
    seenEdgeIds.add(id);
  }

  return { nodes, edges };
}

export interface StoredCanvasNodeRow {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  color: string | null;
  z_index: number;
  text: string | null;
  file: string | null;
  subpath: string | null;
  url: string | null;
  label: string | null;
  background: string | null;
  background_style: string | null;
}

export interface StoredCanvasEdgeRow {
  id: string;
  from_node: string;
  from_side: string | null;
  from_end: string | null;
  to_node: string;
  to_side: string | null;
  to_end: string | null;
  color: string | null;
  label: string | null;
}

export function serializeBoardToJsonCanvas(
  nodeRows: readonly StoredCanvasNodeRow[],
  edgeRows: readonly StoredCanvasEdgeRow[],
): JsonCanvasDocument {
  const sorted = [...nodeRows].toSorted((a, b) => a.z_index - b.z_index);
  const nodes: JsonCanvasNode[] = [];
  const validIds = new Set<string>();

  for (const row of sorted) {
    const base: JsonCanvasNodeBase = {
      id: row.id,
      x: Math.round(row.x),
      y: Math.round(row.y),
      width: Math.max(40, Math.round(row.width)),
      height: Math.max(40, Math.round(row.height)),
    };
    const color = sanitizeCanvasColor(row.color);
    if (color) base.color = color;

    if (row.type === "text") {
      nodes.push({ ...base, type: "text", text: row.text ?? "" });
      validIds.add(row.id);
    } else if (row.type === "file" && row.file) {
      const node: JsonCanvasFileNode = {
        ...base,
        type: "file",
        file: row.file,
      };
      if (row.subpath) node.subpath = row.subpath;
      nodes.push(node);
      validIds.add(row.id);
    } else if (row.type === "link" && row.url) {
      nodes.push({ ...base, type: "link", url: row.url });
      validIds.add(row.id);
    } else if (row.type === "group") {
      const node: JsonCanvasGroupNode = { ...base, type: "group" };
      if (row.label) node.label = row.label;
      if (row.background) node.background = row.background;
      const bgStyle = asBgStyle(row.background_style);
      if (bgStyle) node.backgroundStyle = bgStyle;
      nodes.push(node);
      validIds.add(row.id);
    }
  }

  const edges: JsonCanvasEdge[] = [];
  for (const row of edgeRows) {
    if (!validIds.has(row.from_node) || !validIds.has(row.to_node)) continue;
    const edge: JsonCanvasEdge = {
      id: row.id,
      fromNode: row.from_node,
      toNode: row.to_node,
    };
    const fromSide = asSide(row.from_side);
    if (fromSide) edge.fromSide = fromSide;
    const fromEnd = asEnd(row.from_end);
    if (fromEnd) edge.fromEnd = fromEnd;
    const toSide = asSide(row.to_side);
    if (toSide) edge.toSide = toSide;
    const toEnd = asEnd(row.to_end);
    if (toEnd) edge.toEnd = toEnd;
    const color = sanitizeCanvasColor(row.color);
    if (color) edge.color = color;
    if (row.label) edge.label = row.label;
    edges.push(edge);
  }

  return { nodes, edges };
}
