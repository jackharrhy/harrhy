import {
  connectorPath,
  nodeStyle,
  type Box,
  type Point,
} from "@harrhy/canvas/geometry";
import { attachViewport } from "@harrhy/canvas/viewport";
import { connectOrbSignals } from "@harrhy/orbit/client";
import { effect } from "@harrhy/orbit/signal";
import { bindDomainSwitcher } from "@harrhy/ui/client";
import createGlobe, { type Arc, type Marker } from "cobe";
import { BRANDS } from "../brand.gen.ts";
import type { TelemetryEventRow } from "../otlp.ts";
import type {
  SourcePolicyRow,
  TelemetryGeoPulse,
  VisitorPlace,
  TelemetryTopologyNode,
  TelemetryTopologySnapshot,
} from "../store.ts";

interface TelemetryOrbViews extends Record<string, unknown> {
  recent: TelemetryEventRow[];
  policies: SourcePolicyRow[];
}

const NODE_WIDTH = 204;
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

function isPale(hex: string): boolean {
  const n = Number.parseInt(hex.slice(1), 16);
  return (
    0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) >
    170
  );
}

function brandOf(id: string) {
  return BRANDS[id] ?? null;
}

const TIER_TAG: Record<TelemetryTopologyNode["tier"], string> = {
  edge: "EDGE",
  app: "APP",
  orb: "ORB",
  storage: "R2",
  external: "EXT",
};

function gearShort(gear: string): string {
  if (gear === "sneeze") return "1·SNZ";
  if (gear === "cruise") return "2·CRS";
  if (gear === "eco") return "3·ECO";
  if (gear === "shed") return "4·SHD";
  return gear.toUpperCase();
}

function pulseRgb(pulse: TelemetryGeoPulse): [number, number, number] {
  if (pulse.outcome === "error") return [0.94, 0.27, 0.27];
  if (pulse.outcome === "degraded") return [0.96, 0.62, 0.04];
  if (pulse.kind === "pageview" || pulse.kind === "vitals") {
    return [0.06, 0.72, 0.51];
  }
  return [0.23, 0.51, 0.96];
}

function pulseHex(pulse: TelemetryGeoPulse): string {
  if (pulse.outcome === "error") return "#ef4444";
  if (pulse.outcome === "degraded") return "#f59e0b";
  if (pulse.kind === "pageview" || pulse.kind === "vitals") return "#10b981";
  return "#3b82f6";
}

