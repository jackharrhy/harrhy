import type { Box, Point } from "@harrhy/canvas/geometry";
import { BRANDS } from "@harrhy/orbit/brand";
import type {
  TelemetryGeoPulse,
  TelemetryTopologyNode,
  TelemetryTopologySnapshot,
} from "../store.ts";

export const NODE_WIDTH = 204;
const NODE_HEIGHT = 60;
const NODE_ROW_GAP = 86;

const TIER_COLUMNS: ReadonlyArray<{
  tier: TelemetryTopologyNode["tier"];
  x: number;
  label: string;
}> = [
  { tier: "edge", x: 24, label: "EDGE" },
  { tier: "app", x: 284, label: "APPS / SITES" },
  { tier: "orb", x: 548, label: "DURABLE ORBS" },
  { tier: "storage", x: 812, label: "R2 / EXTERNAL" },
];

const TIER_X: Record<TelemetryTopologyNode["tier"], number> = {
  edge: 24,
  app: 284,
  orb: 548,
  storage: 812,
  external: 812,
};

const TIER_COLOR: Record<TelemetryTopologyNode["tier"], string> = {
  edge: "#475569",
  app: "#1d4ed8",
  orb: "#0284c7",
  storage: "#059669",
  external: "#7c3aed",
};

export const TIER_TAG: Record<TelemetryTopologyNode["tier"], string> = {
  edge: "EDGE",
  app: "APP",
  orb: "ORB",
  storage: "R2",
  external: "EXT",
};

function isPale(hex: string): boolean {
  const n = Number.parseInt(hex.slice(1), 16);
  return (
    0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) >
    170
  );
}

export function nodeCardTheme(node: TelemetryTopologyNode): {
  emoji: string | null;
  color: string;
  accent: string;
} {
  const brand = BRANDS[node.id] ?? null;
  const color = brand?.color ?? TIER_COLOR[node.tier] ?? "#1f2937";
  const accent =
    node.errors > 0
      ? "#dc2626"
      : isPale(color)
        ? `color-mix(in srgb, ${color} 55%, #1f2937)`
        : color;
  return {
    emoji: brand?.emoji ?? null,
    color,
    accent,
  };
}

export function pulseRgb(pulse: TelemetryGeoPulse): [number, number, number] {
  if (pulse.outcome === "error") return [0.94, 0.27, 0.27];
  if (pulse.outcome === "degraded") return [0.96, 0.62, 0.04];
  if (pulse.kind === "pageview" || pulse.kind === "vitals") {
    return [0.06, 0.72, 0.51];
  }
  return [0.23, 0.51, 0.96];
}

export function pulseHex(pulse: TelemetryGeoPulse): string {
  if (pulse.outcome === "error") return "#ef4444";
  if (pulse.outcome === "degraded") return "#f59e0b";
  if (pulse.kind === "pageview" || pulse.kind === "vitals") return "#10b981";
  return "#3b82f6";
}

export function edgeAnchors(a: Box, b: Box): { start: Point; end: Point } {
  const aCenterX = a.x + a.width / 2;
  const bCenterX = b.x + b.width / 2;
  if (bCenterX >= aCenterX) {
    return {
      start: { x: a.x + a.width, y: a.y + a.height / 2 },
      end: { x: b.x, y: b.y + b.height / 2 },
    };
  }
  return {
    start: { x: a.x, y: a.y + a.height / 2 },
    end: { x: b.x + b.width, y: b.y + b.height / 2 },
  };
}

export function evalConnectorPoint(start: Point, end: Point, t: number): Point {
  const midX = (start.x + end.x) / 2;
  const u = 1 - t;
  const u2 = u * u;
  const u3 = u2 * u;
  const t2 = t * t;
  const t3 = t2 * t;
  return {
    x: u3 * start.x + 3 * u2 * t * midX + 3 * u * t2 * midX + t3 * end.x,
    y: u3 * start.y + 3 * u2 * t * start.y + 3 * u * t2 * end.y + t3 * end.y,
  };
}

