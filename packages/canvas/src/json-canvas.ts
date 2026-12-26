/**
 * JSON Canvas 1.0 specification codec (https://jsoncanvas.org/spec/1.0/).
 *
 * Pure data structures, parser, serializer, and color helpers with zero
 * storage, auth, or framework dependencies.
 */

import { parseHttpUrl, sanitizeHttpUrl } from "@harrhy/orbit/std";

export const MAX_CANVAS_NODES = 2_000;
export const MAX_CANVAS_EDGES = 2_000;
export const MAX_CANVAS_NODE_TEXT_LENGTH = 16_384;
export const MAX_CANVAS_LABEL_LENGTH = 500;
export const MAX_CANVAS_ID_LENGTH = 200;
export const MAX_CANVAS_URL_LENGTH = 2_048;

const SAFE_SAME_ORIGIN_PATH_RE = /^\/(?!\/|\\)/;

function hasAsciiControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

export function sanitizeCanvasAssetUrl(
  raw: string | null | undefined,
): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (
    !trimmed ||
    trimmed.length > MAX_CANVAS_URL_LENGTH ||
    hasAsciiControlChars(trimmed)
  ) {
    return null;
  }
  if (SAFE_SAME_ORIGIN_PATH_RE.test(trimmed)) {
    try {
      const parsed = new URL(trimmed, "https://example.invalid");
      return parsed.origin === "https://example.invalid" ? trimmed : null;
    } catch {
      return null;
    }
  }
  return sanitizeHttpUrl(trimmed, { maxLength: MAX_CANVAS_URL_LENGTH });
}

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

const GLOBAL_TRACKING_PARAMS = new Set([
  "avpt",
  "dclid",
  "fbclid",
  "gbraid",
  "gclid",
  "igsh",
  "igshid",
  "li_fat_id",
  "mc_cid",
  "mc_eid",
  "mkt_tok",
  "msclkid",
  "oly_anon_id",
  "oly_enc_id",
  "ref_src",
  "ref_url",
  "spm",
  "ttclid",
  "twclid",
  "vero_id",
  "wbraid",
  "wickedid",
  "yclid",
  "_hsenc",
  "_hsmi",
]);

const HOST_TRACKING_PARAMS: Record<string, ReadonlySet<string>> = {
  "instagram.com": new Set(["__a", "__d", "hl"]),
  "x.com": new Set(["s", "t", "src"]),
  "twitter.com": new Set(["s", "t", "src"]),
  "youtube.com": new Set(["si", "pp", "feature", "ab_channel"]),
  "youtu.be": new Set(["si", "pp", "feature"]),
  "tiktok.com": new Set([
    "_t",
    "_r",
    "is_from_webapp",
    "sender_device",
    "checksum",
    "sec_uid",
    "share_app_id",
    "share_author_id",
    "share_link_id",
  ]),
  "reddit.com": new Set(["rdt", "share_id"]),
  "spotify.com": new Set(["si", "nd"]),
};

export function stripTrackingSearchParams(url: URL): void {
  const host = url.hostname
    .toLowerCase()
    .replace(/\.$/, "")
    .replace(/^(?:www|m|mobile)\./, "");
  const hostParams = HOST_TRACKING_PARAMS[host];
  for (const key of Array.from(url.searchParams.keys())) {
    const lower = key.toLowerCase();
    if (
      lower.startsWith("utm_") ||
      GLOBAL_TRACKING_PARAMS.has(lower) ||
      hostParams?.has(lower)
    ) {
      url.searchParams.delete(key);
    }
  }
}

export function cleanLinkUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return "";
  const url = parseHttpUrl(trimmed);
  if (!url) return trimmed;
  url.hash = "";
  stripTrackingSearchParams(url);
  return url.href;
}

export function canonicalPreviewUrlKey(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return "";
  const url = parseHttpUrl(trimmed);
  if (!url) return trimmed;
  let host = url.hostname
    .toLowerCase()
    .replace(/\.$/, "")
    .replace(/^www\./, "");
  if (
    host === "twitter.com" ||
    host === "mobile.twitter.com" ||
    host === "m.twitter.com"
  ) {
    host = "x.com";
  } else if (host === "m.youtube.com") {
    host = "youtube.com";
  } else if (host === "m.instagram.com") {
    host = "instagram.com";
  }
  url.hostname = host;
  url.hash = "";
  stripTrackingSearchParams(url);
  url.searchParams.sort();

  if (host === "instagram.com") {
    const reelsMatch = /^\/reels\/([A-Za-z0-9_-]+)\/?$/.exec(url.pathname);
    if (reelsMatch) {
      url.pathname = `/reel/${reelsMatch[1]}`;
    }
  }

  if (url.pathname.length > 1) {
    url.pathname = url.pathname.replace(/\/+$/, "") || "/";
  }
  return url.href;
}

