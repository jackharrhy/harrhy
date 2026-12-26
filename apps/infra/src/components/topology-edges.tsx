import { connectorPath, type Box, type Point } from "@harrhy/canvas/geometry";
import { tokens } from "@harrhy/ui/theme";
import { css, type Handle } from "remix/component";
import type { TelemetryTopologySnapshot } from "../store.ts";
import {
  edgeAnchors,
  evalConnectorPoint,
  NODE_WIDTH,
} from "./topology-layout.ts";

export const PULSE_DURATION_MS = 680;

export interface ActivePulseDot {
  readonly id: number;
  readonly start: Point;
  readonly end: Point;
  readonly t0: number;
  readonly color: string;
}

export const topoLayerStyles = css({
  position: "absolute",
  inset: 0,
  pointerEvents: "none",
});

const topoTierHeaderStyles = css({
  position: "absolute",
  top: "14px",
  width: `${NODE_WIDTH}px`,
  textAlign: "center",
  fontFamily: tokens.font.ui,
  fontSize: "10px",
  fontWeight: 700,
  letterSpacing: "0.09em",
  color: "#94a3b8",
  userSelect: "none",
});

const topoEdgesSvgStyles = css({
  position: "absolute",
  top: 0,
  left: 0,
  overflow: "visible",
  pointerEvents: "none",
});

export function TopologyTierHeaders(
  handle: Handle<{
    tierColumns: ReadonlyArray<{ x: number; label: string }>;
  }>,
) {
  return () => (
    <div id="telemetry-topology-tiers" mix={topoLayerStyles}>
      {handle.props.tierColumns.map((col) => (
        <div
          key={`${col.label}:${col.x}`}
          mix={topoTierHeaderStyles}
          style={{ left: `${col.x}px` }}
        >
          {col.label}
        </div>
      ))}
    </div>
  );
}

export interface TopologyEdgesSvgProps {
  edges: TelemetryTopologySnapshot["edges"];
  boxes: ReadonlyMap<string, Box>;
  selectedNodeId: string | null;
  activePulses: readonly ActivePulseDot[];
  pulseNow: number;
}

export function TopologyEdgesSvg(handle: Handle<TopologyEdgesSvgProps>) {
  return () => {
    const { edges, boxes, selectedNodeId, activePulses, pulseNow } =
      handle.props;

    return (
      <svg
        id="telemetry-topology-edges"
        width="1"
        height="1"
        aria-hidden="true"
        mix={topoEdgesSvgStyles}
      >
        <g id="telemetry-topo-edges-layer">
          {edges.map((e) => {
            const a = boxes.get(e.from);
            const b = boxes.get(e.to);
            if (!a || !b) return null;
            const { start, end } = edgeAnchors(a, b);
            const d = connectorPath(start, end);
            const isHighlighted =
              !selectedNodeId ||
              e.from === selectedNodeId ||
              e.to === selectedNodeId;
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

            return (
              <g
                key={`${e.from}=>${e.to}`}
                data-edge={`${e.from}=>${e.to}`}
                opacity={opacity}
              >
                <path
                  d={d}
                  fill="none"
                  stroke={stroke}
                  stroke-width={width.toFixed(1)}
                  stroke-dasharray={idle ? "4 4" : undefined}
                />
                {!idle ? (
                  <>
                    <rect
                      x={(mid.x - labelW / 2).toFixed(1)}
                      y={(mid.y - 8.5).toFixed(1)}
                      width={labelW.toFixed(1)}
                      height="16"
                      rx="4"
                      fill="#faf9f7"
                      fill-opacity="0.94"
                      stroke={isHighlighted ? "#d6d3cd" : "#e7e5e0"}
                      stroke-width="0.9"
                    />
                    <text
                      x={mid.x.toFixed(1)}
                      y={(mid.y + 3).toFixed(1)}
                      text-anchor="middle"
                      font-family="monospace"
                      font-size="9.5"
                      fill="#475569"
                    >
                      {label}
                    </text>
                  </>
                ) : null}
              </g>
            );
          })}
        </g>
        <g id="telemetry-topo-pulses">
          {activePulses.map((p) => {
            const t = Math.min(
              1,
              Math.max(0, (pulseNow - p.t0) / PULSE_DURATION_MS),
            );
            const pt = evalConnectorPoint(p.start, p.end, t);
            return (
              <circle
                key={p.id}
                r="5"
                fill={p.color}
                cx={pt.x.toFixed(1)}
                cy={pt.y.toFixed(1)}
                opacity={(1 - t * 0.65).toFixed(2)}
              />
            );
          })}
        </g>
      </svg>
    );
  };
}