function prettyJson(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

function escHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function edgeAnchors(a: Box, b: Box): { start: Point; end: Point } {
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

function evalConnectorPoint(start: Point, end: Point, t: number): Point {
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

/** The System view (`/`) draws the whole model; Map & Globe only observed traffic. */
const isSystemView = () => document.body.dataset.telemetryView === "system";

function streamHrefForNode(
  node: TelemetryTopologyNode,
  windowId: string,
): string {
  if (node.id.startsWith("do:")) return `/orbs/${encodeURIComponent(node.id)}`;
  if (node.id === "edge")
    return `/stream?window=${encodeURIComponent(windowId)}`;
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

const isMobileViewport = () => window.matchMedia("(max-width: 52rem)").matches;

// 1. Studio sidebar collapse + mobile drawer
function initSidebar(): void {
  const toggleBtn = document.getElementById("studio-sidebar-toggle");
  const workspace = document.getElementById("telemetry-workspace");
  const sidebar = document.getElementById("telemetry-sidebar");
  const backdrop = document.getElementById("studio-sidebar-backdrop");
  if (!toggleBtn || !workspace || !sidebar || !backdrop) return;

  function setDrawer(open: boolean) {
    sidebar!.dataset.open = String(open);
    backdrop!.dataset.open = String(open);
  }

  toggleBtn.addEventListener("click", () => {
    if (isMobileViewport()) {
      setDrawer(sidebar.dataset.open !== "true");
    } else {
      const collapsed = workspace.dataset.sidebarCollapsed === "true";
      workspace.dataset.sidebarCollapsed = collapsed ? "false" : "true";
    }
  });

  backdrop.addEventListener("click", () => setDrawer(false));
  bindDomainSwitcher(document);
}

// 2. Slide-over event / span inspector
function initInspector(): {
  open: (title: string, traceId: string, rawJson: string) => void;
  isOpen: () => boolean;
  close: () => void;
} {
  const drawer = document.getElementById("telemetry-inspector");
  const titleEl = document.getElementById("telemetry-inspector-title");
  const bodyEl = document.getElementById("telemetry-inspector-body");
  const closeBtn = document.getElementById("telemetry-inspector-close");

  function isOpen(): boolean {
    return drawer?.dataset.open === "true";
  }

  function close() {
    if (drawer) drawer.dataset.open = "false";
  }

  function open(title: string, traceId: string, rawJson: string) {
    if (!drawer || !titleEl || !bodyEl) return;
    titleEl.textContent = title || "Event Inspector";
    const traceLink = traceId
      ? `<div style="margin-bottom:0.65rem"><a href="/traces/${encodeURIComponent(traceId)}" style="font-weight:600">Open trace waterfall (${escHtml(traceId.slice(0, 16))}…)</a></div>`
      : "";
    bodyEl.innerHTML = `${traceLink}<pre>${escHtml(prettyJson(rawJson))}</pre>`;
    drawer.dataset.open = "true";
  }

  closeBtn?.addEventListener("click", close);

  document.addEventListener("click", (e) => {
    const target = e.target as HTMLElement | null;
    if (!target || target.closest("[data-stop-inspect='true']")) return;
    const row = target.closest<HTMLElement>("[data-event-row='true']");
    if (!row) return;
    open(
      row.dataset.eventTitle ?? "Event",
      row.dataset.eventTrace ?? "",
      row.dataset.eventJson ?? "{}",
    );
  });

  return { open, isOpen, close };
}

function syncPaneExpandButton(paneId: string, expanded: boolean): void {
  const btn = document.querySelector<HTMLButtonElement>(
    `[data-pane-expand="${CSS.escape(paneId)}"]`,
  );
  if (!btn) return;
  btn.setAttribute("aria-expanded", String(expanded));
  const icon = btn.querySelector<HTMLElement>("[data-expand-icon]");
  const label = btn.querySelector<HTMLElement>("[data-expand-label]");
  if (icon) icon.textContent = expanded ? "⤡" : "⤢";
  if (label) label.textContent = expanded ? "Collapse" : "Expand";
}

// 3. Full-view pane expand / collapse controller
function initPaneExpand(
  onPaneChange: (paneId: string, expanded: boolean) => void,
): { collapseAll: () => boolean } {
  const backdrop = document.getElementById("telemetry-pane-backdrop");
  let activePaneId: string | null = null;

  function setPaneExpanded(paneId: string, expanded: boolean) {
    const pane = document.querySelector<HTMLElement>(
      `[data-pane="${CSS.escape(paneId)}"]`,
    );
    if (!pane) return;

    if (expanded && activePaneId && activePaneId !== paneId) {
      setPaneExpanded(activePaneId, false);
    }

    pane.dataset.expanded = String(expanded);
    syncPaneExpandButton(paneId, expanded);
    activePaneId = expanded ? paneId : null;

    if (backdrop) backdrop.dataset.open = String(Boolean(activePaneId));
    document.body.style.overflow = activePaneId ? "hidden" : "";

    requestAnimationFrame(() => {
      onPaneChange(paneId, expanded);
    });
  }

  function collapseAll(): boolean {
    if (!activePaneId) return false;
    setPaneExpanded(activePaneId, false);
    return true;
  }

  for (const btn of document.querySelectorAll<HTMLButtonElement>(
    "[data-pane-expand]",
  )) {
    btn.addEventListener("click", () => {
      const paneId = btn.dataset.paneExpand;
      if (!paneId) return;
      const pane = document.querySelector<HTMLElement>(
        `[data-pane="${CSS.escape(paneId)}"]`,
      );
      const next = pane?.dataset.expanded !== "true";
      setPaneExpanded(paneId, next);
    });
  }

  backdrop?.addEventListener("click", () => {
    collapseAll();
  });

  return { collapseAll };
}

// 4. Live cobe v2 3D WebGL Globe (with dynamic resize for full-view expand)
function initGlobe(): {
  pushPulses: (pulses: TelemetryGeoPulse[]) => void;
  resize: () => void;
} {
  const canvas = document.getElementById(
    "telemetry-globe",
  ) as HTMLCanvasElement | null;
  const calloutsEl = document.getElementById("telemetry-globe-callouts");
  const seedScript = document.getElementById("telemetry-initial-pulses");
  const placesScript = document.getElementById("telemetry-initial-places");
  if (!canvas) return { pushPulses: () => {}, resize: () => {} };

  // Places over the window are the steady layer; live pulses arc over them.
  let edge: [number, number] | null = null;
  let places: VisitorPlace[] = [];
  try {
    const seed = JSON.parse(placesScript?.textContent || "{}") as {
      edge?: [number, number] | null;
      places?: VisitorPlace[];
    };
    edge = seed.edge ?? null;
    places = seed.places ?? [];
  } catch {
    places = [];
  }
  const busiest = Math.max(1, ...places.map((p) => p.requests));
  const placeMarkers: Marker[] = places.map((p) => ({
    location: [p.lat, p.lng],
    size: 0.025 + 0.075 * (Math.log1p(p.requests) / Math.log1p(busiest)),
    color: p.bots > p.requests / 2 ? [0.55, 0.58, 0.64] : [0.35, 0.78, 0.66],
  }));

  let pulses: TelemetryGeoPulse[] = [];
  if (seedScript?.textContent) {
    try {
      pulses = JSON.parse(seedScript.textContent) as TelemetryGeoPulse[];
    } catch {
      pulses = [];
    }
  }

  let phi = 1.85;
  let theta = 0.28;
  let dragging = false;
  let pointerX = 0;
  let pointerY = 0;
  let rafId = 0;
  let currentSize = 0;

  function buildGlobeData(): { markers: Marker[]; arcs: Arc[] } {
    const recent = pulses.slice(0, 32);
    const markers: Marker[] = [...placeMarkers];
    if (edge)
      markers.push({ location: edge, size: 0.07, color: [0.95, 0.96, 0.99] });
    const arcs: Arc[] = [];

    for (const p of recent) {
      const from: [number, number] = [p.from[0] ?? 0, p.from[1] ?? 0];
      const to: [number, number] = [p.to[0] ?? 0, p.to[1] ?? 0];
      const rgb = pulseRgb(p);
      markers.push({
        location: from,
        size: 0.045,
        color: rgb,
      });
      const dist = Math.hypot(from[0] - to[0], from[1] - to[1]);
      if (dist > 0.25) {
        arcs.push({
          from,
          to,
          color: rgb,
        });
      }
    }
    return { markers, arcs };
  }

  function renderCallouts() {
    if (!calloutsEl) return;
    const latest = pulses.slice(0, 5);
    calloutsEl.innerHTML = latest
      .map((p) => {
        const dot = pulseHex(p);
        const label = [
          p.siteId || p.service,
          p.path,
          p.city ? `${p.city} → ${p.colo}` : p.colo,
        ]
          .filter(Boolean)
          .join(" · ");
        return `<span title="${escHtml(label)}" style="display:inline-flex;align-items:center;gap:0.35rem;max-width:100%;padding:0.18rem 0.5rem;border-radius:999px;background:rgba(255,255,255,0.07);border:1px solid rgba(255,255,255,0.14);font-family:monospace;font-size:0.68rem;color:#e5e7eb;overflow:hidden"><span style="flex-shrink:0;width:6px;height:6px;border-radius:99px;background:${dot}"></span><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escHtml(label)}</span></span>`;
      })
      .join("");
  }

  let globe: ReturnType<typeof createGlobe> | null = null;

  function mountGlobe(force = false) {
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const size = Math.max(260, Math.round(rect.width || 420));
    if (!force && globe && Math.abs(size - currentSize) < 6) return;
    currentSize = size;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);
    globe?.destroy();
    globe = null;
    try {
      const initial = buildGlobeData();
      globe = createGlobe(canvas, {
        devicePixelRatio: dpr,
        width: Math.round(size * dpr),
        height: Math.round(size * dpr),
        phi,
        theta,
        dark: 1,
        diffuse: 1.5,
        mapSamples: 16000,
        mapBrightness: 9,
        mapBaseBrightness: 0.14,
        baseColor: [0.24, 0.3, 0.44],
        markerColor: [0.06, 0.72, 0.51],
        glowColor: [0.16, 0.24, 0.42],
        arcColor: [0.28, 0.58, 0.98],
        arcWidth: 0.9,
        arcHeight: 0.34,
        markerElevation: 0.03,
        markers: initial.markers,
        arcs: initial.arcs,
      });
    } catch {
      // WebGL unavailable in headless/software environments - keep callouts functional
    }
  }

  mountGlobe(true);
  renderCallouts();

  const ro =
    typeof ResizeObserver !== "undefined"
      ? new ResizeObserver(() => mountGlobe(false))
      : null;
  if (ro && canvas.parentElement) {
    ro.observe(canvas.parentElement);
  }

  canvas.addEventListener("pointerdown", (e) => {
    dragging = true;
    pointerX = e.clientX;
    pointerY = e.clientY;
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    const dx = e.clientX - pointerX;
    const dy = e.clientY - pointerY;
    pointerX = e.clientX;
    pointerY = e.clientY;
    phi += dx * 0.008;
    theta = Math.max(-0.9, Math.min(1.1, theta + dy * 0.006));
  });
  const stopDrag = () => {
    dragging = false;
  };
  canvas.addEventListener("pointerup", stopDrag);
  canvas.addEventListener("pointercancel", stopDrag);

  function tick() {
    if (!dragging) {
      phi += 0.0032;
    }
    if (globe) {
      const data = buildGlobeData();
      globe.update({ phi, theta, markers: data.markers, arcs: data.arcs });
    }
    rafId = requestAnimationFrame(tick);
  }
  rafId = requestAnimationFrame(tick);

  window.addEventListener("pagehide", () => {
    cancelAnimationFrame(rafId);
    ro?.disconnect();
    globe?.destroy();
  });

  return {
    pushPulses(incoming: TelemetryGeoPulse[]) {
      if (incoming.length === 0) return;
      pulses = [...incoming, ...pulses].slice(0, 64);
      renderCallouts();
    },
    resize() {
      mountGlobe(true);
    },
  };
}

// 5. Live Infrastructure Topology Board powered by @harrhy/canvas
function initTopology(): {
  refresh: () => Promise<void>;
  flashPulse: (pulse: TelemetryGeoPulse) => void;
  fit: () => void;
} {
  const viewport = document.getElementById("telemetry-topology-viewport");
  const world = document.getElementById("telemetry-topology-world");
  const tiersEl = document.getElementById("telemetry-topology-tiers");
  const edgesSvg = document.getElementById("telemetry-topology-edges");
  const nodesEl = document.getElementById("telemetry-topology-nodes");
  const seedScript = document.getElementById("telemetry-initial-topology");
  const countsEl = document.getElementById("telemetry-topo-counts");
  const zoomPctEl = document.getElementById("telemetry-topo-zoom-pct");
  const fitBtn = document.getElementById("telemetry-topo-fit");
  const zoomInBtn = document.getElementById("telemetry-topo-zoom-in");
  const zoomOutBtn = document.getElementById("telemetry-topo-zoom-out");
  const resetBtn = document.getElementById("telemetry-topo-reset");

  if (!viewport || !world || !tiersEl || !edgesSvg || !nodesEl) {
    return {
      refresh: async () => {},
      flashPulse: () => {},
      fit: () => {},
    };
  }

  const controller = new AbortController();
  const { signal } = controller;

  let topo: TelemetryTopologySnapshot = {
    sinceMs: 0,
    nodes: [],
    edges: [],
  };
  if (seedScript?.textContent) {
    try {
      topo = JSON.parse(seedScript.textContent) as TelemetryTopologySnapshot;
    } catch {
      // Keep empty
    }
  }

  const SVG_NS = "http://www.w3.org/2000/svg";
  const boxes = new Map<string, Box>();
  const manualPositions = new Map<string, Point>();
  let selectedNodeId: string | null = null;
  let hasFittedOnce = false;
  let isDraggingNode = false;
  let pendingRefresh = false;

  const edgesGroup = document.createElementNS(SVG_NS, "g");
  edgesGroup.id = "telemetry-topo-edges-layer";
  const pulsesGroup = document.createElementNS(SVG_NS, "g");
  pulsesGroup.id = "telemetry-topo-pulses";
  edgesSvg.replaceChildren(edgesGroup, pulsesGroup);

  const camera = attachViewport(viewport, world, {
    wheelMode: () => "zoom",
    signal,
    onView: () => {
      const { scale, offsetX, offsetY } = camera.camera;
      if (zoomPctEl) {
        zoomPctEl.textContent = `${Math.round(scale * 100)}%`;
      }
      const gridStep = Math.max(10, Math.round(24 * scale));
      viewport.style.backgroundSize = `${gridStep}px ${gridStep}px`;
      viewport.style.backgroundPosition = `${offsetX}px ${offsetY}px`;
    },
  });

  /** Tier columns as drawn; the System view wraps tall tiers into several. */
  let tierColumns: { x: number; label: string }[] = [...TIER_COLUMNS];

  function computeLayout() {
    if (isSystemView()) {
      computeWrappedLayout();
      return;
    }
    tierColumns = [...TIER_COLUMNS];
    const byCol = new Map<number, TelemetryTopologyNode[]>();
    for (const node of topo.nodes) {
      const col = TIER_X[node.tier] ?? 316;
      const arr = byCol.get(col) ?? [];
      arr.push(node);
      byCol.set(col, arr);
    }

    const maxRows = Math.max(
      ...[...byCol.values()].map((arr) => arr.length),
      1,
    );
    const totalHeight = maxRows * NODE_ROW_GAP;

    boxes.clear();
    for (const [x, nodes] of byCol) {
      // The System view keeps a stable order so live counts don't reshuffle it.
      const sorted = isSystemView()
        ? nodes.toSorted((a, b) => a.label.localeCompare(b.label))
        : nodes.toSorted((a, b) => b.requests - a.requests);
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
  }

  function computeWrappedLayout() {
    const MAX_ROWS = 8;
    const COL_GAP = NODE_WIDTH + 40;
    boxes.clear();
    tierColumns = [];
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
  }

  function renderTierHeaders() {
    if (!tiersEl) return;
    tiersEl.innerHTML = tierColumns
      .map(
        (col) =>
          `<div style="position:absolute;left:${col.x}px;top:14px;width:${NODE_WIDTH}px;text-align:center;font-family:var(--hui-font-ui, sans-serif);font-size:10px;font-weight:700;letter-spacing:0.09em;color:#94a3b8;user-select:none">${col.label}</div>`,
      )
      .join("");
  }

  function renderEdges() {
    const frag = document.createDocumentFragment();
    for (const e of topo.edges) {
      const a = boxes.get(e.from);
      const b = boxes.get(e.to);
      if (!a || !b) continue;
      const { start, end } = edgeAnchors(a, b);
      const d = connectorPath(start, end);
      const isHighlighted =
        !selectedNodeId || e.from === selectedNodeId || e.to === selectedNodeId;
      const stroke =
        e.errors > 0
          ? "#dc2626"
          : selectedNodeId && isHighlighted
            ? "#2563eb"
            : "#94a3b8";
      const idle = e.requests === 0;
      const width = idle
        ? 1.1
        : Math.min(3.5, Math.max(1.4, Math.log2(e.requests + 1)));
      const opacity = !isHighlighted ? "0.2" : idle ? "0.55" : "0.85";
      const label = `${e.requests} · ${e.p95Ms}ms`;
      const labelW = Math.max(48, label.length * 5.6 + 12);
      const mid = evalConnectorPoint(start, end, 0.5);

      const g = document.createElementNS(SVG_NS, "g");
      g.setAttribute("data-edge", `${e.from}=>${e.to}`);
      g.setAttribute("opacity", opacity);

      const path = document.createElementNS(SVG_NS, "path");
      path.setAttribute("d", d);
      path.setAttribute("fill", "none");
      path.setAttribute("stroke", stroke);
      path.setAttribute("stroke-width", width.toFixed(1));
      if (idle) path.setAttribute("stroke-dasharray", "4 4");

      const rect = document.createElementNS(SVG_NS, "rect");
      rect.setAttribute("x", (mid.x - labelW / 2).toFixed(1));
      rect.setAttribute("y", (mid.y - 8.5).toFixed(1));
      rect.setAttribute("width", labelW.toFixed(1));
      rect.setAttribute("height", "16");
      rect.setAttribute("rx", "4");
      rect.setAttribute("fill", "#faf9f7");
      rect.setAttribute("fill-opacity", "0.94");
      rect.setAttribute("stroke", isHighlighted ? "#d6d3cd" : "#e7e5e0");
      rect.setAttribute("stroke-width", "0.9");

      const text = document.createElementNS(SVG_NS, "text");
      text.setAttribute("x", mid.x.toFixed(1));
      text.setAttribute("y", (mid.y + 3).toFixed(1));
      text.setAttribute("text-anchor", "middle");
      text.setAttribute("font-family", "monospace");
      text.setAttribute("font-size", "9.5");
      text.setAttribute("fill", "#475569");
      text.textContent = label;

      g.appendChild(path);
      if (!idle) {
        g.appendChild(rect);
        g.appendChild(text);
      }
      frag.appendChild(g);
    }
    edgesGroup.replaceChildren(frag);
  }

  function applySelectionStyles() {
    if (!nodesEl) return;
    const connected = new Set<string>();
    if (selectedNodeId) {
      connected.add(selectedNodeId);
      for (const e of topo.edges) {
        if (e.from === selectedNodeId) connected.add(e.to);
        if (e.to === selectedNodeId) connected.add(e.from);
      }
    }
    for (const card of nodesEl.querySelectorAll<HTMLElement>(
      "[data-topo-node]",
    )) {
      const id = card.dataset.topoNode ?? "";
      const isSelected = selectedNodeId === id;
      const isDimmed = Boolean(selectedNodeId) && !connected.has(id);
      const idle = card.dataset.idle === "true";
      card.style.opacity = isDimmed ? "0.35" : idle ? "0.6" : "1";
      card.style.boxShadow = isSelected
        ? "0 0 0 2px #2563eb, 0 8px 20px rgba(37, 99, 235, 0.16)"
        : card.dataset.hasErrors === "true"
          ? "0 0 0 2px rgba(220, 38, 38, 0.25), 0 2px 6px rgba(15, 23, 42, 0.06)"
          : "0 2px 6px rgba(15, 23, 42, 0.06)";
    }
  }

  function renderNodes() {
    if (!nodesEl) return;
    const windowId = document.body.dataset.telemetryWindow || "24h";
    nodesEl.innerHTML = "";

    for (const node of topo.nodes) {
      const box = boxes.get(node.id);
      if (!box) continue;
      const brand = brandOf(node.id);
      const color = brand?.color ?? TIER_COLOR[node.tier] ?? "#1f2937";
      // Pale brand colours (chosen for emoji contrast) get a deeper border.
      const accent =
        node.errors > 0
          ? "#dc2626"
          : isPale(color)
            ? `color-mix(in srgb, ${color} 55%, #1f2937)`
            : color;
      const card = document.createElement("div");
      card.dataset.topoNode = node.id;
      card.dataset.hasErrors = String(node.errors > 0);
      card.dataset.idle = String(node.requests === 0);
      Object.assign(card.style, nodeStyle(box), {
        position: "absolute",
        pointerEvents: "auto",
        boxSizing: "border-box",
        background: `linear-gradient(135deg, color-mix(in srgb, ${color} 16%, #ffffff), color-mix(in srgb, ${color} 5%, #ffffff) 70%)`,
        boxShadow: `inset 0 1px 0 rgba(255,255,255,0.8), 0 1px 2px color-mix(in srgb, ${color} 25%, transparent)`,
        border: `1.5px solid ${accent}`,
        borderLeft: `5px solid ${accent}`,
        borderRadius: "8px",
        padding: "7px 10px 7px 10px",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        cursor: "grab",
        userSelect: "none",
        transition: "opacity 120ms ease, box-shadow 120ms ease",
      });

      const href = streamHrefForNode(node, windowId);
      const errHtml =
        node.errors > 0
          ? `<span style="color:#dc2626;font-weight:700"> · ${node.errors} err</span>`
          : "";
      card.innerHTML = `<div style="display:flex;align-items:center;justify-content:space-between;gap:6px;min-width:0">
          <span style="font-family:var(--hui-font-mono, monospace);font-size:11px;font-weight:700;color:#18181b;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${escHtml(node.label)}">${brand ? `${brand.emoji} ` : ""}${escHtml(node.label)}</span>
          <span style="flex-shrink:0;font-family:var(--hui-font-mono, monospace);font-size:9px;font-weight:600;padding:1px 4px;border-radius:3px;background:#f4f2ed;color:#64748b">${TIER_TAG[node.tier]}</span>
        </div>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;font-family:var(--hui-font-mono, monospace);font-size:9.5px;color:#64748b">
          <span>${node.requests === 0 ? "idle" : `${node.requests} req · p95 ${node.p95Ms}ms`}${errHtml}</span>
          <a href="${escHtml(href)}" data-stop-drag="true" title="${node.id.startsWith("do:") ? "Open Orb" : "Open filtered Stream"}" style="color:#2563eb;text-decoration:none;font-weight:600;padding:0 2px">↗</a>
        </div>`;

      card.addEventListener("pointerdown", (e) => {
        if (!e.isPrimary || e.button !== 0) return;
        if ((e.target as Element | null)?.closest("[data-stop-drag='true']")) {
          return;
        }
        e.stopPropagation();
        e.preventDefault();
        card.setPointerCapture(e.pointerId);
        card.style.cursor = "grabbing";
        card.style.zIndex = "10";
        isDraggingNode = true;

        const startScreenX = e.clientX;
        const startScreenY = e.clientY;
        const startWorld = camera.worldPoint(camera.screenPoint(e));
        const currentBox = boxes.get(node.id) ?? box;
        const originX = currentBox.x;
        const originY = currentBox.y;
        let moved = false;

        const onMove = (moveEv: PointerEvent) => {
          if (!card.hasPointerCapture(moveEv.pointerId)) return;
          if (
            !moved &&
            Math.hypot(
              moveEv.clientX - startScreenX,
              moveEv.clientY - startScreenY,
            ) > 4
          ) {
            moved = true;
          }
          if (!moved) return;
          const pt = camera.worldPoint(camera.screenPoint(moveEv));
          const nextBox: Box = {
            x: Math.round(originX + (pt.x - startWorld.x)),
            y: Math.round(originY + (pt.y - startWorld.y)),
            width: NODE_WIDTH,
            height: NODE_HEIGHT,
          };
          boxes.set(node.id, nextBox);
          manualPositions.set(node.id, { x: nextBox.x, y: nextBox.y });
          Object.assign(card.style, nodeStyle(nextBox));
          renderEdges();
        };

        const onEnd = () => {
          isDraggingNode = false;
          card.style.cursor = "grab";
          card.style.zIndex = "";
          card.removeEventListener("pointermove", onMove);
          card.removeEventListener("pointerup", onEnd);
          card.removeEventListener("lostpointercapture", onEnd);
          if (!moved && isSystemView() && node.id.startsWith("do:")) {
            window.location.href = href;
          } else if (!moved) {
            selectedNodeId = selectedNodeId === node.id ? null : node.id;
            applySelectionStyles();
            renderEdges();
          } else if (pendingRefresh) {
            pendingRefresh = false;
            void refresh();
          }
        };

        card.addEventListener("pointermove", onMove);
        card.addEventListener("pointerup", onEnd);
        card.addEventListener("lostpointercapture", onEnd);
      });

      nodesEl.appendChild(card);
    }

    applySelectionStyles();
  }

  function fitGraph() {
    const allBoxes = [...boxes.values()];
    if (allBoxes.length === 0) return;
    // Include tier labels (y = 14) in bounding box for balanced vertical framing
    const paddedBoxes: Box[] = [
      ...allBoxes,
      {
        x: Math.min(...allBoxes.map((b) => b.x)),
        y: 10,
        width: 1,
        height: 20,
      },
    ];
    camera.fit(paddedBoxes, 36);
    hasFittedOnce = true;
  }

  function renderAll(shouldFit = false) {
    computeLayout();
    renderTierHeaders();
    renderNodes();
    renderEdges();
    if (countsEl) {
      countsEl.textContent = `${topo.nodes.length} nodes · ${topo.edges.length} edges`;
    }
    if (shouldFit || !hasFittedOnce) {
      requestAnimationFrame(() => fitGraph());
    }
  }

  // Background drag-to-pan (standard @harrhy/canvas pattern)
  let pan: ReturnType<typeof camera.startPan> | undefined;
  let panMoved = false;
  let panStartX = 0;
  let panStartY = 0;

  viewport.addEventListener(
    "pointerdown",
    (e) => {
      if (!e.isPrimary || (e.button !== 0 && e.button !== 1)) return;
      const target = e.target as Element | null;
      if (target?.closest("[data-topo-node], button, a")) return;
      viewport.focus({ preventScroll: true });
      viewport.setPointerCapture(e.pointerId);
      viewport.dataset.panning = "true";
      pan = camera.startPan(e);
      panMoved = false;
      panStartX = e.clientX;
      panStartY = e.clientY;
      e.preventDefault();
    },
    { signal },
  );

  viewport.addEventListener(
    "pointermove",
    (e) => {
      if (!viewport.hasPointerCapture(e.pointerId)) return;
      if (Math.hypot(e.clientX - panStartX, e.clientY - panStartY) > 4) {
        panMoved = true;
      }
      pan?.(e);
    },
    { signal },
  );

  viewport.addEventListener(
    "pointerup",
    () => {
      if (!panMoved && selectedNodeId) {
        selectedNodeId = null;
        applySelectionStyles();
        renderEdges();
      }
    },
    { signal },
  );

  viewport.addEventListener(
    "lostpointercapture",
    () => {
      pan = undefined;
      viewport.dataset.panning = "false";
    },
    { signal },
  );

  viewport.addEventListener(
    "dblclick",
    (e) => {
      const target = e.target as Element | null;
      if (target?.closest("[data-topo-node], button, a")) return;
      fitGraph();
    },
    { signal },
  );

  viewport.addEventListener(
    "keydown",
    (e) => {
      if (e.target !== viewport) return;
      const arrows: Record<string, [number, number]> = {
        ArrowUp: [0, 48],
        ArrowDown: [0, -48],
        ArrowLeft: [48, 0],
        ArrowRight: [-48, 0],
      };
      const delta = arrows[e.key];
      if (delta) {
        e.preventDefault();
        const c = camera.camera;
        camera.set({
          ...c,
          offsetX: c.offsetX + delta[0],
          offsetY: c.offsetY + delta[1],
        });
        return;
      }
      if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        camera.zoomAt(1.25);
      } else if (e.key === "-") {
        e.preventDefault();
        camera.zoomAt(1 / 1.25);
      } else if (e.key === "0") {
        e.preventDefault();
        fitGraph();
      }
    },
    { signal },
  );

  fitBtn?.addEventListener("click", () => fitGraph(), { signal });
  zoomInBtn?.addEventListener("click", () => camera.zoomAt(1.25), { signal });
  zoomOutBtn?.addEventListener("click", () => camera.zoomAt(1 / 1.25), {
    signal,
  });
  resetBtn?.addEventListener(
    "click",
    () => {
      manualPositions.clear();
      selectedNodeId = null;
      renderAll(true);
    },
    { signal },
  );

  renderAll(true);

  function flashPulse(pulse: TelemetryGeoPulse) {
    const appNode = pulse.siteId
      ? `${pulse.service}:${pulse.siteId}`
      : pulse.service;
    const fromId = pulse.peerService ? appNode : "edge";
    const toId = pulse.peerService || appNode;
    const a = boxes.get(fromId);
    const b = boxes.get(toId);
    if (!a || !b) return;
    const { start, end } = edgeAnchors(a, b);
    const circle = document.createElementNS(SVG_NS, "circle");
    circle.setAttribute("r", "5");
    circle.setAttribute("fill", pulseHex(pulse));
    pulsesGroup.appendChild(circle);
    const t0 = performance.now();
    const dur = 680;
    function step(now: number) {
      const t = Math.min(1, (now - t0) / dur);
      const pt = evalConnectorPoint(start, end, t);
      circle.setAttribute("cx", pt.x.toFixed(1));
      circle.setAttribute("cy", pt.y.toFixed(1));
      circle.setAttribute("opacity", String(1 - t * 0.65));
      if (t < 1) requestAnimationFrame(step);
      else circle.remove();
    }
    requestAnimationFrame(step);
  }

  async function refresh() {
    if (isDraggingNode) {
      pendingRefresh = true;
      return;
    }
    try {
      const win = document.body.dataset.telemetryWindow || "24h";
      const res = await fetch(
        `${isSystemView() ? "/api/system" : "/api/topology"}?window=${encodeURIComponent(win)}`,
      );
      if (!res.ok) return;
      const hadNodes = topo.nodes.length > 0;
      topo = (await res.json()) as TelemetryTopologySnapshot;
      if (isDraggingNode) {
        pendingRefresh = true;
        return;
      }
      renderAll(!hadNodes && topo.nodes.length > 0);
    } catch {
      // Ignore transient refresh error
    }
  }

  window.addEventListener("pagehide", () => controller.abort(), { once: true });

  return { refresh, flashPulse, fit: fitGraph };
}

// 6. Boot everything + Cap'n Web live stream & Gear Shifter RPC
function boot(): void {
  initSidebar();
  const inspector = initInspector();
  const globe = initGlobe();
  const topo = initTopology();
  const panes = initPaneExpand((paneId) => {
    if (paneId === "globe") {
      globe.resize();
    } else if (paneId === "topology") {
      topo.fit();
    }
  });

  window.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (inspector.isOpen()) {
      inspector.close();
      return;
    }
    panes.collapseAll();
  });

  const wsProto = window.location.protocol === "https:" ? "wss:" : "ws:";
  const peerId = crypto.randomUUID();
  const orbit = connectOrbSignals<TelemetryOrbViews>(
    `${wsProto}//${window.location.host}/ws?peerId=${encodeURIComponent(peerId)}`,
  );

  const livePill = document.getElementById("telemetry-live-pill");
  const liveText = document.getElementById("telemetry-live-text");
  let livePulseCount = 0;

  effect(() => {
    const ok = orbit.connected.get();
    if (livePill) livePill.dataset.live = String(ok);
    if (liveText) {
      liveText.textContent = ok
        ? livePulseCount > 0
          ? `Live · +${livePulseCount}`
          : "Live · Cap'n Web"
        : "Reconnecting…";
    }
  });

  // Live Cap'n Web binary pulses for globe & topology
  orbit.onBinary((channel, bytes) => {
    if (channel !== "telemetry:pulses") return;
    try {
      const pulses = JSON.parse(
        new TextDecoder().decode(bytes),
      ) as TelemetryGeoPulse[];
      livePulseCount += pulses.length;
      if (liveText && orbit.connected.peek()) {
        liveText.textContent = `Live · +${livePulseCount}`;
      }
      globe.pushPulses(pulses);
      for (const p of pulses) topo.flashPulse(p);
      void topo.refresh();
    } catch {
      // Ignore malformed pulse frame
    }
  });

  // Live Stream table updates (only on unfiltered Stream view)
  const streamBody = document.getElementById("telemetry-stream-body");
  const hasSearchFilter =
    new URLSearchParams(window.location.search).has("q") ||
    new URLSearchParams(window.location.search).has("service") ||
    new URLSearchParams(window.location.search).has("outcome") ||
    new URLSearchParams(window.location.search).has("site") ||
    new URLSearchParams(window.location.search).has("kind");

  const recentSig = orbit.view("recent");
  let seenInitialRecent = false;
  const knownIds = new Set<string>();
  if (streamBody) {
    for (const tr of Array.from(streamBody.querySelectorAll("tr"))) {
      const trace = tr.getAttribute("data-event-title") ?? "";
      if (trace) {
        knownIds.add(trace + (tr.firstElementChild?.textContent ?? ""));
      }
    }
  }

  effect(() => {
    const rows = recentSig.get();
    if (!rows || !streamBody || hasSearchFilter) return;
    if (!seenInitialRecent) {
      seenInitialRecent = true;
      for (const r of rows) knownIds.add(r.id);
      return;
    }
    const fresh = rows.filter((r) => !knownIds.has(r.id));
    if (fresh.length === 0) return;
    for (const ev of fresh.toReversed()) {
      knownIds.add(ev.id);
      const tr = document.createElement("tr");
      tr.dataset.eventRow = "true";
      tr.dataset.eventTitle = `${ev.service} · ${ev.operation}`;
      tr.dataset.eventTrace = ev.trace_id;
      tr.dataset.eventJson = ev.raw_json;
      const iso = new Date(ev.ts).toISOString().replace("T", " ").slice(0, 23);
      const dur =
        ev.duration_ms === null
          ? "-"
          : `${ev.duration_ms.toFixed(ev.duration_ms < 10 ? 2 : 1)}ms`;
      const outcomeStyle =
        ev.outcome === "error"
          ? "background:#fde8e8;color:#9b1c1c"
          : ev.outcome === "degraded"
            ? "background:#fef3c7;color:#92400e"
            : "background:#e6f4ea;color:#137333";
      const siteGeo =
        [ev.site_id, ev.geo_colo, ev.geo_country].filter(Boolean).join(" · ") ||
        "-";
      const traceHtml = ev.trace_id
        ? `<a href="/traces/${encodeURIComponent(ev.trace_id)}" data-stop-inspect="true">${escHtml(ev.trace_id.slice(0, 8))}…</a>`
        : "-";
      tr.innerHTML = `<td style="white-space:nowrap" title="${escHtml(iso)}">${escHtml(iso.slice(11))}</td>
        <td><span style="padding:0.1rem 0.4rem;border-radius:99px;font-size:0.7rem;${outcomeStyle}">${escHtml(ev.outcome)}</span></td>
        <td>${escHtml(ev.event_kind)}</td>
        <td>${escHtml(ev.service)}${ev.peer_service ? ` → ${escHtml(ev.peer_service)}` : ""}</td>
        <td><div>${escHtml(ev.operation)}</div></td>
        <td style="white-space:nowrap">${escHtml(dur)}</td>
        <td style="white-space:nowrap">${escHtml(siteGeo)}</td>
        <td style="white-space:nowrap">${traceHtml}</td>`;
      streamBody.insertBefore(tr, streamBody.firstChild);
      while (streamBody.children.length > 100) {
        streamBody.lastElementChild?.remove();
      }
    }
  });

  // Live Gear Shift policy synchronization across tabs + sidebar badges
  const policiesSig = orbit.view("policies");
  effect(() => {
    const list = policiesSig.get();
    if (!list) return;
    for (const p of list) {
      const badge = document.querySelector<HTMLElement>(
        `[data-source-gear="${CSS.escape(p.service)}"]`,
      );
      if (badge) badge.textContent = gearShort(p.gear);
      const buttons = document.querySelectorAll<HTMLButtonElement>(
        `[data-gear-service="${CSS.escape(p.service)}"]`,
      );
      for (const btn of buttons) {
        btn.dataset.active = btn.dataset.gearPick === p.gear ? "true" : "false";
      }
      const hidden = document.querySelector<HTMLInputElement>(
        `[data-gear-input="${CSS.escape(p.service)}"]`,
      );
      if (hidden) hidden.value = p.gear;
    }
  });

  // Wire Gear Shift buttons over Cap'n Web RPC (with HTTP fallback)
  async function savePolicyFromForm(form: HTMLFormElement, nextGear?: string) {
    const fd = new FormData(form);
    const service = String(fd.get("service") ?? "");
    const gear = nextGear ?? String(fd.get("gear") ?? "cruise");
    const sampleAssetRate = Number(fd.get("sampleAssetRate") ?? "0.05");
    const slowMs = Number(fd.get("slowMs") ?? "250");
    const autoBrake =
      form.querySelector<HTMLInputElement>("input[name='autoBrake']")
        ?.checked ?? true;
    const statusEl = document.querySelector<HTMLElement>(
      `[data-policy-status="${CSS.escape(service)}"]`,
    );
    if (statusEl) statusEl.textContent = "shifting…";
    try {
      let updated: SourcePolicyRow;
      if (orbit.connected.peek()) {
        updated = await orbit.call<SourcePolicyRow>("setSourcePolicy", {
          service,
          gear,
          sampleAssetRate,
          slowMs,
          autoBrake,
        });
      } else {
        const res = await fetch("/api/policy", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            service,
            gear,
            sampleAssetRate,
            slowMs,
            autoBrake,
          }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        updated = ((await res.json()) as { policy: SourcePolicyRow }).policy;
      }
      if (statusEl) {
        statusEl.textContent = `active · ${gearShort(updated.gear)} (v${updated.version})`;
      }
    } catch {
      if (statusEl) statusEl.textContent = "save failed";
    }
  }

  for (const btn of document.querySelectorAll<HTMLButtonElement>(
    "[data-gear-pick]",
  )) {
    btn.addEventListener("click", () => {
      const svc = btn.dataset.gearService;
      const gear = btn.dataset.gearPick;
      if (!svc || !gear) return;
      const form = document.querySelector<HTMLFormElement>(
        `[data-policy-form="${CSS.escape(svc)}"]`,
      );
      if (!form) return;
      const hidden = form.querySelector<HTMLInputElement>(
        `[data-gear-input="${CSS.escape(svc)}"]`,
      );
      if (hidden) hidden.value = gear;
      for (const sibling of form.querySelectorAll<HTMLButtonElement>(
        "[data-gear-pick]",
      )) {
        sibling.dataset.active = sibling === btn ? "true" : "false";
      }
      void savePolicyFromForm(form, gear);
    });
  }

  for (const form of document.querySelectorAll<HTMLFormElement>(
    "[data-policy-form]",
  )) {
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      void savePolicyFromForm(form);
    });
  }

  // Dev Simulate button
  const simBtn = document.getElementById(
    "telemetry-simulate-btn",
  ) as HTMLButtonElement | null;
  simBtn?.addEventListener("click", async () => {
    simBtn.disabled = true;
    simBtn.textContent = "Sending…";
    try {
      await fetch("/api/simulate", { method: "POST" });
      await topo.refresh();
    } finally {
      simBtn.disabled = false;
      simBtn.textContent = "Simulate";
    }
  });

  window.addEventListener("pagehide", () => {
    orbit.close();
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot, { once: true });
} else {
  boot();
}
