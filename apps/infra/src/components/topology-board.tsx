import type { Box, Point } from "@harrhy/canvas/geometry";
import { attachViewport } from "@harrhy/canvas/viewport";
import { useStore } from "@harrhy/orbit/remix";
import { Text } from "@harrhy/ui/native";
import { tokens } from "@harrhy/ui/theme";
import { css, on, ref, type Handle } from "remix/component";
import type {
  TelemetryGeoPulse,
  TelemetryTopologyNode,
  TelemetryTopologySnapshot,
} from "../store.ts";
import type { TelemetryWindowId } from "./format.ts";
import { expandablePaneStyles } from "./pane-expand.tsx";
import type { TelemetryStudioStore } from "./studio-store.ts";
import {
  PULSE_DURATION_MS,
  topoLayerStyles,
  TopologyEdgesSvg,
  TopologyTierHeaders,
  type ActivePulseDot,
} from "./topology-edges.tsx";
import {
  computeTopologyLayout,
  edgeAnchors,
  pulseHex,
} from "./topology-layout.ts";
import { TopologyNodeCard } from "./topology-node-card.tsx";
import { TopologyHeaderToolbar } from "./topology-toolbar.tsx";

const topoCardStyles = css({
  background: tokens.surface,
  color: tokens.ink,
  border: `1px solid ${tokens.border}`,
  borderRadius: "8px",
  padding: "0.85rem",
  display: "flex",
  flexDirection: "column",
  gap: "0.65rem",
  minWidth: 0,
  "&[data-expanded='true']": {
    padding: "1rem 1.15rem",
  },
});

const tallPaneStyles = css({
  minHeight: "calc(100dvh - 7.5rem)",
});

const topoViewportStyles = css({
  position: "relative",
  flex: "1 1 auto",
  minHeight: "25rem",
  width: "100%",
  overflow: "clip",
  touchAction: "none",
  backgroundColor: tokens.canvas,
  backgroundImage:
    "radial-gradient(circle, rgba(111, 106, 98, 0.24) 1px, transparent 1px)",
  backgroundSize: "24px 24px",
  border: `1px solid ${tokens.border}`,
  borderRadius: "6px",
  cursor: "grab",
  outline: "none",
  "&[data-panning='true']": { cursor: "grabbing" },
  "&:focus-visible": { outline: `2px solid ${tokens.accent}` },
});

const topoWorldStyles = css({
  position: "absolute",
  inset: 0,
  transformOrigin: "0 0",
  willChange: "transform",
});

const topoHintStyles = css({
  position: "absolute",
  left: "0.55rem",
  bottom: "0.5rem",
  zIndex: 3,
  pointerEvents: "none",
  padding: "0.18rem 0.45rem",
  borderRadius: "4px",
  background: "rgba(255, 255, 255, 0.86)",
  border: `1px solid ${tokens.border}`,
  fontFamily: tokens.font.mono,
  fontSize: "0.65rem",
  color: tokens.muted,
});

export interface TelemetryTopologyBoardProps {
  initialTopology: TelemetryTopologySnapshot;
  mode: "system" | "observed";
  windowId: TelemetryWindowId;
  title?: string;
  subtitle?: string;
  tall?: boolean;
  store?: TelemetryStudioStore;
}