export function sanitizePreviewImageUrl(
  imageUrl: string | null | undefined,
): string | null {
  if (typeof imageUrl !== "string") return null;
  const trimmed = imageUrl.trim();
  if (!trimmed || trimmed.startsWith("/previews/")) return null;
  return sanitizeCanvasAssetUrl(trimmed);
}

export function sanitizePreviewVideoUrl(
  videoUrl: string | null | undefined,
): string | null {
  if (typeof videoUrl !== "string") return null;
  const trimmed = videoUrl.trim();
  if (!trimmed || trimmed.startsWith("/previews/")) return null;
  return sanitizeCanvasAssetUrl(trimmed);
}

function normalizePreviewEntry(preview: BoardLinkPreview): BoardLinkPreview {
  const sanitizedImage = sanitizePreviewImageUrl(preview.imageUrl);
  const sanitizedVideo = sanitizePreviewVideoUrl(preview.videoUrl);
  return sanitizedImage === preview.imageUrl &&
    sanitizedVideo === preview.videoUrl
    ? preview
    : { ...preview, imageUrl: sanitizedImage, videoUrl: sanitizedVideo };
}

export function lookupLinkPreview(
  previews:
    | ReadonlyMap<string, BoardLinkPreview>
    | Record<string, BoardLinkPreview>
    | undefined,
  url: string,
): BoardLinkPreview | undefined {
  if (!previews || !url) return undefined;
  if (previews instanceof Map) {
    const exact = previews.get(url);
    if (exact) return normalizePreviewEntry(exact);
    const key = canonicalPreviewUrlKey(url);
    const byCanonical = previews.get(key);
    if (byCanonical) return normalizePreviewEntry(byCanonical);
    for (const [k, v] of previews) {
      if (canonicalPreviewUrlKey(k) === key) return normalizePreviewEntry(v);
    }
    return undefined;
  }

  const record = previews as Record<string, BoardLinkPreview>;
  if (Object.hasOwn(record, url) && record[url]) {
    return normalizePreviewEntry(record[url]!);
  }
  const key = canonicalPreviewUrlKey(url);
  if (Object.hasOwn(record, key) && record[key]) {
    return normalizePreviewEntry(record[key]!);
  }
  for (const [k, v] of Object.entries(record)) {
    if (v && canonicalPreviewUrlKey(k) === key) {
      return normalizePreviewEntry(v);
    }
  }
  return undefined;
}