export function streamHrefForNode(
  node: TelemetryTopologyNode,
  windowId: string,
): string {
  if (node.id.startsWith("do:")) return `/orbs/${encodeURIComponent(node.id)}`;
  if (node.id === "edge") {
    return `/stream?window=${encodeURIComponent(windowId)}`;
  }
  if (node.tier === "app") {
    const colon = node.id.indexOf(":");
    if (colon > 0) {
      const site = node.id.slice(colon + 1);
      return `/stream?site=${encodeURIComponent(site)}&window=${encodeURIComponent(windowId)}`;
    }
    return `/stream?service=${encodeURIComponent(node.id)}&window=${encodeURIComponent(windowId)}`;
  }
  return `/stream?q=${encodeURIComponent(node.id)}&window=${encodeURIComponent(windowId)}`;
}

export interface ComputedTopologyLayout {
  boxes: Map<string, Box>;
  tierColumns: ReadonlyArray<{ x: number; label: string }>;
}

export function computeTopologyLayout(
  topo: TelemetryTopologySnapshot,
  manualPositions: ReadonlyMap<string, Point>,
  mode: "system" | "observed",
): ComputedTopologyLayout {
  const boxes = new Map<string, Box>();

  if (mode === "system") {
    const MAX_ROWS = 8;
    const COL_GAP = NODE_WIDTH + 40;
    const tierColumns: Array<{ x: number; label: string }> = [];
    let x = 24;

    for (const col of TIER_COLUMNS) {
      const members = topo.nodes
        .filter((n) =>
          col.tier === "storage"
            ? n.tier === "storage" || n.tier === "external"
            : n.tier === col.tier,
        )
        .toSorted(
          (a, b) =>
            (a.tier === b.tier ? 0 : a.tier === "storage" ? -1 : 1) ||
            a.label.localeCompare(b.label),
        );
      if (members.length === 0) continue;
      const cols = Math.ceil(members.length / MAX_ROWS);
      const rows = Math.ceil(members.length / cols);
      const colHeight = (rows - 1) * NODE_ROW_GAP + NODE_HEIGHT;
      const startY =
        48 +
        Math.round(
          ((MAX_ROWS - 1) * NODE_ROW_GAP + NODE_HEIGHT - colHeight) / 2,
        );
      members.forEach((n, idx) => {
        const manual = manualPositions.get(n.id);
        boxes.set(n.id, {
          x: manual ? manual.x : x + Math.floor(idx / rows) * COL_GAP,
          y: manual ? manual.y : startY + (idx % rows) * NODE_ROW_GAP,
          width: NODE_WIDTH,
          height: NODE_HEIGHT,
        });
      });
      tierColumns.push({
        x: x + ((cols - 1) * COL_GAP) / 2,
        label: col.label,
      });
      x += cols * COL_GAP + 40;
    }

    return { boxes, tierColumns };
  }

  const byCol = new Map<number, TelemetryTopologyNode[]>();
  for (const node of topo.nodes) {
    const col = TIER_X[node.tier] ?? 316;
    const arr = byCol.get(col) ?? [];
    arr.push(node);
    byCol.set(col, arr);
  }

  const maxRows = Math.max(...[...byCol.values()].map((arr) => arr.length), 1);
  const totalHeight = maxRows * NODE_ROW_GAP;

  for (const [x, nodes] of byCol) {
    const sorted = nodes.toSorted((a, b) => b.requests - a.requests);
    const colHeight = (sorted.length - 1) * NODE_ROW_GAP + NODE_HEIGHT;
    const startY = 48 + Math.round((totalHeight - colHeight) / 2);
    sorted.forEach((n, idx) => {
      const manual = manualPositions.get(n.id);
      boxes.set(n.id, {
        x: manual ? manual.x : x,
        y: manual ? manual.y : startY + idx * NODE_ROW_GAP,
        width: NODE_WIDTH,
        height: NODE_HEIGHT,
      });
    });
  }

  return { boxes, tierColumns: TIER_COLUMNS };
}