export function TelemetryTopologyBoard(
  handle: Handle<TelemetryTopologyBoardProps>,
) {
  let topo = handle.props.initialTopology;
  const manualPositions = new Map<string, Point>();
  let selectedNodeId: string | null = null;
  let zoomPct = 100;
  let panning = false;
  let lastExpanded = false;
  let pendingRefresh = false;
  useStore(handle, handle.props.store);

  let viewportEl: HTMLDivElement | null = null;
  let worldEl: HTMLDivElement | null = null;
  let camera: ReturnType<typeof attachViewport> | null = null;

  let panFn: ((move: PointerEvent) => void) | null = null;
  let panPointerId = -1;
  let panMoved = false;
  let panStartX = 0;
  let panStartY = 0;

  let dragState: {
    nodeId: string;
    pointerId: number;
    startScreenX: number;
    startScreenY: number;
    startWorld: Point;
    originX: number;
    originY: number;
    moved: boolean;
    href: string;
  } | null = null;

  let nextPulseId = 1;
  let activePulses: ActivePulseDot[] = [];
  let pulseNow = 0;
  let pulseRaf = 0;

  function currentBoxes(): Map<string, Box> {
    return computeTopologyLayout(topo, manualPositions, handle.props.mode)
      .boxes;
  }

  function fitGraph(): void {
    if (!camera) return;
    const allBoxes = [...currentBoxes().values()];
    if (allBoxes.length === 0) return;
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
  }

  function startPulseTicker(): void {
    if (pulseRaf || typeof requestAnimationFrame === "undefined") return;
    const step = (now: number) => {
      pulseRaf = 0;
      if (handle.signal.aborted) return;
      pulseNow = now;
      activePulses = activePulses.filter((p) => now - p.t0 < PULSE_DURATION_MS);
      handle.update();
      if (activePulses.length > 0) {
        pulseRaf = requestAnimationFrame(step);
      }
    };
    pulseRaf = requestAnimationFrame(step);
  }

  function flashPulse(pulse: TelemetryGeoPulse): void {
    const boxes = currentBoxes();
    const appNode = pulse.siteId
      ? `${pulse.service}:${pulse.siteId}`
      : pulse.service;
    const fromId = pulse.peerService ? appNode : "edge";
    const toId = pulse.peerService || appNode;
    const a = boxes.get(fromId);
    const b = boxes.get(toId);
    if (!a || !b) return;
    const { start, end } = edgeAnchors(a, b);
    const now = typeof performance !== "undefined" ? performance.now() : 0;
    pulseNow = now;
    activePulses = [
      ...activePulses,
      { id: nextPulseId++, start, end, t0: now, color: pulseHex(pulse) },
    ];
    startPulseTicker();
  }

  async function refreshTopology(): Promise<void> {
    if (dragState) {
      pendingRefresh = true;
      return;
    }
    try {
      const win = handle.props.windowId;
      const endpoint =
        handle.props.mode === "system"
          ? `/api/system?window=${encodeURIComponent(win)}`
          : `/api/topology?window=${encodeURIComponent(win)}`;
      const res = await fetch(endpoint, { signal: handle.signal });
      if (!res.ok || handle.signal.aborted) return;
      const hadNodes = topo.nodes.length > 0;
      const next = (await res.json()) as TelemetryTopologySnapshot;
      if (handle.signal.aborted) return;
      if (dragState) {
        pendingRefresh = true;
        return;
      }
      topo = next;
      handle.update();
      if (!hadNodes && topo.nodes.length > 0) {
        handle.queueTask(() => fitGraph());
      }
    } catch {
      // Ignore transient or aborted refresh failure
    }
  }

  function finishNodeDrag(node: TelemetryTopologyNode): void {
    if (!dragState || dragState.nodeId !== node.id) return;
    const finished = dragState;
    dragState = null;

    if (
      !finished.moved &&
      handle.props.mode === "system" &&
      node.id.startsWith("do:")
    ) {
      window.location.href = finished.href;
      return;
    }
    if (!finished.moved) {
      selectedNodeId = selectedNodeId === node.id ? null : node.id;
    } else if (pendingRefresh) {
      pendingRefresh = false;
      void refreshTopology();
    }
    handle.update();
  }

  handle.queueTask(() => {
    if (handle.signal.aborted) return;

    handle.signal.addEventListener(
      "abort",
      () => {
        if (pulseRaf && typeof cancelAnimationFrame !== "undefined") {
          cancelAnimationFrame(pulseRaf);
          pulseRaf = 0;
        }
      },
      { once: true },
    );

    if (viewportEl && worldEl) {
      camera = attachViewport(viewportEl, worldEl, {
        wheelMode: () => "zoom",
        signal: handle.signal,
        onView: () => {
          if (!camera || !viewportEl) return;
          const { scale, offsetX, offsetY } = camera.camera;
          const gridStep = Math.max(10, Math.round(24 * scale));
          viewportEl.style.backgroundSize = `${gridStep}px ${gridStep}px`;
          viewportEl.style.backgroundPosition = `${offsetX}px ${offsetY}px`;
          const nextZoom = Math.round(scale * 100);
          if (nextZoom !== zoomPct) {
            zoomPct = nextZoom;
            handle.update();
          }
        },
      });
      fitGraph();
    }

    const store = handle.props.store;
    if (store) {
      store.addEventListener(
        "pulses",
        (event) => {
          for (const p of event.detail) flashPulse(p);
        },
        { signal: handle.signal },
      );
      store.addEventListener(
        "refreshTopology",
        () => {
          void refreshTopology();
        },
        { signal: handle.signal },
      );
    }
  });

  return () => {
    const props = handle.props;
    const isExpanded = props.store?.expandedPaneId === "topology";
    if (isExpanded !== lastExpanded) {
      lastExpanded = isExpanded;
      handle.queueTask(() => fitGraph());
    }

    const { boxes, tierColumns } = computeTopologyLayout(
      topo,
      manualPositions,
      props.mode,
    );

    const connected = new Set<string>();
    if (selectedNodeId) {
      connected.add(selectedNodeId);
      for (const e of topo.edges) {
        if (e.from === selectedNodeId) connected.add(e.to);
        if (e.to === selectedNodeId) connected.add(e.from);
      }
    }

    const activeCount = topo.nodes.filter((n) => n.requests > 0).length;
    const title = props.title ?? "System";
    const subtitle =
      props.subtitle ??
      (props.mode === "system"
        ? `${topo.nodes.length} nodes from the model · ${activeCount} active in this window · click an Orb to open it`
        : "OTLP span graph · drag nodes to move, scroll to zoom");

    return (
      <section
        data-pane="topology"
        data-expanded={String(isExpanded)}
        mix={
          props.tall !== false
            ? [topoCardStyles, expandablePaneStyles, tallPaneStyles]
            : [topoCardStyles, expandablePaneStyles]
        }
      >
        <TopologyHeaderToolbar
          title={title}
          subtitle={subtitle}
          nodeCount={topo.nodes.length}
          edgeCount={topo.edges.length}
          zoomPct={zoomPct}
          expanded={isExpanded}
          onFit={() => fitGraph()}
          onZoomOut={() => camera?.zoomAt(1 / 1.25)}
          onZoomIn={() => camera?.zoomAt(1.25)}
          onReset={() => {
            manualPositions.clear();
            selectedNodeId = null;
            handle.update();
            handle.queueTask(() => fitGraph());
          }}
          onToggleExpand={() => props.store?.togglePane("topology")}
        />

        <div
          id="telemetry-topology-viewport"
          role="region"
          aria-label="Interactive infrastructure topology canvas"
          tabIndex={0}
          data-panning={String(panning)}
          mix={[
            topoViewportStyles,
            ref((node) => {
              viewportEl = node;
            }),
            on("pointerdown", (e) => {
              if (
                !e.isPrimary ||
                (e.button !== 0 && e.button !== 1) ||
                !camera
              ) {
                return;
              }
              const target = e.target as Element | null;
              if (target?.closest("[data-topo-node], button, a")) return;
              e.currentTarget.focus({ preventScroll: true });
              e.currentTarget.setPointerCapture(e.pointerId);
              panFn = camera.startPan(e);
              panPointerId = e.pointerId;
              panMoved = false;
              panStartX = e.clientX;
              panStartY = e.clientY;
              panning = true;
              e.preventDefault();
              handle.update();
            }),
            on("pointermove", (e) => {
              if (!panFn || e.pointerId !== panPointerId) return;
              if (
                Math.hypot(e.clientX - panStartX, e.clientY - panStartY) > 4
              ) {
                panMoved = true;
              }
              panFn(e);
            }),
            on("pointerup", (e) => {
              if (e.pointerId !== panPointerId) return;
              if (!panMoved && selectedNodeId) {
                selectedNodeId = null;
                handle.update();
              }
            }),
            on("lostpointercapture", () => {
              panFn = null;
              panPointerId = -1;
              if (panning) {
                panning = false;
                handle.update();
              }
            }),
            on("dblclick", (e) => {
              const target = e.target as Element | null;
              if (target?.closest("[data-topo-node], button, a")) return;
              fitGraph();
            }),
            on("keydown", (e) => {
              if (e.target !== e.currentTarget || !camera) return;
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
            }),
          ]}
        >
          <div
            id="telemetry-topology-world"
            mix={[
              topoWorldStyles,
              ref((node) => {
                worldEl = node;
              }),
            ]}
          >
            <TopologyTierHeaders tierColumns={tierColumns} />
            <TopologyEdgesSvg
              edges={topo.edges}
              boxes={boxes}
              selectedNodeId={selectedNodeId}
              activePulses={activePulses}
              pulseNow={pulseNow}
            />
            <div id="telemetry-topology-nodes" mix={topoLayerStyles}>
              {topo.nodes.map((node) => {
                const box = boxes.get(node.id);
                if (!box) return null;
                return (
                  <TopologyNodeCard
                    key={node.id}
                    node={node}
                    box={box}
                    windowId={props.windowId}
                    isSelected={selectedNodeId === node.id}
                    isDimmed={
                      Boolean(selectedNodeId) && !connected.has(node.id)
                    }
                    isDragging={dragState?.nodeId === node.id}
                    onPointerDown={(e, href) => {
                      if (!e.isPrimary || e.button !== 0 || !camera) return;
                      e.stopPropagation();
                      e.preventDefault();
                      (e.currentTarget as HTMLElement).setPointerCapture(
                        e.pointerId,
                      );
                      const cur = currentBoxes().get(node.id) ?? box;
                      dragState = {
                        nodeId: node.id,
                        pointerId: e.pointerId,
                        startScreenX: e.clientX,
                        startScreenY: e.clientY,
                        startWorld: camera.worldPoint(camera.screenPoint(e)),
                        originX: cur.x,
                        originY: cur.y,
                        moved: false,
                        href,
                      };
                      handle.update();
                    }}
                    onPointerMove={(e) => {
                      if (
                        !dragState ||
                        dragState.nodeId !== node.id ||
                        dragState.pointerId !== e.pointerId ||
                        !camera
                      ) {
                        return;
                      }
                      if (
                        !dragState.moved &&
                        Math.hypot(
                          e.clientX - dragState.startScreenX,
                          e.clientY - dragState.startScreenY,
                        ) > 4
                      ) {
                        dragState.moved = true;
                      }
                      if (!dragState.moved) return;
                      const pt = camera.worldPoint(camera.screenPoint(e));
                      manualPositions.set(node.id, {
                        x: Math.round(
                          dragState.originX + (pt.x - dragState.startWorld.x),
                        ),
                        y: Math.round(
                          dragState.originY + (pt.y - dragState.startWorld.y),
                        ),
                      });
                      handle.update();
                    }}
                    onPointerEnd={(e) => {
                      if (
                        e.type === "pointerup" &&
                        dragState?.pointerId !== e.pointerId
                      ) {
                        return;
                      }
                      finishNodeDrag(node);
                    }}
                  />
                );
              })}
            </div>
          </div>

          <div mix={topoHintStyles}>
            Drag canvas to pan · Scroll / pinch to zoom · Drag any node ·
            Double-click to fit
          </div>
        </div>

        {topo.nodes.length === 0 ? (
          <Text tone="muted">
            No traced requests yet. Browse a site or click{" "}
            <strong>Simulate</strong> in the sidebar.
          </Text>
        ) : null}
      </section>
    );
  };
}