export function fitMediaDimensions(
  naturalWidth: number,
  naturalHeight: number,
  options?: {
    maxWidth?: number;
    maxHeight?: number;
    targetArea?: number;
    minWidth?: number;
    minHeight?: number;
  },
): { width: number; height: number } {
  if (
    !Number.isFinite(naturalWidth) ||
    !Number.isFinite(naturalHeight) ||
    naturalWidth <= 0 ||
    naturalHeight <= 0
  ) {
    return { width: 300, height: 180 };
  }
  const maxWidth = options?.maxWidth ?? 320;
  const maxHeight = options?.maxHeight ?? 420;
  const targetArea = options?.targetArea ?? 76_800;
  const minWidth = options?.minWidth ?? 96;
  const minHeight = options?.minHeight ?? 72;

  const scale = Math.min(
    maxWidth / naturalWidth,
    maxHeight / naturalHeight,
    Math.sqrt(targetArea / (naturalWidth * naturalHeight)),
  );
  return {
    width: Math.max(minWidth, Math.round(naturalWidth * scale)),
    height: Math.max(minHeight, Math.round(naturalHeight * scale)),
  };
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
  const maxRawNodeScan = MAX_CANVAS_NODES * 4;

  for (
    let idx = 0;
    idx < rawNodes.length &&
    idx < maxRawNodeScan &&
    nodes.length < MAX_CANVAS_NODES;
    idx++
  ) {
    const item = rawNodes[idx];
    if (!item || typeof item !== "object") continue;
    const n = item as Record<string, unknown>;
    const id =
      typeof n.id === "string" && n.id.trim()
        ? n.id.trim().slice(0, MAX_CANVAS_ID_LENGTH)
        : "";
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
        text:
          typeof n.text === "string"
            ? n.text.slice(0, MAX_CANVAS_NODE_TEXT_LENGTH)
            : "",
      });
      seenNodeIds.add(id);
    } else if (n.type === "file" && typeof n.file === "string") {
      const safeFile = sanitizeCanvasAssetUrl(n.file);
      if (!safeFile) continue;
      const fileNode: JsonCanvasFileNode = {
        ...base,
        type: "file",
        file: safeFile,
      };
      if (typeof n.subpath === "string" && n.subpath.trim()) {
        fileNode.subpath = n.subpath.trim().slice(0, MAX_CANVAS_LABEL_LENGTH);
      }
      nodes.push(fileNode);
      seenNodeIds.add(id);
    } else if (n.type === "link" && typeof n.url === "string") {
      const safeUrl = sanitizeHttpUrl(n.url, {
        maxLength: MAX_CANVAS_URL_LENGTH,
      });
      if (!safeUrl) continue;
      nodes.push({
        ...base,
        type: "link",
        url: safeUrl,
      });
      seenNodeIds.add(id);
    } else if (n.type === "group") {
      const groupNode: JsonCanvasGroupNode = {
        ...base,
        type: "group",
      };
      if (typeof n.label === "string" && n.label.trim()) {
        groupNode.label = n.label.slice(0, MAX_CANVAS_LABEL_LENGTH);
      }
      if (typeof n.background === "string") {
        const safeBg = sanitizeCanvasAssetUrl(n.background);
        if (safeBg) groupNode.background = safeBg;
      }
      const bgStyle = asBgStyle(n.backgroundStyle);
      if (bgStyle) groupNode.backgroundStyle = bgStyle;
      nodes.push(groupNode);
      seenNodeIds.add(id);
    }
  }

  const edges: JsonCanvasEdge[] = [];
  const seenEdgeIds = new Set<string>();
  const maxRawEdgeScan = MAX_CANVAS_EDGES * 4;

  for (
    let idx = 0;
    idx < rawEdges.length &&
    idx < maxRawEdgeScan &&
    edges.length < MAX_CANVAS_EDGES;
    idx++
  ) {
    const item = rawEdges[idx];
    if (!item || typeof item !== "object") continue;
    const e = item as Record<string, unknown>;
    const id =
      typeof e.id === "string" && e.id.trim()
        ? e.id.trim().slice(0, MAX_CANVAS_ID_LENGTH)
        : "";
    const fromNode =
      typeof e.fromNode === "string"
        ? e.fromNode.trim().slice(0, MAX_CANVAS_ID_LENGTH)
        : "";
    const toNode =
      typeof e.toNode === "string"
        ? e.toNode.trim().slice(0, MAX_CANVAS_ID_LENGTH)
        : "";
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
    if (typeof e.label === "string" && e.label.trim()) {
      edge.label = e.label.slice(0, MAX_CANVAS_LABEL_LENGTH);
    }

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
    if (nodes.length >= MAX_CANVAS_NODES) break;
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
      nodes.push({
        ...base,
        type: "text",
        text: (row.text ?? "").slice(0, MAX_CANVAS_NODE_TEXT_LENGTH),
      });
      validIds.add(row.id);
    } else if (row.type === "file" && row.file) {
      const safeFile = sanitizeCanvasAssetUrl(row.file);
      if (!safeFile) continue;
      const node: JsonCanvasFileNode = {
        ...base,
        type: "file",
        file: safeFile,
      };
      if (row.subpath) {
        node.subpath = row.subpath.slice(0, MAX_CANVAS_LABEL_LENGTH);
      }
      nodes.push(node);
      validIds.add(row.id);
    } else if (row.type === "link" && row.url) {
      const safeUrl = sanitizeHttpUrl(row.url, {
        maxLength: MAX_CANVAS_URL_LENGTH,
      });
      if (!safeUrl) continue;
      nodes.push({ ...base, type: "link", url: safeUrl });
      validIds.add(row.id);
    } else if (row.type === "group") {
      const node: JsonCanvasGroupNode = { ...base, type: "group" };
      if (row.label) node.label = row.label.slice(0, MAX_CANVAS_LABEL_LENGTH);
      const safeBg = sanitizeCanvasAssetUrl(row.background);
      if (safeBg) node.background = safeBg;
      const bgStyle = asBgStyle(row.background_style);
      if (bgStyle) node.backgroundStyle = bgStyle;
      nodes.push(node);
      validIds.add(row.id);
    }
  }

  const edges: JsonCanvasEdge[] = [];
  for (const row of edgeRows) {
    if (edges.length >= MAX_CANVAS_EDGES) break;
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
    if (row.label) edge.label = row.label.slice(0, MAX_CANVAS_LABEL_LENGTH);
    edges.push(edge);
  }

  return { nodes, edges };
}
